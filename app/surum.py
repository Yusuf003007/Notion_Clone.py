"""Sayfa geçmişi / zaman makinesi.

transaction_log her işlemin tersini (geri_alma) saklar. Bir sayfanın geçmişteki halini
görmek için bugünkü blok durumu belleğe alınır ve o andan sonra yapılmış işlemlerin
tersi yeniden eskiye doğru uygulanır. Veritabanına dokunulmaz.

Geri yükleme: o anki hal ile bugünkü hal arasındaki fark tek bir transaction olarak
yazılır, yani geri yüklemenin kendisi de Ctrl+Z ile geri alınabilir.
"""
from __future__ import annotations

import copy
import json
import sqlite3

SAYFA_TIPLERI = {"page", "collection_view_page"}
ICINE_INILMEZ = SAYFA_TIPLERI | {"collection_view"}
JSON_ALANLAR = ("properties", "format", "content", "view_ids", "discussions")
GRUP_ARALIGI_MS = 3 * 60 * 1000   # bu aralıktaki yakın düzenlemeler tek sürümde toplanır


def _coz(ham, bos):
    try:
        v = json.loads(ham) if ham else bos
    except (ValueError, TypeError):
        return bos
    return v if isinstance(v, type(bos)) else bos


def _blok(r: sqlite3.Row) -> dict:
    d = dict(r)
    for k, bos in (("properties", {}), ("format", {}), ("content", []), ("view_ids", []), ("discussions", [])):
        d[k] = _coz(d.get(k), bos)
    for k in ("alive", "is_template", "moved_to_trash"):
        d[k] = bool(d.get(k))
    return d


def _bugunku_durum(conn) -> dict[str, dict]:
    return {r["id"]: _blok(r) for r in conn.execute("SELECT * FROM block").fetchall()}


def _sira(conn, tx_id: str) -> tuple[int, int] | None:
    r = conn.execute("SELECT timestamp, rowid FROM transaction_log WHERE id = ?", (tx_id,)).fetchone()
    return (r["timestamp"], r["rowid"]) if r else None


def _geri_sar(conn, durum: dict, sira: tuple[int, int]) -> int:
    """sira'dan sonraki işlemlerin tersini (yeniden eskiye) bellekteki duruma uygular."""
    ts, rid = sira
    n = 0
    for r in conn.execute(
            "SELECT geri_alma FROM transaction_log WHERE timestamp > ? OR (timestamp = ? AND rowid > ?)"
            " ORDER BY timestamp DESC, rowid DESC", (ts, ts, rid)):
        for o in _coz(r["geri_alma"], []):
            ptr = o.get("pointer") or {}
            yol = o.get("path") or []
            if ptr.get("table") != "block" or not yol or yol[0] in ("prop", "rel"):
                continue
            b = durum.get(ptr.get("id"))
            if b is None:
                continue
            deger = copy.deepcopy(o.get("args"))
            if yol[0] in ("alive", "moved_to_trash", "is_template"):
                deger = bool(deger)
            if len(yol) == 1:
                b[yol[0]] = deger
            else:   # ic yol (geri_alma normalde tam kolon yazar, yine de destekle)
                hedef = b.setdefault(yol[0], {})
                for p in yol[1:-1]:
                    hedef = hedef.setdefault(p, {}) if isinstance(hedef, dict) else {}
                if isinstance(hedef, dict):
                    hedef[yol[-1]] = deger
        n += 1
    return n


def _gorunur(b: dict | None) -> bool:
    return bool(b) and b.get("alive") and not b.get("moved_to_trash")


def alt_agac(durum: dict, kok: str) -> list[str]:
    """Sayfanın kendi içeriği; alt sayfalara ve veritabanlarına inilmez (onlar kendi geçmişine sahip)."""
    out, gorulen = [], set()

    def yuru(i: str, derinlik: int) -> None:
        b = durum.get(i)
        if i in gorulen or not _gorunur(b) or derinlik > 40:
            return
        gorulen.add(i)
        out.append(i)
        if derinlik > 0 and b["type"] in ICINE_INILMEZ:
            return
        for c in b.get("content") or []:
            yuru(c, derinlik + 1)

    yuru(kok, 0)
    return out


