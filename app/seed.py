"""Creates a sample workspace on first launch: a welcome page, class notes, and a task
database. This way the application does not open empty.
"""
import json
import sqlite3

from . import db

USER = "yerel-user"


def _rt(text, formats=None):
    """Rich-text value: [[text, [[formatting]]]]"""
    if not text:
        return []
    return [[text, formats]] if formats else [[text]]


def first_data(conn: sqlite3.Connection) -> None:
    if conn.execute("SELECT COUNT(*) n FROM space").fetchone()["n"]:
        return

    an = db.now()
    space_id = db.new_id()

    def block(type, title="", bformat=None, parent=None, parent_table="block",
             collection=None, views=None, bid=None):
        bid = bid or db.new_id()
        conn.execute(
            "INSERT INTO block(id, space_id, type, properties, content, format,"
            " parent_id, parent_table, collection_id, view_ids,"
            " created_time, last_edited_time, created_by_id, last_edited_by_id)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (bid, space_id, type,
             json.dumps({"title": _rt(title)}, ensure_ascii=False),
             "[]", json.dumps(bformat or {}, ensure_ascii=False),
             parent, parent_table, collection,
             json.dumps(views or [], ensure_ascii=False),
             an, an, USER, USER))
        db.fts_update(conn, bid)
        return bid

    def children_list(parent, ids):
        conn.execute("UPDATE block SET content = ? WHERE id = ?",
                     (json.dumps(ids, ensure_ascii=False), parent))

    # Page 1: Welcome
    welcome = block("page", "Welcome to Potion", {"page_icon": "\U0001F680"},
               space_id, "space")
    children_list(welcome, [
        block("heading2", "What is this application?", parent=welcome),
        block("text", "An application for notes, tasks, and databases. The backend is entirely Python: Flask + sqlite3. "
                     "The desktop window uses pywebview, and packaging is handled by PyInstaller.", parent=welcome),
        block("callout", "Every change is saved as a transaction and can be undone. "
                        "You can restore an earlier version from page history.",
             {"page_icon": "\U0001F50D", "block_color": "blue_background"}, parent=welcome),
        block("heading2", "How to use it", parent=welcome),
        block("bulleted_list", "Press Enter to create a new block", parent=welcome),
        block("bulleted_list", "Type / to open the block menu", parent=welcome),
        block("bulleted_list", "Use Tab to indent and Shift+Tab to outdent", parent=welcome),
        block("bulleted_list", "Ctrl+P to search quickly, Ctrl+Z to undo", parent=welcome),
        block("heading2", "Markdown shortcuts", parent=welcome),
        block("code", "# Title 1\n## Title 2\n### Title 3\n- Item\n1. Numbered\n"
                     "[] To-do\n> Dropdown list\n\" Quote\n``` Code\n--- Divider",
             {"code_language": "markdown"}, parent=welcome),
        block("divider", parent=welcome),
        block("quote", "You cannot improve what you do not measure.", parent=welcome),
        block("todo", "Try the database views", {"checked": False}, parent=welcome),
        block("todo", "Try the search feature", {"checked": True}, parent=welcome),
    ])

    # Page 2: Class notes (with nested pages)
    notes = block("page", "Class Notes", {"page_icon": "\U0001F4DA"},
                  space_id, "space")
    below = []
    for ad, icon, rows in [
        ("Python", "\U0001F40D", [
            ("heading2", "Important topics"),
            ("bulleted_list", "list / dict / set data structures"),
            ("bulleted_list", "with statement context managers"),
            ("bulleted_list", "sqlite3 and WAL mode"),
            ("code", "with sqlite3.connect('db') as c:\n    c.execute('PRAGMA journal_mode=WAL')"),
        ]),
        ("Networking", "\U0001F578\uFE0F", [
            ("heading2", "OSI layers"),
            ("numbered_list", "Physical"),
            ("numbered_list", "Data Link"),
            ("numbered_list", "Network"),
            ("text", "Practice subnetting with Packet Tracer."),
        ]),
        ("Image Processing", "\U0001F5BC\uFE0F", [
            ("heading2", "Basic operations"),
            ("bulleted_list", "Histogram equalization"),
            ("bulleted_list", "Convolution and filters"),
            ("toggle", "Edge detection methods"),
        ]),
    ]:
        page = block("page", ad, {"page_icon": icon}, notes)
        children_list(page, [block(type, text, parent=page) for type, text in rows])
        below.append(page)
    children_list(notes, below)

    # Page 3: Task database (collection + 3 views)
    db_page, column_id, view_ids = _task_db(conn, block, space_id, an)

    # Workspace record
    conn.execute(
        "INSERT INTO space(id, name, icon, pages, created_time, last_edited_time)"
        " VALUES(?,?,?,?,?,?)",
        (space_id, "My Workspace", "\U0001F4D2",
         json.dumps([welcome, notes, db_page], ensure_ascii=False), an, an))

    # Favorites and visits
    conn.execute(
        "INSERT INTO follow(id, space_id, user_id, block_id, created_time)"
        " VALUES(?,?,?,?,?)", (db.new_id(), space_id, USER, welcome, an))
    conn.execute(
        "INSERT INTO page_visit(id, space_id, user_id, block_id, last_visited)"
        " VALUES(?,?,?,?,?)", (db.new_id(), space_id, USER, welcome, an))
    conn.commit()


