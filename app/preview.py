"""Bookmark preview: reads a page title, description, cover image, and icon.

Limits: HTTP/HTTPS only, 5-second timeout, 512 KB maximum, and up to 3 redirects;
requests to local, private, or reserved addresses are blocked. The name is resolved once and
the connection is made to the checked IP, so a name that later resolves to another IP
(DNS rebinding) has no effect.
"""
import http.client
import ipaddress
import re
import socket
import ssl
import zlib
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

MAX_BYTES = 512 * 1024
TIMEOUT = 5
MAX_REDIRECTS = 3
AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Potion-Bookmark/1.0"


class PreviewError(Exception):
    pass


def _ip_safe(ip) -> bool:
    """Only globally routable IP addresses are allowed. Embedded IPv4 addresses in IPv6 are also checked."""
    if ip.version == 6:
        embedded = ip.ipv4_mapped or ip.sixtofour or (ip.teredo[1] if ip.teredo else None)
        if embedded is not None and not _ip_safe(embedded):
            return False
    return ip.is_global and not (ip.is_private or ip.is_loopback or ip.is_link_local
                                 or ip.is_reserved or ip.is_multicast or ip.is_unspecified)


def _safe_ip(host: str, port: int) -> str:
    try:
        addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError):
        raise PreviewError("Hostname could not be resolved")
    if not addresses:
        raise PreviewError("Hostname could not be resolved")
    for *_, sockaddr in addresses:
        try:
            ip = ipaddress.ip_address(sockaddr[0].split("%")[0])
        except ValueError:
            raise PreviewError("Invalid IP address")
        if not _ip_safe(ip):
            raise PreviewError("Preview requests to local or private network addresses are not allowed")
    return addresses[0][4][0]


class _SabitHTTP(http.client.HTTPConnection):
    def __init__(self, host, ip, port):
        super().__init__(host, port, timeout=TIMEOUT)
        self._ip = ip

    def connect(self):
        self.sock = socket.create_connection((self._ip, self.port), self.timeout)


class _SabitHTTPS(http.client.HTTPSConnection):
    def __init__(self, host, ip, port):
        super().__init__(host, port, timeout=TIMEOUT, context=ssl.create_default_context())
        self._ip = ip

    def connect(self):
        raw = socket.create_connection((self._ip, self.port), self.timeout)
        self.sock = self._context.wrap_socket(raw, server_hostname=self.host)


def _fetch(url: str) -> tuple[str, str, str]:
    """(last url, html text, content type)"""
    for _ in range(MAX_REDIRECTS + 1):
        p = urlsplit(url)
        if p.scheme not in ("http", "https") or not p.hostname:
            raise PreviewError("Only HTTP and HTTPS links can be previewed")
        if p.username or p.password:
            raise PreviewError("URLs containing user credentials cannot be previewed")
        try:
            port = p.port or (443 if p.scheme == "https" else 80)
        except ValueError:
            raise PreviewError("invalid port")
        ip = _safe_ip(p.hostname, port)
        class_name = _SabitHTTPS if p.scheme == "https" else _SabitHTTP
        conn = class_name(p.hostname, ip, port)
        path_value = (p.path or "/") + (f"?{p.query}" if p.query else "")
        try:
            conn.request("GET", path_value, headers={
                "Host": p.hostname + (f":{p.port}" if p.port else ""), "User-Agent": AGENT,
                "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
                "Accept-Language": "en-US,en;q=0.8", "Accept-Encoding": "gzip, identity"})
            r = conn.getresponse()
            if r.status in (301, 302, 303, 307, 308):
                new = r.getheader("Location")
                if not new:
                    raise PreviewError("Redirect location is missing")
                url = urljoin(url, new)
                continue
            if r.status != 200:
                raise PreviewError(f"Server returned status code {r.status}")
            type_name = (r.getheader("Content-Type") or "").lower()
            if "html" not in type_name:
                return url, "", type_name
            data = r.read(MAX_BYTES)
            if (r.getheader("Content-Encoding") or "").lower() == "gzip":
                data = zlib.decompressobj(16 + zlib.MAX_WBITS).decompress(data, MAX_BYTES * 4)
            code = None
            m = re.search(r"charset=([\w-]+)", type_name)
            if m:
                code = m.group(1)
            else:
                m = re.search(rb"<meta[^>]+charset=[\"']?([\w-]+)", data[:4096], re.I)
                code = m.group(1).decode("ascii", "replace") if m else None
            try:
                text = data.decode(code or "utf-8", errors="replace")
            except LookupError:
                text = data.decode("utf-8", errors="replace")
            return url, text, type_name
        except (OSError, http.client.HTTPException, zlib.error) as e:
            raise PreviewError(f"Connection failed: {e.__class__.__name__}")
        finally:
            conn.close()
    raise PreviewError("Too many redirects")


class _Reader(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.icons: list[tuple[str, str]] = []
        self.title = ""
        self._in_title = False
        self.done_flag = False

    def handle_starttag(self, tag, attribute):
        if self.done_flag:
            return
        a = {k.lower(): (v or "") for k, v in attribute}
        if tag == "meta":
            ad = (a.get("property") or a.get("name") or "").lower()
            if ad and a.get("content") and ad not in self.meta:
                self.meta[ad] = a["content"].strip()
        elif tag == "link" and "icon" in a.get("rel", "").lower() and a.get("href"):
            self.icons.append((a.get("rel", "").lower(), a["href"]))
        elif tag == "title":
            self._in_title = True
        elif tag == "body":
            self.done_flag = True

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False
        elif tag == "head":
            self.done_flag = True

    def handle_data(self, data):
        if self._in_title and len(self.title) < 400:
            self.title += data


def _absolute(base: str, address: str) -> str | None:
    if not address:
        return None
    u = urljoin(base, address.strip())
    return u if urlsplit(u).scheme in ("http", "https") and len(u) <= 2000 else None


def preview_page(url: str) -> dict:
    url = (url or "").strip()[:2000]
    if re.match(r"^[a-z][a-z0-9+.-]*:(?!\d)", url, re.I) and not re.match(r"^https?://", url, re.I):
        raise PreviewError("Only HTTP and HTTPS links can be previewed")
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    last, text, type_name = _fetch(url)
    p = urlsplit(last)
    root = f"{p.scheme}://{p.netloc}"
    if not text:
        ad = p.path.rsplit("/", 1)[-1] or p.hostname
        cover = last if type_name.startswith("image/") else None
        return {"url": last, "title": ad, "description": "", "cover": cover, "icon": root + "/favicon.ico"}
    o = _Reader()
    try:
        o.feed(text)
    except Exception:   # broken HTML: continue with what was read up to that point
        pass
    m = o.meta
    title = m.get("og:title") or m.get("twitter:title") or " ".join(o.title.split()) or p.hostname
    description = m.get("og:description") or m.get("twitter:description") or m.get("description") or ""
    cover = _absolute(last, m.get("og:image") or m.get("og:image:url") or m.get("twitter:image") or "")
    icon = None
    for preference in ("apple-touch-icon", "icon"):
        for rel, href in o.icons:
            if preference in rel:
                icon = _absolute(last, href)
                break
        if icon:
            break
    return {"url": last, "title": title[:300], "description": " ".join(description.split())[:400],
            "site": (m.get("og:site_name") or "")[:100], "cover": cover, "icon": icon or root + "/favicon.ico"}
