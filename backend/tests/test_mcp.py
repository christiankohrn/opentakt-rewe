"""MCP-Schnittstelle: Tokens, Rechte und Werkzeuge über den echten HTTP-Endpunkt."""

import base64
import json
from datetime import date, timedelta
from decimal import Decimal

import pytest
from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import inspect, select

from app import db as datenbank
from app import routes
from app.api_tokens import PRAEFIX, token_erzeugen
from app.auth import require_login
from app.benutzer import benutzer_anlegen, benutzer_loeschen
from app.config import get_settings
from app.models import ApiToken, AuditEreignis, Beleg, Benutzer, Bewegung, Kunde, Rechnung

VERSION = "2025-11-25"
# Diese Verwaltung bleibt der Oberfläche vorbehalten.
GESPERRT = ("benutzer", "token", "passwort", "passkey", "totp", "update", "smtp", "azure", "imap")


@pytest.fixture()
def umgebung(tmp_path, monkeypatch):
    """App mit frischer SQLite-Datei. Der Start legt Schema und Administrator an."""
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{(tmp_path / 'test.db').as_posix()}")
    monkeypatch.setenv("BELEG_ORDNER", str(tmp_path / "belege"))
    monkeypatch.setenv("ADMIN_BENUTZER", "admin")
    monkeypatch.setenv("ADMIN_PASSWORT", "anfang123")
    monkeypatch.setenv("PUBLIC_URL", "https://rewe.test")
    for name in ("SMTP_HOST", "SMTP_FROM", "IMAP_HOST", "BELEG_UPLOAD_TOKEN", "MUSTANG_JAR", "MUSTANG_JAVA"):
        monkeypatch.setenv(name, "")
    get_settings.cache_clear()
    alt = (datenbank.engine, datenbank.SessionLocal)
    datenbank.engine = datenbank.SessionLocal = None
    from app.main import app

    try:
        with TestClient(app, base_url="https://rewe.test") as client:
            with datenbank.get_session() as db:
                db.scalar(select(Benutzer)).passwort_aendern = False
                db.commit()
            yield client
    finally:
        app.dependency_overrides.clear()
        if datenbank.engine is not None:
            datenbank.engine.dispose()
        datenbank.engine, datenbank.SessionLocal = alt
        get_settings.cache_clear()


def _token(schreiben: bool = True, benutzername: str = "admin") -> str:
    with datenbank.get_session() as db:
        benutzer = db.scalar(select(Benutzer).where(Benutzer.benutzername == benutzername))
        _, roh = token_erzeugen(db, benutzer, "Test", schreiben)
        db.commit()
        return roh


def _anfrage(client, token: str | None, methode: str, params: dict | None = None, **kopf):
    headers = {"Accept": "application/json, text/event-stream", "MCP-Protocol-Version": VERSION, **kopf}
    if token is not None:
        headers["Authorization"] = f"Bearer {token}"
    return client.post(
        "/api/mcp", headers=headers, json={"jsonrpc": "2.0", "id": 1, "method": methode, "params": params or {}}
    )


def _ergebnis(antwort) -> dict:
    assert antwort.status_code == 200, antwort.text
    if "text/event-stream" in antwort.headers["content-type"]:
        zeile = [z for z in antwort.text.splitlines() if z.startswith("data: {")][-1]
        return json.loads(zeile[6:])["result"]
    return antwort.json()["result"]


def _rufen(client, token: str, werkzeug: str, /, **argumente) -> dict:
    ergebnis = _ergebnis(_anfrage(client, token, "tools/call", {"name": werkzeug, "arguments": argumente}))
    assert not ergebnis.get("isError"), ergebnis
    return ergebnis.get("structuredContent") or ergebnis["content"][0]


def _fehler(client, token: str, werkzeug: str, /, **argumente) -> str:
    ergebnis = _ergebnis(_anfrage(client, token, "tools/call", {"name": werkzeug, "arguments": argumente}))
    assert ergebnis.get("isError"), ergebnis
    return ergebnis["content"][0]["text"]


def _werkzeuge(client, token: str) -> dict[str, dict]:
    return {w["name"]: w for w in _ergebnis(_anfrage(client, token, "tools/list"))["tools"]}


