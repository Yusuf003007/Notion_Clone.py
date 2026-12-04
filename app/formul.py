"""Formul ozelligi degerlendiricisi.

Desteklenen sozdizimi:

    prop("Fiyat") * 1.2                      ozellik okuma
    prop("Ad").upper().length()              metod sozdizimi: x.f(a) == f(x, a)
    if(c, a, b) · ifs(c1, a, c2, b, d) · c ? a : b
    let(x, 5, x * 2) · lets(a, 1, b, 2, a + b)
    [1, 2, 3].map(current * 2).filter(current > 2)     lambda: current, index
    dateAdd(now(), 3, "days") · dateBetween(a, b, "weeks") · formatDate(d, "DD MMMM YYYY")

Kaynak kendi tokenizer ve recursive-descent parser'i ile AST'ye cevrilir, sonra adim
sinirli bir yorumlayici calistirir. Python eval kullanilmaz.
"""
from __future__ import annotations

import calendar
import functools
import math
import re
import statistics
import time
from datetime import datetime, timedelta
from typing import Any, Callable

AZAMI_ADIM = 200_000        # tek formul icin dugum degerlendirme siniri
AZAMI_LISTE = 10_000
AZAMI_METIN = 100_000


class FormulHatasi(Exception):
    pass


class Aralik:
    """Tarih araligi: baslangic ve bitis."""
    __slots__ = ("bas", "son")

    def __init__(self, bas: datetime, son: datetime):
        self.bas, self.son = bas, son

    def __eq__(self, o):
        return isinstance(o, Aralik) and (self.bas, self.son) == (o.bas, o.son)


# tokenizer
_ISLECLER = ("==", "!=", "<=", ">=", "&&", "||", "+", "-", "*", "/", "%", "^", "<", ">",
             "!", "?", ":", "(", ")", ",", "[", "]", ".")


def _jeton_cikar(kaynak: str) -> list[tuple[str, Any]]:
    jetonlar: list[tuple[str, Any]] = []
    i, n = 0, len(kaynak)
    while i < n:
        c = kaynak[i]
        if c.isspace():
            i += 1
        elif c in "\"'":
            j, parca = i + 1, []
            while j < n and kaynak[j] != c:
                if kaynak[j] == "\\" and j + 1 < n:
                    k = kaynak[j + 1]
                    parca.append({"n": "\n", "t": "\t"}.get(k, k)); j += 2
                else:
                    parca.append(kaynak[j]); j += 1
            if j >= n:
                raise FormulHatasi("kapanmayan metin")
            jetonlar.append(("metin", "".join(parca)))
            i = j + 1
        elif c.isdigit() or (c == "." and i + 1 < n and kaynak[i + 1].isdigit()):
            j = i
            while j < n and (kaynak[j].isdigit() or kaynak[j] == "."):
                j += 1
            if j < n and kaynak[j] in "eE" and j + 1 < n and (kaynak[j + 1].isdigit() or kaynak[j + 1] in "+-"):
                j += 2
                while j < n and kaynak[j].isdigit():
                    j += 1
            try:
                jetonlar.append(("sayi", float(kaynak[i:j])))
            except ValueError:
                raise FormulHatasi(f"gecersiz sayi {kaynak[i:j]!r}") from None
            i = j
        elif c.isalpha() or c == "_":
            j = i
            while j < n and (kaynak[j].isalnum() or kaynak[j] == "_"):
                j += 1
            jetonlar.append(("ad", kaynak[i:j]))
            i = j
        else:
            for isl in _ISLECLER:
                if kaynak.startswith(isl, i):
                    jetonlar.append(("islec", isl)); i += len(isl)
                    break
            else:
                raise FormulHatasi(f"beklenmeyen karakter {c!r}")
    jetonlar.append(("son", None))
    return jetonlar


