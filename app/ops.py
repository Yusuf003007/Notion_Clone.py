"""Operation / transaction motoru.

Istemci dogrudan satir guncellemez, bir *operations* dizisi gonderir ve sunucu bunu
tek SQLite transaction'i icinde uygular.

Her operation:
    {"pointer": {"table": "block", "id": "...", "spaceId": "..."},
     "command": "set" | "update" | "listAfter" | "listBefore" | "listRemove",
     "path": ["properties", "title"],
     "args": ...}

Geri alma: her transaction uygulanmadan once ters operation dizisi uretilir ve
`transaction_log.geri_alma` kolonuna yazilir. Boylece undo da bir transaction olur.
"""
import copy
import json
import re
import sqlite3
from typing import Any

from . import bildirim, db

IZINLI_TABLOLAR = {
    "block", "space", "collection", "collection_view",
    "discussion", "comment",
}

# path'in ilk elemani olarak kabul edilen kolonlar. Buraya olmayan bir kolon
# gelirse operation reddedilir; boylece path uzerinden SQL'e kolon adi sizmaz.
IZINLI_KOLONLAR = {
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

JSON_KOLONLARI = {
    "properties", "content", "format", "pages", "schema", "settings",
    "view_ids", "discussions", "query2", "template_pages", "comments", "text",
}
LISTE_KOLONLARI = {
    "content", "pages", "view_ids", "discussions", "template_pages",
    "comments", "text",
}


class OperationHatasi(Exception):
    pass


KISA_ID = re.compile(r"^[A-Za-z0-9]{1,16}$")


def _satir_oku(conn, tablo: str, kayit_id: str) -> sqlite3.Row | None:
    return conn.execute(f"SELECT * FROM {tablo} WHERE id = ?", (kayit_id,)).fetchone()


def _kolon_degeri(satir: sqlite3.Row, kolon: str) -> Any:
    ham = satir[kolon]
    if kolon in JSON_KOLONLARI:
        bos = [] if kolon in LISTE_KOLONLARI else {}
        if not ham:
            return bos
        try:
            return json.loads(ham)
        except (ValueError, TypeError):
            return bos
    return ham


def _ic_yola_yaz(kok: Any, yol: list[str], deger: Any) -> Any:
    if not yol:
        return deger
    if not isinstance(kok, dict):
        kok = {}
    dugum = kok
    for parca in yol[:-1]:
        if not isinstance(dugum.get(parca), dict):
            dugum[parca] = {}
        dugum = dugum[parca]
    if deger is None:
        dugum.pop(yol[-1], None)
    else:
        dugum[yol[-1]] = deger
    return kok


def _ic_yoldan_oku(kok: Any, yol: list[str]) -> Any:
    dugum = kok
    for parca in yol:
        if isinstance(dugum, dict) and parca in dugum:
            dugum = dugum[parca]
        else:
            return None
    return dugum


def uygula(
    conn: sqlite3.Connection,
    operations: list[dict],
    user_id: str | None = None,
    is_undo: bool = False,
    aciklama: str | None = None,
) -> dict:
    """operations dizisini tek SQLite transaction'i icinde uygular."""
    if not isinstance(operations, list) or not operations:
        raise OperationHatasi("operations boş olamaz")

    etkilenen: set[tuple[str, str]] = set()
    space_id_son = None
    ters: list[dict] = []

    with conn:  # hata olursa tamami geri alinir
        for sira, op in enumerate(operations):
            if not isinstance(op, dict):
                raise OperationHatasi(f"operation {sira}: sozluk degil")
            pointer = op.get("pointer") or {}
            tablo = pointer.get("table")
            kayit_id = pointer.get("id")
            komut = op.get("command")
            yol = op.get("path") or []
            args = op.get("args")

            if tablo not in IZINLI_TABLOLAR:
                raise OperationHatasi(f"operation {sira}: gecersiz tablo {tablo!r}")
            if not kayit_id or not isinstance(kayit_id, str):
                raise OperationHatasi(f"operation {sira}: pointer.id yok")
            if not isinstance(yol, list) or not all(isinstance(p, str) for p in yol):
                raise OperationHatasi(f"operation {sira}: path metin listesi olmali")

            space_id_son = pointer.get("spaceId") or space_id_son
            satir = _satir_oku(conn, tablo, kayit_id)

            if satir is None:
                if komut != "set" or yol:
                    raise OperationHatasi(f"operation {sira}: {tablo}/{kayit_id} yok")
                _yeni_kayit(conn, tablo, kayit_id, pointer.get("spaceId"), args, user_id)
                ters.append({
                    "pointer": dict(pointer), "command": "set",
                    "path": ["alive"], "args": 0,
                })
                etkilenen.add((tablo, kayit_id))
                continue

            if tablo == "block" and yol and yol[0] in ("prop", "rel"):
                for diger in _eav_yaz(conn, satir, yol, komut, args, sira, pointer, ters):
                    etkilenen.add(("block", diger))
                etkilenen.add((tablo, kayit_id))
                continue

            if komut == "set" and not yol:
                if not isinstance(args, dict):
                    raise OperationHatasi(f"operation {sira}: koksuz set args sozluk olmali")
                for kolon, deger in args.items():
                    eski = _kolon_degeri(satir, kolon) if kolon in satir.keys() else None
                    _kolon_yaz(conn, tablo, kayit_id, kolon, deger, sira)
                    ters.append({
                        "pointer": dict(pointer), "command": "set",
                        "path": [kolon], "args": eski,
                    })
            else:
                if not yol:
                    raise OperationHatasi(f"operation {sira}: {komut} icin path gerekli")
                kolon = yol[0]
                if kolon not in IZINLI_KOLONLAR[tablo]:
                    raise OperationHatasi(f"operation {sira}: {tablo}.{kolon} yazilamaz")
                mevcut = _kolon_degeri(satir, kolon)
                ic_yol = yol[1:]
                # deepcopy sart: _ic_yola_yaz asagida mevcut'u yerinde degistiriyor,
                # kopya almazsak geri alma kaydi da yeni degere donusur.
                ters.append({
                    "pointer": dict(pointer), "command": "set",
                    "path": [kolon], "args": copy.deepcopy(mevcut),
                })

                onceki_sema = copy.deepcopy(mevcut) if (tablo, kolon) == ("collection", "schema") else None
                if komut == "set":
                    yeni = _ic_yola_yaz(mevcut, ic_yol, args) if ic_yol else args
                elif komut == "update":
                    if not isinstance(args, dict):
                        raise OperationHatasi(f"operation {sira}: update args sozluk olmali")
                    hedef = _ic_yoldan_oku(mevcut, ic_yol) if ic_yol else mevcut
                    hedef = dict(hedef) if isinstance(hedef, dict) else {}
                    hedef.update(args)
                    yeni = _ic_yola_yaz(mevcut, ic_yol, hedef) if ic_yol else hedef
                elif komut in ("listAfter", "listBefore", "listRemove"):
                    hedef = _ic_yoldan_oku(mevcut, ic_yol) if ic_yol else mevcut
                    liste = list(hedef) if isinstance(hedef, list) else []
                    liste = _liste_komutu(komut, liste, args, sira)
                    yeni = _ic_yola_yaz(mevcut, ic_yol, liste) if ic_yol else liste
                else:
                    raise OperationHatasi(f"operation {sira}: bilinmeyen komut {komut!r}")

                _kolon_yaz(conn, tablo, kayit_id, kolon, yeni, sira)
                if onceki_sema is not None:
                    for diger in _iki_yonlu_doldur(conn, kayit_id, onceki_sema, yeni):
                        etkilenen.add(("block", diger))

            etkilenen.add((tablo, kayit_id))

        tx_id = db.yeni_id()
        ters.reverse()
        conn.execute(
            "INSERT INTO transaction_log"
            "(id, space_id, user_id, operations, geri_alma, timestamp, is_undo, aciklama)"
            " VALUES(?,?,?,?,?,?,?,?)",
            (tx_id, space_id_son or "", user_id,
             json.dumps(operations, ensure_ascii=False),
             json.dumps(ters, ensure_ascii=False),
             db.simdi(), 1 if is_undo else 0, aciklama),
        )
        for tablo, kayit_id in etkilenen:
            if tablo == "block":
                db.fts_guncelle(conn, kayit_id)
            elif tablo == "collection":
                _sema_aynala(conn, kayit_id)
        bildirim_adedi = 0
        if not is_undo:
            _yorum_bildirimleri(conn, operations, user_id)
            bildirim_adedi = bildirim.transaction_bildirimleri(conn, operations, user_id, ters)

    return {
        "transaction_id": tx_id,
        "etkilenen": [{"table": t, "id": i} for t, i in sorted(etkilenen)],
        "bildirim": bildirim_adedi,
    }


def geri_al(conn: sqlite3.Connection, user_id: str | None = None) -> dict:
    """Son geri alinmamis transaction'i ters cevirir. Undo da bir transaction'dir."""
    satir = conn.execute(
        "SELECT id, geri_alma FROM transaction_log"
        " WHERE is_undo = 0 AND geri_alma IS NOT NULL"
        " AND id NOT IN (SELECT aciklama FROM transaction_log WHERE is_undo = 1"
        "                AND aciklama IS NOT NULL)"
        " ORDER BY timestamp DESC LIMIT 1"
    ).fetchone()
    if satir is None:
        raise OperationHatasi("geri alınacak işlem yok")
    try:
        ters = json.loads(satir["geri_alma"])
    except (ValueError, TypeError):
        raise OperationHatasi("geri alma verisi bozuk")
    if not ters:
        raise OperationHatasi("geri alınacak işlem yok")
    return uygula(conn, ters, user_id=user_id, is_undo=True, aciklama=satir["id"])


def _liste_komutu(komut: str, liste: list, args: Any, sira: int) -> list:
    if not isinstance(args, dict):
        raise OperationHatasi(f"operation {sira}: {komut} args sozluk olmali")
    deger = args.get("id")
    if deger is None:
        raise OperationHatasi(f"operation {sira}: {komut} args.id gerekli")

    if komut == "listRemove":
        return [x for x in liste if x != deger]

    liste = [x for x in liste if x != deger]
    capa = args.get("after") if komut == "listAfter" else args.get("before")
    if capa is None:
        return liste + [deger] if komut == "listAfter" else [deger] + liste
    try:
        yer = liste.index(capa)
    except ValueError:
        return liste + [deger]
    if komut == "listAfter":
        return liste[: yer + 1] + [deger] + liste[yer + 1:]
    return liste[:yer] + [deger] + liste[yer:]


def _kolon_yaz(conn, tablo: str, kayit_id: str, kolon: str, deger: Any, sira: int) -> None:
    if kolon not in IZINLI_KOLONLAR[tablo]:
        raise OperationHatasi(f"operation {sira}: {tablo}.{kolon} yazilamaz")
    ham = json.dumps(deger, ensure_ascii=False) if kolon in JSON_KOLONLARI else deger

    parcalar = [f"{kolon} = ?"]
    degerler: list[Any] = [ham]
    if tablo in _SURUM_KOLONU_OLANLAR:
        parcalar.append("version = version + 1")
    if tablo in _SON_DUZENLEME_OLANLAR:
        parcalar.append("last_edited_time = ?")
        degerler.append(db.simdi())
    degerler.append(kayit_id)

    conn.execute(
        f"UPDATE {tablo} SET {', '.join(parcalar)} WHERE id = ?",
        tuple(degerler),
    )


# Hangi tabloda hangi kolon var: sema ile birebir tutulmali (app/db.py).
_SURUM_KOLONU_OLANLAR = {"block", "space", "collection", "collection_view"}
_SON_DUZENLEME_OLANLAR = {"block", "space", "collection", "collection_view", "comment"}


def _yeni_kayit(conn, tablo: str, kayit_id: str, space_id: str | None, args: Any,
                user_id: str | None) -> None:
    if not isinstance(args, dict):
        raise OperationHatasi("yeni kayıt için args sözlük olmalı")
    an = db.simdi()
    sid = space_id or args.get("space_id") or ""

    if tablo == "block":
        conn.execute(
            "INSERT INTO block(id, space_id, type, properties, content, format,"
            " parent_id, parent_table, collection_id, view_ids, alive, is_template,"
            " created_time, last_edited_time, created_by_id, last_edited_by_id)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (kayit_id, sid, args.get("type", "text"),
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
    elif tablo == "collection":
        conn.execute(
            "INSERT INTO collection(id, space_id, name, icon, schema, format,"
            " parent_id, parent_table, alive, created_time, last_edited_time)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (kayit_id, sid, args.get("name"), args.get("icon"),
             json.dumps(args.get("schema", {}), ensure_ascii=False),
             json.dumps(args.get("format", {}), ensure_ascii=False),
             args.get("parent_id", ""), args.get("parent_table", "block"),
             1, an, an),
        )
    elif tablo == "collection_view":
        conn.execute(
            "INSERT INTO collection_view(id, space_id, type, name, format, query2,"
            " parent_id, parent_table, alive, created_time, last_edited_time)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (kayit_id, sid, args.get("type", "table"), args.get("name"),
             json.dumps(args.get("format", {}), ensure_ascii=False),
             json.dumps(args.get("query2", {}), ensure_ascii=False),
             args.get("parent_id", ""), args.get("parent_table", "block"),
             1, an, an),
        )
    elif tablo == "discussion":
        conn.execute(
            "INSERT INTO discussion(id, space_id, parent_id, parent_table,"
            " comments, resolved, context, alive, created_time)"
            " VALUES(?,?,?,?,?,?,?,?,?)",
            (kayit_id, sid, args.get("parent_id", ""),
             args.get("parent_table", "block"),
             json.dumps(args.get("comments", []), ensure_ascii=False),
             0, args.get("context"), 1, an),
        )
    elif tablo == "comment":
        conn.execute(
            "INSERT INTO comment(id, space_id, parent_id, parent_table, text,"
            " created_by_id, alive, created_time, last_edited_time)"
            " VALUES(?,?,?,?,?,?,?,?,?)",
            (kayit_id, sid, args.get("parent_id", ""),
             args.get("parent_table", "discussion"),
             json.dumps(args.get("text", []), ensure_ascii=False),
             user_id, 1, an, an),
        )
    else:
        raise OperationHatasi(f"{tablo} icin yeni kayit desteklenmiyor")


