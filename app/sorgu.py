"""collection_view.query2 degerlendirici: filtre, siralama, gruplama.

query2 bicimi:
  {"filter": {"operator": "and", "filters": [
      {"property": "a1b2", "filter": {"operator": "string_contains",
                                      "value": {"type": "exact", "value": "x"}}}]},
   "sort": [{"property": "a1b2", "direction": "ascending"}],
   "group_by": {"property": "a1b2"}}
"""
from datetime import date, datetime as _dt, timedelta
from typing import Any

SAYISAL_ISLEMLER = {
    "number_equals": lambda a, b: _sayi(a) == _sayi(b),
    "number_does_not_equal": lambda a, b: _sayi(a) != _sayi(b),
    "number_greater_than": lambda a, b: _sayi(a) > _sayi(b),
    "number_less_than": lambda a, b: _sayi(a) < _sayi(b),
    "number_greater_than_or_equal_to": lambda a, b: _sayi(a) >= _sayi(b),
    "number_less_than_or_equal_to": lambda a, b: _sayi(a) <= _sayi(b),
}

METIN_ISLEMLER = {
    "string_is": lambda a, b: _metin(a) == _metin(b),
    "string_is_not": lambda a, b: _metin(a) != _metin(b),
    "string_contains": lambda a, b: _metin(b).lower() in _metin(a).lower(),
    "string_does_not_contain": lambda a, b: _metin(b).lower() not in _metin(a).lower(),
    "string_starts_with": lambda a, b: _metin(a).lower().startswith(_metin(b).lower()),
    "string_ends_with": lambda a, b: _metin(a).lower().endswith(_metin(b).lower()),
}

VARLIK_ISLEMLER = {
    "is_empty": lambda a, b: _bos_mu(a),
    "is_not_empty": lambda a, b: not _bos_mu(a),
    "checkbox_is": lambda a, b: bool(a) == bool(b),
    "checkbox_is_not": lambda a, b: bool(a) != bool(b),
    "enum_is": lambda a, b: _metin(a) == _metin(b),
    "enum_is_not": lambda a, b: _metin(a) != _metin(b),
    "enum_contains": lambda a, b: _metin(b) in _liste(a),
    "enum_does_not_contain": lambda a, b: _metin(b) not in _liste(a),
    "date_is": lambda a, b: _metin(a)[:10] == _metin(b)[:10],
    "date_is_before": lambda a, b: bool(_metin(a)) and _metin(a)[:10] < _metin(b)[:10],
    "date_is_after": lambda a, b: _metin(a)[:10] > _metin(b)[:10],
    "date_is_on_or_before": lambda a, b: bool(_metin(a)) and _metin(a)[:10] <= _metin(b)[:10],
    "date_is_on_or_after": lambda a, b: _metin(a)[:10] >= _metin(b)[:10],
    # b burada (baslangic, bitis) ikilisi; _dugum_gecer goreli adi araliga cevirir
    "date_is_within": lambda a, b: bool(_metin(a)) and bool(b) and b[0] <= _metin(a)[:10] <= b[1],
}

# goreli tarih degerleri: filtre degeri {"type": "relative", "value": "one_week_ago"} gibi gelir.
GORELI_TARIHLER = ("today", "tomorrow", "yesterday", "one_week_ago", "one_week_from_now",
                   "one_month_ago", "one_month_from_now")
GORELI_ARALIKLAR = ("the_past_week", "the_past_month", "the_past_year", "this_week",
                    "the_next_week", "the_next_month", "the_next_year")


def _ay_kaydir(g: date, ay: int) -> date:
    toplam = g.year * 12 + g.month - 1 + ay
    y, a = divmod(toplam, 12)
    a += 1
    for gun in (g.day, 30, 29, 28):
        try:
            return date(y, a, gun)
        except ValueError:
            continue
    return date(y, a, 28)


def goreli_tarih(ad: str, bugun: date | None = None) -> str:
    """'one_week_ago' gibi bir adi o gunun ISO tarihine cevirir; bilinmeyen ad oldugu gibi doner."""
    b = bugun or date.today()
    tablo = {
        "today": b, "tomorrow": b + timedelta(days=1), "yesterday": b - timedelta(days=1),
        "one_week_ago": b - timedelta(days=7), "one_week_from_now": b + timedelta(days=7),
        "one_month_ago": _ay_kaydir(b, -1), "one_month_from_now": _ay_kaydir(b, 1),
    }
    g = tablo.get(ad)
    return g.isoformat() if g else ad