def _gestellt(client, token: str, preis: str = "100") -> dict:
    kunde = _rufen(client, token, "kunde_anlegen", name1="Muster GmbH", ort="Köln")
    entwurf = _rufen(
        client, token, "rechnung_anlegen", kunde_id=kunde["kunden_id"],
        positionen=[{"menge": 1, "preis": preis, "bezeichnung": "Beratung"}],
    )
    return _rufen(client, token, "rechnung_festschreiben", rechnungs_id=entwurf["rechnungs_id"])


# --- Token -----------------------------------------------------------------


def test_ohne_gueltigen_token_kein_zugriff(umgebung):
    assert _anfrage(umgebung, None, "tools/list").status_code == 401
    assert _anfrage(umgebung, "falsch", "tools/list").status_code == 401
    assert _anfrage(umgebung, PRAEFIX + "falsch", "tools/list").status_code == 401
    # Der Token öffnet nur die MCP-Schnittstelle, nicht die übrige API.
    assert umgebung.get("/api/kunden", headers={"Authorization": f"Bearer {_token()}"}).status_code == 401


def test_fremde_webseite_wird_abgewiesen(umgebung):
    token = _token()
    assert _anfrage(umgebung, token, "tools/list", Origin="https://boese.test").status_code == 403
    assert _anfrage(umgebung, token, "tools/list", Origin="https://rewe.test").status_code == 200


def test_token_nur_als_hash_und_klartext_einmalig(umgebung):
    umgebung.app.dependency_overrides[require_login] = _angemeldet("admin")
    neu = umgebung.post("/api/tokens", json={"name": " Laptop ", "schreiben": False}).json()
    roh = neu["token"]
    assert roh.startswith(PRAEFIX) and roh.startswith(neu["kennung"])
    with datenbank.get_session() as db:
        zeile = db.scalar(select(ApiToken))
        assert zeile.name == "Laptop"
        assert roh not in {str(getattr(zeile, spalte.key)) for spalte in inspect(ApiToken).columns}
        assert all(roh not in (e.daten or "") for e in db.scalars(select(AuditEreignis)))
    liste = umgebung.get("/api/tokens")
    assert roh not in liste.text
    assert liste.json()[0]["zuletzt_benutzt"] is None
    _werkzeuge(umgebung, roh)
    assert umgebung.get("/api/tokens").json()[0]["zuletzt_benutzt"].endswith("Z")
    assert umgebung.post("/api/tokens", json={"name": "  "}).status_code == 400


def _angemeldet(benutzername: str):
    def wer() -> Benutzer:
        with datenbank.get_session() as db:
            return db.scalar(select(Benutzer).where(Benutzer.benutzername == benutzername))

    return wer


def test_token_verwaltung_braucht_anmeldung(umgebung):
    assert umgebung.get("/api/tokens").status_code == 401
    assert umgebung.post("/api/tokens", json={"name": "x"}).status_code == 401
    assert umgebung.delete("/api/tokens/1").status_code == 401


def test_widerruf_wirkt_sofort(umgebung):
    token = _token()
    assert _rufen(umgebung, token, "kunden_suchen")["gesamt"] == 0
    umgebung.app.dependency_overrides[require_login] = _angemeldet("admin")
    token_id = umgebung.get("/api/tokens").json()[0]["token_id"]
    assert umgebung.delete(f"/api/tokens/{token_id}").json() == {"widerrufen": token_id}
    assert _anfrage(umgebung, token, "tools/list").status_code == 401


def test_nur_eigene_tokens_admin_alle(umgebung):
    with datenbank.get_session() as db:
        for name in ("anna", "bernd"):
            benutzer_anlegen(db, name, name, "", "passwort1", "benutzer").passwort_aendern = False
        db.commit()
    _token(benutzername="anna")
    fremd = _token(benutzername="bernd")
    umgebung.app.dependency_overrides[require_login] = _angemeldet("anna")
    assert [t["benutzername"] for t in umgebung.get("/api/tokens").json()] == ["anna"]
    assert umgebung.delete("/api/tokens/2").status_code == 404
    assert _anfrage(umgebung, fremd, "tools/list").status_code == 200
    umgebung.app.dependency_overrides[require_login] = _angemeldet("admin")
    assert [t["benutzername"] for t in umgebung.get("/api/tokens").json()] == ["anna", "bernd"]
    assert umgebung.delete("/api/tokens/2").status_code == 200
    assert _anfrage(umgebung, fremd, "tools/list").status_code == 401


