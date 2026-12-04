"""Beleg-Postfach (IMAP) und lokale OCR: Erkennung, Fallbacks, Duplikate."""

from datetime import date, datetime
from decimal import Decimal
from email.message import EmailMessage

import pytest
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker

from app import mailimport as postfach
from app import ocr as ocr_modul
from app.belege import importiere, ocr_nachholen
from app.config import get_settings
from app.db import Base
from app.models import Beleg, Geschaeftspartner, MailImport

OCR_TEXT = (
    "Muster GmbH\n"
    "Musterstraße 1, 50667 Köln\n"
    "Rechnungsnummer 4711\n"
    "Rechnungsdatum 01.10.2026\n"
    "Gesamtbetrag 11,50 EUR\n"
)


@pytest.fixture()
def session(tmp_path, monkeypatch):
    monkeypatch.setenv("BELEG_ORDNER", str(tmp_path))
    monkeypatch.setenv("MUSTANG_JAR", "")
    monkeypatch.setenv("MUSTANG_JAVA", "")
    get_settings.cache_clear()
    engine = create_engine("sqlite://", future=True)

    @event.listens_for(engine, "connect")
    def _fk(dbapi_connection, _record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, expire_on_commit=False, future=True)
    with factory() as db:
        yield db
    get_settings.cache_clear()


def _pdf_mit_text() -> bytes:
    import pymupdf

    doc = pymupdf.open()
    try:
        seite = doc.new_page()
        seite.insert_text((72, 72), "Rechnung 4711\nGesamtbetrag 11,50 EUR\n" * 4)
        return doc.tobytes()
    finally:
        doc.close()


def _pdf_ohne_text() -> bytes:
    import pymupdf

    doc = pymupdf.open()
    try:
        doc.new_page()
        return doc.tobytes()
    finally:
        doc.close()


def _bild() -> bytes:
    import io

    from PIL import Image, ImageDraw

    bild = Image.new("RGB", (400, 200), "white")
    ImageDraw.Draw(bild).rectangle([20, 20, 380, 180], outline="black", width=3)
    puffer = io.BytesIO()
    bild.save(puffer, format="PNG")
    return puffer.getvalue()


def _ohne_tesseract(monkeypatch):
    monkeypatch.setattr(ocr_modul, "tesseract_pfad", lambda: None)


def _mit_ocr(monkeypatch, text: str = OCR_TEXT):
    def fake_tesseract(args, eingabe=None):
        assert eingabe is None or isinstance(eingabe, bytes)
        if "--list-langs" in args:
            return b"List of available languages (2):\neng\ndeu\n"
        assert eingabe, "OCR ohne Bilddaten aufgerufen"
        return text.encode("utf-8")

    monkeypatch.setattr(ocr_modul, "tesseract_pfad", lambda: "/usr/bin/tesseract")
    monkeypatch.setattr(ocr_modul, "_tesseract", fake_tesseract)


def _mail_mit_anhang() -> bytes:
    nachricht = EmailMessage()
    nachricht["Subject"] = "Ihre Rechnung 4711"
    nachricht["From"] = "rechnungen@beispiel.de"
    nachricht["To"] = "belege@firma.de"
    nachricht["Message-ID"] = "<4711@beispiel.de>"
    nachricht.set_content("Anbei Ihre Rechnung als PDF.")
    nachricht.add_attachment(
        _pdf_mit_text(),
        maintype="application",
        subtype="pdf",
        filename="Rechnung-4711.pdf",
    )
    return nachricht.as_bytes()


def test_pdf_mit_text_braucht_kein_ocr():
    inhalt = _pdf_mit_text()
    assert postfach is not None
    assert ocr_modul.braucht_ocr("rechnung.pdf", inhalt) is False
    text, status, _hinweis = ocr_modul.text_ermitteln("rechnung.pdf", inhalt)
    assert status == "text"
    assert "4711" in text


def test_pdf_ohne_text_braucht_ocr():
    assert ocr_modul.braucht_ocr("scan.pdf", _pdf_ohne_text()) is True
    assert ocr_modul.braucht_ocr("bon.jpg", _bild()) is True
    assert ocr_modul.braucht_ocr("notiz.txt", "hallo".encode()) is False


