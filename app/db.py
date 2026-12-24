"""SQLite layer: schema, connection settings, and full-text search index.

Connections use WAL mode, synchronous = NORMAL, and an automatic checkpoint every 1000 pages.
Full-text search is implemented using FTS5.
"""
import json
import os
import shutil
import sqlite3
import sys
import time
import uuid

SCHEMA_VERSION = 2

# supported block types
BLOCK_TYPES = [
    "text", "heading1", "heading2", "heading3", "heading4", "drawing", "alias",
    "bulleted_list", "numbered_list", "todo", "toggle",
    "quote", "callout", "code", "divider", "equation",
    "image", "video", "file", "bookmark", "embed", "link",
    "table", "table_row", "column_list", "column",
    "table_of_contents", "breadcrumb",
    "page", "collection_view", "collection_view_page",
]

# "type" values in collection_property_schema.property_schema
PROPERTY_TYPES = [
    "title", "text", "number", "select", "multi_select", "status",
    "date", "person", "file", "checkbox", "url", "email", "phone",
    "formula", "relation", "rollup",
    "created_time", "created_by", "last_edited_time", "last_edited_by",
]

VIEW_TYPES = ["table", "board", "list", "gallery", "calendar", "timeline"]


def _data_root() -> str:
    """Application data directory for the current operating system."""
    if sys.platform == "win32":
        return os.environ.get("APPDATA") or os.path.expanduser("~")
    if sys.platform == "darwin":
        return os.path.expanduser("~/Library/Application Support")
    return os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")


def data_path() -> str:
    """Path to the database file. The POTION_VERI environment variable sets a separate directory for tests."""
    test_folder = os.environ.get("POTION_VERI")
    if test_folder:
        os.makedirs(test_folder, exist_ok=True)
        return os.path.join(test_folder, "potion.db")
    root = _data_root()
    folder = os.path.join(root, "Potion")
    path_value = os.path.join(folder, "potion.db")
    old = os.path.join(root, "PythonNotion")
    if not os.path.exists(path_value) and os.path.exists(os.path.join(old, "notion.db")):
        try:
            _copy_old_data(old, folder, path_value)
        except (OSError, sqlite3.Error):
            return os.path.join(old, "notion.db")
    os.makedirs(folder, exist_ok=True)
    return path_value


def _copy_old_data(old: str, new: str, path_value: str) -> None:
    """Copies data stored under the application's old name (PythonNotion) to the new directory.
    The database is copied with the SQLite backup API. The old folder stays in place as a backup."""
    os.makedirs(new, exist_ok=True)
    temp = path_value + ".copy"
    source = sqlite3.connect(os.path.join(old, "notion.db"))
    try:
        target = sqlite3.connect(temp)
        try:
            source.backup(target)
            _update_default_names(target)
            target.commit()
        finally:
            target.close()
    finally:
        source.close()
    for ad in os.listdir(old):
        if ad.startswith("notion.db") or ad == "running.json":
            continue
        a, b = os.path.join(old, ad), os.path.join(new, ad)
        if os.path.exists(b):
            continue
        try:
            if os.path.isdir(a):
                shutil.copytree(a, b + ".copy")
                os.replace(b + ".copy", b)
            else:
                shutil.copy2(a, b)
        except OSError:
            shutil.rmtree(b + ".copy", ignore_errors=True)
    os.replace(temp, path_value)


_OLD_FIELD_NAMES = {"Grup 3 Calisma Alani": "My Workspace", "Grup 3 Workspace Alanı": "My Workspace"}
_NEW_INTRO = ("An application for notes, tasks, and databases. The backend is entirely Python: Flask + sqlite3. "
                 "The desktop window uses pywebview, and packaging is handled by PyInstaller.")
_OLD_BLOCK_TEXTS = {
    "Grup 3 — Baslangic": "Welcome to Potion",
    "Grup 3 — Başlangıç": "Welcome to Potion",
    "Notion klonu. Backend tamamen Python: Flask + sqlite3. Masaustu penceresi pywebview, paketleme PyInstaller.":
        _NEW_INTRO,
    "Notion klonu. Backend tamamen Python: Flask + sqlite3. Desktop penceresi pywebview, paketleme PyInstaller.":
        _NEW_INTRO,
}


