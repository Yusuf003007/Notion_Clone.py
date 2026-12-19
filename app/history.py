"""Page history and time machine.

The transaction_log stores the inverse of every operation. To view a page's previous state,
the current block state is loaded into memory and subsequent operations are reversed.
The database is not modified.

Restoring a previous state: the difference between the selected state and the current
state is written as a single transaction, so the restore operation itself can be undone
with Ctrl+Z.
"""

import copy
import json
import sqlite3

PAGE_TYPES = {"page", "collection_view_page"}
NO_NESTING = PAGE_TYPES | {"collection_view"}
JSON_FIELDS = ("properties", "format", "content", "view_ids", "discussions")
GROUP_INTERVAL_MS = 3 * 60 * 1000   # Nearby edits within this interval are grouped into a single version.


def _resolve(raw, empty):
    try:
        v = json.loads(raw) if raw else empty
    except (ValueError, TypeError):
        return empty
    return v if isinstance(v, type(empty)) else empty


def _block(r: sqlite3.Row) -> dict:
    d = dict(r)
    for k, empty in (("properties", {}), ("format", {}), ("content", []), ("view_ids", []), ("discussions", [])):
        d[k] = _resolve(d.get(k), empty)
    for k in ("alive", "is_template", "moved_to_trash"):
        d[k] = bool(d.get(k))
    return d


def _today_status(conn) -> dict[str, dict]:
    return {r["id"]: _block(r) for r in conn.execute("SELECT * FROM block").fetchall()}


def _order(conn, tx_id: str) -> tuple[int, int] | None:
    r = conn.execute("SELECT timestamp, rowid FROM transaction_log WHERE id = ?", (tx_id,)).fetchone()
    return (r["timestamp"], r["rowid"]) if r else None


def _rewind(conn, state: dict, order: tuple[int, int]) -> int:
    """Applies the inverse of operations after the given order to the in-memory state."""
    ts, rid = order
    n = 0
    for r in conn.execute(
            "SELECT undo_ops FROM transaction_log WHERE timestamp > ? OR (timestamp = ? AND rowid > ?)"
            " ORDER BY timestamp DESC, rowid DESC", (ts, ts, rid)):
        for o in _resolve(r["undo_ops"], []):
            ptr = o.get("pointer") or {}
            path_value = o.get("path") or []
            if ptr.get("table") != "block" or not path_value or path_value[0] in ("prop", "rel"):
                continue
            b = state.get(ptr.get("id"))
            if b is None:
                continue
            raw_value = copy.deepcopy(o.get("args"))
            if path_value[0] in ("alive", "moved_to_trash", "is_template"):
                raw_value = bool(raw_value)
            if len(path_value) == 1:
                b[path_value[0]] = raw_value
            else:   # inner path (undo_ops normally writes the whole column; supported anyway)
                target = b.setdefault(path_value[0], {})
                for p in path_value[1:-1]:
                    target = target.setdefault(p, {}) if isinstance(target, dict) else {}
                if isinstance(target, dict):
                    target[path_value[-1]] = raw_value
        n += 1
    return n


def _visible(b: dict | None) -> bool:
    return bool(b) and b.get("alive") and not b.get("moved_to_trash")


def sub_tree(state: dict, root: str) -> list[str]:
    """Returns the page's own content; child pages and databases are excluded because they have their own history."""
    out, seen = [], set()

    def walk(i: str, depth: int) -> None:
        b = state.get(i)
        if i in seen or not _visible(b) or depth > 40:
            return
        seen.add(i)
        out.append(i)
        if depth > 0 and b["type"] in NO_NESTING:
            return
        for c in b.get("content") or []:
            walk(c, depth + 1)

    walk(root, 0)
    return out


