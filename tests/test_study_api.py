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