def yinele(conn: sqlite3.Connection, user_id: str | None = None) -> dict:
    """Son geri almayi tekrar uygular. Arada normal bir duzenleme yapildiysa
    yineleme yigini bosalmis sayilir (standart editor davranisi)."""
    satirlar = conn.execute(
        "SELECT id, is_undo, aciklama, geri_alma FROM transaction_log"
        " ORDER BY timestamp DESC LIMIT 400").fetchall()
    yinelenmis = {r["aciklama"][len("yinele:"):] for r in satirlar
                  if r["aciklama"] and r["aciklama"].startswith("yinele:")}
    for r in satirlar:
        if r["aciklama"] and r["aciklama"].startswith("yinele:"):
            continue
        if not r["is_undo"]:
            break
        if r["id"] in yinelenmis:
            continue
        ters = json.loads(r["geri_alma"] or "[]")
        if not ters:
            break
        return uygula(conn, ters, user_id=user_id, is_undo=False,
                      aciklama="yinele:" + r["id"])
    raise OperationHatasi("yinelenecek işlem yok")


def _eav_yaz(conn, satir, yol, komut, args, sira, pointer, ters) -> list[str]:
    """block_property_value (prop) ve association_relation (rel) yazimi.
    Deger satirin icinde degil ayri tabloda durur.
    Iki yonlu iliskide karsi taraftaki satirlarin id'lerini dondurur."""
    diger_satirlar: list[str] = []
    if komut != "set" or len(yol) != 2 or not KISA_ID.match(yol[1]):
        raise OperationHatasi(f"operation {sira}: {yol[0]} yolu [\"{yol[0]}\", kisa_id] olmali")
    blok_id, kisa = satir["id"], yol[1]

    if yol[0] == "prop":
        eski = conn.execute(
            "SELECT property_value FROM block_property_value"
            " WHERE parent_id = ? AND property_short_id = ?", (blok_id, kisa)).fetchone()
        eski_deger = json.loads(eski["property_value"]) if eski and eski["property_value"] else None
        if args is None:
            conn.execute("DELETE FROM block_property_value"
                         " WHERE parent_id = ? AND property_short_id = ?", (blok_id, kisa))
        else:
            conn.execute(
                "INSERT INTO block_property_value(id, space_id, parent_id,"
                " property_short_id, property_value) VALUES(?,?,?,?,?)"
                " ON CONFLICT(parent_id, property_short_id) DO UPDATE SET"
                " property_value = excluded.property_value, version = version + 1",
                (db.yeni_id(), satir["space_id"], blok_id, kisa,
                 json.dumps(args, ensure_ascii=False)))
    else:
        if not isinstance(args, list) or not all(isinstance(x, str) for x in args):
            raise OperationHatasi(f"operation {sira}: rel args id listesi olmali")
        eski_deger = [r["to_block_id"] for r in conn.execute(
            "SELECT to_block_id FROM association_relation WHERE from_block_id = ?"
            " AND property_short_id = ? AND alive = 1 ORDER BY created_time",
            (blok_id, kisa)).fetchall()]
        conn.execute("UPDATE association_relation SET alive = 0"
                     " WHERE from_block_id = ? AND property_short_id = ?", (blok_id, kisa))
        for hedef in args[:500]:
            conn.execute(
                "INSERT INTO association_relation(id, space_id, from_block_id,"
                " to_block_id, property_short_id, created_time) VALUES(?,?,?,?,?,?)"
                " ON CONFLICT(from_block_id, to_block_id, property_short_id)"
                " DO UPDATE SET alive = 1, created_time = excluded.created_time",
                (db.yeni_id(), satir["space_id"], blok_id, hedef, kisa, db.simdi()))
        diger_satirlar = _ters_iliski_esitle(conn, satir, kisa, eski_deger, args[:500])

    conn.execute("UPDATE block SET version = version + 1, last_edited_time = ?"
                 " WHERE id = ?", (db.simdi(), blok_id))
    ters.append({"pointer": dict(pointer), "command": "set",
                 "path": list(yol), "args": eski_deger})
    return diger_satirlar