@pytest.mark.parametrize("feld, wert", [("aktiv", False), ("passwort_aendern", True)])
def test_gesperrtes_konto_sperrt_token(umgebung, feld, wert):
    token = _token()
    with datenbank.get_session() as db:
        setattr(db.scalar(select(Benutzer)), feld, wert)
        db.commit()
    assert _anfrage(umgebung, token, "tools/list").status_code == 401


def test_benutzer_loeschen_entfernt_tokens(umgebung):
    with datenbank.get_session() as db:
        anna = benutzer_anlegen(db, "anna", "", "", "passwort1", "benutzer")
        token_erzeugen(db, anna, "Test", False)
        db.commit()
        benutzer_loeschen(db, anna.benutzer_id, db.scalar(select(Benutzer).where(Benutzer.benutzername == "admin")))
        db.commit()
        assert db.scalar(select(ApiToken)) is None


def test_upload_mit_zugriffstoken(umgebung):
    def hochladen(token):
        return umgebung.post(
            "/api/import/belege",
            headers={"Authorization": f"Bearer {token}"},
            files={"datei": ("notiz.txt", b"kein pdf", "text/plain")},
        ).status_code

    # 400 heißt: Token angenommen, nur die Datei ist kein PDF.
    assert hochladen(_token()) == 400
    assert hochladen(_token(schreiben=False)) == 403
    assert hochladen(PRAEFIX + "falsch") == 401


# --- Rechte ----------------------------------------------------------------


def test_lesetoken_sieht_und_darf_nur_lesen(umgebung):
    lesend = _token(schreiben=False)
    voll = _werkzeuge(umgebung, _token())
    nur_lesen = _werkzeuge(umgebung, lesend)
    assert nur_lesen and set(nur_lesen) == {n for n, w in voll.items() if w["annotations"]["readOnlyHint"]}
    schreibend = set(voll) - set(nur_lesen)
    assert {"kunde_anlegen", "zahlungseingang_buchen", "rechnung_senden", "beleg_loeschen"} <= schreibend
    # Auch wer den Namen kennt, kommt nicht durch.
    assert "nur lesen" in _fehler(umgebung, lesend, "kunde_anlegen", name1="Nein")
    with datenbank.get_session() as db:
        assert db.scalar(select(Kunde)) is None


def test_annotationen_und_ausgelassene_verwaltung(umgebung):
    werkzeuge = _werkzeuge(umgebung, _token())
    for name in ("rechnung_senden", "rechnung_an_datev_senden", "beleg_an_datev_senden", "export_senden", "export_wiederholen"):
        hinweise = werkzeuge[name]["annotations"]
        assert hinweise["openWorldHint"] and hinweise["destructiveHint"] and not hinweise["readOnlyHint"], name
    for name, w in werkzeuge.items():
        assert w["description"] and w["title"], name
        if name.endswith("loeschen") or name in ("rechnung_festschreiben", "rechnung_stornieren", "versandadressen_setzen"):
            assert w["annotations"]["destructiveHint"], name
        assert not any(wort in name for wort in GESPERRT), name


def test_lesende_werkzeuge_schreiben_nichts(umgebung):
    """Alle lesenden Werkzeuge ohne Pflichtfelder laufen durch und hinterlassen keine Spur."""
    token = _token(schreiben=False)
    werkzeuge = _werkzeuge(umgebung, token)

    def zaehlen():
        with datenbank.get_session() as db:
            return {t.name: db.query(t).count() for t in datenbank.Base.metadata.sorted_tables}

    vorher = zaehlen()
    gerufen = [n for n, w in werkzeuge.items() if not w["inputSchema"].get("required")]
    assert len(gerufen) > 12
    for name in gerufen:
        _rufen(umgebung, token, name)
    assert zaehlen() == vorher


# --- Werkzeuge -------------------------------------------------------------