def test_import_bild_ohne_tesseract(session, monkeypatch):
    _ohne_tesseract(monkeypatch)
    ergebnis = importiere(session, "bon.jpg", _bild(), "beleg", "scan")
    beleg = session.get(Beleg, ergebnis["beleg_id"])
    assert beleg is not None
    assert beleg.text_auszug == ""
    assert beleg.ocr_status == "ohne"
    assert "OCR" in (beleg.pruefung or "")


def test_import_bild_mit_ocr(session, monkeypatch):
    _mit_ocr(monkeypatch)
    ergebnis = importiere(session, "bon.jpg", _bild(), "beleg", "scan")
    beleg = session.get(Beleg, ergebnis["beleg_id"])
    assert beleg is not None
    assert beleg.ocr_status == "ocr"
    assert "Gesamtbetrag" in (beleg.text_auszug or "")
    assert beleg.betrag == Decimal("11.50")
    assert beleg.datum == date(2026, 10, 1)
    assert beleg.rechnungsnummer == "4711"


def test_import_defektes_pdf_stuerzt_nicht_ab(session, monkeypatch):
    _ohne_tesseract(monkeypatch)
    ergebnis = importiere(session, "kaputt.pdf", b"kein-pdf-inhalt", "beleg", "scan")
    beleg = session.get(Beleg, ergebnis["beleg_id"])
    assert beleg is not None
    assert beleg.ocr_status in {"ohne", "text"}


def test_weisser_seitenrand_wird_abgeschnitten():
    import io

    from PIL import Image

    bild = Image.new("RGB", (800, 1000), (255, 255, 255))
    for x in range(300, 500):
        for y in range(100, 900):
            bild.putpixel((x, y), (20, 20, 20))
    puffer = io.BytesIO()
    bild.save(puffer, format="PNG")
    neu = Image.open(io.BytesIO(ocr_modul._weissen_rand_abschneiden(puffer.getvalue())))
    assert neu.size[0] < 250
    assert neu.size[1] > 700


def test_ocr_wiederholt_mit_abgeschnittenem_rand(monkeypatch):
    import io

    from PIL import Image

    bild = Image.new("RGB", (400, 400), (255, 255, 255))
    for x in range(150, 250):
        for y in range(40, 360):
            bild.putpixel((x, y), (10, 10, 10))
    puffer = io.BytesIO()
    bild.save(puffer, format="PNG")
    aufrufe = {"n": 0}

    def fake(_png: bytes) -> str:
        aufrufe["n"] += 1
        if aufrufe["n"] == 1:
            return ""
        return "Gesamtbetrag 51,48 EUR\n" * 3

    monkeypatch.setattr(ocr_modul, "_ocr_png", fake)
    assert "51,48" in ocr_modul._ocr_png_mit_zuschnitt(puffer.getvalue())
    assert aufrufe["n"] == 2


def test_ocr_nachholen(session, monkeypatch):
    _ohne_tesseract(monkeypatch)
    ergebnis = importiere(session, "bon.jpg", _bild(), "beleg", "scan")
    beleg_id = ergebnis["beleg_id"]
    assert session.get(Beleg, beleg_id).ocr_status == "ohne"
    _mit_ocr(monkeypatch)
    beleg = ocr_nachholen(session, beleg_id)
    assert beleg.ocr_status == "ocr"
    assert "Gesamtbetrag" in (beleg.text_auszug or "")
    assert beleg.betrag == Decimal("11.50")


def test_eingebettete_mailbilder_werden_nicht_importiert():
    nachricht = EmailMessage()
    nachricht["Subject"] = "Rechnung mit Signatur"
    nachricht["From"] = "rechnung@firma.de"
    nachricht.set_content("Anbei die Rechnung.")
    nachricht.add_related(b"logo", maintype="image", subtype="png", cid="logo", filename="logo.png")
    nachricht.add_attachment(_pdf_mit_text(), maintype="application", subtype="pdf", filename="Invoice.pdf")
    nachricht.add_attachment(b"\x89PNG", maintype="image", subtype="png", filename="image001.png")
    nachricht.add_attachment(b"\xff\xd8", maintype="image", subtype="jpeg", filename="image004.jpg")
    nachricht.add_attachment(b"\xff\xd8scan", maintype="image", subtype="jpeg", filename="IMG_1234.jpg")
    namen = [name for name, _inhalt in postfach.anhaenge_aus_mail(nachricht)]
    assert namen == ["Invoice.pdf", "IMG_1234.jpg"]


