"""Notification generation.

Types:
  mention: notify a user when they are mentioned in text
  assign: notify a user when they are assigned to a person property
  edit: notify followers when someone else edits a followed page
  reminder: notify a user when a date mention or date property reminder is due

User IDs: the local window uses "yerel-user"; users connecting over the network use "ag:<name>".

Person properties store names, so name-to-ID conversion is handled here.
"""

import json
from datetime import datetime, timedelta

from . import db

LOCAL = "yerel-user"
EDIT_INTERVAL_MS = 10 * 60 * 1000   # At most one activity notification per page every 10 minutes
GEC_KALMA = timedelta(days=2)            # Reminders missed while the application is closed are shown for up to 2 days
UNIT_MINUTES = {"minute": 1, "hour": 60, "day": 1440, "week": 10080}


def _json(raw, empty):
    if isinstance(raw, (dict, list)):
        return raw
    try:
        return json.loads(raw) if raw else empty
    except (ValueError, TypeError):
        return empty


def _parts(properties: dict):
    """Iterates over all [text, formatting] fragments."""


    for raw_value in (properties or {}).values():
        if not isinstance(raw_value, list):
            continue
        for part in raw_value:
            if isinstance(part, list) and part and isinstance(part[0], str):
                yield part[0], (part[1] if len(part) > 1 and isinstance(part[1], list) else [])


def plain_text(properties: dict, conn=None) -> str:
    """Returns the title as plain text; person mentions become "@Ad" and date mentions become "@date"."""

    out = []
    for t, marks in _parts({"title": (properties or {}).get("title")}):
        if t not in ("‣", "⁍"):
            out.append(t)
            continue
        for x in marks:
            if isinstance(x, list) and len(x) > 1 and x[0] == "u":
                out.append("@" + (person_name(conn, x[1]) if conn else str(x[1]).removeprefix("ag:")))
            elif isinstance(x, list) and len(x) > 1 and x[0] == "d" and isinstance(x[1], dict):
                out.append("@" + str(x[1].get("start_date", "")) + (" " + x[1]["start_time"] if x[1].get("start_time") else ""))
    return " ".join("".join(out).split())


def mentions(properties: dict) -> set[str]:
    result = set()
    for _, marks in _parts(properties):
        for x in marks:
            if isinstance(x, list) and len(x) > 1 and x[0] == "u" and isinstance(x[1], str):
                result.add(x[1][:80])
    return result


# People

def local_name(conn) -> str:
    r = conn.execute("SELECT value FROM key_value_store WHERE key = 'yerel_kullanici_adi'").fetchone()
    return (r["value"] if r else None) or "Me"


def local_name_save(conn, ad: str) -> None:
    ad = (ad or "").strip()[:40]
    # "Me" is only the default of a window that has no name yet; it must not overwrite a real name.
    if ad and ad != "Me" and ad != local_name(conn):
        with conn:
            conn.execute("INSERT OR REPLACE INTO key_value_store(key, value)"
                         " VALUES('yerel_kullanici_adi', ?)", (ad,))


def identity(conn, ad: str) -> str:
    return LOCAL if ad == local_name(conn) else "ag:" + ad


def person_name(conn, user_id_value: str | None) -> str:
    if not user_id_value or user_id_value == LOCAL:
        return local_name(conn)
    if user_id_value.startswith("ag:"):
        return user_id_value[3:]
    return {"automation": "Automation", "template-repeat": "Recurring template"}.get(user_id_value, user_id_value)