def versions(conn, root: str, limit_value: int = 300) -> list[dict]:
    """Groups operations affecting a page into versions based on their timestamps, newest first."""
    ids = [r["id"] for r in conn.execute(
        "WITH RECURSIVE tree_ids(id, d) AS (SELECT id, 0 FROM block WHERE id = ?"
        " UNION ALL SELECT b.id, a.d + 1 FROM block b JOIN tree_ids a ON b.parent_id = a.id"
        " AND b.parent_table = 'block' WHERE a.d < 12) SELECT id FROM tree_ids", (root,)).fetchall()]
    if not ids:
        return []
    set_items = set(ids)
    rows = []
    # Use instr for preliminary filtering, then verify pointers.
    for part in range(0, len(ids), 200):
        group_item = ids[part:part + 200]
        condition = " OR ".join(["instr(operations, ?) > 0"] * len(group_item))
        rows += conn.execute(
            f"SELECT id, timestamp, rowid AS sequence_no, user_id, operations, is_undo, description FROM transaction_log"
            f" WHERE {condition}", group_item).fetchall()
    single = {}
    for r in rows:
        operations = _resolve(r["operations"], [])
        if any((o.get("pointer") or {}).get("id") in set_items for o in operations if isinstance(o, dict)):
            single[r["id"]] = (r, len(operations))
    sorted_flag = sorted(single.values(), key=lambda x: (x[0]["timestamp"], x[0]["sequence_no"]), reverse=True)[:limit_value]

    out: list[dict] = []
    for r, n in sorted_flag:
        who = r["user_id"] or ""
        ad = who[3:] if who.startswith("ag:") else ("Automation" if who.startswith("automation") else
                                                    "Recurring template" if who == "template-repeat" else "You")
        last = out[-1] if out else None
        if last and last["who"] == ad and last["_oldest"] - r["timestamp"] <= GROUP_INTERVAL_MS:
            last["operation"] += n
            last["_oldest"] = r["timestamp"]
            last["start"] = r["timestamp"]
            continue
        out.append({"tx": r["id"], "time": r["timestamp"], "start": r["timestamp"], "_oldest": r["timestamp"],
                    "who": ad, "operation": n, "restore_ops": bool(r["description"] and r["description"].startswith("version:"))})
    for s in out:
        s.pop("_oldest", None)
    return out


def moment_status(conn, root: str, tx_id: str) -> dict:
    """Page state immediately after transaction tx_id: {root, blocks}."""
    order = _order(conn, tx_id)
    if order is None:
        raise KeyError("version not found")
    state = _today_status(conn)
    _rewind(conn, state, order)
    ids = sub_tree(state, root)
    if root not in ids:
        raise KeyError("Page did not exist at this point")
    return {"root": root, "bloklar": {i: state[i] for i in ids}}


def restore_ops(conn, root: str, tx_id: str) -> list[dict]:
    """Returns the operations required to restore the state at transaction tx_id."""
    order = _order(conn, tx_id)
    if order is None:
        raise KeyError("version not found")
    today_value = _today_status(conn)
    old = copy.deepcopy(today_value)
    _rewind(conn, old, order)
    old_ids = sub_tree(old, root)
    if root not in old_ids:
        raise KeyError("Page did not exist at this point")
    today_ids = sub_tree(today_value, root)
    old_set = set(old_ids)
    sp = today_value[root]["space_id"]
    operations: list[dict] = []
    ptr = lambda i: {"table": "block", "id": i, "spaceId": sp}

    for i in old_ids:
        e, b = old[i], today_value.get(i)
        if b is None:   # Permanently deleted: recreate the block.
            operations.append({"pointer": ptr(i), "command": "set", "path": [], "args": {
                k: e.get(k) for k in ("type", "properties", "format", "content", "parent_id", "parent_table", "collection_id")}})
            continue
        sub_page = i != root and e["type"] in NO_NESTING
        fields = ("alive", "moved_to_trash", "parent_id", "parent_table") if sub_page else \
            ("type", "properties", "format", "content", "alive", "moved_to_trash", "parent_id", "parent_table")
        for field in fields:
            ev, bv = e.get(field), b.get(field)
            if field == "content":
                # Child pages and databases added after that point are preserved and appended.
                protected = [c for c in (bv or []) if c not in old_set and _visible(today_value.get(c))
                           and today_value[c]["type"] in NO_NESTING]
                ev = list(ev or []) + protected
            if field in ("alive", "moved_to_trash"):
                ev, bv = bool(ev), bool(bv)
            if ev != bv:
                operations.append({"pointer": ptr(i), "command": "set", "path": [field],
                                 "args": (1 if ev else 0) if field in ("alive", "moved_to_trash") else ev})
    for i in today_ids:
        if i not in old_set and today_value[i]["type"] not in NO_NESTING:
            operations.append({"pointer": ptr(i), "command": "set", "path": ["alive"], "args": 0})
    return operations
