"""Masaustu entegrasyonu: tek ornek kilidi, oturum acilisinda baslatma, potion:// baglantilari,
pencere efektleri, toplanti algilama ve tanilama.

Kayit defterine yalnizca HKCU (o anki kullanici) altina yazar; yonetici yetkisi istemez ve
yalnizca kullanici ayarlardan acip kapattiginda calisir.
"""
from __future__ import annotations

import json
import os
import re
import sys
import urllib.request
from typing import Callable

UYGULAMA_ADI = "Potion"
PROTOKOL = "potion"
_RUN_ANAHTARI = r"Software\Microsoft\Windows\CurrentVersion\Run"
_SINIF_ANAHTARI = rf"Software\Classes\{PROTOKOL}"
_SAYFA_RE = re.compile(r"^[0-9a-fA-F-]{36}$")

_mutex = None
pencere_one_getir: Callable[[str | None], None] | None = None   # main.py pencere olusunca doldurur


def windows_mu() -> bool:
    return sys.platform == "win32"


def exe_yolu() -> str | None:
    """Paketlenmis exe'nin yolu; gelistirme modunda (python -m app.main) None."""
    return sys.executable if getattr(sys, "frozen", False) else None


# derin baglanti
def sayfa_argumani(argv: list[str]) -> str | None:
    """`potion://<id>`, `potion://sayfa/<id>` ya da `--sayfa <id>` argumanindan sayfa id'sini okur."""
    for i, a in enumerate(argv):
        aday = None
        if a.lower().startswith(PROTOKOL + "://"):
            aday = a[len(PROTOKOL) + 3:].strip("/").split("/")[-1].split("?")[0]
        elif a == "--sayfa" and i + 1 < len(argv):
            aday = argv[i + 1]
        if aday and _SAYFA_RE.match(aday):
            return aday.lower()
    return None


# tek ornek kilidi
def _durum_dosyasi(veri_klasoru: str) -> str:
    return os.path.join(veri_klasoru, "calisiyor.json")


def tek_ornek_kilidi() -> bool:
    """Ilk ornekse True doner. Windows'ta isimli mutex kullanir."""
    global _mutex
    if not windows_mu():
        return True
    import ctypes
    from ctypes import wintypes
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.CreateMutexW.argtypes = (wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR)
    k32.CreateMutexW.restype = wintypes.HANDLE
    _mutex = k32.CreateMutexW(None, False, f"Local\\{UYGULAMA_ADI}-TekOrnek")
    return ctypes.get_last_error() != 183          # ERROR_ALREADY_EXISTS


def calisan_ornegi_kaydet(veri_klasoru: str, port: int, belirtec: str) -> None:
    with open(_durum_dosyasi(veri_klasoru), "w", encoding="utf-8") as f:
        json.dump({"port": port, "pid": os.getpid(), "belirtec": belirtec}, f)


def calisan_ornege_bildir(veri_klasoru: str, sayfa_id: str | None) -> bool:
    """Calisan ornege haber verir: penceresini one getirir ve istenen sayfayi acar."""
    try:
        with open(_durum_dosyasi(veri_klasoru), encoding="utf-8") as f:
            d = json.load(f)
        istek = urllib.request.Request(
            f"http://127.0.0.1:{int(d['port'])}/api/masaustu/one-gel",
            data=json.dumps({"sayfa": sayfa_id}).encode(),
            headers={"Content-Type": "application/json", "X-Ornek-Belirteci": str(d["belirtec"])},
            method="POST")
        with urllib.request.urlopen(istek, timeout=3) as y:
            return y.status == 200
    except (OSError, ValueError, KeyError):
        return False


# oturum acilisinda baslat
def _winreg():
    import winreg
    return winreg


def baslangicta_ac_durumu() -> bool:
    if not windows_mu():
        return False
    winreg = _winreg()
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _RUN_ANAHTARI) as k:
            deger, _ = winreg.QueryValueEx(k, UYGULAMA_ADI)
            return bool(deger)
    except OSError:
        return False


def baslangicta_ac(acik: bool) -> None:
    exe = exe_yolu()
    if not windows_mu() or not exe:
        raise RuntimeError("yalnızca paketlenmiş exe'de (Windows) kullanılabilir")
    winreg = _winreg()
    with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, _RUN_ANAHTARI, 0, winreg.KEY_SET_VALUE) as k:
        if acik:
            winreg.SetValueEx(k, UYGULAMA_ADI, 0, winreg.REG_SZ, f'"{exe}"')
        else:
            try:
                winreg.DeleteValue(k, UYGULAMA_ADI)
            except FileNotFoundError:
                pass


