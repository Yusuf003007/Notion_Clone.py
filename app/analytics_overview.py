"""Workspace-wide analytics: page count, daily and weekly activity.

Activity is the number of saved changes (rows in transaction_log), not completed tasks.
A task is finished when its collection has a checkbox named "Done" and that box is ticked.
"""
import json
import sqlite3
from datetime import date, datetime, timedelta

DAY_MS = 86_400_000
DAILY_DAYS = 30
WEEKLY_WEEKS = 8
PAGE_TYPES = ("page", "collection_view_page")
DONE_PROPERTY_NAME = "Done"          # a checkbox with this name marks a task as finished


def _day_key(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000).strftime("%Y-%m-%d")


def _week_start(day: date) -> date:
    return day - timedelta(days=day.weekday())


def _done_property_ids(conn: sqlite3.Connection) -> list[tuple[str, str]]:
    """(collection_id, property short id) for every live collection that has a 'Done' checkbox."""
    found = []
    for row in conn.execute("SELECT id, schema FROM collection WHERE alive = 1"):
        try:
            schema = json.loads(row["schema"] or "{}")
        except (ValueError, TypeError):
            continue
        for short, definition in schema.items():
            if isinstance(definition, dict) and definition.get("name") == DONE_PROPERTY_NAME \
                    and definition.get("type") == "checkbox":
                found.append((row["id"], short))
                break
    return found


def task_counts(conn: sqlite3.Connection) -> dict:
    """Finished and open tasks, counted over collections that have a 'Done' checkbox."""
    done = open_ = 0
    for collection_id, short in _done_property_ids(conn):
        rows = conn.execute(
            "SELECT b.id, v.property_value FROM block b"
            " LEFT JOIN block_property_value v ON v.parent_id = b.id AND v.property_short_id = ?"
            " WHERE b.collection_id = ? AND b.alive = 1",
            (short, collection_id)).fetchall()
        for row in rows:
            try:
                ticked = bool(json.loads(row["property_value"])) if row["property_value"] else False
            except (ValueError, TypeError):
                ticked = False
            if ticked:
                done += 1
            else:
                open_ += 1
    return {"done": done, "open": open_}


def overview(conn: sqlite3.Connection, now_ms: int) -> dict:
    pages = conn.execute(
        f"SELECT COUNT(*) FROM block WHERE alive = 1 AND type IN ({','.join('?' * len(PAGE_TYPES))})",
        PAGE_TYPES).fetchone()[0]

    today = datetime.fromtimestamp(now_ms / 1000).date()
    daily_start = now_ms - (DAILY_DAYS - 1) * DAY_MS
    weekly_start_day = _week_start(today) - timedelta(weeks=WEEKLY_WEEKS - 1)
    weekly_start_ms = int(datetime.combine(weekly_start_day, datetime.min.time()).timestamp() * 1000)
    since = min(daily_start, weekly_start_ms)

    per_day: dict[str, int] = {}
    per_week: dict[date, int] = {}
    for row in conn.execute("SELECT timestamp FROM transaction_log WHERE timestamp >= ?", (since,)):
        ts = row[0]
        per_day[_day_key(ts)] = per_day.get(_day_key(ts), 0) + 1
        week = _week_start(datetime.fromtimestamp(ts / 1000).date())
        per_week[week] = per_week.get(week, 0) + 1

    days = [(datetime.fromtimestamp(daily_start / 1000) + timedelta(days=i)).strftime("%Y-%m-%d")
            for i in range(DAILY_DAYS)]
    weeks = [weekly_start_day + timedelta(weeks=i) for i in range(WEEKLY_WEEKS)]
    return {
        "total_pages": pages,
        "daily_activity": [{"day": d, "changes": per_day.get(d, 0)} for d in days],
        "weekly_activity": [{"week_start": w.isoformat(), "changes": per_week.get(w, 0)} for w in weeks],
        "tasks": task_counts(conn),
    }