def surumler(conn, kok: str, sinir: int = 300) -> list[dict]:
    """Sayfaya dokunan işlemleri yakın zamanlılarına göre sürümlere toplar (yeniden eskiye)."""
    ids = [r["id"] for r in conn.execute(
        "WITH RECURSIVE agac(id, d) AS (SELECT id, 0 FROM block WHERE id = ?"
        " UNION ALL SELECT b.id, a.d + 1 FROM block b JOIN agac a ON b.parent_id = a.id"
        " AND b.parent_table = 'block' WHERE a.d < 12) SELECT id FROM agac", (kok,)).fetchall()]
    if not ids:
        return []
    kume = set(ids)
    satirlar = []
    # instr ile kaba eleme, ardından pointer kontrolü
    for parca in range(0, len(ids), 200):
        grup = ids[parca:parca + 200]
        kosul = " OR ".join(["instr(operations, ?) > 0"] * len(grup))
        satirlar += conn.execute(
            f"SELECT id, timestamp, rowid AS sira, user_id, operations, is_undo, aciklama FROM transaction_log"
            f" WHERE {kosul}", grup).fetchall()
    tekil = {}
    for r in satirlar:
        islemler = _coz(r["operations"], [])
        if any((o.get("pointer") or {}).get("id") in kume for o in islemler if isinstance(o, dict)):
            tekil[r["id"]] = (r, len(islemler))
    sirali = sorted(tekil.values(), key=lambda x: (x[0]["timestamp"], x[0]["sira"]), reverse=True)[:sinir]

    out: list[dict] = []
    for r, n in sirali:
        kim = r["user_id"] or ""
        ad = kim[3:] if kim.startswith("ag:") else ("Otomasyon" if kim.startswith("otomasyon") else
                                                    "Tekrarlayan şablon" if kim == "sablon-tekrar" else "Sen")
        son = out[-1] if out else None
        if son and son["kim"] == ad and son["_en_eski"] - r["timestamp"] <= GRUP_ARALIGI_MS:
            son["islem"] += n
            son["_en_eski"] = r["timestamp"]
            son["baslangic"] = r["timestamp"]
            continue
        out.append({"tx": r["id"], "zaman": r["timestamp"], "baslangic": r["timestamp"], "_en_eski": r["timestamp"],
                    "kim": ad, "islem": n, "geri_yukleme": bool(r["aciklama"] and r["aciklama"].startswith("surum:"))})
    for s in out:
        s.pop("_en_eski", None)
    return out


def an_durumu(conn, kok: str, tx_id: str) -> dict:
    """tx_id işleminden hemen sonraki sayfa hali: {kok, bloklar}."""
    sira = _sira(conn, tx_id)
    if sira is None:
        raise KeyError("sürüm bulunamadı")
    durum = _bugunku_durum(conn)
    _geri_sar(conn, durum, sira)
    ids = alt_agac(durum, kok)
    if kok not in ids:
        raise KeyError("sayfa bu anda yoktu")
    return {"kok": kok, "bloklar": {i: durum[i] for i in ids}}


def geri_yukleme_ops(conn, kok: str, tx_id: str) -> list[dict]:
    """Bugünkü hali tx_id anındaki hale getiren operation listesi."""
    sira = _sira(conn, tx_id)
    if sira is None:
        raise KeyError("sürüm bulunamadı")
    bugun = _bugunku_durum(conn)
    eski = copy.deepcopy(bugun)
    _geri_sar(conn, eski, sira)
    eski_ids = alt_agac(eski, kok)
    if kok not in eski_ids:
        raise KeyError("sayfa bu anda yoktu")
    bugun_ids = alt_agac(bugun, kok)
    eski_kume = set(eski_ids)
    sp = bugun[kok]["space_id"]
    islemler: list[dict] = []
    ptr = lambda i: {"table": "block", "id": i, "spaceId": sp}

    for i in eski_ids:
        e, b = eski[i], bugun.get(i)
        if b is None:   # kalıcı silinmiş: yeniden oluştur
            islemler.append({"pointer": ptr(i), "command": "set", "path": [], "args": {
                k: e.get(k) for k in ("type", "properties", "format", "content", "parent_id", "parent_table", "collection_id")}})
            continue
        alt_sayfa = i != kok and e["type"] in ICINE_INILMEZ
        alanlar = ("alive", "moved_to_trash", "parent_id", "parent_table") if alt_sayfa else \
            ("type", "properties", "format", "content", "alive", "moved_to_trash", "parent_id", "parent_table")
        for alan in alanlar:
            ev, bv = e.get(alan), b.get(alan)
            if alan == "content":
                # o andan sonra eklenmiş alt sayfalar ve veritabanları silinmez, sona eklenir
                korunan = [c for c in (bv or []) if c not in eski_kume and _gorunur(bugun.get(c))
                           and bugun[c]["type"] in ICINE_INILMEZ]
                ev = list(ev or []) + korunan
            if alan in ("alive", "moved_to_trash"):
                ev, bv = bool(ev), bool(bv)
            if ev != bv:
                islemler.append({"pointer": ptr(i), "command": "set", "path": [alan],
                                 "args": (1 if ev else 0) if alan in ("alive", "moved_to_trash") else ev})
    for i in bugun_ids:
        if i not in eski_kume and bugun[i]["type"] not in ICINE_INILMEZ:
            islemler.append({"pointer": ptr(i), "command": "set", "path": ["alive"], "args": 0})
    return islemler
