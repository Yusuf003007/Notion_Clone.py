"""SQLite katmani: sema, baglanti ayarlari ve tam metin arama dizini.

Baglantilar WAL kipinde, synchronous = NORMAL ve 1000 sayfalik otomatik checkpoint ile acilir.
Tam metin arama FTS5 ile yapilir.
"""
import json
import os
import shutil
import sqlite3
import sys
import time
import uuid

SEMA_SURUMU = 2

# desteklenen blok tipleri
BLOK_TIPLERI = [
    "text", "heading1", "heading2", "heading3", "heading4", "drawing", "alias",
    "bulleted_list", "numbered_list", "todo", "toggle",
    "quote", "callout", "code", "divider", "equation",
    "image", "video", "file", "bookmark", "embed",
    "table", "table_row", "column_list", "column",
    "table_of_contents", "breadcrumb",
    "page", "collection_view", "collection_view_page",
]

# collection_property_schema.property_schema icindeki "type" degerleri
PROPERTY_TIPLERI = [
    "title", "text", "number", "select", "multi_select", "status",
    "date", "person", "file", "checkbox", "url", "email", "phone",
    "formula", "relation", "rollup",
    "created_time", "created_by", "last_edited_time", "last_edited_by",
]

GORUNUM_TIPLERI = ["table", "board", "list", "gallery", "calendar", "timeline"]


def _veri_koku() -> str:
    """Isletim sisteminin uygulama verisi klasoru."""
    if sys.platform == "win32":
        return os.environ.get("APPDATA") or os.path.expanduser("~")
    if sys.platform == "darwin":
        return os.path.expanduser("~/Library/Application Support")
    return os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")


def veri_yolu() -> str:
    """Veritabani dosyasinin yolu. POTION_VERI ortam degiskeni test icin ayri bir klasor verir."""
    test_klasoru = os.environ.get("POTION_VERI")
    if test_klasoru:
        os.makedirs(test_klasoru, exist_ok=True)
        return os.path.join(test_klasoru, "potion.db")
    kok = _veri_koku()
    klasor = os.path.join(kok, "Potion")
    yol = os.path.join(klasor, "potion.db")
    eski = os.path.join(kok, "PythonNotion")
    if not os.path.exists(yol) and os.path.exists(os.path.join(eski, "notion.db")):
        try:
            _eski_veriyi_kopyala(eski, klasor, yol)
        except (OSError, sqlite3.Error):
            return os.path.join(eski, "notion.db")
    os.makedirs(klasor, exist_ok=True)
    return yol


def _eski_veriyi_kopyala(eski: str, yeni: str, yol: str) -> None:
    """Uygulamanin eski adiyla (PythonNotion) tutulan veriyi yeni klasore kopyalar.
    Veritabani SQLite yedekleme API'siyle kopyalanir. Eski klasor yedek olarak yerinde kalir."""
    os.makedirs(yeni, exist_ok=True)
    gecici = yol + ".kopya"
    kaynak = sqlite3.connect(os.path.join(eski, "notion.db"))
    try:
        hedef = sqlite3.connect(gecici)
        try:
            kaynak.backup(hedef)
            _varsayilan_adlari_guncelle(hedef)
            hedef.commit()
        finally:
            hedef.close()
    finally:
        kaynak.close()
    for ad in os.listdir(eski):
        if ad.startswith("notion.db") or ad == "calisiyor.json":
            continue
        a, b = os.path.join(eski, ad), os.path.join(yeni, ad)
        if os.path.exists(b):
            continue
        try:
            if os.path.isdir(a):
                shutil.copytree(a, b + ".kopya")
                os.replace(b + ".kopya", b)
            else:
                shutil.copy2(a, b)
        except OSError:
            shutil.rmtree(b + ".kopya", ignore_errors=True)
    os.replace(gecici, yol)


_ESKI_ALAN_ADLARI = {"Grup 3 Calisma Alani": "Çalışma Alanım", "Grup 3 Çalışma Alanı": "Çalışma Alanım"}
_YENI_TANITIM = ("Not, görev ve veritabanı uygulaması. Backend tamamen Python: Flask + sqlite3. "
                 "Masaüstü penceresi pywebview, paketleme PyInstaller.")
_ESKI_BLOK_METINLERI = {
    "Grup 3 — Baslangic": "Potion'a hoş geldin",
    "Grup 3 — Başlangıç": "Potion'a hoş geldin",
    "Notion klonu. Backend tamamen Python: Flask + sqlite3. Masaustu penceresi pywebview, paketleme PyInstaller.":
        _YENI_TANITIM,
    "Notion klonu. Backend tamamen Python: Flask + sqlite3. Masaüstü penceresi pywebview, paketleme PyInstaller.":
        _YENI_TANITIM,
}


