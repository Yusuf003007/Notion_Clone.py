"""Bildirim uretimi.

Turler:
  bahsetme     metne @kisi eklenince o kisiye
  atama        kisi ozelligine biri eklenince
  duzenleme    takip edilen sayfayi baskasi duzenleyince
  hatirlatici  tarih bahsetmesindeki ya da tarih ozelligindeki hatirlaticinin zamani gelince

Kullanici kimlikleri: yerel pencere "yerel-kullanici", yerel agdan baglananlar "ag:<ad>".
Kisi ozelligi degerleri ad tuttugu icin ad -> kimlik donusumu burada yapilir.
"""
import json
from datetime import datetime, timedelta

from . import db

YEREL = "yerel-kullanici"
DUZENLEME_ARALIGI_MS = 10 * 60 * 1000   # ayni sayfa icin en fazla 10 dakikada bir etkinlik bildirimi
GEC_KALMA = timedelta(days=2)            # uygulama kapaliyken kacan hatirlaticilar 2 gun icinde gosterilir
BIRIM_DK = {"minute": 1, "hour": 60, "day": 1440, "week": 10080}


def _json(ham, bos):
    if isinstance(ham, (dict, list)):
        return ham
    try:
        return json.loads(ham) if ham else bos
    except (ValueError, TypeError):
        return bos


def _parcalar(ozellikler: dict):
    """Tum rich-text ozelliklerindeki [metin, isaretler] parcalarini dolasir."""
    for deger in (ozellikler or {}).values():
        if not isinstance(deger, list):
            continue
        for parca in deger:
            if isinstance(parca, list) and parca and isinstance(parca[0], str):
                yield parca[0], (parca[1] if len(parca) > 1 and isinstance(parca[1], list) else [])


def duz_metin(ozellikler: dict, conn=None) -> str:
    """Basligin duz metni; kisi bahsetmesi "@Ad", tarih bahsetmesi "@tarih" olur."""
    out = []
    for t, isaretler in _parcalar({"title": (ozellikler or {}).get("title")}):
        if t not in ("‣", "⁍"):
            out.append(t)
            continue
        for x in isaretler:
            if isinstance(x, list) and len(x) > 1 and x[0] == "u":
                out.append("@" + (kisi_adi(conn, x[1]) if conn else str(x[1]).removeprefix("ag:")))
            elif isinstance(x, list) and len(x) > 1 and x[0] == "d" and isinstance(x[1], dict):
                out.append("@" + str(x[1].get("start_date", "")) + (" " + x[1]["start_time"] if x[1].get("start_time") else ""))
    return " ".join("".join(out).split())


def bahsedilenler(ozellikler: dict) -> set[str]:
    sonuc = set()
    for _, isaretler in _parcalar(ozellikler):
        for x in isaretler:
            if isinstance(x, list) and len(x) > 1 and x[0] == "u" and isinstance(x[1], str):
                sonuc.add(x[1][:80])
    return sonuc


# kisiler

def yerel_ad(conn) -> str:
    r = conn.execute("SELECT value FROM key_value_store WHERE key = 'yerel_kullanici_adi'").fetchone()
    return (r["value"] if r else None) or "Ben"


def yerel_ad_kaydet(conn, ad: str) -> None:
    ad = (ad or "").strip()[:40]
    if ad and ad != yerel_ad(conn):
        with conn:
            conn.execute("INSERT OR REPLACE INTO key_value_store(key, value)"
                         " VALUES('yerel_kullanici_adi', ?)", (ad,))


def kimlik(conn, ad: str) -> str:
    return YEREL if ad == yerel_ad(conn) else "ag:" + ad


def kisi_adi(conn, kullanici_id: str | None) -> str:
    if not kullanici_id or kullanici_id == YEREL:
        return yerel_ad(conn)
    if kullanici_id.startswith("ag:"):
        return kullanici_id[3:]
    return {"otomasyon": "Otomasyon", "sablon-tekrar": "Tekrarlayan şablon"}.get(kullanici_id, kullanici_id)