def _sema_tanimi(conn, koleksiyon_id, kisa) -> dict:
    r = conn.execute("SELECT schema FROM collection WHERE id = ?", (koleksiyon_id,)).fetchone()
    try:
        t = (json.loads(r["schema"] or "{}") if r else {}).get(kisa)
    except (ValueError, TypeError, AttributeError):
        return {}
    return t if isinstance(t, dict) else {}


def _ters_yaz(conn, space_id, kaynak, hedef, kisa, canli_mi: bool) -> None:
    if canli_mi:
        conn.execute(
            "INSERT INTO association_relation(id, space_id, from_block_id,"
            " to_block_id, property_short_id, created_time) VALUES(?,?,?,?,?,?)"
            " ON CONFLICT(from_block_id, to_block_id, property_short_id)"
            " DO UPDATE SET alive = 1",
            (db.yeni_id(), space_id, kaynak, hedef, kisa, db.simdi()))
    else:
        conn.execute("UPDATE association_relation SET alive = 0 WHERE from_block_id = ?"
                     " AND to_block_id = ? AND property_short_id = ?", (kaynak, hedef, kisa))
    conn.execute("UPDATE block SET version = version + 1, last_edited_time = ? WHERE id = ?",
                 (db.simdi(), kaynak))


def _ters_iliski_esitle(conn, satir, kisa, eski: list, yeni: list) -> list[str]:
    """Iki yonlu iliski: A satiri r, B satiri t'ye baglaninca
    B'deki karsi ozellikte t -> r kaydi da yazilir; baglanti kopunca o da kopar.
    Karsi taraf transaction'a ayri operation olarak girmez: geri alma A tarafini
    eski listeye dondurdugunde bu fonksiyon yeniden calisir ve B'yi de esitler."""
    if not satir["collection_id"]:
        return []
    tanim = _sema_tanimi(conn, satir["collection_id"], kisa)
    karsi = tanim.get("property")
    if tanim.get("type") != "relation" or not isinstance(karsi, str) or not KISA_ID.match(karsi):
        return []
    eski_kume, yeni_kume = set(eski or []), set(yeni or [])
    dokunulan = []
    for t in yeni_kume - eski_kume:
        if conn.execute("SELECT 1 FROM block WHERE id = ? AND alive = 1", (t,)).fetchone():
            _ters_yaz(conn, satir["space_id"], t, satir["id"], karsi, True)
            dokunulan.append(t)
    for t in eski_kume - yeni_kume:
        _ters_yaz(conn, satir["space_id"], t, satir["id"], karsi, False)
        dokunulan.append(t)
    return dokunulan