def test_kunde_anlegen_und_teilweise_aendern(umgebung):
    token = _token()
    kunde = _rufen(umgebung, token, "kunde_anlegen", name1="Muster GmbH", ort="Köln", email="a@muster.test")
    assert kunde["stundensatz"] == "85"
    neu = _rufen(umgebung, token, "kunde_bearbeiten", kunden_id=kunde["kunden_id"], ort="Bonn", email="")
    assert (neu["name1"], neu["ort"], neu["email"]) == ("Muster GmbH", "Bonn", "")
    assert _rufen(umgebung, token, "kunden_suchen", suche="bonn")["gesamt"] == 1
    assert "nicht gefunden" in _fehler(umgebung, token, "kunde_lesen", kunden_id=99)
    with datenbank.get_session() as db:
        eintraege = {e.aktion: e for e in db.scalars(select(AuditEreignis))}
        assert json.loads(eintraege["mcp.kunde_bearbeiten"].daten) == {"kunden_id": kunde["kunden_id"]}
        assert eintraege["mcp.kunde_bearbeiten"].akteur_id == db.scalar(select(Benutzer.benutzer_id))
        assert "mcp.kunden_suchen" not in eintraege


def test_rechnung_vom_entwurf_bis_zur_zahlung(umgebung):
    token = _token()
    rechnung = _gestellt(umgebung, token)
    nr, rid = rechnung["rechnungs_nr"], rechnung["rechnungs_id"]
    assert nr and Decimal(rechnung["brutto"]) == Decimal("119")
    assert "schon eine Nummer" in _fehler(umgebung, token, "rechnung_festschreiben", rechnungs_id=rid)

    # Teilzahlungen addieren sich, zu viel und doppelt wird abgelehnt.
    heute = date.today().isoformat()
    assert _rufen(umgebung, token, "zahlungseingang_buchen", rechnungs_id=rid, betrag=19, datum=heute)["bezahlt"] == "19"
    assert "Offen sind nur 100.00" in _fehler(umgebung, token, "zahlungseingang_buchen", rechnungs_id=rid, betrag=101, datum=heute)
    assert Decimal(_rufen(umgebung, token, "zahlungseingang_buchen", rechnungs_id=rid, datum=heute)["bezahlt"]) == Decimal("119")
    assert "vollständig bezahlt" in _fehler(umgebung, token, "zahlungseingang_buchen", rechnungs_id=rid, datum=heute)
    assert _rufen(umgebung, token, "rechnungen_suchen", suche=nr, ansicht="offen")["gesamt"] == 0


def test_gestellte_rechnung_ist_geschuetzt(umgebung):
    token = _token()
    rid = _gestellt(umgebung, token)["rechnungs_id"]
    assert "auch_mit_nummer" in _fehler(umgebung, token, "rechnung_bearbeiten", rechnungs_id=rid, name1="Anders")
    assert "stornieren" in _fehler(umgebung, token, "rechnung_loeschen", rechnungs_id=rid)
    # Notizen gehen immer, Positionen und Anschrift bleiben dabei stehen.
    notiz = _rufen(umgebung, token, "rechnung_bearbeiten", rechnungs_id=rid, notizen_intern="angerufen")
    assert notiz["notizen_intern"] == "angerufen" and notiz["name1"] == "Muster GmbH"
    assert [p["bezeichnung"] for p in notiz["positionen"]] == ["Beratung"]
    storno = _rufen(umgebung, token, "rechnung_stornieren", rechnungs_id=rid)
    assert Decimal(storno["brutto"]) == Decimal("-119")
    assert "schon ein Storno" in _fehler(umgebung, token, "rechnung_stornieren", rechnungs_id=rid)


def test_fehler_rollt_alles_zurueck(umgebung):
    """Der Entwurf entsteht vor dem Speichern der Positionen und darf bei einem Fehler nicht übrig bleiben."""
    token = _token()
    assert "Kunde nicht gefunden" in _fehler(umgebung, token, "rechnung_anlegen", kunde_id=99)
    _fehler(umgebung, token, "rechnung_anlegen", positionen=[{"menge": "x"}])
    with datenbank.get_session() as db:
        assert db.scalar(select(Rechnung)) is None
        assert not [e for e in db.scalars(select(AuditEreignis)) if e.aktion.startswith("mcp.")]


