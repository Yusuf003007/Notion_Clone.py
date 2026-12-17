"""Desktop integration: single-instance lock, startup launch, and potion:// links,
window effects, meeting detection, and diagnostics.

Writes only to the HKCU (current user) registry; administrator privileges are not required,
and it runs only when enabled by the user in settings.
"""
from __future__ import annotations

import json
import os
import re
import sys
import urllib.request
from typing import Callable

APP_NAME = "Potion"
PROTOCOL = "potion"
_RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
_CLASS_KEY = rf"Software\Classes\{PROTOCOL}"
_PAGE_RE = re.compile(r"^[0-9a-fA-F-]{36}$")

_mutex = None
window_bring_front: Callable[[str | None], None] | None = None   # Set by main.py when the window is created


def is_windows() -> bool:
    return sys.platform == "win32"


def exe_path() -> str | None:
    """Path to the packaged executable; None in development mode (python -m app.main)."""
    return sys.executable if getattr(sys, "frozen", False) else None


# Deep link handling
def page_argument(argv: list[str]) -> str | None:
    """`potion://<id>`, `potion://page/<id>` or `--page <id>` argument."""
    for i, a in enumerate(argv):
        candidate = None
        if a.lower().startswith(PROTOCOL + "://"):
            candidate = a[len(PROTOCOL) + 3:].strip("/").split("/")[-1].split("?")[0]
        elif a == "--page" and i + 1 < len(argv):
            candidate = argv[i + 1]
        if candidate and _PAGE_RE.match(candidate):
            return candidate.lower()
    return None


# single-instance lock
def _status_file(data_folder: str) -> str:
    return os.path.join(data_folder, "running.json")


def single_instance_lock() -> bool:
    """Returns True if this is the first instance. Uses a named mutex on Windows."""
    global _mutex
    if not is_windows():
        return True
    import ctypes
    from ctypes import wintypes
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.CreateMutexW.argtypes = (wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR)
    k32.CreateMutexW.restype = wintypes.HANDLE
    _mutex = k32.CreateMutexW(None, False, f"Local\\{APP_NAME}-TekOrnek")
    return ctypes.get_last_error() != 183          # ERROR_ALREADY_EXISTS


def save_worker_example(data_folder: str, port: int, token: str) -> None:
    with open(_status_file(data_folder), "w", encoding="utf-8") as f:
        json.dump({"port": port, "pid": os.getpid(), "token": token}, f)


def report_worker_example(data_folder: str, page_id: str | None) -> bool:
    """Notifies the running instance, brings its window to the foreground, and opens the requested page."""
    try:
        with open(_status_file(data_folder), encoding="utf-8") as f:
            d = json.load(f)
        incoming = urllib.request.Request(
            f"http://127.0.0.1:{int(d['port'])}/api/desktop/bring-front",
            data=json.dumps({"page": page_id}).encode(),
            headers={"Content-Type": "application/json", "X-Sample-Token": str(d["token"])},
            method="POST")
        with urllib.request.urlopen(incoming, timeout=3) as y:
            return y.status == 200
    except (OSError, ValueError, KeyError):
        return False


# Launch at startup
def _winreg():
    import winreg
    return winreg


def open_at_startup_status() -> bool:
    if not is_windows():
        return False
    winreg = _winreg()
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _RUN_KEY) as k:
            raw_value, _ = winreg.QueryValueEx(k, APP_NAME)
            return bool(raw_value)
    except OSError:
        return False


def open_at_startup(open: bool) -> None:
    exe = exe_path()
    if not is_windows() or not exe:
        raise RuntimeError("only available for packaged executables on Windows")
    winreg = _winreg()
    with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, _RUN_KEY, 0, winreg.KEY_SET_VALUE) as k:
        if open:
            winreg.SetValueEx(k, APP_NAME, 0, winreg.REG_SZ, f'"{exe}"')
        else:
            try:
                winreg.DeleteValue(k, APP_NAME)
            except FileNotFoundError:
                pass


# potion:// protocol
def protocol_registered() -> bool:
    if not is_windows():
        return False
    winreg = _winreg()
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _CLASS_KEY + r"\shell\open\command") as k:
            raw_value, _ = winreg.QueryValueEx(k, "")
            exe = exe_path()
            return bool(raw_value) and (exe is None or exe.lower() in raw_value.lower())
    except OSError:
        return False