# parser -> AST
# Dugumler: ("s", deger) sabit · ("v", ad) degisken · ("f", ad, [arg]) cagri
#           ("2", islec, a, b) ikili · ("1", islec, a) tekli · ("?", k, a, b) · ("[]", [ogeler])
class _Ayristirici:
    def __init__(self, jetonlar):
        self.j, self.i = jetonlar, 0

    def bak(self, kayma=0):
        return self.j[min(self.i + kayma, len(self.j) - 1)]

    def al(self):
        t = self.j[self.i]; self.i += 1; return t

    def bekle(self, isl):
        t = self.al()
        if t != ("islec", isl):
            raise FormulHatasi(f"'{isl}' bekleniyordu, {t[1]!r} geldi")

    def islec_mi(self, *adaylar):
        t = self.bak()
        return (t[0] == "islec" and t[1] in adaylar) or (t[0] == "ad" and t[1] in adaylar)

    def ifade(self):
        k = self.veya()
        if self.islec_mi("?"):
            self.al()
            a = self.ifade()
            self.bekle(":")
            return ("?", k, a, self.ifade())
        return k

    def veya(self):
        a = self.ve()
        while self.islec_mi("or", "||"):
            self.al(); a = ("2", "or", a, self.ve())
        return a

    def ve(self):
        a = self.karsilastir()
        while self.islec_mi("and", "&&"):
            self.al(); a = ("2", "and", a, self.karsilastir())
        return a

    def karsilastir(self):
        a = self.toplam()
        while self.islec_mi("==", "!=", "<", ">", "<=", ">="):
            a = ("2", self.al()[1], a, self.toplam())
        return a

    def toplam(self):
        a = self.carpim()
        while self.islec_mi("+", "-"):
            a = ("2", self.al()[1], a, self.carpim())
        return a

    def carpim(self):
        a = self.tekli()
        while self.islec_mi("*", "/", "%"):
            a = ("2", self.al()[1], a, self.tekli())
        return a

    def tekli(self):
        if self.islec_mi("-", "!", "not"):
            isl = self.al()[1]
            return ("1", "-" if isl == "-" else "!", self.tekli())
        if self.islec_mi("+"):
            self.al(); return self.tekli()
        return self.us()

    def us(self):
        a = self.sonek()
        if self.islec_mi("^"):
            self.al(); return ("2", "^", a, self.tekli())
        return a

    def argumanlar(self):
        self.bekle("(")
        liste = []
        if not self.islec_mi(")"):
            liste.append(self.ifade())
            while self.islec_mi(","):
                self.al(); liste.append(self.ifade())
        self.bekle(")")
        return liste

    def sonek(self):
        a = self.birincil()
        while self.islec_mi("."):
            self.al()
            tur, ad = self.al()
            if tur != "ad":
                raise FormulHatasi("'.' sonrasında fonksiyon adı bekleniyordu")
            a = ("f", ad, [a] + (self.argumanlar() if self.islec_mi("(") else []))
        return a

    def birincil(self):
        tur, deger = self.al()
        if tur in ("sayi", "metin"):
            return ("s", deger)
        if (tur, deger) == ("islec", "("):
            ic = self.ifade(); self.bekle(")"); return ic
        if (tur, deger) == ("islec", "["):
            ogeler = []
            if not self.islec_mi("]"):
                ogeler.append(self.ifade())
                while self.islec_mi(","):
                    self.al(); ogeler.append(self.ifade())
            self.bekle("]")
            return ("[]", ogeler)
        if tur == "ad":
            if deger in ("true", "false"):
                return ("s", deger == "true")
            if self.islec_mi("("):
                return ("f", deger, self.argumanlar())
            return ("v", deger)
        raise FormulHatasi("ifade eksik" if tur == "son" else f"beklenmeyen {deger!r}")


@functools.lru_cache(maxsize=512)
def ayristir(kaynak: str):
    p = _Ayristirici(_jeton_cikar(kaynak))
    agac = p.ifade()
    if p.bak()[0] != "son":
        raise FormulHatasi(f"ifade sonunda artik var: {p.bak()[1]!r}")
    return agac


# tip donusumleri
_TARIH_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?")


def tarih_coz(x) -> datetime | Aralik | None:
    """Saklanan tarih degerini ("YYYY-MM-DD", "...THH:MM", "a/b" araligi, ms) cozer."""
    if x is None or x == "":
        return None
    if isinstance(x, (datetime, Aralik)):
        return x
    if isinstance(x, (int, float)) and not isinstance(x, bool):
        return datetime.fromtimestamp(x / 1000)
    s = str(x)
    if "/" in s:
        a, b = s.split("/", 1)
        bas, son = tarih_coz(a), tarih_coz(b)
        if isinstance(bas, datetime) and isinstance(son, datetime):
            return Aralik(bas, son)
    m = _TARIH_RE.match(s.strip())
    if not m:
        return None
    y, a, g, sa, dk, sn = (int(v) if v else 0 for v in m.groups())
    try:
        return datetime(y, a, g, sa, dk, sn)
    except ValueError:
        return None


