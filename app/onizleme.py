"""Yer imi onizlemesi: bir sayfanin basligini, aciklamasini, kapak resmini ve simgesini okur.

Sinirlar: yalniz http/https, 5 sn zaman asimi, en fazla 512 KB, en fazla 3 yonlendirme,
yerel/ozel/ayrilmis adreslere istek yapilmaz. Ad bir kez cozulur ve baglanti denetlenen
IP'ye kurulur; boylece denetimden sonra adin baska bir IP'ye donmesi (DNS rebinding) etkisiz kalir.
"""
import http.client
import ipaddress
import re
import socket
import ssl
import zlib
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

AZAMI_BAYT = 512 * 1024
ZAMAN_ASIMI = 5
AZAMI_YONLENDIRME = 3
AJAN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Potion-YerImi/1.0"


class OnizlemeHatasi(Exception):
    pass


def _ip_guvenli(ip) -> bool:
    """Yalniz internete acik (global) adresler. IPv6 icine gomulu IPv4 de denetlenir."""
    if ip.version == 6:
        gomulu = ip.ipv4_mapped or ip.sixtofour or (ip.teredo[1] if ip.teredo else None)
        if gomulu is not None and not _ip_guvenli(gomulu):
            return False
    return ip.is_global and not (ip.is_private or ip.is_loopback or ip.is_link_local
                                 or ip.is_reserved or ip.is_multicast or ip.is_unspecified)


def _guvenli_ip(host: str, port: int) -> str:
    try:
        adresler = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError):
        raise OnizlemeHatasi("adres çözülemedi")
    if not adresler:
        raise OnizlemeHatasi("adres çözülemedi")
    for *_, sockaddr in adresler:
        try:
            ip = ipaddress.ip_address(sockaddr[0].split("%")[0])
        except ValueError:
            raise OnizlemeHatasi("geçersiz adres")
        if not _ip_guvenli(ip):
            raise OnizlemeHatasi("yerel ya da özel ağ adreslerine önizleme isteği yapılmaz")
    return adresler[0][4][0]


class _SabitHTTP(http.client.HTTPConnection):
    def __init__(self, host, ip, port):
        super().__init__(host, port, timeout=ZAMAN_ASIMI)
        self._ip = ip

    def connect(self):
        self.sock = socket.create_connection((self._ip, self.port), self.timeout)


class _SabitHTTPS(http.client.HTTPSConnection):
    def __init__(self, host, ip, port):
        super().__init__(host, port, timeout=ZAMAN_ASIMI, context=ssl.create_default_context())
        self._ip = ip

    def connect(self):
        ham = socket.create_connection((self._ip, self.port), self.timeout)
        self.sock = self._context.wrap_socket(ham, server_hostname=self.host)


def _getir(url: str) -> tuple[str, str, str]:
    """(son url, html metni, icerik tipi)"""
    for _ in range(AZAMI_YONLENDIRME + 1):
        p = urlsplit(url)
        if p.scheme not in ("http", "https") or not p.hostname:
            raise OnizlemeHatasi("yalnız http ve https bağlantıları önizlenir")
        if p.username or p.password:
            raise OnizlemeHatasi("kullanıcı bilgisi içeren bağlantılar önizlenmez")
        try:
            port = p.port or (443 if p.scheme == "https" else 80)
        except ValueError:
            raise OnizlemeHatasi("geçersiz port")
        ip = _guvenli_ip(p.hostname, port)
        sinif = _SabitHTTPS if p.scheme == "https" else _SabitHTTP
        conn = sinif(p.hostname, ip, port)
        yol = (p.path or "/") + (f"?{p.query}" if p.query else "")
        try:
            conn.request("GET", yol, headers={
                "Host": p.hostname + (f":{p.port}" if p.port else ""), "User-Agent": AJAN,
                "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
                "Accept-Language": "tr,en;q=0.8", "Accept-Encoding": "gzip, identity"})
            r = conn.getresponse()
            if r.status in (301, 302, 303, 307, 308):
                yeni = r.getheader("Location")
                if not yeni:
                    raise OnizlemeHatasi("yönlendirme adresi yok")
                url = urljoin(url, yeni)
                continue
            if r.status != 200:
                raise OnizlemeHatasi(f"sunucu {r.status} döndürdü")
            tur = (r.getheader("Content-Type") or "").lower()
            if "html" not in tur:
                return url, "", tur
            veri = r.read(AZAMI_BAYT)
            if (r.getheader("Content-Encoding") or "").lower() == "gzip":
                veri = zlib.decompressobj(16 + zlib.MAX_WBITS).decompress(veri, AZAMI_BAYT * 4)
            kod = None
            m = re.search(r"charset=([\w-]+)", tur)
            if m:
                kod = m.group(1)
            else:
                m = re.search(rb"<meta[^>]+charset=[\"']?([\w-]+)", veri[:4096], re.I)
                kod = m.group(1).decode("ascii", "replace") if m else None
            try:
                metin = veri.decode(kod or "utf-8", errors="replace")
            except LookupError:
                metin = veri.decode("utf-8", errors="replace")
            return url, metin, tur
        except (OSError, http.client.HTTPException, zlib.error) as e:
            raise OnizlemeHatasi(f"bağlantı kurulamadı: {e.__class__.__name__}")
        finally:
            conn.close()
    raise OnizlemeHatasi("çok fazla yönlendirme")


