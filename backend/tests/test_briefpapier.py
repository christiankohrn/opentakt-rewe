from decimal import Decimal
from io import BytesIO

import pymupdf
import pytest
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.briefpapier import aufbereiten, bild_entfernen, bild_lesen, bild_schreiben, farbe_schreiben, layout_lesen, stand
from app.db import Base
from app.domain import berechne
from app.models import Position
from app.pdf import FREITEXT_BREITE, ZEILEN_ENDE, _fonts, _packen, _wrap, _Zeile, mahnung_pdf, rechnung_pdf
from tests.test_mcp import umgebung  # noqa: F401
from tests.test_pdf import _rechnung


@pytest.fixture()
def session():
    engine = create_engine("sqlite:///:memory:", future=True)
    Base.metadata.create_all(engine)
    with sessionmaker(bind=engine, future=True)() as sitzung:
        yield sitzung


def _bild(modus="RGB", farbe=(10, 120, 60), groesse=(620, 877), format="PNG") -> bytes:
    ausgabe = BytesIO()
    Image.new(modus, groesse, farbe).save(ausgabe, format)
    return ausgabe.getvalue()


def _text(pdf: bytes) -> list[str]:
    with pymupdf.open(stream=pdf, filetype="pdf") as dokument:
        return [seite.get_text() for seite in dokument]


def _farbe_oben(pdf: bytes) -> tuple:
    with pymupdf.open(stream=pdf, filetype="pdf") as dokument:
        return dokument[0].get_pixmap(dpi=50).pixel(5, 5)


def test_briefpapier_steht_nur_auf_der_fassung_an_kunden(session):
    assert layout_lesen(session).briefpapier is None
    bild_schreiben(session, _bild())
    farbe_schreiben(session, "#696969")
    assert stand(session)["vorhanden"] is True
    layout = layout_lesen(session)

    kunde = rechnung_pdf(_rechnung(), layout=layout)
    assert all(abs(a - b) < 8 for a, b in zip(_farbe_oben(kunde), (10, 120, 60)))
    with pymupdf.open(stream=kunde, filetype="pdf") as dokument:
        farben = {s["color"] for b in dokument[0].get_text("dict")["blocks"] for z in b.get("lines", []) for s in z["spans"]}
    assert farben == {0x000000, 0x696969}
    assert _farbe_oben(mahnung_pdf(_rechnung(), _rechnung().datum, layout=layout)) != (255, 255, 255)

    # Auch wenn das Layout mitkommt, bleibt die Fassung für die Buchhaltung schlicht und klein.
    klein = rechnung_pdf(_rechnung(), briefpapier=False, layout=layout)
    assert _farbe_oben(klein) == (255, 255, 255)
    with pymupdf.open(stream=klein, filetype="pdf") as dokument:
        assert not dokument[0].get_images()

    bild_entfernen(session)
    assert bild_lesen(session) is None and _farbe_oben(rechnung_pdf(_rechnung(), layout=layout_lesen(session))) == (255, 255, 255)


def test_aufbereiten_nimmt_pdf_cmyk_und_transparenz():
    with pymupdf.open() as dokument:
        seite = dokument.new_page(width=595, height=842)
        seite.draw_rect(seite.rect, fill=(0, 0, 1), color=(0, 0, 1))
        pdf = dokument.tobytes()
    bild = Image.open(BytesIO(aufbereiten(pdf)))
    assert bild.mode == "RGB" and bild.height == 3508 and bild.getpixel((100, 100))[2] > 240

    # Volles Cyan und Magenta: in PDF-Programmen ein gedecktes Blau, nicht (0, 0, 255).
    cmyk = Image.open(BytesIO(aufbereiten(_bild("CMYK", (255, 255, 0, 0), format="JPEG"))))
    rot, _gruen, blau = cmyk.getpixel((50, 50))
    assert cmyk.mode == "RGB" and rot > 20 and blau < 200
    assert min(Image.open(BytesIO(aufbereiten(_bild("RGBA", (0, 0, 0, 0))))).getpixel((50, 50))) > 250


