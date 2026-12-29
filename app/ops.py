"""Operation / transaction engine.

The client does not update rows directly; it sends an *operations* array, and the server applies it
within a single SQLite transaction.

Each operation:
    {"pointer": {"table": "block", "id": "...", "spaceId": "..."},
     "command": "set" | "update" | "listAfter" | "listBefore" | "listRemove",
     "path": ["properties", "title"],
     "args": ...}

For undo: before each transaction is applied, an inverse operation array is generated and written
to the `transaction_log.undo_ops` column. So undo is also a transaction.
"""
import copy
import json
import re
import sqlite3
from typing import Any

from . import notifications as notification, db

ALLOWED_TABLES = {
    "block", "space", "collection", "collection_view",
    "discussion", "comment",
}

# columns accepted as the first element of a path. A column that is not listed here
# is rejected, so column names never leak into SQL through the path.
ALLOWED_COLUMNS = {
    "block": {
        "type", "properties", "content", "format", "parent_id", "parent_table",
        "collection_id", "view_ids", "discussions", "alive", "is_template",
        "moved_to_trash", "trashed_time", "last_edited_by_id",
    },
    "space": {"name", "icon", "pages", "settings"},
    "collection": {
        "name", "description", "icon", "cover", "schema", "format",
        "template_pages", "alive",
    },
    "collection_view": {"type", "name", "format", "query2", "alive"},
    "discussion": {"comments", "resolved", "context", "alive"},
    "comment": {"text", "alive"},
}

JSON_COLUMNS = {
    "properties", "content", "format", "pages", "schema", "settings",
    "view_ids", "discussions", "query2", "template_pages", "comments", "text",
}
LIST_COLUMNS = {
    "content", "pages", "view_ids", "discussions", "template_pages",
    "comments", "text",
}


class OperationError(Exception):
    pass


SHORT_ID = re.compile(r"^[A-Za-z0-9_]{1,16}$")


def _read_row(conn, table: str, record_id: str) -> sqlite3.Row | None:
    return conn.execute(f"SELECT * FROM {table} WHERE id = ?", (record_id,)).fetchone()


def _column_value(row: sqlite3.Row, col: str) -> Any:
    raw = row[col]
    if col in JSON_COLUMNS:
        empty = [] if col in LIST_COLUMNS else {}
        if not raw:
            return empty
        try:
            return json.loads(raw)
        except (ValueError, TypeError):
            return empty
    return raw


def _write_internal(root: Any, path_value: list[str], raw_value: Any) -> Any:
    if not path_value:
        return raw_value
    if not isinstance(root, dict):
        root = {}
    node = root
    for part in path_value[:-1]:
        if not isinstance(node.get(part), dict):
            node[part] = {}
        node = node[part]
    if raw_value is None:
        node.pop(path_value[-1], None)
    else:
        node[path_value[-1]] = raw_value
    return root


def _read_internal(root: Any, path_value: list[str]) -> Any:
    node = root
    for part in path_value:
        if isinstance(node, dict) and part in node:
            node = node[part]
        else:
            return None
    return node


