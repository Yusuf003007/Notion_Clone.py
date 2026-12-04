"""Flask REST katmani. Tum yazma islemleri /api/transaction uzerinden gider."""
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

from . import __version__, bildirim, canli, db, formul, masaustu, onizleme, ops, otomasyon, sablon, sorgu, surum

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
api = Blueprint("api", __name__, url_prefix="/api")

KULLANICI = "yerel-kullanici"


def baglanti() -> sqlite3.Connection:
    if "conn" not in g:
        g.conn = db.baglan()
    return g.conn


def _coz(ham, bos):
    if not ham:
        return bos
    try:
        return json.loads(ham)
    except (ValueError, TypeError):
        return bos


def _blok(satir: sqlite3.Row) -> dict:
    d = dict(satir)
    d["properties"] = _coz(d.get("properties"), {})
    d["format"] = _coz(d.get("format"), {})
    d["content"] = _coz(d.get("content"), [])
    d["view_ids"] = _coz(d.get("view_ids"), [])
    d["discussions"] = _coz(d.get("discussions"), [])
    for b in ("alive", "is_template", "moved_to_trash"):
        if b in d:
            d[b] = bool(d[b])
    return d


def _iso(ms) -> str | None:
    if not ms:
        return None
    import datetime
    return datetime.datetime.fromtimestamp(ms / 1000).isoformat(timespec="minutes")


def _baslik(satir_veya_dict) -> str:
    p = satir_veya_dict.get("properties") if isinstance(satir_veya_dict, dict) else {}
    t = p.get("title") if isinstance(p, dict) else None
    if not isinstance(t, list):
        return ""
    return "".join(parca[0] for parca in t
                   if isinstance(parca, list) and parca and isinstance(parca[0], str))


# durum / meta

@api.get("/durum")
def durum():
    conn = baglanti()
    say = lambda s: conn.execute(s).fetchone()["n"]
    return jsonify({
        "surum": __version__,
        "veritabani": db.veri_yolu(),
        "sqlite": sqlite3.sqlite_version,
        "sema_surumu": db.SEMA_SURUMU,
        "blok": say("SELECT COUNT(*) n FROM block WHERE alive=1 AND moved_to_trash=0"),
        "cop": say("SELECT COUNT(*) n FROM block WHERE moved_to_trash=1"),
        "koleksiyon": say("SELECT COUNT(*) n FROM collection WHERE alive=1"),
        "gorunum": say("SELECT COUNT(*) n FROM collection_view WHERE alive=1"),
        "yorum": say("SELECT COUNT(*) n FROM comment WHERE alive=1"),
        "transaction": say("SELECT COUNT(*) n FROM transaction_log"),
        "fts5": _fts5_var(conn),
        "blok_tipleri": db.BLOK_TIPLERI,
        "property_tipleri": db.PROPERTY_TIPLERI,
        "gorunum_tipleri": db.GORUNUM_TIPLERI,
    })


def _fts5_var(conn) -> bool:
    try:
        conn.execute("SELECT 1 FROM block_fts LIMIT 1").fetchone()
        return True
    except sqlite3.Error:
        return False


# space

@api.get("/space")
def space_listesi():
    conn = baglanti()
    sonuc = []
    for s in conn.execute("SELECT * FROM space ORDER BY created_time").fetchall():
        d = dict(s)
        d["pages"] = _coz(d["pages"], [])
        d["settings"] = _coz(d["settings"], {})
        sonuc.append(d)
    return jsonify(sonuc)


@api.get("/kenar/<space_id>")
def kenar_agaci(space_id: str):
    """Sidebar: favoriler, sayfa agaci (ic ice), son gezilenler."""
    conn = baglanti()
    s = conn.execute("SELECT pages FROM space WHERE id = ?", (space_id,)).fetchone()
    if s is None:
        return jsonify({"hata": "space yok"}), 404
    kok_ids = _coz(s["pages"], [])

    satirlar = conn.execute(
        "SELECT id, type, properties, format, content, parent_id, collection_id"
        " FROM block WHERE space_id = ? AND alive = 1 AND moved_to_trash = 0",
        (space_id,),
    ).fetchall()
    harita = {r["id"]: _blok(r) for r in satirlar}

    def dugum(bid, derinlik=0):
        b = harita.get(bid)
        if b is None or derinlik > 6:
            return None
        cocuklar = []
        for cid in b["content"]:
            c = harita.get(cid)
            if c and c["type"] in ("page", "collection_view_page"):
                alt = dugum(cid, derinlik + 1)
                if alt:
                    cocuklar.append(alt)
        return {
            "id": bid,
            "baslik": _baslik(b) or "Adsız",
            "ikon": b["format"].get("page_icon"),
            "tip": b["type"],
            "ekip": b["format"].get("ekip_alani") if derinlik == 0 else None,
            "cocuklar": cocuklar,
        }

    agac = [d for d in (dugum(i) for i in kok_ids) if d]

    favori_ids = [r["block_id"] for r in conn.execute(
        "SELECT block_id FROM follow WHERE user_id = ? AND space_id = ?"
        " ORDER BY created_time DESC", (KULLANICI, space_id)).fetchall()]
    favoriler = [{"id": i, "baslik": _baslik(harita[i]) or "Adsız",
                  "ikon": harita[i]["format"].get("page_icon")}
                 for i in favori_ids if i in harita]

    son_ids = [r["block_id"] for r in conn.execute(
        "SELECT block_id FROM page_visit WHERE user_id = ? AND space_id = ?"
        " ORDER BY last_visited DESC LIMIT 8", (KULLANICI, space_id)).fetchall()]
    son = [{"id": i, "baslik": _baslik(harita[i]) or "Adsız",
            "ikon": harita[i]["format"].get("page_icon")}
           for i in son_ids if i in harita]

    sablonlar = [{"id": b["id"], "baslik": _baslik(b) or "Adsız",
                  "ikon": b["format"].get("page_icon")}
                 for b in (_blok(r) for r in conn.execute(
                     "SELECT id, properties, format FROM block WHERE space_id = ?"
                     " AND is_template = 1 AND alive = 1 AND moved_to_trash = 0",
                     (space_id,)).fetchall())]
    okunmamis = conn.execute(
        "SELECT COUNT(*) n FROM notification WHERE user_id = ? AND read = 0",
        (_kullanici_id(),)).fetchone()["n"]
    # Paylasilan: yerel agdan baglanan kisilerin duzenledigi sayfalar
    paylasilan, onbellek, gorulen = [], {}, set()
    for r in conn.execute("SELECT user_id, operations FROM transaction_log WHERE user_id LIKE 'ag:%'"
                          " ORDER BY timestamp DESC LIMIT 300").fetchall():
        for u in _UUID_RE.findall(r["operations"] or ""):
            s = _icindeki_sayfa(conn, u, onbellek) if u in harita else None
            if s and s in harita and s not in gorulen:
                gorulen.add(s)
                paylasilan.append({"id": s, "baslik": _baslik(harita[s]) or "Adsız",
                                   "ikon": harita[s]["format"].get("page_icon"), "tip": harita[s]["type"],
                                   "kim": r["user_id"][3:]})
        if len(paylasilan) >= 12:
            break
    return jsonify({"agac": agac, "favoriler": favoriler, "son": son,
                    "sablonlar": sablonlar, "okunmamis": okunmamis,
                    "paylasilan": paylasilan, "ortak": canli.ag_durumu()})


# blok / sayfa

@api.get("/block/<blok_id>")
def blok_getir(blok_id: str):
    satir = baglanti().execute("SELECT * FROM block WHERE id = ?", (blok_id,)).fetchone()
    if satir is None:
        return jsonify({"hata": "blok bulunamadı"}), 404
    return jsonify(_blok(satir))


@api.get("/page/<blok_id>")
def sayfa_getir(blok_id: str):
    conn = baglanti()
    kok = conn.execute(
        "SELECT * FROM block WHERE id = ? AND alive = 1", (blok_id,)).fetchone()
    if kok is None:
        return jsonify({"hata": "sayfa bulunamadı"}), 404

    satirlar = conn.execute(
        """
        WITH RECURSIVE agac(id, derinlik) AS (
            SELECT id, 0 FROM block WHERE id = ?
            UNION ALL
            SELECT b.id, a.derinlik + 1 FROM block b JOIN agac a ON b.parent_id = a.id
            WHERE b.alive = 1 AND a.derinlik < 12
        )
        SELECT b.* FROM block b JOIN agac ON b.id = agac.id
        WHERE b.alive = 1 AND b.moved_to_trash = 0
        """,
        (blok_id,),
    ).fetchall()
    bloklar = {s["id"]: _blok(s) for s in satirlar}

    # ziyaret kaydi (page_visit). ?ziyaret=0 ile atlanir; cogaltma ve tasima icin
    # yuklenen sayfalar son gezilenlere girmez.
    if request.args.get("ziyaret") != "0":
      conn.execute(
        "INSERT INTO page_visit(id, space_id, user_id, block_id, last_visited)"
        " VALUES(?,?,?,?,?)"
        " ON CONFLICT(user_id, block_id) DO UPDATE SET"
        " visit_count = visit_count + 1, last_visited = excluded.last_visited",
        (db.yeni_id(), kok["space_id"], KULLANICI, blok_id, db.simdi()),
      )
      conn.execute("INSERT INTO page_view_log(block_id, user_id, zaman) VALUES(?,?,?)",
                   (blok_id, _kullanici_id(), db.simdi()))
      conn.commit()

    # breadcrumb
    yol, gecerli, kalkan = [], kok["parent_id"], 0
    while gecerli and kalkan < 12:
        ust = conn.execute(
            "SELECT id, properties, parent_id, parent_table FROM block WHERE id = ?",
            (gecerli,)).fetchone()
        if ust is None:
            break
        yol.append({"id": ust["id"], "baslik": _baslik(_blok(ust)) or "Adsız"})
        gecerli, kalkan = ust["parent_id"], kalkan + 1
    yol.reverse()

    favori = conn.execute(
        "SELECT 1 FROM follow WHERE user_id = ? AND block_id = ?",
        (KULLANICI, blok_id)).fetchone() is not None

    satir_bilgisi = None
    if kok["type"] == "page" and kok["collection_id"]:
        kol = conn.execute("SELECT * FROM collection WHERE id = ? AND alive = 1",
                           (kok["collection_id"],)).fetchone()
        if kol is not None and kol["parent_id"] == kok["parent_id"]:
            sema = _coz(kol["schema"], {})
            satir = _koleksiyon_satirlari(conn, kol, sema, tek_id=blok_id)
            satir_bilgisi = {
                "koleksiyon": {"id": kol["id"], "name": kol["name"], "schema": sema},
                "degerler": satir[0]["degerler"] if satir else {},
            }

    return jsonify({
        "kok": blok_id, "bloklar": bloklar, "breadcrumb": yol, "favori": favori,
        "satir": satir_bilgisi,
    })


# transaction

