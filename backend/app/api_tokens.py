"""Zugriffstokens für die MCP-Schnittstelle und den Beleg-Upload.

Ein Token gehört einem Benutzer und erbt dessen Zustand: Ist das Konto
gesperrt oder muss das Passwort gewechselt werden, gilt auch der Token nicht.
In der Datenbank steht nur der Hash, der Klartext wird einmal beim Erzeugen
ausgegeben.
"""

import hashlib
import json
import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import protokollieren
from app.auth import require_login
from app.db import get_db
from app.models import ApiToken, Benutzer
from app.zeit import utcnow

PRAEFIX = "rewe_"
# Die letzte Nutzung genügt auf die Minute. So schreibt nicht jeder Aufruf.
_NUTZUNG_ABSTAND = timedelta(minutes=1)

router = APIRouter(prefix="/api")


class ApiTokenNeuIn(BaseModel):
    name: str = ""
    schreiben: bool = False


def _hash(roh: str) -> str:
    return hashlib.sha256(roh.encode("utf-8")).hexdigest()


def token_erzeugen(session: Session, benutzer: Benutzer, name: str, schreiben: bool) -> tuple[ApiToken, str]:
    sauber = (name or "").strip()
    if not sauber:
        raise ValueError("Der Name fehlt.")
    if len(sauber) > 120:
        raise ValueError("Der Name darf höchstens 120 Zeichen haben.")
    roh = PRAEFIX + secrets.token_urlsafe(32)
    zeile = ApiToken(
        benutzer_id=benutzer.benutzer_id,
        name=sauber,
        token_hash=_hash(roh),
        kennung=roh[: len(PRAEFIX) + 4],
        schreiben=bool(schreiben),
        erstellt=utcnow(),
    )
    session.add(zeile)
    session.flush()
    return zeile, roh


def token_benutzer(session: Session, zeile: ApiToken | None) -> Benutzer | None:
    """Der Benutzer hinter dem Token, wenn er sich auch selbst anmelden dürfte."""
    if zeile is None:
        return None
    benutzer = session.get(Benutzer, zeile.benutzer_id)
    if benutzer is None or not benutzer.aktiv or benutzer.passwort_aendern:
        return None
    return benutzer


def token_finden(session: Session, roh: str | None) -> ApiToken | None:
    """Gültiger Token zum Klartext, sonst None. Vermerkt die Nutzung."""
    wert = (roh or "").strip()
    if not wert.startswith(PRAEFIX) or len(wert) > 200:
        return None
    zeile = session.scalar(select(ApiToken).where(ApiToken.token_hash == _hash(wert)))
    if token_benutzer(session, zeile) is None:
        return None
    jetzt = utcnow()
    if zeile.zuletzt_benutzt is None or jetzt - zeile.zuletzt_benutzt >= _NUTZUNG_ABSTAND:
        zeile.zuletzt_benutzt = jetzt
        session.flush()
    return zeile


def _token_dict(zeile: ApiToken, benutzer: Benutzer | None) -> dict:
    return {
        "token_id": zeile.token_id,
        "name": zeile.name,
        "kennung": zeile.kennung,
        "schreiben": bool(zeile.schreiben),
        # UTC mit Z, damit der Browser die Zeit richtig umrechnet.
        "erstellt": zeile.erstellt.isoformat(timespec="seconds") + "Z",
        "zuletzt_benutzt": zeile.zuletzt_benutzt.isoformat(timespec="seconds") + "Z" if zeile.zuletzt_benutzt else None,
        "benutzer_id": zeile.benutzer_id,
        "benutzername": benutzer.benutzername if benutzer else "",
    }


@router.get("/tokens")
def tokens_auflisten(benutzer: Benutzer = Depends(require_login), db: Session = Depends(get_db)) -> list:
    """Eigene Tokens. Administratoren sehen alle, um fremde Zugänge sperren zu können."""
    abfrage = select(ApiToken, Benutzer).join(Benutzer, Benutzer.benutzer_id == ApiToken.benutzer_id)
    if benutzer.rolle != "admin":
        abfrage = abfrage.where(ApiToken.benutzer_id == benutzer.benutzer_id)
    return [_token_dict(zeile, inhaber) for zeile, inhaber in db.execute(abfrage.order_by(ApiToken.token_id))]


@router.post("/tokens")
def token_anlegen(body: ApiTokenNeuIn, benutzer: Benutzer = Depends(require_login), db: Session = Depends(get_db)) -> dict:
    try:
        zeile, roh = token_erzeugen(db, benutzer, body.name, body.schreiben)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    protokollieren(
        db, "token.anlegen", benutzer, "api_token", zeile.token_id,
        json.dumps({"name": zeile.name, "schreiben": zeile.schreiben}, ensure_ascii=False),
    )
    return {**_token_dict(zeile, benutzer), "token": roh}


@router.delete("/tokens/{token_id}")
def token_widerrufen(token_id: int, benutzer: Benutzer = Depends(require_login), db: Session = Depends(get_db)) -> dict:
    zeile = db.get(ApiToken, token_id)
    if zeile is None or (zeile.benutzer_id != benutzer.benutzer_id and benutzer.rolle != "admin"):
        raise HTTPException(status_code=404, detail="Token nicht gefunden.")
    protokollieren(
        db, "token.widerrufen", benutzer, "api_token", zeile.token_id,
        json.dumps({"name": zeile.name, "benutzer_id": zeile.benutzer_id}, ensure_ascii=False),
    )
    db.delete(zeile)
    db.flush()
    return {"widerrufen": token_id}