def people(conn, online: list[str] = (), me: str = LOCAL) -> list[dict]:
    """People who can be mentioned: the owner of this computer, network users,
    and names stored in person properties."""

    names: dict[str, str] = {LOCAL: local_name(conn)}
    for (u,) in conn.execute(
            "SELECT DISTINCT created_by_id FROM block WHERE created_by_id LIKE 'ag:%'"
            " UNION SELECT DISTINCT last_edited_by_id FROM block WHERE last_edited_by_id LIKE 'ag:%'"
            " UNION SELECT DISTINCT user_id FROM transaction_log WHERE user_id LIKE 'ag:%'"
            " LIMIT 200").fetchall():
        names.setdefault(u, u[3:])
    for ad in online:
        if ad:
            names.setdefault(identity(conn, ad), ad)
    short_ids = []
    for r in conn.execute("SELECT schema FROM collection WHERE alive = 1").fetchall():
        for short, definition in _json(r["schema"], {}).items():
            if isinstance(definition, dict) and definition.get("type") == "person":
                short_ids.append(short)
    if short_ids:
        mark = ",".join("?" * len(short_ids))
        for r in conn.execute(f"SELECT property_value FROM block_property_value"
                              f" WHERE property_short_id IN ({mark}) LIMIT 2000", short_ids).fetchall():
            raw_value = _json(r["property_value"], [])
            for ad in (raw_value if isinstance(raw_value, list) else [raw_value]):
                if isinstance(ad, str) and ad.strip():
                    names.setdefault(identity(conn, ad.strip()), ad.strip())
    # "ben" marks the requesting person ("You" in the menu): the local window or a network user.
    return [{"id": k, "name": v, "ben": k == me} for k, v in names.items()]


# Helpers

def find_page(conn, block_id: str) -> str | None:
    """Finds the page containing the block (or the block itself if it is a page)."""

    valid = block_id
    for _ in range(40):
        r = conn.execute("SELECT id, type, parent_id, parent_table FROM block WHERE id = ?",
                         (valid,)).fetchone()
        if r is None:
            return None
        if r["type"] in ("page", "collection_view_page"):
            return r["id"]
        if r["parent_table"] != "block":
            return None
        valid = r["parent_id"]
    return None


def _title(conn, block_id: str | None) -> str:
    if not block_id:
        return ""
    r = conn.execute("SELECT properties FROM block WHERE id = ?", (block_id,)).fetchone()
    return plain_text(_json(r["properties"], {})) if r else ""


def page_title(conn, block_id: str | None) -> str:
    """Plain-text title of a page (used in notification payloads)."""
    return _title(conn, block_id)


def mentioned_in_text(conn, text: str) -> set[str]:
    """User ids of people written as "@Name" in plain text (comments have no mention chips).

    Longer names are matched first, so "@Ali Veli" is not also counted as "@Ali"."""
    found: set[str] = set()
    if "@" not in (text or ""):
        return found
    rest = text.casefold()
    for person in sorted(people(conn), key=lambda k: -len(k["name"])):
        name = (person["name"] or "").strip()
        if not name:
            continue
        needle = "@" + name.casefold()
        i = rest.find(needle)
        while i != -1:
            after = rest[i + len(needle): i + len(needle) + 1]
            if not after or not (after.isalnum() or after == "_"):
                found.add(person["id"])
                rest = rest[:i] + " " * len(needle) + rest[i + len(needle):]
                break
            i = rest.find(needle, i + 1)
    return found


def _schema(conn, row) -> str | None:
    """Returns the schema of a database row. The row parent is usually a database block (with collection_id);
    in older records, it may be a collection directly."""

    parent_collection = row["parent_id"]
    if row["parent_table"] == "block":
        d = conn.execute("SELECT collection_id FROM block WHERE id = ?", (parent_collection,)).fetchone()
        parent_collection = d["collection_id"] if d else None
    c = conn.execute("SELECT schema FROM collection WHERE id = ?", (parent_collection,)).fetchone() if parent_collection else None
    return c["schema"] if c else None


def add(conn, space_id: str, user_id_value: str, type: str, data: dict) -> None:
    conn.execute(
        "INSERT INTO notification(id, space_id, user_id, type, payload, created_time)"
        " VALUES(?,?,?,?,?,?)",
        (db.new_id(), space_id or "", user_id_value, type,
         json.dumps(data, ensure_ascii=False), db.now()))


# Transaction notifications