def kisiler(conn, cevrimici: list[str] = ()) -> list[dict]:
    """Bahsedilebilecek kisiler: bu bilgisayarin sahibi, agdan baglanmis olanlar
    ve kisi ozelliklerine yazilmis adlar."""
    adlar: dict[str, str] = {YEREL: yerel_ad(conn)}
    for (u,) in conn.execute(
            "SELECT DISTINCT created_by_id FROM block WHERE created_by_id LIKE 'ag:%'"
            " UNION SELECT DISTINCT last_edited_by_id FROM block WHERE last_edited_by_id LIKE 'ag:%'"
            " UNION SELECT DISTINCT user_id FROM transaction_log WHERE user_id LIKE 'ag:%'"
            " LIMIT 200").fetchall():
        adlar.setdefault(u, u[3:])
    for ad in cevrimici:
        if ad:
            adlar.setdefault(kimlik(conn, ad), ad)
    kisa_idler = []
    for r in conn.execute("SELECT schema FROM collection WHERE alive = 1").fetchall():
        for kisa, tanim in _json(r["schema"], {}).items():
            if isinstance(tanim, dict) and tanim.get("type") == "person":
                kisa_idler.append(kisa)
    if kisa_idler:
        isaret = ",".join("?" * len(kisa_idler))
        for r in conn.execute(f"SELECT property_value FROM block_property_value"
                              f" WHERE property_short_id IN ({isaret}) LIMIT 2000", kisa_idler).fetchall():
            deger = _json(r["property_value"], [])
            for ad in (deger if isinstance(deger, list) else [deger]):
                if isinstance(ad, str) and ad.strip():
                    adlar.setdefault(kimlik(conn, ad.strip()), ad.strip())
    return [{"id": k, "ad": v, "ben": k == YEREL} for k, v in adlar.items()]


# yardimcilar

def sayfa_bul(conn, blok_id: str) -> str | None:
    """Blogu iceren sayfa (blogun kendisi sayfa ise kendisi)."""
    gecerli = blok_id
    for _ in range(40):
        r = conn.execute("SELECT id, type, parent_id, parent_table FROM block WHERE id = ?",
                         (gecerli,)).fetchone()
        if r is None:
            return None
        if r["type"] in ("page", "collection_view_page"):
            return r["id"]
        if r["parent_table"] != "block":
            return None
        gecerli = r["parent_id"]
    return None


def _baslik(conn, blok_id: str | None) -> str:
    if not blok_id:
        return ""
    r = conn.execute("SELECT properties FROM block WHERE id = ?", (blok_id,)).fetchone()
    return duz_metin(_json(r["properties"], {})) if r else ""


def _sema(conn, satir) -> str | None:
    """Veritabani satirinin semasi. Satirin ustu veritabani blogudur (collection_id tasir);
    eski kayitlarda dogrudan koleksiyon da olabilir."""
    kid = satir["parent_id"]
    if satir["parent_table"] == "block":
        d = conn.execute("SELECT collection_id FROM block WHERE id = ?", (kid,)).fetchone()
        kid = d["collection_id"] if d else None
    c = conn.execute("SELECT schema FROM collection WHERE id = ?", (kid,)).fetchone() if kid else None
    return c["schema"] if c else None


def ekle(conn, space_id: str, kullanici_id: str, tip: str, veri: dict) -> None:
    conn.execute(
        "INSERT INTO notification(id, space_id, user_id, type, payload, created_time)"
        " VALUES(?,?,?,?,?,?)",
        (db.yeni_id(), space_id or "", kullanici_id, tip,
         json.dumps(veri, ensure_ascii=False), db.simdi()))


# transaction bildirimleri