def goreli_aralik(ad: str, bugun: date | None = None) -> tuple[str, str] | None:
    """'the_past_week' gibi bir adi (baslangic, bitis) ISO ikilisine cevirir. Hafta pazartesi baslar."""
    b = bugun or date.today()
    if ad == "this_week":
        bas = b - timedelta(days=b.weekday())
        return bas.isoformat(), (bas + timedelta(days=6)).isoformat()
    tablo = {
        "the_past_week": (b - timedelta(days=7), b), "the_next_week": (b, b + timedelta(days=7)),
        "the_past_month": (_ay_kaydir(b, -1), b), "the_next_month": (b, _ay_kaydir(b, 1)),
        "the_past_year": (_ay_kaydir(b, -12), b), "the_next_year": (b, _ay_kaydir(b, 12)),
    }
    a = tablo.get(ad)
    return (a[0].isoformat(), a[1].isoformat()) if a else None

DOGRULAMA_ISLEMLERI = {
    "verification_is": lambda a, b: dogrulama_durumu(a) == _metin(b),
    "verification_is_not": lambda a, b: dogrulama_durumu(a) != _metin(b),
}

ISLEMLER: dict[str, Any] = {**SAYISAL_ISLEMLER, **METIN_ISLEMLER, **VARLIK_ISLEMLER, **DOGRULAMA_ISLEMLERI}


def dogrulama_durumu(deger) -> str:
    """Dogrulama ozelliginin durumu: verified / expired / none.
    Deger: {"durum": "verified", "kim": ad, "tarih": ISO, "bitis": "YYYY-MM-DD" | None}."""
    if not isinstance(deger, dict) or deger.get("durum") != "verified":
        return "none"
    bitis = deger.get("bitis")
    if bitis and str(bitis)[:10] < date.today().isoformat():
        return "expired"
    return "verified"


def _sayi(x) -> float:
    try:
        return float(x)
    except (TypeError, ValueError):
        return float("-inf")


def _metin(x) -> str:
    if x is None:
        return ""
    if isinstance(x, list):
        return ", ".join(str(i) for i in x)
    return str(x)


def _liste(x) -> list[str]:
    if isinstance(x, list):
        return [str(i) for i in x]
    if x in (None, ""):
        return []
    return [str(x)]


def _bos_mu(x) -> bool:
    return x is None or x == "" or x == [] or x == {}


def filtre_uygula(satirlar: list[dict], filtre: dict | None) -> list[dict]:
    if not filtre:
        return satirlar
    return [s for s in satirlar if _dugum_gecer(s, filtre)]


def _dugum_gecer(satir: dict, dugum: dict) -> bool:
    if "filters" in dugum:
        operator = (dugum.get("operator") or "and").lower()
        altlar = dugum.get("filters") or []
        if not altlar:
            return True
        sonuclar = (_dugum_gecer(satir, a) for a in altlar)
        return all(sonuclar) if operator == "and" else any(sonuclar)

    ozellik = dugum.get("property")
    kural = dugum.get("filter") or {}
    islem = kural.get("operator")
    deger = kural.get("value") or {}
    beklenen = deger.get("value")
    if islem == "date_is_within":
        beklenen = goreli_aralik(str(beklenen or ""))
        if beklenen is None:
            return True
    elif deger.get("type") == "relative" and str(islem or "").startswith("date_"):
        beklenen = goreli_tarih(str(beklenen or ""))
    fonk = ISLEMLER.get(islem)
    if fonk is None:
        return True
    try:
        return bool(fonk(satir.get("degerler", {}).get(ozellik), beklenen))
    except Exception:
        return False


def sirala(satirlar: list[dict], sort: list[dict] | None) -> list[dict]:
    if not sort:
        return satirlar
    sonuc = list(satirlar)
    for kural in reversed(sort):
        ozellik = kural.get("property")
        tersine = (kural.get("direction") or "ascending") == "descending"
        sonuc.sort(key=lambda s: _anahtar(s.get("degerler", {}).get(ozellik)),
                   reverse=tersine)
    return sonuc


def _anahtar(deger):
    """Karisik tipleri karsilastirilabilir hale getirir: (bos_mu, sayi, metin)."""
    if _bos_mu(deger):
        return (1, 0.0, "")
    try:
        return (0, float(deger), "")
    except (TypeError, ValueError):
        return (0, 0.0, _metin(deger).lower())