def protocol_register(open: bool) -> None:
    exe = exe_path()
    if not is_windows() or not exe:
        raise RuntimeError("only available for packaged executables on Windows")
    winreg = _winreg()
    if open:
        with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, _CLASS_KEY, 0, winreg.KEY_SET_VALUE) as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, "URL:Potion")
            winreg.SetValueEx(k, "URL Protocol", 0, winreg.REG_SZ, "")
        with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, _CLASS_KEY + r"\shell\open\command",
                                0, winreg.KEY_SET_VALUE) as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, f'"{exe}" "%1"')
    else:
        for below in (r"\shell\open\command", r"\shell\open", r"\shell", ""):
            try:
                winreg.DeleteKey(winreg.HKEY_CURRENT_USER, _CLASS_KEY + below)
            except FileNotFoundError:
                pass


import logging
import time
from collections import deque

_START = time.time()

# In-memory log buffer: stores the most recent entries
DAILY: deque = deque(maxlen=300)


class _Ring(logging.Handler):
    def emit(self, record: logging.LogRecord) -> None:
        try:
            DAILY.append({"time": int(record.created * 1000), "level": record.levelname,
                           "source": record.name, "message": self.format(record)[:2000]})
        except Exception:      # Never crash the application while writing logs
            pass


_ring_installed = False


def daily_rate() -> None:
    global _ring_installed
    if _ring_installed:
        return
    _ring_installed = True
    h = _Ring(level=logging.INFO)
    h.setFormatter(logging.Formatter("%(message)s"))
    root = logging.getLogger()
    root.addHandler(h)
    if root.level > logging.INFO or root.level == logging.NOTSET:
        root.setLevel(logging.INFO)
    logging.getLogger("waitress").setLevel(logging.WARNING)
    logging.getLogger("potion").info("application started (pid %s)", os.getpid())


daily_log = logging.getLogger("potion")


# Restart after a crash
def restart_register() -> bool:
    """Restarts the application after a crash, freeze, update, or Windows restart.
    Windows triggers this if the application has been running for at least 60 seconds."""
    if not is_windows():
        return False
    import ctypes
    try:
        hr = ctypes.windll.kernel32.RegisterApplicationRestart(ctypes.c_wchar_p("--restarted"), 0)
    except (AttributeError, OSError):
        return False
    daily_log.info("RegisterApplicationRestart: %s", "registered" if hr == 0 else f"error 0x{hr & 0xffffffff:08X}")
    return hr == 0


def restart_registered() -> bool:
    if not is_windows():
        return False
    import ctypes
    from ctypes import wintypes
    size = wintypes.DWORD(0)
    k32 = ctypes.windll.kernel32
    k32.GetCurrentProcess.restype = wintypes.HANDLE
    f = k32.GetApplicationRestartSettings
    f.argtypes = [wintypes.HANDLE, ctypes.c_wchar_p, ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(wintypes.DWORD)]
    f.restype = ctypes.c_long
    try:
        hr = f(k32.GetCurrentProcess(), None, ctypes.byref(size), None)
    except (AttributeError, OSError):
        return False
    return hr == 0


window_close: Callable[[], None] | None = None     # Set by main.py


def restart() -> None:
    """Closes and restarts the application. The new process waits for the old one to exit (--wait-for),
    so it does not conflict with the single-instance lock."""
    import subprocess
    import threading
    exe = exe_path()
    command = [exe] if exe else [sys.executable, "-m", "app.main"]
    remaining, skip = [], False
    for a in sys.argv[1:]:
        if skip:
            skip = False
            continue
        if a == "--wait-for":
            skip = True
            continue
        if a.startswith(PROTOCOL + "://") or a == "--restarted":
            continue
        remaining.append(a)
    command += remaining + ["--wait-for", str(os.getpid())]
    flag = 0
    if is_windows():
        flag = 0x00000008 | 0x00000200        # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    new = subprocess.Popen(command, cwd=None if exe else root, creationflags=flag, close_fds=True)
    if is_windows():                # the previous instance gives the new process permission to bring its window to the front
        import ctypes
        try:
            ctypes.windll.user32.AllowSetForegroundWindow(new.pid)
        except (AttributeError, OSError):
            pass
    daily_log.info("restarting: %s", command)

    def close():
        time.sleep(0.4)
        if window_close:
            window_close()
        else:
            os._exit(0)
    threading.Thread(target=close, daemon=True).start()


def wait_for_old_process(pid: int, duration: float = 15.0) -> None:
    try:
        import psutil
    except ImportError:
        time.sleep(1.5)
        return
    end = time.time() + duration
    while time.time() < end and psutil.pid_exists(pid):
        time.sleep(0.15)


