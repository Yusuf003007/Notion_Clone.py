"""Veritabani otomasyonlari.

Otomasyon bir tetik ve eylem listesidir. Koleksiyonun format.otomasyonlar alaninda durur ve
sunucuda calisir: hangi istemci (ya da agdaki hangi kullanici) degistirirse degistirsin tetiklenir.

  tetik:   {"tur": "eklendi"}                                  yeni kayit eklenince
           {"tur": "degisti", "ozellik": kisa, "deger": x|None}  ozellik degisince (istege bagli: x olunca)
  eylemler:{"tip": "guncelle", "ozellik": kisa, "islem": ayarla|bugun|temizle|degistir|ekle, "deger": x}
           {"tip": "satir", "kid": koleksiyon, "baslik": "..."}
           {"tip": "bildir", "metin": "..."}
"""
from __future__ import annotations

import json
import uuid
from datetime import date

from . import db

OTOMASYON_KULLANICI = "otomasyon"


def _coz(metin, varsayilan):
    try:
        return json.loads(metin) if metin else varsayilan
    except (TypeError, ValueError):
        return varsayilan


def _doldur(m, satir_baslik: str) -> str:
    return (str(m or "").replace("{{bugun}}", date.today().isoformat())
            .replace("{{kayit}}", satir_baslik))


def _olaylar(conn, operations: list[dict]) -> list[dict]:
    """Bu transaction'daki kayit olaylari: eklendi / degisti."""
    olaylar, gorulen = [], set()
    for op in operations or []:
        p = op.get("pointer") or {}
        if p.get("table") != "block" or op.get("command") != "set":
            continue
        yol = op.get("path") or []
        args = op.get("args")
        if not yol and isinstance(args, dict) and args.get("collection_id") and args.get("type") == "page":
            olaylar.append({"tur": "eklendi", "satir": p["id"], "kid": args["collection_id"]})
        elif len(yol) == 2 and yol[0] == "prop":
            anahtar = (p["id"], yol[1])
            if anahtar in gorulen:
                continue
            gorulen.add(anahtar)
            r = conn.execute("SELECT collection_id FROM block WHERE id = ?", (p["id"],)).fetchone()
            if r and r["collection_id"]:
                olaylar.append({"tur": "degisti", "satir": p["id"], "kid": r["collection_id"],
                                "ozellik": yol[1], "deger": args})
    return olaylar


def _eslesir(tetik: dict, olay: dict) -> bool:
    if tetik.get("tur") != olay["tur"]:
        return False
    if olay["tur"] == "eklendi":
        return True
    if tetik.get("ozellik") != olay["ozellik"]:
        return False
    beklenen = tetik.get("deger")
    if beklenen in (None, ""):
        return True
    yeni = olay["deger"]
    if isinstance(yeni, list):
        return beklenen in yeni
    return str(yeni).lower() == str(beklenen).lower()


def tetikle(conn, operations: list[dict], user_id: str | None) -> tuple[list[dict], int]:
    """Eslesen otomasyonlarin uretecegi op'lari doner (ve bildirimleri yazar).
    Otomasyonun kendi degisiklikleri yeni otomasyon tetiklemez (dongu olmaz)."""
    if user_id == OTOMASYON_KULLANICI:
        return [], 0
    olaylar = _olaylar(conn, operations)
    if not olaylar:
        return [], 0
    kol_onbellek: dict[str, dict] = {}
    yeni_ops: list[dict] = []
    calisan = 0
    for o in olaylar:
        if o["kid"] not in kol_onbellek:
            r = conn.execute("SELECT id, space_id, format, parent_id FROM collection WHERE id = ? AND alive = 1",
                             (o["kid"],)).fetchone()
            kol_onbellek[o["kid"]] = dict(r) if r else {}
        kol = kol_onbellek[o["kid"]]
        otomasyonlar = _coz(kol.get("format"), {}).get("otomasyonlar") or []
        if not otomasyonlar:
            continue
        satir = conn.execute("SELECT properties, space_id FROM block WHERE id = ?", (o["satir"],)).fetchone()
        if satir is None:
            continue
        baslik = "".join(p[0] for p in (_coz(satir["properties"], {}).get("title") or [])
                         if isinstance(p, list) and p and isinstance(p[0], str))
        sid = satir["space_id"]
        for oto in otomasyonlar:
            if not oto.get("acik", True) or not _eslesir(oto.get("tetik") or {}, o):
                continue
            calisan += 1
            for e in oto.get("eylemler") or []:
                tip = e.get("tip")
                if tip == "guncelle" and e.get("ozellik"):
                    islem, v = e.get("islem") or "ayarla", e.get("deger")
                    if isinstance(v, str):
                        v = _doldur(v, baslik)
                    if islem == "bugun":
                        v = date.today().isoformat()
                    elif islem == "temizle":
                        v = None
                    elif islem == "dogrula":
                        v = {"durum": "verified", "kim": "Otomasyon", "tarih": date.today().isoformat(), "bitis": None}
                    elif islem in ("degistir", "ekle"):
                        eski_satir = conn.execute(
                            "SELECT property_value AS value FROM block_property_value WHERE parent_id = ? AND property_short_id = ?",
                            (o["satir"], e["ozellik"])).fetchone()
                        eski = _coz(eski_satir["value"], None) if eski_satir else None
                        v = (not eski) if islem == "degistir" else sorted({*([] if eski is None else (eski if isinstance(eski, list) else [eski])), e.get("deger")})
                    if e["ozellik"] == "title":
                        yeni_ops.append({"pointer": {"table": "block", "id": o["satir"], "spaceId": sid},
                                         "command": "set", "path": ["properties", "title"], "args": [[str(v)]] if v else []})
                    else:
                        yeni_ops.append({"pointer": {"table": "block", "id": o["satir"], "spaceId": sid},
                                         "command": "set", "path": ["prop", e["ozellik"]], "args": v})
                elif tip == "satir" and e.get("kid"):
                    hedef = conn.execute("SELECT parent_id FROM collection WHERE id = ? AND alive = 1",
                                         (e["kid"],)).fetchone()
                    if hedef:
                        yeni_ops.append({"pointer": {"table": "block", "id": str(uuid.uuid4()), "spaceId": sid},
                                         "command": "set", "path": [], "args": {
                                             "type": "page", "properties": {"title": [[_doldur(e.get("baslik") or baslik, baslik)]]},
                                             "parent_id": hedef["parent_id"], "parent_table": "block",
                                             "collection_id": e["kid"]}})
                elif tip == "bildir":
                    conn.execute(
                        "INSERT INTO notification(id, space_id, user_id, type, payload, created_time)"
                        " VALUES(?,?,?,?,?,?)",
                        (db.yeni_id(), sid, "yerel-kullanici", "otomasyon",
                         json.dumps({"block_id": o["satir"], "sayfa_id": o["satir"],
                                     "metin": f"{oto.get('ad') or 'Otomasyon'}: {_doldur(e.get('metin') or baslik, baslik)}"[:200]},
                                    ensure_ascii=False), db.simdi()))
    if calisan:
        conn.commit()
    return yeni_ops, calisan