# potion:// protokolu
def protokol_kayitli_mi() -> bool:
    if not windows_mu():
        return False
    winreg = _winreg()
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _SINIF_ANAHTARI + r"\shell\open\command") as k:
            deger, _ = winreg.QueryValueEx(k, "")
            exe = exe_yolu()
            return bool(deger) and (exe is None or exe.lower() in deger.lower())
    except OSError:
        return False


def protokol_kaydet(acik: bool) -> None:
    exe = exe_yolu()
    if not windows_mu() or not exe:
        raise RuntimeError("yalnızca paketlenmiş exe'de (Windows) kullanılabilir")
    winreg = _winreg()
    if acik:
        with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, _SINIF_ANAHTARI, 0, winreg.KEY_SET_VALUE) as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, "URL:Potion")
            winreg.SetValueEx(k, "URL Protocol", 0, winreg.REG_SZ, "")
        with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, _SINIF_ANAHTARI + r"\shell\open\command",
                                0, winreg.KEY_SET_VALUE) as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, f'"{exe}" "%1"')
    else:
        for alt in (r"\shell\open\command", r"\shell\open", r"\shell", ""):
            try:
                winreg.DeleteKey(winreg.HKEY_CURRENT_USER, _SINIF_ANAHTARI + alt)
            except FileNotFoundError:
                pass


import logging
import time
from collections import deque

_BASLANGIC = time.time()

# gunluk halkasi: son kayitlar bellekte tutulur
GUNLUK: deque = deque(maxlen=300)


class _Halka(logging.Handler):
    def emit(self, kayit: logging.LogRecord) -> None:
        try:
            GUNLUK.append({"zaman": int(kayit.created * 1000), "seviye": kayit.levelname,
                           "kaynak": kayit.name, "mesaj": self.format(kayit)[:2000]})
        except Exception:      # gunluk yazarken asla uygulamayi dusurme
            pass


_halka_kurulu = False


def gunluk_kur() -> None:
    global _halka_kurulu
    if _halka_kurulu:
        return
    _halka_kurulu = True
    h = _Halka(level=logging.INFO)
    h.setFormatter(logging.Formatter("%(message)s"))
    kok = logging.getLogger()
    kok.addHandler(h)
    if kok.level > logging.INFO or kok.level == logging.NOTSET:
        kok.setLevel(logging.INFO)
    logging.getLogger("waitress").setLevel(logging.WARNING)
    logging.getLogger("potion").info("uygulama başladı (pid %s)", os.getpid())


gunluk = logging.getLogger("potion")


# cokme sonrasi yeniden baslatma
def yeniden_baslatma_kaydet() -> bool:
    """Cokme, donma, guncelleme ya da Windows yeniden basladiginda uygulamayi tekrar acar.
    Windows, uygulama en az 60 sn calistiysa devreye girer."""
    if not windows_mu():
        return False
    import ctypes
    try:
        hr = ctypes.windll.kernel32.RegisterApplicationRestart(ctypes.c_wchar_p("--yeniden-basladi"), 0)
    except (AttributeError, OSError):
        return False
    gunluk.info("RegisterApplicationRestart: %s", "kayitli" if hr == 0 else f"hata 0x{hr & 0xffffffff:08X}")
    return hr == 0


def yeniden_baslatma_kayitli_mi() -> bool:
    if not windows_mu():
        return False
    import ctypes
    from ctypes import wintypes
    boyut = wintypes.DWORD(0)
    k32 = ctypes.windll.kernel32
    k32.GetCurrentProcess.restype = wintypes.HANDLE
    f = k32.GetApplicationRestartSettings
    f.argtypes = [wintypes.HANDLE, ctypes.c_wchar_p, ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(wintypes.DWORD)]
    f.restype = ctypes.c_long
    try:
        hr = f(k32.GetCurrentProcess(), None, ctypes.byref(boyut), None)
    except (AttributeError, OSError):
        return False
    return hr == 0


pencere_kapat: Callable[[], None] | None = None     # main.py doldurur