def _tarih(x) -> datetime:
    t = tarih_coz(x)
    if isinstance(t, Aralik):
        return t.bas
    if t is None:
        raise FormulHatasi(f"tarih bekleniyordu: {_metin(x)!r}")
    return t


def _sayi(x) -> float:
    if isinstance(x, bool): return 1.0 if x else 0.0
    if isinstance(x, (int, float)): return float(x)
    if isinstance(x, datetime): return x.timestamp() * 1000
    if x is None or x == "": return 0.0
    try:
        return float(str(x).replace(",", "."))
    except (TypeError, ValueError):
        raise FormulHatasi(f"sayi bekleniyordu: {_metin(x)!r}") from None


def _tarih_yaz(t: datetime) -> str:
    return t.strftime("%Y-%m-%d") if (t.hour, t.minute, t.second) == (0, 0, 0) else t.strftime("%Y-%m-%d %H:%M")


def _metin(x) -> str:
    if x is None: return ""
    if isinstance(x, bool): return "true" if x else "false"
    if isinstance(x, float):
        if x.is_integer() and abs(x) < 1e15: return str(int(x))
        return f"{x:.10g}"
    if isinstance(x, datetime): return _tarih_yaz(x)
    if isinstance(x, Aralik): return f"{_tarih_yaz(x.bas)} → {_tarih_yaz(x.son)}"
    if isinstance(x, list): return ", ".join(_metin(i) for i in x)
    return str(x)


def _liste(x) -> list:
    if isinstance(x, list): return x
    if x is None or x == "": return []
    return [x]


def _bos(x) -> bool:
    return x is None or x == "" or x == [] or x is False or (isinstance(x, float) and x == 0.0)


def _dogru(x) -> bool:
    return not _bos(x)


def _esit(a, b) -> bool:
    if isinstance(a, datetime) or isinstance(b, datetime):
        try: return _tarih(a) == _tarih(b)
        except FormulHatasi: return False
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return float(a) == float(b)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(_esit(x, y) for x, y in zip(a, b))
    return a == b


def _kiyas(a, b) -> int:
    if isinstance(a, datetime) or isinstance(b, datetime):
        x, y = _tarih(a), _tarih(b)
    elif isinstance(a, str) and isinstance(b, str):
        x, y = a, b
    else:
        x, y = _sayi(a), _sayi(b)
    return (x > y) - (x < y)


def _metin_sinir(s: str) -> str:
    if len(s) > AZAMI_METIN:
        raise FormulHatasi("metin çok uzun")
    return s


# tarih yardimcilari
_BIRIM = {"year": "years", "years": "years", "quarter": "quarters", "quarters": "quarters",
          "month": "months", "months": "months", "week": "weeks", "weeks": "weeks",
          "day": "days", "days": "days", "hour": "hours", "hours": "hours",
          "minute": "minutes", "minutes": "minutes", "second": "seconds", "seconds": "seconds",
          "millisecond": "milliseconds", "milliseconds": "milliseconds"}


def _birim(u) -> str:
    b = _BIRIM.get(_metin(u).strip().lower())
    if not b:
        raise FormulHatasi(f"bilinmeyen zaman birimi {_metin(u)!r}")
    return b


def _ay_ekle(t: datetime, ay: int) -> datetime:
    toplam = t.year * 12 + (t.month - 1) + ay
    y, a = divmod(toplam, 12)
    if not 1 <= y <= 9999:
        raise FormulHatasi("tarih aralık dışında")
    g = min(t.day, calendar.monthrange(y, a + 1)[1])
    return t.replace(year=y, month=a + 1, day=g)


def _tarih_ekle(t: datetime, n: float, birim: str) -> datetime:
    try:
        if birim in ("years", "quarters", "months"):
            carpan = {"years": 12, "quarters": 3, "months": 1}[birim]
            return _ay_ekle(t, int(n) * carpan)
        return t + timedelta(**{birim: n}) if birim != "milliseconds" else t + timedelta(milliseconds=n)
    except OverflowError:
        raise FormulHatasi("tarih aralık dışında") from None


def _ay_farki(a: datetime, b: datetime) -> int:
    fark = (a.year - b.year) * 12 + (a.month - b.month)
    if fark > 0 and (a.day, a.time()) < (b.day, b.time()): fark -= 1
    elif fark < 0 and (a.day, a.time()) > (b.day, b.time()): fark += 1
    return fark