def apply(
    conn: sqlite3.Connection,
    operations: list[dict],
    user_id: str | None = None,
    is_undo: bool = False,
    description: str | None = None,
) -> dict:
    """Applies the operations array within a single SQLite transaction."""
    if not isinstance(operations, list) or not operations:
        raise OperationError("operations must not be empty")

    affected: set[tuple[str, str]] = set()
    space_id_last = None
    reverse_flag: list[dict] = []

    with conn:  # on error the whole batch is rolled back
        for order, op in enumerate(operations):
            if not isinstance(op, dict):
                raise OperationError(f"operation {order}: must be a dictionary")
            pointer = op.get("pointer") or {}
            table = pointer.get("table")
            record_id = pointer.get("id")
            command = op.get("command")
            path_value = op.get("path") or []
            args = op.get("args")

            if table not in ALLOWED_TABLES:
                raise OperationError(f"operation {order}: invalid table {table!r}")
            if not record_id or not isinstance(record_id, str):
                raise OperationError(f"operation {order}: pointer.id not found")
            if not isinstance(path_value, list) or not all(isinstance(p, str) for p in path_value):
                raise OperationError(f"operation {order}: path must be a list of strings")

            space_id_last = pointer.get("spaceId") or space_id_last
            row = _read_row(conn, table, record_id)

            if row is None:
                if command != "set" or path_value:
                    raise OperationError(f"operation {order}: {table}/{record_id} not found")
                _new_record(conn, table, record_id, pointer.get("spaceId"), args, user_id)
                reverse_flag.append({
                    "pointer": dict(pointer), "command": "set",
                    "path": ["alive"], "args": 0,
                })
                affected.add((table, record_id))
                continue

            if table == "block" and path_value and path_value[0] in ("prop", "rel"):
                for other in _eav_write(conn, row, path_value, command, args, order, pointer, reverse_flag):
                    affected.add(("block", other))
                affected.add((table, record_id))
                continue

            if command == "set" and not path_value:
                if not isinstance(args, dict):
                    raise OperationError(f"operation {order}: set without a path requires args to be a dictionary")
                for col, raw_value in args.items():
                    old = _column_value(row, col) if col in row.keys() else None
                    _column_write(conn, table, record_id, col, raw_value, order)
                    reverse_flag.append({
                        "pointer": dict(pointer), "command": "set",
                        "path": [col], "args": old,
                    })
            else:
                if not path_value:
                    raise OperationError(f"operation {order}: {command}: path is required")
                col = path_value[0]
                if col not in ALLOWED_COLUMNS[table]:
                    raise OperationError(f"operation {order}: cannot write to {table}.{col}")
                current = _column_value(row, col)
                inner_path = path_value[1:]
                # deepcopy is needed: _write_path_inplace below changes the current value in place,
                # and without a copy the undo record would also become the new value.
                reverse_flag.append({
                    "pointer": dict(pointer), "command": "set",
                    "path": [col], "args": copy.deepcopy(current),
                })

                previous_schema = copy.deepcopy(current) if (table, col) == ("collection", "schema") else None
                if command == "set":
                    new = _write_internal(current, inner_path, args) if inner_path else args
                elif command == "update":
                    if not isinstance(args, dict):
                        raise OperationError(f"operation {order}: update args must be a dictionary")
                    target = _read_internal(current, inner_path) if inner_path else current
                    target = dict(target) if isinstance(target, dict) else {}
                    target.update(args)
                    new = _write_internal(current, inner_path, target) if inner_path else target
                elif command in ("listAfter", "listBefore", "listRemove"):
                    target = _read_internal(current, inner_path) if inner_path else current
                    items_list = list(target) if isinstance(target, list) else []
                    items_list = _list_command(command, items_list, args, order)
                    new = _write_internal(current, inner_path, items_list) if inner_path else items_list
                else:
                    raise OperationError(f"operation {order}: unknown command {command!r}")

                _column_write(conn, table, record_id, col, new, order)
                if previous_schema is not None:
                    for other in _fill_two_way(conn, record_id, previous_schema, new):
                        affected.add(("block", other))

            affected.add((table, record_id))

        tx_id = db.new_id()
        reverse_flag.reverse()
        conn.execute(
            "INSERT INTO transaction_log"
            "(id, space_id, user_id, operations, undo_ops, timestamp, is_undo, description)"
            " VALUES(?,?,?,?,?,?,?,?)",
            (tx_id, space_id_last or "", user_id,
             json.dumps(operations, ensure_ascii=False),
             json.dumps(reverse_flag, ensure_ascii=False),
             db.now(), 1 if is_undo else 0, description),
        )
        for table, record_id in affected:
            if table == "block":
                db.fts_update(conn, record_id)
            elif table == "collection":
                _mirror_schema(conn, record_id)
        notification_count = 0
        if not is_undo:
            _comment_notifications(conn, operations, user_id)
            notification_count = notification.transaction_notifications(conn, operations, user_id, reverse_flag)

    return {
        "transaction_id": tx_id,
        "etkilenen": [{"table": t, "id": i} for t, i in sorted(affected)],
        "notification": notification_count,
    }


