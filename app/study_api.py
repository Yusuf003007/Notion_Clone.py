"""AI study chat endpoints. Mounted under /api/study by app.api.app_create().

Conversations and messages live in SQLite. The tables are created on demand (CREATE TABLE IF NOT EXISTS),
so the shared schema in db.py is untouched. Replies come only from the configured AI provider; when no key
is configured the endpoints answer 503 and nothing is stored, so no fake reply is ever shown.

- GET    /api/study/conversations                  latest 100 conversations, newest first
- POST   /api/study/conversations                  create an empty conversation
- GET    /api/study/conversations/<id>              one conversation with its messages
- DELETE /api/study/conversations/<id>              delete a conversation and its messages
- POST   /api/study/conversations/<id>/messages     body {"text": "..."}: stores the question and the reply

Sending a message spends the user's AI key, so it is limited to requests from this computer.
"""
import json
import secrets
import sqlite3
import time

from flask import Blueprint, abort, jsonify, request

from . import ai, db, study_files

study_api = Blueprint("study_api", __name__, url_prefix="/api/study")

MAX_MESSAGE_CHARS = 4000
MAX_BODY_BYTES = 32 * 1024
HISTORY_TURNS = 20          # earlier messages sent back to the provider with each new question
TITLE_CHARS = 60
DEFAULT_TITLE = "New chat"

SCHEMA = """
CREATE TABLE IF NOT EXISTS ai_quizzes (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    difficulty TEXT NOT NULL,
    questions TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_quiz_results (
    id TEXT PRIMARY KEY,
    quiz_id TEXT NOT NULL REFERENCES ai_quizzes(id) ON DELETE CASCADE,
    correct INTEGER NOT NULL,
    total INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_study_plans (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    plan TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_summaries (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    kind TEXT NOT NULL,
    content TEXT NOT NULL,
    page_id TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_conversations (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT 'New chat',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_messages_conversation ON ai_messages(conversation_id, id);
"""


def _connection() -> sqlite3.Connection:
    conn = db.connect()
    conn.executescript(SCHEMA)
    return conn


def _now() -> int:
    return int(time.time() * 1000)


def _error(message: str, code: int):
    return jsonify({"error": message}), code


def _local_only() -> None:
    if request.remote_addr not in ("127.0.0.1", "::1"):
        abort(403)


@study_api.before_request
def _limit_body():
    if request.endpoint == "study_api.summarize_file":
        return None  # uploads have their own size limit in the view
    if request.content_length and request.content_length > MAX_BODY_BYTES:
        return _error("Request body is too large.", 413)
    return None


def _conversation_row(conn: sqlite3.Connection, conversation_id: str):
    return conn.execute(
        "SELECT id, title, created_at, updated_at FROM ai_conversations WHERE id = ?", (conversation_id,)
    ).fetchone()


def _conversation_dict(row) -> dict:
    data = {"id": row["id"], "title": row["title"], "created_at": row["created_at"], "updated_at": row["updated_at"]}
    if "question_count" in row.keys():
        data["question_count"] = row["question_count"]
    return data


def _message_dict(row) -> dict:
    return {"id": row["id"], "role": row["role"], "content": row["content"], "created_at": row["created_at"]}


def _title_from(text: str) -> str:
    line = " ".join(text.split())
    return line if len(line) <= TITLE_CHARS else line[:TITLE_CHARS - 1] + "…"


def _history(conn: sqlite3.Connection, conversation_id: str) -> list[dict]:
    """The most recent turns, oldest first, starting with a user turn and within the provider input limit."""
    rows = conn.execute(
        "SELECT role, content FROM ai_messages WHERE conversation_id = ? ORDER BY id DESC LIMIT ?",
        (conversation_id, HISTORY_TURNS),
    ).fetchall()
    picked, total = [], 0
    for row in rows:                       # newest first
        total += len(row["content"])
        if total > ai.MAX_INPUT_CHARS:
            break
        picked.append({"role": row["role"], "content": row["content"]})
    picked.reverse()
    while picked and picked[0]["role"] != "user":
        picked.pop(0)
    return picked


@study_api.get("/conversations")
def list_conversations():
    conn = _connection()
    try:
        rows = conn.execute(
            "SELECT c.id, c.title, c.created_at, c.updated_at, "
            "(SELECT COUNT(*) FROM ai_messages m WHERE m.conversation_id = c.id AND m.role = 'user') AS question_count "
            "FROM ai_conversations c ORDER BY c.updated_at DESC LIMIT 100"
        ).fetchall()
        return jsonify({"conversations": [_conversation_dict(r) for r in rows]})
    finally:
        conn.close()