def _update_default_names(conn: sqlite3.Connection) -> None:
    """Updates default content from the old name (workspace name and welcome page) to the new name.
    Only records whose text exactly matches the original default are changed; the search index is rebuilt at startup."""
    for old, new in _OLD_FIELD_NAMES.items():
        conn.execute("UPDATE space SET name = ? WHERE name = ?", (new, old))
    for block_id, properties in conn.execute("SELECT id, properties FROM block").fetchall():
        try:
            p = json.loads(properties or "{}")
        except ValueError:
            continue
        title = p.get("title") if isinstance(p, dict) else None
        if (isinstance(title, list) and len(title) == 1 and isinstance(title[0], list)
                and len(title[0]) == 1 and title[0][0] in _OLD_BLOCK_TEXTS):
            p["title"] = [[_OLD_BLOCK_TEXTS[title[0][0]]]]
            conn.execute("UPDATE block SET properties = ? WHERE id = ?",
                         (json.dumps(p, ensure_ascii=False), block_id))
    conn.execute("DELETE FROM key_value_store WHERE key = 'fts_version'")


def new_id() -> str:
    return str(uuid.uuid4())


def short_id() -> str:
    """Generates a 4-character short key for properties."""
    return uuid.uuid4().hex[:4]


def now() -> int:
    return int(time.time() * 1000)


