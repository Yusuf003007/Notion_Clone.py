"""Flask REST layer. All write operations go through /api/transaction."""
import hmac
import io
import json
import mimetypes
import os
import re
import sqlite3
import threading
import time
import zipfile
from urllib.parse import unquote

from flask import (Blueprint, Flask, Response, abort, current_app, g, jsonify, redirect, request,
                   send_from_directory)

from .ai_api import ai_api
from .analytics_api import stats_api
from .habits_api import habits_api
from .study_api import study_api
from . import __version__, notifications as notification, realtime as live, db, formula, desktop, preview, ops, automation, templates as template, queries as query, history as version

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
api = Blueprint("api", __name__, url_prefix="/api")

USER = "yerel-user"


def connection() -> sqlite3.Connection:
    if "conn" not in g:
        g.conn = db.connect()
    return g.conn


def _resolve(raw, empty):
    if not raw:
        return empty
    try:
        return json.loads(raw)
    except (ValueError, TypeError):
        return empty


def _block(row: sqlite3.Row) -> dict:
    d = dict(row)
    d["properties"] = _resolve(d.get("properties"), {})
    d["format"] = _resolve(d.get("format"), {})
    d["content"] = _resolve(d.get("content"), [])
    d["view_ids"] = _resolve(d.get("view_ids"), [])
    d["discussions"] = _resolve(d.get("discussions"), [])
    for b in ("alive", "is_template", "moved_to_trash"):
        if b in d:
            d[b] = bool(d[b])
    return d


def _iso(ms) -> str | None:
    if not ms:
        return None
    import datetime
    return datetime.datetime.fromtimestamp(ms / 1000).isoformat(timespec="minutes")


def _title(row_or_dict) -> str:
    p = row_or_dict.get("properties") if isinstance(row_or_dict, dict) else {}
    t = p.get("title") if isinstance(p, dict) else None
    if not isinstance(t, list):
        return ""
    return "".join(part[0] for part in t
                   if isinstance(part, list) and part and isinstance(part[0], str))


# state / meta

@api.get("/status")
def state():
    conn = connection()
    say_value = lambda s: conn.execute(s).fetchone()["n"]
    return jsonify({
        "version": __version__,
        "veritabani": db.data_path(),
        "sqlite": sqlite3.sqlite_version,
        "schema_version": db.SCHEMA_VERSION,
        "block": say_value("SELECT COUNT(*) n FROM block WHERE alive=1 AND moved_to_trash=0"),
        "trash": say_value("SELECT COUNT(*) n FROM block WHERE moved_to_trash=1"),
        "collection": say_value("SELECT COUNT(*) n FROM collection WHERE alive=1"),
        "view": say_value("SELECT COUNT(*) n FROM collection_view WHERE alive=1"),
        "comment": say_value("SELECT COUNT(*) n FROM comment WHERE alive=1"),
        "transaction": say_value("SELECT COUNT(*) n FROM transaction_log"),
        "fts5": _fts5_available(conn),
        "block_types": db.BLOCK_TYPES,
        "property_types": db.PROPERTY_TYPES,
        "view_types": db.VIEW_TYPES,
    })


def _fts5_available(conn) -> bool:
    try:
        conn.execute("SELECT 1 FROM block_fts LIMIT 1").fetchone()
        return True
    except sqlite3.Error:
        return False


# space

@api.get("/space")
def space_list():
    conn = connection()
    result = []
    for s in conn.execute("SELECT * FROM space ORDER BY created_time").fetchall():
        d = dict(s)
        d["pages"] = _resolve(d["pages"], [])
        d["settings"] = _resolve(d["settings"], {})
        result.append(d)
    return jsonify(result)


@api.get("/edges/<space_id>")
def sidebar_tree(space_id: str):
    """Sidebar: favorites, page tree (inner pages), and recently visited pages."""
    conn = connection()
    s = conn.execute("SELECT pages FROM space WHERE id = ?", (space_id,)).fetchone()
    if s is None:
        return jsonify({"error": "Workspace not found"}), 404
    root_ids = _resolve(s["pages"], [])

    rows = conn.execute(
        "SELECT id, type, properties, format, content, parent_id, collection_id"
        " FROM block WHERE space_id = ? AND alive = 1 AND moved_to_trash = 0",
        (space_id,),
    ).fetchall()
    map = {r["id"]: _block(r) for r in rows}

    def node(bid, depth=0):
        b = map.get(bid)
        if b is None or depth > 6:
            return None
        children_list = []
        for cid in b["content"]:
            c = map.get(cid)
            if c and c["type"] in ("page", "collection_view_page"):
                below = node(cid, depth + 1)
                if below:
                    children_list.append(below)
        return {
            "id": bid,
            "title": _title(b) or "Untitled",
            "icon": b["format"].get("page_icon"),
            "type": b["type"],
            "team": b["format"].get("ekip_alani") if depth == 0 else None,
            "cocuklar": children_list,
        }

    tree = [d for d in (node(i) for i in root_ids) if d]

    favorite_ids = [r["block_id"] for r in conn.execute(
        "SELECT block_id FROM follow WHERE user_id = ? AND space_id = ?"
        " ORDER BY created_time DESC", (USER, space_id)).fetchall()]
    favorites = [{"id": i, "title": _title(map[i]) or "Untitled",
                  "icon": map[i]["format"].get("page_icon")}
                 for i in favorite_ids if i in map]

    last_ids = [r["block_id"] for r in conn.execute(
        "SELECT block_id FROM page_visit WHERE user_id = ? AND space_id = ?"
        " ORDER BY last_visited DESC LIMIT 8", (USER, space_id)).fetchall()]
    last = [{"id": i, "title": _title(map[i]) or "Untitled",
            "icon": map[i]["format"].get("page_icon")}
           for i in last_ids if i in map]

    template_items = [{"id": b["id"], "title": _title(b) or "Untitled",
                  "icon": b["format"].get("page_icon")}
                 for b in (_block(r) for r in conn.execute(
                     "SELECT id, properties, format FROM block WHERE space_id = ?"
                     " AND is_template = 1 AND alive = 1 AND moved_to_trash = 0",
                     (space_id,)).fetchall())]
    unread = conn.execute(
        "SELECT COUNT(*) n FROM notification WHERE user_id = ? AND read = 0",
        (_user_id(),)).fetchone()["n"]
    # Shared: pages edited by people connected over the local network
    shared, cache, seen = [], {}, set()
    for r in conn.execute("SELECT user_id, operations FROM transaction_log WHERE user_id LIKE 'ag:%'"
                          " ORDER BY timestamp DESC LIMIT 300").fetchall():
        for u in _UUID_RE.findall(r["operations"] or ""):
            s = _inner_page(conn, u, cache) if u in map else None
            if s and s in map and s not in seen:
                seen.add(s)
                shared.append({"id": s, "title": _title(map[s]) or "Untitled",
                                   "icon": map[s]["format"].get("page_icon"), "type": map[s]["type"],
                                   "who": r["user_id"][3:]})
        if len(shared) >= 12:
            break
    return jsonify({"tree": tree, "favorites": favorites, "last_time": last,
                    "templates": template_items, "unread": unread,
                    "shared": shared, "team": live.network_status()})


# block / page

@api.get("/block/<block_id>")
def get_block(block_id: str):
    row = connection().execute("SELECT * FROM block WHERE id = ?", (block_id,)).fetchone()
    if row is None:
        return jsonify({"error": "block not found"}), 404
    return jsonify(_block(row))


@api.get("/page/<block_id>")
def get_page(block_id: str):
    conn = connection()
    root = conn.execute(
        "SELECT * FROM block WHERE id = ? AND alive = 1", (block_id,)).fetchone()
    if root is None:
        return jsonify({"error": "page not found"}), 404

    rows = conn.execute(
        """
        WITH RECURSIVE tree_ids(id, depth) AS (
            SELECT id, 0 FROM block WHERE id = ?
            UNION ALL
            SELECT b.id, a.depth + 1 FROM block b JOIN tree_ids a ON b.parent_id = a.id
            WHERE b.alive = 1 AND a.depth < 12
        )
        SELECT b.* FROM block b JOIN tree_ids ON b.id = tree_ids.id
        WHERE b.alive = 1 AND b.moved_to_trash = 0
        """,
        (block_id,),
    ).fetchall()
    blocks = {s["id"]: _block(s) for s in rows}

    # visit record (page_visit). Skipped with ?visit=0; used for duplicating and moving
    # uploaded pages do not enter recent visits.
    if request.args.get("visit") != "0":
      conn.execute(
        "INSERT INTO page_visit(id, space_id, user_id, block_id, last_visited)"
        " VALUES(?,?,?,?,?)"
        " ON CONFLICT(user_id, block_id) DO UPDATE SET"
        " visit_count = visit_count + 1, last_visited = excluded.last_visited",
        (db.new_id(), root["space_id"], USER, block_id, db.now()),
      )
      conn.execute("INSERT INTO page_view_log(block_id, user_id, time) VALUES(?,?,?)",
                   (block_id, _user_id(), db.now()))
      conn.commit()

    # breadcrumb
    path_value, valid, guard = [], root["parent_id"], 0
    while valid and guard < 12:
        top_value = conn.execute(
            "SELECT id, properties, parent_id, parent_table FROM block WHERE id = ?",
            (valid,)).fetchone()
        if top_value is None:
            break
        path_value.append({"id": top_value["id"], "title": _title(_block(top_value)) or "Untitled"})
        valid, guard = top_value["parent_id"], guard + 1
    path_value.reverse()

    favorite = conn.execute(
        "SELECT 1 FROM follow WHERE user_id = ? AND block_id = ?",
        (USER, block_id)).fetchone() is not None

    row_info = None
    if root["type"] == "page" and root["collection_id"]:
        column = conn.execute("SELECT * FROM collection WHERE id = ? AND alive = 1",
                           (root["collection_id"],)).fetchone()
        if column is not None and column["parent_id"] == root["parent_id"]:
            table_schema = _resolve(column["schema"], {})
            row = _collection_rows(conn, column, table_schema, single_id=block_id)
            row_info = {
                "collection": {"id": column["id"], "name": column["name"], "schema": table_schema},
                "values": row[0]["values"] if row else {},
            }

    return jsonify({
        "root": block_id, "bloklar": blocks, "breadcrumb": path_value, "favorite": favorite,
        "row": row_info,
    })


