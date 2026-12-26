import io
import zipfile

import pytest
from flask import Flask

from app import ai, study_files
from app.study_api import study_api


def docx_bytes(paragraphs):
    body = "".join(
        f'<w:p><w:r><w:t>{text}</w:t></w:r></w:p>' for text in paragraphs
    )
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{body}</w:body></w:document>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        archive.writestr("word/document.xml", xml)
    return buf.getvalue()


def test_txt_is_read_as_utf8():
    assert study_files.extract_text("notes.txt", "Merhaba OOP".encode("utf-8")) == "Merhaba OOP"


def test_txt_that_is_not_utf8_is_rejected():
    with pytest.raises(ValueError, match="UTF-8"):
        study_files.extract_text("notes.txt", "ç".encode("latin-1") * 4)


def test_docx_paragraphs_are_joined():
    text = study_files.extract_text("notes.docx", docx_bytes(["First idea", "Second idea"]))
    assert text == "First idea\n\nSecond idea"


def test_docx_without_text_is_rejected():
    with pytest.raises(ValueError, match="No text"):
        study_files.extract_text("empty.docx", docx_bytes(["   "]))


def test_unsupported_extension_is_rejected():
    with pytest.raises(ValueError, match="Only PDF, TXT and DOCX"):
        study_files.extract_text("slides.pptx", b"data")


def test_fake_pdf_is_rejected():
    with pytest.raises(ValueError, match="not a valid PDF"):
        study_files.extract_text("notes.pdf", b"not really a pdf")


def test_oversized_file_is_rejected():
    with pytest.raises(ValueError, match="larger than 5 MB"):
        study_files.extract_text("notes.txt", b"a" * (study_files.MAX_FILE_BYTES + 1))


@pytest.fixture
def client():
    app = Flask(__name__)
    app.register_blueprint(study_api)
    return app.test_client()


def test_upload_summarizes_extracted_text(client, monkeypatch):
    seen = {}

    def summarize(conn, kind, text):
        seen["kind"], seen["text"] = kind, text
        return "- one"

    monkeypatch.setattr(ai, "summarize_notes", summarize)
    response = client.post(
        "/api/study/summarize-file",
        data={"kind": "short", "file": (io.BytesIO(b"Sorting uses comparisons."), "notes.txt")},
        content_type="multipart/form-data",
    )
    assert response.status_code == 200
    assert response.get_json() == {"kind": "short", "result": "- one", "filename": "notes.txt"}
    assert seen == {"kind": "short", "text": "Sorting uses comparisons."}


def test_upload_rejects_bad_requests(client, monkeypatch):
    monkeypatch.setattr(ai, "summarize_notes", lambda conn, kind, text: "x")
    url = "/api/study/summarize-file"
    no_file = client.post(url, data={"kind": "short"}, content_type="multipart/form-data")
    bad_kind = client.post(url, data={"kind": "nope", "file": (io.BytesIO(b"a"), "a.txt")}, content_type="multipart/form-data")
    bad_type = client.post(url, data={"kind": "short", "file": (io.BytesIO(b"a"), "a.exe")}, content_type="multipart/form-data")
    assert no_file.status_code == 400
    assert bad_kind.status_code == 400
    assert bad_type.status_code == 400


def test_upload_text_over_limit_is_413(client, monkeypatch):
    monkeypatch.setattr(ai, "summarize_notes", lambda conn, kind, text: "x")
    big = ("a " * (ai.MAX_INPUT_CHARS // 2 + 10)).encode()
    response = client.post(
        "/api/study/summarize-file",
        data={"kind": "short", "file": (io.BytesIO(big), "big.txt")},
        content_type="multipart/form-data",
    )
    assert response.status_code == 413
