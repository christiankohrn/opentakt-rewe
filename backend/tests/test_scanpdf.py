import pymupdf

from app.scanpdf import scan_pdf_verkleinern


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