def connect(path_value: str | None = None) -> sqlite3.Connection:
    conn = sqlite3.connect(path_value or data_path(), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    conn.execute("PRAGMA wal_autocheckpoint = 1000")
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


SCHEMA = """
CREATE TABLE IF NOT EXISTS space (
    id               TEXT PRIMARY KEY,
    name             TEXT NOT NULL,
    icon             TEXT,
    version          INTEGER NOT NULL DEFAULT 1,
    pages            TEXT NOT NULL DEFAULT '[]',
    settings         TEXT NOT NULL DEFAULT '{}',
    created_time     INTEGER NOT NULL,
    last_edited_time INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS block (
    id               TEXT PRIMARY KEY,
    space_id         TEXT NOT NULL,
    version          INTEGER NOT NULL DEFAULT 1,
    type             TEXT NOT NULL,
    properties       TEXT NOT NULL DEFAULT '{}',
    content          TEXT NOT NULL DEFAULT '[]',
    format           TEXT NOT NULL DEFAULT '{}',
    parent_id        TEXT,
    parent_table     TEXT NOT NULL DEFAULT 'block',
    collection_id    TEXT,
    view_ids         TEXT NOT NULL DEFAULT '[]',
    discussions      TEXT NOT NULL DEFAULT '[]',
    alive            INTEGER NOT NULL DEFAULT 1,
    is_template      INTEGER NOT NULL DEFAULT 0,
    moved_to_trash   INTEGER NOT NULL DEFAULT 0,
    trashed_time     INTEGER,
    created_time     INTEGER NOT NULL,
    last_edited_time INTEGER NOT NULL,
    created_by_id    TEXT,
    last_edited_by_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_block_parent  ON block(parent_id, alive);
CREATE INDEX IF NOT EXISTS idx_block_space   ON block(space_id, alive);
CREATE INDEX IF NOT EXISTS idx_block_type    ON block(space_id, type, alive);
CREATE INDEX IF NOT EXISTS idx_block_trash   ON block(space_id, moved_to_trash);
CREATE INDEX IF NOT EXISTS idx_block_coll    ON block(collection_id, alive);

CREATE TABLE IF NOT EXISTS transaction_log (
    id          TEXT PRIMARY KEY,
    space_id    TEXT NOT NULL,
    user_id     TEXT,
    operations  TEXT NOT NULL,
    undo_ops    TEXT,
    timestamp   INTEGER NOT NULL,
    is_undo     INTEGER NOT NULL DEFAULT 0,
    description    TEXT
);
CREATE INDEX IF NOT EXISTS idx_tx_space ON transaction_log(space_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS collection (
    id               TEXT PRIMARY KEY,
    space_id         TEXT NOT NULL,
    version          INTEGER NOT NULL DEFAULT 1,
    name             TEXT,
    description      TEXT,
    icon             TEXT,
    cover            TEXT,
    schema           TEXT NOT NULL DEFAULT '{}',
    format           TEXT NOT NULL DEFAULT '{}',
    parent_id        TEXT NOT NULL,
    parent_table     TEXT NOT NULL DEFAULT 'block',
    template_pages   TEXT NOT NULL DEFAULT '[]',
    alive            INTEGER NOT NULL DEFAULT 1,
    created_time     INTEGER NOT NULL,
    last_edited_time INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS collection_view (
    id               TEXT PRIMARY KEY,
    space_id         TEXT NOT NULL,
    version          INTEGER NOT NULL DEFAULT 1,
    type             TEXT NOT NULL DEFAULT 'table',
    name             TEXT,
    format           TEXT NOT NULL DEFAULT '{}',
    query2           TEXT NOT NULL DEFAULT '{}',
    parent_id        TEXT NOT NULL,
    parent_table     TEXT NOT NULL DEFAULT 'block',
    alive            INTEGER NOT NULL DEFAULT 1,
    created_time     INTEGER NOT NULL,
    last_edited_time INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_view_parent ON collection_view(parent_id, alive);

CREATE TABLE IF NOT EXISTS discussion (
    id            TEXT PRIMARY KEY,
    space_id      TEXT NOT NULL,
    parent_id     TEXT NOT NULL,
    parent_table  TEXT NOT NULL DEFAULT 'block',
    comments      TEXT NOT NULL DEFAULT '[]',
    resolved      INTEGER NOT NULL DEFAULT 0,
    context       TEXT,
    alive         INTEGER NOT NULL DEFAULT 1,
    created_time  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_disc_parent ON discussion(parent_id, alive);

CREATE TABLE IF NOT EXISTS comment (
    id            TEXT PRIMARY KEY,
    space_id      TEXT NOT NULL,
    parent_id     TEXT NOT NULL,
    parent_table  TEXT NOT NULL DEFAULT 'discussion',
    text          TEXT NOT NULL DEFAULT '[]',
    created_by_id TEXT,
    alive         INTEGER NOT NULL DEFAULT 1,
    created_time  INTEGER NOT NULL,
    last_edited_time INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comment_parent ON comment(parent_id, alive);

CREATE TABLE IF NOT EXISTS reaction (
    id            TEXT PRIMARY KEY,
    space_id      TEXT NOT NULL,
    parent_id     TEXT NOT NULL,
    parent_table  TEXT NOT NULL DEFAULT 'comment',
    emoji         TEXT NOT NULL,
    user_id       TEXT NOT NULL,
    created_time  INTEGER NOT NULL,
    UNIQUE(parent_id, emoji, user_id)
);

CREATE TABLE IF NOT EXISTS follow (
    id            TEXT PRIMARY KEY,
    space_id      TEXT NOT NULL,
    user_id       TEXT NOT NULL,
    block_id      TEXT NOT NULL,
    created_time  INTEGER NOT NULL,
    UNIQUE(user_id, block_id)
);

CREATE TABLE IF NOT EXISTS page_view_log (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    block_id  TEXT NOT NULL,
    user_id   TEXT NOT NULL,
    time      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pvl_blok ON page_view_log(block_id, time);

CREATE TABLE IF NOT EXISTS page_visit (
    id            TEXT PRIMARY KEY,
    space_id      TEXT NOT NULL,
    user_id       TEXT NOT NULL,
    block_id      TEXT NOT NULL,
    visit_count   INTEGER NOT NULL DEFAULT 1,
    last_visited  INTEGER NOT NULL,
    UNIQUE(user_id, block_id)
);
CREATE INDEX IF NOT EXISTS idx_visit_son ON page_visit(user_id, last_visited DESC);

CREATE TABLE IF NOT EXISTS notification (
    id            TEXT PRIMARY KEY,
    space_id      TEXT NOT NULL,
    user_id       TEXT NOT NULL,
    type          TEXT NOT NULL,
    payload       TEXT NOT NULL DEFAULT '{}',
    read          INTEGER NOT NULL DEFAULT 0,
    created_time  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notification(user_id, read, created_time DESC);

CREATE TABLE IF NOT EXISTS collection_property_schema (
    id                TEXT PRIMARY KEY,
    space_id          TEXT NOT NULL,
    parent_id         TEXT NOT NULL,
    parent_table      TEXT NOT NULL DEFAULT 'collection',
    property_short_id TEXT NOT NULL,
    property_schema   TEXT NOT NULL,
    alive             INTEGER NOT NULL DEFAULT 1,
    version           INTEGER NOT NULL DEFAULT 1,
    UNIQUE(parent_id, property_short_id)
);

CREATE TABLE IF NOT EXISTS block_property_value (
    id                TEXT PRIMARY KEY,
    space_id          TEXT NOT NULL,
    parent_id         TEXT NOT NULL,
    parent_table      TEXT NOT NULL DEFAULT 'block',
    property_short_id TEXT NOT NULL,
    property_value    TEXT,
    version           INTEGER NOT NULL DEFAULT 1,
    UNIQUE(parent_id, property_short_id)
);
CREATE INDEX IF NOT EXISTS idx_bpv_parent ON block_property_value(parent_id);

CREATE TABLE IF NOT EXISTS association_relation (
    id            TEXT PRIMARY KEY,
    space_id      TEXT NOT NULL,
    from_block_id TEXT NOT NULL,
    to_block_id   TEXT NOT NULL,
    property_short_id TEXT NOT NULL,
    alive         INTEGER NOT NULL DEFAULT 1,
    created_time  INTEGER NOT NULL,
    UNIQUE(from_block_id, to_block_id, property_short_id)
);
CREATE INDEX IF NOT EXISTS idx_rel_from ON association_relation(from_block_id, alive);
CREATE INDEX IF NOT EXISTS idx_rel_to   ON association_relation(to_block_id, alive);

CREATE TABLE IF NOT EXISTS key_value_store (
    key   TEXT PRIMARY KEY,
    value TEXT
);

-- Displayed reminders (prevent the same reminder from being notified twice)
CREATE TABLE IF NOT EXISTS reminder_log (
    keyword       TEXT PRIMARY KEY,
    created_time  INTEGER NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS block_fts USING fts5(
    block_id UNINDEXED,
    space_id UNINDEXED,
    text,
    tokenize = 'unicode61 remove_diacritics 2'
);
"""


def setup(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
    from . import migrations
    migrations.run(conn)
    conn.execute(
        "INSERT OR REPLACE INTO key_value_store(key, value) VALUES(?, ?)",
        ("schema_version", str(SCHEMA_VERSION)),
    )
    conn.commit()


FTS_VERSION = "2"   # Incremented when plain text changes; the index is rebuilt once at startup.


def fts_repair(conn: sqlite3.Connection) -> int:
    """Rebuilds the search index if it was built with an old plain-text version (or never built).
    Returns how many blocks were indexed; 0 if the index is up to date."""
    try:
        r = conn.execute("SELECT value FROM key_value_store WHERE key = 'fts_version'").fetchone()
        if r and r[0] == FTS_VERSION:
            return 0
        conn.execute("DELETE FROM block_fts")
    except sqlite3.Error:
        return 0
    ids_list = [r[0] for r in conn.execute(
        "SELECT id FROM block WHERE alive = 1 AND moved_to_trash = 0 AND properties != '{}'").fetchall()]
    for i in ids_list:
        fts_update(conn, i)
    conn.execute("INSERT OR REPLACE INTO key_value_store(key, value) VALUES('fts_version', ?)", (FTS_VERSION,))
    conn.commit()
    return len(ids_list)


def fts_update(conn: sqlite3.Connection, block_id: str) -> None:
    row = conn.execute(
        "SELECT space_id, properties FROM block"
        " WHERE id = ? AND alive = 1 AND moved_to_trash = 0",
        (block_id,),
    ).fetchone()
    conn.execute("DELETE FROM block_fts WHERE block_id = ?", (block_id,))
    if row is None:
        return
    text = plain_text(row["properties"])
    if text:
        conn.execute(
            "INSERT INTO block_fts(block_id, space_id, text) VALUES(?, ?, ?)",
            (block_id, row["space_id"], text),
        )


def plain_text(properties_json: str) -> str:
    """Rich-text format: {"title": [["hello", [["b"]]], ["world"]]}
    Collects only the text (the first element of each fragment) from every property;
    formatting markers and the mention placeholder (‣) are skipped."""
    try:
        data = json.loads(properties_json or "{}")
    except (ValueError, TypeError):
        return ""
    chunks: list[str] = []
    for raw_value in (data.values() if isinstance(data, dict) else []):
        if isinstance(raw_value, str):
            chunks.append(raw_value)
            continue
        if not isinstance(raw_value, list):
            continue
        for part in raw_value:
            if isinstance(part, list) and part and isinstance(part[0], str):
                if part[0] != "‣":
                    chunks.append(part[0])
            elif isinstance(part, str):
                chunks.append(part)
    return " ".join(p for p in chunks if p.strip())