# transaction

def _local_request() -> bool:
    return request.remote_addr in ("127.0.0.1", "::1")


def _who() -> tuple[str, str]:
    """(client tab identity, user name) — taken from the X-Client / X-User-Name headers."""
    caller = (request.headers.get("X-Client") or "")[:64]
    ad = unquote(request.headers.get("X-User-Name") or "").strip()[:40]
    return caller, ad or "Me"


def _user_id() -> str:
    """Local window 'yerel-user'; people connecting over the network write with their own names
    (shown in the last-edited / created-by fields)."""
    return USER if _local_request() else "ag:" + _who()[1]


def _publish_change(conn, affected: list[dict], tx_id=None, client_name: tuple | None = None) -> None:
    """Publishes the affected records, the pages containing them, and the collections.
    If clients have open pages that overlap, they fetch new values via /api/records."""
    caller, ad = client_name or _who()
    cache: dict = {}
    blocks, pages, collections, views, tree = [], set(), set(), [], False
    for k in affected:
        table, item_id = k["table"], k["id"]
        if table == "block":
            blocks.append(item_id)
            r = conn.execute("SELECT type, parent_id, parent_table, collection_id FROM block WHERE id = ?",
                             (item_id,)).fetchone()
            if r is None:
                continue
            if r["type"] in PAGE_TYPES or r["parent_table"] == "space":
                tree = True
            if r["collection_id"]:
                collections.add(r["collection_id"])
            page = _inner_page(conn, item_id, cache) or (
                _inner_page(conn, r["parent_id"], cache) if r["parent_table"] == "block" else None)
            if page:
                pages.add(page)
        elif table == "collection":
            collections.add(item_id)
        elif table == "collection_view":
            views.append(item_id)
            r = conn.execute("SELECT b.collection_id FROM collection_view v JOIN block b ON b.id = v.parent_id"
                             " WHERE v.id = ?", (item_id,)).fetchone()
            if r and r["collection_id"]:
                collections.add(r["collection_id"])
        elif table == "space":
            tree = True
    live.hub.publish({
        "type": "changed", "client": caller, "who": ad, "tx": tx_id,
        "bloklar": blocks, "pages": sorted(pages), "collections": sorted(collections),
        "view_list": views, "tree": tree,
    })


@api.post("/transaction")
def transaction_send():
    body = request.get_json(silent=True) or {}
    conn = connection()
    try:
        result = ops.apply(
            conn, body.get("operations"),
            user_id=_user_id(),
            is_undo=bool(body.get("is_undo")),
            description=body.get("description"),
        )
    except ops.OperationError as e:
        return jsonify({"error": str(e)}), 400
    except sqlite3.Error as e:
        return jsonify({"error": f"sqlite: {e}"}), 500
    _publish_change(conn, result.get("etkilenen", []), result.get("transaction_id"))
    if not body.get("is_undo"):
        try:
            new_notification = result.get("notification", 0) + notification.edit_notifications(
                conn, result.get("etkilenen", []), _user_id())
        except sqlite3.Error:
            new_notification = 0
        if new_notification:
            live.hub.publish({"type": "changed", "client": "notification", "who": "", "bloklar": [],
                                  "pages": [], "collections": [], "view_list": [], "tree": False,
                                  "notification": True})
    # database automations (run on the server, for every client)
    if not body.get("is_undo"):
        try:
            auto_ops, worker = automation.fire_automation(conn, body.get("operations"), _user_id())
            if auto_ops:
                o = ops.apply(conn, auto_ops, user_id=automation.AUTOMATION_USER, description="automation")
                _publish_change(conn, o.get("etkilenen", []), o.get("transaction_id"), ("automation", "Automation"))
            if worker:
                result["automation"] = worker
                live.hub.publish({"type": "changed", "client": "automation", "who": "Automation", "bloklar": [],
                                      "pages": [], "collections": [], "view_list": [], "tree": False, "notification": True})
        except (ops.OperationError, sqlite3.Error) as e:
            result["automation_error"] = str(e)
    return jsonify(result)


# live (real-time)
@api.get("/live")
def live_wait():
    """Long poll: ?last_time=<seq>. Returns immediately on a new event, otherwise after ~20 s."""
    try:
        last = int(request.args.get("last_time", "-1"))
    except ValueError:
        last = -1
    result = live.hub.wait_for(last)
    result["assets"] = live.hub.assets()
    return jsonify(result)


@api.post("/presence")
def presence_report():
    """Presence: who is on which page and in which block."""
    d = request.get_json(silent=True) or {}
    caller = str(d.get("client") or "")[:64]
    if not re.fullmatch(r"[A-Za-z0-9-]{8,64}", caller):
        return jsonify({"error": "Invalid client ID"}), 400
    clean = lambda x, n: (str(x)[:n] if x else None)
    if _local_request() and clean(d.get("name"), 40):
        # Keep the owner's display name current, so "@Name" from network users reaches this computer
        # right after a rename (not only after the @ menu is opened here).
        notification.local_name_save(connection(), clean(d.get("name"), 40))
    live.hub.presence_update(caller, {
        "name": clean(d.get("name"), 40) or "Untitled", "color": clean(d.get("color"), 16),
        "page": clean(d.get("page"), 64), "block": clean(d.get("block"), 64),
        "local": _local_request(),
    })
    return jsonify({"ok": True})


@api.post("/presence/leave")
def presence_leave():
    d = request.get_json(silent=True, force=True) or {}
    live.hub.presence_remove(str(d.get("client") or "")[:64])
    return jsonify({"ok": True})


@api.post("/records")
def fetch_records():
    """Returns the current records for the given block ids."""
    ids = [str(i) for i in ((request.get_json(silent=True) or {}).get("ids") or [])][:500]
    if not ids:
        return jsonify({"bloklar": {}})
    conn = connection()
    rows = conn.execute(
        f"SELECT * FROM block WHERE id IN ({','.join('?' * len(ids))})", ids).fetchall()
    return jsonify({"bloklar": {r["id"]: _block(r) for r in rows}})


@api.get("/team")
def shared_status():
    if not _local_request():
        abort(403)
    d = live.network_status()
    invite = current_app.config.get("INVITE")
    address = f"http://{live.local_ip()}:{d['port']}" if d["open"] else None
    return jsonify({**d, "address": address, "connection": f"{address}/?invite={invite}" if address and invite else None,
                    "online": live.hub.assets()})


@api.post("/team")
def shared_set():
    if not _local_request():
        abort(403)
    open = bool((request.get_json(silent=True) or {}).get("open"))
    app_bp = current_app._get_current_object()
    if open:
        try:
            live.network_start(app_bp)
        except OSError as e:
            return jsonify({"error": f"Could not start network listener: {e}"}), 500
    else:
        live.network_stop(app_bp)
    return shared_status()


@api.post("/undo")
def undo():
    try:
        conn = connection()
        result = ops.undo(conn, user_id=_user_id())
        _publish_change(conn, result.get("etkilenen", []), result.get("transaction_id"))
        return jsonify(result)
    except ops.OperationError as e:
        return jsonify({"error": str(e)}), 400


@api.post("/redo")
def redo():
    try:
        conn = connection()
        result = ops.redo(conn, user_id=_user_id())
        _publish_change(conn, result.get("etkilenen", []), result.get("transaction_id"))
        return jsonify(result)
    except ops.OperationError as e:
        return jsonify({"error": str(e)}), 400


@api.get("/history")
def history():
    block = request.args.get("block")
    conn = connection()
    if block:
        ids = [r["id"] for r in conn.execute(
            "WITH RECURSIVE tree_ids(id, d) AS (SELECT id, 0 FROM block WHERE id = ?"
            " UNION ALL SELECT b.id, a.d + 1 FROM block b JOIN tree_ids a"
            " ON b.parent_id = a.id WHERE a.d < 12) SELECT id FROM tree_ids", (block,)).fetchall()]
        query_text = " OR ".join(["instr(operations, ?) > 0"] * len(ids)) or "0"
        rows = conn.execute(
            f"SELECT id, timestamp, is_undo, description, operations FROM transaction_log"
            f" WHERE {query_text} ORDER BY timestamp DESC LIMIT 80", ids).fetchall()
    else:
        rows = conn.execute(
            "SELECT id, timestamp, is_undo, description, operations FROM transaction_log"
            " ORDER BY timestamp DESC LIMIT 80").fetchall()
    result = []
    for r in rows:
        operations = _resolve(r["operations"], [])
        result.append({
            "id": r["id"], "time": r["timestamp"], "undo_ops": bool(r["is_undo"]),
            "redo": bool(r["description"] and r["description"].startswith("redo:")),
            "op_count": len(operations),
            "summary": _op_summary(operations),
        })
    return jsonify(result)


def _op_summary(operations: list) -> str:
    """Turns a transaction into a single line a person can read."""
    if not operations:
        return ""
    first = operations[0]
    table = (first.get("pointer") or {}).get("table", "")
    path_value = first.get("path") or []
    command = first.get("command", "")
    if command == "set" and not path_value:
        return {"block": "block created", "collection": "database created",
                "collection_view": "view added", "comment": "comment added",
                "discussion": "discussion opened"}.get(table, "record created")
    if path_value[:2] == ["properties", "title"]:
        return "text edited"
    if path_value and path_value[0] == "type":
        return f"type changed: {first.get('args')}"
    if path_value and path_value[0] == "prop":
        return "database cell edited"
    if path_value and path_value[0] == "moved_to_trash":
        return "moved to trash" if first.get("args") else "restored from trash"
    if path_value and path_value[0] == "alive":
        return "deleted" if not first.get("args") else "restored"
    if path_value and path_value[0] == "format":
        return "format changed"
    if path_value and path_value[0] == "schema":
        return "property schema changed"
    if path_value and path_value[0] == "query2":
        return "filter/sorting changed"
    if command in ("listAfter", "listBefore"):
        return "sorting / moving"
    if command == "listRemove":
        return "removed from list"
    return f"{table}.{'.'.join(path_value)}"