def undo(conn: sqlite3.Connection, user_id: str | None = None) -> dict:
    """Reverses the most recent transaction that has not been undone. An undo is also a transaction."""
    row = conn.execute(
        "SELECT id, undo_ops FROM transaction_log"
        " WHERE is_undo = 0 AND undo_ops IS NOT NULL"
        " AND id NOT IN (SELECT description FROM transaction_log WHERE is_undo = 1"
        "                AND description IS NOT NULL)"
        " ORDER BY timestamp DESC, rowid DESC LIMIT 1"
    ).fetchone()
    if row is None:
        raise OperationError("No operation available to undo")
    try:
        reverse_flag = json.loads(row["undo_ops"])
    except (ValueError, TypeError):
        raise OperationError("Undo data is corrupted")
    if not reverse_flag:
        raise OperationError("No operation available to undo")
    return apply(conn, reverse_flag, user_id=user_id, is_undo=True, description=row["id"])


def _list_command(command: str, items_list: list, args: Any, order: int) -> list:
    if not isinstance(args, dict):
        raise OperationError(f"operation {order}: {command} args must be a dictionary")
    raw_value = args.get("id")
    if raw_value is None:
        raise OperationError(f"operation {order}: {command} args.id is required")

    if command == "listRemove":
        return [x for x in items_list if x != raw_value]

    items_list = [x for x in items_list if x != raw_value]
    ref_item = args.get("after") if command == "listAfter" else args.get("before")
    if ref_item is None:
        return items_list + [raw_value] if command == "listAfter" else [raw_value] + items_list
    try:
        placeholders = items_list.index(ref_item)
    except ValueError:
        return items_list + [raw_value]
    if command == "listAfter":
        return items_list[: placeholders + 1] + [raw_value] + items_list[placeholders + 1:]
    return items_list[:placeholders] + [raw_value] + items_list[placeholders:]


def _column_write(conn, table: str, record_id: str, col: str, raw_value: Any, order: int) -> None:
    if col not in ALLOWED_COLUMNS[table]:
        raise OperationError(f"operation {order}: cannot write to {table}.{col}")
    raw = json.dumps(raw_value, ensure_ascii=False) if col in JSON_COLUMNS else raw_value

    chunks = [f"{col} = ?"]
    values_list: list[Any] = [raw]
    if table in _VERSION_COLUMN_TYPES:
        chunks.append("version = version + 1")
    if table in _LAST_EDIT_TYPES:
        chunks.append("last_edited_time = ?")
        values_list.append(db.now())
    values_list.append(record_id)

    conn.execute(
        f"UPDATE {table} SET {', '.join(chunks)} WHERE id = ?",
        tuple(values_list),
    )


# The columns for each table must exactly match the schema in app/db.py.
_VERSION_COLUMN_TYPES = {"block", "space", "collection", "collection_view"}
_LAST_EDIT_TYPES = {"block", "space", "collection", "collection_view", "comment"}