@study_api.post("/conversations")
def create_conversation():
    conn = _connection()
    try:
        conversation_id = secrets.token_hex(12)
        now = _now()
        conn.execute(
            "INSERT INTO ai_conversations (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
            (conversation_id, DEFAULT_TITLE, now, now),
        )
        conn.commit()
        return jsonify(_conversation_dict(_conversation_row(conn, conversation_id))), 201
    finally:
        conn.close()


@study_api.get("/conversations/<conversation_id>")
def get_conversation(conversation_id: str):
    conn = _connection()
    try:
        row = _conversation_row(conn, conversation_id)
        if row is None:
            abort(404)
        messages = conn.execute(
            "SELECT id, role, content, created_at FROM ai_messages WHERE conversation_id = ? ORDER BY id",
            (conversation_id,),
        ).fetchall()
        return jsonify({**_conversation_dict(row), "messages": [_message_dict(m) for m in messages]})
    finally:
        conn.close()


@study_api.delete("/conversations/<conversation_id>")
def delete_conversation(conversation_id: str):
    conn = _connection()
    try:
        cursor = conn.execute("DELETE FROM ai_conversations WHERE id = ?", (conversation_id,))
        conn.commit()
        if cursor.rowcount == 0:
            abort(404)
        return jsonify({"ok": True})
    finally:
        conn.close()


@study_api.post("/conversations/<conversation_id>/messages")
def send_message(conversation_id: str):
    _local_only()
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _error("Expected a JSON object.", 400)
    text = data.get("text")
    if not isinstance(text, str) or not text.strip():
        return _error("Message is required.", 400)
    text = text.strip()
    if len(text) > MAX_MESSAGE_CHARS:
        return _error(f"Message is too long (max {MAX_MESSAGE_CHARS} characters).", 400)

    conn = _connection()
    try:
        row = _conversation_row(conn, conversation_id)
        if row is None:
            abort(404)
        history = _history(conn, conversation_id)
        history.append({"role": "user", "content": text})
        try:
            reply = ai.chat_reply(conn, history)
        except ai.AINotConnected as e:
            return jsonify({"error": str(e), "connected": False}), 503
        except ai.AIError as e:
            return _error(str(e), 502)

        is_first = conn.execute(
            "SELECT COUNT(*) FROM ai_messages WHERE conversation_id = ?", (conversation_id,)
        ).fetchone()[0] == 0
        now = _now()
        question = conn.execute(
            "INSERT INTO ai_messages (conversation_id, role, content, created_at) VALUES (?, 'user', ?, ?)",
            (conversation_id, text, now),
        )
        answer = conn.execute(
            "INSERT INTO ai_messages (conversation_id, role, content, created_at) VALUES (?, 'assistant', ?, ?)",
            (conversation_id, reply, now + 1),
        )
        title = _title_from(text) if is_first else row["title"]
        conn.execute("UPDATE ai_conversations SET title = ?, updated_at = ? WHERE id = ?",
                     (title, now + 1, conversation_id))
        conn.commit()
        return jsonify({
            "user": {"id": question.lastrowid, "role": "user", "content": text, "created_at": now},
            "assistant": {"id": answer.lastrowid, "role": "assistant", "content": reply, "created_at": now + 1},
            "title": title,
        })
    finally:
        conn.close()


@study_api.post("/summarize")
def summarize():
    """Summarizes the note text the page sends. The text comes from the user's own notes only."""
    _local_only()
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _error("Expected a JSON object.", 400)
    kind = data.get("kind")
    text = data.get("text")
    if kind not in ai.SUMMARY_TASKS:
        return _error("Unknown summary type.", 400)
    if not isinstance(text, str) or not text.strip():
        return _error("Select at least one note with text.", 400)
    if len(text) > ai.MAX_INPUT_CHARS:
        return _error(f"The selected notes are too long ({len(text)} characters, max {ai.MAX_INPUT_CHARS}). Select fewer notes.", 413)
    conn = _connection()
    try:
        result = ai.summarize_notes(conn, kind, text.strip())
    except ai.AINotConnected as e:
        return jsonify({"error": str(e), "connected": False}), 503
    except ai.AIError as e:
        return _error(str(e), 502)
    finally:
        conn.close()
    return jsonify({"kind": kind, "result": result})