# collection


def _rollup(conn, definition: dict, targets: list[str]):
    """Rollup over a relation: count / sum / avg / min / max / show."""
    aggregate = definition.get("function", "count")
    if aggregate == "count":
        return float(len(targets))
    if aggregate == "percent_done":
        # Share of related rows whose checkbox property is ticked, 0-100, one decimal.
        # Used for subtask progress: the parent's relation lists its subtasks.
        target_short = definition.get("target_property")
        if not targets or not isinstance(target_short, str) or not target_short:
            return None
        placeholders = ",".join("?" * len(targets))
        ticked = {r["parent_id"] for r in conn.execute(
            f"SELECT parent_id, property_value FROM block_property_value"
            f" WHERE property_short_id = ? AND parent_id IN ({placeholders})",
            [target_short, *targets]).fetchall() if bool(_resolve(r["property_value"], None))}
        return round(100.0 * len(ticked) / len(targets), 1)
    if not targets:
        return [] if aggregate == "show" else None
    target_short = definition.get("target_property", "title")
    placeholders = ",".join("?" * len(targets))
    if target_short == "title":
        values_list = [_title(_block(r)) for r in conn.execute(
            f"SELECT properties FROM block WHERE id IN ({placeholders})", targets).fetchall()]
    else:
        values_list = [_resolve(r["property_value"], None) for r in conn.execute(
            f"SELECT property_value FROM block_property_value"
            f" WHERE property_short_id = ? AND parent_id IN ({placeholders})",
            [target_short, *targets]).fetchall()]
    if aggregate == "show":
        return [d for d in values_list if d not in (None, "")]
    numbers = []
    for d in values_list:
        try:
            numbers.append(float(d))
        except (TypeError, ValueError):
            pass
    if not numbers:
        return None
    return {"sum": sum(numbers), "avg": sum(numbers) / len(numbers),
            "min": min(numbers), "max": max(numbers)}.get(aggregate)


def _formula_value(definition: dict, raw_value):
    """Values passed to the formula: option ids -> names, date texts -> date objects."""
    type = definition.get("type")
    if type in ("select", "status", "multi_select"):
        names = {o.get("id"): o.get("value") for o in definition.get("options") or [] if isinstance(o, dict)}
        if type == "multi_select":
            return [names.get(v, v) for v in (raw_value if isinstance(raw_value, list) else [raw_value] if raw_value else [])]
        return names.get(raw_value, raw_value)
    if type in ("date", "created_time", "last_edited_time", "last_visited_time"):
        return formula.resolve_date(raw_value)
    if type == "place":
        return raw_value.get("name") if isinstance(raw_value, dict) else raw_value
    if type == "verification":
        return query.verify_status(raw_value)
    if type == "button":
        return None
    if type == "number" and isinstance(raw_value, str):
        try:
            return float(raw_value)
        except ValueError:
            return None
    return raw_value


def _collection_rows(conn, column, table_schema: dict, single_id: str | None = None) -> list[dict]:
    """Returns the rows of the collection with property values calculated.
    The view endpoint and CSV export use the same function."""
    # collection_id is also filled on the page that holds the collection; rows are the blocks
    # under that page, excluding the page itself.
    sql = ("SELECT * FROM block WHERE collection_id = ? AND alive = 1"
           " AND moved_to_trash = 0 AND parent_id = ?")
    parameter = [column["id"], column["parent_id"]]
    if single_id:
        sql += " AND id = ?"
        parameter.append(single_id)
    else:
        sql += " AND is_template = 0"
    row_blocks = conn.execute(sql + " ORDER BY created_time", parameter).fetchall()
    if not row_blocks:
        return []
    # unique_id: number by creation order. Deleted / trashed
    # records are counted too, so numbers never shift or get reused.
    order_no: dict[str, int] = {}
    if any(isinstance(t, dict) and t.get("type") == "unique_id" for t in table_schema.values()):
        for i, r in enumerate(conn.execute(
                "SELECT id FROM block WHERE collection_id = ? AND parent_id = ?"
                " ORDER BY created_time, id", (column["id"], column["parent_id"])).fetchall(), 1):
            order_no[r["id"]] = i

    placeholders = ",".join("?" * len(row_blocks))
    ids_list = [b["id"] for b in row_blocks]
    values_list: dict[str, dict] = {}
    for d in conn.execute(
            f"SELECT parent_id, property_short_id, property_value"
            f" FROM block_property_value WHERE parent_id IN ({placeholders})", ids_list).fetchall():
        values_list.setdefault(d["parent_id"], {})[d["property_short_id"]] = (
            _resolve(d["property_value"], None))

    relations: dict[tuple[str, str], list[str]] = {}
    for r in conn.execute(
            f"SELECT from_block_id, property_short_id, to_block_id"
            f" FROM association_relation WHERE alive = 1 AND from_block_id IN ({placeholders})",
            ids_list).fetchall():
        relations.setdefault((r["from_block_id"], r["property_short_id"]), []).append(
            r["to_block_id"])

    visit: dict[str, int] = {}
    if any(isinstance(t, dict) and t.get("type") == "last_visited_time" for t in table_schema.values()):
        for r in conn.execute(f"SELECT block_id, last_visited FROM page_visit WHERE user_id = ?"
                              f" AND block_id IN ({placeholders})", [_user_id(), *ids_list]).fetchall():
            visit[r["block_id"]] = r["last_visited"]

    covers: dict[str, str] = {}
    for r in conn.execute(
            f"SELECT parent_id, format FROM block WHERE type = 'image' AND alive = 1"
            f" AND parent_id IN ({placeholders}) ORDER BY created_time", ids_list).fetchall():
        source = _resolve(r["format"], {}).get("display_source")
        if source and r["parent_id"] not in covers:
            covers[r["parent_id"]] = source

    rows = []
    for b in row_blocks:
        block = _block(b)
        record = dict(values_list.get(b["id"], {}))
        for short, definition in table_schema.items():
            if not isinstance(definition, dict):
                continue
            type = definition.get("type")
            if type == "title":
                record[short] = _title(block)
            elif type == "relation":
                record[short] = relations.get((b["id"], short), [])
            elif type == "created_time":
                record[short] = _iso(b["created_time"])
            elif type == "last_edited_time":
                record[short] = _iso(b["last_edited_time"])
            elif type == "last_visited_time":
                record[short] = _iso(visit.get(b["id"]))
            elif type == "created_by":
                record[short] = b["created_by_id"]
            elif type == "last_edited_by":
                record[short] = b["last_edited_by_id"]
            elif type == "unique_id":
                prefix = str(definition.get("prefix") or "").strip()
                record[short] = f"{prefix}-{order_no.get(b['id'], 0)}" if prefix else order_no.get(b["id"], 0)
        for short, definition in table_schema.items():
            if isinstance(definition, dict) and definition.get("type") == "rollup":
                record[short] = _rollup(conn, definition, relations.get((b["id"], definition.get("relation")), []))
        label_with = {t.get("name", k): _formula_value(t, record.get(k))
                  for k, t in table_schema.items() if isinstance(t, dict)}
        for short, definition in table_schema.items():
            if isinstance(definition, dict) and definition.get("type") == "formula":
                try:
                    record[short] = formula.evaluate(
                        definition.get("formula", ""), lambda ad: label_with.get(ad), b["id"])
                except formula.FormulaError as e:
                    record[short] = f"#ERROR: {e}"
                label_with[definition.get("name", short)] = formula.resolve_date(record[short])                     if isinstance(record[short], str) and formula._DATE_RE.fullmatch(record[short][:16]) else record[short]
        rows.append({
            "id": b["id"],
            "cover": block["format"].get("page_cover") or covers.get(b["id"]),
            "icon": block["format"].get("page_icon"),
            "title": _title(block),
            "values": record,
            "created": b["created_time"],
            "reminder": block["format"].get("reminder") or None,
        })
    return rows


@api.get("/collection/<collection_id>/view/<view_id>")
def collection_view(collection_id: str, view_id: str):
    conn = connection()
    column = conn.execute(
        "SELECT * FROM collection WHERE id = ? AND alive = 1", (collection_id,)).fetchone()
    if column is None:
        return jsonify({"error": "Collection not found"}), 404
    view = conn.execute(
        "SELECT * FROM collection_view WHERE id = ? AND alive = 1", (view_id,)).fetchone()
    if view is None:
        return jsonify({"error": "View not found"}), 404

    table_schema = _resolve(column["schema"], {})
    rows = _collection_rows(conn, column, table_schema)

    gformat = _resolve(view["format"], {})
    result = query.run(rows, _resolve(view["query2"], {}),
                           gformat.get("chart", {}) if view["type"] == "chart" else None, table_schema)
    if view["type"] == "dashboard":
        # dashboard: the view's filter is global; modules add their own filters on top of it
        plain = [s for grp in result["gruplar"] for s in grp["rows"]]
        result["board"] = query.board(plain, table_schema, (gformat.get("dashboard") or {}).get("modules") or [])
    return jsonify({
        "collection": {
            "id": column["id"], "name": column["name"], "icon": column["icon"],
            "schema": table_schema, "parent_id": column["parent_id"], "format": _resolve(column["format"], {}),
        },
        "view": {
            "id": view["id"], "type": view["type"], "name": view["name"],
            "format": _resolve(view["format"], {}),
            "query2": _resolve(view["query2"], {}),
        },
        "view_list": [
            {"id": r["id"], "type": r["type"], "name": r["name"]}
            for r in conn.execute(
                "SELECT id, type, name FROM collection_view"
                " WHERE parent_id = ? AND alive = 1 ORDER BY created_time",
                (view["parent_id"],)).fetchall()
        ],
        **result,
        **({"onizlemeler": _previews(conn, [s["id"] for grp in result["gruplar"] for s in grp["rows"]][:100])}
           if view["type"] == "feed" else {}),
    })