def _task_db(conn, block, space_id, an):
    """Creates a collection view page, a collection, three views, a property schema, and sample rows."""
    page = block("collection_view_page", "Task Tracker",
                 {"page_icon": "\u2705"}, space_id, "space")
    column_id = db.new_id()

    status_options = [
        {"id": "todo", "value": "To Do", "color": "gray"},
        {"id": "in_progress", "value": "In Progress", "color": "blue"},
        {"id": "done", "value": "Done", "color": "green"},
    ]
    tag_options = [
        {"id": "python", "value": "Python", "color": "yellow"},
        {"id": "design", "value": "Design", "color": "purple"},
        {"id": "analysis", "value": "Analysis", "color": "orange"},
    ]
    table_schema = {
        "title": {"name": "Task", "type": "title"},
        "status": {"name": "Status", "type": "status", "options": status_options},
        "tags": {"name": "Tag", "type": "multi_select", "options": tag_options},
        "priority": {"name": "Priority", "type": "select", "options": [
            {"id": "low", "value": "Low", "color": "gray"},
            {"id": "medium", "value": "Medium", "color": "yellow"},
            {"id": "high", "value": "High", "color": "red"}]},
        "due_date": {"name": "Due Date", "type": "date"},
        "done_flag": {"name": "Done", "type": "checkbox"},
        "urgency": {"name": "Urgency", "type": "formula",
                 "formula": "if(prop(\"Priority\") == \"High\", \"High\", \"Normal\")"},
    }
    conn.execute(
        "INSERT INTO collection(id, space_id, name, icon, schema, parent_id,"
        " parent_table, created_time, last_edited_time) VALUES(?,?,?,?,?,?,?,?,?)",
        (column_id, space_id, "Tasks", "\u2705",
         json.dumps(table_schema, ensure_ascii=False), page, "block", an, an))
    for short, definition in table_schema.items():
        conn.execute(
            "INSERT INTO collection_property_schema(id, space_id, parent_id,"
            " property_short_id, property_schema) VALUES(?,?,?,?,?)",
            (db.new_id(), space_id, column_id, short,
             json.dumps(definition, ensure_ascii=False)))

    # Three views
    views = []
    for type, ad, q in [
        ("table", "Table", {"sort": [{"property": "priority", "direction": "descending"}]}),
        ("board", "Board", {"group_by": {"property": "status"}}),
        ("calendar", "Calendar", {}),
    ]:
        gid = db.new_id()
        conn.execute(
            "INSERT INTO collection_view(id, space_id, type, name, query2,"
            " parent_id, parent_table, created_time, last_edited_time)"
            " VALUES(?,?,?,?,?,?,?,?,?)",
            (gid, space_id, type, ad, json.dumps(q, ensure_ascii=False),
             page, "block", an, an))
        views.append(gid)
    conn.execute("UPDATE block SET collection_id=?, view_ids=? WHERE id=?",
                 (column_id, json.dumps(views, ensure_ascii=False), page))

    # Sample rows
    tasks = [
        ("Update the database schema", "done", ["analysis"], 3, "2026-12-03", True),
        ("Implement editor blocks", "in_progress", ["python"], 3, "2026-12-05", False),
        ("Database views", "in_progress", ["python", "design"], 2, "2026-12-06", False),
        ("Original features", "todo", ["design"], 1, "2026-12-07", False),
        ("Prepare the presentation", "todo", [], 2, "2026-12-08", False),
    ]
    for ad, state, tags, priority, date, done_flag in tasks:
        bid = block("page", ad, parent=page, parent_table="block", collection=column_id)
        for short, raw_value in [
            ("status", state), ("tags", tags), ("priority", {1: "low", 2: "medium", 3: "high"}.get(priority)),
            ("due_date", date), ("done_flag", done_flag),
        ]:
            conn.execute(
                "INSERT INTO block_property_value(id, space_id, parent_id,"
                " property_short_id, property_value) VALUES(?,?,?,?,?)",
                (db.new_id(), space_id, bid, short,
                 json.dumps(raw_value, ensure_ascii=False)))

    return page, column_id, views
