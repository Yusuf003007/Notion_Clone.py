"""Cok kullanicili gercek zamanli duzenleme.

Istemci, actigi sayfadaki kayitlar degisince bunu sunucudan ogrenir ve yeni degerleri ceker.
  - Merkez.yayinla(): her transaction'dan sonra etkilenen kayitlari yayinlar
  - Merkez.bekle(): istemci uzun yoklama (long-poll) ile bekler, olay gelince hemen doner
  - varlik: kim hangi sayfada / hangi blokta (30 sn sinyal gelmezse duser)
  - ag_baslat(): ayni uygulamayi yerel aga ikinci bir dinleyiciyle acar (davet kodu ile)
"""
from __future__ import annotations

import secrets
import socket
import threading
import time
from collections import deque

VARLIK_OMRU = 30.0       # sn: bu kadar sinyal gelmeyen kullanici listeden duser
BEKLEME = 20.0           # sn: uzun yoklama en fazla bu kadar bekler


class Merkez:
    def __init__(self, kapasite: int = 400):
        self._kosul = threading.Condition()
        self.seq = 0
        self._olaylar: deque[dict] = deque(maxlen=kapasite)
        self._varlik: dict[str, dict] = {}

    # olaylar
    def yayinla(self, olay: dict) -> int:
        with self._kosul:
            self.seq += 1
            self._olaylar.append({**olay, "seq": self.seq, "zaman": time.time()})
            self._kosul.notify_all()
            return self.seq

    def bekle(self, son: int, sure: float = BEKLEME) -> dict:
        """son'dan sonraki olaylari dondurur; yoksa sure kadar bekler.
        yeniden_yukle=True: istemci arada olay kacirdi (ya da sunucu yeniden basladi)."""
        bitis = time.monotonic() + sure
        with self._kosul:
            if son < 0:
                return {"seq": self.seq, "olaylar": [], "yeniden_yukle": False}
            if son > self.seq:
                return {"seq": self.seq, "olaylar": [], "yeniden_yukle": True}
            while self.seq == son:
                kalan = bitis - time.monotonic()
                if kalan <= 0:
                    break
                self._kosul.wait(kalan)
            yeni = [o for o in self._olaylar if o["seq"] > son]
            kacti = bool(self._olaylar) and self._olaylar[0]["seq"] > son + 1
            return {"seq": self.seq, "olaylar": yeni, "yeniden_yukle": kacti}

    # varlik (presence)
    def varlik_guncelle(self, istemci: str, bilgi: dict) -> None:
        simdi = time.time()
        with self._kosul:
            eski = self._varlik.get(istemci)
            self._varlik[istemci] = {**bilgi, "istemci": istemci, "zaman": simdi}
            degisti = (eski is None or any(eski.get(k) != bilgi.get(k) for k in ("ad", "renk", "sayfa", "blok")))
        if degisti:
            self.yayinla({"tur": "varlik", "istemci": istemci})

    def varlik_sil(self, istemci: str) -> None:
        with self._kosul:
            vardi = self._varlik.pop(istemci, None) is not None
        if vardi:
            self.yayinla({"tur": "varlik", "istemci": istemci})

    def varliklar(self) -> list[dict]:
        sinir = time.time() - VARLIK_OMRU
        with self._kosul:
            for k in [k for k, v in self._varlik.items() if v["zaman"] < sinir]:
                del self._varlik[k]
            return [{k: v for k, v in x.items() if k != "zaman"} for x in self._varlik.values()]


merkez = Merkez()


# yerel agda paylasim
_ag = {"sunucu": None, "is_": None, "port": None}
_ag_kilit = threading.Lock()


def yerel_ip() -> str:
    """Bu bilgisayarin yerel ag adresi. UDP 'connect' paket gondermez, yalnizca
    isletim sisteminin hangi arayuzu sececegini sorar."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("10.254.254.254", 1))
            return s.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def ag_durumu() -> dict:
    return {"acik": _ag["sunucu"] is not None, "port": _ag["port"]}


def ag_baslat(uygulama, tercih: int = 8790) -> int:
    """Ayni Flask uygulamasini 0.0.0.0 uzerinde ikinci bir waitress dinleyicisiyle acar.
    Erisim, api.py'deki davet kodu kontroluyle sinirlidir."""
    from waitress import create_server
    with _ag_kilit:
        if _ag["sunucu"] is not None:
            return _ag["port"]
        if not uygulama.config.get("DAVET"):
            uygulama.config["DAVET"] = secrets.token_urlsafe(12)
        try:
            sunucu = create_server(uygulama, host="0.0.0.0", port=tercih, threads=16)
        except OSError:
            sunucu = create_server(uygulama, host="0.0.0.0", port=0, threads=16)
        port = sunucu.effective_port
        is_ = threading.Thread(target=sunucu.run, daemon=True, name="ag-sunucusu")
        is_.start()
        _ag.update(sunucu=sunucu, is_=is_, port=port)
        return port


def ag_durdur(uygulama) -> None:
    with _ag_kilit:
        sunucu = _ag.get("sunucu")
        _ag.update(sunucu=None, is_=None, port=None)
        uygulama.config["DAVET"] = None          # acik oturumlar da bir sonraki istekte reddedilir
    if sunucu is not None:
        try:
            sunucu.close()
        except Exception:
            pass