def transaction_bildirimleri(conn, operations: list, user_id: str | None, ters: list) -> int:
    """ops.uygula icinden, ayni SQLite transaction'inda cagrilir.
    ters: geri alma kayitlari; bir kaydin bu transaction'dan onceki degerini verir."""
    if not user_id:
        return 0
    eski: dict = {}
    for t in ters:   # ters ters sirali: listede en sonda olan, ilk op'un eski degeridir
        p = t.get("pointer") or {}
        eski[(p.get("table"), p.get("id"), tuple(t.get("path") or []))] = t.get("args")
    yeni_kayit = {k[1] for k in eski if k[2] == ("alive",)}
    adet = 0
    kim = kisi_adi(conn, user_id)

    # @kisi bahsetmeleri
    bloklar = []
    for op in operations:
        p = op.get("pointer") or {}
        yol = op.get("path") or []
        if p.get("table") == "block" and (yol[:1] == ["properties"]
                                          or (not yol and isinstance(op.get("args"), dict) and "properties" in op["args"])):
            if p.get("id") not in bloklar:
                bloklar.append(p.get("id"))
    for bid in bloklar:
        r = conn.execute("SELECT id, space_id, properties FROM block WHERE id = ? AND alive = 1", (bid,)).fetchone()
        if r is None:
            continue
        simdiki = _json(r["properties"], {})
        onceki = eski.get(("block", bid, ("properties",)))
        if onceki is None and bid not in yeni_kayit:
            continue
        for uid in bahsedilenler(simdiki) - bahsedilenler(_json(onceki, {})):
            if uid == user_id:
                continue
            sayfa = sayfa_bul(conn, bid)
            ekle(conn, r["space_id"], uid, "bahsetme", {
                "block_id": bid, "sayfa_id": sayfa, "kim": kim,
                "sayfa": _baslik(conn, sayfa) if sayfa != bid else "", "metin": duz_metin(simdiki, conn)[:200]})
            adet += 1

    # kisi ozelligine atama
    for op in operations:
        p = op.get("pointer") or {}
        yol = op.get("path") or []
        if p.get("table") != "block" or len(yol) != 2 or yol[0] != "prop" or op.get("command") != "set":
            continue
        r = conn.execute("SELECT id, space_id, parent_id, parent_table FROM block WHERE id = ?",
                         (p.get("id"),)).fetchone()
        tanim = _json(_sema(conn, r), {}).get(yol[1]) if r else None
        if not isinstance(tanim, dict) or tanim.get("type") != "person":
            continue
        yeni = [x for x in (op.get("args") or []) if isinstance(x, str)] if isinstance(op.get("args"), list) else []
        once = eski.get(("block", p.get("id"), tuple(yol))) or []
        once = once if isinstance(once, list) else [once]
        for ad in yeni:
            if ad in once:
                continue
            uid = kimlik(conn, ad)
            if uid == user_id:
                continue
            ekle(conn, r["space_id"], uid, "atama", {
                "block_id": r["id"], "sayfa_id": r["id"], "kim": kim, "ozellik": tanim.get("name") or "Kişi",
                "metin": _baslik(conn, r["id"])})
            adet += 1
    return adet


def duzenleme_bildirimleri(conn, etkilenen: list[dict], user_id: str | None) -> int:
    """Takip edilen sayfa baskasi tarafindan duzenlenince etkinlik bildirimi yazar."""
    if not user_id or user_id in ("otomasyon", "sablon-tekrar"):
        return 0
    sayfalar = set()
    for e in etkilenen:
        if e.get("table") == "block":
            s = sayfa_bul(conn, e["id"])
            if s:
                sayfalar.add(s)
    if not sayfalar:
        return 0
    adet = 0
    simdi = db.simdi()
    kim = kisi_adi(conn, user_id)
    with conn:
        for s in sayfalar:
            # alicilar: sayfayi favorilere ekleyenler (follow) ve sayfayi olusturan
            alicilar = {f["user_id"]: f["space_id"] for f in conn.execute(
                "SELECT user_id, space_id FROM follow WHERE block_id = ?", (s,)).fetchall()}
            o = conn.execute("SELECT created_by_id, space_id FROM block WHERE id = ?", (s,)).fetchone()
            if o and o["created_by_id"] and (o["created_by_id"] == YEREL or o["created_by_id"].startswith("ag:")):
                alicilar.setdefault(o["created_by_id"], o["space_id"])
            for alici, space_id in alicilar.items():
                f = {"user_id": alici, "space_id": space_id}
                if f["user_id"] == user_id:
                    continue
                yakin = conn.execute(
                    "SELECT 1 FROM notification WHERE user_id = ? AND type = 'duzenleme'"
                    " AND json_extract(payload, '$.sayfa_id') = ? AND created_time > ?",
                    (f["user_id"], s, simdi - DUZENLEME_ARALIGI_MS)).fetchone()
                if yakin:
                    continue
                ekle(conn, f["space_id"], f["user_id"], "duzenleme",
                     {"block_id": s, "sayfa_id": s, "kim": kim, "metin": _baslik(conn, s)})
                adet += 1
    return adet