def yeniden_baslat() -> None:
    """Uygulamayi kapatip yeniden acar. Yeni surec, eskisi kapanana kadar bekler (--bekle),
    boylece tek ornek kilidine takilmaz."""
    import subprocess
    import threading
    exe = exe_yolu()
    komut = [exe] if exe else [sys.executable, "-m", "app.main"]
    kalan, atla = [], False
    for a in sys.argv[1:]:
        if atla:
            atla = False
            continue
        if a == "--bekle":
            atla = True
            continue
        if a.startswith(PROTOKOL + "://") or a == "--yeniden-basladi":
            continue
        kalan.append(a)
    komut += kalan + ["--bekle", str(os.getpid())]
    bayrak = 0
    if windows_mu():
        bayrak = 0x00000008 | 0x00000200        # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    kok = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    yeni = subprocess.Popen(komut, cwd=None if exe else kok, creationflags=bayrak, close_fds=True)
    if windows_mu():                # one plandaki surec, yeni surecin penceresine one cikma izni verir
        import ctypes
        try:
            ctypes.windll.user32.AllowSetForegroundWindow(yeni.pid)
        except (AttributeError, OSError):
            pass
    gunluk.info("yeniden başlatılıyor: %s", komut)

    def kapat():
        time.sleep(0.4)
        if pencere_kapat:
            pencere_kapat()
        else:
            os._exit(0)
    threading.Thread(target=kapat, daemon=True).start()


def eski_ornegi_bekle(pid: int, sure: float = 15.0) -> None:
    try:
        import psutil
    except ImportError:
        time.sleep(1.5)
        return
    bitis = time.time() + sure
    while time.time() < bitis and psutil.pid_exists(pid):
        time.sleep(0.15)


# pencere efektleri
DWMWA_USE_IMMERSIVE_DARK_MODE = 20
DWMWA_WINDOW_CORNER_PREFERENCE = 33
DWMWA_CAPTION_COLOR = 35
DWMWA_TEXT_COLOR = 36
DWMWA_SYSTEMBACKDROP_TYPE = 38
DWMWA_MICA_EFFECT = 1029            # Windows 11 21H2 (22000) icin belgelenmemis karsilik
DWMWA_COLOR_DEFAULT = 0xFFFFFFFF
pencere_hwnd: int | None = None


def _pencere_ayar_dosyasi() -> str:
    from .db import veri_yolu
    return os.path.join(os.path.dirname(veri_yolu()), "pencere.json")