def _new_record(conn, table: str, record_id: str, space_id: str | None, args: Any,
                user_id: str | None) -> None:
    if not isinstance(args, dict):
        raise OperationError("Arguments for a new record must be a dictionary")
    an = db.now()
    sid = space_id or args.get("space_id") or ""

    if table == "block":
        conn.execute(
            "INSERT INTO block(id, space_id, type, properties, content, format,"
            " parent_id, parent_table, collection_id, view_ids, alive, is_template,"
            " created_time, last_edited_time, created_by_id, last_edited_by_id)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (record_id, sid, args.get("type", "text"),
             json.dumps(args.get("properties", {}), ensure_ascii=False),
             json.dumps(args.get("content", []), ensure_ascii=False),
             json.dumps(args.get("format", {}), ensure_ascii=False),
             args.get("parent_id"), args.get("parent_table", "block"),
             args.get("collection_id"),
             json.dumps(args.get("view_ids", []), ensure_ascii=False),
             1 if args.get("alive", True) else 0,
             1 if args.get("is_template") else 0,
             an, an, user_id, user_id),
        )
    elif table == "collection":
        conn.execute(
            "INSERT INTO collection(id, space_id, name, icon, schema, format,"
            " parent_id, parent_table, alive, created_time, last_edited_time)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (record_id, sid, args.get("name"), args.get("icon"),
             json.dumps(args.get("schema", {}), ensure_ascii=False),
             json.dumps(args.get("format", {}), ensure_ascii=False),
             args.get("parent_id", ""), args.get("parent_table", "block"),
             1, an, an),
        )
    elif table == "collection_view":
        conn.execute(
            "INSERT INTO collection_view(id, space_id, type, name, format, query2,"
            " parent_id, parent_table, alive, created_time, last_edited_time)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (record_id, sid, args.get("type", "table"), args.get("name"),
             json.dumps(args.get("format", {}), ensure_ascii=False),
             json.dumps(args.get("query2", {}), ensure_ascii=False),
             args.get("parent_id", ""), args.get("parent_table", "block"),
             1, an, an),
        )
    elif table == "discussion":
        conn.execute(
            "INSERT INTO discussion(id, space_id, parent_id, parent_table,"
            " comments, resolved, context, alive, created_time)"
            " VALUES(?,?,?,?,?,?,?,?,?)",
            (record_id, sid, args.get("parent_id", ""),
             args.get("parent_table", "block"),
             json.dumps(args.get("comments", []), ensure_ascii=False),
             0, args.get("context"), 1, an),
        )
    elif table == "comment":
        conn.execute(
            "INSERT INTO comment(id, space_id, parent_id, parent_table, text,"
            " created_by_id, alive, created_time, last_edited_time)"
            " VALUES(?,?,?,?,?,?,?,?,?)",
            (record_id, sid, args.get("parent_id", ""),
             args.get("parent_table", "discussion"),
             json.dumps(args.get("text", []), ensure_ascii=False),
             user_id, 1, an, an),
        )
    else:
        raise OperationError(f"new record is not supported for {table}")


def redo(conn: sqlite3.Connection, user_id: str | None = None) -> dict:
    """Re-applies the most recently undone transaction. If a normal edit was made in between,
    the redo stack is considered cleared (standard editor behavior)."""
    rows = conn.execute(
        "SELECT id, is_undo, description, undo_ops FROM transaction_log"
        " ORDER BY timestamp DESC, rowid DESC LIMIT 400").fetchall()
    duplicated = {r["description"][len("redo:"):] for r in rows
                  if r["description"] and r["description"].startswith("redo:")}
    for r in rows:
        if r["description"] and r["description"].startswith("redo:"):
            continue
        if not r["is_undo"]:
            break
        if r["id"] in duplicated:
            continue
        reverse_flag = json.loads(r["undo_ops"] or "[]")
        if not reverse_flag:
            break
        return apply(conn, reverse_flag, user_id=user_id, is_undo=False,
                      description="redo:" + r["id"])
    raise OperationError("no operation to repeat")