def _yerel_istek() -> bool:
    return request.remote_addr in ("127.0.0.1", "::1")


def _kim() -> tuple[str, str]:
    """(istemci sekme kimligi, kullanici adi) — X-Istemci / X-Kullanici-Adi basliklarindan."""
    istemci = (request.headers.get("X-Istemci") or "")[:64]
    ad = unquote(request.headers.get("X-Kullanici-Adi") or "").strip()[:40]
    return istemci, ad or "Ben"


def _kullanici_id() -> str:
    """Yerel pencere 'yerel-kullanici'; agdan baglananlar kendi adlariyla yazar
    (son duzenleyen / olusturan alanlarinda gorunur)."""
    return KULLANICI if _yerel_istek() else "ag:" + _kim()[1]


def _degisiklik_yayinla(conn, etkilenen: list[dict], tx_id=None, istemci_adi: tuple | None = None) -> None:
    """Etkilenen kayitlari, iceren sayfalari ve koleksiyonlari yayinlar.
    Istemciler kendi actiklari sayfayla kesisiyorsa /api/kayitlar ile yeni degerleri ceker."""
    istemci, ad = istemci_adi or _kim()
    onbellek: dict = {}
    bloklar, sayfalar, koleksiyonlar, gorunumler, agac = [], set(), set(), [], False
    for k in etkilenen:
        tablo, kid = k["table"], k["id"]
        if tablo == "block":
            bloklar.append(kid)
            r = conn.execute("SELECT type, parent_id, parent_table, collection_id FROM block WHERE id = ?",
                             (kid,)).fetchone()
            if r is None:
                continue
            if r["type"] in SAYFA_TIPLERI or r["parent_table"] == "space":
                agac = True
            if r["collection_id"]:
                koleksiyonlar.add(r["collection_id"])
            sayfa = _icindeki_sayfa(conn, kid, onbellek) or (
                _icindeki_sayfa(conn, r["parent_id"], onbellek) if r["parent_table"] == "block" else None)
            if sayfa:
                sayfalar.add(sayfa)
        elif tablo == "collection":
            koleksiyonlar.add(kid)
        elif tablo == "collection_view":
            gorunumler.append(kid)
            r = conn.execute("SELECT b.collection_id FROM collection_view v JOIN block b ON b.id = v.parent_id"
                             " WHERE v.id = ?", (kid,)).fetchone()
            if r and r["collection_id"]:
                koleksiyonlar.add(r["collection_id"])
        elif tablo == "space":
            agac = True
    canli.merkez.yayinla({
        "tur": "degisti", "istemci": istemci, "kim": ad, "tx": tx_id,
        "bloklar": bloklar, "sayfalar": sorted(sayfalar), "koleksiyonlar": sorted(koleksiyonlar),
        "gorunumler": gorunumler, "agac": agac,
    })


@api.post("/transaction")
def transaction_gonder():
    govde = request.get_json(silent=True) or {}
    conn = baglanti()
    try:
        sonuc = ops.uygula(
            conn, govde.get("operations"),
            user_id=_kullanici_id(),
            is_undo=bool(govde.get("is_undo")),
            aciklama=govde.get("aciklama"),
        )
    except ops.OperationHatasi as e:
        return jsonify({"hata": str(e)}), 400
    except sqlite3.Error as e:
        return jsonify({"hata": f"sqlite: {e}"}), 500
    _degisiklik_yayinla(conn, sonuc.get("etkilenen", []), sonuc.get("transaction_id"))
    if not govde.get("is_undo"):
        try:
            yeni_bildirim = sonuc.get("bildirim", 0) + bildirim.duzenleme_bildirimleri(
                conn, sonuc.get("etkilenen", []), _kullanici_id())
        except sqlite3.Error:
            yeni_bildirim = 0
        if yeni_bildirim:
            canli.merkez.yayinla({"tur": "degisti", "istemci": "bildirim", "kim": "", "bloklar": [],
                                  "sayfalar": [], "koleksiyonlar": [], "gorunumler": [], "agac": False,
                                  "bildirim": True})
    # veritabani otomasyonlari (sunucuda, her istemci icin)
    if not govde.get("is_undo"):
        try:
            oto_ops, calisan = otomasyon.tetikle(conn, govde.get("operations"), _kullanici_id())
            if oto_ops:
                o = ops.uygula(conn, oto_ops, user_id=otomasyon.OTOMASYON_KULLANICI, aciklama="otomasyon")
                _degisiklik_yayinla(conn, o.get("etkilenen", []), o.get("transaction_id"), ("otomasyon", "Otomasyon"))
            if calisan:
                sonuc["otomasyon"] = calisan
                canli.merkez.yayinla({"tur": "degisti", "istemci": "otomasyon", "kim": "Otomasyon", "bloklar": [],
                                      "sayfalar": [], "koleksiyonlar": [], "gorunumler": [], "agac": False, "bildirim": True})
        except (ops.OperationHatasi, sqlite3.Error) as e:
            sonuc["otomasyon_hata"] = str(e)
    return jsonify(sonuc)


# canli (gercek zamanli)
@api.get("/canli")
def canli_bekle():
    """Uzun yoklama: ?son=<seq>. Yeni olay olunca hemen, yoksa ~20 sn sonra doner."""
    try:
        son = int(request.args.get("son", "-1"))
    except ValueError:
        son = -1
    sonuc = canli.merkez.bekle(son)
    sonuc["varliklar"] = canli.merkez.varliklar()
    return jsonify(sonuc)


@api.post("/varlik")
def varlik_bildir():
    """Varlik: kim hangi sayfada, hangi blokta."""
    d = request.get_json(silent=True) or {}
    istemci = str(d.get("istemci") or "")[:64]
    if not re.fullmatch(r"[A-Za-z0-9-]{8,64}", istemci):
        return jsonify({"hata": "istemci kimliği geçersiz"}), 400
    temiz = lambda x, n: (str(x)[:n] if x else None)
    canli.merkez.varlik_guncelle(istemci, {
        "ad": temiz(d.get("ad"), 40) or "Adsız", "renk": temiz(d.get("renk"), 16),
        "sayfa": temiz(d.get("sayfa"), 64), "blok": temiz(d.get("blok"), 64),
        "yerel": _yerel_istek(),
    })
    return jsonify({"ok": True})


@api.post("/varlik/ayril")
def varlik_ayril():
    d = request.get_json(silent=True, force=True) or {}
    canli.merkez.varlik_sil(str(d.get("istemci") or "")[:64])
    return jsonify({"ok": True})


@api.post("/kayitlar")
def kayitlari_getir():
    """Verilen blok id'lerinin guncel kayitlarini dondurur."""
    ids = [str(i) for i in ((request.get_json(silent=True) or {}).get("ids") or [])][:500]
    if not ids:
        return jsonify({"bloklar": {}})
    conn = baglanti()
    satirlar = conn.execute(
        f"SELECT * FROM block WHERE id IN ({','.join('?' * len(ids))})", ids).fetchall()
    return jsonify({"bloklar": {r["id"]: _blok(r) for r in satirlar}})


@api.get("/ortak")
def ortak_durum():
    if not _yerel_istek():
        abort(403)
    d = canli.ag_durumu()
    davet = current_app.config.get("DAVET")
    adres = f"http://{canli.yerel_ip()}:{d['port']}" if d["acik"] else None
    return jsonify({**d, "adres": adres, "baglanti": f"{adres}/?davet={davet}" if adres and davet else None,
                    "cevrimici": canli.merkez.varliklar()})


@api.post("/ortak")
def ortak_ayarla():
    if not _yerel_istek():
        abort(403)
    acik = bool((request.get_json(silent=True) or {}).get("acik"))
    uyg = current_app._get_current_object()
    if acik:
        try:
            canli.ag_baslat(uyg)
        except OSError as e:
            return jsonify({"hata": f"ag dinleyicisi acilamadi: {e}"}), 500
    else:
        canli.ag_durdur(uyg)
    return ortak_durum()


@api.post("/geri-al")
def geri_al():
    try:
        conn = baglanti()
        sonuc = ops.geri_al(conn, user_id=_kullanici_id())
        _degisiklik_yayinla(conn, sonuc.get("etkilenen", []), sonuc.get("transaction_id"))
        return jsonify(sonuc)
    except ops.OperationHatasi as e:
        return jsonify({"hata": str(e)}), 400


@api.post("/yinele")
def yinele():
    try:
        conn = baglanti()
        sonuc = ops.yinele(conn, user_id=_kullanici_id())
        _degisiklik_yayinla(conn, sonuc.get("etkilenen", []), sonuc.get("transaction_id"))
        return jsonify(sonuc)
    except ops.OperationHatasi as e:
        return jsonify({"hata": str(e)}), 400


@api.get("/gecmis")
def gecmis():
    blok = request.args.get("blok")
    conn = baglanti()
    if blok:
        ids = [r["id"] for r in conn.execute(
            "WITH RECURSIVE agac(id, d) AS (SELECT id, 0 FROM block WHERE id = ?"
            " UNION ALL SELECT b.id, a.d + 1 FROM block b JOIN agac a"
            " ON b.parent_id = a.id WHERE a.d < 12) SELECT id FROM agac", (blok,)).fetchall()]
        sorgu_metni = " OR ".join(["instr(operations, ?) > 0"] * len(ids)) or "0"
        satirlar = conn.execute(
            f"SELECT id, timestamp, is_undo, aciklama, operations FROM transaction_log"
            f" WHERE {sorgu_metni} ORDER BY timestamp DESC LIMIT 80", ids).fetchall()
    else:
        satirlar = conn.execute(
            "SELECT id, timestamp, is_undo, aciklama, operations FROM transaction_log"
            " ORDER BY timestamp DESC LIMIT 80").fetchall()
    sonuc = []
    for r in satirlar:
        islemler = _coz(r["operations"], [])
        sonuc.append({
            "id": r["id"], "zaman": r["timestamp"], "geri_alma": bool(r["is_undo"]),
            "yineleme": bool(r["aciklama"] and r["aciklama"].startswith("yinele:")),
            "op_sayisi": len(islemler),
            "ozet": _islem_ozeti(islemler),
        })
    return jsonify(sonuc)


def _islem_ozeti(islemler: list) -> str:
    """Transaction'i insanin okuyacagi tek satira cevirir."""
    if not islemler:
        return ""
    ilk = islemler[0]
    tablo = (ilk.get("pointer") or {}).get("table", "")
    yol = ilk.get("path") or []
    komut = ilk.get("command", "")
    if komut == "set" and not yol:
        return {"block": "blok oluşturuldu", "collection": "veritabanı oluşturuldu",
                "collection_view": "görünüm eklendi", "comment": "yorum eklendi",
                "discussion": "tartışma açıldı"}.get(tablo, "kayıt oluşturuldu")
    if yol[:2] == ["properties", "title"]:
        return "metin düzenlendi"
    if yol and yol[0] == "type":
        return f"tür değişti: {ilk.get('args')}"
    if yol and yol[0] == "prop":
        return "veritabanı hücresi düzenlendi"
    if yol and yol[0] == "moved_to_trash":
        return "çöpe taşındı" if ilk.get("args") else "çöpten geri alındı"
    if yol and yol[0] == "alive":
        return "silindi" if not ilk.get("args") else "geri getirildi"
    if yol and yol[0] == "format":
        return "biçim değişti"
    if yol and yol[0] == "schema":
        return "alan şeması değişti"
    if yol and yol[0] == "query2":
        return "filtre/sıralama değişti"
    if komut in ("listAfter", "listBefore"):
        return "sıralama / taşıma"
    if komut == "listRemove":
        return "listeden çıkarıldı"
    return f"{tablo}.{'.'.join(yol)}"