def test_csv_anhang_wird_nicht_importiert():
    nachricht = EmailMessage()
    nachricht.set_content("Rechnung und Tabelle.")
    nachricht.add_attachment(b"a;b\n1;2\n", maintype="text", subtype="csv", filename="1000001_invoice.csv")
    nachricht.add_attachment(_pdf_mit_text(), maintype="application", subtype="pdf", filename="1000001_invoice.pdf")
    namen = [name for name, _inhalt in postfach.anhaenge_aus_mail(nachricht)]
    assert namen == ["1000001_invoice.pdf"]


def test_mail_anhaenge_werden_erkannt():
    from email import message_from_bytes

    anhaenge = postfach.anhaenge_aus_mail(message_from_bytes(_mail_mit_anhang()))
    assert len(anhaenge) == 1
    assert anhaenge[0][0] == "Rechnung-4711.pdf"
    assert anhaenge[0][1].lstrip().startswith(b"%PDF")


class _FakeImap:
    def __init__(self, mails: list[bytes]):
        self.mails = mails
        self.gesehen: set[str] = set()
        self.verschoben: list[tuple[str, str]] = []
        self.ordner: set[str] = set()

    def login(self, _benutzer, _passwort):
        return ("OK", [b"ok"])

    def select(self, _ordner, readonly=False):
        return ("OK", [str(len(self.mails)).encode()])

    def search(self, _zeichensatz, *kriterien):
        if "UNSEEN" in kriterien:
            nummern = [str(i + 1) for i in range(len(self.mails)) if str(i + 1) not in self.gesehen]
        else:
            nummern = [str(i + 1) for i in range(len(self.mails))]
        return ("OK", [" ".join(nummern).encode()])

    def fetch(self, nummer, _teile):
        roh = self.mails[int(nummer) - 1]
        return ("OK", [(f'{nummer} (RFC822 {{{len(roh)}}}'.encode(), roh), b")"])

    def store(self, nummer, _befehl, _flags):
        self.gesehen.add(str(nummer))
        return ("OK", [b"ok"])

    def status(self, ziel, _felder):
        if ziel in self.ordner:
            return ("OK", [f"{ziel} (MESSAGES 0)".encode()])
        return ("NO", [b"Mailbox doesn't exist"])

    def copy(self, nummer, ziel):
        if ziel not in self.ordner:
            return ("NO", [b"[TRYCREATE] Mailbox doesn't exist"])
        self.verschoben.append((str(nummer), ziel))
        return ("OK", [b"ok"])

    def create(self, ziel):
        self.ordner.add(ziel)
        return ("OK", [b"ok"])

    def subscribe(self, _ziel):
        return ("OK", [b"ok"])

    def expunge(self):
        for nummer, _ziel in self.verschoben:
            self.gesehen.add(nummer)
        return ("OK", [b"ok"])

    def close(self):
        return ("OK", [b"ok"])

    def logout(self):
        return ("OK", [b"ok"])


def _leere_mail() -> bytes:
    nachricht = EmailMessage()
    nachricht["Subject"] = "Hallo"
    nachricht["From"] = "kollege@firma.de"
    nachricht["Message-ID"] = "<hallo@firma.de>"
    nachricht.set_content("Nur Text, kein Anhang.")
    return nachricht.as_bytes()