def _eav_write(conn, row, path_value, command, args, order, pointer, reverse_flag) -> list[str]:
    """Writes block_property_value (prop) and association_relation (rel).
    The value does not live in the row; it lives in a separate table.
    For two-way relations, returns the ids of the rows on the other side."""
    other_rows: list[str] = []
    if command != "set" or len(path_value) != 2 or not SHORT_ID.match(path_value[1]):
        raise OperationError(f"operation {order}: {path_value[0]} path must be [\"{path_value[0]}\", short_id]")
    block_id, short = row["id"], path_value[1]

    if path_value[0] == "prop":
        old = conn.execute(
            "SELECT property_value FROM block_property_value"
            " WHERE parent_id = ? AND property_short_id = ?", (block_id, short)).fetchone()
        old_value = json.loads(old["property_value"]) if old and old["property_value"] else None
        if args is None:
            conn.execute("DELETE FROM block_property_value"
                         " WHERE parent_id = ? AND property_short_id = ?", (block_id, short))
        else:
            conn.execute(
                "INSERT INTO block_property_value(id, space_id, parent_id,"
                " property_short_id, property_value) VALUES(?,?,?,?,?)"
                " ON CONFLICT(parent_id, property_short_id) DO UPDATE SET"
                " property_value = excluded.property_value, version = version + 1",
                (db.new_id(), row["space_id"], block_id, short,
                 json.dumps(args, ensure_ascii=False)))
    else:
        if not isinstance(args, list) or not all(isinstance(x, str) for x in args):
            raise OperationError(f"operation {order}: rel args must be a list of ids")
        old_value = [r["to_block_id"] for r in conn.execute(
            "SELECT to_block_id FROM association_relation WHERE from_block_id = ?"
            " AND property_short_id = ? AND alive = 1 ORDER BY created_time",
            (block_id, short)).fetchall()]
        conn.execute("UPDATE association_relation SET alive = 0"
                     " WHERE from_block_id = ? AND property_short_id = ?", (block_id, short))
        for target in args[:500]:
            conn.execute(
                "INSERT INTO association_relation(id, space_id, from_block_id,"
                " to_block_id, property_short_id, created_time) VALUES(?,?,?,?,?,?)"
                " ON CONFLICT(from_block_id, to_block_id, property_short_id)"
                " DO UPDATE SET alive = 1, created_time = excluded.created_time",
                (db.new_id(), row["space_id"], block_id, target, short, db.now()))
        other_rows = _sync_reverse_relation(conn, row, short, old_value, args[:500])

    conn.execute("UPDATE block SET version = version + 1, last_edited_time = ?"
                 " WHERE id = ?", (db.now(), block_id))
    reverse_flag.append({"pointer": dict(pointer), "command": "set",
                 "path": list(path_value), "args": old_value})
    return other_rows


def _schema_def(conn, collection_id, short) -> dict:
    r = conn.execute("SELECT schema FROM collection WHERE id = ?", (collection_id,)).fetchone()
    try:
        t = (json.loads(r["schema"] or "{}") if r else {}).get(short)
    except (ValueError, TypeError, AttributeError):
        return {}
    return t if isinstance(t, dict) else {}


def _write_reverse(conn, space_id, source, target, short, is_live: bool) -> None:
    if is_live:
        conn.execute(
            "INSERT INTO association_relation(id, space_id, from_block_id,"
            " to_block_id, property_short_id, created_time) VALUES(?,?,?,?,?,?)"
            " ON CONFLICT(from_block_id, to_block_id, property_short_id)"
            " DO UPDATE SET alive = 1",
            (db.new_id(), space_id, source, target, short, db.now()))
    else:
        conn.execute("UPDATE association_relation SET alive = 0 WHERE from_block_id = ?"
                     " AND to_block_id = ? AND property_short_id = ?", (source, target, short))
    conn.execute("UPDATE block SET version = version + 1, last_edited_time = ? WHERE id = ?",
                 (db.now(), source))


def _sync_reverse_relation(conn, row, short, old: list, new: list) -> list[str]:
    """Two-way relation: when row A links its r property to row B's t property, the reverse record is written
    to the opposite property on B; when the link is removed, that record is removed too.
    The other side is not added as a separate operation in the transaction: when undo restores
    A's side to the old list, this function runs again and makes B match."""
    if not row["collection_id"]:
        return []
    definition = _schema_def(conn, row["collection_id"], short)
    opposite = definition.get("property")
    if definition.get("type") != "relation" or not isinstance(opposite, str) or not SHORT_ID.match(opposite):
        return []
    old_set, new_set = set(old or []), set(new or [])
    touched = []
    for t in new_set - old_set:
        if conn.execute("SELECT 1 FROM block WHERE id = ? AND alive = 1", (t,)).fetchone():
            _write_reverse(conn, row["space_id"], t, row["id"], opposite, True)
            touched.append(t)
    for t in old_set - new_set:
        _write_reverse(conn, row["space_id"], t, row["id"], opposite, False)
        touched.append(t)
    return touched


