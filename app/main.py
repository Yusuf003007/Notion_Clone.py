"""Desktop shell: starts the Waitress + Flask server and opens the pywebview window.

On Windows, the window uses WebView2. With --browser, only the server runs.
"""
import argparse
import os
import secrets
import socket
import sys
import threading

from waitress import serve

from . import desktop
from .api import app_create
from .db import data_path as db_path


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start_server(application, port: int) -> threading.Thread:
    is_part = threading.Thread(
        target=serve,
        args=(application,),
        kwargs={"host": "127.0.0.1", "port": port, "threads": 32, "_quiet": True},
        daemon=True,
    )
    is_part.start()
    return is_part


def main(argv: list[str] | None = None) -> int:
    parser_obj = argparse.ArgumentParser(prog="potion")
    parser_obj.add_argument("--port", type=int, default=0, help="0 = empty port select")
    parser_obj.add_argument("--browser", action="store_true",
                             help="run only the server without opening a window")
    parser_obj.add_argument("--page", help="open this page on startup (potion://<id> is also supported)")
    parser_obj.add_argument("--wait-for", type=int, help="wait for this process to exit before restarting")
    parser_obj.add_argument("--restarted", action="store_true", help="restarted after a Windows crash")
    option, _ = parser_obj.parse_known_args(argv)
    page = desktop.page_argument(sys.argv[1:] if argv is None else argv)
    data_folder = os.path.dirname(db_path())

    if option.wait_for:                 # Restart: wait for the previous process to release the lock
        desktop.wait_for_old_process(option.wait_for)

    # If already running, bring the existing window to the foreground and exit
    if not option.browser and not desktop.single_instance_lock():
        if desktop.report_worker_example(data_folder, page):
            return 0

    port = option.port or free_port()
    application = app_create()
    application.config["ORNEK_BELIRTECI"] = secrets.token_hex(16)
    start_server(application, port)
    address = f"http://127.0.0.1:{port}/"
    if not option.browser:
        desktop.save_worker_example(data_folder, port, application.config["ORNEK_BELIRTECI"])

    if option.browser:
        print(f"Server ready: {address}  (Press Ctrl+C to exit)")
        try:
            threading.Event().wait()
        except KeyboardInterrupt:
            return 0
        return 0

    try:
        import webview
    except ImportError:
        print("pywebview is not installed; run with --browser instead.", file=sys.stderr)
        return 2

    webview.settings["ALLOW_DOWNLOADS"] = True       # Files used for export and import
    desktop.app_id()                      # Use the application icon on the taskbar during development
    store = os.path.join(data_folder, "webview")
    title = "Potion"
    dark = bool(desktop.window_settings().get("dark"))
    # Keep the window hidden until its content loads, then reveal it with a fade-in effect
    window = webview.create_window(
        title,
        address + (f"#/{page}" if page else ""),
        width=1280,
        height=820,
        min_size=(900, 600),
        hidden=True,
        background_color="#191919" if dark else "#ffffff",
    )
    shown = threading.Event()

    def show_page() -> None:
        if shown.is_set():
            return
        shown.set()
        hwnd = desktop.window_find(title)
        desktop.window_hwnd = hwnd
        desktop.window_icon(hwnd)
        desktop.window_effect()
        if hwnd:
            desktop.window_alpha_fade(hwnd, 0, 0, 0)      # initially fully transparent
        window.show()
        desktop.window_raise(hwnd)
        if hwnd:
            desktop.window_alpha_fade(hwnd, 0, 255, 0.18)  # fade-in transition

    def closing_flag() -> None:
        if desktop.window_hwnd:
            desktop.window_alpha_fade(desktop.window_hwnd, 255, 0, 0.14)   # fade-out transition

    window.events.loaded += lambda *_: show_page()
    window.events.closing += closing_flag
    backup_name = threading.Timer(6.0, show_page)          # show the window anyway if the load event does not fire
    backup_name.daemon = True
    backup_name.start()
    desktop.window_close = window.destroy
    desktop.restart_register()             # restart automatically after a crash or update

    def get_one(page_id: str | None) -> None:
        window.restore()
        window.show()
        window.on_top = True          # Briefly keep the window on top because Windows may prevent focus stealing
        window.on_top = False
        if page_id:                   # Validated UUID can be safely embedded in JavaScript
            window.evaluate_js(f"location.hash = '#/{page_id}'")

    desktop.window_bring_front = get_one
    # private_mode=False: preserve localStorage settings such as theme and open tabs
    webview.start(private_mode=False, storage_path=store)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