# koleksiyon


def _rollup(conn, tanim: dict, hedefler: list[str]):
    """relation uzerinden toplama: count / sum / avg / min / max / show."""
    islev = tanim.get("function", "count")
    if islev == "count":
        return float(len(hedefler))
    if not hedefler:
        return [] if islev == "show" else None
    hedef_kisa = tanim.get("target_property", "title")
    yer = ",".join("?" * len(hedefler))
    if hedef_kisa == "title":
        degerler = [_baslik(_blok(r)) for r in conn.execute(
            f"SELECT properties FROM block WHERE id IN ({yer})", hedefler).fetchall()]
    else:
        degerler = [_coz(r["property_value"], None) for r in conn.execute(
            f"SELECT property_value FROM block_property_value"
            f" WHERE property_short_id = ? AND parent_id IN ({yer})",
            [hedef_kisa, *hedefler]).fetchall()]
    if islev == "show":
        return [d for d in degerler if d not in (None, "")]
    sayilar = []
    for d in degerler:
        try:
            sayilar.append(float(d))
        except (TypeError, ValueError):
            pass
    if not sayilar:
        return None
    return {"sum": sum(sayilar), "avg": sum(sayilar) / len(sayilar),
            "min": min(sayilar), "max": max(sayilar)}.get(islev)


def _formul_degeri(tanim: dict, deger):
    """Formule giden deger: secenek id'leri -> ad, tarih metinleri -> tarih nesnesi."""
    tip = tanim.get("type")
    if tip in ("select", "status", "multi_select"):
        adlar = {o.get("id"): o.get("value") for o in tanim.get("options") or [] if isinstance(o, dict)}
        if tip == "multi_select":
            return [adlar.get(v, v) for v in (deger if isinstance(deger, list) else [deger] if deger else [])]
        return adlar.get(deger, deger)
    if tip in ("date", "created_time", "last_edited_time", "last_visited_time"):
        return formul.tarih_coz(deger)
    if tip == "place":
        return deger.get("ad") if isinstance(deger, dict) else deger
    if tip == "verification":
        return sorgu.dogrulama_durumu(deger)
    if tip == "button":
        return None
    if tip == "number" and isinstance(deger, str):
        try:
            return float(deger)
        except ValueError:
            return None
    return deger


def _koleksiyon_satirlari(conn, kol, sema: dict, tek_id: str | None = None) -> list[dict]:
    """Koleksiyonun satirlarini, property degerleri hesaplanmis olarak dondurur.
    Gorunum endpoint'i ve CSV disa aktarma ayni fonksiyonu kullanir."""
    # collection_id koleksiyonu barindiran sayfada da dolu; satirlar o sayfanin
    # altindaki bloklardir, sayfanin kendisi haric.
    sql = ("SELECT * FROM block WHERE collection_id = ? AND alive = 1"
           " AND moved_to_trash = 0 AND parent_id = ?")
    parametre = [kol["id"], kol["parent_id"]]
    if tek_id:
        sql += " AND id = ?"
        parametre.append(tek_id)
    else:
        sql += " AND is_template = 0"
    satir_bloklari = conn.execute(sql + " ORDER BY created_time", parametre).fetchall()
    if not satir_bloklari:
        return []
    # unique_id: olusturma sirasina gore numara. Silinen / cope
    # atilan satirlar da sayildigi icin numaralar kaymaz, tekrar kullanilmaz.
    sira_no: dict[str, int] = {}
    if any(isinstance(t, dict) and t.get("type") == "unique_id" for t in sema.values()):
        for i, r in enumerate(conn.execute(
                "SELECT id FROM block WHERE collection_id = ? AND parent_id = ?"
                " ORDER BY created_time, id", (kol["id"], kol["parent_id"])).fetchall(), 1):
            sira_no[r["id"]] = i

    yer = ",".join("?" * len(satir_bloklari))
    idler = [b["id"] for b in satir_bloklari]
    degerler: dict[str, dict] = {}
    for d in conn.execute(
            f"SELECT parent_id, property_short_id, property_value"
            f" FROM block_property_value WHERE parent_id IN ({yer})", idler).fetchall():
        degerler.setdefault(d["parent_id"], {})[d["property_short_id"]] = (
            _coz(d["property_value"], None))

    iliskiler: dict[tuple[str, str], list[str]] = {}
    for r in conn.execute(
            f"SELECT from_block_id, property_short_id, to_block_id"
            f" FROM association_relation WHERE alive = 1 AND from_block_id IN ({yer})",
            idler).fetchall():
        iliskiler.setdefault((r["from_block_id"], r["property_short_id"]), []).append(
            r["to_block_id"])

    ziyaret: dict[str, int] = {}
    if any(isinstance(t, dict) and t.get("type") == "last_visited_time" for t in sema.values()):
        for r in conn.execute(f"SELECT block_id, last_visited FROM page_visit WHERE user_id = ?"
                              f" AND block_id IN ({yer})", [_kullanici_id(), *idler]).fetchall():
            ziyaret[r["block_id"]] = r["last_visited"]

    kapaklar: dict[str, str] = {}
    for r in conn.execute(
            f"SELECT parent_id, format FROM block WHERE type = 'image' AND alive = 1"
            f" AND parent_id IN ({yer}) ORDER BY created_time", idler).fetchall():
        kaynak = _coz(r["format"], {}).get("display_source")
        if kaynak and r["parent_id"] not in kapaklar:
            kapaklar[r["parent_id"]] = kaynak

    satirlar = []
    for b in satir_bloklari:
        blok = _blok(b)
        kayit = dict(degerler.get(b["id"], {}))
        for kisa, tanim in sema.items():
            if not isinstance(tanim, dict):
                continue
            tip = tanim.get("type")
            if tip == "title":
                kayit[kisa] = _baslik(blok)
            elif tip == "relation":
                kayit[kisa] = iliskiler.get((b["id"], kisa), [])
            elif tip == "created_time":
                kayit[kisa] = _iso(b["created_time"])
            elif tip == "last_edited_time":
                kayit[kisa] = _iso(b["last_edited_time"])
            elif tip == "last_visited_time":
                kayit[kisa] = _iso(ziyaret.get(b["id"]))
            elif tip == "created_by":
                kayit[kisa] = b["created_by_id"]
            elif tip == "last_edited_by":
                kayit[kisa] = b["last_edited_by_id"]
            elif tip == "unique_id":
                onek = str(tanim.get("prefix") or "").strip()
                kayit[kisa] = f"{onek}-{sira_no.get(b['id'], 0)}" if onek else sira_no.get(b["id"], 0)
        for kisa, tanim in sema.items():
            if isinstance(tanim, dict) and tanim.get("type") == "rollup":
                kayit[kisa] = _rollup(conn, tanim, iliskiler.get((b["id"], tanim.get("relation")), []))
        ad_ile = {t.get("name", k): _formul_degeri(t, kayit.get(k))
                  for k, t in sema.items() if isinstance(t, dict)}
        for kisa, tanim in sema.items():
            if isinstance(tanim, dict) and tanim.get("type") == "formula":
                try:
                    kayit[kisa] = formul.degerlendir(
                        tanim.get("formula", ""), lambda ad: ad_ile.get(ad), b["id"])
                except formul.FormulHatasi as e:
                    kayit[kisa] = f"#HATA: {e}"
                ad_ile[tanim.get("name", kisa)] = formul.tarih_coz(kayit[kisa])                     if isinstance(kayit[kisa], str) and formul._TARIH_RE.fullmatch(kayit[kisa][:16]) else kayit[kisa]
        satirlar.append({
            "id": b["id"],
            "kapak": blok["format"].get("page_cover") or kapaklar.get(b["id"]),
            "ikon": blok["format"].get("page_icon"),
            "baslik": _baslik(blok),
            "degerler": kayit,
            "olusturma": b["created_time"],
            "hatirlatici": blok["format"].get("hatirlatici") or None,
        })
    return satirlar


@api.get("/collection/<koleksiyon_id>/view/<gorunum_id>")
def koleksiyon_gorunumu(koleksiyon_id: str, gorunum_id: str):
    conn = baglanti()
    kol = conn.execute(
        "SELECT * FROM collection WHERE id = ? AND alive = 1", (koleksiyon_id,)).fetchone()
    if kol is None:
        return jsonify({"hata": "koleksiyon yok"}), 404
    gorunum = conn.execute(
        "SELECT * FROM collection_view WHERE id = ? AND alive = 1", (gorunum_id,)).fetchone()
    if gorunum is None:
        return jsonify({"hata": "görünüm yok"}), 404

    sema = _coz(kol["schema"], {})
    satirlar = _koleksiyon_satirlari(conn, kol, sema)

    gformat = _coz(gorunum["format"], {})
    sonuc = sorgu.calistir(satirlar, _coz(gorunum["query2"], {}),
                           gformat.get("chart", {}) if gorunum["type"] == "chart" else None, sema)
    if gorunum["type"] == "dashboard":
        # gosterge paneli: gorunumun filtresi geneldir, moduller onun ustune kendi filtrelerini ekler
        duz = [s for grp in sonuc["gruplar"] for s in grp["satirlar"]]
        sonuc["pano"] = sorgu.pano(duz, sema, (gformat.get("dashboard") or {}).get("moduller") or [])
    return jsonify({
        "koleksiyon": {
            "id": kol["id"], "name": kol["name"], "icon": kol["icon"],
            "schema": sema, "parent_id": kol["parent_id"], "format": _coz(kol["format"], {}),
        },
        "gorunum": {
            "id": gorunum["id"], "type": gorunum["type"], "name": gorunum["name"],
            "format": _coz(gorunum["format"], {}),
            "query2": _coz(gorunum["query2"], {}),
        },
        "gorunumler": [
            {"id": r["id"], "type": r["type"], "name": r["name"]}
            for r in conn.execute(
                "SELECT id, type, name FROM collection_view"
                " WHERE parent_id = ? AND alive = 1 ORDER BY created_time",
                (gorunum["parent_id"],)).fetchall()
        ],
        **sonuc,
        **({"onizlemeler": _onizlemeler(conn, [s["id"] for grp in sonuc["gruplar"] for s in grp["satirlar"]][:100])}
           if gorunum["type"] == "feed" else {}),
    })


