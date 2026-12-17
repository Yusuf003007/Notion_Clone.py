"""Database row templates.

A template is a page with is_template = 1 that is stored alongside the collection rows
and ordered in the collection.template_pages list. The default template
is stored in collection.format.default_template; recurrence settings are stored in the template's format.template_repeat field.

Creating a row from a template is a regular transaction: it can be undone, added to history,
and broadcast to other clients.
"""
from __future__ import annotations

import calendar
import datetime as dt
import json
import sqlite3

from . import db, ops

FREQUENCIES = {"daily": "Daily", "weekly": "Weekly", "monthly": "Monthly"}
NO_COPY = {"collection_view", "collection_view_page"}   # Internal database templates are not copied


def _resolve(raw, empty):
    try:
        v = json.loads(raw) if raw else empty
    except (ValueError, TypeError):
        return empty
    return v if isinstance(v, type(empty)) else empty


def _title(props: dict) -> str:
    return "".join(p[0] for p in props.get("title") or [] if isinstance(p, list) and p and isinstance(p[0], str))


def next_time(last_ms: int, frequency: str) -> int:
    """Returns the next creation time (ms). Monthly recurrence uses calendar months and clamps dates to the end of the month."""
    last = dt.datetime.fromtimestamp(last_ms / 1000)
    if frequency == "daily":
        s = last + dt.timedelta(days=1)
    elif frequency == "weekly":
        s = last + dt.timedelta(days=7)
    else:
        y, a = (last.year + 1, 1) if last.month == 12 else (last.year, last.month + 1)
        s = last.replace(year=y, month=a, day=min(last.day, calendar.monthrange(y, a)[1]))
    return int(s.timestamp() * 1000)


def list_items(conn: sqlite3.Connection, column: sqlite3.Row) -> list[dict]:
    default = _resolve(column["format"], {}).get("default_template")
    out = []
    for tid in _resolve(column["template_pages"], []):
        r = conn.execute("SELECT properties, format FROM block WHERE id = ? AND alive = 1"
                         " AND moved_to_trash = 0 AND is_template = 1", (tid,)).fetchone()
        if r is None:
            continue
        f = _resolve(r["format"], {})
        repeat = f.get("template_repeat") if isinstance(f.get("template_repeat"), dict) else None
        if repeat and repeat.get("frequency") in FREQUENCIES:
            last = repeat.get("last_time")
            repeat = {**repeat, "name": FREQUENCIES[repeat["frequency"]],
                      "next": next_time(last, repeat["frequency"]) if last else None}
        else:
            repeat = None
        out.append({"id": tid, "title": _title(_resolve(r["properties"], {})), "icon": f.get("page_icon"),
                    "default": tid == default, "repeat": repeat})
    return out


def _variables(an: dt.datetime) -> dict:
    return {"{{today}}": an.strftime("%d.%m.%Y"), "{{date}}": an.strftime("%d.%m.%Y"), "{{time}}": an.strftime("%H:%M"),
            "{{bugun}}": an.strftime("%d.%m.%Y"), "{{saat}}": an.strftime("%H:%M")}  # old names still accepted


def _fill_rt(rt, d: dict):
    if not isinstance(rt, list):
        return rt
    out = []
    for p in rt:
        if isinstance(p, list) and p and isinstance(p[0], str) and "{{" in p[0]:
            text = p[0]
            for k, v in d.items():
                text = text.replace(k, v)
            p = [text, *p[1:]]
        out.append(p)
    return out


def _fill_props(props: dict, d: dict) -> dict:
    return {k: _fill_rt(v, d) for k, v in props.items()}


