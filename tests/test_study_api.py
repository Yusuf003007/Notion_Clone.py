import sqlite3

import pytest
from flask import Flask

from app import ai, db
from app.study_api import study_api

BASE = "/api/study/conversations"


@pytest.fixture
def client(tmp_path, monkeypatch):
    path = tmp_path / "study.sqlite"

    def connect(path_value=None):
        conn = sqlite3.connect(path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    monkeypatch.setattr(db, "connect", connect)
    app = Flask(__name__)
    app.register_blueprint(study_api)
    return app.test_client()


@pytest.fixture
def provider(monkeypatch):
    """Replaces only the network call. Records what the API layer sends."""
    calls = []

    def chat_reply(conn, history):
        calls.append([dict(turn) for turn in history])
        return "Answer to: " + history[-1]["content"]

    monkeypatch.setattr(ai, "chat_reply", chat_reply)
    return calls


def new_chat(client):
    return client.post(BASE).get_json()


def send(client, chat_id, text):
    return client.post(f"{BASE}/{chat_id}/messages", json={"text": text})


def test_new_chat_is_listed_and_empty(client):
    chat = new_chat(client)
    listed = client.get(BASE).get_json()["conversations"]
    assert [c["id"] for c in listed] == [chat["id"]]
    assert client.get(f"{BASE}/{chat['id']}").get_json()["messages"] == []


def test_question_and_reply_are_stored_and_first_question_titles_chat(client, provider):
    chat = new_chat(client)
    response = send(client, chat["id"], "Explain Python OOP.")
    assert response.status_code == 200
    assert response.get_json()["assistant"]["content"] == "Answer to: Explain Python OOP."
    detail = client.get(f"{BASE}/{chat['id']}").get_json()
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant"]
    assert detail["title"] == "Explain Python OOP."


def test_list_counts_questions_per_chat(client, provider):
    chat = new_chat(client)
    send(client, chat["id"], "one")
    send(client, chat["id"], "two")
    listed = client.get(BASE).get_json()["conversations"]
    assert listed[0]["question_count"] == 2


def test_earlier_turns_are_sent_back_to_the_provider(client, provider):
    chat = new_chat(client)
    send(client, chat["id"], "first")
    send(client, chat["id"], "second")
    assert provider[-1] == [
        {"role": "user", "content": "first"},
        {"role": "assistant", "content": "Answer to: first"},
        {"role": "user", "content": "second"},
    ]


def test_chats_are_kept_separate(client, provider):
    first, second = new_chat(client), new_chat(client)
    send(client, first["id"], "networking")
    send(client, second["id"], "python")
    assert provider[-1] == [{"role": "user", "content": "python"}]


def test_not_connected_answers_503_and_stores_nothing(client, monkeypatch):
    def fail(conn, history):
        raise ai.AINotConnected("AI is not connected.")

    monkeypatch.setattr(ai, "chat_reply", fail)
    chat = new_chat(client)
    response = send(client, chat["id"], "hello")
    assert response.status_code == 503
    assert response.get_json()["connected"] is False
    assert client.get(f"{BASE}/{chat['id']}").get_json()["messages"] == []


def test_provider_error_is_reported_and_stores_nothing(client, monkeypatch):
    def fail(conn, history):
        raise ai.AIError("The AI provider could not be reached.")

    monkeypatch.setattr(ai, "chat_reply", fail)
    chat = new_chat(client)
    response = send(client, chat["id"], "hello")
    assert response.status_code == 502
    assert client.get(f"{BASE}/{chat['id']}").get_json()["messages"] == []


def test_empty_and_too_long_messages_are_rejected(client, provider):
    chat = new_chat(client)
    assert send(client, chat["id"], "   ").status_code == 400
    assert send(client, chat["id"], "x" * 4001).status_code == 400
    assert provider == []


def test_delete_removes_chat_and_its_messages(client, provider):
    chat = new_chat(client)
    send(client, chat["id"], "hello")
    assert client.delete(f"{BASE}/{chat['id']}").status_code == 200
    assert client.get(f"{BASE}/{chat['id']}").status_code == 404
    assert client.get(BASE).get_json()["conversations"] == []


def test_unknown_chat_is_404(client, provider):
    assert send(client, "missing", "hello").status_code == 404
    assert client.get(f"{BASE}/missing").status_code == 404


def test_summarize_returns_result_for_known_kind(client, monkeypatch):
    seen = {}

    def summarize(conn, kind, text):
        seen["kind"], seen["text"] = kind, text
        return "- point one"

    monkeypatch.setattr(ai, "summarize_notes", summarize)
    response = client.post("/api/study/summarize", json={"kind": "short", "text": "Notes about OOP"})
    assert response.status_code == 200
    assert response.get_json() == {"kind": "short", "result": "- point one"}
    assert seen == {"kind": "short", "text": "Notes about OOP"}


def test_summarize_rejects_bad_input(client, monkeypatch):
    monkeypatch.setattr(ai, "summarize_notes", lambda conn, kind, text: "x")
    assert client.post("/api/study/summarize", json={"kind": "nope", "text": "a"}).status_code == 400
    assert client.post("/api/study/summarize", json={"kind": "short", "text": "  "}).status_code == 400
    too_long = "x" * (ai.MAX_INPUT_CHARS + 1)
    assert client.post("/api/study/summarize", json={"kind": "short", "text": too_long}).status_code == 413


def test_summarize_not_connected_is_503(client, monkeypatch):
    def fail(conn, kind, text):
        raise ai.AINotConnected("AI is not connected.")

    monkeypatch.setattr(ai, "summarize_notes", fail)
    response = client.post("/api/study/summarize", json={"kind": "short", "text": "notes"})
    assert response.status_code == 503
    assert response.get_json()["connected"] is False


def test_saved_summaries_are_listed_and_counted(client):
    body = {"title": "Short Summary: Networking", "kind": "short", "content": "- subnets", "page_id": "p1"}
    assert client.post("/api/study/summaries", json=body).status_code == 201
    result = client.get("/api/study/summaries").get_json()
    assert result["count"] == 1
    assert result["summaries"][0]["title"] == "Short Summary: Networking"
    assert "content" not in result["summaries"][0]


def test_save_summary_validates_fields(client):
    assert client.post("/api/study/summaries", json={"title": "", "kind": "short", "content": "x"}).status_code == 400
    assert client.post("/api/study/summaries", json={"title": "t", "kind": "bogus", "content": "x"}).status_code == 400
    assert client.post("/api/study/summaries", json={"title": "t", "kind": "short", "content": ""}).status_code == 400


QUIZ = [{"type": "multiple_choice", "question": "Q?", "options": ["a", "b", "c", "d"], "answer": "a", "explanation": ""}]


def test_make_quiz_returns_questions_and_validates_input(client, monkeypatch):
    monkeypatch.setattr(ai, "generate_quiz", lambda conn, text, count, difficulty, types: QUIZ)
    ok = client.post("/api/study/quiz", json={"text": "notes", "count": 5, "difficulty": "easy", "types": ["multiple_choice"]})
    assert ok.status_code == 200 and ok.get_json()["questions"] == QUIZ
    assert client.post("/api/study/quiz", json={"text": "notes", "count": 99}).status_code == 400
    assert client.post("/api/study/quiz", json={"text": "notes", "difficulty": "insane"}).status_code == 400
    assert client.post("/api/study/quiz", json={"text": "notes", "types": ["essay"]}).status_code == 400
    assert client.post("/api/study/quiz", json={"text": " "}).status_code == 400


def test_quiz_is_saved_with_results_and_counted(client):
    quiz = client.post("/api/study/quizzes", json={"title": "Networking", "difficulty": "medium", "questions": QUIZ})
    assert quiz.status_code == 201
    quiz_id = quiz.get_json()["id"]
    assert client.post(f"/api/study/quizzes/{quiz_id}/results", json={"correct": 1, "total": 1}).status_code == 201
    listed = client.get("/api/study/quizzes").get_json()
    assert listed["taken"] == 1
    assert listed["quizzes"][0]["attempts"] == 1
    assert client.post("/api/study/quizzes/missing/results", json={"correct": 0, "total": 0}).status_code == 404
    assert client.post(f"/api/study/quizzes/{quiz_id}/results", json={"correct": 3, "total": 1}).status_code == 400


def test_plan_generation_and_save(client, monkeypatch):
    days = [{"day": d, "items": []} for d in ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]]
    monkeypatch.setattr(ai, "generate_plan", lambda conn, text, minutes: days)
    response = client.post("/api/study/plan", json={"text": "Python exam on Jan 10", "minutes_per_day": 60})
    assert response.status_code == 200 and len(response.get_json()["days"]) == 7
    assert client.post("/api/study/plan", json={"text": "x", "minutes_per_day": 5}).status_code == 400
    assert client.post("/api/study/plans", json={"title": "Week 1", "days": days}).status_code == 201
    assert client.post("/api/study/plans", json={"title": "Week 1", "days": days[:3]}).status_code == 400