# hatirlaticilar

def vade(tarih: str, hatirlatici: dict) -> datetime | None:
    """Tarih ("2026-12-05", "2026-12-05T14:30" ya da aralik) ve hatirlatici ayarindan bildirim ani."""
    bas = str(tarih or "").split("/")[0].strip()
    if len(bas) < 10:
        return None
    saat = bas[11:16] if len(bas) >= 16 else str(hatirlatici.get("time") or "09:00")[:5]
    try:
        an = datetime.fromisoformat(f"{bas[:10]}T{saat}")
        dk = int(hatirlatici.get("value") or 0) * BIRIM_DK.get(hatirlatici.get("unit"), 1440)
    except (ValueError, TypeError):
        return None
    return an - timedelta(minutes=max(0, dk))


def hatirlaticilar(conn) -> list[dict]:
    """Canli bloklardaki tum hatirlaticilar: metindeki tarih bahsetmeleri ve
    satirlarin format.hatirlatici ayarlari (tarih ozelligi basina)."""
    sonuc = []
    for r in conn.execute(
            "SELECT id, space_id, properties, format, created_by_id, last_edited_by_id FROM block"
            " WHERE alive = 1 AND moved_to_trash = 0"
            " AND (properties LIKE '%\"reminder\"%' OR format LIKE '%\"hatirlatici\"%')").fetchall():
        ozellik = _json(r["properties"], {})
        sahip = r["last_edited_by_id"] or r["created_by_id"] or YEREL
        sahip = sahip if sahip.startswith("ag:") else YEREL
        sira = 0
        for _, isaretler in _parcalar(ozellik):
            for x in isaretler:
                if isinstance(x, list) and len(x) > 1 and x[0] == "d" and isinstance(x[1], dict) \
                        and isinstance(x[1].get("reminder"), dict):
                    d = x[1]
                    tarih = d.get("start_date", "") + (f"T{d['start_time']}" if d.get("start_time") else "")
                    an = vade(tarih, d["reminder"])
                    if an:
                        sonuc.append({"blok": r, "kaynak": f"m{sira}", "tarih": tarih, "vade": an, "sahip": sahip})
                    sira += 1
        for kisa, ayar in (_json(r["format"], {}).get("hatirlatici") or {}).items():
            if not isinstance(ayar, dict):
                continue
            v = conn.execute("SELECT property_value FROM block_property_value WHERE parent_id = ?"
                             " AND property_short_id = ?", (r["id"], kisa)).fetchone()
            tarih = _json(v["property_value"], None) if v else None
            an = vade(tarih, ayar) if isinstance(tarih, str) else None
            if an:
                sonuc.append({"blok": r, "kaynak": "p:" + kisa, "tarih": tarih, "vade": an, "sahip": sahip})
    return sonuc


def hatirlatici_kontrol(conn, simdi: datetime | None = None) -> list[dict]:
    """Zamani gelmis ve henuz gosterilmemis hatirlaticilar icin bildirim yazar."""
    simdi = simdi or datetime.now()
    tetiklenen = []
    with conn:
        for h in hatirlaticilar(conn):
            if not (simdi - GEC_KALMA <= h["vade"] <= simdi):
                continue
            r = h["blok"]
            anahtar = f"{r['id']}|{h['kaynak']}|{h['vade'].isoformat(timespec='minutes')}"
            if conn.execute("SELECT 1 FROM reminder_log WHERE anahtar = ?", (anahtar,)).fetchone():
                continue
            conn.execute("INSERT INTO reminder_log(anahtar, created_time) VALUES(?, ?)", (anahtar, db.simdi()))
            sayfa = sayfa_bul(conn, r["id"])
            metin = duz_metin(_json(r["properties"], {}), conn) or "Adsız"
            veri = {"block_id": r["id"], "sayfa_id": sayfa, "metin": metin[:200], "tarih": h["tarih"],
                    "sayfa": _baslik(conn, sayfa) if sayfa and sayfa != r["id"] else ""}
            ekle(conn, r["space_id"], h["sahip"], "hatirlatici", veri)
            tetiklenen.append({**veri, "kime": h["sahip"]})
    return tetiklenen
