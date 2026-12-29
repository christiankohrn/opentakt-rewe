import io
import os
import re
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.pdfmetrics import registerFontFamily
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

from app.domain import (
    format_euro,
    format_menge,
    mahnung_daten,
    mwst_satz,
    pdf_betraege,
    reverse_charge_text,
    sortierte_positionen,
)
from app.epc import epc_payload
from app.models import Rechnung
from app.seller import STANDARD_STAMMDATEN, RechnungsLayout, Stammdaten
from app.zugferd import xrechnung_xml

# Standard ist rein schwarz-weiß. Briefpapier und Fußzeilenfarbe kommen über
# RechnungsLayout dazu, aber nur in der Fassung an Kunden.
PAGE_W, PAGE_H = A4
SRGB = Path(__file__).with_name("srgb.icc")
BLACK = (0, 0, 0)

X_LEFT = 56.4
X_BEZ = 118.8
X_EP = 424.9
X_GESAMT = 495.8
X_RIGHT = 566.6
X_TEXT = 57.8
X_MITTE = 311.5
X_MENGE = 56.4
X_BEZ_TEXT = 118.8
X_FREITEXT = 134.0
FREITEXT_BREITE = 319.0
X_RECHTS = 450.0
X_TELEFON = 480.1
X_LEISTUNG = 74.5

Y_ABSENDER = 155.9
Y_ANSCHRIFT = 170.1
Y_TITEL = 311.8
Y_LEISTUNG = 324.6
Y_TEL = 334.5
Y_MAIL = 345.8
Y_KOPF = 382.7
Y_EINLEITUNG = 398.3
Y_ERSTE_ZEILE = 420.9
Y_SUMME = 697.2
Y_UEBERTRAG = 715.0
Y_ZAHLUNG = 734.2
Y_ZUGFERD = 756.4
Y_TAETIGKEIT = 755.3
Y_ZAHLCODE = 773.5
Y_BANK = 773.5
Y_IBAN = 785.0
Y_STEUER = 796.5
Y_SEITE = 802.1

LINIE = 0.75
KOPF_HOEHE = 14.1
SUMME_HOEHE = 32.5
ZEILE = 16.8
FREITEXT_ERSTE = 12.8
FREITEXT_WEITER = 11.5
NACH_FREITEXT = 17.0
# Unterkante der Positionen. Auf der letzten Seite braucht der Summenblock Platz.
ZEILEN_ENDE = 704.3
ZEILEN_ENDE_LETZTE = 692.0
HINWEIS_ZEILE = 11.5
# Folgeseiten an Kunden: nur Titel und Tabellenkopf, dafür mehr Platz.
Y_FOLGE_TITEL = 279.3
Y_FOLGE_KOPF = 309.2
Y_FOLGE_UEBERTRAG = 328.0
Y_FOLGE_ERSTE_ZEILE = 346.15
STORNO_VERSATZ = 12.7

_FONTS: tuple[str, str] | None = None


def _fonts() -> tuple[str, str]:
    global _FONTS
    if _FONTS is not None:
        return _FONTS
    candidates = [
        (r"C:\Windows\Fonts\arial.ttf", r"C:\Windows\Fonts\arialbd.ttf", "BuchArial", "BuchArial-Bold"),
        (
            "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
            "BuchLiberation",
            "BuchLiberation-Bold",
        ),
        (
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
            "BuchDejaVu",
            "BuchDejaVu-Bold",
        ),
    ]
    registered = set(pdfmetrics.getRegisteredFontNames())
    for regular, bold, name, bold_name in candidates:
        if os.path.exists(regular) and os.path.exists(bold):
            if name not in registered:
                pdfmetrics.registerFont(TTFont(name, regular))
                pdfmetrics.registerFont(TTFont(bold_name, bold))
                registerFontFamily(name, normal=name, bold=bold_name, italic=name, boldItalic=bold_name)
            _FONTS = (name, bold_name)
            return _FONTS
    _FONTS = ("Helvetica", "Helvetica-Bold")
    return _FONTS