def _previews(conn, row_ids: list[str]) -> dict:
    """Feed view: short text and the first image from the first blocks of each row page."""
    result: dict[str, dict] = {}
    for sid in row_ids:
        r = conn.execute("SELECT content FROM block WHERE id = ?", (sid,)).fetchone()
        content = _resolve(r["content"], []) if r else []
        rows, image = [], None
        for cid in content[:12]:
            c = conn.execute("SELECT type, properties, format, alive FROM block WHERE id = ?", (cid,)).fetchone()
            if c is None or not c["alive"]:
                continue
            if c["type"] == "image" and not image:
                image = _resolve(c["format"], {}).get("display_source")
                continue
            text = "".join(p[0] for p in (_resolve(c["properties"], {}).get("title") or []) if p and isinstance(p[0], str))
            if text.strip():
                prefix = {"bulleted_list": "• ", "numbered_list": "• ", "todo": "☐ ", "quote": "│ "}.get(c["type"], "")
                rows.append({"type": c["type"], "text": prefix + text[:300]})
            if len(rows) >= 6:
                break
        result[sid] = {"rows": rows, "image": image}
    return result


@api.get("/sync/<block_id>")
def sync_usage(block_id: str):
    """Which pages use the synced block (transclusion_container)."""
    conn = connection()
    cache: dict = {}
    usage = []
    source_page = _inner_page(conn, block_id, cache)
    for r in conn.execute(
            "SELECT id FROM block WHERE type = 'transclusion_reference' AND alive = 1"
            " AND moved_to_trash = 0 AND format LIKE ?", (f'%"{block_id}"%',)).fetchall():
        page_id = _inner_page(conn, r["id"], cache)
        if page_id:
            s = conn.execute("SELECT * FROM block WHERE id = ?", (page_id,)).fetchone()
            usage.append({"block_id": r["id"], "page_id": page_id, "title": _title(_block(s)) or "Untitled"})
    source = conn.execute("SELECT * FROM block WHERE id = ?", (source_page,)).fetchone() if source_page else None
    return jsonify({"source_page": source_page, "source_title": _title(_block(source)) if source else None,
                    "usage": usage})


@api.get("/location-search")
def location_search():
    """Place property / map view: OpenStreetMap Nominatim address search.
    Called only when the user types into the search box and searches."""
    import urllib.parse
    import urllib.request
    q = (request.args.get("q") or "").strip()[:200]
    if not q:
        return jsonify([])
    url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(
        {"q": q, "format": "jsonv2", "limit": 6})
    req = urllib.request.Request(url, headers={"User-Agent": f"Potion/{__version__}"})
    try:
        with urllib.request.urlopen(req, timeout=8) as y:
            data = json.loads(y.read().decode("utf-8"))
    except (OSError, ValueError) as e:
        return jsonify({"error": f"Could not reach location service: {e}"}), 502
    return jsonify([{"name": v.get("display_name", ""), "lat": float(v["lat"]), "lon": float(v["lon"])}
                    for v in data if "lat" in v and "lon" in v])


@api.post("/formula/try")
def try_formula():
    """Live preview of the formula editor: returns the result or the error for the first rows."""
    body = request.get_json(silent=True) or {}
    source = str(body.get("formula", ""))[:4000]
    conn = connection()
    column = conn.execute("SELECT * FROM collection WHERE id = ? AND alive = 1",
                       (str(body.get("collection_id", "")),)).fetchone()
    if column is None:
        return jsonify({"error": "Collection not found"}), 404
    try:
        formula.parse_formula(source) if source.strip() else None
    except formula.FormulaError as e:
        return jsonify({"error": str(e), "results": []})
    table_schema = dict(_resolve(column["schema"], {}))
    short = str(body.get("short") or "__onizleme__")
    old = table_schema.get(short) if isinstance(table_schema.get(short), dict) else {"name": "Preview"}
    table_schema[short] = {**old, "type": "formula", "formula": source}
    rows = _collection_rows(conn, column, table_schema)[:5]
    return jsonify({"error": None, "results": [
        {"title": s["title"] or "Untitled", "value": s["values"].get(short)} for s in rows]})


@api.get("/formula/functions")
def formula_functions():
    return jsonify(formula.FUNCTION_NAMES)


@api.post("/desktop/bring-front")
def desktop_bring_front():
    """A second launch brings the existing window to the front."""
    expected = current_app.config.get("ORNEK_BELIRTECI")
    if not expected or request.headers.get("X-Sample-Token") != expected:
        abort(403)
    page = (request.get_json(silent=True) or {}).get("page")
    page = page if isinstance(page, str) and desktop._PAGE_RE.match(page) else None
    if desktop.window_bring_front:
        desktop.window_bring_front(page)
    return jsonify({"done": True})


@api.get("/desktop")
def desktop_status():
    return jsonify({
        "windows": desktop.is_windows(),
        "exe": desktop.exe_path() is not None,
        "start_at_login": desktop.open_at_startup_status(),
        "protokol": desktop.protocol_registered(),
        "protocol_name": desktop.PROTOCOL,
    })


@api.post("/desktop")
def desktop_set():
    body = request.get_json(silent=True) or {}
    try:
        if "start_at_login" in body:
            desktop.open_at_startup(bool(body["start_at_login"]))
        if "protokol" in body:
            desktop.protocol_register(bool(body["protokol"]))
    except (RuntimeError, OSError) as e:
        return jsonify({"error": str(e)}), 400
    return desktop_status()


@api.get("/collections")
def collection_list():
    conn = connection()
    rows = conn.execute(
        "SELECT c.id, c.name, c.icon, c.schema, c.parent_id FROM collection c"
        " JOIN block b ON b.id = c.parent_id"
        " WHERE c.alive = 1 AND b.alive = 1 AND b.moved_to_trash = 0"
        " ORDER BY c.created_time").fetchall()
    return jsonify([{"id": r["id"], "name": r["name"] or "Untitled", "icon": r["icon"],
                     "schema": _resolve(r["schema"], {}), "parent_id": r["parent_id"]}
                    for r in rows])


# search

TIME_RANGES = {"today": 1, "the_past_week": 7, "the_past_month": 31, "the_past_year": 366}
SORTS = {
    "alaka": "rank", "new": "b.last_edited_time DESC", "old": "b.last_edited_time ASC",
    "created": "b.created_time DESC",
}


def _range_threshold(ad: str | None) -> int | None:
    """Converts names such as 'the_past_week' to a millisecond threshold; 'today' is the start of the day."""
    if ad not in TIME_RANGES:
        return None
    if ad == "today":
        g = time.localtime()
        return int(time.mktime((g.tm_year, g.tm_mon, g.tm_mday, 0, 0, 0, 0, 0, -1)) * 1000)
    return db.now() - TIME_RANGES[ad] * 86400000


@api.get("/search")
def search_text():
    """Full-text search. Filters: parent page, creator, creation / edit date,
    titles only, trash, and sort order."""
    a = request.args
    query_text = (a.get("q") or "").strip()
    type_filter = a.get("type")
    title_only = a.get("title") == "1"
    trash = a.get("trash") == "1"
    ancestor = a.get("ancestor") or None
    who = a.get("who") or None
    created_range = _range_threshold(a.get("created"))
    edit = _range_threshold(a.get("edit"))
    order = a.get("order") if a.get("order") in SORTS else "alaka"
    has_filter = any([title_only, trash, ancestor, who, created_range, edit])
    if not query_text and not has_filter:
        return jsonify([])

    condition = ["b.alive = 1", "b.moved_to_trash = ?"]
    parameter: list = [1 if trash else 0]
    if type_filter:
        condition.append("b.type = ?"); parameter.append(type_filter)
    if title_only or not query_text:
        condition.append("b.type IN ('page', 'collection_view_page') AND b.is_template = 0")
    if who:
        condition.append("b.created_by_id = ?"); parameter.append(who)
    if created_range:
        condition.append("b.created_time >= ?"); parameter.append(created_range)
    if edit:
        condition.append("b.last_edited_time >= ?"); parameter.append(edit)
    conn = connection()
    try:
        if query_text:
            rows = conn.execute(
                "SELECT f.block_id, b.type, b.parent_id, b.properties, b.format, b.last_edited_time,"
                " snippet(block_fts, 2, '<mark>', '</mark>', '...', 14) AS part, rank"
                " FROM block_fts f JOIN block b ON b.id = f.block_id"
                f" WHERE block_fts MATCH ? AND {' AND '.join(condition)}"
                f" ORDER BY {SORTS[order]} LIMIT 200",
                (_fts_query(query_text), *parameter)).fetchall()
        else:
            rows = conn.execute(
                "SELECT b.id AS block_id, b.type, b.parent_id, b.properties, b.format, b.last_edited_time,"
                " '' AS part FROM block b"
                f" WHERE {' AND '.join(condition)}"
                f" ORDER BY {SORTS[order] if order != 'alaka' else 'b.last_edited_time DESC'} LIMIT 200",
                parameter).fetchall()
    except sqlite3.Error as e:
        return jsonify({"error": f"search: {e}"}), 500
    result, cache = [], {}
    for s in rows:
        page_id = _inner_page(conn, s["block_id"], cache, trash=trash)
        if page_id is None:          # an ancestor is in the trash
            continue
        if ancestor and ancestor not in _ancestors(conn, s["block_id"], cache):
            continue
        d = _block(s)
        page = cache.get(("row", page_id))
        result.append({
            "id": s["block_id"], "type": s["type"], "parent_id": s["parent_id"],
            "page_id": page_id,
            "page_title": (_title(_block(page)) if page else "") or "Untitled",
            "part": s["part"], "title": _title(d) or "Untitled",
            "icon": d["format"].get("page_icon"), "edit": s["last_edited_time"],
        })
        if len(result) >= 50:
            break
    return jsonify(result)