class _Okuyucu(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.ikonlar: list[tuple[str, str]] = []
        self.baslik = ""
        self._baslikta = False
        self.bitti = False

    def handle_starttag(self, etiket, nitelik):
        if self.bitti:
            return
        a = {k.lower(): (v or "") for k, v in nitelik}
        if etiket == "meta":
            ad = (a.get("property") or a.get("name") or "").lower()
            if ad and a.get("content") and ad not in self.meta:
                self.meta[ad] = a["content"].strip()
        elif etiket == "link" and "icon" in a.get("rel", "").lower() and a.get("href"):
            self.ikonlar.append((a.get("rel", "").lower(), a["href"]))
        elif etiket == "title":
            self._baslikta = True
        elif etiket == "body":
            self.bitti = True

    def handle_endtag(self, etiket):
        if etiket == "title":
            self._baslikta = False
        elif etiket == "head":
            self.bitti = True

    def handle_data(self, veri):
        if self._baslikta and len(self.baslik) < 400:
            self.baslik += veri


def _mutlak(taban: str, adres: str) -> str | None:
    if not adres:
        return None
    u = urljoin(taban, adres.strip())
    return u if urlsplit(u).scheme in ("http", "https") and len(u) <= 2000 else None


def onizle(url: str) -> dict:
    url = (url or "").strip()[:2000]
    if re.match(r"^[a-z][a-z0-9+.-]*:(?!\d)", url, re.I) and not re.match(r"^https?://", url, re.I):
        raise OnizlemeHatasi("yalnız http ve https bağlantıları önizlenir")
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    son, metin, tur = _getir(url)
    p = urlsplit(son)
    kok = f"{p.scheme}://{p.netloc}"
    if not metin:
        ad = p.path.rsplit("/", 1)[-1] or p.hostname
        kapak = son if tur.startswith("image/") else None
        return {"url": son, "baslik": ad, "aciklama": "", "kapak": kapak, "ikon": kok + "/favicon.ico"}
    o = _Okuyucu()
    try:
        o.feed(metin)
    except Exception:   # bozuk HTML: o ana kadar okunanla devam
        pass
    m = o.meta
    baslik = m.get("og:title") or m.get("twitter:title") or " ".join(o.baslik.split()) or p.hostname
    aciklama = m.get("og:description") or m.get("twitter:description") or m.get("description") or ""
    kapak = _mutlak(son, m.get("og:image") or m.get("og:image:url") or m.get("twitter:image") or "")
    ikon = None
    for tercih in ("apple-touch-icon", "icon"):
        for rel, href in o.ikonlar:
            if tercih in rel:
                ikon = _mutlak(son, href)
                break
        if ikon:
            break
    return {"url": son, "baslik": baslik[:300], "aciklama": " ".join(aciklama.split())[:400],
            "site": (m.get("og:site_name") or "")[:100], "kapak": kapak, "ikon": ikon or kok + "/favicon.ico"}