def grupla(satirlar: list[dict], group_by: dict | None) -> list[dict]:
    """Donus: [{"anahtar": "...", "satirlar": [...]}, ...]"""
    if not group_by or not group_by.get("property"):
        return [{"anahtar": None, "satirlar": satirlar}]
    ozellik = group_by["property"]
    kovalar: dict[str, list[dict]] = {}
    for s in satirlar:
        ham = s.get("degerler", {}).get(ozellik)
        anahtarlar = _liste(ham) or [""]
        for a in anahtarlar:
            kovalar.setdefault(a, []).append(s)
    return [{"anahtar": a or None, "satirlar": v}
            for a, v in sorted(kovalar.items(), key=lambda kv: (kv[0] == "", kv[0]))]


def _tarih_kovasi(deger, birim: str) -> str:
    metin = _metin(deger).split("/")[0]
    if len(metin) < 10:
        return ""
    y, a, g = metin[:4], metin[5:7], metin[8:10]
    if birim == "year":
        return y
    if birim == "month":
        return f"{y}-{a}"
    if birim == "week":
        from datetime import date
        try:
            iy, ih, _ = date(int(y), int(a), int(g)).isocalendar()
        except ValueError:
            return ""
        return f"{iy}-W{ih:02d}"
    return f"{y}-{a}-{g}"


def grafik(satirlar: list[dict], sema: dict, ayar: dict | None) -> dict:
    """Grafik gorunumu: X ekseni ozelligine gore kovala,
    Y = kayit sayisi ya da bir sayi ozelliginin toplam/ortalama/min/max'i."""
    ayar = ayar or {}
    x = ayar.get("x")
    tanim = sema.get(x) if isinstance(sema.get(x), dict) else None
    if not tanim:
        return {"kovalar": [], "x_tip": None}
    x_tip = tanim.get("type")
    y = ayar.get("y") or "count"
    toplama, y_ozellik = ("count", None) if y == "count" else (y.get("agg", "sum"), y.get("prop"))
    birim = ayar.get("date_group") or "month"
    kovalar: dict[str, list[float]] = {}
    for s in satirlar:
        deger = s.get("baslik") if x_tip == "title" else s.get("degerler", {}).get(x)
        if x_tip in ("date", "created_time", "last_edited_time", "last_visited_time"):
            anahtarlar = [_tarih_kovasi(deger, birim)]
        elif x_tip == "checkbox":
            anahtarlar = ["true" if deger else "false"]
        else:
            anahtarlar = _liste(deger) or [""]
        olcu = 1.0 if toplama == "count" else s.get("degerler", {}).get(y_ozellik)
        for a in anahtarlar:
            kova = kovalar.setdefault(a, [])
            if olcu is not None and olcu != "":
                try:
                    kova.append(float(olcu))
                except (TypeError, ValueError):
                    pass
    sonuc = []
    for anahtar, olculer in kovalar.items():
        if toplama == "count":
            deger = float(len(olculer))
        elif not olculer:
            deger = 0.0
        else:
            deger = {"sum": sum(olculer), "average": sum(olculer) / len(olculer),
                     "min": min(olculer), "max": max(olculer)}.get(toplama, sum(olculer))
        sonuc.append({"anahtar": anahtar or None, "deger": round(deger, 4), "adet": len(olculer)})
    if not ayar.get("bos_goster", True):
        sonuc = [k for k in sonuc if k["anahtar"] is not None]
    siralama = ayar.get("sort") or ("x" if x_tip in ("date", "created_time", "last_edited_time", "last_visited_time", "number") else "y-desc")
    if siralama == "y-desc":
        sonuc.sort(key=lambda k: (-k["deger"], str(k["anahtar"])))
    elif siralama == "y-asc":
        sonuc.sort(key=lambda k: (k["deger"], str(k["anahtar"])))
    else:
        sonuc.sort(key=lambda k: (k["anahtar"] is None, _anahtar(k["anahtar"])))
    return {"kovalar": sonuc, "x_tip": x_tip, "toplama": toplama}