@api.get("/search/people")
def search_people():
    """Returns users who created pages for the "Created by" search filter."""
    conn = connection()
    ids_list = [r[0] for r in conn.execute(
        "SELECT DISTINCT created_by_id FROM block WHERE alive = 1 AND created_by_id IS NOT NULL"
        " AND type IN ('page', 'collection_view_page') LIMIT 100").fetchall()]
    return jsonify([{"id": i, "name": _username(i)} for i in ids_list])


def _ancestors(conn, block_id: str, cache: dict) -> list[str]:
    """The block itself and its ancestor chain (up to 30 steps)."""
    chain, valid = [], block_id
    while valid and len(chain) < 30:
        chain.append(valid)
        keyword = ("row", valid)
        if keyword not in cache:
            cache[keyword] = conn.execute(
                "SELECT id, type, properties, format, parent_id, parent_table,"
                " alive, moved_to_trash FROM block WHERE id = ?", (valid,)).fetchone()
        r = cache[keyword]
        if r is None or r["parent_table"] != "block":
            break
        valid = r["parent_id"]
    return chain


PAGE_TYPES = ("page", "collection_view_page")


def _inner_page(conn, block_id: str, cache: dict, trash: bool = False):
    """Finds the nearest page that contains the block. Returns None if the path
    contains a deleted block (trashed blocks are valid in trash search)."""
    valid, guard = block_id, 0
    while valid and guard < 20:
        keyword = ("row", valid)
        if keyword not in cache:
            cache[keyword] = conn.execute(
                "SELECT id, type, properties, format, parent_id, parent_table,"
                " alive, moved_to_trash FROM block WHERE id = ?", (valid,)).fetchone()
        r = cache[keyword]
        if r is None or not r["alive"] or (r["moved_to_trash"] and not trash):
            return None
        if r["type"] in PAGE_TYPES:
            return r["id"]
        if r["parent_table"] == "space":
            return r["id"]
        valid, guard = r["parent_id"], guard + 1
    return None


def _fts_query(raw: str) -> str:
    """Escapes user input as a prefix search without putting it into FTS5 syntax."""
    clean = "".join(c if c.isalnum() or c.isspace() else " " for c in raw)
    words = [k for k in clean.split() if k][:8]
    if not words:
        return '""'
    return " ".join(f'"{k}"*' for k in words)


# favorite / trash

@api.post("/favorite/<block_id>")
def toggle_favorite(block_id: str):
    conn = connection()
    block = conn.execute(
        "SELECT space_id FROM block WHERE id = ?", (block_id,)).fetchone()
    if block is None:
        return jsonify({"error": "Block not found"}), 404
    existing = conn.execute("SELECT id FROM follow WHERE user_id = ? AND block_id = ?",
                       (USER, block_id)).fetchone()
    with conn:
        if existing:
            conn.execute("DELETE FROM follow WHERE id = ?", (existing["id"],))
        else:
            conn.execute(
                "INSERT INTO follow(id, space_id, user_id, block_id, created_time)"
                " VALUES(?,?,?,?,?)",
                (db.new_id(), block["space_id"], USER, block_id, db.now()))
    return jsonify({"favorite": existing is None})


@api.get("/trash")
def trash_list():
    rows = connection().execute(
        "SELECT id, type, properties, format, trashed_time, parent_id, parent_table FROM block"
        " WHERE moved_to_trash = 1 AND alive = 1 ORDER BY trashed_time DESC LIMIT 100"
    ).fetchall()
    return jsonify([{"id": s["id"], "type": s["type"],
                     "title": _title(_block(s)) or "Untitled",
                     "icon": _block(s)["format"].get("page_icon"),
                     "trashedAt": s["trashed_time"],
                     "parent_id": s["parent_id"], "parent_table": s["parent_table"]}
                    for s in rows])


@api.delete("/trash/<block_id>")
def purge(block_id: str):
    conn = connection()
    with conn:
        below = conn.execute(
            "WITH RECURSIVE tree_ids(id) AS (SELECT id FROM block WHERE id = ?"
            " UNION ALL SELECT b.id FROM block b JOIN tree_ids a ON b.parent_id = a.id)"
            " SELECT id FROM tree_ids", (block_id,)).fetchall()
        for r in below:
            conn.execute("DELETE FROM block_fts WHERE block_id = ?", (r["id"],))
            conn.execute("DELETE FROM block_property_value WHERE parent_id = ?", (r["id"],))
            conn.execute("DELETE FROM block WHERE id = ?", (r["id"],))
    return jsonify({"ok": True, "deleted": len(below)})


# comment

@api.get("/comment/<block_id>")
def comments(block_id: str):
    conn = connection()
    discussions = conn.execute(
        "SELECT * FROM discussion WHERE parent_id = ? AND alive = 1"
        " ORDER BY created_time", (block_id,)).fetchall()
    result = []
    for t in discussions:
        comment_rows = conn.execute(
            "SELECT * FROM comment WHERE parent_id = ? AND alive = 1"
            " ORDER BY created_time", (t["id"],)).fetchall()
        comment_list = []
        for y in comment_rows:
            reactions = conn.execute(
                "SELECT emoji, COUNT(*) n FROM reaction WHERE parent_id = ?"
                " GROUP BY emoji", (y["id"],)).fetchall()
            comment_list.append({
                "id": y["id"], "text": _resolve(y["text"], []),
                "yazan": y["created_by_id"], "time": y["created_time"],
                "tepkiler": {r["emoji"]: r["n"] for r in reactions},
            })
        result.append({
            "id": t["id"], "cozuldu": bool(t["resolved"]),
            "context": t["context"], "comments": comment_list,
        })
    return jsonify(result)


@api.post("/reaction/<comment_id>")
def reaction(comment_id: str):
    body = request.get_json(silent=True) or {}
    emoji = (body.get("emoji") or "").strip()[:8]
    if not emoji:
        return jsonify({"error": "Emoji is required"}), 400
    conn = connection()
    y = conn.execute("SELECT space_id FROM comment WHERE id = ?", (comment_id,)).fetchone()
    if y is None:
        return jsonify({"error": "Comment not found"}), 404
    existing = conn.execute(
        "SELECT id FROM reaction WHERE parent_id = ? AND emoji = ? AND user_id = ?",
        (comment_id, emoji, USER)).fetchone()
    with conn:
        if existing:
            conn.execute("DELETE FROM reaction WHERE id = ?", (existing["id"],))
        else:
            conn.execute(
                "INSERT INTO reaction(id, space_id, parent_id, emoji, user_id,"
                " created_time) VALUES(?,?,?,?,?,?)",
                (db.new_id(), y["space_id"], comment_id, emoji, USER, db.now()))
    return jsonify({"added": existing is None})


# export

def _markdown(conn, block_id: str, depth=0) -> str:
    b = conn.execute(
        "SELECT * FROM block WHERE id = ? AND alive = 1 AND moved_to_trash = 0",
        (block_id,)).fetchone()
    if b is None or depth > 12:
        return ""
    d = _block(b)
    text = _title(d)
    indent_value = "  " * max(0, depth - 1)
    type = d["type"]
    row = {
        "page": f"# {text}", "heading1": f"# {text}", "heading2": f"## {text}",
        "heading3": f"### {text}", "heading4": f"#### {text}", "bulleted_list": f"{indent_value}- {text}",
        "numbered_list": f"{indent_value}1. {text}",
        "todo": f"{indent_value}- [{'x' if d['format'].get('checked') else ' '}] {text}",
        "quote": f"> {text}", "divider": "---",
        "code": f"```{d['format'].get('code_language', '')}\n{text}\n```",
        "callout": f"> {d['format'].get('page_icon', '')} {text}",
        "equation": f"$$\n{text}\n$$",
        "toggle": f"{indent_value}- {text}",
        "alias": f"[↗ Link to page](potion://{(d['format'].get('alias_pointer') or {}).get('id', '')})",
        "drawing": f"[Drawing: {len((d['format'].get('drawing') or {}).get('strokes', []))} lines]",
    }.get(type, text)

    chunks = [row] if row.strip() else []
    for cid in d["content"]:
        below = _markdown(conn, cid, depth + 1)
        if below:
            chunks.append(below)
    return "\n\n".join(chunks) if type in ("page",) else "\n".join(chunks)


@api.get("/export/<block_id>.md")
def export_md(block_id: str):
    conn = connection()
    content = _markdown(conn, block_id)
    title = notification.page_title(conn, block_id)
    return Response(content, mimetype="text/markdown; charset=utf-8",
                    headers={"Content-Disposition": _attachment(title, block_id, ".md")})


def _attachment(title: str | None, fallback: str, extension: str) -> str:
    """Content-Disposition for a download named after a page or database title.
    The ASCII filename is a fallback for old clients; filename* carries the real (UTF-8) name."""
    from urllib.parse import quote
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', " ", title or "").strip(" .")[:120] or fallback
    ascii_name = re.sub(r"[^A-Za-z0-9 ._-]+", "_", name).strip() or fallback
    return (f'attachment; filename="{ascii_name}{extension}"; '
            f"filename*=UTF-8''{quote(name + extension)}")


# Short-lived download store for files generated on the client (HTML export).
# The desktop window does not always support blob downloads, so the file is downloaded from the server.
_TEMP: dict[str, tuple[float, str, bytes]] = {}
_TEMP_LOCK = threading.Lock()
TEMP_LIFETIME = 300
TEMP_MAX = 32 * 1024 * 1024