def _iki_yonlu_doldur(conn, koleksiyon_id, onceki, yeni) -> list[str]:
    """Var olan tek yonlu iliski iki yonluye cevrilince karsi tarafi geriye donuk doldurur."""
    if not isinstance(yeni, dict):
        return []
    onceki = onceki if isinstance(onceki, dict) else {}
    dokunulan: list[str] = []
    for kisa, tanim in yeni.items():
        if not isinstance(tanim, dict) or tanim.get("type") != "relation":
            continue
        karsi = tanim.get("property")
        if not isinstance(karsi, str) or not KISA_ID.match(karsi):
            continue
        if (onceki.get(kisa) or {}).get("property") == karsi:
            continue
        for r in conn.execute(
                "SELECT a.from_block_id, a.to_block_id, a.space_id FROM association_relation a"
                " JOIN block b ON b.id = a.from_block_id"
                " WHERE a.alive = 1 AND a.property_short_id = ? AND b.collection_id = ? AND b.alive = 1",
                (kisa, koleksiyon_id)).fetchall():
            _ters_yaz(conn, r["space_id"], r["to_block_id"], r["from_block_id"], karsi, True)
            dokunulan.append(r["to_block_id"])
    return dokunulan


def _sema_aynala(conn, koleksiyon_id: str) -> None:
    """collection.schema JSON'u tek dogruluk kaynagi; collection_property_schema
    tablosu ondan yeniden uretilir."""
    satir = conn.execute("SELECT space_id, schema FROM collection WHERE id = ?",
                         (koleksiyon_id,)).fetchone()
    if satir is None:
        return
    try:
        sema = json.loads(satir["schema"] or "{}")
    except (ValueError, TypeError):
        return
    conn.execute("UPDATE collection_property_schema SET alive = 0 WHERE parent_id = ?",
                 (koleksiyon_id,))
    for kisa, tanim in sema.items():
        if not isinstance(tanim, dict):
            continue
        conn.execute(
            "INSERT INTO collection_property_schema(id, space_id, parent_id,"
            " property_short_id, property_schema) VALUES(?,?,?,?,?)"
            " ON CONFLICT(parent_id, property_short_id) DO UPDATE SET"
            " property_schema = excluded.property_schema, alive = 1,"
            " version = version + 1",
            (db.yeni_id(), satir["space_id"], koleksiyon_id, kisa,
             json.dumps(tanim, ensure_ascii=False)))


def _yorum_bildirimleri(conn, operations, user_id) -> None:
    """Yeni yorum olusturulunca gelen kutusuna bildirim dusurur."""
    for op in operations:
        p = op.get("pointer") or {}
        if p.get("table") != "comment" or op.get("command") != "set" or op.get("path"):
            continue
        args = op.get("args") or {}
        metin = "".join(x[0] for x in args.get("text") or []
                        if isinstance(x, list) and x and isinstance(x[0], str))
        disc = conn.execute("SELECT parent_id, space_id FROM discussion WHERE id = ?",
                            (args.get("parent_id"),)).fetchone()
        if disc is None:
            continue
        conn.execute(
            "INSERT INTO notification(id, space_id, user_id, type, payload, created_time)"
            " VALUES(?,?,?,?,?,?)",
            (db.yeni_id(), disc["space_id"], user_id or "", "yorum",
             json.dumps({"block_id": disc["parent_id"], "metin": metin[:200]},
                        ensure_ascii=False), db.simdi()))