def _tarih_farki(a: datetime, b: datetime, birim: str) -> float:
    if birim == "years": return float(int(_ay_farki(a, b) / 12))
    if birim == "quarters": return float(int(_ay_farki(a, b) / 3))
    if birim == "months": return float(_ay_farki(a, b))
    saniye = (a - b).total_seconds()
    bolen = {"weeks": 604800, "days": 86400, "hours": 3600, "minutes": 60, "seconds": 1, "milliseconds": 0.001}[birim]
    return float(math.trunc(saniye / bolen))


_AYLAR = ["January", "February", "March", "April", "May", "June", "July", "August",
          "September", "October", "November", "December"]
_GUNLER = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
_BICIM_RE = re.compile(r"\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|Do|DD|D|dddd|ddd|HH|H|hh|h|mm|m|ss|s|A|a|Q|W|X|x")


def _tarih_bicimle(t: datetime, bicim: str) -> str:
    """Tarihi moment.js belirteclerinin bir alt kumesiyle bicimlendirir (formatDate)."""
    def degistir(m):
        b = m.group(0)
        if m.group(1) is not None: return m.group(1)
        s12 = t.hour % 12 or 12
        sira = "th" if 11 <= t.day % 100 <= 13 else {1: "st", 2: "nd", 3: "rd"}.get(t.day % 10, "th")
        return {
            "YYYY": f"{t.year:04d}", "YY": f"{t.year % 100:02d}", "MMMM": _AYLAR[t.month - 1],
            "MMM": _AYLAR[t.month - 1][:3], "MM": f"{t.month:02d}", "M": str(t.month),
            "Do": f"{t.day}{sira}", "DD": f"{t.day:02d}", "D": str(t.day),
            "dddd": _GUNLER[t.weekday()], "ddd": _GUNLER[t.weekday()][:3],
            "HH": f"{t.hour:02d}", "H": str(t.hour), "hh": f"{s12:02d}", "h": str(s12),
            "mm": f"{t.minute:02d}", "m": str(t.minute), "ss": f"{t.second:02d}", "s": str(t.second),
            "A": "PM" if t.hour >= 12 else "AM", "a": "pm" if t.hour >= 12 else "am",
            "Q": str((t.month - 1) // 3 + 1), "W": str(t.isocalendar()[1]),
            "X": str(int(t.timestamp())), "x": str(int(t.timestamp() * 1000)),
        }[b]
    return _BICIM_RE.sub(degistir, bicim)


def _sayi_bicimle(x: float, bicim: str | None, hassasiyet: int | None) -> str:
    bicim = (bicim or "").lower()
    if hassasiyet is not None:
        x = round(x, hassasiyet)
    if bicim == "percent":
        return f"{x * 100:,.{hassasiyet or 0}f}%"
    para = {"dollar": "$", "usd": "$", "euro": "€", "eur": "€", "pound": "£", "gbp": "£",
            "yen": "¥", "jpy": "¥", "lira": "₺", "try": "₺", "rupee": "₹", "won": "₩", "yuan": "CN¥"}
    basamak = hassasiyet if hassasiyet is not None else (0 if float(x).is_integer() else 2)
    metin = f"{x:,.{basamak}f}" if bicim in para or bicim == "number_with_commas" else f"{x:.{basamak}f}"
    return para[bicim] + metin if bicim in para else metin


def _regex(desen) -> re.Pattern:
    d = _metin(desen)
    if len(d) > 500:
        raise FormulHatasi("düzenli ifade çok uzun")
    try:
        return re.compile(d)
    except re.error as e:
        raise FormulHatasi(f"gecersiz duzenli ifade: {e}") from None


# yorumlayici
_TEMBEL = {"if", "ifs", "let", "lets", "map", "filter", "find", "findIndex", "some", "every",
           "and", "or", "sort"}


class _Yorumlayici:
    def __init__(self, ozellik_oku: Callable[[str], Any], satir_id: str | None):
        self.ozellik_oku = ozellik_oku
        self.satir_id = satir_id
        self.adim = 0

    def calistir(self, d, ortam: dict):
        self.adim += 1
        if self.adim > AZAMI_ADIM:
            raise FormulHatasi("formül çok fazla adım sürdü (sonsuz döngü?)")
        tur = d[0]
        if tur == "s":
            return d[1]
        if tur == "v":
            if d[1] in ortam: return ortam[d[1]]
            if d[1] in ("pi", "e"): return math.pi if d[1] == "pi" else math.e
            raise FormulHatasi(f"tanimsiz degisken {d[1]!r}")
        if tur == "[]":
            return [self.calistir(x, ortam) for x in d[1]]
        if tur == "?":
            return self.calistir(d[2] if _dogru(self.calistir(d[1], ortam)) else d[3], ortam)
        if tur == "1":
            v = self.calistir(d[2], ortam)
            return -_sayi(v) if d[1] == "-" else not _dogru(v)
        if tur == "2":
            isl = d[1]
            if isl == "and":
                return _dogru(self.calistir(d[2], ortam)) and _dogru(self.calistir(d[3], ortam))
            if isl == "or":
                return _dogru(self.calistir(d[2], ortam)) or _dogru(self.calistir(d[3], ortam))
            return self.ikili(isl, self.calistir(d[2], ortam), self.calistir(d[3], ortam))
        if tur == "f":
            ad, argler = d[1], d[2]
            if ad in _TEMBEL:
                return self.tembel(ad, argler, ortam)
            return self.fonksiyon(ad, [self.calistir(x, ortam) for x in argler])
        raise FormulHatasi("bozuk ifade")

    def ikili(self, isl, a, b):
        if isl == "+":
            if isinstance(a, list) and isinstance(b, list):
                return a + b
            if isinstance(a, str) or isinstance(b, str):
                return _metin_sinir(_metin(a) + _metin(b))
            return _sayi(a) + _sayi(b)
        if isl == "-": return _sayi(a) - _sayi(b)
        if isl == "*": return _sayi(a) * _sayi(b)
        if isl in ("/", "%"):
            bb = _sayi(b)
            if bb == 0: raise FormulHatasi("sıfıra bölme")
            return _sayi(a) / bb if isl == "/" else math.fmod(_sayi(a), bb)
        if isl == "^":
            try:
                return float(_sayi(a) ** _sayi(b))
            except (OverflowError, ZeroDivisionError):
                raise FormulHatasi("us alma sonucu tanımsız") from None
        if isl == "==": return _esit(a, b)
        if isl == "!=": return not _esit(a, b)
        k = _kiyas(a, b)
        return {"<": k < 0, ">": k > 0, "<=": k <= 0, ">=": k >= 0}[isl]

    # tembel (kosullu / lambda) fonksiyonlar
    def tembel(self, ad, argler, ortam):
        c = lambda i, o=ortam: self.calistir(argler[i], o)
        if ad == "if":
            if len(argler) != 3: raise FormulHatasi("if(koşul, doğruysa, yanlışsa)")
            return c(1) if _dogru(c(0)) else c(2)
        if ad == "ifs":
            if len(argler) < 2: raise FormulHatasi("ifs(koşul1, değer1, ..., varsayılan)")
            for i in range(0, len(argler) - 1, 2):
                if _dogru(c(i)): return c(i + 1)
            return c(len(argler) - 1) if len(argler) % 2 else None
        if ad in ("and", "or"):
            if ad == "and": return all(_dogru(c(i)) for i in range(len(argler)))
            return any(_dogru(c(i)) for i in range(len(argler)))
        if ad in ("let", "lets"):
            if len(argler) < 3 or len(argler) % 2 == 0:
                raise FormulHatasi(f"{ad}(ad, deger, ..., ifade)")
            yeni = dict(ortam)
            for i in range(0, len(argler) - 1, 2):
                if argler[i][0] != "v": raise FormulHatasi(f"{ad}: degisken adi bekleniyordu")
                yeni[argler[i][1]] = self.calistir(argler[i + 1], yeni)
            return self.calistir(argler[-1], yeni)
        # liste + lambda: map(liste, ifade); ifadede current ve index kullanilir
        if len(argler) not in (1, 2):
            raise FormulHatasi(f"{ad}(liste, ifade)")
        liste = _liste(c(0))
        if ad == "sort":
            if len(argler) == 1:
                return sorted(liste, key=functools.cmp_to_key(_kiyas))
            anahtarlar = [self.calistir(argler[1], {**ortam, "current": x, "index": float(i)}) for i, x in enumerate(liste)]
            sira = sorted(range(len(liste)), key=functools.cmp_to_key(lambda i, j: _kiyas(anahtarlar[i], anahtarlar[j])))
            return [liste[i] for i in sira]
        if len(argler) != 2:
            raise FormulHatasi(f"{ad}(liste, ifade)")
        f = lambda i, x: self.calistir(argler[1], {**ortam, "current": x, "index": float(i)})
        if ad == "map": return [f(i, x) for i, x in enumerate(liste)]
        if ad == "filter": return [x for i, x in enumerate(liste) if _dogru(f(i, x))]
        if ad == "find": return next((x for i, x in enumerate(liste) if _dogru(f(i, x))), None)
        if ad == "findIndex": return next((float(i) for i, x in enumerate(liste) if _dogru(f(i, x))), -1.0)
        if ad == "some": return any(_dogru(f(i, x)) for i, x in enumerate(liste))
        if ad == "every": return all(_dogru(f(i, x)) for i, x in enumerate(liste))
        raise FormulHatasi(f"bilinmeyen fonksiyon {ad!r}")

    # hevesli fonksiyonlar
    def fonksiyon(self, ad, a):
        f = _FONKSIYONLAR.get(ad)
        if f is None:
            if ad == "prop":
                if len(a) != 1: raise FormulHatasi('prop("Özellik adı")')
                return self.ozellik_oku(_metin(a[0]))
            if ad == "id":
                return self.satir_id or "" if not a else _metin(a[0])
            raise FormulHatasi(f"bilinmeyen fonksiyon {ad!r}")
        en_az, en_cok, govde = f
        if len(a) < en_az or (en_cok is not None and len(a) > en_cok):
            beklenen = str(en_az) if en_az == en_cok else f"{en_az}-{en_cok if en_cok is not None else '∞'}"
            raise FormulHatasi(f"{ad}() {beklenen} arguman alir, {len(a)} verildi")
        sonuc = govde(*a)
        if isinstance(sonuc, list) and len(sonuc) > AZAMI_LISTE:
            raise FormulHatasi("liste çok uzun")
        return sonuc


def _tum_sayilar(a):
    out = []
    for x in a:
        out.extend(_sayi(y) for y in _liste(x)) if isinstance(x, list) else out.append(_sayi(x))
    return out


def _round(x, h=0):
    h = int(_sayi(h)); x = _sayi(x)
    return float(math.floor(x * 10 ** h + 0.5) / 10 ** h)


def _substring(s, bas, son=None):
    s = _metin(s)
    return s[int(_sayi(bas)):(int(_sayi(son)) if son is not None else None)]


def _slice(l, bas, son=None):
    if isinstance(l, str): return _substring(l, bas, son)
    return _liste(l)[int(_sayi(bas)):(int(_sayi(son)) if son is not None else None)]


def _at(l, i):
    l = _liste(l) if not isinstance(l, str) else list(l)
    i = int(_sayi(i))
    return l[i] if -len(l) <= i < len(l) else None


def _flat(l):
    out = []
    for x in _liste(l):
        out.extend(x) if isinstance(x, list) else out.append(x)
    return out


def _unique(l):
    out = []
    for x in _liste(l):
        if not any(_esit(x, y) for y in out): out.append(x)
    return out


def _contains(a, b):
    if isinstance(a, list): return any(_esit(x, b) for x in a)
    return _metin(b) in _metin(a)


def _pad(s, n, p, bas):
    s, n, p = _metin(s), int(_sayi(n)), _metin(p) or " "
    if n > AZAMI_METIN: raise FormulHatasi("metin çok uzun")
    eksik = max(0, n - len(s))
    dolgu = (p * (eksik // len(p) + 1))[:eksik]
    return dolgu + s if bas else s + dolgu


def _repeat(s, n):
    n = int(_sayi(n))
    if n < 0 or len(_metin(s)) * n > AZAMI_METIN: raise FormulHatasi("repeat sonucu çok uzun")
    return _metin(s) * n


def _concat(*a):
    if all(isinstance(x, list) for x in a):
        return [y for x in a for y in x]
    return _metin_sinir("".join(_metin(x) for x in a))


def _date_range(a, b):
    return Aralik(_tarih(a), _tarih(b))


def _date_start(d):
    t = tarih_coz(d)
    return t.bas if isinstance(t, Aralik) else _tarih(d)


def _date_end(d):
    t = tarih_coz(d)
    return t.son if isinstance(t, Aralik) else _tarih(d)


def _parse_date(s):
    t = tarih_coz(_metin(s))
    if t is None: raise FormulHatasi(f"tarih okunamadi: {_metin(s)!r}")
    return t


def _bolme(a, b):
    if _sayi(b) == 0: raise FormulHatasi("sıfıra bölme")
    return _sayi(a) / _sayi(b)


def _log(f):
    def g(x):
        v = _sayi(x)
        if v <= 0: raise FormulHatasi("logaritma pozitif sayı ister")
        return f(v)
    return g


def _sqrt(x):
    v = _sayi(x)
    if v < 0: raise FormulHatasi("negatif sayının karekökü")
    return math.sqrt(v)


def _to_number(x):
    if isinstance(x, datetime): return x.timestamp() * 1000
    if isinstance(x, bool): return 1.0 if x else 0.0
    try: return _sayi(x)
    except FormulHatasi:
        m = re.search(r"-?\d+(?:[.,]\d+)?", _metin(x))
        return float(m.group(0).replace(",", ".")) if m else None


def _ortalama(*a):
    s = _tum_sayilar(a)
    return statistics.fmean(s) if s else None


def _ortanca(*a):
    s = _tum_sayilar(a)
    return float(statistics.median(s)) if s else None


# ad: (en az arguman, en cok arguman | None, fonksiyon)
_FONKSIYONLAR: dict[str, tuple[int, int | None, Callable]] = {
    # mantik
    "empty": (1, 1, _bos), "not": (1, 1, lambda x: not _dogru(x)),
    "equal": (2, 2, _esit), "unequal": (2, 2, lambda a, b: not _esit(a, b)),
    # metin
    "length": (1, 1, lambda x: float(len(x)) if isinstance(x, (list, str)) else float(len(_metin(x)))),
    "substring": (2, 3, _substring), "contains": (2, 2, _contains),
    "test": (2, 2, lambda s, p: bool(_regex(p).search(_metin(s)))),
    "match": (2, 2, lambda s, p: [m.group(0) for m in _regex(p).finditer(_metin(s))]),
    "replace": (3, 3, lambda s, p, r: _regex(p).sub(_metin(r).replace("$", "\\"), _metin(s), count=1)),
    "replaceAll": (3, 3, lambda s, p, r: _metin_sinir(_regex(p).sub(_metin(r).replace("$", "\\"), _metin(s)))),
    "lower": (1, 1, lambda s: _metin(s).lower()), "upper": (1, 1, lambda s: _metin(s).upper()),
    "trim": (1, 1, lambda s: _metin(s).strip()), "repeat": (2, 2, _repeat),
    "padStart": (2, 3, lambda s, n, p=" ": _pad(s, n, p, True)),
    "padEnd": (2, 3, lambda s, n, p=" ": _pad(s, n, p, False)),
    "link": (2, 2, lambda etiket, url: _metin(etiket)),
    "style": (1, None, lambda s, *_: _metin(s)), "unstyle": (1, 2, lambda s, *_: _metin(s)),
    "format": (1, 1, _metin), "concat": (1, None, _concat),
    "join": (1, 2, lambda l, ayrac="": _metin_sinir(_metin(ayrac).join(_metin(x) for x in _liste(l)))),
    "split": (1, 2, lambda s, ayrac=" ": _metin(s).split(_metin(ayrac)) if _metin(ayrac) else list(_metin(s))),
    # sayi
    "add": (2, 2, lambda a, b: _sayi(a) + _sayi(b)), "subtract": (2, 2, lambda a, b: _sayi(a) - _sayi(b)),
    "multiply": (2, 2, lambda a, b: _sayi(a) * _sayi(b)), "divide": (2, 2, _bolme),
    "mod": (2, 2, lambda a, b: math.fmod(_sayi(a), _sayi(b)) if _sayi(b) else _bolme(a, b)),
    "pow": (2, 2, lambda a, b: float(_sayi(a) ** _sayi(b))),
    "min": (1, None, lambda *a: min(_tum_sayilar(a), default=None)),
    "max": (1, None, lambda *a: max(_tum_sayilar(a), default=None)),
    "sum": (1, None, lambda *a: float(sum(_tum_sayilar(a)))),
    "mean": (1, None, _ortalama), "median": (1, None, _ortanca),
    "abs": (1, 1, lambda x: abs(_sayi(x))), "round": (1, 2, _round),
    "ceil": (1, 1, lambda x: float(math.ceil(_sayi(x)))), "floor": (1, 1, lambda x: float(math.floor(_sayi(x)))),
    "sqrt": (1, 1, _sqrt), "cbrt": (1, 1, lambda x: math.copysign(abs(_sayi(x)) ** (1 / 3), _sayi(x))),
    "exp": (1, 1, lambda x: math.exp(min(_sayi(x), 700))), "ln": (1, 1, _log(math.log)),
    "log10": (1, 1, _log(math.log10)), "log2": (1, 1, _log(math.log2)),
    "sign": (1, 1, lambda x: float((_sayi(x) > 0) - (_sayi(x) < 0))),
    "pi": (0, 0, lambda: math.pi), "e": (0, 0, lambda: math.e),
    "toNumber": (1, 1, _to_number),
    "formatNumber": (1, 3, lambda x, b=None, h=None: _sayi_bicimle(_sayi(x), _metin(b) if b else None, int(_sayi(h)) if h is not None else None)),
    # tarih
    "now": (0, 0, lambda: datetime.now().replace(second=0, microsecond=0)),
    "today": (0, 0, lambda: datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)),
    "minute": (1, 1, lambda d: float(_tarih(d).minute)), "hour": (1, 1, lambda d: float(_tarih(d).hour)),
    "day": (1, 1, lambda d: float(_tarih(d).isoweekday())),      # 1 = Pazartesi ... 7 = Pazar
    "date": (1, 1, lambda d: float(_tarih(d).day)), "week": (1, 1, lambda d: float(_tarih(d).isocalendar()[1])),
    "month": (1, 1, lambda d: float(_tarih(d).month)), "year": (1, 1, lambda d: float(_tarih(d).year)),
    "dateAdd": (3, 3, lambda d, n, u: _tarih_ekle(_tarih(d), _sayi(n), _birim(u))),
    "dateSubtract": (3, 3, lambda d, n, u: _tarih_ekle(_tarih(d), -_sayi(n), _birim(u))),
    "dateBetween": (3, 3, lambda a, b, u: _tarih_farki(_tarih(a), _tarih(b), _birim(u))),
    "dateRange": (2, 2, _date_range), "dateStart": (1, 1, _date_start), "dateEnd": (1, 1, _date_end),
    "timestamp": (1, 1, lambda d: float(int(_tarih(d).timestamp() * 1000))),
    "fromTimestamp": (1, 1, lambda ms: datetime.fromtimestamp(_sayi(ms) / 1000)),
    "formatDate": (1, 2, lambda d, b="MMMM D, YYYY": _tarih_bicimle(_tarih(d), _metin(b))),
    "parseDate": (1, 1, _parse_date),
    "dateDiff": (2, 2, lambda a, b: _tarih_farki(_tarih(a), _tarih(b), "days")),   # eski formuller icin: gun cinsinden fark
    # liste
    "at": (2, 2, _at), "first": (1, 1, lambda l: _at(l, 0)), "last": (1, 1, lambda l: _at(l, -1)),
    "slice": (2, 3, _slice), "reverse": (1, 1, lambda l: _metin(l)[::-1] if isinstance(l, str) else list(reversed(_liste(l)))),
    "unique": (1, 1, _unique), "includes": (2, 2, lambda l, v: any(_esit(x, v) for x in _liste(l))),
    "flat": (1, 1, _flat), "count": (1, 1, lambda l: float(len(_liste(l)))),
    # kisi
    "name": (1, 1, lambda k: _metin(k)), "email": (1, 1, lambda k: ""),
}

FONKSIYON_ADLARI = sorted(set(_FONKSIYONLAR) | _TEMBEL | {"prop", "id"})


def _cikti(x):
    """Sonucu JSON'a uygun hale getirir (tarih -> metin, tam sayi float'lari korunur)."""
    if isinstance(x, (datetime, Aralik)): return _metin(x)
    if isinstance(x, list): return [_cikti(i) for i in x]
    if isinstance(x, float) and (math.isnan(x) or math.isinf(x)): raise FormulHatasi("sonuç tanımsız (NaN/sonsuz)")
    return x


def degerlendir(kaynak: str, ozellik_oku: Callable[[str], Any], satir_id: str | None = None) -> Any:
    """Formulu degerlendirir. Hata olursa FormulHatasi atar."""
    if not kaynak or not kaynak.strip():
        return None
    if len(kaynak) > 4000:
        raise FormulHatasi("formül çok uzun")
    try:
        agac = ayristir(kaynak)
        return _cikti(_Yorumlayici(ozellik_oku, satir_id).calistir(agac, {}))
    except RecursionError:
        raise FormulHatasi("formül çok derin iç içe") from None
