"""Starts the app in server mode (--browser) and checks that the main endpoints respond.

From source:        python installer/smoke_test.py
Built file:         python installer/smoke_test.py dist/Potion.exe
                  python installer/smoke_test.py dist/Potion.app/Contents/MacOS/Potion
Data is written to a new empty temporary folder on each run; your real notes are never touched.
"""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def fetch(address: str) -> tuple[int, bytes]:
    with urllib.request.urlopen(address, timeout=120) as y:
        return y.status, y.read()


def close(process: subprocess.Popen) -> None:
    try:
        import psutil
        for child in psutil.Process(process.pid).children(recursive=True):
            child.kill()
    except Exception:
        pass
    process.kill()
    process.wait(timeout=10)


def main() -> int:
    port = free_port()
    command = ([os.path.abspath(sys.argv[1])] if len(sys.argv) > 1 else [sys.executable, "-m", "app.main"])
    command += ["--browser", "--port", str(port)]
    with tempfile.TemporaryDirectory() as data:
        env_scope = dict(os.environ, POTION_VERI=data, PYTHONIOENCODING="utf-8")
        process = subprocess.Popen(command, cwd=ROOT, env=env_scope, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        base = f"http://127.0.0.1:{port}"
        try:
            for _ in range(600):
                if process.poll() is not None:
                    print(process.stderr.read().decode("utf-8", "replace"), file=sys.stderr)
                    print("ERROR: application closed early", file=sys.stderr)
                    return 1
                try:
                    fetch(base + "/api/status")
                    break
                except OSError:
                    time.sleep(0.5)
            else:
                print("ERROR: server did not start within 300 s", file=sys.stderr)
                return 1

            state = json.loads(fetch(base + "/api/status")[1])
            fields = json.loads(fetch(base + "/api/space")[1])
            diagnostics = json.loads(fetch(base + "/api/diagnostics")[1])
            page = fetch(base + "/")[1].decode("utf-8")
            audit_entries = {
                "version": bool(state.get("version")),
                "fts5": bool(state.get("fts5")),
                "workspace": len(fields) > 0,
                "diagnostics": diagnostics.get("version") == state.get("version"),
                "interface": "<title>Potion</title>" in page,
            }
            for path_value in ("/style.css", "/js/app.js", "/js/editor.js", "/js/database.js", "/icon.png"):
                audit_entries[path_value] = fetch(base + path_value)[0] == 200
        finally:
            close(process)

    for name, done in audit_entries.items():
        print(f"{'done' if done else 'FAIL '}  {name}")
    print(f"Potion {state.get('version')} · SQLite {state.get('sqlite')} · {diagnostics.get('isletim')}")
    return 0 if all(audit_entries.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
