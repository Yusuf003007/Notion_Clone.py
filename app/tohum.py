"""Ilk acilista ornek calisma alani kurar: karsilama sayfasi, ders notlari ve bir gorev
veritabani. Boylece uygulama bos acilmaz.
"""
import json
import sqlite3

from . import db

KULLANICI = "yerel-kullanici"


def _rt(metin, bicimler=None):
    """Rich-text degeri: [[metin, [[bicim]]]]"""
    if not metin:
        return []
    return [[metin, bicimler]] if bicimler else [[metin]]


def ilk_veri(conn: sqlite3.Connection) -> None:
    if conn.execute("SELECT COUNT(*) n FROM space").fetchone()["n"]:
        return

    an = db.simdi()
    space_id = db.yeni_id()

    def blok(tip, baslik="", bformat=None, parent=None, parent_table="block",
             koleksiyon=None, gorunumler=None, bid=None):
        bid = bid or db.yeni_id()
        conn.execute(
            "INSERT INTO block(id, space_id, type, properties, content, format,"
            " parent_id, parent_table, collection_id, view_ids,"
            " created_time, last_edited_time, created_by_id, last_edited_by_id)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (bid, space_id, tip,
             json.dumps({"title": _rt(baslik)}, ensure_ascii=False),
             "[]", json.dumps(bformat or {}, ensure_ascii=False),
             parent, parent_table, koleksiyon,
             json.dumps(gorunumler or [], ensure_ascii=False),
             an, an, KULLANICI, KULLANICI))
        db.fts_guncelle(conn, bid)
        return bid

    def cocuklar(ebeveyn, ids):
        conn.execute("UPDATE block SET content = ? WHERE id = ?",
                     (json.dumps(ids, ensure_ascii=False), ebeveyn))

    # sayfa 1: karsilama
    hos = blok("page", "Potion'a hoş geldin", {"page_icon": "\U0001F680"},
               space_id, "space")
    cocuklar(hos, [
        blok("heading2", "Bu uygulama nedir", parent=hos),
        blok("text", "Not, görev ve veritabanı uygulaması. Backend tamamen Python: Flask + sqlite3. "
                     "Masaüstü penceresi pywebview, paketleme PyInstaller.", parent=hos),
        blok("callout", "Her değişiklik geri alınabilir bir transaction olarak kaydedilir. "
                        "Sayfa geçmişinden eski bir sürüme dönebilirsin.",
             {"page_icon": "\U0001F50D", "block_color": "blue_background"}, parent=hos),
        blok("heading2", "Nasıl kullanılır", parent=hos),
        blok("bulleted_list", "Enter ile yeni blok", parent=hos),
        blok("bulleted_list", "Eğik çizgi ile blok tipi menüsü", parent=hos),
        blok("bulleted_list", "Tab ile girinti, Shift+Tab ile çıkıntı", parent=hos),
        blok("bulleted_list", "Ctrl+P hızlı bulma, Ctrl+Z geri alma", parent=hos),
        blok("heading2", "Markdown kısayolları", parent=hos),
        blok("code", "# Başlık 1\n## Başlık 2\n### Başlık 3\n- Madde\n1. Numaralı\n"
                     "[] Yapılacak\n> Açılır liste\n\" Alıntı\n``` Kod\n--- Ayırıcı",
             {"code_language": "markdown"}, parent=hos),
        blok("divider", parent=hos),
        blok("quote", "Ölçmediğin şeyi iyileştiremezsin.", parent=hos),
        blok("todo", "Veritabanı görünümlerini dene", {"checked": False}, parent=hos),
        blok("todo", "Aramayı dene", {"checked": True}, parent=hos),
    ])

    # sayfa 2: ders notlari (ic ice sayfalar)
    notlar = blok("page", "Ders Notları", {"page_icon": "\U0001F4DA"},
                  space_id, "space")
    alt = []
    for ad, ikon, satirlar in [
        ("Python", "\U0001F40D", [
            ("heading2", "Önemli konular"),
            ("bulleted_list", "list / dict / set veri yapıları"),
            ("bulleted_list", "with ile bağlam yöneticileri"),
            ("bulleted_list", "sqlite3 ve WAL modu"),
            ("code", "with sqlite3.connect('db') as c:\n    c.execute('PRAGMA journal_mode=WAL')"),
        ]),
        ("Ağlar", "\U0001F578\uFE0F", [
            ("heading2", "OSI katmanları"),
            ("numbered_list", "Fiziksel"),
            ("numbered_list", "Veri bağlantısı"),
            ("numbered_list", "Ağ"),
            ("text", "Packet Tracer ile subnetting pratiği yapılacak."),
        ]),
        ("Görüntü işleme", "\U0001F5BC\uFE0F", [
            ("heading2", "Temel işlemler"),
            ("bulleted_list", "Histogram eşitleme"),
            ("bulleted_list", "Konvolüsyon ve filtreler"),
            ("toggle", "Kenar bulma yöntemleri"),
        ]),
    ]:
        sayfa = blok("page", ad, {"page_icon": ikon}, notlar)
        cocuklar(sayfa, [blok(tip, metin, parent=sayfa) for tip, metin in satirlar])
        alt.append(sayfa)
    cocuklar(notlar, alt)

    # sayfa 3: gorev veritabani (collection + 3 gorunum)
    veritabani_sayfa, kol_id, gorunum_ids = _gorev_veritabani(conn, blok, space_id, an)

    # space kaydi
    conn.execute(
        "INSERT INTO space(id, name, icon, pages, created_time, last_edited_time)"
        " VALUES(?,?,?,?,?,?)",
        (space_id, "Çalışma Alanım", "\U0001F4D2",
         json.dumps([hos, notlar, veritabani_sayfa], ensure_ascii=False), an, an))

    # favori + ziyaret
    conn.execute(
        "INSERT INTO follow(id, space_id, user_id, block_id, created_time)"
        " VALUES(?,?,?,?,?)", (db.yeni_id(), space_id, KULLANICI, hos, an))
    conn.execute(
        "INSERT INTO page_visit(id, space_id, user_id, block_id, last_visited)"
        " VALUES(?,?,?,?,?)", (db.yeni_id(), space_id, KULLANICI, hos, an))
    conn.commit()


