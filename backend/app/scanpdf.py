"""Belege für die Archivierung verkleinern.

PDFs mit eingebetteter Datei (E-Rechnung mit XML) und signierte PDFs
bleiben Byte für Byte im Original. Scans werden zu Graustufen, in
anderen PDFs werden Bilder neu gepackt und Schriften auf die benutzten
Zeichen gekürzt. Weichen Text oder Seitenbild danach ab, gilt das Original.
JPEG wird ein PDF, weil der Steuerberater-Versand PDF und TIFF annimmt.
"""

import io
from pathlib import Path

import pymupdf

_MIN_DATEI = 400_000
_MIN_PDF = 20_000
_MIN_ERSPARNIS = 0.15
_MAX_TEXT = 40
_BILD_QUALITAET = 50
_DPI_GRENZE = 320
_DPI_ZIEL = 200
_MAX_ABWEICHUNG = 40
_FOTO_KANTE = 2400
# Zwischenstand vor der PDF-Verkleinerung, daher noch hohe Qualität.
_FOTO_QUALITAET = 90
_FOTO_ENDUNGEN = {".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".bmp", ".heic", ".heif"}


def beleg_verkleinern(dateiname: str, inhalt: bytes) -> tuple[str, bytes]:
    """Kleinste gut lesbare Fassung eines Belegs. Im Zweifel unverändert."""
    if not inhalt.startswith(b"%PDF"):
        dateiname, inhalt = foto_verkleinern(dateiname, inhalt)
        dateiname, inhalt = jpg_als_pdf(dateiname, inhalt)
    return dateiname, pdf_verkleinern(inhalt)


def pdf_verkleinern(inhalt: bytes) -> bytes:
    if not inhalt.startswith(b"%PDF") or len(inhalt) < _MIN_PDF:
        return inhalt
    try:
        with pymupdf.open(stream=inhalt, filetype="pdf") as original:
            if original.needs_pass or _bleibt_original(original):
                return inhalt
            scan = len("".join(seite.get_text() for seite in original).strip()) <= _MAX_TEXT
            with pymupdf.open(stream=inhalt, filetype="pdf") as doc:
                if scan:
                    _bilder_grau(doc)
                else:
                    doc.rewrite_images(
                        dpi_threshold=_DPI_GRENZE, dpi_target=_DPI_ZIEL, quality=_BILD_QUALITAET, bitonal=False
                    )
                    _masken_verkleinern(doc)
                    doc.subset_fonts()
                neu = doc.tobytes(garbage=4, deflate=True, use_objstms=1, no_new_id=True)
            if len(neu) > len(inhalt) * (1 - _MIN_ERSPARNIS):
                return inhalt
            with pymupdf.open(stream=neu, filetype="pdf") as ergebnis:
                return neu if _gleicher_inhalt(original, ergebnis) else inhalt
    except Exception:
        return inhalt


def _bleibt_original(doc: pymupdf.Document) -> bool:
    if doc.embfile_count() or doc.get_sigflags() > 0:
        return True
    for xref in range(1, doc.xref_length()):
        try:
            if doc.xref_get_key(xref, "Type")[1] == "/EmbeddedFile" or doc.xref_get_key(xref, "EF")[0] != "null":
                return True
        except Exception:
            # Freie Nummern im Verzeichnis haben kein Objekt.
            continue
    return False


def _bilder_grau(doc: pymupdf.Document) -> None:
    """Scanbilder als graues JPEG. Document.recolor verschiebt solche Bilder, darum von Hand."""
    from PIL import Image

    fertig: set[int] = set()
    for seite in doc:
        for xref, maske, _breite, _hoehe, bits, *_ in seite.get_images():
            if xref in fertig or maske or bits != 8:
                continue
            fertig.add(xref)
            pix = pymupdf.Pixmap(doc, xref)
            if pix.colorspace is None or pix.alpha:
                continue
            if pix.colorspace.n != 1:
                pix = pymupdf.Pixmap(pymupdf.csGRAY, pix)
            puffer = io.BytesIO()
            Image.frombytes("L", (pix.width, pix.height), pix.samples).save(
                puffer, format="JPEG", quality=_BILD_QUALITAET, optimize=True
            )
            if puffer.tell() >= len(doc.xref_stream_raw(xref)):
                continue
            doc.update_stream(xref, puffer.getvalue(), compress=False)
            doc.xref_set_key(xref, "Filter", "/DCTDecode")
            doc.xref_set_key(xref, "ColorSpace", "/DeviceGray")
            for schluessel in ("DecodeParms", "Decode"):
                doc.xref_set_key(xref, schluessel, "null")


def _masken_verkleinern(doc: pymupdf.Document) -> None:
    """Transparenzmasken auf Druckgröße bringen. rewrite_images lässt sie in voller Auflösung."""
    from PIL import Image

    druck: dict[int, tuple[float, float]] = {}
    for seite in doc:
        for bild in seite.get_images():
            if not bild[1]:
                continue
            for _rect, m in seite.get_image_rects(bild[0], transform=True):
                breite, hoehe = druck.get(bild[1], (0.0, 0.0))
                druck[bild[1]] = (max(breite, abs(complex(m.a, m.b)) / 72), max(hoehe, abs(complex(m.c, m.d)) / 72))
    for xref, (breite, hoehe) in druck.items():
        if not breite or not hoehe:
            continue
        # Matte verlangt gleiche Größe wie das Bild.
        if doc.xref_get_key(xref, "BitsPerComponent")[1] != "8" or doc.xref_get_key(xref, "Matte")[0] != "null":
            continue
        pix = pymupdf.Pixmap(doc, xref)
        if pix.n != 1 or min(pix.width / breite, pix.height / hoehe) <= _DPI_GRENZE:
            continue
        ziel = (max(1, round(breite * _DPI_ZIEL)), max(1, round(hoehe * _DPI_ZIEL)))
        maske = Image.frombytes("L", (pix.width, pix.height), pix.samples).resize(ziel, Image.Resampling.BOX)
        doc.update_stream(xref, maske.tobytes())
        doc.xref_set_key(xref, "Width", str(ziel[0]))
        doc.xref_set_key(xref, "Height", str(ziel[1]))
        # Der Wert Decode bleibt; gelesen wurden die Rohwerte.
        doc.xref_set_key(xref, "DecodeParms", "null")


def _gleicher_inhalt(alt: pymupdf.Document, neu: pymupdf.Document) -> bool:
    """Gleiche Seiten, gleicher Text, gleiches Seitenbild (grau, in Blöcken verglichen)."""
    from PIL import ImageChops

    if len(alt) != len(neu):
        return False
    for links, rechts in zip(alt, neu):
        if links.rect != rechts.rect or links.get_text().split() != rechts.get_text().split():
            return False
        unterschied = ImageChops.difference(_seitenbild(links), _seitenbild(rechts))
        if unterschied.reduce(8).getextrema()[1] > _MAX_ABWEICHUNG:
            return False
    return True


def _seitenbild(seite: pymupdf.Page):
    from PIL import Image

    pix = seite.get_pixmap(dpi=100, colorspace=pymupdf.csGRAY)
    return Image.frombytes("L", (pix.width, pix.height), pix.samples)


def foto_verkleinern(dateiname: str, inhalt: bytes) -> tuple[str, bytes]:
    """Großes Belegfoto als graues JPEG mit begrenzter Kante. Sonst unverändert."""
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
        bild = bild.convert("L")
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