def _onizlemeler(conn, satir_idleri: list[str]) -> dict:
    """Feed gorunumu: her satir sayfasinin ilk bloklarindan kisa metin + ilk resim."""
    sonuc: dict[str, dict] = {}
    for sid in satir_idleri:
        r = conn.execute("SELECT content FROM block WHERE id = ?", (sid,)).fetchone()
        icerik = _coz(r["content"], []) if r else []
        satirlar, resim = [], None
        for cid in icerik[:12]:
            c = conn.execute("SELECT type, properties, format, alive FROM block WHERE id = ?", (cid,)).fetchone()
            if c is None or not c["alive"]:
                continue
            if c["type"] == "image" and not resim:
                resim = _coz(c["format"], {}).get("display_source")
                continue
            metin = "".join(p[0] for p in (_coz(c["properties"], {}).get("title") or []) if p and isinstance(p[0], str))
            if metin.strip():
                onek = {"bulleted_list": "• ", "numbered_list": "• ", "todo": "☐ ", "quote": "│ "}.get(c["type"], "")
                satirlar.append({"tip": c["type"], "metin": onek + metin[:300]})
            if len(satirlar) >= 6:
                break
        sonuc[sid] = {"satirlar": satirlar, "resim": resim}
    return sonuc


@api.get("/senkron/<blok_id>")
def senkron_kullanim(blok_id: str):
    """Senkron blogun (transclusion_container) hangi sayfalarda kullanildigi."""
    conn = baglanti()
    onbellek: dict = {}
    kullanim = []
    kaynak_sayfa = _icindeki_sayfa(conn, blok_id, onbellek)
    for r in conn.execute(
            "SELECT id FROM block WHERE type = 'transclusion_reference' AND alive = 1"
            " AND moved_to_trash = 0 AND format LIKE ?", (f'%"{blok_id}"%',)).fetchall():
        sayfa_id = _icindeki_sayfa(conn, r["id"], onbellek)
        if sayfa_id:
            s = conn.execute("SELECT * FROM block WHERE id = ?", (sayfa_id,)).fetchone()
            kullanim.append({"blok_id": r["id"], "sayfa_id": sayfa_id, "baslik": _baslik(_blok(s)) or "Adsız"})
    kaynak = conn.execute("SELECT * FROM block WHERE id = ?", (kaynak_sayfa,)).fetchone() if kaynak_sayfa else None
    return jsonify({"kaynak_sayfa": kaynak_sayfa, "kaynak_baslik": _baslik(_blok(kaynak)) if kaynak else None,
                    "kullanim": kullanim})


@api.get("/konum-ara")
def konum_ara():
    """Place ozelligi / harita gorunumu: OpenStreetMap Nominatim ile adres arama.
    Yalnizca kullanici arama kutusuna yazip aradiginda cagrilir."""
    import urllib.parse
    import urllib.request
    q = (request.args.get("q") or "").strip()[:200]
    if not q:
        return jsonify([])
    url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(
        {"q": q, "format": "jsonv2", "limit": 6})
    istek_ = urllib.request.Request(url, headers={"User-Agent": f"Potion/{__version__}"})
    try:
        with urllib.request.urlopen(istek_, timeout=8) as y:
            veri = json.loads(y.read().decode("utf-8"))
    except (OSError, ValueError) as e:
        return jsonify({"hata": f"konum servisine ulasilamadi: {e}"}), 502
    return jsonify([{"ad": v.get("display_name", ""), "lat": float(v["lat"]), "lon": float(v["lon"])}
                    for v in veri if "lat" in v and "lon" in v])


@api.post("/formul/dene")
def formul_dene():
    """Formul duzenleyicisinin canli onizlemesi: ilk satirlarda sonucu ya da hatayi dondurur."""
    govde = request.get_json(silent=True) or {}
    kaynak = str(govde.get("formula", ""))[:4000]
    conn = baglanti()
    kol = conn.execute("SELECT * FROM collection WHERE id = ? AND alive = 1",
                       (str(govde.get("kid", "")),)).fetchone()
    if kol is None:
        return jsonify({"hata": "koleksiyon yok"}), 404
    try:
        formul.ayristir(kaynak) if kaynak.strip() else None
    except formul.FormulHatasi as e:
        return jsonify({"hata": str(e), "sonuclar": []})
    sema = dict(_coz(kol["schema"], {}))
    kisa = str(govde.get("kisa") or "__onizleme__")
    eski = sema.get(kisa) if isinstance(sema.get(kisa), dict) else {"name": "Önizleme"}
    sema[kisa] = {**eski, "type": "formula", "formula": kaynak}
    satirlar = _koleksiyon_satirlari(conn, kol, sema)[:5]
    return jsonify({"hata": None, "sonuclar": [
        {"baslik": s["baslik"] or "Adsız", "deger": s["degerler"].get(kisa)} for s in satirlar]})


@api.get("/formul/fonksiyonlar")
def formul_fonksiyonlari():
    return jsonify(formul.FONKSIYON_ADLARI)


@api.post("/masaustu/one-gel")
def masaustu_one_gel():
    """Ikinci acilan ornek bu ornegin penceresini one getirir."""
    beklenen = current_app.config.get("ORNEK_BELIRTECI")
    if not beklenen or request.headers.get("X-Ornek-Belirteci") != beklenen:
        abort(403)
    sayfa = (request.get_json(silent=True) or {}).get("sayfa")
    sayfa = sayfa if isinstance(sayfa, str) and masaustu._SAYFA_RE.match(sayfa) else None
    if masaustu.pencere_one_getir:
        masaustu.pencere_one_getir(sayfa)
    return jsonify({"tamam": True})


@api.get("/masaustu")
def masaustu_durumu():
    return jsonify({
        "windows": masaustu.windows_mu(),
        "exe": masaustu.exe_yolu() is not None,
        "baslangicta_ac": masaustu.baslangicta_ac_durumu(),
        "protokol": masaustu.protokol_kayitli_mi(),
        "protokol_adi": masaustu.PROTOKOL,
    })


@api.post("/masaustu")
def masaustu_ayarla():
    govde = request.get_json(silent=True) or {}
    try:
        if "baslangicta_ac" in govde:
            masaustu.baslangicta_ac(bool(govde["baslangicta_ac"]))
        if "protokol" in govde:
            masaustu.protokol_kaydet(bool(govde["protokol"]))
    except (RuntimeError, OSError) as e:
        return jsonify({"hata": str(e)}), 400
    return masaustu_durumu()


@api.get("/koleksiyonlar")
def koleksiyon_listesi():
    conn = baglanti()
    satirlar = conn.execute(
        "SELECT c.id, c.name, c.icon, c.schema, c.parent_id FROM collection c"
        " JOIN block b ON b.id = c.parent_id"
        " WHERE c.alive = 1 AND b.alive = 1 AND b.moved_to_trash = 0"
        " ORDER BY c.created_time").fetchall()
    return jsonify([{"id": r["id"], "name": r["name"] or "Adsız", "icon": r["icon"],
                     "schema": _coz(r["schema"], {}), "parent_id": r["parent_id"]}
                    for r in satirlar])


# arama

ZAMAN_ARALIKLARI = {"today": 1, "the_past_week": 7, "the_past_month": 31, "the_past_year": 366}
SIRALAMALAR = {
    "alaka": "rank", "yeni": "b.last_edited_time DESC", "eski": "b.last_edited_time ASC",
    "olusturma": "b.created_time DESC",
}


def _aralik_esigi(ad: str | None) -> int | None:
    """'the_past_week' gibi bir adi milisaniye esigine cevirir; 'today' gunun basidir."""
    if ad not in ZAMAN_ARALIKLARI:
        return None
    if ad == "today":
        g = time.localtime()
        return int(time.mktime((g.tm_year, g.tm_mon, g.tm_mday, 0, 0, 0, 0, 0, -1)) * 1000)
    return db.simdi() - ZAMAN_ARALIKLARI[ad] * 86400000


@api.get("/ara")
def ara():
    """Tam metin arama. Filtreler: ata sayfa, olusturan, olusturma / duzenleme tarihi,
    yalniz basliklar, cop ve siralama (sira)."""
    a = request.args
    sorgu_metni = (a.get("q") or "").strip()
    tip_suzgec = a.get("tip")
    sadece_baslik = a.get("baslik") == "1"
    cop = a.get("cop") == "1"
    ata = a.get("ata") or None
    kim = a.get("kim") or None
    olusturma = _aralik_esigi(a.get("olusturma"))
    duzenleme = _aralik_esigi(a.get("duzenleme"))
    sira = a.get("sira") if a.get("sira") in SIRALAMALAR else "alaka"
    filtre_var = any([sadece_baslik, cop, ata, kim, olusturma, duzenleme])
    if not sorgu_metni and not filtre_var:
        return jsonify([])

    kosul = ["b.alive = 1", "b.moved_to_trash = ?"]
    parametre: list = [1 if cop else 0]
    if tip_suzgec:
        kosul.append("b.type = ?"); parametre.append(tip_suzgec)
    if sadece_baslik or not sorgu_metni:
        kosul.append("b.type IN ('page', 'collection_view_page') AND b.is_template = 0")
    if kim:
        kosul.append("b.created_by_id = ?"); parametre.append(kim)
    if olusturma:
        kosul.append("b.created_time >= ?"); parametre.append(olusturma)
    if duzenleme:
        kosul.append("b.last_edited_time >= ?"); parametre.append(duzenleme)
    conn = baglanti()
    try:
        if sorgu_metni:
            satirlar = conn.execute(
                "SELECT f.block_id, b.type, b.parent_id, b.properties, b.format, b.last_edited_time,"
                " snippet(block_fts, 2, '<mark>', '</mark>', '...', 14) AS parca, rank"
                " FROM block_fts f JOIN block b ON b.id = f.block_id"
                f" WHERE block_fts MATCH ? AND {' AND '.join(kosul)}"
                f" ORDER BY {SIRALAMALAR[sira]} LIMIT 200",
                (_fts_sorgu(sorgu_metni), *parametre)).fetchall()
        else:
            satirlar = conn.execute(
                "SELECT b.id AS block_id, b.type, b.parent_id, b.properties, b.format, b.last_edited_time,"
                " '' AS parca FROM block b"
                f" WHERE {' AND '.join(kosul)}"
                f" ORDER BY {SIRALAMALAR[sira] if sira != 'alaka' else 'b.last_edited_time DESC'} LIMIT 200",
                parametre).fetchall()
    except sqlite3.Error as e:
        return jsonify({"hata": f"arama: {e}"}), 500
    sonuc, onbellek = [], {}
    for s in satirlar:
        sayfa_id = _icindeki_sayfa(conn, s["block_id"], onbellek, cop=cop)
        if sayfa_id is None:          # bir atasi copte
            continue
        if ata and ata not in _atalar(conn, s["block_id"], onbellek):
            continue
        d = _blok(s)
        sayfa = onbellek.get(("satir", sayfa_id))
        sonuc.append({
            "id": s["block_id"], "tip": s["type"], "parent_id": s["parent_id"],
            "sayfa_id": sayfa_id,
            "sayfa_baslik": (_baslik(_blok(sayfa)) if sayfa else "") or "Adsız",
            "parca": s["parca"], "baslik": _baslik(d) or "Adsız",
            "ikon": d["format"].get("page_icon"), "duzenleme": s["last_edited_time"],
        })
        if len(sonuc) >= 50:
            break
    return jsonify(sonuc)


