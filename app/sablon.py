"""Veritabanı satır şablonları.

Şablon, koleksiyonun satırlarıyla aynı yerde duran ama is_template = 1 olan bir sayfa
bloğudur; collection.template_pages listesinde sıralanır. Varsayılan şablon
collection.format.varsayilan_sablon, tekrar ayarı şablonun format.sablon_tekrar alanındadır.

Şablondan satır oluşturmak normal bir transaction'dır: geri alınabilir, geçmişe düşer,
diğer istemcilere yayınlanır.
"""
from __future__ import annotations

import calendar
import datetime as dt
import json
import sqlite3

from . import db, ops

SIKLIKLAR = {"gunluk": "Her gün", "haftalik": "Her hafta", "aylik": "Her ay"}
KOPYALANMAZ = {"collection_view", "collection_view_page"}   # iç içe veritabanı şablona kopyalanmaz


def _coz(ham, bos):
    try:
        v = json.loads(ham) if ham else bos
    except (ValueError, TypeError):
        return bos
    return v if isinstance(v, type(bos)) else bos


def _baslik(props: dict) -> str:
    return "".join(p[0] for p in props.get("title") or [] if isinstance(p, list) and p and isinstance(p[0], str))


def sonraki_zaman(son_ms: int, siklik: str) -> int:
    """Bir sonraki oluşturma zamanı (ms). Aylık: takvim ayı, ay sonu taşmasını kırpar."""
    son = dt.datetime.fromtimestamp(son_ms / 1000)
    if siklik == "gunluk":
        s = son + dt.timedelta(days=1)
    elif siklik == "haftalik":
        s = son + dt.timedelta(days=7)
    else:
        y, a = (son.year + 1, 1) if son.month == 12 else (son.year, son.month + 1)
        s = son.replace(year=y, month=a, day=min(son.day, calendar.monthrange(y, a)[1]))
    return int(s.timestamp() * 1000)


def listele(conn: sqlite3.Connection, kol: sqlite3.Row) -> list[dict]:
    varsayilan = _coz(kol["format"], {}).get("varsayilan_sablon")
    out = []
    for tid in _coz(kol["template_pages"], []):
        r = conn.execute("SELECT properties, format FROM block WHERE id = ? AND alive = 1"
                         " AND moved_to_trash = 0 AND is_template = 1", (tid,)).fetchone()
        if r is None:
            continue
        f = _coz(r["format"], {})
        tekrar = f.get("sablon_tekrar") if isinstance(f.get("sablon_tekrar"), dict) else None
        if tekrar and tekrar.get("siklik") in SIKLIKLAR:
            son = tekrar.get("son")
            tekrar = {**tekrar, "ad": SIKLIKLAR[tekrar["siklik"]],
                      "sonraki": sonraki_zaman(son, tekrar["siklik"]) if son else None}
        else:
            tekrar = None
        out.append({"id": tid, "baslik": _baslik(_coz(r["properties"], {})), "ikon": f.get("page_icon"),
                    "varsayilan": tid == varsayilan, "tekrar": tekrar})
    return out


def _degiskenler(an: dt.datetime) -> dict:
    return {"{{bugun}}": an.strftime("%d.%m.%Y"), "{{tarih}}": an.strftime("%d.%m.%Y"), "{{saat}}": an.strftime("%H:%M")}


def _rt_doldur(rt, d: dict):
    if not isinstance(rt, list):
        return rt
    out = []
    for p in rt:
        if isinstance(p, list) and p and isinstance(p[0], str) and "{{" in p[0]:
            metin = p[0]
            for k, v in d.items():
                metin = metin.replace(k, v)
            p = [metin, *p[1:]]
        out.append(p)
    return out


def _props_doldur(props: dict, d: dict) -> dict:
    return {k: _rt_doldur(v, d) for k, v in props.items()}