def _fill_two_way(conn, collection_id, previous, new) -> list[str]:
    """When an existing one-way relation is turned into two-way, backfills the other side."""
    if not isinstance(new, dict):
        return []
    previous = previous if isinstance(previous, dict) else {}
    touched: list[str] = []
    for short, definition in new.items():
        if not isinstance(definition, dict) or definition.get("type") != "relation":
            continue
        opposite = definition.get("property")
        if not isinstance(opposite, str) or not SHORT_ID.match(opposite):
            continue
        if (previous.get(short) or {}).get("property") == opposite:
            continue
        for r in conn.execute(
                "SELECT a.from_block_id, a.to_block_id, a.space_id FROM association_relation a"
                " JOIN block b ON b.id = a.from_block_id"
                " WHERE a.alive = 1 AND a.property_short_id = ? AND b.collection_id = ? AND b.alive = 1",
                (short, collection_id)).fetchall():
            _write_reverse(conn, r["space_id"], r["to_block_id"], r["from_block_id"], opposite, True)
            touched.append(r["to_block_id"])
    return touched


def _mirror_schema(conn, collection_id: str) -> None:
    """The collection.schema JSON is the single source of truth; the collection_property_schema
    table is regenerated from it."""
    row = conn.execute("SELECT space_id, schema FROM collection WHERE id = ?",
                         (collection_id,)).fetchone()
    if row is None:
        return
    try:
        table_schema = json.loads(row["schema"] or "{}")
    except (ValueError, TypeError):
        return
    conn.execute("UPDATE collection_property_schema SET alive = 0 WHERE parent_id = ?",
                 (collection_id,))
    for short, definition in table_schema.items():
        if not isinstance(definition, dict):
            continue
        conn.execute(
            "INSERT INTO collection_property_schema(id, space_id, parent_id,"
            " property_short_id, property_schema) VALUES(?,?,?,?,?)"
            " ON CONFLICT(parent_id, property_short_id) DO UPDATE SET"
            " property_schema = excluded.property_schema, alive = 1,"
            " version = version + 1",
            (db.new_id(), row["space_id"], collection_id, short,
             json.dumps(definition, ensure_ascii=False)))


def _comment_notifications(conn, operations, user_id) -> None:
    """Adds inbox notifications when a new comment is created.

    Recipients are the page's creator, its followers and everyone who already commented in the
    same discussion; the comment's author is never notified. People written as "@Name" in the
    comment text get a "mention" notification instead of a plain "comment" one.
    """
    author = user_id or ""
    who = notification.person_name(conn, author)
    for op in operations:
        p = op.get("pointer") or {}
        if p.get("table") != "comment" or op.get("command") != "set" or op.get("path"):
            continue
        args = op.get("args") or {}
        text = "".join(x[0] for x in args.get("text") or []
                       if isinstance(x, list) and x and isinstance(x[0], str))
        disc = conn.execute("SELECT parent_id, space_id FROM discussion WHERE id = ?",
                            (args.get("parent_id"),)).fetchone()
        if disc is None:
            continue
        page = notification.find_page(conn, disc["parent_id"]) or disc["parent_id"]
        data = {"block_id": disc["parent_id"], "page_id": page, "who": who,
                "page": notification.page_title(conn, page), "text": text[:200]}

        mentioned = notification.mentioned_in_text(conn, text)
        recipients = set()
        row = conn.execute("SELECT created_by_id FROM block WHERE id = ?", (page,)).fetchone()
        if row and row["created_by_id"] and (row["created_by_id"] == notification.LOCAL
                                             or row["created_by_id"].startswith("ag:")):
            recipients.add(row["created_by_id"])
        recipients.update(r["user_id"] for r in conn.execute(
            "SELECT user_id FROM follow WHERE block_id = ?", (page,)).fetchall())
        recipients.update(r["created_by_id"] for r in conn.execute(
            "SELECT created_by_id FROM comment WHERE parent_id = ? AND alive = 1",
            (args.get("parent_id"),)).fetchall() if r["created_by_id"])

        for uid in mentioned - {author}:
            notification.add(conn, disc["space_id"], uid, "mention", data)
        for uid in recipients - mentioned - {author}:
            notification.add(conn, disc["space_id"], uid, "comment", data)