def test_senden_ohne_mailserver_und_mit_empfaenger(umgebung, monkeypatch):
    token = _token()
    rechnung = _gestellt(umgebung, token)
    rid = rechnung["rechnungs_id"]
    assert "SMTP" in _fehler(umgebung, token, "rechnung_senden", rechnungs_id=rid)
    gesendet = []
    monkeypatch.setattr(routes, "smtp_pruefen", lambda: None)
    monkeypatch.setattr(routes, "senden", lambda an, art, nr, pdf, name: gesendet.append((an, art, nr)))
    assert "Keine E-Mail-Adresse" in _fehler(umgebung, token, "rechnung_senden", rechnungs_id=rid)
    _rufen(umgebung, token, "kunde_bearbeiten", kunden_id=rechnung["kunde_id"], email="a@muster.test")
    assert _rufen(umgebung, token, "rechnung_senden", rechnungs_id=rid)["an"] == "a@muster.test"
    assert gesendet == [("a@muster.test", "rechnung", rechnung["rechnungs_nr"])]


def test_beleg_ablegen_zuordnen_loesen(umgebung):
    token = _token()
    auszug = (
        "Umsatzanzeige\n"
        "Buchungstag;Valuta;Auftraggeber/Zahlungsempfänger;Verwendungszweck;Betrag;Währung\n"
        "02.11.2026;02.11.2026;Bäcker Müller;Brötchen;-18,50;EUR\n"
    )
    ablage = _rufen(umgebung, token, "beleg_ablegen", dateiname="auszug.csv", inhalt_text=auszug, art="abrechnung", quelle="volksbank")
    assert ablage["neu"] and ablage["umsaetze"] == 1
    umsatz = _rufen(umgebung, token, "umsaetze_suchen", suche="bäcker", betrag="18.50")["zeilen"][0]

    datei = base64.b64encode(b"Quittung ohne lesbare Angaben").decode()
    beleg = _rufen(
        umgebung, token, "beleg_ablegen", dateiname="quittung.txt", inhalt_base64=datei,
        partner="Unbekannt", betrag=1234.5, datum="2026-10-01",
    )
    assert _rufen(umgebung, token, "beleg_ablegen", dateiname="quittung.txt", inhalt_base64=datei)["neu"] is False
    gelesen = _rufen(umgebung, token, "beleg_lesen", beleg_id=beleg["beleg_id"])
    assert (gelesen["betrag"], gelesen["datum"], gelesen["ohne_bewegung"]) == ("1234.50", "2026-10-01", True)
    korrigiert = _rufen(umgebung, token, "beleg_bearbeiten", beleg_id=beleg["beleg_id"], partner="Bäcker Müller")
    assert korrigiert["betrag"] == "1234.50" and korrigiert["partner"] == "Bäcker Müller"

    zugeordnet = _rufen(umgebung, token, "belege_zuordnen", bewegung_id=umsatz["bewegung_id"], beleg_ids=[beleg["beleg_id"]], geprueft=True)
    assert zugeordnet["geprueft"] and zugeordnet["beleg_id"] == beleg["beleg_id"]
    assert _rufen(umgebung, token, "belege_suchen", nur_ohne_umsatz=True)["gesamt"] == 0
    # Der neutrale Eingang übernimmt die Kontoart des Umsatzes.
    assert _rufen(umgebung, token, "beleg_lesen", beleg_id=beleg["beleg_id"])["quelle"] == "volksbank"
    assert _rufen(umgebung, token, "belege_zuordnung_loesen", beleg_ids=[beleg["beleg_id"]]) == {"geloest": 1}
    _rufen(umgebung, token, "beleg_loeschen", beleg_id=beleg["beleg_id"])
    with datenbank.get_session() as db:
        assert db.get(Beleg, beleg["beleg_id"]) is None
        assert db.scalar(select(Bewegung)).beleg_id is None


def test_beleg_ablegen_prueft_eingabe(umgebung):
    token = _token()
    assert "genau eins" in _fehler(umgebung, token, "beleg_ablegen", dateiname="a.pdf")
    assert "Base64" in _fehler(umgebung, token, "beleg_ablegen", dateiname="a.pdf", inhalt_base64="###")
    assert "Unbekannte Quelle" in _fehler(umgebung, token, "beleg_ablegen", dateiname="a.txt", inhalt_text="x", quelle="mond")


