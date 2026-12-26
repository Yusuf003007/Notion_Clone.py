"""Reads text out of an uploaded PDF, TXT or DOCX file for the AI summarizer.

Only the text is kept. Files are read in memory and never written to disk. Anything that cannot be read as
text (scanned PDFs, images, encrypted files) raises ValueError with a message the page can show.
"""
import io
import xml.etree.ElementTree as ET
import zipfile

MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_DOCX_XML_BYTES = 20 * 1024 * 1024  # uncompressed size limit for word/document.xml (zip bomb guard)
WORD_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
ALLOWED = (".pdf", ".txt", ".docx")


def extract_text(filename: str, data: bytes) -> str:
    name = (filename or "").lower()
    if not any(name.endswith(ext) for ext in ALLOWED):
        raise ValueError("Only PDF, TXT and DOCX files can be summarized.")
    if not data:
        raise ValueError("The file is empty.")
    if len(data) > MAX_FILE_BYTES:
        raise ValueError("The file is larger than 5 MB.")
    if name.endswith(".pdf"):
        return _pdf_text(data)
    if name.endswith(".docx"):
        return _docx_text(data)
    return _txt_text(data)


def _txt_text(data: bytes) -> str:
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ValueError("This text file is not UTF-8 encoded. Save it as UTF-8 and try again.")


def _pdf_text(data: bytes) -> str:
    if not data.startswith(b"%PDF"):
        raise ValueError("This file is not a valid PDF.")
    try:
        from pypdf import PdfReader
        from pypdf.errors import PdfReadError
    except ImportError:
        raise ValueError("PDF support is not installed. Run: python3 -m pip install -r requirements.txt")
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            reader.decrypt("")
        pages = [page.extract_text() or "" for page in reader.pages]
    except (PdfReadError, ValueError, KeyError, TypeError):
        raise ValueError("The PDF could not be read. It may be damaged or password protected.")
    text = "\n\n".join(p.strip() for p in pages if p and p.strip())
    if not text:
        raise ValueError("No text found in this PDF. Scanned PDFs (images only) are not supported yet.")
    return text


def _docx_text(data: bytes) -> str:
    if not zipfile.is_zipfile(io.BytesIO(data)):
        raise ValueError("This file is not a valid DOCX document.")
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            info = archive.getinfo("word/document.xml")
            if info.file_size > MAX_DOCX_XML_BYTES:
                raise ValueError("This DOCX document is too large to read.")
            xml = archive.read("word/document.xml")
    except KeyError:
        raise ValueError("This file is not a valid DOCX document.")
    except zipfile.BadZipFile:
        raise ValueError("This file is not a valid DOCX document.")
    root = ET.fromstring(xml)
    paragraphs = []
    for para in root.iter(WORD_NS + "p"):
        text = "".join(node.text or "" for node in para.iter(WORD_NS + "t"))
        if text.strip():
            paragraphs.append(text.strip())
    if not paragraphs:
        raise ValueError("No text found in this DOCX document.")
    return "\n\n".join(paragraphs)