@api.get("/ara/kisiler")
def arama_kisileri():
    """Arama penceresindeki "Olusturan" filtresi icin: sayfa olusturmus kullanicilar."""
    conn = baglanti()
    idler = [r[0] for r in conn.execute(
        "SELECT DISTINCT created_by_id FROM block WHERE alive = 1 AND created_by_id IS NOT NULL"
        " AND type IN ('page', 'collection_view_page') LIMIT 100").fetchall()]
    return jsonify([{"id": i, "ad": _kullanici_adi(i)} for i in idler])


def _atalar(conn, blok_id: str, onbellek: dict) -> list[str]:
    """Blogun kendisi dahil ust zinciri (en fazla 30 adim)."""
    zincir, gecerli = [], blok_id
    while gecerli and len(zincir) < 30:
        zincir.append(gecerli)
        anahtar = ("satir", gecerli)
        if anahtar not in onbellek:
            onbellek[anahtar] = conn.execute(
                "SELECT id, type, properties, format, parent_id, parent_table,"
                " alive, moved_to_trash FROM block WHERE id = ?", (gecerli,)).fetchone()
        r = onbellek[anahtar]
        if r is None or r["parent_table"] != "block":
            break
        gecerli = r["parent_id"]
    return zincir


SAYFA_TIPLERI = ("page", "collection_view_page")


def _icindeki_sayfa(conn, blok_id: str, onbellek: dict, cop: bool = False):
    """Blogu iceren en yakin sayfayi bulur. Yol uzerinde copteki ya da
    silinmis bir blok varsa None doner (cop aramasinda copteki bloklar gecerli)."""
    gecerli, kalkan = blok_id, 0
    while gecerli and kalkan < 20:
        anahtar = ("satir", gecerli)
        if anahtar not in onbellek:
            onbellek[anahtar] = conn.execute(
                "SELECT id, type, properties, format, parent_id, parent_table,"
                " alive, moved_to_trash FROM block WHERE id = ?", (gecerli,)).fetchone()
        r = onbellek[anahtar]
        if r is None or not r["alive"] or (r["moved_to_trash"] and not cop):
            return None
        if r["type"] in SAYFA_TIPLERI:
            return r["id"]
        if r["parent_table"] == "space":
            return r["id"]
        gecerli, kalkan = r["parent_id"], kalkan + 1
    return None


def _fts_sorgu(ham: str) -> str:
    """Kullanici girdisini FTS5 sozdizimine sokmadan prefix aramasi olarak kacirir."""
    temiz = "".join(c if c.isalnum() or c.isspace() else " " for c in ham)
    kelimeler = [k for k in temiz.split() if k][:8]
    if not kelimeler:
        return '""'
    return " ".join(f'"{k}"*' for k in kelimeler)


# favori / cop

@api.post("/favori/<blok_id>")
def favori_degistir(blok_id: str):
    conn = baglanti()
    blok = conn.execute(
        "SELECT space_id FROM block WHERE id = ?", (blok_id,)).fetchone()
    if blok is None:
        return jsonify({"hata": "blok yok"}), 404
    var = conn.execute("SELECT id FROM follow WHERE user_id = ? AND block_id = ?",
                       (KULLANICI, blok_id)).fetchone()
    with conn:
        if var:
            conn.execute("DELETE FROM follow WHERE id = ?", (var["id"],))
        else:
            conn.execute(
                "INSERT INTO follow(id, space_id, user_id, block_id, created_time)"
                " VALUES(?,?,?,?,?)",
                (db.yeni_id(), blok["space_id"], KULLANICI, blok_id, db.simdi()))
    return jsonify({"favori": var is None})


@api.get("/cop")
def cop_listesi():
    satirlar = baglanti().execute(
        "SELECT id, type, properties, format, trashed_time, parent_id, parent_table FROM block"
        " WHERE moved_to_trash = 1 AND alive = 1 ORDER BY trashed_time DESC LIMIT 100"
    ).fetchall()
    return jsonify([{"id": s["id"], "tip": s["type"],
                     "baslik": _baslik(_blok(s)) or "Adsız",
                     "ikon": _blok(s)["format"].get("page_icon"),
                     "silinme": s["trashed_time"],
                     "parent_id": s["parent_id"], "parent_table": s["parent_table"]}
                    for s in satirlar])


@api.delete("/cop/<blok_id>")
def kalici_sil(blok_id: str):
    conn = baglanti()
    with conn:
        alt = conn.execute(
            "WITH RECURSIVE agac(id) AS (SELECT id FROM block WHERE id = ?"
            " UNION ALL SELECT b.id FROM block b JOIN agac a ON b.parent_id = a.id)"
            " SELECT id FROM agac", (blok_id,)).fetchall()
        for r in alt:
            conn.execute("DELETE FROM block_fts WHERE block_id = ?", (r["id"],))
            conn.execute("DELETE FROM block_property_value WHERE parent_id = ?", (r["id"],))
            conn.execute("DELETE FROM block WHERE id = ?", (r["id"],))
    return jsonify({"ok": True, "silinen": len(alt)})


# yorum

@api.get("/yorum/<blok_id>")
def yorumlar(blok_id: str):
    conn = baglanti()
    tartismalar = conn.execute(
        "SELECT * FROM discussion WHERE parent_id = ? AND alive = 1"
        " ORDER BY created_time", (blok_id,)).fetchall()
    sonuc = []
    for t in tartismalar:
        yorum_satirlari = conn.execute(
            "SELECT * FROM comment WHERE parent_id = ? AND alive = 1"
            " ORDER BY created_time", (t["id"],)).fetchall()
        yorum_listesi = []
        for y in yorum_satirlari:
            tepkiler = conn.execute(
                "SELECT emoji, COUNT(*) n FROM reaction WHERE parent_id = ?"
                " GROUP BY emoji", (y["id"],)).fetchall()
            yorum_listesi.append({
                "id": y["id"], "metin": _coz(y["text"], []),
                "yazan": y["created_by_id"], "zaman": y["created_time"],
                "tepkiler": {r["emoji"]: r["n"] for r in tepkiler},
            })
        sonuc.append({
            "id": t["id"], "cozuldu": bool(t["resolved"]),
            "baglam": t["context"], "yorumlar": yorum_listesi,
        })
    return jsonify(sonuc)


@api.post("/tepki/<yorum_id>")
def tepki(yorum_id: str):
    govde = request.get_json(silent=True) or {}
    emoji = (govde.get("emoji") or "").strip()[:8]
    if not emoji:
        return jsonify({"hata": "emoji gerekli"}), 400
    conn = baglanti()
    y = conn.execute("SELECT space_id FROM comment WHERE id = ?", (yorum_id,)).fetchone()
    if y is None:
        return jsonify({"hata": "yorum yok"}), 404
    var = conn.execute(
        "SELECT id FROM reaction WHERE parent_id = ? AND emoji = ? AND user_id = ?",
        (yorum_id, emoji, KULLANICI)).fetchone()
    with conn:
        if var:
            conn.execute("DELETE FROM reaction WHERE id = ?", (var["id"],))
        else:
            conn.execute(
                "INSERT INTO reaction(id, space_id, parent_id, emoji, user_id,"
                " created_time) VALUES(?,?,?,?,?,?)",
                (db.yeni_id(), y["space_id"], yorum_id, emoji, KULLANICI, db.simdi()))
    return jsonify({"eklendi": var is None})


# disa aktarma

def _markdown(conn, blok_id: str, derinlik=0) -> str:
    b = conn.execute(
        "SELECT * FROM block WHERE id = ? AND alive = 1 AND moved_to_trash = 0",
        (blok_id,)).fetchone()
    if b is None or derinlik > 12:
        return ""
    d = _blok(b)
    metin = _baslik(d)
    girinti = "  " * max(0, derinlik - 1)
    tip = d["type"]
    satir = {
        "page": f"# {metin}", "heading1": f"# {metin}", "heading2": f"## {metin}",
        "heading3": f"### {metin}", "heading4": f"#### {metin}", "bulleted_list": f"{girinti}- {metin}",
        "numbered_list": f"{girinti}1. {metin}",
        "todo": f"{girinti}- [{'x' if d['format'].get('checked') else ' '}] {metin}",
        "quote": f"> {metin}", "divider": "---",
        "code": f"```{d['format'].get('code_language', '')}\n{metin}\n```",
        "callout": f"> {d['format'].get('page_icon', '')} {metin}",
        "equation": f"$$\n{metin}\n$$",
        "toggle": f"{girinti}- {metin}",
        "alias": f"[↗ Sayfaya baglanti](potion://{(d['format'].get('alias_pointer') or {}).get('id', '')})",
        "drawing": f"[Çizim: {len((d['format'].get('cizim') or {}).get('cizgiler', []))} çizgi]",
    }.get(tip, metin)

    parcalar = [satir] if satir.strip() else []
    for cid in d["content"]:
        alt = _markdown(conn, cid, derinlik + 1)
        if alt:
            parcalar.append(alt)
    return "\n\n".join(parcalar) if tip in ("page",) else "\n".join(parcalar)


@api.get("/disa-aktar/<blok_id>.md")
def disa_aktar_md(blok_id: str):
    icerik = _markdown(baglanti(), blok_id)
    return Response(icerik, mimetype="text/markdown; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{blok_id}.md"'})


# Istemcide uretilen dosyalar (HTML disa aktarma) icin kisa omurlu indirme deposu.
# Masaustu penceresi blob: indirmesini her zaman desteklemedigi icin dosya sunucudan indirilir.
_GECICI: dict[str, tuple[float, str, bytes]] = {}
_GECICI_KILIT = threading.Lock()
GECICI_OMUR = 300
GECICI_AZAMI = 32 * 1024 * 1024


@api.post("/disa-aktar/gecici")
def gecici_dosya_yukle():
    govde = request.get_json(silent=True) or {}
    icerik = govde.get("icerik")
    if not isinstance(icerik, str) or not icerik:
        return jsonify({"hata": "içerik gerekli"}), 400
    veri = icerik.encode("utf-8")
    if len(veri) > GECICI_AZAMI:
        return jsonify({"hata": "dosya çok büyük"}), 413
    ad = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "_", str(govde.get("ad") or "disa-aktarma.html")).strip(" .")[:100] or "disa-aktarma.html"
    if not ad.lower().endswith((".html", ".htm")):
        ad += ".html"
    anahtar = db.yeni_id()
    simdi = time.time()
    with _GECICI_KILIT:
        for k in [k for k, (t, _, _) in _GECICI.items() if simdi - t > GECICI_OMUR]:
            del _GECICI[k]
        while len(_GECICI) >= 20:   # en fazla 20 bekleyen dosya; en eskisi atilir
            del _GECICI[min(_GECICI, key=lambda k: _GECICI[k][0])]
        _GECICI[anahtar] = (simdi, ad, veri)
    return jsonify({"url": f"/api/disa-aktar/gecici/{anahtar}"})