def _gorev_veritabani(conn, blok, space_id, an):
    """Bir collection_view_page + collection + 3 gorunum (table/board/calendar)
    + property semasi + ornek satirlar olusturur."""
    sayfa = blok("collection_view_page", "Görev Takibi",
                 {"page_icon": "\u2705"}, space_id, "space")
    kol_id = db.yeni_id()

    durum_secenekleri = [
        {"id": "bekliyor", "value": "Bekliyor", "color": "gray"},
        {"id": "devam", "value": "Devam ediyor", "color": "blue"},
        {"id": "bitti", "value": "Bitti", "color": "green"},
    ]
    etiket_secenekleri = [
        {"id": "python", "value": "Python", "color": "yellow"},
        {"id": "tasarim", "value": "Tasarım", "color": "purple"},
        {"id": "analiz", "value": "Analiz", "color": "orange"},
    ]
    sema = {
        "titl": {"name": "Görev", "type": "title"},
        "drm0": {"name": "Durum", "type": "status", "options": durum_secenekleri},
        "etk0": {"name": "Etiket", "type": "multi_select", "options": etiket_secenekleri},
        "onc0": {"name": "Öncelik", "type": "number", "format": "number"},
        "trh0": {"name": "Teslim", "type": "date"},
        "bit0": {"name": "Tamam", "type": "checkbox"},
        "sure": {"name": "Aciliyet", "type": "formula",
                 "formula": "if(prop(\"Öncelik\") >= 3, \"Yüksek\", \"Normal\")"},
    }
    conn.execute(
        "INSERT INTO collection(id, space_id, name, icon, schema, parent_id,"
        " parent_table, created_time, last_edited_time) VALUES(?,?,?,?,?,?,?,?,?)",
        (kol_id, space_id, "Görevler", "\u2705",
         json.dumps(sema, ensure_ascii=False), sayfa, "block", an, an))
    for kisa, tanim in sema.items():
        conn.execute(
            "INSERT INTO collection_property_schema(id, space_id, parent_id,"
            " property_short_id, property_schema) VALUES(?,?,?,?,?)",
            (db.yeni_id(), space_id, kol_id, kisa,
             json.dumps(tanim, ensure_ascii=False)))

    # 3 gorunum
    gorunumler = []
    for tip, ad, q in [
        ("table", "Tablo", {"sort": [{"property": "onc0", "direction": "descending"}]}),
        ("board", "Pano", {"group_by": {"property": "drm0"}}),
        ("calendar", "Takvim", {}),
    ]:
        gid = db.yeni_id()
        conn.execute(
            "INSERT INTO collection_view(id, space_id, type, name, query2,"
            " parent_id, parent_table, created_time, last_edited_time)"
            " VALUES(?,?,?,?,?,?,?,?,?)",
            (gid, space_id, tip, ad, json.dumps(q, ensure_ascii=False),
             sayfa, "block", an, an))
        gorunumler.append(gid)
    conn.execute("UPDATE block SET collection_id=?, view_ids=? WHERE id=?",
                 (kol_id, json.dumps(gorunumler, ensure_ascii=False), sayfa))

    # ornek satirlar
    gorevler = [
        ("Veritabanı şemasını çıkar", "bitti", ["analiz"], 3, "2026-12-03", True),
        ("Editor bloklarını yaz", "devam", ["python"], 3, "2026-12-05", False),
        ("Veritabanı görünümleri", "devam", ["python", "tasarim"], 2, "2026-12-06", False),
        ("Özgün özellikler", "bekliyor", ["tasarim"], 1, "2026-12-07", False),
        ("Sunum hazırla", "bekliyor", [], 2, "2026-12-08", False),
    ]
    for ad, durum, etiketler, oncelik, tarih, bitti in gorevler:
        bid = blok("page", ad, parent=sayfa, parent_table="block", koleksiyon=kol_id)
        for kisa, deger in [
            ("drm0", durum), ("etk0", etiketler), ("onc0", oncelik),
            ("trh0", tarih), ("bit0", bitti),
        ]:
            conn.execute(
                "INSERT INTO block_property_value(id, space_id, parent_id,"
                " property_short_id, property_value) VALUES(?,?,?,?,?)",
                (db.yeni_id(), space_id, bid, kisa,
                 json.dumps(deger, ensure_ascii=False)))

    return sayfa, kol_id, gorunumler
