import sqlite3

import pytest
from flask import Flask

from app import db
from app.habits_api import habits_api


@pytest.fixture
def client(tmp_path, monkeypatch):
    path = tmp_path / "habits.sqlite"

    def connect(path_value=None):
        conn = sqlite3.connect(path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    monkeypatch.setattr(db, "connect", connect)
    app = Flask(__name__)
    app.register_blueprint(habits_api)
    return app.test_client()


def create(client, **fields):
    body = {"name": "Read for 30 min", "emoji": "📚", "color": "#A78BFA",
            "frequency": "daily", "target": 1, "start_date": "2026-12-01", **fields}
    response = client.post("/api/habits", json=body)
    assert response.status_code == 201, response.get_json()
    return response.get_json()


def test_create_and_list_habit(client):
    habit = create(client)
    listed = client.get("/api/habits").get_json()
    assert [h["id"] for h in listed["habits"]] == [habit["id"]]
    assert listed["days"] == {}


def test_completed_days_are_persisted_and_toggled(client):
    habit = create(client)
    client.put(f"/api/habits/{habit['id']}/days/2026-12-20", json={"done": True})
    client.put(f"/api/habits/{habit['id']}/days/2026-12-21", json={"done": True})
    client.put(f"/api/habits/{habit['id']}/days/2026-12-21", json={"done": False})
    days = client.get("/api/habits").get_json()["days"]
    assert days == {habit["id"]: ["2026-12-20"]}


def test_edit_archive_and_delete(client):
    habit = create(client)
    client.put(f"/api/habits/{habit['id']}/days/2026-12-20", json={"done": True})
    edited = client.patch(f"/api/habits/{habit['id']}", json={"name": "Read 45 min", "archived": True}).get_json()
    assert edited["name"] == "Read 45 min" and edited["archived"] is True
    assert client.delete(f"/api/habits/{habit['id']}").status_code == 200
    listed = client.get("/api/habits").get_json()
    assert listed == {"habits": [], "days": {}}


def test_validation_rejects_bad_input(client):
    assert client.post("/api/habits", json={"name": "  ", "start_date": "2026-12-01"}).status_code == 400
    assert client.post("/api/habits", json={"name": "x", "start_date": "bad"}).status_code == 400
    assert client.post("/api/habits", json={"name": "x", "start_date": "2026-12-01", "color": "red"}).status_code == 400
    assert client.post("/api/habits", json={"name": "x", "start_date": "2026-12-01", "frequency": "monthly"}).status_code == 400
    habit = create(client)
    assert client.put(f"/api/habits/{habit['id']}/days/2026-13-45", json={"done": True}).status_code == 400
    assert client.put("/api/habits/missing/days/2026-12-20", json={"done": True}).status_code == 404