@api.get("/disa-aktar/gecici/<anahtar>")
def gecici_dosya_indir(anahtar: str):
    with _GECICI_KILIT:
        kayit = _GECICI.pop(anahtar, None)
    if kayit is None or time.time() - kayit[0] > GECICI_OMUR:
        abort(404)
    from urllib.parse import quote
    return Response(kayit[2], mimetype="text/html; charset=utf-8",
                    headers={"Content-Disposition": f"attachment; filename=\"disa-aktarma.html\"; filename*=UTF-8''{quote(kayit[1])}",
                             "X-Content-Type-Options": "nosniff"})


@api.post("/onizleme")
def yer_imi_onizleme():
    """Yer imi icin baslik, aciklama, kapak ve simge getirir."""
    url = (request.get_json(silent=True) or {}).get("url")
    if not isinstance(url, str) or not url.strip():
        return jsonify({"hata": "url gerekli"}), 400
    try:
        return jsonify(onizleme.onizle(url))
    except onizleme.OnizlemeHatasi as e:
        return jsonify({"hata": str(e)}), 422


@api.get("/disa-aktar/<space_id>.zip")
def disa_aktar_zip(space_id: str):
    conn = baglanti()
    s = conn.execute("SELECT pages FROM space WHERE id = ?", (space_id,)).fetchone()
    if s is None:
        return jsonify({"hata": "space yok"}), 404
    tampon = io.BytesIO()
    with zipfile.ZipFile(tampon, "w", zipfile.ZIP_DEFLATED) as z:
        for pid in _coz(s["pages"], []):
            b = conn.execute("SELECT properties FROM block WHERE id = ?", (pid,)).fetchone()
            if b is None:
                continue
            ad = (_baslik(_blok(b)) or pid)[:60]
            ad = "".join(c for c in ad if c.isalnum() or c in " -_") or pid
            z.writestr(f"{ad}.md", _markdown(conn, pid))
    tampon.seek(0)
    return Response(tampon.read(), mimetype="application/zip",
                    headers={"Content-Disposition": 'attachment; filename="calisma-alani.zip"'})


@api.get("/disa-aktar/collection/<koleksiyon_id>.csv")
def disa_aktar_csv(koleksiyon_id: str):
    import csv
    conn = baglanti()
    kol = conn.execute("SELECT * FROM collection WHERE id = ?", (koleksiyon_id,)).fetchone()
    if kol is None:
        return jsonify({"hata": "koleksiyon yok"}), 404
    sema = _coz(kol["schema"], {})
    sirali = list(sema.items())
    cikti = io.StringIO()
    yazici = csv.writer(cikti)
    yazici.writerow([t.get("name", k) for k, t in sirali])

    for satir in _koleksiyon_satirlari(conn, kol, sema):
        hucreler = []
        for k, _t in sirali:
            v = satir["degerler"].get(k)
            if isinstance(v, list):
                hucreler.append(", ".join(map(str, v)))
            elif isinstance(v, float) and v.is_integer():
                hucreler.append(str(int(v)))
            else:
                hucreler.append("" if v is None else str(v))
        yazici.writerow(hucreler)
    return Response(cikti.getvalue(), mimetype="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{koleksiyon_id}.csv"'})



# sayfa listesi / baglantilar

@api.get("/sayfalar")
def sayfa_listesi():
    """Iliski ve @bahsetme seciciler icin duz sayfa listesi."""
    q = (request.args.get("q") or "").strip().lower()
    satirlar = baglanti().execute(
        "SELECT id, type, properties, format, collection_id, parent_id FROM block"
        " WHERE alive = 1 AND moved_to_trash = 0"
        " AND type IN ('page', 'collection_view_page')"
        " ORDER BY last_edited_time DESC LIMIT 500").fetchall()
    sonuc = []
    for r in satirlar:
        d = _blok(r)
        baslik = _baslik(d) or "Adsız"
        if q and q not in baslik.lower():
            continue
        sonuc.append({"id": r["id"], "baslik": baslik, "ikon": d["format"].get("page_icon"),
                      "koleksiyon": r["collection_id"] if r["type"] == "page" else None})
    return jsonify(sonuc[:80])


@api.get("/geri-baglantilar/<blok_id>")
def geri_baglantilar(blok_id: str):
    """Bu sayfayi @bahseden bloklar. Bahsetme bicimi: ["\u2023", [["p", "<id>"]]]"""
    conn = baglanti()
    satirlar = conn.execute(
        "SELECT id FROM block WHERE alive = 1 AND moved_to_trash = 0"
        " AND id != ? AND instr(properties, ?) > 0 LIMIT 100",
        (blok_id, blok_id)).fetchall()
    sonuc, onbellek, gorulen = [], {}, set()
    for r in satirlar:
        sayfa_id = _icindeki_sayfa(conn, r["id"], onbellek)
        if not sayfa_id or sayfa_id == blok_id or sayfa_id in gorulen:
            continue
        gorulen.add(sayfa_id)
        sayfa = onbellek.get(("satir", sayfa_id))
        sonuc.append({"id": sayfa_id,
                      "baslik": (_baslik(_blok(sayfa)) if sayfa else "") or "Adsız",
                      "ikon": _blok(sayfa)["format"].get("page_icon") if sayfa else None})
    return jsonify(sonuc)


@api.get("/bildirim")
def bildirimler():
    """Gelen kutusu: istegi yapan kullanicinin bildirimleri (yerel pencere ya da agdaki kisi)."""
    satirlar = baglanti().execute(
        "SELECT * FROM notification WHERE user_id = ? ORDER BY created_time DESC LIMIT 80",
        (_kullanici_id(),)).fetchall()
    return jsonify([{"id": r["id"], "tip": r["type"], "veri": _coz(r["payload"], {}),
                     "okundu": bool(r["read"]), "zaman": r["created_time"]} for r in satirlar])


@api.post("/bildirim/okundu")
def bildirim_okundu():
    """Govdede id varsa yalniz o bildirim, yoksa hepsi okundu olur."""
    bid = (request.get_json(silent=True) or {}).get("id")
    with baglanti() as conn:
        if isinstance(bid, str) and bid:
            conn.execute("UPDATE notification SET read = 1 WHERE user_id = ? AND id = ?", (_kullanici_id(), bid))
        else:
            conn.execute("UPDATE notification SET read = 1 WHERE user_id = ?", (_kullanici_id(),))
    return jsonify({"ok": True})


@api.get("/kisiler")
def kisi_listesi():
    """@bahsetme menusu icin kisiler. Yerel pencere adini burada kaydeder
    (kisi ozelligine yazilan adla eslesince bildirim bu bilgisayara duser)."""
    conn = baglanti()
    if _yerel_istek():
        bildirim.yerel_ad_kaydet(conn, _kim()[1])
    cevrimici = [v.get("ad") for v in canli.merkez.varliklar()]
    return jsonify(bildirim.kisiler(conn, cevrimici))


# dosya

IZINLI_UZANTILAR = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg",
    ".mp4", ".webm", ".mov", ".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac",
    ".pdf", ".txt", ".md", ".csv", ".zip", ".docx", ".xlsx", ".pptx",
}
AZAMI_BOYUT = 50 * 1024 * 1024


def dosya_klasoru() -> str:
    k = os.path.join(os.path.dirname(db.veri_yolu()), "dosyalar")
    os.makedirs(k, exist_ok=True)
    return k


@api.post("/yukle")
def dosya_yukle():
    f = request.files.get("dosya")
    if f is None or not f.filename:
        return jsonify({"hata": "dosya yok"}), 400
    uzanti = os.path.splitext(f.filename)[1].lower()
    if uzanti not in IZINLI_UZANTILAR:
        return jsonify({"hata": f"{uzanti} uzantisina izin yok"}), 400
    veri = f.read(AZAMI_BOYUT + 1)
    if len(veri) > AZAMI_BOYUT:
        return jsonify({"hata": "dosya 50 MB'tan büyük"}), 400
    ad = db.yeni_id() + uzanti
    with open(os.path.join(dosya_klasoru(), ad), "wb") as cikti:
        cikti.write(veri)
    return jsonify({"url": f"/dosya/{ad}", "ad": f.filename, "boyut": len(veri)})


# uygulama

# satir sablonlari
@api.get("/koleksiyon/<koleksiyon_id>/sablonlar")
def sablon_listesi(koleksiyon_id: str):
    conn = baglanti()
    kol = conn.execute("SELECT * FROM collection WHERE id = ? AND alive = 1", (koleksiyon_id,)).fetchone()
    if kol is None:
        return jsonify({"hata": "koleksiyon yok"}), 404
    return jsonify({"sablonlar": sablon.listele(conn, kol),
                    "varsayilan": _coz(kol["format"], {}).get("varsayilan_sablon")})


@api.post("/koleksiyon/<koleksiyon_id>/sablondan")
def sablondan_olustur(koleksiyon_id: str):
    conn = baglanti()
    sid = (request.get_json(silent=True) or {}).get("sablon")
    if not isinstance(sid, str):
        return jsonify({"hata": "sablon gerekli"}), 400
    r = conn.execute("SELECT collection_id FROM block WHERE id = ? AND is_template = 1", (sid,)).fetchone()
    if r is None or r["collection_id"] != koleksiyon_id:
        return jsonify({"hata": "şablon bu veritabanına ait değil"}), 404
    try:
        yeni, islemler = sablon.sablondan_ops(conn, sid)
        sonuc = ops.uygula(conn, islemler, user_id=_kullanici_id(), aciklama="şablondan")
    except ops.OperationHatasi as e:
        return jsonify({"hata": str(e)}), 400
    _degisiklik_yayinla(conn, sonuc.get("etkilenen", []), sonuc.get("transaction_id"))
    return jsonify({"id": yeni, "transaction_id": sonuc["transaction_id"]})


_TEKRAR_IS_PARCACIGI = None


def _sablon_tekrar_dongusu() -> None:
    """Tekrarlayan şablonlar: dakikada bir zamanı geleni oluşturur."""
    time.sleep(3)
    while True:
        try:
            conn = db.baglan()
            try:
                for s in sablon.tekrar_kontrol(conn):
                    _degisiklik_yayinla(conn, s.get("etkilenen", []), s.get("transaction_id"),
                                        ("sablon", "Tekrarlayan şablon"))
                    masaustu.gunluk.info("tekrarlayan şablondan satır: %s", s.get("yeni"))
            finally:
                conn.close()
        except Exception:   # dongu olmemeli
            masaustu.gunluk.exception("tekrarlayan şablon kontrolü")
        time.sleep(60)