def test_abrufen_importiert_neu_und_ignoriert_duplikat(session, monkeypatch):
    fake = _FakeImap([_mail_mit_anhang(), _leere_mail()])
    monkeypatch.setattr(postfach, "_verbindung", lambda einstellungen: fake)
    einstellungen = {
        "host": "mail.beispiel.de",
        "port": 993,
        "benutzer": "belege",
        "passwort": "geheim",
        "tls": True,
        "ordner": "INBOX",
        "erledigt": "Erledigt",
        "quelle": "eingang",
    }
    erstes = postfach.abrufen(session, einstellungen)
    assert erstes["mails"] == 2
    assert erstes["dateien"] == 1
    assert erstes["neu"] == 1
    assert len(fake.verschoben) == 2
    assert session.scalar(select(MailImport).where(MailImport.betreff.like("%4711%"))) is not None
    zweites = postfach.abrufen(session, einstellungen)
    assert zweites["mails"] == 0
    assert zweites["neu"] == 0
    assert len(session.scalars(select(Beleg)).all()) == 1


def test_fehlender_erledigt_ordner_wird_angelegt_und_alte_mail_verschoben(session, monkeypatch):
    fake = _FakeImap([_mail_mit_anhang()])
    fake.gesehen.add("1")
    session.add(MailImport(
        message_id="<4711@beispiel.de>",
        betreff="Ihre Rechnung 4711",
        absender="rechnungen@beispiel.de",
        dateien=1,
        beleg_ids_json="[]",
        zeitpunkt=datetime(2026, 10, 1, 10, 0),
    ))
    session.flush()
    monkeypatch.setattr(postfach, "_verbindung", lambda einstellungen: fake)
    ergebnis = postfach.abrufen(session, {
        "host": "mail.beispiel.de",
        "port": 993,
        "benutzer": "belege",
        "passwort": "geheim",
        "tls": True,
        "ordner": "INBOX",
        "erledigt": "Erledigt",
        "quelle": "eingang",
    })
    assert "Erledigt" in fake.ordner
    assert fake.verschoben == [("1", "Erledigt")]
    assert ergebnis["dateien"] == 0
    assert ergebnis["neu"] == 0
    assert ergebnis["fehler"] == []


def test_abrufen_ohne_verbindung_meldet_fehler(session, monkeypatch):
    def kaputt(_einstellungen):
        raise ConnectionError("mail.beispiel.de: Verbindungsaufbau abgelehnt")

    monkeypatch.setattr(postfach, "_verbindung", kaputt)
    with pytest.raises(RuntimeError, match="nicht erreichbar"):
        postfach.abrufen(session, {"host": "mail.beispiel.de", "ordner": "INBOX", "quelle": "eingang"})


def test_upload_api_token(session):
    import asyncio
    from io import BytesIO

    from fastapi import HTTPException
    from starlette.datastructures import Headers, UploadFile

    from app.config import get_settings
    from app.import_api import beleg_import, token_pruefen

    settings = get_settings()
    alt = settings.beleg_upload_token
    pdf = _pdf_mit_text()

    def datei(name: str, inhalt: bytes, typ: str) -> UploadFile:
        return UploadFile(file=BytesIO(inhalt), filename=name, headers=Headers({"content-type": typ}))

    try:
        settings.beleg_upload_token = ""
        with pytest.raises(HTTPException) as ohne:
            token_pruefen(None)
        assert ohne.value.status_code == 503
        settings.beleg_upload_token = "geheim-token"
        with pytest.raises(HTTPException) as falsch:
            token_pruefen("Bearer falsch")
        assert falsch.value.status_code == 401
        token_pruefen("Bearer geheim-token")
        ok = asyncio.run(beleg_import(datei("rechnung.pdf", pdf, "application/pdf"), "eingang", "beleg", session))
        assert ok["neu"] is True
        nochmal = asyncio.run(beleg_import(datei("rechnung.pdf", pdf, "application/pdf"), "eingang", "beleg", session))
        assert nochmal["neu"] is False
        with pytest.raises(HTTPException) as kein_pdf:
            asyncio.run(beleg_import(datei("notiz.txt", b"kein pdf", "text/plain"), "eingang", "beleg", session))
        assert kein_pdf.value.status_code == 400
    finally:
        settings.beleg_upload_token = alt


def test_fehlermeldung_ohne_passwort():
    text = postfach._fehler_saeubern("Anmeldung mit geheim-123 fehlgeschlagen", "geheim-123")
    assert "geheim-123" not in text