@api.post("/export/temp")
def temp_file_upload():
    body = request.get_json(silent=True) or {}
    content = body.get("content")
    if not isinstance(content, str) or not content:
        return jsonify({"error": "Content is required"}), 400
    data = content.encode("utf-8")
    if len(data) > TEMP_MAX:
        return jsonify({"error": "File is too large"}), 413
    ad = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "_", str(body.get("name") or "export.html")).strip(" .")[:100] or "export.html"
    if not ad.lower().endswith((".html", ".htm")):
        ad += ".html"
    keyword = db.new_id()
    now = time.time()
    with _TEMP_LOCK:
        for k in [k for k, (t, _, _) in _TEMP.items() if now - t > TEMP_LIFETIME]:
            del _TEMP[k]
        while len(_TEMP) >= 20:   # at most 20 pending files; the oldest one is removed
            del _TEMP[min(_TEMP, key=lambda k: _TEMP[k][0])]
        _TEMP[keyword] = (now, ad, data)
    return jsonify({"url": f"/api/export/temp/{keyword}"})


@api.get("/export/temp/<keyword>")
def temp_file_download(keyword: str):
    with _TEMP_LOCK:
        record = _TEMP.pop(keyword, None)
    if record is None or time.time() - record[0] > TEMP_LIFETIME:
        abort(404)
    from urllib.parse import quote
    return Response(record[2], mimetype="text/html; charset=utf-8",
                    headers={"Content-Disposition": f"attachment; filename=\"export.html\"; filename*=UTF-8''{quote(record[1])}",
                             "X-Content-Type-Options": "nosniff"})


@api.post("/preview")
def bookmark_preview():
    """Gets title, description, cover, and icon for a bookmark."""
    url = (request.get_json(silent=True) or {}).get("url")
    if not isinstance(url, str) or not url.strip():
        return jsonify({"error": "URL is required"}), 400
    try:
        return jsonify(preview.preview_page(url))
    except preview.previewHatasi as e:
        return jsonify({"error": str(e)}), 422


@api.get("/export/<space_id>.zip")
def export_zip(space_id: str):
    conn = connection()
    s = conn.execute("SELECT pages FROM space WHERE id = ?", (space_id,)).fetchone()
    if s is None:
        return jsonify({"error": "Workspace not found"}), 404
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as z:
        for pid in _resolve(s["pages"], []):
            b = conn.execute("SELECT properties FROM block WHERE id = ?", (pid,)).fetchone()
            if b is None:
                continue
            ad = (_title(_block(b)) or pid)[:60]
            ad = "".join(c for c in ad if c.isalnum() or c in " -_") or pid
            z.writestr(f"{ad}.md", _markdown(conn, pid))
    buffer.seek(0)
    return Response(buffer.read(), mimetype="application/zip",
                    headers={"Content-Disposition": 'attachment; filename="workspace.zip"'})


@api.get("/export/collection/<collection_id>.csv")
def export_csv(collection_id: str):
    import csv
    conn = connection()
    column = conn.execute("SELECT * FROM collection WHERE id = ?", (collection_id,)).fetchone()
    if column is None:
        return jsonify({"error": "Collection not found"}), 404
    table_schema = _resolve(column["schema"], {})
    sorted_flag = list(table_schema.items())
    output_value = io.StringIO()
    writer_obj = csv.writer(output_value)
    writer_obj.writerow([t.get("name", k) for k, t in sorted_flag])
    # Select, multi-select and status cells store option ids; the file should show the option names.
    labels = {k: {str(o.get("id")): o.get("value") for o in (t.get("options") or []) if isinstance(o, dict)}
              for k, t in sorted_flag if isinstance(t, dict)}

    for row in _collection_rows(conn, column, table_schema):
        cells = []
        for k, _t in sorted_flag:
            v = row["values"].get(k)
            if labels.get(k):
                v = [labels[k].get(str(x), x) for x in v] if isinstance(v, list) else labels[k].get(str(v), v)
            if isinstance(v, list):
                cells.append(", ".join(map(str, v)))
            elif isinstance(v, float) and v.is_integer():
                cells.append(str(int(v)))
            else:
                cells.append("" if v is None else str(v))
        writer_obj.writerow(cells)
    # The UTF-8 BOM lets Excel on Windows read Turkish characters (ğ, ş, İ...) correctly.
    return Response("\ufeff" + output_value.getvalue(), mimetype="text/csv; charset=utf-8",
                    headers={"Content-Disposition": _attachment(column["name"], collection_id, ".csv")})



# page list / links

@api.get("/pages")
def page_list():
    """Plain page list for relation and @mention pickers."""
    q = (request.args.get("q") or "").strip().lower()
    rows = connection().execute(
        "SELECT id, type, properties, format, collection_id, parent_id FROM block"
        " WHERE alive = 1 AND moved_to_trash = 0"
        " AND type IN ('page', 'collection_view_page')"
        " ORDER BY last_edited_time DESC LIMIT 500").fetchall()
    result = []
    for r in rows:
        d = _block(r)
        title = _title(d) or "Untitled"
        if q and q not in title.lower():
            continue
        result.append({"id": r["id"], "title": title, "icon": d["format"].get("page_icon"),
                      "collection": r["collection_id"] if r["type"] == "page" else None})
    return jsonify(result[:80])


@api.get("/backlinks/<block_id>")
def back_links(block_id: str):
    """Blocks that @mention this page. Mention format: ["‣", [["p", "<id>"]]]"""
    conn = connection()
    rows = conn.execute(
        "SELECT id FROM block WHERE alive = 1 AND moved_to_trash = 0"
        " AND id != ? AND instr(properties, ?) > 0 LIMIT 100",
        (block_id, block_id)).fetchall()
    result, cache, seen = [], {}, set()
    for r in rows:
        page_id = _inner_page(conn, r["id"], cache)
        if not page_id or page_id == block_id or page_id in seen:
            continue
        seen.add(page_id)
        page = cache.get(("row", page_id))
        result.append({"id": page_id,
                      "title": (_title(_block(page)) if page else "") or "Untitled",
                      "icon": _block(page)["format"].get("page_icon") if page else None})
    return jsonify(result)


@api.get("/notification")
def notifications():
    """Inbox: the requesting user's notifications (the local window or a person on the network)."""
    rows = connection().execute(
        "SELECT * FROM notification WHERE user_id = ? ORDER BY created_time DESC LIMIT 80",
        (_user_id(),)).fetchall()
    return jsonify([{"id": r["id"], "type": r["type"], "data": _resolve(r["payload"], {}),
                     "read": bool(r["read"]), "time": r["created_time"]} for r in rows])


@api.post("/notification/read")
def notification_read():
    """Marks the specified notification as read, or all notifications if no ID is provided."""
    bid = (request.get_json(silent=True) or {}).get("id")
    with connection() as conn:
        if isinstance(bid, str) and bid:
            conn.execute("UPDATE notification SET read = 1 WHERE user_id = ? AND id = ?", (_user_id(), bid))
        else:
            conn.execute("UPDATE notification SET read = 1 WHERE user_id = ?", (_user_id(),))
    return jsonify({"ok": True})


@api.get("/people")
def person_list():
    """People for the @mention menu. The local window saves its name here
    (a notification reaches this computer when a name written in a person property matches)."""
    conn = connection()
    if _local_request():
        notification.local_name_save(conn, _who()[1])
    online = [v.get("name") for v in live.hub.assets()]
    return jsonify(notification.people(conn, online, me=_user_id()))


# file

ALLOWED_EXTENSIONS = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg",
    ".mp4", ".webm", ".mov", ".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac",
    ".pdf", ".txt", ".md", ".csv", ".zip", ".docx", ".xlsx", ".pptx",
}
MAX_SIZE = 50 * 1024 * 1024


def file_folder() -> str:
    k = os.path.join(os.path.dirname(db.data_path()), "dosyalar")
    os.makedirs(k, exist_ok=True)
    return k


@api.post("/upload")
def upload_file():
    f = request.files.get("file")
    if f is None or not f.filename:
        return jsonify({"error": "File is missing"}), 400
    extension = os.path.splitext(f.filename)[1].lower()
    if extension not in ALLOWED_EXTENSIONS:
        return jsonify({"error": f"File extension {extension} is not allowed"}), 400
    data = f.read(MAX_SIZE + 1)
    if len(data) > MAX_SIZE:
        return jsonify({"error": "File exceeds the 50 MB size limit"}), 400
    ad = db.new_id() + extension
    with open(os.path.join(file_folder(), ad), "wb") as output_value:
        output_value.write(data)
    return jsonify({"url": f"/file/{ad}", "name": f.filename, "size": len(data)})


# application

# row templates
@api.get("/collection/<collection_id>/templates")
def template_list(collection_id: str):
    conn = connection()
    column = conn.execute("SELECT * FROM collection WHERE id = ? AND alive = 1", (collection_id,)).fetchone()
    if column is None:
        return jsonify({"error": "Collection not found"}), 404
    return jsonify({"templates": template.list_items(conn, column),
                    "default": _resolve(column["format"], {}).get("default_template")})


@api.post("/collection/<collection_id>/from-template")
def create_from_template(collection_id: str):
    conn = connection()
    sid = (request.get_json(silent=True) or {}).get("template")
    if not isinstance(sid, str):
        return jsonify({"error": "Template is required"}), 400
    r = conn.execute("SELECT collection_id FROM block WHERE id = ? AND is_template = 1", (sid,)).fetchone()
    if r is None or r["collection_id"] != collection_id:
        return jsonify({"error": "template does not belong to this database"}), 404
    try:
        new, operations = template.template_ops(conn, sid)
        result = ops.apply(conn, operations, user_id=_user_id(), description="from template")
    except ops.OperationError as e:
        return jsonify({"error": str(e)}), 400
    _publish_change(conn, result.get("etkilenen", []), result.get("transaction_id"))
    return jsonify({"id": new, "transaction_id": result["transaction_id"]})


_REPEAT_THREAD = None