def _varsayilan_adlari_guncelle(conn: sqlite3.Connection) -> None:
    """Eski adla gelen varsayilan icerigi (calisma alani adi, karsilama sayfasi) yeni adla degistirir.
    Yalnizca metni varsayilanla birebir ayni kalmis kayitlara dokunur; arama dizini acilista yeniden kurulur."""
    for eski, yeni in _ESKI_ALAN_ADLARI.items():
        conn.execute("UPDATE space SET name = ? WHERE name = ?", (yeni, eski))
    for blok_id, ozellikler in conn.execute("SELECT id, properties FROM block").fetchall():
        try:
            p = json.loads(ozellikler or "{}")
        except ValueError:
            continue
        baslik = p.get("title") if isinstance(p, dict) else None
        if (isinstance(baslik, list) and len(baslik) == 1 and isinstance(baslik[0], list)
                and len(baslik[0]) == 1 and baslik[0][0] in _ESKI_BLOK_METINLERI):
            p["title"] = [[_ESKI_BLOK_METINLERI[baslik[0][0]]]]
            conn.execute("UPDATE block SET properties = ? WHERE id = ?",
                         (json.dumps(p, ensure_ascii=False), blok_id))
    conn.execute("DELETE FROM key_value_store WHERE key = 'fts_surumu'")


def yeni_id() -> str:
    return str(uuid.uuid4())


def kisa_id() -> str:
    """Ozellikler icin 4 karakterlik kisa anahtar uretir."""
    return uuid.uuid4().hex[:4]


def simdi() -> int:
    return int(time.time() * 1000)


def baglan(yol: str | None = None) -> sqlite3.Connection:
    conn = sqlite3.connect(yol or veri_yolu(), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    conn.execute("PRAGMA wal_autocheckpoint = 1000")
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


SEMA = """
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
    geri_alma   TEXT,
    timestamp   INTEGER NOT NULL,
    is_undo     INTEGER NOT NULL DEFAULT 0,
    aciklama    TEXT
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
    zaman     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pvl_blok ON page_view_log(block_id, zaman);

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

-- gosterilmis hatirlaticilar (ayni hatirlatici iki kez bildirilmesin)
CREATE TABLE IF NOT EXISTS reminder_log (
    anahtar       TEXT PRIMARY KEY,
    created_time  INTEGER NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS block_fts USING fts5(
    block_id UNINDEXED,
    space_id UNINDEXED,
    metin,
    tokenize = 'unicode61 remove_diacritics 2'
);
"""


def kur(conn: sqlite3.Connection) -> None:
    conn.executescript(SEMA)
    conn.execute(
        "INSERT OR REPLACE INTO key_value_store(key, value) VALUES(?, ?)",
        ("sema_surumu", str(SEMA_SURUMU)),
    )
    conn.commit()


FTS_SURUMU = "2"   # duz_metin degisince artirilir; acilista dizin bir kez bastan kurulur


def fts_onar(conn: sqlite3.Connection) -> int:
    """Arama dizini eski bir duz_metin surumuyle kurulduysa (ya da hic kurulmadiysa) bastan kurar.
    Kac blogun dizinlendigini doner; dizin guncelse 0."""
    try:
        r = conn.execute("SELECT value FROM key_value_store WHERE key = 'fts_surumu'").fetchone()
        if r and r[0] == FTS_SURUMU:
            return 0
        conn.execute("DELETE FROM block_fts")
    except sqlite3.Error:
        return 0
    idler = [r[0] for r in conn.execute(
        "SELECT id FROM block WHERE alive = 1 AND moved_to_trash = 0 AND properties != '{}'").fetchall()]
    for i in idler:
        fts_guncelle(conn, i)
    conn.execute("INSERT OR REPLACE INTO key_value_store(key, value) VALUES('fts_surumu', ?)", (FTS_SURUMU,))
    conn.commit()
    return len(idler)


def fts_guncelle(conn: sqlite3.Connection, block_id: str) -> None:
    satir = conn.execute(
        "SELECT space_id, properties FROM block"
        " WHERE id = ? AND alive = 1 AND moved_to_trash = 0",
        (block_id,),
    ).fetchone()
    conn.execute("DELETE FROM block_fts WHERE block_id = ?", (block_id,))
    if satir is None:
        return
    metin = duz_metin(satir["properties"])
    if metin:
        conn.execute(
            "INSERT INTO block_fts(block_id, space_id, metin) VALUES(?, ?, ?)",
            (block_id, satir["space_id"], metin),
        )


def duz_metin(properties_json: str) -> str:
    """Rich-text bicimi: {"title": [["merhaba", [["b"]]], ["dunya"]]}
    Her ozelligin parcalarindan yalnizca metni (parcanin ilk elemani) toplar; bicim
    isaretleri ve bahsetme yer tutucusu (‣) atlanir."""
    try:
        veri = json.loads(properties_json or "{}")
    except (ValueError, TypeError):
        return ""
    parcalar: list[str] = []
    for deger in (veri.values() if isinstance(veri, dict) else []):
        if isinstance(deger, str):
            parcalar.append(deger)
            continue
        if not isinstance(deger, list):
            continue
        for parca in deger:
            if isinstance(parca, list) and parca and isinstance(parca[0], str):
                if parca[0] != "‣":
                    parcalar.append(parca[0])
            elif isinstance(parca, str):
                parcalar.append(parca)
    return " ".join(p for p in parcalar if p.strip())