def pencere_ayari() -> dict:
    try:
        with open(_pencere_ayar_dosyasi(), encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def pencere_ayari_yaz(**degisen) -> dict:
    d = {**pencere_ayari(), **degisen}
    try:
        with open(_pencere_ayar_dosyasi(), "w", encoding="utf-8") as f:
            json.dump(d, f)
    except OSError:
        pass
    return d


def pencere_bul(baslik: str) -> int | None:
    """Bu surece ait, basligi verilen ust pencereyi bulur (gizliyken de)."""
    if not windows_mu():
        return None
    import ctypes
    from ctypes import wintypes
    u32 = ctypes.windll.user32
    bulunan: list[int] = []
    pid_ben = os.getpid()
    GERI = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def bak(hwnd, _):
        pid = wintypes.DWORD()
        u32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value == pid_ben:
            uz = u32.GetWindowTextLengthW(hwnd)
            tampon = ctypes.create_unicode_buffer(uz + 1)
            u32.GetWindowTextW(hwnd, tampon, uz + 1)
            if tampon.value == baslik:
                bulunan.append(hwnd)
                return False
        return True
    u32.EnumWindows(GERI(bak), 0)
    return bulunan[0] if bulunan else None


SIMGE_YOLU = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web", "ikon.ico")


def uygulama_kimligi() -> None:
    """Gelistirme modunda (python ile calisirken) gorev cubugu dugmesi python.exe ile
    gruplanmasin ve kendi simgesini gostersin. Exe'de gerek yok: simge exe'nin icinde,
    sabitlenmis kisayollarin gruplamasi da bozulmasin diye dokunulmaz."""
    if not windows_mu() or getattr(sys, "frozen", False):
        return
    import ctypes
    try:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("Potion.Masaustu")
    except (AttributeError, OSError):
        pass


def pencere_simgesi(hwnd: int | None) -> bool:
    """Baslik cubugu ve gorev cubugu simgesi (WM_SETICON): buyuk ve kucuk boyut ayri yuklenir."""
    if not windows_mu() or not hwnd or not os.path.exists(SIMGE_YOLU):
        return False
    import ctypes
    from ctypes import wintypes
    u32 = ctypes.windll.user32
    u32.LoadImageW.restype = wintypes.HANDLE
    u32.LoadImageW.argtypes = [wintypes.HINSTANCE, wintypes.LPCWSTR, wintypes.UINT, ctypes.c_int, ctypes.c_int, wintypes.UINT]
    u32.SendMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    IMAGE_ICON, LR_LOADFROMFILE, WM_SETICON = 1, 0x10, 0x0080
    tamam = False
    for tur, olcu in ((1, u32.GetSystemMetrics(11)), (0, u32.GetSystemMetrics(49))):   # ICON_BIG/SM_CXICON, ICON_SMALL/SM_CXSMICON
        h = u32.LoadImageW(None, SIMGE_YOLU, IMAGE_ICON, olcu, olcu, LR_LOADFROMFILE)
        if h:
            u32.SendMessageW(hwnd, WM_SETICON, tur, h)
            tamam = True
    return tamam


def _dwm(hwnd: int, nitelik: int, deger: int) -> bool:
    import ctypes
    from ctypes import wintypes
    d = ctypes.c_uint(deger & 0xFFFFFFFF)
    try:
        return ctypes.windll.dwmapi.DwmSetWindowAttribute(
            wintypes.HWND(hwnd), wintypes.DWORD(nitelik), ctypes.byref(d), ctypes.sizeof(d)) == 0
    except (AttributeError, OSError):
        return False


def _colorref(hex_renk: str) -> int:
    h = hex_renk.lstrip("#")
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    return (b << 16) | (g << 8) | r


def pencere_efekti(koyu: bool | None = None, zemin: str | None = None) -> dict:
    """Koyu baslik cubugu, yuvarlak koseler ve Mica zemini (ya da uygulama rengi)."""
    ayar = pencere_ayari_yaz(**{k: v for k, v in (("koyu", koyu), ("zemin", zemin)) if v is not None})
    koyu = bool(ayar.get("koyu"))
    zemin = ayar.get("zemin") or "mica"
    if not pencere_hwnd:
        return {"uygulandi": False, "koyu": koyu, "zemin": zemin}
    s = {"koyu_baslik": _dwm(pencere_hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, int(koyu)),
         "yuvarlak_kose": _dwm(pencere_hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, 2)}
    if zemin == "mica":
        _dwm(pencere_hwnd, DWMWA_CAPTION_COLOR, DWMWA_COLOR_DEFAULT)
        _dwm(pencere_hwnd, DWMWA_TEXT_COLOR, DWMWA_COLOR_DEFAULT)
        s["mica"] = _dwm(pencere_hwnd, DWMWA_SYSTEMBACKDROP_TYPE, 2) or _dwm(pencere_hwnd, DWMWA_MICA_EFFECT, 1)
    else:
        _dwm(pencere_hwnd, DWMWA_SYSTEMBACKDROP_TYPE, 1)
        s["baslik_rengi"] = _dwm(pencere_hwnd, DWMWA_CAPTION_COLOR, _colorref("#202020" if koyu else "#f9f8f7"))
        _dwm(pencere_hwnd, DWMWA_TEXT_COLOR, _colorref("#f0efed" if koyu else "#2c2c2b"))
    return {"uygulandi": True, "koyu": koyu, "zemin": zemin, **s}


def pencere_one_cikar(hwnd: int | None) -> None:
    """Gosterilen pencere simge durumunda kaldiysa geri getirir ve one alir
    (ayrik baslatilan surecte WinForms ilk Show() cagrisini kucultulmus yapabiliyor)."""
    if not windows_mu() or not hwnd:
        return
    import ctypes
    from ctypes import wintypes
    u32 = ctypes.windll.user32
    try:
        if u32.IsIconic(wintypes.HWND(hwnd)):
            u32.ShowWindow(wintypes.HWND(hwnd), 9)          # SW_RESTORE
        u32.SetForegroundWindow(wintypes.HWND(hwnd))
    except (AttributeError, OSError):
        pass


def pencere_saydamlik_gecisi(hwnd: int, bas: int, son: int, sure: float = 0.16) -> None:
    """Pencereyi katmanli saydamlikla yavasca gosterir ya da gizler."""
    if not windows_mu() or not hwnd:
        return
    import ctypes
    from ctypes import wintypes
    u32 = ctypes.windll.user32
    GWL_EXSTYLE, WS_EX_LAYERED, LWA_ALPHA = -20, 0x00080000, 0x2
    try:
        stil = u32.GetWindowLongW(wintypes.HWND(hwnd), GWL_EXSTYLE)
        u32.SetWindowLongW(wintypes.HWND(hwnd), GWL_EXSTYLE, stil | WS_EX_LAYERED)
        adim = 10
        for i in range(adim + 1):
            a = int(bas + (son - bas) * i / adim)
            u32.SetLayeredWindowAttributes(wintypes.HWND(hwnd), 0, max(0, min(255, a)), LWA_ALPHA)
            time.sleep(sure / adim)
        if son >= 255:          # tam gorununce katmani kaldir: WebView2 normal cizsin
            u32.SetWindowLongW(wintypes.HWND(hwnd), GWL_EXSTYLE, stil & ~WS_EX_LAYERED)
    except (AttributeError, OSError):
        pass


# toplanti algilama
_MIKROFON_ANAHTARI = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone"
TOPLANTI_UYGULAMALARI = {
    "zoom.exe": "Zoom", "teams.exe": "Microsoft Teams", "ms-teams.exe": "Microsoft Teams",
    "msteams.exe": "Microsoft Teams", "slack.exe": "Slack", "discord.exe": "Discord",
    "webex.exe": "Webex", "ciscocollabhost.exe": "Webex", "atmgr.exe": "Webex", "skype.exe": "Skype",
    "g2mcomm.exe": "GoTo Meeting", "gotomeeting.exe": "GoTo Meeting", "whatsapp.exe": "WhatsApp",
    "telegram.exe": "Telegram", "signal.exe": "Signal",
}
TARAYICILAR = {"chrome.exe": "Chrome", "msedge.exe": "Edge", "firefox.exe": "Firefox",
               "brave.exe": "Brave", "opera.exe": "Opera", "arc.exe": "Arc", "vivaldi.exe": "Vivaldi"}
_PAKET_ADLARI = {"msteams": "Microsoft Teams", "microsoftteams": "Microsoft Teams", "skypeapp": "Skype",
                 "whatsappdesktop": "WhatsApp", "zoom": "Zoom", "discord": "Discord", "telegram": "Telegram"}
_KENDIM = {"python.exe", "pythonw.exe", "potion.exe", "msedgewebview2.exe"}


def _mikrofon_kayitlari() -> list[tuple[str, bool]]:
    """(uygulama, paketli_mi) — Windows gizlilik kaydinda mikrofonu SU AN kullananlar
    (LastUsedTimeStop == 0). Yonetici yetkisi gerekmez, sadece okunur."""
    if not windows_mu():
        return []
    winreg = _winreg()
    sonuc: list[tuple[str, bool]] = []

    def tara(yol: str, paketli: bool):
        try:
            ana = winreg.OpenKey(winreg.HKEY_CURRENT_USER, yol)
        except OSError:
            return
        with ana:
            i = 0
            while True:
                try:
                    ad = winreg.EnumKey(ana, i)
                except OSError:
                    break
                i += 1
                if ad == "NonPackaged":
                    continue
                try:
                    with winreg.OpenKey(ana, ad) as k:
                        bas = winreg.QueryValueEx(k, "LastUsedTimeStart")[0]
                        son = winreg.QueryValueEx(k, "LastUsedTimeStop")[0]
                except OSError:
                    continue
                if bas and not son:
                    sonuc.append((ad, paketli))
    tara(_MIKROFON_ANAHTARI, True)
    tara(_MIKROFON_ANAHTARI + r"\NonPackaged", False)
    return sonuc


def _uygulama_adi(kayit: str, paketli: bool) -> tuple[str, str]:
    if paketli:
        kok = kayit.split("_")[0].split(".")[-1].lower()
        return _PAKET_ADLARI.get(kok, kayit.split("_")[0]), kayit
    dosya = kayit.replace("#", "\\").rsplit("\\", 1)[-1].lower()
    return TOPLANTI_UYGULAMALARI.get(dosya) or TARAYICILAR.get(dosya) or dosya, dosya


def _udp_surecleri() -> set[str]:
    try:
        import psutil
    except ImportError:
        return set()
    adlar: set[str] = set()
    try:
        for c in psutil.net_connections(kind="udp"):
            if not c.pid:
                continue
            try:
                ad = psutil.Process(c.pid).name().lower()
            except (psutil.Error, OSError):
                continue
            if ad in TOPLANTI_UYGULAMALARI or ad in TARAYICILAR:
                adlar.add(ad)
    except (psutil.Error, OSError):
        pass
    return adlar


def toplanti_durumu(mikrofon=None, udp=None) -> dict:
    """Toplanti algilama: mikrofonu kullanan surec ve o surecin UDP soketi (ses/goruntu akisi).
    Mikrofon kullanimi sart."""
    if not windows_mu():
        return {"destek": False, "aktif": False, "uygulamalar": []}
    kayitlar = _mikrofon_kayitlari() if mikrofon is None else mikrofon
    udp_adlari = _udp_surecleri() if udp is None else udp
    uygulamalar, gorulen = [], set()
    for kayit, paketli in kayitlar:
        ad, dosya = _uygulama_adi(kayit, paketli)
        if dosya in _KENDIM or ad in gorulen:
            continue
        gorulen.add(ad)
        tur = "toplanti" if dosya in TOPLANTI_UYGULAMALARI or ad in _PAKET_ADLARI.values() else \
              "tarayici" if dosya in TARAYICILAR else "diger"
        uygulamalar.append({"ad": ad, "dosya": dosya, "tur": tur, "mikrofon": True, "udp": dosya in udp_adlari})
    uygulamalar.sort(key=lambda u: ({"toplanti": 0, "tarayici": 1}.get(u["tur"], 2), not u["udp"]))
    return {"destek": True, "aktif": bool(uygulamalar), "uygulamalar": uygulamalar}


# tanilama
def tanilama(conn, surum: str) -> dict:
    import platform
    import sqlite3
    from .db import veri_yolu
    yol = veri_yolu()
    boyut = sum(os.path.getsize(yol + ek) for ek in ("", "-wal", "-shm") if os.path.exists(yol + ek))
    sayilar = {}
    for ad, sql in (("sayfa", "SELECT COUNT(*) FROM block WHERE type IN ('page','collection_view_page') AND alive=1"),
                    ("blok", "SELECT COUNT(*) FROM block WHERE alive=1"),
                    ("veritabani", "SELECT COUNT(*) FROM collection WHERE alive=1"),
                    ("islem", "SELECT COUNT(*) FROM transaction_log"),
                    ("cop", "SELECT COUNT(*) FROM block WHERE moved_to_trash=1")):
        try:
            sayilar[ad] = conn.execute(sql).fetchone()[0]
        except sqlite3.Error:
            sayilar[ad] = None
    bellek = {}
    try:
        import psutil
        p = psutil.Process()
        m = p.memory_info()
        with p.oneshot():
            bellek = {"calisan_set_mb": round(m.rss / 1048576, 1),
                      "ozel_mb": round(getattr(m, "private", m.vms) / 1048576, 1),
                      "is_parcacigi": p.num_threads(),
                      "cocuk_surecler": len(p.children(recursive=True)),
                      "cpu_saniye": round(sum(p.cpu_times()[:2]), 1)}
    except Exception:          # psutil yoksa ya da erisim yoksa bellek bolumu bos kalir
        pass
    try:
        import webview
        pywebview = getattr(webview, "__version__", None) or "kurulu"
    except ImportError:
        pywebview = None
    return {
        "surum": surum, "python": platform.python_version(), "isletim": platform.platform(),
        "exe": exe_yolu(), "pid": os.getpid(), "calisma_suresi_sn": int(time.time() - _BASLANGIC),
        "veri_klasoru": os.path.dirname(yol), "veritabani_mb": round(boyut / 1048576, 2),
        "sqlite": sqlite3.sqlite_version, "pywebview": pywebview, "sayilar": sayilar, "bellek": bellek,
        "yeniden_baslatma": yeniden_baslatma_kayitli_mi(), "pencere": {"hwnd": bool(pencere_hwnd), **pencere_ayari()},
        "gunluk": list(GUNLUK)[-80:],
    }