@study_api.post("/summarize-file")
def summarize_file():
    """Summarizes the text of one uploaded PDF, TXT or DOCX file. The file is read in memory and not stored."""
    _local_only()
    kind = request.form.get("kind", "")
    upload = request.files.get("file")
    if kind not in ai.SUMMARY_TASKS:
        return _error("Unknown summary type.", 400)
    if upload is None or not upload.filename:
        return _error("Choose a file to upload.", 400)
    if request.content_length and request.content_length > study_files.MAX_FILE_BYTES + 64 * 1024:
        return _error("The file is larger than 5 MB.", 413)
    try:
        text = study_files.extract_text(upload.filename, upload.read(study_files.MAX_FILE_BYTES + 1))
    except ValueError as e:
        return _error(str(e), 400)
    if len(text) > ai.MAX_INPUT_CHARS:
        return _error(f"The file text is too long ({len(text)} characters, max {ai.MAX_INPUT_CHARS}).", 413)
    conn = _connection()
    try:
        result = ai.summarize_notes(conn, kind, text)
    except ai.AINotConnected as e:
        return jsonify({"error": str(e), "connected": False}), 503
    except ai.AIError as e:
        return _error(str(e), 502)
    finally:
        conn.close()
    return jsonify({"kind": kind, "result": result, "filename": upload.filename})


@study_api.get("/summaries")
def list_summaries():
    conn = _connection()
    try:
        rows = conn.execute(
            "SELECT id, title, kind, page_id, created_at FROM ai_summaries ORDER BY created_at DESC LIMIT 50"
        ).fetchall()
        count = conn.execute("SELECT COUNT(*) FROM ai_summaries").fetchone()[0]
        return jsonify({"count": count, "summaries": [dict(r) for r in rows]})
    finally:
        conn.close()