def template_ops(conn: sqlite3.Connection, template_id: str, an: dt.datetime | None = None) -> tuple[str, list[dict]]:
    """Returns an operation list that creates a new row from a template."""
    s = conn.execute("SELECT * FROM block WHERE id = ? AND alive = 1 AND is_template = 1",
                     (template_id,)).fetchone()
    if s is None:
        raise ops.OperationError("template not found")
    d = _variables(an or dt.datetime.now())
    sp = s["space_id"]
    ptr = lambda i: {"table": "block", "id": i, "spaceId": sp}
    operations: list[dict] = []
    new = db.new_id()
    fmt = _resolve(s["format"], {})
    fmt.pop("template_repeat", None)
    operations.append({"pointer": ptr(new), "command": "set", "path": [], "args": {
        "type": "page", "properties": _fill_props(_resolve(s["properties"], {}), d), "format": fmt, "content": [],
        "parent_id": s["parent_id"], "parent_table": s["parent_table"], "collection_id": s["collection_id"]}})
    for r in conn.execute("SELECT property_short_id, property_value FROM block_property_value WHERE parent_id = ?",
                          (template_id,)).fetchall():
        raw_value = _resolve(r["property_value"], None) if r["property_value"] else None
        if raw_value is not None:
            operations.append({"pointer": ptr(new), "command": "set", "path": ["prop", r["property_short_id"]], "args": raw_value})
    relations: dict[str, list[str]] = {}
    for r in conn.execute("SELECT property_short_id, to_block_id FROM association_relation WHERE from_block_id = ?"
                          " AND alive = 1 ORDER BY created_time", (template_id,)).fetchall():
        relations.setdefault(r["property_short_id"], []).append(r["to_block_id"])
    for short, list in relations.items():
        operations.append({"pointer": ptr(new), "command": "set", "path": ["rel", short], "args": list})

    counter = [0]

    def duplicate(old_id: str, parent: str) -> None:
        counter[0] += 1
        if counter[0] > 2000:
            raise ops.OperationError("Template is too large")
        b = conn.execute("SELECT * FROM block WHERE id = ? AND alive = 1 AND moved_to_trash = 0",
                         (old_id,)).fetchone()
        if b is None or b["type"] in NO_COPY:
            return
        new_row_id = db.new_id()
        operations.append({"pointer": ptr(new_row_id), "command": "set", "path": [], "args": {
            "type": b["type"], "properties": _fill_props(_resolve(b["properties"], {}), d),
            "format": _resolve(b["format"], {}), "content": [], "parent_id": parent, "parent_table": "block"}})
        operations.append({"pointer": ptr(parent), "command": "listAfter", "path": ["content"], "args": {"id": new_row_id}})
        for c in _resolve(b["content"], []):
            duplicate(c, new_row_id)

    for c in _resolve(s["content"], []):
        duplicate(c, new)
    return new, operations


def repeat_check(conn: sqlite3.Connection, now_ms: int | None = None) -> list[dict]:
    """Creates rows from recurring templates that are due and returns the applied transaction results."""
    now_ms = now_ms or db.now()
    results = []
    for column in conn.execute("SELECT id, template_pages FROM collection WHERE alive = 1"
                            " AND template_pages != '[]'").fetchall():
        for tid in _resolve(column["template_pages"], []):
            r = conn.execute("SELECT format, space_id FROM block WHERE id = ? AND alive = 1"
                             " AND moved_to_trash = 0 AND is_template = 1", (tid,)).fetchone()
            if r is None:
                continue
            repeat = _resolve(r["format"], {}).get("template_repeat")
            if not isinstance(repeat, dict) or repeat.get("frequency") not in FREQUENCIES:
                continue
            last = repeat.get("last_time")
            if isinstance(last, (int, float)) and last > 0 and now_ms < next_time(int(last), repeat["frequency"]):
                continue
            new, operations = template_ops(conn, tid, dt.datetime.fromtimestamp(now_ms / 1000))
            operations.append({"pointer": {"table": "block", "id": tid, "spaceId": r["space_id"]}, "command": "set",
                             "path": ["format", "template_repeat"], "args": {**repeat, "last_time": now_ms}})
            result = ops.apply(conn, operations, user_id="template-repeat", description="Recurring template")
            result["new"] = new
            results.append(result)
    return results