def transaction_notifications(conn, operations: list, user_id: str | None, reverse_flag: list) -> int:
    """Called from ops.apply within the same SQLite transaction.
    Undo records provide the previous value of each record in this transaction."""


    if not user_id:
        return 0
    old: dict = {}
    for t in reverse_flag:   # Reversed order: the last item in the list contains the old value of the first operation.
        p = t.get("pointer") or {}
        old[(p.get("table"), p.get("id"), tuple(t.get("path") or []))] = t.get("args")
    new_record = {k[1] for k in old if k[2] == ("alive",)}
    item_count = 0
    who = person_name(conn, user_id)

    # @person mentions
    blocks = []
    for op in operations:
        p = op.get("pointer") or {}
        path_value = op.get("path") or []
        if p.get("table") == "block" and (path_value[:1] == ["properties"]
                                          or (not path_value and isinstance(op.get("args"), dict) and "properties" in op["args"])):
            if p.get("id") not in blocks:
                blocks.append(p.get("id"))
    for bid in blocks:
        r = conn.execute("SELECT id, space_id, properties FROM block WHERE id = ? AND alive = 1", (bid,)).fetchone()
        if r is None:
            continue
        current_value = _json(r["properties"], {})
        previous = old.get(("block", bid, ("properties",)))
        if previous is None and bid not in new_record:
            continue
        for uid in mentions(current_value) - mentions(_json(previous, {})):
            if uid == user_id:
                continue
            page = find_page(conn, bid)
            add(conn, r["space_id"], uid, "mention", {
                "block_id": bid, "page_id": page, "who": who,
                "page": _title(conn, page) if page != bid else "", "text": plain_text(current_value, conn)[:200]})
            item_count += 1

    # Person property assignments
    for op in operations:
        p = op.get("pointer") or {}
        path_value = op.get("path") or []
        if p.get("table") != "block" or len(path_value) != 2 or path_value[0] != "prop" or op.get("command") != "set":
            continue
        r = conn.execute("SELECT id, space_id, parent_id, parent_table FROM block WHERE id = ?",
                         (p.get("id"),)).fetchone()
        definition = _json(_schema(conn, r), {}).get(path_value[1]) if r else None
        if not isinstance(definition, dict) or definition.get("type") != "person":
            continue
        new = [x for x in (op.get("args") or []) if isinstance(x, str)] if isinstance(op.get("args"), list) else []
        already_sent = old.get(("block", p.get("id"), tuple(path_value))) or []
        already_sent = already_sent if isinstance(already_sent, list) else [already_sent]
        for ad in new:
            if ad in already_sent:
                continue
            uid = identity(conn, ad)
            if uid == user_id:
                continue
            add(conn, r["space_id"], uid, "assign", {
                "block_id": r["id"], "page_id": r["id"], "who": who, "property": definition.get("name") or "Person",
                "text": _title(conn, r["id"])})
            item_count += 1
    return item_count


def edit_notifications(conn, affected: list[dict], user_id: str | None) -> int:
    """Writes an activity notification when someone else edits a followed page."""

    if not user_id or user_id in ("automation", "template-repeat"):
        return 0
    pages = set()
    for e in affected:
        if e.get("table") == "block":
            s = find_page(conn, e["id"])
            if s:
                pages.add(s)
    if not pages:
        return 0
    item_count = 0
    now = db.now()
    who = person_name(conn, user_id)
    with conn:
        for s in pages:
            # Recipients: users who favorited (follow) the page and its creator
            recipients = {f["user_id"]: f["space_id"] for f in conn.execute(
                "SELECT user_id, space_id FROM follow WHERE block_id = ?", (s,)).fetchall()}
            o = conn.execute("SELECT created_by_id, space_id FROM block WHERE id = ?", (s,)).fetchone()
            if o and o["created_by_id"] and (o["created_by_id"] == LOCAL or o["created_by_id"].startswith("ag:")):
                recipients.setdefault(o["created_by_id"], o["space_id"])
            for recipient, space_id in recipients.items():
                f = {"user_id": recipient, "space_id": space_id}
                if f["user_id"] == user_id:
                    continue
                near = conn.execute(
                    "SELECT 1 FROM notification WHERE user_id = ? AND type = 'edit'"
                    " AND json_extract(payload, '$.page_id') = ? AND created_time > ?",
                    (f["user_id"], s, now - EDIT_INTERVAL_MS)).fetchone()
                if near:
                    continue
                add(conn, f["space_id"], f["user_id"], "edit",
                     {"block_id": s, "page_id": s, "who": who, "text": _title(conn, s)})
                item_count += 1
    return item_count