def _ascent(size: float) -> float:
    # Fest statt aus der Schriftdatei: Arial und Liberation Sans sind gleich breit,
    # melden aber verschiedene Oberlängen, und der Text säße je nach Server anders.
    return 0.905 * size


def _text(
    c: canvas.Canvas,
    font: str,
    size: float,
    x: float,
    top: float,
    text: str,
    align: str = "left",
    right: float | None = None,
    farbe: tuple[float, float, float] = BLACK,
) -> None:
    if not text:
        return
    c.setFillColorRGB(*farbe)
    c.setFont(font, size)
    baseline = PAGE_H - (top + _ascent(size))
    if align == "right":
        c.drawRightString(right if right is not None else x, baseline, text)
    elif align == "center":
        c.drawCentredString(x, baseline, text)
    else:
        c.drawString(x, baseline, text)


def _wrap(text: str, font: str, size: float, width: float) -> list[str]:
    lines: list[str] = []
    for absatz in (text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        words = absatz.split()
        if not words:
            # Höchstens zwei Leerzeilen am Stück, eingefügte Texte bringen oft mehr mit.
            if lines[-2:] != ["", ""]:
                lines.append("")
            continue
        current = ""
        for word in words:
            # Auch nach einem Bindestrich im Wort darf umgebrochen werden.
            for nr, teil in enumerate(re.findall(r".{2,}?-+(?=\w)|.+$", word)):
                trenner = " " if nr == 0 and current else ""
                trial = f"{current}{trenner}{teil}"
                if not current or pdfmetrics.stringWidth(trial, font, size) <= width:
                    current = trial
                else:
                    lines.append(current)
                    current = teil
        lines.append(current)
    while lines and not lines[-1]:
        lines.pop()
    return lines


def _hintergrund(c: canvas.Canvas, layout: RechnungsLayout) -> None:
    if not (layout.nutze_briefpapier and layout.briefpapier):
        return
    from reportlab.lib.utils import ImageReader

    c.drawImage(ImageReader(io.BytesIO(layout.briefpapier)), 0, 0, width=PAGE_W, height=PAGE_H)


def _farbe(wert: str) -> tuple[float, float, float]:
    roh = (wert or "").lstrip("#")
    try:
        return tuple(int(roh[i : i + 2], 16) / 255 for i in (0, 2, 4)) if len(roh) == 6 else BLACK
    except ValueError:
        return BLACK


def _anschrift(c: canvas.Canvas, font: str, rechnung: Rechnung, stamm: Stammdaten, layout: RechnungsLayout) -> None:
    if layout.zeige_absenderzeile and stamm.absenderzeile:
        _text(
            c,
            font,
            6,
            X_TEXT,
            Y_ABSENDER,
            stamm.absenderzeile,
        )
    top = Y_ANSCHRIFT
    for zeile in (rechnung.name1, rechnung.name2, rechnung.name3, rechnung.strasse):
        if (zeile or "").strip():
            _text(c, font, 10, X_TEXT, top, zeile.strip())
            top += 12.7
    ort = f"{rechnung.plz or ''} {rechnung.ort or ''}".strip()
    if ort:
        if (rechnung.strasse or "").strip():
            top += 4.4
        _text(c, font, 10, X_TEXT, top, ort)


def _rahmen(c: canvas.Canvas, top: float, hoehe: float) -> None:
    c.rect(X_LEFT + LINIE / 2, PAGE_H - top - hoehe + LINIE / 2, X_RIGHT - X_LEFT - LINIE, hoehe - LINIE, stroke=1, fill=0)


def _spaltenkopf(c: canvas.Canvas, font: str, top: float, einzug: float = 1.4) -> None:
    c.setStrokeColorRGB(0, 0, 0)
    c.setLineWidth(0.75)
    _rahmen(c, top, KOPF_HOEHE)
    for x in (X_BEZ, X_EP, X_GESAMT):
        c.line(x - LINIE / 2, PAGE_H - top, x - LINIE / 2, PAGE_H - top - KOPF_HOEHE)
    text_top = top + 0.7
    _text(c, font, 10, 57.2 + einzug, text_top, "Anzahl")
    _text(c, font, 10, X_BEZ + einzug, text_top, "Bezeichnung")
    _text(c, font, 10, X_EP, text_top, "EP", align="right", right=X_GESAMT - 0.8)
    _text(c, font, 10, X_GESAMT, text_top, "Gesamt", align="right", right=X_RIGHT - 0.6)


def _summenblock(c: canvas.Canvas, font: str, bold: str, netto: Decimal, mwst: Decimal, brutto: Decimal, prozent: str, top: float = Y_SUMME) -> None:
    c.setStrokeColorRGB(0, 0, 0)
    c.setLineWidth(LINIE)
    bottom = PAGE_H - top - SUMME_HOEHE
    _rahmen(c, top, SUMME_HOEHE)
    for x in (X_BEZ, X_GESAMT):
        c.line(x - LINIE / 2, bottom, x - LINIE / 2, bottom + SUMME_HOEHE)
    _text(c, font, 10, 58.6, top + 2.1, "Netto")
    _text(c, font, 10, 120.2, top + 2.9, prozent)
    _text(c, bold, 10, X_GESAMT, top + 2.9, "Summe", align="right", right=X_RIGHT - 2)
    _text(c, font, 10, 58.6, top + 17.6, format_euro(netto))
    _text(c, font, 10, 120.2, top + 17.6, format_euro(mwst))
    _text(c, bold, 10, X_GESAMT, top + 17.6, format_euro(brutto), align="right", right=X_RIGHT - 2)


def _bankblock(
    c: canvas.Canvas,
    font: str,
    bold: str,
    stamm: Stammdaten,
    layout: RechnungsLayout,
    seite: int,
    seiten: int,
    zugferd: bool,
) -> None:
    farbe = _farbe(layout.fusszeile_farbe)
    if zugferd:
        _text(c, bold, 10, X_TEXT, Y_ZUGFERD, "Elektronische Rechnung im Format ZUGFeRD (Profil XRechnung)")
    elif layout.zeige_fusszeile and stamm.fusszeile:
        _text(c, bold, 9.75, X_MITTE, Y_TAETIGKEIT, stamm.fusszeile, align="center", farbe=farbe)
    if layout.zeige_fusszeile:
        bank = stamm.bank
        mitte = X_MITTE
        if bank.name:
            _text(c, font, 10, mitte, Y_BANK, bank.name, align="center", farbe=farbe)
        iban_bic = "   ".join(
            t for t in (f"IBAN {bank.iban}" if bank.iban else "", f"BIC {bank.bic}" if bank.bic else "") if t
        )
        if iban_bic:
            _text(c, font, 10, mitte, Y_IBAN, iban_bic, align="center", farbe=farbe)
        steuer_ust = "   ".join(
            t
            for t in (
                f"Steuer-Nr. {stamm.steuernummer}" if stamm.steuernummer else "",
                f"USt-ID: {stamm.ust_id}" if stamm.ust_id else "",
            )
            if t
        )
        if steuer_ust:
            _text(c, font, 10, mitte, Y_STEUER, steuer_ust, align="center", farbe=farbe)
    _text(c, bold, 10 if zugferd else 9.75, X_RIGHT - 1.4, Y_SEITE, f"Seite {seite} von {seiten}", align="right", right=X_RIGHT - 1.4, farbe=farbe)


def _qr(c: canvas.Canvas, payload: str) -> None:
    import segno
    from reportlab.lib.utils import ImageReader

    buffer = io.BytesIO()
    segno.make(payload, error="m").save(buffer, kind="png", scale=6, border=0)
    buffer.seek(0)
    c.drawImage(ImageReader(buffer), 108, PAGE_H - Y_ZAHLCODE - 36, width=36, height=36, mask="auto")


class _Zeile:
    """Eine Position oder, nach einem Seitenumbruch im Freitext, deren Rest."""

    def __init__(self, menge: str, bezeichnung: list[str], freitext: list[str], ep: str | None, gesamt: str | None, wert: Decimal):
        self.menge = menge
        self.bezeichnung = bezeichnung
        self.freitext = freitext
        self.ep = ep
        self.gesamt = gesamt
        self.wert = wert

    @property
    def freitext_versatz(self) -> float:
        """Abstand vom Zeilenanfang bis zur ersten Freitextzeile."""
        if not self.bezeichnung:
            return 0.0
        return FREITEXT_ERSTE + (len(self.bezeichnung) - 1) * FREITEXT_WEITER

    @property
    def vorschub(self) -> float:
        if not self.freitext:
            return ZEILE + max(0, len(self.bezeichnung) - 1) * FREITEXT_WEITER
        return self.freitext_versatz + FREITEXT_WEITER * (len(self.freitext) - 1) + NACH_FREITEXT

    def teilen(self, platz: float) -> "tuple[_Zeile, _Zeile] | None":
        """Freitext so teilen, dass der erste Teil in `platz` passt."""
        zeilen = int((platz - self.freitext_versatz) // FREITEXT_WEITER)
        if zeilen < 1 or zeilen >= len(self.freitext):
            return None
        rest = self.freitext[zeilen:]
        while rest and not rest[0]:
            rest = rest[1:]
        return (
            _Zeile(self.menge, self.bezeichnung, self.freitext[:zeilen], self.ep, self.gesamt, self.wert),
            _Zeile("", [], rest, None, None, Decimal("0")),
        )


def _zeilen(rechnung: Rechnung, font: str) -> list[_Zeile]:
    breite_bez = X_EP - X_BEZ_TEXT
    zeilen = []
    for position in sortierte_positionen(rechnung):
        menge = Decimal(position.menge)
        sichtbar = menge != 0
        menge_text = ""
        if sichtbar:
            menge_text = format_menge(menge)
            if (position.mengeneinheit or "").strip():
                menge_text = f"{menge_text} {position.mengeneinheit.strip()}"
        wert = menge * Decimal(position.preis)
        ep = format_euro(Decimal(position.preis)) if sichtbar and menge != 1 else None
        gesamt = format_euro(wert) if sichtbar else None
        zeilen.append(
            _Zeile(
                menge_text,
                _wrap(position.bezeichnung or "", font, 10, breite_bez) or [""],
                _wrap(position.freitext or "", font, 10, FREITEXT_BREITE),
                ep,
                gesamt,
                wert if sichtbar else Decimal("0"),
            )
        )
    return zeilen


def _packen(zeilen: list[_Zeile], start_folge: float = Y_ERSTE_ZEILE, ende_letzte: float = ZEILEN_ENDE_LETZTE) -> list[list[_Zeile]]:
    """Positionen auf Seiten verteilen. Lange Freitexte laufen auf der nächsten Seite weiter."""
    seiten: list[list[_Zeile]] = [[]]
    y = Y_ERSTE_ZEILE
    offen = list(zeilen)
    while offen:
        zeile = offen.pop(0)
        # Der Abstand unter der letzten Textzeile darf in den Fuß ragen.
        hoehe = zeile.vorschub - (NACH_FREITEXT if zeile.freitext else ZEILE) + FREITEXT_WEITER
        # Reicht der Platz nur ohne Summenblock, muss danach noch etwas folgen.
        if y + hoehe <= (ZEILEN_ENDE if offen else ende_letzte):
            seiten[-1].append(zeile)
            y += zeile.vorschub
            continue
        teile = zeile.teilen((ZEILEN_ENDE if offen or y + hoehe > ZEILEN_ENDE else ende_letzte) - y)
        if teile is not None:
            seiten[-1].append(teile[0])
            offen.insert(0, teile[1])
        elif seiten[-1]:
            offen.insert(0, zeile)
        else:
            seiten[-1].append(zeile)
        if offen:
            seiten.append([])
            y = start_folge
    return seiten


def _zeichne_zeilen(c: canvas.Canvas, font: str, zeilen: list[_Zeile], start: float) -> Decimal:
    y = start
    summe = Decimal("0")
    for zeile in zeilen:
        _text(c, font, 10, X_MENGE, y, zeile.menge)
        by = y
        for line in zeile.bezeichnung:
            _text(c, font, 10, X_BEZ_TEXT, by, line)
            by += FREITEXT_WEITER
        if zeile.ep:
            _text(c, font, 10, X_EP, y, zeile.ep, align="right", right=X_GESAMT)
        if zeile.gesamt:
            _text(c, font, 10, X_GESAMT, y, zeile.gesamt, align="right", right=X_RIGHT)
            summe += zeile.wert
        fy = y + zeile.freitext_versatz
        for line in zeile.freitext:
            _text(c, font, 10, X_FREITEXT, fy, line)
            fy += FREITEXT_WEITER
        y += zeile.vorschub
    return summe


def rechnung_pdf(
    rechnung: Rechnung,
    original: Rechnung | None = None,
    briefpapier: bool = True,
    stammdaten: Stammdaten | None = None,
    layout: RechnungsLayout | None = None,
) -> bytes:
    stamm = stammdaten or STANDARD_STAMMDATEN
    # Ohne Briefpapier entsteht die kleine Fassung für die Buchhaltung: kein Bild, keine Farbe, kein QR-Code.
    if briefpapier:
        aktives_layout = layout or RechnungsLayout(vorlage=stamm.layout_vorlage or "standard")
    else:
        aktives_layout = RechnungsLayout(vorlage=stamm.layout_vorlage or "standard", zeige_qr_code=False)
    font, bold = _fonts()
    positionen = sortierte_positionen(rechnung)
    netto, mwst, brutto = pdf_betraege(
        sum((Decimal(p.menge) * Decimal(p.preis) for p in positionen), Decimal("0")),
        rechnung.datum,
        rechnung.keine_mehrwertsteuer,
    )
    bank = stamm.bank
    storno = original is not None or rechnung.storno_zu_rechnung_id is not None
    nummer = rechnung.rechnungs_nr or ""
    if storno:
        titel = f"Storno-Rechnung Nr. {nummer}"
        original_nr = original.rechnungs_nr if original is not None and original.rechnungs_nr else ""
        untertitel = f"Stornierte Rechnung: {original_nr}"
    else:
        titel = f"Rechnung Nr. {nummer}"
        untertitel = f"Leistungszeitraum: {rechnung.leistungszeitraum or ''}"
    if rechnung.keine_mehrwertsteuer:
        prozent = "MwSt."
    else:
        prozent = f"MwSt. {int((mwst_satz(rechnung.datum) * 100).to_integral_value())}%"
    zeilen = _zeilen(rechnung, font)
    hinweis = reverse_charge_text(rechnung.keine_mehrwertsteuer, rechnung.umsatzsteuer_id)
    hinweise = hinweis.split("\n") if hinweis else []
    # Ohne Zahlungshinweis rückt der Summenblock beim Storno nach unten.
    y_summe = Y_SUMME + (STORNO_VERSATZ if storno and briefpapier else 0)
    seiten = _packen(
        zeilen,
        Y_FOLGE_ERSTE_ZEILE if briefpapier else Y_ERSTE_ZEILE,
        ZEILEN_ENDE_LETZTE + (y_summe - Y_SUMME) - len(hinweise) * HINWEIS_ZEILE,
    )
    anzahl = len(seiten)
    buffer = io.BytesIO()
    pdf = canvas.Canvas(buffer, pagesize=A4)
    pdf.setTitle(f"Rechnung {nummer}")
    pdf.setAuthor(stamm.name)
    uebertrag = Decimal("0")
    ort_prefix = f"{stamm.ort}, " if (stamm.ort or "").strip() else ""
    for index, seite in enumerate(seiten, start=1):
        letzte = index == anzahl
        kurzer_kopf = briefpapier and index > 1
        _hintergrund(pdf, aktives_layout)
        if kurzer_kopf:
            _text(pdf, bold, 9.75, X_TEXT, Y_FOLGE_TITEL, titel)
        else:
            _anschrift(pdf, font, rechnung, stamm, aktives_layout)
            _text(pdf, bold, 9.75, X_TEXT, Y_TITEL, titel)
            _text(pdf, font, 10, X_RECHTS, Y_TITEL, f"{ort_prefix}{rechnung.datum:%d.%m.%Y}")
            _text(pdf, font, 10, X_LEISTUNG, Y_LEISTUNG, untertitel)
            if aktives_layout.zeige_kontaktdaten:
                if stamm.telefon:
                    _text(pdf, font, 8.25, X_RECHTS, Y_TEL, "Tel:")
                    _text(pdf, font, 8.25, X_TELEFON, Y_TEL, stamm.telefon)
                if stamm.email:
                    _text(pdf, font, 8.25, X_RECHTS, Y_MAIL, "e-Mail:")
                    _text(pdf, font, 8.25, X_TELEFON, Y_MAIL, stamm.email)
        _spaltenkopf(pdf, font, Y_FOLGE_KOPF if kurzer_kopf else Y_KOPF, einzug=0 if kurzer_kopf else 1.4)
        start = Y_FOLGE_ERSTE_ZEILE if kurzer_kopf else Y_ERSTE_ZEILE
        if index == 1 and not storno:
            _text(pdf, font, 10, 120.2, Y_EINLEITUNG, stamm.einleitungstext or "Hiermit stellen wir Ihnen folgende Leistungen in Rechnung:")
        elif index > 1:
            _text(pdf, bold, 9.75, X_GESAMT, Y_FOLGE_UEBERTRAG if kurzer_kopf else Y_EINLEITUNG, f"Übertrag: {format_euro(uebertrag)}", align="right", right=X_RIGHT - 1.4)
        uebertrag += _zeichne_zeilen(pdf, font, seite, start)
        if letzte:
            for nr, line in enumerate(hinweise):
                _text(pdf, font, 10, X_TEXT, y_summe - 5.2 - HINWEIS_ZEILE * (len(hinweise) - nr), line)
            _summenblock(pdf, font, bold, netto, mwst, brutto, prozent, y_summe)
            if not storno and stamm.zahlungstext:
                _text(pdf, font, 10, X_TEXT, Y_ZAHLUNG, stamm.zahlungstext)
            _bankblock(pdf, font, bold, stamm, aktives_layout, index, anzahl, zugferd=True)
            if aktives_layout.zeige_qr_code and brutto != 0 and nummer and bank.iban and bank.bic:
                try:
                    payload = epc_payload(stamm.name, bank.iban, bank.bic, runde_qr(brutto), nummer)
                    _text(pdf, font, 10, X_TEXT, Y_ZAHLCODE, "Zahlcode:")
                    _qr(pdf, payload)
                except ValueError:
                    pass
        else:
            _text(pdf, bold, 9.75, X_GESAMT, Y_UEBERTRAG, f"Übertrag: {format_euro(uebertrag)}", align="right", right=X_RIGHT - 1.4)
            _bankblock(pdf, font, bold, stamm, aktives_layout, index, anzahl, zugferd=False)
        pdf.showPage()
    pdf.save()
    return _einbetten(buffer.getvalue(), xrechnung_xml(rechnung, original, stammdaten=stamm), kompakt=not briefpapier)


def runde_qr(betrag: Decimal) -> Decimal:
    return Decimal(betrag).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def mahnung_pdf(
    rechnung: Rechnung,
    heute: date,
    stammdaten: Stammdaten | None = None,
    layout: RechnungsLayout | None = None,
) -> bytes:
    stamm = stammdaten or STANDARD_STAMMDATEN
    aktives_layout = layout or RechnungsLayout(vorlage=stamm.layout_vorlage or "standard")
    font, bold = _fonts()
    daten = mahnung_daten(rechnung, heute)
    buffer = io.BytesIO()
    pdf = canvas.Canvas(buffer, pagesize=A4)
    pdf.setTitle(f"Mahnung {rechnung.rechnungs_nr or ''}")
    pdf.setAuthor(stamm.name)
    _hintergrund(pdf, aktives_layout)
    _anschrift(pdf, font, rechnung, stamm, aktives_layout)
    if aktives_layout.zeige_kontaktdaten:
        if stamm.telefon:
            _text(pdf, font, 8.25, X_RECHTS, Y_TEL, "Tel:")
            _text(pdf, font, 8.25, X_TELEFON, Y_TEL, stamm.telefon)
        if stamm.email:
            _text(pdf, font, 8.25, X_RECHTS, Y_MAIL, "e-Mail:")
            _text(pdf, font, 8.25, X_TELEFON, Y_MAIL, stamm.email)
    _text(pdf, bold, 9.75, X_TEXT, Y_TITEL, "Mahnung")
    ort_prefix = f"{stamm.ort}, " if (stamm.ort or "").strip() else ""
    _text(pdf, font, 10, X_RECHTS, Y_TITEL, f"{ort_prefix}{heute:%d.%m.%Y}")
    y = Y_KOPF
    _text(pdf, font, 10, X_TEXT, y, "Sehr geehrte Damen und Herren,")
    y += 21
    for absatz in daten["text"].split("\n"):
        if not absatz.strip():
            y += FREITEXT_WEITER
            continue
        for line in _wrap(absatz, font, 10, 505):
            _text(pdf, font, 10, X_TEXT, y, line)
            y += FREITEXT_WEITER
    y += 16
    _text(pdf, font, 10, X_TEXT, y, "Mit freundlichen Grüßen")
    _text(pdf, font, 10, X_TEXT, y + 16, stamm.name)
    _bankblock(pdf, font, bold, stamm, aktives_layout, 1, 1, zugferd=False)
    pdf.showPage()
    pdf.save()
    return buffer.getvalue()


def _mit_output_intent(pdf: bytes, icc_bytes: bytes | None = None) -> bytes:
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import ArrayObject, DecodedStreamObject, DictionaryObject, NameObject, NumberObject, create_string_object

    reader = PdfReader(io.BytesIO(pdf))
    writer = PdfWriter()
    writer.append(reader)
    profil = DecodedStreamObject()
    profil.set_data(icc_bytes if icc_bytes is not None else SRGB.read_bytes())
    profil.update({NameObject("/N"): NumberObject(3)})
    intent = DictionaryObject()
    intent.update({
        NameObject("/Type"): NameObject("/OutputIntent"),
        NameObject("/S"): NameObject("/GTS_PDFA1"),
        NameObject("/OutputConditionIdentifier"): create_string_object("sRGB IEC61966-2.1"),
        NameObject("/DestOutputProfile"): writer._add_object(profil),
    })
    writer._root_object[NameObject("/OutputIntents")] = ArrayObject([intent])
    if reader.metadata:
        writer.add_metadata({key: value for key, value in reader.metadata.items() if value})
    writer.generate_file_identifiers()
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def _einbetten(pdf: bytes, xml: bytes, kompakt: bool = False) -> bytes:
    import tempfile

    from facturx import generate_from_file

    descriptor, name = tempfile.mkstemp(suffix=".pdf")
    os.close(descriptor)
    out = name + ".facturx.pdf"
    try:
        Path(name).write_bytes(_mit_output_intent(pdf))
        generate_from_file(
            name,
            xml,
            flavor="factur-x",
            level="en16931",
            check_xsd=False,
            output_pdf_file=out,
            lang="de-DE",
            xmp_compression=kompakt,
        )
        ergebnis = Path(out).read_bytes()
        if kompakt:
            try:
                import pymupdf

                doc = pymupdf.open(stream=ergebnis, filetype="pdf")
                try:
                    ergebnis = doc.tobytes(garbage=4, deflate=True, deflate_fonts=True)
                finally:
                    doc.close()
            except Exception:
                pass
        return ergebnis
    finally:
        for path in (name, out):
            try:
                os.remove(path)
            except OSError:
                pass