def test_validate_quiz_drops_bad_questions(monkeypatch):
    from app import ai as ai_module
    raw = {"questions": [
        {"type": "multiple_choice", "question": "good", "options": ["1", "2", "3", "4"], "answer": "2", "explanation": "e"},
        {"type": "multiple_choice", "question": "answer not in options", "options": ["1", "2", "3", "4"], "answer": "9"},
        {"type": "true_false", "question": "tf", "answer": "True"},
        {"type": "short_answer", "question": "", "answer": "x"},
    ]}
    result = ai_module._validate_questions(raw, list(ai_module.QUIZ_TYPES))
    assert [q["question"] for q in result] == ["good", "tf"]


def test_saved_quiz_can_be_opened_with_its_questions(client):
    body = {
        "title": "Quiz: Python",
        "difficulty": "easy",
        "questions": [{"type": "true_false", "question": "Lists are mutable.", "answer": "True", "explanation": "Yes."}],
    }
    quiz_id = client.post("/api/study/quizzes", json=body).get_json()["id"]
    response = client.get(f"/api/study/quizzes/{quiz_id}")
    assert response.status_code == 200
    data = response.get_json()
    assert data["id"] == quiz_id and data["title"] == "Quiz: Python"
    assert data["questions"][0]["question"] == "Lists are mutable."
    assert client.get("/api/study/quizzes/missing").status_code == 404