def _template_repeat_loop() -> None:
    """Creates recurring templates when their scheduled time arrives, checking once per minute."""
    time.sleep(3)
    while True:
        try:
            conn = db.connect()
            try:
                for s in template.repeat_check(conn):
                    _publish_change(conn, s.get("etkilenen", []), s.get("transaction_id"),
                                        ("template", "Recurring template"))
                    desktop.daily_log.info("recurring template row created: %s", s.get("new"))
            finally:
                conn.close()
        except Exception:
            # must not loop
            desktop.daily_log.exception("recurring template check")
        time.sleep(60)


def _reminder_loop() -> None:
    """Reminders: every 20 seconds, writes due reminders to the inbox
    and announces them to open windows."""
    time.sleep(2)
    while True:
        try:
            conn = db.connect()
            try:
                triggered = notification.reminder_check(conn)
            finally:
                conn.close()
            if triggered:
                live.hub.publish({"type": "changed", "client": "reminder", "who": "Reminder",
                                      "bloklar": [], "pages": [], "collections": [], "view_list": [],
                                      "tree": False, "notification": True, "reminder": triggered})
        except Exception:
            # must not loop
            desktop.daily_log.exception("reminder control")
        time.sleep(20)


# time machine
@api.get("/versions/<block_id>")
def version_list(block_id: str):
    return jsonify(version.versions(connection(), block_id))


@api.get("/version/<block_id>/<tx_id>")
def version_show(block_id: str, tx_id: str):
    try:
        return jsonify(version.moment_status(connection(), block_id, tx_id))
    except KeyError as e:
        return jsonify({"error": e.args[0]}), 404


@api.post("/version/<block_id>/restore-upload")
def version_restore(block_id: str):
    conn = connection()
    tx_id = (request.get_json(silent=True) or {}).get("tx")
    if not isinstance(tx_id, str):
        return jsonify({"error": "Transaction ID is required"}), 400
    try:
        operations = version.restore_ops(conn, block_id, tx_id)
    except KeyError as e:
        return jsonify({"error": e.args[0]}), 404
    if not operations:
        return jsonify({"changed_count": 0})
    try:
        result = ops.apply(conn, operations, user_id=_user_id(), description="version:" + tx_id)
    except ops.OperationError as e:
        return jsonify({"error": str(e)}), 400
    _publish_change(conn, result.get("etkilenen", []), result.get("transaction_id"))
    return jsonify({"changed_count": len(operations), "transaction_id": result["transaction_id"]})


def app_create() -> Flask:
    global _REPEAT_THREAD
    app_bp = Flask(__name__, static_folder=None)
    if _REPEAT_THREAD is None:
        _REPEAT_THREAD = threading.Thread(target=_template_repeat_loop, name="template-repeat", daemon=True)
        _REPEAT_THREAD.start()
        threading.Thread(target=_reminder_loop, name="reminder", daemon=True).start()
    app_bp.json.sort_keys = False   # schema order must be kept (column order)
    app_bp.register_blueprint(api)
    app_bp.register_blueprint(ai_api)
    app_bp.register_blueprint(stats_api)
    app_bp.register_blueprint(habits_api)
    app_bp.register_blueprint(study_api)

    desktop.daily_rate()

    @app_bp.before_request
    def network_access():
        """Local network sharing: any request from outside 127.0.0.1 must provide the invite code.
        Desktop and sharing settings can only be changed from this computer."""
        if request.remote_addr in ("127.0.0.1", "::1"):
            return None
        invite = app_bp.config.get("INVITE")
        if not invite:
            abort(403)
        given = request.args.get("invite")
        if request.path == "/" and given and hmac.compare_digest(given, invite):
            y = redirect("/")
            y.set_cookie("pn_invite", invite, httponly=True, samesite="Strict")
            return y
        if not hmac.compare_digest(request.cookies.get("pn_invite", ""), invite):
            return Response("An invitation is required to access this workspace over the network.", 403,
                            mimetype="text/plain; charset=utf-8")
        if request.path.startswith(("/api/desktop", "/api/team")):
            abort(403)
        return None

    @app_bp.get("/")
    def root():
        return send_from_directory(WEB, "index.html")

    @app_bp.get("/file/<ad>")
    def uploaded_file(ad: str):
        if not re.fullmatch(r"[0-9a-f-]{36}\.[a-z0-9]{1,5}", ad):
            abort(404)
        return send_from_directory(file_folder(), ad)

    @app_bp.get("/<path:file>")
    def presence_file(file: str):
        return send_from_directory(WEB, file)

    @app_bp.teardown_appcontext
    def close(_error):
        conn = g.pop("conn", None)
        if conn is not None:
            conn.close()

    with app_bp.app_context():
        conn = db.connect()
        db.setup(conn)
        from .seed import first_data
        first_data(conn)
        db.fts_repair(conn)
        conn.close()
    return app_bp


# chart view
_UUID_RE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


@api.get("/graph")
def graph():
    """Pages are nodes; links (@mention, page links), sub-page and relation properties are edges."""
    conn = connection()
    row_included = request.args.get("rows") == "1"
    nodes: dict[str, dict] = {}
    for r in conn.execute("SELECT * FROM block WHERE alive = 1 AND moved_to_trash = 0 AND is_template = 0"
                          " AND type IN ('page', 'collection_view_page')").fetchall():
        row = r["type"] == "page" and bool(r["collection_id"])
        if row and not row_included:
            continue
        b = _block(r)
        nodes[r["id"]] = {"id": r["id"], "title": _title(b) or "Untitled", "icon": b["format"].get("page_icon"),
                             "type": "row" if row else "db" if r["type"] == "collection_view_page" else "page",
                             "degree": 0}
    cache: dict = {}
    edges: dict[tuple, str] = {}

    def add(a, b, type_name):
        if a and b and a != b and a in nodes and b in nodes:
            keyword = (a, b) if a < b else (b, a)
            if keyword not in edges or type_name == "connection":
                edges[keyword] = type_name

    for node_id in list(nodes):
        r = cache.get(("row", node_id)) or conn.execute("SELECT parent_id, parent_table FROM block WHERE id = ?", (node_id,)).fetchone()
        if r and r["parent_table"] == "block":
            add(_inner_page(conn, r["parent_id"], cache), node_id, "parent")
    for r in conn.execute("SELECT id, properties, format FROM block WHERE alive = 1 AND moved_to_trash = 0").fetchall():
        found = {u for u in _UUID_RE.findall((r["properties"] or "") + (r["format"] or "")) if u in nodes and u != r["id"]}
        if found:
            source = _inner_page(conn, r["id"], cache)
            for u in found:
                add(source, u, "connection")
    for r in conn.execute("SELECT from_block_id, to_block_id FROM association_relation WHERE alive = 1").fetchall():
        add(r["from_block_id"], r["to_block_id"], "relation")
    for (a, b) in edges:
        nodes[a]["degree"] += 1
        nodes[b]["degree"] += 1
    return jsonify({"nodes": list(nodes.values()),
                    "edges": [{"a": a, "b": b, "type": t} for (a, b), t in edges.items()]})


# page analysis
def _child_blocks(conn, root_id: str, limit_value: int = 3000) -> set[str]:
    seen, stack = {root_id}, [root_id]
    while stack and len(seen) < limit_value:
        r = conn.execute("SELECT content FROM block WHERE id = ?", (stack.pop(),)).fetchone()
        for c in (_resolve(r["content"], []) if r else []):
            if c not in seen:
                seen.add(c)
                stack.append(c)
    return seen


def _username(uid: str | None) -> str:
    if not uid or uid == USER:
        return "Me (this computer)"
    if uid == automation.AUTOMATION_USER:
        return "⚡ Automation"
    if uid == "template-repeat":
        return "🔁 Recurring template"
    return uid[3:] if uid.startswith("ag:") else uid