# Reminders

def due(date: str, reminder: dict) -> datetime | None:
    """Calculates the notification time from a date and reminder settings."""

    begin = str(date or "").split("/")[0].strip()
    if len(begin) < 10:
        return None
    hour_value = begin[11:16] if len(begin) >= 16 else str(reminder.get("time") or "09:00")[:5]
    try:
        an = datetime.fromisoformat(f"{begin[:10]}T{hour_value}")
        minutes_value = int(reminder.get("value") or 0) * UNIT_MINUTES.get(reminder.get("unit"), 1440)
    except (ValueError, TypeError):
        return None
    return an - timedelta(minutes=max(0, minutes_value))


def reminders(conn) -> list[dict]:
    """Finds all reminders in active blocks: date mentions in text and
    format.reminder settings for date properties in rows."""

    result = []
    for r in conn.execute(
            "SELECT id, space_id, properties, format, created_by_id, last_edited_by_id FROM block"
            " WHERE alive = 1 AND moved_to_trash = 0"
            " AND (properties LIKE '%\"reminder\"%' OR format LIKE '%\"reminder\"%')").fetchall():
        property = _json(r["properties"], {})
        owner = r["last_edited_by_id"] or r["created_by_id"] or LOCAL
        owner = owner if owner.startswith("ag:") else LOCAL
        order = 0
        for _, marks in _parts(property):
            for x in marks:
                if isinstance(x, list) and len(x) > 1 and x[0] == "d" and isinstance(x[1], dict) \
                        and isinstance(x[1].get("reminder"), dict):
                    d = x[1]
                    date = d.get("start_date", "") + (f"T{d['start_time']}" if d.get("start_time") else "")
                    an = due(date, d["reminder"])
                    if an:
                        result.append({"block": r, "source": f"m{order}", "date": date, "due": an, "owner": owner})
                    order += 1
        for short, settings_value in (_json(r["format"], {}).get("reminder") or {}).items():
            if not isinstance(settings_value, dict):
                continue
            v = conn.execute("SELECT property_value FROM block_property_value WHERE parent_id = ?"
                             " AND property_short_id = ?", (r["id"], short)).fetchone()
            date = _json(v["property_value"], None) if v else None
            an = due(date, settings_value) if isinstance(date, str) else None
            if an:
                result.append({"block": r, "source": "p:" + short, "date": date, "due": an, "owner": owner})
    return result


def reminder_check(conn, now: datetime | None = None) -> list[dict]:
    """Creates notifications for reminders that are due and have not yet been shown."""

    now = now or datetime.now()
    triggered = []
    with conn:
        for h in reminders(conn):
            if not (now - GEC_KALMA <= h["due"] <= now):
                continue
            r = h["block"]
            keyword = f"{r['id']}|{h['source']}|{h['due'].isoformat(timespec='minutes')}"
            if conn.execute("SELECT 1 FROM reminder_log WHERE keyword = ?", (keyword,)).fetchone():
                continue
            conn.execute("INSERT INTO reminder_log(keyword, created_time) VALUES(?, ?)", (keyword, db.now()))
            page = find_page(conn, r["id"])
            text = plain_text(_json(r["properties"], {}), conn) or "Untitled"
            data = {"block_id": r["id"], "page_id": page, "text": text[:200], "date": h["date"],
                    "page": _title(conn, page) if page and page != r["id"] else ""}
            add(conn, r["space_id"], h["owner"], "reminder", data)
            triggered.append({**data, "kime": h["owner"]})
    return triggered