def test_anhang_muster_treffen_teilstring_und_glob():
    assert postfach.anhang_muster_treffen("2026_11 IB.pdf", "IB.pdf")
    assert postfach.anhang_muster_treffen("2026_11 OB.pdf", "* OB.pdf")
    assert not postfach.anhang_muster_treffen("1000002.pdf", "IB.pdf\nOB.pdf")
    assert postfach.anhang_muster_treffen("Rechnung_IB.pdf", "*_IB.pdf")
    assert not postfach.anhang_muster_treffen("Rechnung.pdf", "*_IB.pdf")


def _mail_mit_mehreren_anhaengen() -> bytes:
    nachricht = EmailMessage()
    nachricht["Subject"] = "Musterlieferant Rechnung"
    nachricht["From"] = "rechnung@musterlieferant.example"
    nachricht["To"] = "belege@firma.de"
    nachricht["Message-ID"] = "<musterlieferant@beispiel.de>"
    nachricht.set_content("Mehrere Anhänge.")
    pdf = _pdf_mit_text()
    nachricht.add_attachment(pdf, maintype="application", subtype="pdf", filename="1000002.pdf")
    nachricht.add_attachment(pdf + b"\x00", maintype="application", subtype="pdf", filename="2026_11 IB.pdf")
    nachricht.add_attachment(pdf + b"\x01", maintype="application", subtype="pdf", filename="2026_11 OB.pdf")
    return nachricht.as_bytes()


def test_abrufen_ueberspringt_ignorierte_dateinamen(session, monkeypatch):
    session.add(Geschaeftspartner(name="Musterlieferant GmbH", anhang_ignore="IB.pdf\nOB.pdf"))
    session.flush()
    fake = _FakeImap([_mail_mit_mehreren_anhaengen()])
    monkeypatch.setattr(postfach, "_verbindung", lambda einstellungen: fake)
    ergebnis = postfach.abrufen(session, {
        "host": "mail.beispiel.de",
        "port": 993,
        "benutzer": "belege",
        "passwort": "geheim",
        "tls": True,
        "ordner": "INBOX",
        "erledigt": "",
        "quelle": "eingang",
    })
    assert ergebnis["dateien"] == 1
    assert ergebnis["neu"] == 1
    belege = list(session.scalars(select(Beleg)))
    assert len(belege) == 1
    assert belege[0].dateiname == "1000002.pdf"


def _mail_ohne_anhang(absender: str, kennung: str, text: str = "Rechnung 4711\nGesamtbetrag 11,50 EUR", html: bool = False) -> bytes:
    nachricht = EmailMessage()
    nachricht["Subject"] = "Rechnung per Mail"
    nachricht["From"] = absender
    nachricht["Date"] = "Thu, 01 Oct 2026 10:00:00 +0200"
    nachricht["Message-ID"] = kennung
    if html:
        nachricht.set_content(f"<p>{text}</p>", subtype="html")
    else:
        nachricht.set_content(text)
    return nachricht.as_bytes()


def _abruf(session, monkeypatch, mails: list[bytes], pdf_absender: str) -> dict:
    fake = _FakeImap(mails)
    monkeypatch.setattr(postfach, "_verbindung", lambda einstellungen: fake)
    return postfach.abrufen(session, {
        "host": "mail.beispiel.de",
        "port": 993,
        "benutzer": "belege",
        "passwort": "geheim",
        "tls": True,
        "ordner": "INBOX",
        "erledigt": "",
        "quelle": "eingang",
        "pdf_absender": pdf_absender,
    })


def test_mail_ohne_anhang_wird_pdf_wenn_absender_passt(session, monkeypatch):
    ergebnis = _abruf(
        session,
        monkeypatch,
        [_mail_ohne_anhang("Rechnung <rechnungen@beispiel.de>", "<pdf-mail@beispiel.de>")],
        "rechnungen@beispiel.de",
    )
    assert ergebnis["neu"] == 1
    assert ergebnis["dateien"] == 1
    belege = session.scalars(select(Beleg)).all()
    assert len(belege) == 1
    assert belege[0].dateiname.startswith("Rechnung")
    assert belege[0].dateiname.endswith(".pdf")
    assert "11,50" in (belege[0].text_auszug or "") or "4711" in (belege[0].text_auszug or "")


