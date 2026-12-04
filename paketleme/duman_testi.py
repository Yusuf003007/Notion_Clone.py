"""Uygulamayi sunucu kipinde (--tarayici) baslatir ve temel uclarin cevap verdigini denetler.

Kaynaktan:        python paketleme/duman_testi.py
Derlenmis dosya:  python paketleme/duman_testi.py dist/Potion.exe
                  python paketleme/duman_testi.py dist/Potion.app/Contents/MacOS/Potion
Veri her calismada bos bir gecici klasore yazilir; gercek notlara dokunulmaz.
"""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

KOK = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def bos_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def getir(adres: str) -> tuple[int, bytes]:
    with urllib.request.urlopen(adres, timeout=10) as y:
        return y.status, y.read()


def kapat(surec: subprocess.Popen) -> None:
    try:
        import psutil
        for cocuk in psutil.Process(surec.pid).children(recursive=True):
            cocuk.kill()
    except Exception:
        pass
    surec.kill()
    surec.wait(timeout=10)


def main() -> int:
    port = bos_port()
    komut = ([os.path.abspath(sys.argv[1])] if len(sys.argv) > 1 else [sys.executable, "-m", "app.main"])
    komut += ["--tarayici", "--port", str(port)]
    with tempfile.TemporaryDirectory() as veri:
        ortam = dict(os.environ, POTION_VERI=veri, PYTHONIOENCODING="utf-8")
        surec = subprocess.Popen(komut, cwd=KOK, env=ortam, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        taban = f"http://127.0.0.1:{port}"
        try:
            for _ in range(120):
                if surec.poll() is not None:
                    print(surec.stderr.read().decode("utf-8", "replace"), file=sys.stderr)
                    print("HATA: uygulama erken kapandi", file=sys.stderr)
                    return 1
                try:
                    getir(taban + "/api/durum")
                    break
                except OSError:
                    time.sleep(0.5)
            else:
                print("HATA: sunucu 60 sn icinde acilmadi", file=sys.stderr)
                return 1

            durum = json.loads(getir(taban + "/api/durum")[1])
            alanlar = json.loads(getir(taban + "/api/space")[1])
            tanilama = json.loads(getir(taban + "/api/tanilama")[1])
            sayfa = getir(taban + "/")[1].decode("utf-8")
            denetimler = {
                "surum": bool(durum.get("surum")),
                "fts5": bool(durum.get("fts5")),
                "calisma alani": len(alanlar) > 0,
                "tanilama": tanilama.get("surum") == durum.get("surum"),
                "arayuz": "<title>Potion</title>" in sayfa,
            }
            for yol in ("/style.css", "/js/app.js", "/js/editor.js", "/js/veritabani.js", "/ikon.png"):
                denetimler[yol] = getir(taban + yol)[0] == 200
        finally:
            kapat(surec)

    for ad, tamam in denetimler.items():
        print(f"{'tamam' if tamam else 'HATA '}  {ad}")
    print(f"Potion {durum.get('surum')} · SQLite {durum.get('sqlite')} · {tanilama.get('isletim')}")
    return 0 if all(denetimler.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