def _hatirlatici_dongusu() -> None:
    """Hatirlaticilar: 20 sn'de bir zamani geleni gelen kutusuna yazar
    ve acik pencerelere duyurur."""
    time.sleep(2)
    while True:
        try:
            conn = db.baglan()
            try:
                tetiklenen = bildirim.hatirlatici_kontrol(conn)
            finally:
                conn.close()
            if tetiklenen:
                canli.merkez.yayinla({"tur": "degisti", "istemci": "hatirlatici", "kim": "Hatırlatıcı",
                                      "bloklar": [], "sayfalar": [], "koleksiyonlar": [], "gorunumler": [],
                                      "agac": False, "bildirim": True, "hatirlatici": tetiklenen})
        except Exception:   # dongu olmemeli
            masaustu.gunluk.exception("hatırlatıcı kontrolü")
        time.sleep(20)


# zaman makinesi
@api.get("/surumler/<blok_id>")
def surum_listesi(blok_id: str):
    return jsonify(surum.surumler(baglanti(), blok_id))


@api.get("/surum/<blok_id>/<tx_id>")
def surum_goster(blok_id: str, tx_id: str):
    try:
        return jsonify(surum.an_durumu(baglanti(), blok_id, tx_id))
    except KeyError as e:
        return jsonify({"hata": e.args[0]}), 404


@api.post("/surum/<blok_id>/geri-yukle")
def surum_geri_yukle(blok_id: str):
    conn = baglanti()
    tx_id = (request.get_json(silent=True) or {}).get("tx")
    if not isinstance(tx_id, str):
        return jsonify({"hata": "tx gerekli"}), 400
    try:
        islemler = surum.geri_yukleme_ops(conn, blok_id, tx_id)
    except KeyError as e:
        return jsonify({"hata": e.args[0]}), 404
    if not islemler:
        return jsonify({"degisen": 0})
    try:
        sonuc = ops.uygula(conn, islemler, user_id=_kullanici_id(), aciklama="surum:" + tx_id)
    except ops.OperationHatasi as e:
        return jsonify({"hata": str(e)}), 400
    _degisiklik_yayinla(conn, sonuc.get("etkilenen", []), sonuc.get("transaction_id"))
    return jsonify({"degisen": len(islemler), "transaction_id": sonuc["transaction_id"]})


def uygulama_olustur() -> Flask:
    global _TEKRAR_IS_PARCACIGI
    uyg = Flask(__name__, static_folder=None)
    if _TEKRAR_IS_PARCACIGI is None:
        _TEKRAR_IS_PARCACIGI = threading.Thread(target=_sablon_tekrar_dongusu, name="sablon-tekrar", daemon=True)
        _TEKRAR_IS_PARCACIGI.start()
        threading.Thread(target=_hatirlatici_dongusu, name="hatirlatici", daemon=True).start()
    uyg.json.sort_keys = False   # sema sirasi korunmali (sutun sirasi)
    uyg.register_blueprint(api)

    masaustu.gunluk_kur()

    @uyg.before_request
    def ag_erisimi():
        """Yerel ag paylasimi: 127.0.0.1 disindan gelen her istek davet kodu ister.
        Masaustu ve paylasim ayarlari yalnizca bu bilgisayardan degistirilebilir."""
        if request.remote_addr in ("127.0.0.1", "::1"):
            return None
        davet = uyg.config.get("DAVET")
        if not davet:
            abort(403)
        verilen = request.args.get("davet")
        if request.path == "/" and verilen and hmac.compare_digest(verilen, davet):
            y = redirect("/")
            y.set_cookie("pn_davet", davet, httponly=True, samesite="Strict")
            return y
        if not hmac.compare_digest(request.cookies.get("pn_davet", ""), davet):
            return Response("Bu çalışma alanına girmek için davet bağlantısı gerekli.", 403,
                            mimetype="text/plain; charset=utf-8")
        if request.path.startswith(("/api/masaustu", "/api/ortak")):
            abort(403)
        return None

    @uyg.get("/")
    def kok():
        return send_from_directory(WEB, "index.html")

    @uyg.get("/dosya/<ad>")
    def yuklenen_dosya(ad: str):
        if not re.fullmatch(r"[0-9a-f-]{36}\.[a-z0-9]{1,5}", ad):
            abort(404)
        return send_from_directory(dosya_klasoru(), ad)

    @uyg.get("/<path:dosya>")
    def varlik(dosya: str):
        return send_from_directory(WEB, dosya)

    @uyg.teardown_appcontext
    def kapat(_hata):
        conn = g.pop("conn", None)
        if conn is not None:
            conn.close()

    with uyg.app_context():
        conn = db.baglan()
        db.kur(conn)
        from .tohum import ilk_veri
        ilk_veri(conn)
        db.fts_onar(conn)
        conn.close()
    return uyg


# grafik gorunumu
_UUID_RE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


@api.get("/graf")
def graf():
    """Sayfalar dugum; baglantilar (@bahsetme, sayfa linki), alt sayfa ve iliski ozellikleri kenar."""
    conn = baglanti()
    satir_dahil = request.args.get("satirlar") == "1"
    dugumler: dict[str, dict] = {}
    for r in conn.execute("SELECT * FROM block WHERE alive = 1 AND moved_to_trash = 0 AND is_template = 0"
                          " AND type IN ('page', 'collection_view_page')").fetchall():
        satir = r["type"] == "page" and bool(r["collection_id"])
        if satir and not satir_dahil:
            continue
        b = _blok(r)
        dugumler[r["id"]] = {"id": r["id"], "baslik": _baslik(b) or "Adsız", "ikon": b["format"].get("page_icon"),
                             "tur": "satir" if satir else "db" if r["type"] == "collection_view_page" else "sayfa",
                             "derece": 0}
    onbellek: dict = {}
    kenarlar: dict[tuple, str] = {}

    def ekle(a, b, tur):
        if a and b and a != b and a in dugumler and b in dugumler:
            anahtar = (a, b) if a < b else (b, a)
            if anahtar not in kenarlar or tur == "baglanti":
                kenarlar[anahtar] = tur

    for kid in list(dugumler):
        r = onbellek.get(("satir", kid)) or conn.execute("SELECT parent_id, parent_table FROM block WHERE id = ?", (kid,)).fetchone()
        if r and r["parent_table"] == "block":
            ekle(_icindeki_sayfa(conn, r["parent_id"], onbellek), kid, "ebeveyn")
    for r in conn.execute("SELECT id, properties, format FROM block WHERE alive = 1 AND moved_to_trash = 0").fetchall():
        bulunan = {u for u in _UUID_RE.findall((r["properties"] or "") + (r["format"] or "")) if u in dugumler and u != r["id"]}
        if bulunan:
            kaynak = _icindeki_sayfa(conn, r["id"], onbellek)
            for u in bulunan:
                ekle(kaynak, u, "baglanti")
    for r in conn.execute("SELECT from_block_id, to_block_id FROM association_relation WHERE alive = 1").fetchall():
        ekle(r["from_block_id"], r["to_block_id"], "iliski")
    for (a, b) in kenarlar:
        dugumler[a]["derece"] += 1
        dugumler[b]["derece"] += 1
    return jsonify({"dugumler": list(dugumler.values()),
                    "kenarlar": [{"a": a, "b": b, "tur": t} for (a, b), t in kenarlar.items()]})


# sayfa analizi
def _alt_bloklar(conn, kok_id: str, sinir: int = 3000) -> set[str]:
    gorulen, yigin = {kok_id}, [kok_id]
    while yigin and len(gorulen) < sinir:
        r = conn.execute("SELECT content FROM block WHERE id = ?", (yigin.pop(),)).fetchone()
        for c in (_coz(r["content"], []) if r else []):
            if c not in gorulen:
                gorulen.add(c)
                yigin.append(c)
    return gorulen


def _kullanici_adi(uid: str | None) -> str:
    if not uid or uid == KULLANICI:
        return "Ben (bu bilgisayar)"
    if uid == otomasyon.OTOMASYON_KULLANICI:
        return "⚡ Otomasyon"
    if uid == "sablon-tekrar":
        return "🔁 Tekrarlayan şablon"
    return uid[3:] if uid.startswith("ag:") else uid