def test_zaehlpixel_wird_aus_dem_html_entfernt():
    html = (
        '<img src="https://u.example.sendgrid.net/wf/open" width="1" height="1">'
        '<img src="https://cdn.example/logo.png" width="160" alt="Lime">'
    )
    neu = postfach._zaehlpixel_entfernen(html)
    assert "sendgrid" not in neu
    assert "logo.png" in neu


def test_html_mail_behaelt_bild_und_ignoriert_zaehlpixel():
    import io

    import pymupdf
    from PIL import Image

    puff = io.BytesIO()
    Image.new("RGB", (40, 20), (5, 197, 0)).save(puff, format="PNG")
    png = puff.getvalue()
    geholt: list[str] = []

    def laden(url: str) -> bytes:
        geholt.append(url)
        return png

    html = (
        "<p>Rechnung 4711 Gesamtbetrag 11,50 EUR</p>"
        '<img src="https://cdn.example/logo.png" width="40" height="20" alt="Logo">'
        '<img src="https://u.example.sendgrid.net/wf/open" width="1" height="1">'
    )
    pdf = postfach.html_als_pdf(html, bild_holen=laden)
    assert geholt == ["https://cdn.example/logo.png"]
    assert "4711" in postfach._pdf_text(pdf)
    dokument = pymupdf.open(stream=pdf, filetype="pdf")
    assert dokument[0].get_images()


def test_mail_ohne_anhang_html_und_domain(session, monkeypatch):
    ergebnis = _abruf(
        session,
        monkeypatch,
        [_mail_ohne_anhang("Newsletter <news@firma.de>", "<html-mail@firma.de>", html=True)],
        "@firma.de",
    )
    assert ergebnis["neu"] == 1
    beleg = session.scalars(select(Beleg)).one()
    assert "4711" in (beleg.text_auszug or "")


def test_mail_ohne_anhang_anderer_absender_bleibt_liegen(session, monkeypatch):
    ergebnis = _abruf(
        session,
        monkeypatch,
        [_mail_ohne_anhang("kollege@andere.de", "<fremd@andere.de>")],
        "rechnungen@beispiel.de",
    )
    assert ergebnis["dateien"] == 0
    assert ergebnis["neu"] == 0
    assert session.scalars(select(Beleg)).all() == []


def test_mail_mit_pdf_bleibt_beim_anhang(session, monkeypatch):
    ergebnis = _abruf(session, monkeypatch, [_mail_mit_anhang()], "rechnungen@beispiel.de")
    assert ergebnis["neu"] == 1
    belege = session.scalars(select(Beleg)).all()
    assert len(belege) == 1
    assert belege[0].dateiname == "Rechnung-4711.pdf"


def test_postfach_speichern_ohne_passwort_rueckgabe(tmp_path, monkeypatch):
    datei = tmp_path / "buchhaltung.env"
    datei.write_text("SMTP_HOST=bleibt\nIMAP_HOST=alt\nIMAP_PASSWORD=alt-geheim\n", encoding="utf-8")
    monkeypatch.setenv("BUCHHALTUNG_ENV_DATEI", str(datei))
    settings = get_settings()
    vorher = (settings.imap_host, settings.imap_password, settings.imap_ordner)
    try:
        antwort = postfach.postfach_speichern("mail.beispiel.de", 993, "belege", "INBOX", "Erledigt", "eingang", True, "")
        text = datei.read_text(encoding="utf-8")
        assert "SMTP_HOST=bleibt\n" in text
        assert "IMAP_PASSWORD=alt-geheim\n" in text
        assert "IMAP_HOST=mail.beispiel.de\n" in text
        assert "passwort" not in antwort or antwort.get("passwort_gesetzt") is True
        assert "alt-geheim" not in str(antwort)
        mit = postfach.postfach_speichern("mail.beispiel.de", 993, "belege", "INBOX", "", "eingang", True, "neu-geheim")
        assert mit["passwort_gesetzt"] is True
        assert "IMAP_PASSWORD=neu-geheim\n" in datei.read_text(encoding="utf-8")
    finally:
        settings.imap_host, settings.imap_password, settings.imap_ordner = vorher