def sablondan_ops(conn: sqlite3.Connection, sablon_id: str, an: dt.datetime | None = None) -> tuple[str, list[dict]]:
    """Şablonun bir kopyasını yeni satır olarak oluşturan operation listesi."""
    s = conn.execute("SELECT * FROM block WHERE id = ? AND alive = 1 AND is_template = 1",
                     (sablon_id,)).fetchone()
    if s is None:
        raise ops.OperationHatasi("şablon bulunamadı")
    d = _degiskenler(an or dt.datetime.now())
    sp = s["space_id"]
    ptr = lambda i: {"table": "block", "id": i, "spaceId": sp}
    islemler: list[dict] = []
    yeni = db.yeni_id()
    fmt = _coz(s["format"], {})
    fmt.pop("sablon_tekrar", None)
    islemler.append({"pointer": ptr(yeni), "command": "set", "path": [], "args": {
        "type": "page", "properties": _props_doldur(_coz(s["properties"], {}), d), "format": fmt, "content": [],
        "parent_id": s["parent_id"], "parent_table": s["parent_table"], "collection_id": s["collection_id"]}})
    for r in conn.execute("SELECT property_short_id, property_value FROM block_property_value WHERE parent_id = ?",
                          (sablon_id,)).fetchall():
        deger = _coz(r["property_value"], None) if r["property_value"] else None
        if deger is not None:
            islemler.append({"pointer": ptr(yeni), "command": "set", "path": ["prop", r["property_short_id"]], "args": deger})
    iliskiler: dict[str, list[str]] = {}
    for r in conn.execute("SELECT property_short_id, to_block_id FROM association_relation WHERE from_block_id = ?"
                          " AND alive = 1 ORDER BY created_time", (sablon_id,)).fetchall():
        iliskiler.setdefault(r["property_short_id"], []).append(r["to_block_id"])
    for kisa, liste in iliskiler.items():
        islemler.append({"pointer": ptr(yeni), "command": "set", "path": ["rel", kisa], "args": liste})

    sayac = [0]

    def kopya(eski_id: str, ebeveyn: str) -> None:
        sayac[0] += 1
        if sayac[0] > 2000:
            raise ops.OperationHatasi("şablon çok büyük")
        b = conn.execute("SELECT * FROM block WHERE id = ? AND alive = 1 AND moved_to_trash = 0",
                         (eski_id,)).fetchone()
        if b is None or b["type"] in KOPYALANMAZ:
            return
        yid = db.yeni_id()
        islemler.append({"pointer": ptr(yid), "command": "set", "path": [], "args": {
            "type": b["type"], "properties": _props_doldur(_coz(b["properties"], {}), d),
            "format": _coz(b["format"], {}), "content": [], "parent_id": ebeveyn, "parent_table": "block"}})
        islemler.append({"pointer": ptr(ebeveyn), "command": "listAfter", "path": ["content"], "args": {"id": yid}})
        for c in _coz(b["content"], []):
            kopya(c, yid)

    for c in _coz(s["content"], []):
        kopya(c, yeni)
    return yeni, islemler


def tekrar_kontrol(conn: sqlite3.Connection, simdi_ms: int | None = None) -> list[dict]:
    """Zamanı gelen tekrarlayan şablonlardan satır oluşturur; uygulanan transaction sonuçlarını döndürür."""
    simdi_ms = simdi_ms or db.simdi()
    sonuclar = []
    for kol in conn.execute("SELECT id, template_pages FROM collection WHERE alive = 1"
                            " AND template_pages != '[]'").fetchall():
        for tid in _coz(kol["template_pages"], []):
            r = conn.execute("SELECT format, space_id FROM block WHERE id = ? AND alive = 1"
                             " AND moved_to_trash = 0 AND is_template = 1", (tid,)).fetchone()
            if r is None:
                continue
            tekrar = _coz(r["format"], {}).get("sablon_tekrar")
            if not isinstance(tekrar, dict) or tekrar.get("siklik") not in SIKLIKLAR:
                continue
            son = tekrar.get("son")
            if isinstance(son, (int, float)) and son > 0 and simdi_ms < sonraki_zaman(int(son), tekrar["siklik"]):
                continue
            yeni, islemler = sablondan_ops(conn, tid, dt.datetime.fromtimestamp(simdi_ms / 1000))
            islemler.append({"pointer": {"table": "block", "id": tid, "spaceId": r["space_id"]}, "command": "set",
                             "path": ["format", "sablon_tekrar"], "args": {**tekrar, "son": simdi_ms}})
            sonuc = ops.uygula(conn, islemler, user_id="sablon-tekrar", aciklama="tekrarlayan şablon")
            sonuc["yeni"] = yeni
            sonuclar.append(sonuc)
    return sonuclar