def test_zahlungseingang_ueber_umsatz_bucht_rechnung(umgebung):
    token = _token()
    rechnung = _gestellt(umgebung, token)
    with datenbank.get_session() as db:
        db.add(Bewegung(
            quelle="volksbank", datum=date.today() + timedelta(days=5), betrag=Decimal("119.00"), waehrung="EUR",
            gegenpartei="Muster GmbH", zweck=f"Rechnung {rechnung['rechnungs_nr']}", fingerabdruck="x", zuordnung="",
        ))
        db.commit()
    umsatz = _rufen(umgebung, token, "umsatz_lesen", bewegung_id=1)
    vorschlag = umsatz["vorschlaege"][0]
    assert vorschlag["rechnungsnummer"] == rechnung["rechnungs_nr"]
    _rufen(umgebung, token, "belege_zuordnen", bewegung_id=1, beleg_ids=[vorschlag["beleg_id"]])
    bezahlt = _rufen(umgebung, token, "rechnung_lesen", rechnungs_id=rechnung["rechnungs_id"])
    assert Decimal(bezahlt["bezahlt"]) == Decimal("119")


def test_dateien_und_bilder(umgebung):
    token = _token()
    rid = _gestellt(umgebung, token)["rechnungs_id"]
    pdf = _rufen(umgebung, token, "rechnung_herunterladen", rechnungs_id=rid)["resource"]
    assert pdf["mimeType"] == "application/pdf" and base64.b64decode(pdf["blob"]).startswith(b"%PDF")
    bild = _rufen(umgebung, token, "rechnung_ansehen", rechnungs_id=rid)
    assert bild["type"] == "image" and base64.b64decode(bild["data"])[:2] == b"\xff\xd8"
    paket = _rufen(umgebung, token, "datev_paket_herunterladen")["resource"]
    assert base64.b64decode(paket["blob"]).startswith(b"PK")
    assert _rufen(umgebung, token, "rechnung_lesen", rechnungs_id=rid)["datev_gesendet"] is None


def test_einstellungen_teilweise_aendern(umgebung):
    token = _token()
    vorher = _rufen(umgebung, token, "einstellungen_lesen")["stammdaten"]
    nachher = _rufen(umgebung, token, "stammdaten_bearbeiten", telefon="0221 1")
    assert nachher == {**vorher, "telefon": "0221 1"}
    _rufen(umgebung, token, "konto_bearbeiten", schluessel="n26", iban="DE00 1234")
    konto = [k for k in _rufen(umgebung, token, "konten_auflisten")["konten"] if k["schluessel"] == "n26"][0]
    assert (konto["name"], konto["iban"], konto["weiterverarbeitung"]) == ("N26", "DE001234", True)
    anzahl = _rufen(umgebung, token, "geschaeftspartner_suchen")["gesamt"]
    neu = _rufen(umgebung, token, "geschaeftspartner_speichern", name="Papier Schmitz", iban="DE1")
    geaendert = _rufen(umgebung, token, "geschaeftspartner_speichern", partner_id=neu["partner_id"], ust_id="DE9")
    assert (geaendert["name"], geaendert["iban"], geaendert["ust_id"]) == ("Papier Schmitz", "DE1", "DE9")
    _rufen(umgebung, token, "geschaeftspartner_loeschen", partner_id=neu["partner_id"])
    assert _rufen(umgebung, token, "geschaeftspartner_suchen")["gesamt"] == anzahl


# --- Migration -------------------------------------------------------------


def test_migration_hin_und_zurueck(tmp_path, monkeypatch):
    """Eine SQLite-Installation auf dem Stand davor bekommt die Tabelle beim Start."""
    from app.migration import alembic_konfiguration, migrationen_anwenden

    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{(tmp_path / 'm.db').as_posix()}")
    get_settings.cache_clear()
    alt = (datenbank.engine, datenbank.SessionLocal)
    try:
        engine = datenbank.init_engine()
        vorher = [t for t in datenbank.Base.metadata.sorted_tables if t.name != "api_tokens"]
        datenbank.Base.metadata.create_all(engine, tables=vorher)
        command.stamp(alembic_konfiguration(), "0013_beleg_kontoart")
        migrationen_anwenden()
        spalten = {s["name"] for s in inspect(engine).get_columns("api_tokens")}
        assert spalten == {s.name for s in ApiToken.__table__.columns}
        command.downgrade(alembic_konfiguration(), "0013_beleg_kontoart")
        assert "api_tokens" not in inspect(engine).get_table_names()
        engine.dispose()
    finally:
        datenbank.engine, datenbank.SessionLocal = alt
        get_settings.cache_clear()
