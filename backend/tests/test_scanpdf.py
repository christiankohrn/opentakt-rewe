import io
import os

import pymupdf
from PIL import Image

from app.scanpdf import beleg_verkleinern, foto_verkleinern, jpg_als_pdf, pdf_verkleinern


def _png_seite(mit_text: bool) -> bytes:
    breite, hoehe = 700, 2400
    samples = bytearray(breite * hoehe * 3)
    for i in range(0, len(samples), 3):
        samples[i] = (i * 13) & 255
        samples[i + 1] = (i * 7) & 255
        samples[i + 2] = (i * 3) & 255
    pix = pymupdf.Pixmap(pymupdf.csRGB, breite, hoehe, bytes(samples), 0)
    png = pix.tobytes("png")
    doc = pymupdf.open()
    seite = doc.new_page(width=595, height=841)
    seite.insert_image(seite.rect, stream=png)
    if mit_text:
        seite.insert_text((40, 40), "Rechnung 12345 Betrag 19,99 EUR " * 4)
    inhalt = doc.tobytes()
    doc.close()
    return inhalt


def test_foto_pdf_wird_kleiner_und_bleibt_lesbar():
    original = _png_seite(False)
    assert len(original) > 400_000
    neu = pdf_verkleinern(original)
    assert neu.startswith(b"%PDF")
    assert len(neu) < len(original) // 2
    doc = pymupdf.open(stream=neu, filetype="pdf")
    try:
        assert len(doc) == 1
        assert doc[0].get_images()
    finally:
        doc.close()


def _glatte_seite(text: str = "") -> bytes:
    """Farbverlauf statt Rauschen, damit das Seitenbild nach dem Verkleinern vergleichbar bleibt."""
    verlauf = Image.linear_gradient("L").resize((1200, 1600))
    bild = Image.merge("RGB", (verlauf, verlauf.rotate(180), verlauf))
    bild.putpixel((5, 5), (255, 0, 0))
    puffer = io.BytesIO()
    bild.save(puffer, format="PNG", compress_level=0)
    with pymupdf.open() as doc:
        seite = doc.new_page(width=595, height=841)
        seite.insert_image(seite.rect, stream=puffer.getvalue())
        if text:
            seite.insert_text((40, 40), text)
        return doc.tobytes()


def test_scan_wird_grau_und_bleibt_an_seinem_platz():
    original = _glatte_seite()
    neu = pdf_verkleinern(original)
    assert len(neu) < len(original) // 2
    with pymupdf.open(stream=neu, filetype="pdf") as doc:
        assert doc[0].get_images()[0][5] == "DeviceGray"
        assert doc[0].get_images()[0][2:4] == (1200, 1600)
    assert pdf_verkleinern(original) == neu


def test_text_pdf_mit_bild_wird_kleiner_und_behaelt_text():
    original = _glatte_seite("Rechnung 12345 Betrag 19,99 EUR " * 3)
    neu = pdf_verkleinern(original)
    assert len(neu) < len(original) // 2
    with pymupdf.open(stream=neu, filetype="pdf") as doc:
        assert "Betrag 19,99 EUR" in doc[0].get_text()


def test_uebergrosse_transparenzmaske_wird_kleiner():
    logo = Image.effect_noise((3000, 1500), 60).convert("RGB")
    logo.putalpha(Image.linear_gradient("L").resize((3000, 1500)))
    puffer = io.BytesIO()
    logo.save(puffer, format="PNG")
    with pymupdf.open() as doc:
        seite = doc.new_page(width=595, height=841)
        seite.insert_image(pymupdf.Rect(200, 40, 344, 112), stream=puffer.getvalue())
        seite.insert_text((40, 300), "Rechnung 12345 Betrag 19,99 EUR " * 3)
        original = doc.tobytes()
    neu = pdf_verkleinern(original)
    assert len(neu) < len(original) // 10
    with pymupdf.open(stream=neu, filetype="pdf") as doc:
        maske = pymupdf.Pixmap(doc, doc[0].get_images()[0][1])
        assert (maske.width, maske.height) == (400, 200)


def test_pdf_mit_xml_bleibt_byte_fuer_byte():
    with pymupdf.open(stream=_glatte_seite("Rechnung 12345 " * 4), filetype="pdf") as doc:
        doc.embfile_add("factur-x.xml", b"<rechnung/>")
        original = doc.tobytes()
    assert beleg_verkleinern("rechnung.pdf", original) == ("rechnung.pdf", original)


def test_abweichendes_ergebnis_wird_verworfen(monkeypatch):
    from app import scanpdf

    def kaputt(doc):
        doc[0].clean_contents()
        doc.update_stream(doc[0].get_contents()[0], b"")

    monkeypatch.setattr(scanpdf, "_bilder_grau", kaputt)
    original = _glatte_seite()
    assert pdf_verkleinern(original) == original


def test_grosses_foto_wird_kleiner():
    bild = Image.frombytes("RGB", (1800, 3200), os.urandom(1800 * 3200 * 3))
    puffer = io.BytesIO()
    bild.save(puffer, format="JPEG", quality=95)
    original = puffer.getvalue()
    assert len(original) > 400_000
    name, neu = foto_verkleinern("20261127_120000.jpg", original)
    assert name == "20261127_120000.jpg"
    assert len(neu) < len(original) // 2
    wieder = Image.open(io.BytesIO(neu))
    assert max(wieder.size) <= 2400
    assert wieder.format == "JPEG"


def test_kleines_foto_bleibt_unveraendert():
    puffer = io.BytesIO()
    Image.new("RGB", (400, 200), "white").save(puffer, format="JPEG", quality=85)
    original = puffer.getvalue()
    assert foto_verkleinern("bon.jpg", original) == ("bon.jpg", original)


def test_jpg_wird_pdf_tiff_bleibt():
    puffer = io.BytesIO()
    Image.new("RGB", (80, 200), (180, 40, 40)).save(puffer, format="JPEG", quality=85)
    name, neu = jpg_als_pdf("20261127_120000.jpg", puffer.getvalue())
    assert name == "20261127_120000.pdf"
    assert neu.startswith(b"%PDF")
    doc = pymupdf.open(stream=neu, filetype="pdf")
    try:
        assert len(doc) == 1
        assert doc[0].get_images()
    finally:
        doc.close()
    tiff = io.BytesIO()
    Image.new("RGB", (40, 40), "white").save(tiff, format="TIFF")
    original = tiff.getvalue()
    assert jpg_als_pdf("scan.tif", original) == ("scan.tif", original)
