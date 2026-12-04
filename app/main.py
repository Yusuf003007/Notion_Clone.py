"""Masaustu kabugu: waitress + Flask sunucusunu baslatir ve pywebview penceresini acar.

Windows'ta pencere WebView2 kullanir. --tarayici ile yalniz sunucu calisir.
"""
import argparse
import os
import secrets
import socket
import sys
import threading

from waitress import serve

from . import masaustu
from .api import uygulama_olustur
from .db import veri_yolu as db_yolu


def bos_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def sunucuyu_baslat(uygulama, port: int) -> threading.Thread:
    is_parcasi = threading.Thread(
        target=serve,
        args=(uygulama,),
        kwargs={"host": "127.0.0.1", "port": port, "threads": 32, "_quiet": True},
        daemon=True,
    )
    is_parcasi.start()
    return is_parcasi


def main(argv: list[str] | None = None) -> int:
    ayristirici = argparse.ArgumentParser(prog="potion")
    ayristirici.add_argument("--port", type=int, default=0, help="0 = boş port seç")
    ayristirici.add_argument("--tarayici", action="store_true",
                             help="pencere yerine sadece sunucuyu çalıştır")
    ayristirici.add_argument("--sayfa", help="açılışta bu sayfayı aç (potion://<id> de olur)")
    ayristirici.add_argument("--bekle", type=int, help="yeniden başlatmada: bu pid kapanana kadar bekle")
    ayristirici.add_argument("--yeniden-basladi", action="store_true", help="Windows çökme sonrası yeniden açtı")
    secenek, _ = ayristirici.parse_known_args(argv)
    sayfa = masaustu.sayfa_argumani(sys.argv[1:] if argv is None else argv)
    veri_klasoru = os.path.dirname(db_yolu())

    if secenek.bekle:                 # Yeniden baslat: eski surec kilidi birakana kadar bekle
        masaustu.eski_ornegi_bekle(secenek.bekle)

    # ikinci kez acilirsa calisan pencereyi one getir ve cik
    if not secenek.tarayici and not masaustu.tek_ornek_kilidi():
        if masaustu.calisan_ornege_bildir(veri_klasoru, sayfa):
            return 0

    port = secenek.port or bos_port()
    uygulama = uygulama_olustur()
    uygulama.config["ORNEK_BELIRTECI"] = secrets.token_hex(16)
    sunucuyu_baslat(uygulama, port)
    adres = f"http://127.0.0.1:{port}/"
    if not secenek.tarayici:
        masaustu.calisan_ornegi_kaydet(veri_klasoru, port, uygulama.config["ORNEK_BELIRTECI"])

    if secenek.tarayici:
        print(f"Sunucu hazir: {adres}  (Ctrl+C ile cik)")
        try:
            threading.Event().wait()
        except KeyboardInterrupt:
            return 0
        return 0

    try:
        import webview
    except ImportError:
        print("pywebview kurulu değil; --tarayici ile çalıştırın.", file=sys.stderr)
        return 2

    webview.settings["ALLOW_DOWNLOADS"] = True       # disa aktarma dosyalari
    masaustu.uygulama_kimligi()                      # gelistirmede gorev cubugunda kendi simgesi
    depo = os.path.join(veri_klasoru, "webview")
    baslik = "Potion"
    koyu = bool(masaustu.pencere_ayari().get("koyu"))
    # pencere icerik yuklenene kadar gizli kalir, sonra saydamliktan acilarak gelir
    pencere = webview.create_window(
        baslik,
        adres + (f"#/{sayfa}" if sayfa else ""),
        width=1280,
        height=820,
        min_size=(900, 600),
        hidden=True,
        background_color="#191919" if koyu else "#ffffff",
    )
    gosterildi = threading.Event()

    def goster() -> None:
        if gosterildi.is_set():
            return
        gosterildi.set()
        hwnd = masaustu.pencere_bul(baslik)
        masaustu.pencere_hwnd = hwnd
        masaustu.pencere_simgesi(hwnd)
        masaustu.pencere_efekti()
        if hwnd:
            masaustu.pencere_saydamlik_gecisi(hwnd, 0, 0, 0)      # once tamamen saydam
        pencere.show()
        masaustu.pencere_one_cikar(hwnd)
        if hwnd:
            masaustu.pencere_saydamlik_gecisi(hwnd, 0, 255, 0.18)  # acilis gecisi

    def kapaniyor() -> None:
        if masaustu.pencere_hwnd:
            masaustu.pencere_saydamlik_gecisi(masaustu.pencere_hwnd, 255, 0, 0.14)   # kapanis gecisi

    pencere.events.loaded += lambda *_: goster()
    pencere.events.closing += kapaniyor
    yedek = threading.Timer(6.0, goster)          # yukleme olayi gelmezse yine de goster
    yedek.daemon = True
    yedek.start()
    masaustu.pencere_kapat = pencere.destroy
    masaustu.yeniden_baslatma_kaydet()             # cokme/guncelleme sonrasi kendini yeniden ac

    def one_getir(sayfa_id: str | None) -> None:
        pencere.restore()
        pencere.show()
        pencere.on_top = True          # Windows odagi calmaya izin vermez; kisa sure ustte tut
        pencere.on_top = False
        if sayfa_id:                   # regex ile dogrulanmis uuid, JS'e guvenle gomulebilir
            pencere.evaluate_js(f"location.hash = '#/{sayfa_id}'")

    masaustu.pencere_one_getir = one_getir
    # private_mode=False: tema, acik dallar gibi localStorage ayarlari kalici olsun
    webview.start(private_mode=False, storage_path=depo)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
