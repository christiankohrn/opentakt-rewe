"""Foto-PDFs verkleinern.

Handy-Scans legen den Beleg oft als großes PNG in eine A4-Seite.
Die Pixel bleiben, das Bild wird JPEG. Text-PDFs und Dateien mit
Anhang (zum Beispiel eine eingebettete E-Rechnung) bleiben unberührt.
"""

import pymupdf

_MIN_DATEI = 400_000
_MIN_BILD = 300_000
_MAX_TEXT = 40


def scan_pdf_verkleinern(inhalt: bytes) -> bytes:
    if not inhalt.startswith(b"%PDF") or len(inhalt) < _MIN_DATEI:
        return inhalt
    try:
        doc = pymupdf.open(stream=inhalt, filetype="pdf")
    except Exception:
        return inhalt
    try:
        if doc.embfile_count():
            return inhalt
        text = "".join(seite.get_text() for seite in doc).strip()
        if len(text) > _MAX_TEXT:
            return inhalt
        if not _hat_grosses_bild(doc):
            return inhalt
        doc.rewrite_images(quality=70)
        neu = doc.tobytes(garbage=4, deflate=True)
    except Exception:
        return inhalt
    finally:
        doc.close()
    if not neu.startswith(b"%PDF") or len(neu) >= len(inhalt):
        return inhalt
    return neu


def _hat_grosses_bild(doc: pymupdf.Document) -> bool:
    """Großes PNG, TIFF oder unkomprimiertes Bild. JPEG bleibt."""
    for seite in doc:
        for bild in seite.get_images():
            xref = bild[0]
            filter_name = doc.xref_get_key(xref, "Filter")[1] or ""
            if "DCTDecode" in filter_name:
                continue
            if len(doc.xref_stream(xref) or b"") >= _MIN_BILD:
                return True
    return False