# window effects
DWMWA_USE_IMMERSIVE_DARK_MODE = 20
DWMWA_WINDOW_CORNER_PREFERENCE = 33
DWMWA_CAPTION_COLOR = 35
DWMWA_TEXT_COLOR = 36
DWMWA_SYSTEMBACKDROP_TYPE = 38
DWMWA_MICA_EFFECT = 1029            # undocumented constant for Windows 11 21H2 (22000)
DWMWA_COLOR_DEFAULT = 0xFFFFFFFF
window_hwnd: int | None = None


def _window_settings_file() -> str:
    from .db import data_path
    return os.path.join(os.path.dirname(data_path()), "pencere.json")


def window_settings() -> dict:
    try:
        with open(_window_settings_file(), encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def window_settings_write(**changed) -> dict:
    d = {**window_settings(), **changed}
    try:
        with open(_window_settings_file(), "w", encoding="utf-8") as f:
            json.dump(d, f)
    except OSError:
        pass
    return d


def window_find(title: str) -> int | None:
    """Finds the top-level window with the given title that belongs to this process (even when hidden)."""
    if not is_windows():
        return None
    import ctypes
    from ctypes import wintypes
    u32 = ctypes.windll.user32
    found: list[int] = []
    pid_self = os.getpid()
    ENUM_WINDOWS_PROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def peek(hwnd, _):
        pid = wintypes.DWORD()
        u32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value == pid_self:
            length = u32.GetWindowTextLengthW(hwnd)
            buffer = ctypes.create_unicode_buffer(length + 1)
            u32.GetWindowTextW(hwnd, buffer, length + 1)
            if buffer.value == title:
                found.append(hwnd)
                return False
        return True
    u32.EnumWindows(ENUM_WINDOWS_PROC(peek), 0)
    return found[0] if found else None


ICON_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web", "icon.ico")


def app_id() -> None:
    """In development mode (running python), stops the taskbar button from grouping python.exe with
    other windows and shows its own icon. Not needed in the exe: the icon is inside the exe,
    and it is left alone so pinned shortcut grouping is not broken."""
    if not is_windows() or getattr(sys, "frozen", False):
        return
    import ctypes
    try:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("Potion.Masaustu")
    except (AttributeError, OSError):
        pass


def window_icon(hwnd: int | None) -> bool:
    """Title bar and taskbar icon (WM_SETICON): large and small sizes are loaded separately."""
    if not is_windows() or not hwnd or not os.path.exists(ICON_PATH):
        return False
    import ctypes
    from ctypes import wintypes
    u32 = ctypes.windll.user32
    u32.LoadImageW.restype = wintypes.HANDLE
    u32.LoadImageW.argtypes = [wintypes.HINSTANCE, wintypes.LPCWSTR, wintypes.UINT, ctypes.c_int, ctypes.c_int, wintypes.UINT]
    u32.SendMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    IMAGE_ICON, LR_LOADFROMFILE, WM_SETICON = 1, 0x10, 0x0080
    done = False
    for type_name, measure in ((1, u32.GetSystemMetrics(11)), (0, u32.GetSystemMetrics(49))):   # ICON_BIG/SM_CXICON, ICON_SMALL/SM_CXSMICON
        h = u32.LoadImageW(None, ICON_PATH, IMAGE_ICON, measure, measure, LR_LOADFROMFILE)
        if h:
            u32.SendMessageW(hwnd, WM_SETICON, type_name, h)
            done = True
    return done


def _dwm(hwnd: int, attribute: int, raw_value: int) -> bool:
    import ctypes
    from ctypes import wintypes
    d = ctypes.c_uint(raw_value & 0xFFFFFFFF)
    try:
        return ctypes.windll.dwmapi.DwmSetWindowAttribute(
            wintypes.HWND(hwnd), wintypes.DWORD(attribute), ctypes.byref(d), ctypes.sizeof(d)) == 0
    except (AttributeError, OSError):
        return False


def _colorref(hex_color: str) -> int:
    h = hex_color.lstrip("#")
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    return (b << 16) | (g << 8) | r


def window_effect(dark: bool | None = None, background: str | None = None) -> dict:
    """Applies a dark title bar, rounded corners, and a Mica or custom background."""
    settings_value = window_settings_write(**{k: v for k, v in (("dark", dark), ("background", background)) if v is not None})
    dark = bool(settings_value.get("dark"))
    background = settings_value.get("background") or "mica"
    if not window_hwnd:
        return {"applied": False, "dark": dark, "background": background}
    s = {"dark_title": _dwm(window_hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, int(dark)),
         "yuvarlak_kose": _dwm(window_hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, 2)}
    if background == "mica":
        _dwm(window_hwnd, DWMWA_CAPTION_COLOR, DWMWA_COLOR_DEFAULT)
        _dwm(window_hwnd, DWMWA_TEXT_COLOR, DWMWA_COLOR_DEFAULT)
        s["mica"] = _dwm(window_hwnd, DWMWA_SYSTEMBACKDROP_TYPE, 2) or _dwm(window_hwnd, DWMWA_MICA_EFFECT, 1)
    else:
        _dwm(window_hwnd, DWMWA_SYSTEMBACKDROP_TYPE, 1)
        s["baslik_rengi"] = _dwm(window_hwnd, DWMWA_CAPTION_COLOR, _colorref("#202020" if dark else "#f9f8f7"))
        _dwm(window_hwnd, DWMWA_TEXT_COLOR, _colorref("#f0efed" if dark else "#2c2c2b"))
    return {"applied": True, "dark": dark, "background": background, **s}


def window_raise(hwnd: int | None) -> None:
    """Restores and brings the displayed window to the foreground if it is minimized
    (in a separately started process, WinForms' first Show() call may come up minimized)."""
    if not is_windows() or not hwnd:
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


def window_alpha_fade(hwnd: int, begin: int, last: int, duration: float = 0.16) -> None:
    """Gradually shows or hides the window using layered transparency."""
    if not is_windows() or not hwnd:
        return
    import ctypes
    from ctypes import wintypes
    u32 = ctypes.windll.user32
    GWL_EXSTYLE, WS_EX_LAYERED, LWA_ALPHA = -20, 0x00080000, 0x2
    try:
        style = u32.GetWindowLongW(wintypes.HWND(hwnd), GWL_EXSTYLE)
        u32.SetWindowLongW(wintypes.HWND(hwnd), GWL_EXSTYLE, style | WS_EX_LAYERED)
        step = 10
        for i in range(step + 1):
            a = int(begin + (last - begin) * i / step)
            u32.SetLayeredWindowAttributes(wintypes.HWND(hwnd), 0, max(0, min(255, a)), LWA_ALPHA)
            time.sleep(duration / step)
        if last >= 255:          # Remove the layered style when fully visible so WebView2 can render normally
            u32.SetWindowLongW(wintypes.HWND(hwnd), GWL_EXSTYLE, style & ~WS_EX_LAYERED)
    except (AttributeError, OSError):
        pass


# Meeting detection
_MIC_KEY = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone"
MEETING_APPS = {
    "zoom.exe": "Zoom", "teams.exe": "Microsoft Teams", "ms-teams.exe": "Microsoft Teams",
    "msteams.exe": "Microsoft Teams", "slack.exe": "Slack", "discord.exe": "Discord",
    "webex.exe": "Webex", "ciscocollabhost.exe": "Webex", "atmgr.exe": "Webex", "skype.exe": "Skype",
    "g2mcomm.exe": "GoTo Meeting", "gotomeeting.exe": "GoTo Meeting", "whatsapp.exe": "WhatsApp",
    "telegram.exe": "Telegram", "signal.exe": "Signal",
}
BROWSERS = {"chrome.exe": "Chrome", "msedge.exe": "Edge", "firefox.exe": "Firefox",
               "brave.exe": "Brave", "opera.exe": "Opera", "arc.exe": "Arc", "vivaldi.exe": "Vivaldi"}
_PACKAGE_NAMES = {"msteams": "Microsoft Teams", "microsoftteams": "Microsoft Teams", "skypeapp": "Skype",
                 "whatsappdesktop": "WhatsApp", "zoom": "Zoom", "discord": "Discord", "telegram": "Telegram"}
_SELF = {"python.exe", "pythonw.exe", "potion.exe", "msedgewebview2.exe"}


def _mic_records() -> list[tuple[str, bool]]:
    """(application, is_packaged) — applications CURRENTLY using the microphone in Windows privacy records
    (LastUsedTimeStop == 0). No administrator privileges required; read-only."""
    if not is_windows():
        return []
    winreg = _winreg()
    result: list[tuple[str, bool]] = []

    def scan(path_value: str, packaged: bool):
        try:
            main = winreg.OpenKey(winreg.HKEY_CURRENT_USER, path_value)
        except OSError:
            return
        with main:
            i = 0
            while True:
                try:
                    ad = winreg.EnumKey(main, i)
                except OSError:
                    break
                i += 1
                if ad == "NonPackaged":
                    continue
                try:
                    with winreg.OpenKey(main, ad) as k:
                        begin = winreg.QueryValueEx(k, "LastUsedTimeStart")[0]
                        last = winreg.QueryValueEx(k, "LastUsedTimeStop")[0]
                except OSError:
                    continue
                if begin and not last:
                    result.append((ad, packaged))
    scan(_MIC_KEY, True)
    scan(_MIC_KEY + r"\NonPackaged", False)
    return result


def _app_name(record: str, packaged: bool) -> tuple[str, str]:
    if packaged:
        root = record.split("_")[0].split(".")[-1].lower()
        return _PACKAGE_NAMES.get(root, record.split("_")[0]), record
    file = record.replace("#", "\\").rsplit("\\", 1)[-1].lower()
    return MEETING_APPS.get(file) or BROWSERS.get(file) or file, file


def _udp_processes() -> set[str]:
    try:
        import psutil
    except ImportError:
        return set()
    names: set[str] = set()
    try:
        for c in psutil.net_connections(kind="udp"):
            if not c.pid:
                continue
            try:
                ad = psutil.Process(c.pid).name().lower()
            except (psutil.Error, OSError):
                continue
            if ad in MEETING_APPS or ad in BROWSERS:
                names.add(ad)
    except (psutil.Error, OSError):
        pass
    return names


def meeting_state(microphone=None, udp=None) -> dict:
    """Meeting detection: the process using the microphone and its UDP socket (audio/video stream).
    Microphone usage is required."""
    if not is_windows():
        return {"support": False, "active": False, "apps": []}
    records = _mic_records() if microphone is None else microphone
    udp_names = _udp_processes() if udp is None else udp
    apps, seen = [], set()
    for record, packaged in records:
        ad, file = _app_name(record, packaged)
        if file in _SELF or ad in seen:
            continue
        seen.add(ad)
        type_name = "meeting" if file in MEETING_APPS or ad in _PACKAGE_NAMES.values() else \
              "browser" if file in BROWSERS else "other"
        apps.append({"name": ad, "file": file, "type": type_name, "mikrofon": True, "udp": file in udp_names})
    apps.sort(key=lambda u: ({"meeting": 0, "browser": 1}.get(u["type"], 2), not u["udp"]))
    return {"support": True, "active": bool(apps), "apps": apps}


# Diagnostics
def diagnostics(conn, version: str) -> dict:
    import platform
    import sqlite3
    from .db import data_path
    path_value = data_path()
    size = sum(os.path.getsize(path_value + extra) for extra in ("", "-wal", "-shm") if os.path.exists(path_value + extra))
    numbers = {}
    for ad, sql in (("page", "SELECT COUNT(*) FROM block WHERE type IN ('page','collection_view_page') AND alive=1"),
                    ("block", "SELECT COUNT(*) FROM block WHERE alive=1"),
                    ("database", "SELECT COUNT(*) FROM collection WHERE alive=1"),
                    ("operation", "SELECT COUNT(*) FROM transaction_log"),
                    ("trash", "SELECT COUNT(*) FROM block WHERE moved_to_trash=1")):
        try:
            numbers[ad] = conn.execute(sql).fetchone()[0]
        except sqlite3.Error:
            numbers[ad] = None
    memory = {}
    try:
        import psutil
        p = psutil.Process()
        m = p.memory_info()
        with p.oneshot():
            memory = {"working_set_mb": round(m.rss / 1048576, 1),
                      "special_mb": round(getattr(m, "private", m.vms) / 1048576, 1),
                      "thread_count": p.num_threads(),
                      "cocuk_surecler": len(p.children(recursive=True)),
                      "cpu_seconds": round(sum(p.cpu_times()[:2]), 1)}
    except Exception:          # Leave memory information empty if psutil is unavailable or access is denied
        pass
    try:
        import webview
        pywebview = getattr(webview, "__version__", None) or "installed"
    except ImportError:
        pywebview = None
    return {
        "version": version, "python": platform.python_version(), "isletim": platform.platform(),
        "exe": exe_path(), "pid": os.getpid(), "uptime_seconds": int(time.time() - _START),
        "data_folder": os.path.dirname(path_value), "database_mb": round(size / 1048576, 2),
        "sqlite": sqlite3.sqlite_version, "pywebview": pywebview, "counts": numbers, "memory": memory,
        "yeniden_baslatma": restart_registered(), "desktop_window": {"hwnd": bool(window_hwnd), **window_settings()},
        "daily": list(DAILY)[-80:],
    }
