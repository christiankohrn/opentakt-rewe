import io
import os

import pymupdf
from PIL import Image

from app.scanpdf import foto_verkleinern, jpg_als_pdf, scan_pdf_verkleinern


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
    neu = scan_pdf_verkleinern(original)
    assert neu.startswith(b"%PDF")
    assert len(neu) < len(original) // 2
    doc = pymupdf.open(stream=neu, filetype="pdf")
    try:
        assert len(doc) == 1
        assert doc[0].get_images()
    finally:
        doc.close()


def test_text_pdf_mit_bild_bleibt_unveraendert():
    original = _png_seite(True)
    assert scan_pdf_verkleinern(original) == original


def test_grosses_foto_wird_kleiner():
    bild = Image.frombytes("RGB", (1800, 3200), os.urandom(1800 * 3200 * 3))
    puffer = io.BytesIO()
    bild.save(puffer, format="JPEG", quality=95)
    original = puffer.getvalue()
    assert len(original) > 400_000
    name, neu = foto_verkleinern("20261127_091958.jpg", original)
    assert name == "20261127_091958.jpg"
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
    name, neu = jpg_als_pdf("20261127_091958.jpg", puffer.getvalue())
    assert name == "20261127_091958.pdf"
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