def calistir(satirlar: list[dict], query2: dict | None, grafik_ayar: dict | None = None,
             sema: dict | None = None) -> dict:
    q = query2 or {}
    suzulmus = filtre_uygula(satirlar, q.get("filter"))
    siralanmis = sirala(suzulmus, q.get("sort"))
    gruplar = grupla(siralanmis, q.get("group_by"))
    sonuc = {
        "toplam": len(satirlar),
        "gosterilen": len(siralanmis),
        "gruplar": gruplar,
    }
    if grafik_ayar is not None:
        sonuc["grafik"] = grafik(siralanmis, sema or {}, grafik_ayar)
    return sonuc


# gosterge paneli
def _toplama(satirlar: list[dict], agg: str, prop: str | None, sema: dict):
    """Tek sayilik ozet; hesap adlari tablo altbilgisiyle ayni."""
    n = len(satirlar)
    if agg == "count" or not prop:
        return float(n)
    tanim = sema.get(prop) or {}
    degerler = [(s.get("baslik") if tanim.get("type") == "title" else s.get("degerler", {}).get(prop)) for s in satirlar]
    if tanim.get("type") == "verification":
        degerler = [dogrulama_durumu(d) == "verified" for d in degerler]
    if agg == "not_empty":
        return float(sum(1 for d in degerler if not _bos_mu(d)))
    if agg == "empty":
        return float(sum(1 for d in degerler if _bos_mu(d)))
    if agg == "percent_not_empty":
        return round(100.0 * sum(1 for d in degerler if not _bos_mu(d)) / n, 1) if n else 0.0
    if agg == "checked":
        return float(sum(1 for d in degerler if d is True))
    if agg == "percent_checked":
        return round(100.0 * sum(1 for d in degerler if d is True) / n, 1) if n else 0.0
    if agg == "unique":
        return float(len({str(x) for d in degerler for x in (_liste(d) or [])}))
    sayilar = []
    for d in degerler:
        try:
            if d is not None and d != "" and not isinstance(d, bool):
                sayilar.append(float(d))
        except (TypeError, ValueError):
            pass
    if not sayilar:
        return None
    return round({"sum": sum(sayilar), "average": sum(sayilar) / len(sayilar),
                  "min": min(sayilar), "max": max(sayilar)}.get(agg, sum(sayilar)), 4)


def pano(satirlar: list[dict], sema: dict, moduller: list[dict]) -> dict:
    """Her modul: {id, tip: sayi|grafik|liste|ilerleme, ayar, filtre?}.
    Gorunumun kendi filtresi (genel filtre) zaten uygulanmis satirlar gelir;
    modulun filtresi onun ustune eklenir."""
    sonuc: dict[str, dict] = {}
    for m in moduller[:24]:
        if not isinstance(m, dict) or not m.get("id"):
            continue
        ayar = m.get("ayar") or {}
        kume = filtre_uygula(satirlar, m.get("filtre"))
        tip = m.get("tip")
        try:
            if tip == "sayi":
                sonuc[m["id"]] = {"deger": _toplama(kume, ayar.get("agg", "count"), ayar.get("prop"), sema),
                                  "adet": len(kume)}
            elif tip == "grafik":
                sonuc[m["id"]] = grafik(kume, sema, ayar)
            elif tip == "liste":
                sirali = sirala(kume, ayar.get("sort")) if ayar.get("sort") else sorted(
                    kume, key=lambda s: s.get("olusturma") or s.get("created_time") or 0, reverse=True)
                sonuc[m["id"]] = {"satirlar": [
                    {"id": s["id"], "baslik": s.get("baslik"), "ikon": s.get("ikon"),
                     "deger": s.get("degerler", {}).get(ayar.get("prop")) if ayar.get("prop") else None}
                    for s in sirali[:max(1, min(int(ayar.get("limit") or 5), 20))]], "adet": len(kume)}
            elif tip == "ilerleme":
                prop = ayar.get("prop")
                tanim = sema.get(prop) or {}
                tamamlar = set(ayar.get("tamam") or [])
                if tanim.get("type") == "checkbox":
                    tamam = sum(1 for s in kume if s.get("degerler", {}).get(prop) is True)
                elif tanim.get("type") == "verification":
                    tamam = sum(1 for s in kume if dogrulama_durumu(s.get("degerler", {}).get(prop)) == "verified")
                else:
                    tamam = sum(1 for s in kume if set(_liste(s.get("degerler", {}).get(prop))) & tamamlar)
                sonuc[m["id"]] = {"tamam": tamam, "toplam": len(kume)}
        except Exception as e:          # tek bir bozuk modul paneli dusurmesin
            sonuc[m["id"]] = {"hata": str(e)}
    return sonuc