@pytest.mark.parametrize("inhalt", [b"", b"kein Bild", b"%PDF-1.7 kaputt", _bild(groesse=(877, 620))])
def test_aufbereiten_lehnt_unbrauchbares_ab(inhalt):
    with pytest.raises(ValueError):
        aufbereiten(inhalt)


def test_farbe_wird_geprueft(session):
    for wert in ("rot", "#12", "#12345g", ""):
        with pytest.raises(ValueError):
            farbe_schreiben(session, wert)


def test_langer_freitext_laeuft_auf_der_naechsten_seite_weiter():
    rechnung = _rechnung()
    rechnung.positionen.append(Position(
        menge=Decimal("1"), preis=Decimal("10"), bezeichnung="Lang", mengeneinheit="Stk.", pos_nr=2,
        freitext="\n".join(f"Zeile {nr:03d}" for nr in range(90)),
    ))
    berechne(rechnung)
    for briefpapier in (True, False):
        pdf = rechnung_pdf(rechnung, briefpapier=briefpapier)
        seiten = _text(pdf)
        assert len(seiten) > 2
        gefunden = [zeile for seite in seiten for zeile in seite.splitlines() if zeile.startswith("Zeile ")]
        assert gefunden == [f"Zeile {nr:03d}" for nr in range(90)]
        with pymupdf.open(stream=pdf, filetype="pdf") as dokument:
            for seite in dokument:
                for wort in seite.get_text("words"):
                    assert wort[4] != "Zeile" or wort[3] < ZEILEN_ENDE + 2
        # Folgeseiten an Kunden haben nur den kurzen Kopf.
        assert ("Beispiel GmbH" in seiten[1]) is not briefpapier
        assert "Übertrag" in seiten[0] and "Übertrag" in seiten[1]


def test_packen_verliert_nichts_und_laesst_platz_fuer_die_summe():
    for anzahl in range(1, 60):
        zeilen = [_Zeile("1", [str(nr)], [], None, "1", Decimal("1")) for nr in range(anzahl)]
        seiten = _packen(zeilen)
        assert [z.bezeichnung[0] for seite in seiten for z in seite] == [str(nr) for nr in range(anzahl)]
        assert all(seiten), anzahl


def test_umbruch_behaelt_leerzeilen_und_trennt_am_bindestrich():
    font = _fonts()[0]
    assert _wrap("a\n\nb\n\n", font, 10, FREITEXT_BREITE) == ["a", "", "b"]
    assert _wrap("Synchronisierung als Read-Only", font, 10, 110) == ["Synchronisierung als", "Read-Only"]
    assert _wrap("Import E-Mail", font, 10, 45) == ["Import", "E-Mail"]


def test_endpunkte(umgebung):
    from app.auth import require_login
    from app.main import app

    assert umgebung.get("/api/optionen/briefpapier").status_code == 401
    assert umgebung.post("/api/optionen/briefpapier", files={"datei": ("b.png", _bild())}).status_code == 401
    app.dependency_overrides[require_login] = lambda: None
    assert umgebung.get("/api/optionen/briefpapier").json() == {"vorhanden": False, "groesse": 0, "fusszeile_farbe": "#000000"}
    assert umgebung.get("/api/optionen/briefpapier/bild").status_code == 404
    assert umgebung.post("/api/optionen/briefpapier", files={"datei": ("b.png", b"quatsch")}).status_code == 400
    assert umgebung.post("/api/optionen/briefpapier", files={"datei": ("b.png", _bild())}).json()["vorhanden"] is True
    assert umgebung.get("/api/optionen/briefpapier/bild").headers["content-type"] == "image/jpeg"
    assert umgebung.put("/api/optionen/briefpapier", json={"fusszeile_farbe": "#696969"}).json()["fusszeile_farbe"] == "#696969"
    assert umgebung.put("/api/optionen/briefpapier", json={"fusszeile_farbe": "grau"}).status_code == 400
    assert umgebung.delete("/api/optionen/briefpapier").json()["vorhanden"] is False