@api.get("/analiz/<blok_id>")
def sayfa_analizi(blok_id: str):
    conn = baglanti()
    kok = conn.execute("SELECT * FROM block WHERE id = ?", (blok_id,)).fetchone()
    if kok is None:
        return jsonify({"hata": "sayfa yok"}), 404
    gun_ms = 86_400_000
    simdi = db.simdi()
    bas = simdi - 29 * gun_ms
    gunluk: dict[str, int] = {}
    kisiler = set()
    toplam = 0
    for r in conn.execute("SELECT user_id, zaman FROM page_view_log WHERE block_id = ?", (blok_id,)).fetchall():
        toplam += 1
        kisiler.add(r["user_id"])
        if r["zaman"] >= bas:
            from datetime import datetime
            g = datetime.fromtimestamp(r["zaman"] / 1000).strftime("%Y-%m-%d")
            gunluk[g] = gunluk.get(g, 0) + 1
    eski = conn.execute("SELECT COALESCE(SUM(visit_count), 0) AS n FROM page_visit WHERE block_id = ?", (blok_id,)).fetchone()["n"]
    ids = _alt_bloklar(conn, blok_id)
    duzenleyen: dict[str, dict] = {}
    duzenleme = 0
    for r in conn.execute("SELECT user_id, timestamp, operations FROM transaction_log ORDER BY timestamp DESC LIMIT 5000").fetchall():
        if not ids.intersection(_UUID_RE.findall(r["operations"] or "")):
            continue
        duzenleme += 1
        d = duzenleyen.setdefault(r["user_id"] or "", {"kullanici": _kullanici_adi(r["user_id"]), "adet": 0, "son": r["timestamp"]})
        d["adet"] += 1
    from datetime import datetime, timedelta
    gunler = [(datetime.fromtimestamp(bas / 1000) + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(30)]
    return jsonify({
        "goruntulenme": max(toplam, eski), "tekil": len(kisiler) or (1 if eski else 0),
        "gunluk": [{"gun": g, "adet": gunluk.get(g, 0)} for g in gunler],
        "duzenleme": duzenleme, "blok_sayisi": len(ids),
        "duzenleyenler": sorted(duzenleyen.values(), key=lambda x: -x["adet"]),
        "olusturma": kok["created_time"], "son_duzenleme": kok["last_edited_time"],
        "olusturan": _kullanici_adi(kok["created_by_id"]),
    })


# denetim kaydi
def _denetim_satirlari(kullanici: str | None, q: str | None, limit: int) -> list[dict]:
    conn = baglanti()
    onbellek: dict = {}
    basliklar: dict[str, str] = {}
    sonuc = []
    for r in conn.execute("SELECT * FROM transaction_log ORDER BY timestamp DESC LIMIT 3000").fetchall():
        ad = _kullanici_adi(r["user_id"])
        if kullanici and kullanici != ad:
            continue
        islemler = _coz(r["operations"], [])
        sayfalar, komutlar = [], {}
        for op in islemler[:200]:
            komut = op.get("command", "?")
            yol = op.get("path") or []
            etiket = {"set": "olusturma" if not yol else "duzenleme", "update": "duzenleme",
                      "listAfter": "ekleme", "listBefore": "ekleme", "listRemove": "kaldirma"}.get(komut, komut)
            if not yol and komut == "set" and (op.get("args") or {}).get("alive") is False:
                etiket = "silme"
            if yol[-1:] == ["alive"] or yol[-1:] == ["moved_to_trash"]:
                etiket = "silme / geri yükleme"
            komutlar[etiket] = komutlar.get(etiket, 0) + 1
            p = op.get("pointer") or {}
            if p.get("table") == "block":
                s = _icindeki_sayfa(conn, p.get("id"), onbellek)
                if s and s not in sayfalar:
                    sayfalar.append(s)
        for s in sayfalar:
            if s not in basliklar:
                b = conn.execute("SELECT * FROM block WHERE id = ?", (s,)).fetchone()
                basliklar[s] = (_baslik(_blok(b)) if b else "") or "Adsız"
        kayit = {"zaman": r["timestamp"], "kullanici": ad, "islem": len(islemler),
                 "ozet": ", ".join(f"{v} {k}" for k, v in komutlar.items()),
                 "sayfalar": [{"id": s, "baslik": basliklar[s]} for s in sayfalar[:5]],
                 "geri_alma": bool(r["is_undo"]), "aciklama": r["aciklama"] if r["aciklama"] == "otomasyon" else None}
        if q and q.lower() not in (kayit["ozet"] + " " + " ".join(x["baslik"] for x in kayit["sayfalar"])).lower():
            continue
        sonuc.append(kayit)
        if len(sonuc) >= limit:
            break
    return sonuc


@api.get("/denetim")
def denetim_kaydi():
    if not _yerel_istek():          # denetim kaydini yalniz bu bilgisayardaki kullanici gorur
        abort(403)
    try:
        limit = max(1, min(int(request.args.get("limit", "200")), 1000))
    except ValueError:
        limit = 200
    satirlar = _denetim_satirlari(request.args.get("kullanici") or None, request.args.get("q") or None, limit)
    kullanicilar = sorted({_kullanici_adi(r["user_id"]) for r in baglanti().execute(
        "SELECT DISTINCT user_id FROM transaction_log").fetchall()})
    return jsonify({"kayitlar": satirlar, "kullanicilar": kullanicilar})


@api.get("/denetim.csv")
def denetim_csv():
    if not _yerel_istek():
        abort(403)
    import csv
    from datetime import datetime
    tampon = io.StringIO()
    w = csv.writer(tampon)
    w.writerow(["zaman", "kullanici", "islem_sayisi", "ozet", "sayfalar", "geri_alma"])
    for k in _denetim_satirlari(request.args.get("kullanici") or None, request.args.get("q") or None, 1000):
        w.writerow([datetime.fromtimestamp(k["zaman"] / 1000).isoformat(timespec="seconds"), k["kullanici"],
                    k["islem"], k["ozet"], " | ".join(s["baslik"] for s in k["sayfalar"]), "evet" if k["geri_alma"] else ""])
    return Response("﻿" + tampon.getvalue(), mimetype="text/csv; charset=utf-8",
                    headers={"Content-Disposition": "attachment; filename=denetim_kaydi.csv"})


# ana sayfa ve genel takvim
def _yerel_degilse_403():
    if not _yerel_istek():
        abort(403)


def _tarih_parcala(deger):
    """Saklanan tarih degeri -> (baslangic date, bitis date) ya da None."""
    from datetime import datetime as _dt2
    t = formul.tarih_coz(deger)
    if t is None:
        return None
    if isinstance(t, _dt2):
        return t.date(), t.date(), t.strftime("%H:%M") if (t.hour or t.minute) else None
    bas, son = getattr(t, "bas", None), getattr(t, "son", None)
    if bas is None:
        return None
    return bas.date(), (son or bas).date(), bas.strftime("%H:%M") if (bas.hour or bas.minute) else None


def _tarihli_kayitlar(conn, bas, bit, sinir: int = 400) -> list[dict]:
    """Tum veritabanlarindaki tarih ozelliklerinden [bas, bit] araligina dusen kayitlar."""
    sonuc = []
    for k in conn.execute("SELECT c.id, c.name, c.icon, c.schema, c.parent_id FROM collection c"
                          " JOIN block p ON p.id = c.parent_id WHERE c.alive = 1 AND p.alive = 1"
                          " AND p.moved_to_trash = 0").fetchall():
        sema = _coz(k["schema"], {})
        tarihler = [kisa for kisa, t in sema.items() if isinstance(t, dict) and t.get("type") == "date"]
        if not tarihler:
            continue
        for kisa in tarihler:
            for r in conn.execute(
                    "SELECT b.id, b.properties, b.format, v.property_value FROM block_property_value v"
                    " JOIN block b ON b.id = v.parent_id WHERE b.collection_id = ? AND b.alive = 1"
                    " AND b.moved_to_trash = 0 AND b.is_template = 0 AND v.property_short_id = ?",
                    (k["id"], kisa)).fetchall():
                p = _tarih_parcala(_coz(r["property_value"], None))
                if not p or p[1] < bas or p[0] > bit:
                    continue
                blok = _blok(r)
                sonuc.append({"id": r["id"], "baslik": _baslik(blok) or "Adsız", "ikon": blok["format"].get("page_icon"),
                              "tarih": p[0].isoformat(), "bitis": p[1].isoformat() if p[1] != p[0] else None,
                              "saat": p[2], "db": k["name"] or "Adsız", "db_ikon": k["icon"], "db_id": k["parent_id"],
                              "ozellik": sema[kisa].get("name", kisa)})
                if len(sonuc) >= sinir:
                    return sonuc
    sonuc.sort(key=lambda x: (x["tarih"], x["saat"] or "99"))
    return sonuc


@api.get("/ana-sayfa")
def ana_sayfa():
    """Ana sayfa: son ziyaret edilenler, yaklasan tarihler, bekleyen gorevler."""
    from datetime import date, timedelta
    conn = baglanti()
    son = []
    for r in conn.execute(
            "SELECT b.id, b.type, b.properties, b.format, b.collection_id, v.last_visited FROM page_visit v"
            " JOIN block b ON b.id = v.block_id WHERE v.user_id = ? AND b.alive = 1 AND b.moved_to_trash = 0"
            " ORDER BY v.last_visited DESC LIMIT 12", (_kullanici_id(),)).fetchall():
        b = _blok(r)
        son.append({"id": r["id"], "baslik": _baslik(b) or "Adsız", "ikon": b["format"].get("page_icon"),
                    "kapak": b["format"].get("page_cover"), "tip": r["type"], "satir": r["type"] == "page" and bool(r["collection_id"]),
                    "zaman": r["last_visited"]})
    bugun = date.today()
    yaklasan = _tarihli_kayitlar(conn, bugun - timedelta(days=1), bugun + timedelta(days=14), 60)
    gorevler = []
    for k in conn.execute("SELECT c.id, c.name, c.icon, c.schema FROM collection c JOIN block p ON p.id = c.parent_id"
                          " WHERE c.alive = 1 AND p.alive = 1 AND p.moved_to_trash = 0").fetchall():
        sema = _coz(k["schema"], {})
        kutu = next((kisa for kisa, t in sema.items() if isinstance(t, dict) and t.get("type") == "checkbox"), None)
        if not kutu:
            continue
        for r in conn.execute(
                "SELECT b.id, b.properties, b.format FROM block b WHERE b.collection_id = ? AND b.alive = 1"
                " AND b.type = 'page'"   # veritabani sayfasinin kendisi (collection_view_page) gorev degil
                " AND b.moved_to_trash = 0 AND b.is_template = 0 AND NOT EXISTS (SELECT 1 FROM block_property_value v"
                " WHERE v.parent_id = b.id AND v.property_short_id = ? AND v.property_value = 'true')"
                " ORDER BY b.created_time DESC LIMIT 6", (k["id"], kutu)).fetchall():
            b = _blok(r)
            gorevler.append({"id": r["id"], "baslik": _baslik(b) or "Adsız", "ikon": b["format"].get("page_icon"),
                             "db": k["name"] or "Adsız", "kutu": kutu})
        if len(gorevler) >= 12:
            break
    return jsonify({"son": son, "yaklasan": yaklasan, "gorevler": gorevler[:12]})


@api.get("/takvim")
def genel_takvim():
    from datetime import date
    try:
        bas = date.fromisoformat(request.args["bas"])
        bit = date.fromisoformat(request.args["bit"])
    except (KeyError, ValueError):
        return jsonify({"hata": "bas ve bit YYYY-MM-DD olmalı"}), 400
    if (bit - bas).days > 62:
        return jsonify({"hata": "en fazla 62 gün"}), 400
    return jsonify({"kayitlar": _tarihli_kayitlar(baglanti(), bas, bit)})


@api.get("/toplanti/durum")
def toplanti_durum():
    _yerel_degilse_403()
    return jsonify(masaustu.toplanti_durumu())


@api.get("/tanilama")
def tanilama_bilgisi():
    _yerel_degilse_403()
    d = masaustu.tanilama(baglanti(), __version__)
    d["ortak"] = canli.ag_durumu()
    return jsonify(d)


@api.get("/tanilama/gunluk.txt")
def tanilama_gunluk():
    _yerel_degilse_403()
    import time as _t
    d = masaustu.tanilama(baglanti(), __version__)
    satirlar = ["Potion - tanilama raporu", ""]
    for k, v in d.items():
        if k != "gunluk":
            satirlar.append(f"{k}: {v}")
    satirlar += ["", "--- günlük ---"]
    for g in masaustu.GUNLUK:
        zaman = _t.strftime("%Y-%m-%d %H:%M:%S", _t.localtime(g["zaman"] / 1000))
        satirlar.append(f"{zaman} {g['seviye']:<8} {g['kaynak']}: {g['mesaj']}")
    return Response("\n".join(satirlar), mimetype="text/plain; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="potion-tanilama.txt"'})


@api.post("/masaustu/pencere")
def masaustu_pencere():
    _yerel_degilse_403()
    govde = request.get_json(silent=True) or {}
    zemin = govde.get("zemin") if govde.get("zemin") in ("mica", "renk") else None
    koyu = bool(govde["koyu"]) if "koyu" in govde else None
    return jsonify(masaustu.pencere_efekti(koyu, zemin))


@api.post("/masaustu/yeniden-baslat")
def masaustu_yeniden_baslat():
    _yerel_degilse_403()
    if not masaustu.pencere_kapat:
        return jsonify({"hata": "yalnızca masaüstü penceresinde"}), 400
    masaustu.yeniden_baslat()
    return jsonify({"tamam": True})
