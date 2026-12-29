"""Eigenes Briefpapier für Rechnungen an Kunden.

Das Bild gehört zur Installation, nicht zum Programm: Es wird in den
Einstellungen hochgeladen und liegt in der Datenbank (`optionen`), damit es im
Backup steckt. Ohne Briefpapier bleibt das neutrale Schwarz-Weiß-Layout.
"""

import base64
import io
import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Option
from app.seller import FUSSZEILE_FARBE, RechnungsLayout

BILD = "Briefpapier_Bild"
FARBE = "Briefpapier_Fusszeile_Farbe"
MAX_BYTES = 20 * 1024 * 1024
# A4 bei 300 dpi
BREITE, HOEHE = 2480, 3508
_MAX_PIXEL = 80_000_000


def _option(session: Session, name: str) -> Option | None:
    return session.scalar(select(Option).where(Option.einstellung == name))


def _setzen(session: Session, name: str, wert: str) -> None:
    zeile = _option(session, name)
    if zeile is None:
        zeile = Option(einstellung=name)
        session.add(zeile)
    zeile.e_string = wert
    session.flush()


def bild_lesen(session: Session) -> bytes | None:
    zeile = _option(session, BILD)
    return base64.b64decode(zeile.e_string) if zeile is not None and zeile.e_string else None


def farbe_lesen(session: Session) -> str:
    zeile = _option(session, FARBE)
    return zeile.e_string if zeile is not None and zeile.e_string else FUSSZEILE_FARBE


def layout_lesen(session: Session) -> RechnungsLayout:
    """Layout für die Fassung an Kunden."""
    bild = bild_lesen(session)
    return RechnungsLayout(nutze_briefpapier=bild is not None, briefpapier=bild, fusszeile_farbe=farbe_lesen(session))


def stand(session: Session) -> dict:
    bild = bild_lesen(session)
    return {"vorhanden": bild is not None, "groesse": len(bild) if bild else 0, "fusszeile_farbe": farbe_lesen(session)}


def farbe_schreiben(session: Session, farbe: str) -> None:
    wert = (farbe or "").strip().lower()
    if not re.fullmatch(r"#[0-9a-f]{6}", wert):
        raise ValueError("Bitte eine Farbe wie #696969 angeben.")
    _setzen(session, FARBE, wert)


def bild_schreiben(session: Session, inhalt: bytes) -> None:
    _setzen(session, BILD, base64.b64encode(aufbereiten(inhalt)).decode("ascii"))


def bild_entfernen(session: Session) -> None:
    zeile = _option(session, BILD)
    if zeile is not None:
        session.delete(zeile)
        session.flush()


def aufbereiten(inhalt: bytes) -> bytes:
    """PDF, JPG oder PNG im Format A4 hoch wird zu einem RGB-JPEG mit höchstens 300 dpi."""
    from PIL import Image

    if not inhalt:
        raise ValueError("Die Datei ist leer.")
    if len(inhalt) > MAX_BYTES:
        raise ValueError("Das Briefpapier darf höchstens 20 MB groß sein.")
    try:
        if inhalt[:1024].lstrip().startswith(b"%PDF"):
            bild = _aus_pdf(inhalt)
        else:
            bild = Image.open(io.BytesIO(inhalt))
            if bild.width * bild.height > _MAX_PIXEL:
                raise ValueError("Das Bild hat zu viele Bildpunkte.")
            bild.load()
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("Die Datei ist kein lesbares PDF, JPG oder PNG.") from exc
    if abs(bild.width / bild.height - BREITE / HOEHE) > 0.02:
        raise ValueError("Das Briefpapier muss das Format A4 hoch haben.")
    bild = _nach_rgb(bild)
    if bild.width > BREITE:
        bild = bild.resize((BREITE, HOEHE), Image.Resampling.LANCZOS)
    ausgabe = io.BytesIO()
    # Ohne Farbunterabtastung, sonst fransen Farbflächen und Logos an den Kanten aus.
    bild.save(ausgabe, "JPEG", quality=88, subsampling=0, optimize=True)
    return ausgabe.getvalue()


def _aus_pdf(inhalt: bytes):
    import pymupdf
    from PIL import Image

    with pymupdf.open(stream=inhalt, filetype="pdf") as dokument:
        if dokument.needs_pass or len(dokument) == 0:
            raise ValueError("Das PDF ist geschützt oder leer.")
        seite = dokument[0]
        if seite.rect.width <= 0 or seite.rect.height <= 0:
            raise ValueError("Das PDF hat keine lesbare Seite.")
        faktor = HOEHE / seite.rect.height
        if seite.rect.width * faktor > BREITE * 2:
            raise ValueError("Das Briefpapier muss das Format A4 hoch haben.")
        pixel = seite.get_pixmap(matrix=pymupdf.Matrix(faktor, faktor), colorspace=pymupdf.csRGB, alpha=False)
        return Image.frombytes("RGB", (pixel.width, pixel.height), pixel.samples)


def _nach_rgb(bild):
    from PIL import Image

    if bild.mode == "CMYK":
        import pymupdf

        # Wie CMYK-Bilder in PDF-Programmen erscheinen. Die einfache Umrechnung
        # von Pillow ergibt grelle Farben.
        pixel = pymupdf.Pixmap(pymupdf.csCMYK, bild.width, bild.height, bild.tobytes(), False)
        rgb = pymupdf.Pixmap(pymupdf.csRGB, pixel)
        return Image.frombytes("RGB", (rgb.width, rgb.height), rgb.samples)
    if bild.mode in ("RGBA", "LA", "PA") or "transparency" in bild.info:
        bild = bild.convert("RGBA")
        grund = Image.new("RGBA", bild.size, "white")
        return Image.alpha_composite(grund, bild).convert("RGB")
    return bild.convert("RGB")