@api.get("/analytics/<block_id>")
def page_analysis(block_id: str):
    conn = connection()
    root = conn.execute("SELECT * FROM block WHERE id = ?", (block_id,)).fetchone()
    if root is None:
        return jsonify({"error": "Page not found"}), 404
    day_ms = 86_400_000
    now = db.now()
    begin = now - 29 * day_ms
    daily_log: dict[str, int] = {}
    people = set()
    parse_add = 0
    for r in conn.execute("SELECT user_id, time FROM page_view_log WHERE block_id = ?", (block_id,)).fetchall():
        parse_add += 1
        people.add(r["user_id"])
        if r["time"] >= begin:
            from datetime import datetime
            g = datetime.fromtimestamp(r["time"] / 1000).strftime("%Y-%m-%d")
            daily_log[g] = daily_log.get(g, 0) + 1
    old = conn.execute("SELECT COALESCE(SUM(visit_count), 0) AS n FROM page_visit WHERE block_id = ?", (block_id,)).fetchone()["n"]
    ids = _child_blocks(conn, block_id)
    editor: dict[str, dict] = {}
    edit = 0
    for r in conn.execute("SELECT user_id, timestamp, operations FROM transaction_log ORDER BY timestamp DESC LIMIT 5000").fetchall():
        if not ids.intersection(_UUID_RE.findall(r["operations"] or "")):
            continue
        edit += 1
        d = editor.setdefault(r["user_id"] or "", {"user": _username(r["user_id"]), "count": 0, "last_time": r["timestamp"]})
        d["count"] += 1
    from datetime import datetime, timedelta
    day_list = [(datetime.fromtimestamp(begin / 1000) + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(30)]
    return jsonify({
        "views": max(parse_add, old), "unique": len(people) or (1 if old else 0),
        "daily": [{"day": g, "count": daily_log.get(g, 0)} for g in day_list],
        "edit": edit, "block_count": len(ids),
        "editors": sorted(editor.values(), key=lambda x: -x["count"]),
        "created": root["created_time"], "last_edited": root["last_edited_time"],
        "created_by": _username(root["created_by_id"]),
    })


# audit log
def _audit_rows(user: str | None, q: str | None, limit: int) -> list[dict]:
    conn = connection()
    cache: dict = {}
    headings: dict[str, str] = {}
    result = []
    for r in conn.execute("SELECT * FROM transaction_log ORDER BY timestamp DESC LIMIT 3000").fetchall():
        ad = _username(r["user_id"])
        if user and user != ad:
            continue
        operations = _resolve(r["operations"], [])
        pages, commands = [], {}
        for op in operations[:200]:
            command = op.get("command", "?")
            path_value = op.get("path") or []
            tag = {"set": "created" if not path_value else "edited", "update": "edited",
                      "listAfter": "added", "listBefore": "added", "listRemove": "removed"}.get(command, command)
            if not path_value and command == "set" and (op.get("args") or {}).get("alive") is False:
                tag = "deleted"
            if path_value[-1:] == ["alive"] or path_value[-1:] == ["moved_to_trash"]:
                tag = "deleted / restored"
            commands[tag] = commands.get(tag, 0) + 1
            p = op.get("pointer") or {}
            if p.get("table") == "block":
                s = _inner_page(conn, p.get("id"), cache)
                if s and s not in pages:
                    pages.append(s)
        for s in pages:
            if s not in headings:
                b = conn.execute("SELECT * FROM block WHERE id = ?", (s,)).fetchone()
                headings[s] = (_title(_block(b)) if b else "") or "Untitled"
        record = {"time": r["timestamp"], "user": ad, "operation": len(operations),
                 "summary": ", ".join(f"{v} {k}" for k, v in commands.items()),
                 "pages": [{"id": s, "title": headings[s]} for s in pages[:5]],
                 "undo_ops": bool(r["is_undo"]), "description": r["description"] if r["description"] == "automation" else None}
        if q and q.lower() not in (record["summary"] + " " + " ".join(x["title"] for x in record["pages"])).lower():
            continue
        result.append(record)
        if len(result) >= limit:
            break
    return result


@api.get("/audit")
def audit_record():
    if not _local_request():          # only the user on this computer can see the audit log
        abort(403)
    try:
        limit = max(1, min(int(request.args.get("limit", "200")), 1000))
    except ValueError:
        limit = 200
    rows = _audit_rows(request.args.get("user") or None, request.args.get("q") or None, limit)
    users = sorted({_username(r["user_id"]) for r in connection().execute(
        "SELECT DISTINCT user_id FROM transaction_log").fetchall()})
    return jsonify({"records": rows, "users": users})


@api.get("/audit.csv")
def audit_csv():
    if not _local_request():
        abort(403)
    import csv
    from datetime import datetime
    buffer = io.StringIO()
    w = csv.writer(buffer)
    w.writerow(["time", "user", "operation_count", "summary", "pages", "undo_ops"])
    for k in _audit_rows(request.args.get("user") or None, request.args.get("q") or None, 1000):
        w.writerow([datetime.fromtimestamp(k["time"] / 1000).isoformat(timespec="seconds"), k["user"],
                    k["operation"], k["summary"], " | ".join(s["title"] for s in k["pages"]), "yes" if k["undo_ops"] else ""])
    return Response("﻿" + buffer.getvalue(), mimetype="text/csv; charset=utf-8",
                    headers={"Content-Disposition": "attachment; filename=audit_log.csv"})


# main page and global calendar
def _403_if_not_local():
    if not _local_request():
        abort(403)


def _split_date(raw_value):
    """Converts a stored date value into a start date, end date, or None."""
    from datetime import datetime as _dt2
    t = formula.resolve_date(raw_value)
    if t is None:
        return None
    if isinstance(t, _dt2):
        return t.date(), t.date(), t.strftime("%H:%M") if (t.hour or t.minute) else None
    begin, last = getattr(t, "begin", None), getattr(t, "last", None)
    if begin is None:
        return None
    return begin.date(), (last or begin).date(), begin.strftime("%H:%M") if (begin.hour or begin.minute) else None


def _dated_records(conn, begin, bit, limit_value: int = 400) -> list[dict]:
    """Returns records whose date properties fall within the given range across all databases."""
    result = []
    for k in conn.execute("SELECT c.id, c.name, c.icon, c.schema, c.parent_id FROM collection c"
                          " JOIN block p ON p.id = c.parent_id WHERE c.alive = 1 AND p.alive = 1"
                          " AND p.moved_to_trash = 0").fetchall():
        table_schema = _resolve(k["schema"], {})
        dates = [short for short, t in table_schema.items() if isinstance(t, dict) and t.get("type") == "date"]
        if not dates:
            continue
        for short in dates:
            for r in conn.execute(
                    "SELECT b.id, b.properties, b.format, v.property_value FROM block_property_value v"
                    " JOIN block b ON b.id = v.parent_id WHERE b.collection_id = ? AND b.alive = 1"
                    " AND b.moved_to_trash = 0 AND b.is_template = 0 AND v.property_short_id = ?",
                    (k["id"], short)).fetchall():
                p = _split_date(_resolve(r["property_value"], None))
                if not p or p[1] < begin or p[0] > bit:
                    continue
                block = _block(r)
                result.append({"id": r["id"], "title": _title(block) or "Untitled", "icon": block["format"].get("page_icon"),
                              "date": p[0].isoformat(), "end": p[1].isoformat() if p[1] != p[0] else None,
                              "hour": p[2], "db": k["name"] or "Untitled", "db_icon": k["icon"], "db_id": k["parent_id"],
                              "property": table_schema[short].get("name", short)})
                if len(result) >= limit_value:
                    return result
    result.sort(key=lambda x: (x["date"], x["hour"] or "99"))
    return result


@api.get("/main-page")
def home_page():
    """Main page: recently visited pages, upcoming dates, and pending tasks."""
    from datetime import date, timedelta
    conn = connection()
    last = []
    for r in conn.execute(
            "SELECT b.id, b.type, b.properties, b.format, b.collection_id, v.last_visited FROM page_visit v"
            " JOIN block b ON b.id = v.block_id WHERE v.user_id = ? AND b.alive = 1 AND b.moved_to_trash = 0"
            " ORDER BY v.last_visited DESC LIMIT 12", (_user_id(),)).fetchall():
        b = _block(r)
        last.append({"id": r["id"], "title": _title(b) or "Untitled", "icon": b["format"].get("page_icon"),
                    "cover": b["format"].get("page_cover"), "type": r["type"], "row": r["type"] == "page" and bool(r["collection_id"]),
                    "time": r["last_visited"]})
    today_value = date.today()
    upcoming = _dated_records(conn, today_value - timedelta(days=1), today_value + timedelta(days=14), 60)
    tasks = []
    for k in conn.execute("SELECT c.id, c.name, c.icon, c.schema FROM collection c JOIN block p ON p.id = c.parent_id"
                          " WHERE c.alive = 1 AND p.alive = 1 AND p.moved_to_trash = 0").fetchall():
        table_schema = _resolve(k["schema"], {})
        box = next((short for short, t in table_schema.items() if isinstance(t, dict) and t.get("type") == "checkbox"), None)
        if not box:
            continue
        for r in conn.execute(
                "SELECT b.id, b.properties, b.format FROM block b WHERE b.collection_id = ? AND b.alive = 1"
                " AND b.type = 'page'"   # the database page itself (collection_view_page) is not a task
                " AND b.moved_to_trash = 0 AND b.is_template = 0 AND NOT EXISTS (SELECT 1 FROM block_property_value v"
                " WHERE v.parent_id = b.id AND v.property_short_id = ? AND v.property_value = 'true')"
                " ORDER BY b.created_time DESC LIMIT 6", (k["id"], box)).fetchall():
            b = _block(r)
            tasks.append({"id": r["id"], "title": _title(b) or "Untitled", "icon": b["format"].get("page_icon"),
                             "db": k["name"] or "Untitled", "box": box})
        if len(tasks) >= 12:
            break
    return jsonify({"last_time": last, "upcoming": upcoming, "task_list": tasks[:12]})


@api.get("/calendar")
def general_calendar():
    from datetime import date
    try:
        begin = date.fromisoformat(request.args["begin"])
        end = date.fromisoformat(request.args["done"])
    except (KeyError, ValueError):
        return jsonify({"error": "Start and end dates must use YYYY-MM-DD format"}), 400
    if (end - begin).days > 62:
        return jsonify({"error": "The range can be at most 62 days"}), 400
    return jsonify({"records": _dated_records(connection(), begin, end)})


@api.get("/meeting/status")
def meeting_status():
    _403_if_not_local()
    return jsonify(desktop.meeting_state())


@api.get("/diagnostics")
def diagnostics_info():
    _403_if_not_local()
    d = desktop.diagnostics(connection(), __version__)
    d["team"] = live.network_status()
    return jsonify(d)


@api.get("/diagnostics/daily.txt")
def diagnostics_log():
    _403_if_not_local()
    import time as _t
    d = desktop.diagnostics(connection(), __version__)
    rows = ["Potion - diagnostics report", ""]
    for k, v in d.items():
        if k != "daily":
            rows.append(f"{k}: {v}")
    rows += ["", "--- daily ---"]
    for g in desktop.DAILY:
        time_value = _t.strftime("%Y-%m-%d %H:%M:%S", _t.localtime(g["time"] / 1000))
        rows.append(f"{time_value} {g['level']:<8} {g['source']}: {g['message']}")
    return Response("\n".join(rows), mimetype="text/plain; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="potion-diagnostics.txt"'})


@api.post("/desktop/window")
def desktop_window():
    _403_if_not_local()
    body = request.get_json(silent=True) or {}
    background = body.get("background") if body.get("background") in ("mica", "color") else None
    dark = bool(body["dark"]) if "dark" in body else None
    return jsonify(desktop.window_effect(dark, background))


@api.post("/desktop/restart")
def desktop_restart():
    _403_if_not_local()
    if not desktop.window_close:
        return jsonify({"error": "This action is only available in the desktop window"}), 400
    desktop.restart()
    return jsonify({"done": True})
