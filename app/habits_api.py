"""Habit tracker endpoints. Mounted under /api/habits by app.api.app_create().

Tables are created on demand (CREATE TABLE IF NOT EXISTS), so the shared schema in db.py is untouched.
Days are plain local calendar dates ("YYYY-MM-DD") sent by the client, so the user's local time zone
decides which day a completion belongs to.

- GET    /api/habits                       all habits (archived included) and every completed day
- POST   /api/habits                       create a habit
- PATCH  /api/habits/<id>                  edit fields or archive / restore
- DELETE /api/habits/<id>                  delete a habit and its completed days
- PUT    /api/habits/<id>/days/<day>       mark a day done or not done  body: {"done": true|false}
"""
import datetime
import re
import sqlite3

from flask import Blueprint, abort, jsonify, request

from . import db

habits_api = Blueprint("habits_api", __name__, url_prefix="/api/habits")

DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
FREQUENCIES = ("daily", "weekly")
COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")
MAX_NAME = 80
MAX_DESCRIPTION = 240

SCHEMA = """
CREATE TABLE IF NOT EXISTS habit (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    emoji TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#A78BFA',
    frequency TEXT NOT NULL DEFAULT 'daily',
    target INTEGER NOT NULL DEFAULT 1,
    start_date TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS habit_day (
    habit_id TEXT NOT NULL REFERENCES habit(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    PRIMARY KEY (habit_id, day)
);
"""


def _connection() -> sqlite3.Connection:
    conn = db.connect()
    conn.executescript(SCHEMA)
    return conn


def _valid_day(value) -> str:
    try:
        if not isinstance(value, str) or not DAY.match(value):
            raise ValueError
        datetime.date.fromisoformat(value)
    except ValueError:
        abort(400, description="day must be a valid YYYY-MM-DD date")
    return value


def _clean_habit(body: dict, current: dict | None = None) -> dict:
    """Validate the editable fields. Missing keys keep the current value (edit) or a default (create)."""
    base = dict(current or {})
    out = {}
    if "name" in body or current is None:
        name = str(body.get("name", base.get("name", ""))).strip()
        if not name or len(name) > MAX_NAME:
            abort(400, description=f"name is required (max {MAX_NAME} characters)")
        out["name"] = name
    if "emoji" in body or current is None:
        out["emoji"] = str(body.get("emoji", base.get("emoji", "")))[:8]
    if "description" in body or current is None:
        out["description"] = str(body.get("description", base.get("description", "")))[:MAX_DESCRIPTION]
    if "color" in body or current is None:
        color = str(body.get("color", base.get("color", "#A78BFA")))
        if not COLOR.match(color):
            abort(400, description="color must be a #RRGGBB value")
        out["color"] = color
    if "frequency" in body or current is None:
        frequency = body.get("frequency", base.get("frequency", "daily"))
        if frequency not in FREQUENCIES:
            abort(400, description="frequency must be daily or weekly")
        out["frequency"] = frequency
    if "target" in body or current is None:
        try:
            target = int(body.get("target", base.get("target", 1)))
        except (TypeError, ValueError):
            abort(400, description="target must be a whole number")
        if not 1 <= target <= 7:
            abort(400, description="target must be between 1 and 7")
        out["target"] = target
    if "start_date" in body or current is None:
        out["start_date"] = _valid_day(body.get("start_date", base.get("start_date")))
    if "archived" in body:
        out["archived"] = 1 if body["archived"] else 0
    return out


def _habit_dict(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"], "name": row["name"], "emoji": row["emoji"], "description": row["description"],
        "color": row["color"], "frequency": row["frequency"], "target": row["target"],
        "start_date": row["start_date"], "archived": bool(row["archived"]), "position": row["position"],
    }


@habits_api.get("")
def list_habits():
    conn = _connection()
    try:
        habits = [_habit_dict(r) for r in conn.execute(
            "SELECT * FROM habit ORDER BY archived, position, created_at")]
        days: dict[str, list[str]] = {}
        for r in conn.execute("SELECT habit_id, day FROM habit_day ORDER BY day"):
            days.setdefault(r["habit_id"], []).append(r["day"])
        return jsonify({"habits": habits, "days": days})
    finally:
        conn.close()


@habits_api.post("")
def create_habit():
    body = request.get_json(silent=True) or {}
    values = _clean_habit(body)
    habit_id = db.new_id()
    conn = _connection()
    try:
        position = conn.execute("SELECT COALESCE(MAX(position), -1) + 1 FROM habit").fetchone()[0]
        conn.execute(
            "INSERT INTO habit(id, name, emoji, description, color, frequency, target, start_date, archived, position, created_at)"
            " VALUES(?,?,?,?,?,?,?,?,0,?,?)",
            (habit_id, values["name"], values["emoji"], values["description"], values["color"],
             values["frequency"], values["target"], values["start_date"], position, db.now()))
        conn.commit()
        row = conn.execute("SELECT * FROM habit WHERE id = ?", (habit_id,)).fetchone()
        return jsonify(_habit_dict(row)), 201
    finally:
        conn.close()


@habits_api.patch("/<habit_id>")
def update_habit(habit_id: str):
    body = request.get_json(silent=True) or {}
    conn = _connection()
    try:
        row = conn.execute("SELECT * FROM habit WHERE id = ?", (habit_id,)).fetchone()
        if row is None:
            abort(404)
        current = _habit_dict(row)
        values = _clean_habit(body, current)
        if values:
            assignments = ", ".join(f"{column} = ?" for column in values)
            conn.execute(f"UPDATE habit SET {assignments} WHERE id = ?", (*values.values(), habit_id))
            conn.commit()
        row = conn.execute("SELECT * FROM habit WHERE id = ?", (habit_id,)).fetchone()
        return jsonify(_habit_dict(row))
    finally:
        conn.close()


@habits_api.delete("/<habit_id>")
def delete_habit(habit_id: str):
    conn = _connection()
    try:
        cursor = conn.execute("DELETE FROM habit WHERE id = ?", (habit_id,))
        conn.execute("DELETE FROM habit_day WHERE habit_id = ?", (habit_id,))
        conn.commit()
        if cursor.rowcount == 0:
            abort(404)
        return jsonify({"ok": True})
    finally:
        conn.close()


@habits_api.put("/<habit_id>/days/<day>")
def set_day(habit_id: str, day: str):
    _valid_day(day)
    body = request.get_json(silent=True) or {}
    done = bool(body.get("done"))
    conn = _connection()
    try:
        if conn.execute("SELECT 1 FROM habit WHERE id = ?", (habit_id,)).fetchone() is None:
            abort(404)
        if done:
            conn.execute("INSERT OR IGNORE INTO habit_day(habit_id, day) VALUES(?, ?)", (habit_id, day))
        else:
            conn.execute("DELETE FROM habit_day WHERE habit_id = ? AND day = ?", (habit_id, day))
        conn.commit()
        return jsonify({"habit_id": habit_id, "day": day, "done": done})
    finally:
        conn.close()