@study_api.post("/summaries")
def save_summary():
    """Records a summary after its Potion page was created. Stores the title, type, text and page id."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _error("Expected a JSON object.", 400)
    title = data.get("title")
    kind = data.get("kind")
    content = data.get("content")
    page_id = data.get("page_id") or ""
    if not isinstance(title, str) or not title.strip() or len(title) > 200:
        return _error("Title is required (max 200 characters).", 400)
    if kind not in ai.SUMMARY_TASKS:
        return _error("Unknown summary type.", 400)
    if not isinstance(content, str) or not content.strip() or len(content) > 60_000:
        return _error("Summary content is required.", 400)
    if not isinstance(page_id, str) or len(page_id) > 64:
        return _error("Invalid page id.", 400)
    conn = _connection()
    try:
        summary_id = secrets.token_hex(12)
        conn.execute(
            "INSERT INTO ai_summaries (id, title, kind, content, page_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (summary_id, title.strip(), kind, content, page_id, _now()),
        )
        conn.commit()
        return jsonify({"id": summary_id}), 201
    finally:
        conn.close()


def _note_text(data) -> str | None:
    text = data.get("text")
    if not isinstance(text, str) or not text.strip():
        return None
    return text.strip()


@study_api.post("/quiz")
def make_quiz():
    """Generates quiz questions from the note text the page sends. Nothing is saved yet."""
    _local_only()
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _error("Expected a JSON object.", 400)
    text = _note_text(data)
    count = data.get("count", 5)
    difficulty = data.get("difficulty", "medium")
    types = data.get("types", list(ai.QUIZ_TYPES))
    if text is None:
        return _error("Select at least one note with text.", 400)
    if len(text) > ai.MAX_INPUT_CHARS:
        return _error(f"The selected notes are too long ({len(text)} characters, max {ai.MAX_INPUT_CHARS}). Select fewer notes.", 413)
    if not isinstance(count, int) or not 1 <= count <= 10:
        return _error("Question count must be between 1 and 10.", 400)
    if difficulty not in ai.QUIZ_DIFFICULTIES:
        return _error("Unknown difficulty.", 400)
    if not isinstance(types, list) or not types or any(t not in ai.QUIZ_TYPES for t in types):
        return _error("Choose at least one question type.", 400)
    conn = _connection()
    try:
        questions = ai.generate_quiz(conn, text, count, difficulty, types)
    except ai.AINotConnected as e:
        return jsonify({"error": str(e), "connected": False}), 503
    except ai.AIError as e:
        return _error(str(e), 502)
    finally:
        conn.close()
    return jsonify({"difficulty": difficulty, "questions": questions})


@study_api.get("/quizzes")
def list_quizzes():
    conn = _connection()
    try:
        rows = conn.execute(
            "SELECT q.id, q.title, q.difficulty, q.created_at,"
            " (SELECT COUNT(*) FROM ai_quiz_results r WHERE r.quiz_id = q.id) AS attempts"
            " FROM ai_quizzes q ORDER BY q.created_at DESC LIMIT 50"
        ).fetchall()
        taken = conn.execute("SELECT COUNT(*) FROM ai_quiz_results").fetchone()[0]
        return jsonify({"taken": taken, "quizzes": [dict(r) for r in rows]})
    finally:
        conn.close()


@study_api.get("/quizzes/<quiz_id>")
def get_quiz(quiz_id: str):
    conn = _connection()
    try:
        row = conn.execute(
            "SELECT id, title, difficulty, questions, created_at FROM ai_quizzes WHERE id = ?", (quiz_id,)
        ).fetchone()
    finally:
        conn.close()
    if row is None:
        return _error("Quiz not found.", 404)
    return jsonify({
        "id": row["id"],
        "title": row["title"],
        "difficulty": row["difficulty"],
        "questions": json.loads(row["questions"]),
        "created_at": row["created_at"],
    })


@study_api.post("/quizzes")
def save_quiz():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _error("Expected a JSON object.", 400)
    title = data.get("title")
    difficulty = data.get("difficulty")
    questions = data.get("questions")
    if not isinstance(title, str) or not title.strip() or len(title) > 200:
        return _error("Title is required (max 200 characters).", 400)
    if difficulty not in ai.QUIZ_DIFFICULTIES:
        return _error("Unknown difficulty.", 400)
    if not isinstance(questions, list) or not questions or len(questions) > 20:
        return _error("Questions are required (1 to 20).", 400)
    conn = _connection()
    try:
        quiz_id = secrets.token_hex(12)
        conn.execute(
            "INSERT INTO ai_quizzes (id, title, difficulty, questions, created_at) VALUES (?, ?, ?, ?, ?)",
            (quiz_id, title.strip(), difficulty, json.dumps(questions, ensure_ascii=False), _now()),
        )
        conn.commit()
        return jsonify({"id": quiz_id}), 201
    finally:
        conn.close()


@study_api.post("/quizzes/<quiz_id>/results")
def save_quiz_result(quiz_id: str):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _error("Expected a JSON object.", 400)
    correct, total = data.get("correct"), data.get("total")
    if not isinstance(correct, int) or not isinstance(total, int) or not 0 <= correct <= total <= 20:
        return _error("Invalid result.", 400)
    conn = _connection()
    try:
        if conn.execute("SELECT 1 FROM ai_quizzes WHERE id = ?", (quiz_id,)).fetchone() is None:
            abort(404)
        conn.execute(
            "INSERT INTO ai_quiz_results (id, quiz_id, correct, total, created_at) VALUES (?, ?, ?, ?, ?)",
            (secrets.token_hex(12), quiz_id, correct, total, _now()),
        )
        conn.commit()
        return jsonify({"ok": True}), 201
    finally:
        conn.close()


@study_api.post("/plan")
def make_plan():
    _local_only()
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _error("Expected a JSON object.", 400)
    text = _note_text(data)
    minutes = data.get("minutes_per_day", 60)
    if text is None:
        return _error("Describe your subjects and exam dates first.", 400)
    if len(text) > 4000:
        return _error("The plan details are too long (max 4000 characters).", 413)
    if not isinstance(minutes, int) or not 30 <= minutes <= 600:
        return _error("Minutes per day must be between 30 and 600.", 400)
    conn = _connection()
    try:
        plan = ai.generate_plan(conn, text, minutes)
    except ai.AINotConnected as e:
        return jsonify({"error": str(e), "connected": False}), 503
    except ai.AIError as e:
        return _error(str(e), 502)
    finally:
        conn.close()
    return jsonify({"days": plan})


@study_api.post("/plans")
def save_plan():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _error("Expected a JSON object.", 400)
    title = data.get("title")
    days = data.get("days")
    if not isinstance(title, str) or not title.strip() or len(title) > 200:
        return _error("Title is required (max 200 characters).", 400)
    if not isinstance(days, list) or len(days) != 7:
        return _error("A plan needs seven days.", 400)
    conn = _connection()
    try:
        plan_id = secrets.token_hex(12)
        conn.execute("INSERT INTO ai_study_plans (id, title, plan, created_at) VALUES (?, ?, ?, ?)",
                     (plan_id, title.strip(), json.dumps(days, ensure_ascii=False), _now()))
        conn.commit()
        return jsonify({"id": plan_id}), 201
    finally:
        conn.close()

