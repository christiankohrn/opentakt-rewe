"""Große Foto-Belege verkleinern.

Handy-Scans legen den Beleg oft als großes PNG in eine A4-Seite oder
schicken das Foto selbst als Anhang. JPEG wird anschließend ein PDF,
weil der Steuerberater-Versand PDF und TIFF annimmt. Text-PDFs und
Dateien mit Anhang bleiben unberührt. Kleine Bilder ebenfalls.
"""

import io
from pathlib import Path

import pymupdf

_MIN_DATEI = 400_000
_MIN_BILD = 300_000
_MAX_TEXT = 40
_FOTO_KANTE = 2400
_FOTO_QUALITAET = 70
_FOTO_ENDUNGEN = {".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".bmp", ".heic", ".heif"}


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


def foto_verkleinern(dateiname: str, inhalt: bytes) -> tuple[str, bytes]:
    """Großes Belegfoto als JPEG mit begrenzter Kante. Sonst unverändert."""
    endung = Path(dateiname or "").suffix.lower()
    if endung not in _FOTO_ENDUNGEN or len(inhalt) < _MIN_DATEI:
        return dateiname, inhalt
    try:
        from PIL import Image, ImageOps

        try:
            import pillow_heif

            pillow_heif.register_heif_opener()
        except ImportError:
            pass
        bild = ImageOps.exif_transpose(Image.open(io.BytesIO(inhalt)))
        if max(bild.size) > _FOTO_KANTE:
            bild.thumbnail((_FOTO_KANTE, _FOTO_KANTE), Image.Resampling.LANCZOS)
        if bild.mode not in {"RGB", "L"}:
            bild = bild.convert("RGB")
        puffer = io.BytesIO()
        bild.save(puffer, format="JPEG", quality=_FOTO_QUALITAET, optimize=True)
        neu = puffer.getvalue()
    except Exception:
        return dateiname, inhalt
    if not neu or len(neu) >= len(inhalt):
        return dateiname, inhalt
    return str(Path(dateiname).with_suffix(".jpg")), neu


def jpg_als_pdf(dateiname: str, inhalt: bytes) -> tuple[str, bytes]:
    """JPEG-Beleg als einseitiges PDF. TIFF und andere Formate bleiben."""
    endung = Path(dateiname or "").suffix.lower()
    if endung not in {".jpg", ".jpeg"}:
        return dateiname, inhalt
    try:
        from PIL import Image, ImageOps

        bild = Image.open(io.BytesIO(inhalt))
        if (bild.format or "").upper() not in {"JPEG", "MPO"}:
            return dateiname, inhalt
        orientierung = bild.getexif().get(274, 1)
        if orientierung not in (0, 1):
            bild = ImageOps.exif_transpose(bild)
            if bild.mode not in {"RGB", "L"}:
                bild = bild.convert("RGB")
            puffer = io.BytesIO()
            bild.save(puffer, format="JPEG", quality=_FOTO_QUALITAET, optimize=True)
            strom = puffer.getvalue()
        else:
            strom = inhalt
        breite, hoehe = bild.size
        doc = pymupdf.open()
        seite = doc.new_page(width=max(1, breite * 72 / 150), height=max(1, hoehe * 72 / 150))
        seite.insert_image(seite.rect, stream=strom)
        neu = doc.tobytes(garbage=4, deflate=True)
        doc.close()
    except Exception:
        return dateiname, inhalt
    if not neu.startswith(b"%PDF"):
        return dateiname, inhalt
    return str(Path(dateiname).with_suffix(".pdf")), neu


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
