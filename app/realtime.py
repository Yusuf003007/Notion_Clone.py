"""Real-time collaborative editing.

The client learns about changes to the records on its open page from the server and fetches the new values.
  - Hub.publish(): after each transaction, publishes the affected records
  - Hub.wait_for(): the client waits with long polling and returns immediately when an event arrives
  - presence: who is on which page / block (dropped after 30 s without a signal)
  - network_start(): opens the same app on the local network with a second listener (invitation code)
"""
from __future__ import annotations

import secrets
import socket
import threading
import time
from collections import deque

PRESENCE_LIFETIME = 30.0       # seconds: a user is removed from the list after this period without a heartbeat
WAIT_SECONDS = 20.0           # seconds: long polling waits for at most this duration


class Hub:
    def __init__(self, capacity: int = 400):
        self._condition = threading.Condition()
        self.seq = 0
        self._events: deque[dict] = deque(maxlen=capacity)
        self._presence: dict[str, dict] = {}

    # Events
    def publish(self, event: dict) -> int:
        with self._condition:
            self.seq += 1
            self._events.append({**event, "seq": self.seq, "time": time.time()})
            self._condition.notify_all()
            return self.seq

    def wait_for(self, last: int, duration: float = WAIT_SECONDS) -> dict:
        """Returns events after the given cursor; otherwise waits up to the specified duration.
        reload=True: the client missed events or the server restarted."""
        end = time.monotonic() + duration
        with self._condition:
            if last < 0:
                return {"seq": self.seq, "olaylar": [], "reload": False}
            if last > self.seq:
                return {"seq": self.seq, "olaylar": [], "reload": True}
            while self.seq == last:
                remaining = end - time.monotonic()
                if remaining <= 0:
                    break
                self._condition.wait(remaining)
            new = [o for o in self._events if o["seq"] > last]
            escaped = bool(self._events) and self._events[0]["seq"] > last + 1
            return {"seq": self.seq, "olaylar": new, "reload": escaped}

    # Presence
    def presence_update(self, caller: str, info: dict) -> None:
        now = time.time()
        with self._condition:
            old = self._presence.get(caller)
            self._presence[caller] = {**info, "client": caller, "time": now}
            changed = (old is None or any(old.get(k) != info.get(k) for k in ("name", "color", "page", "block")))
        if changed:
            self.publish({"type": "varlik", "client": caller})

    def presence_remove(self, caller: str) -> None:
        with self._condition:
            existed = self._presence.pop(caller, None) is not None
        if existed:
            self.publish({"type": "varlik", "client": caller})

    def assets(self) -> list[dict]:
        limit_value = time.time() - PRESENCE_LIFETIME
        with self._condition:
            for k in [k for k, v in self._presence.items() if v["time"] < limit_value]:
                del self._presence[k]
            return [{k: v for k, v in x.items() if k != "time"} for x in self._presence.values()]


hub = Hub()


# Local network sharing
_net = {"server": None, "is_": None, "port": None}
_net_lock = threading.Lock()


def local_ip() -> str:
    """The local network address of this computer. A UDP 'connect' sends no packet; it only
    asks the operating system which network interface it would use."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("10.254.254.254", 1))
            return s.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def network_status() -> dict:
    return {"open": _net["server"] is not None, "port": _net["port"]}


def network_start(application, preference: int = 8790) -> int:
    """Opens the same Flask application with a second Waitress listener on 0.0.0.0.
    Access is restricted by the invitation code check in api.py."""
    from waitress import create_server
    with _net_lock:
        if _net["server"] is not None:
            return _net["port"]
        if not application.config.get("INVITE"):
            application.config["INVITE"] = secrets.token_urlsafe(12)
        try:
            server = create_server(application, host="0.0.0.0", port=preference, threads=16)
        except OSError:
            server = create_server(application, host="0.0.0.0", port=0, threads=16)
        port = server.effective_port
        is_ = threading.Thread(target=server.run, daemon=True, name="network-server")
        is_.start()
        _net.update(server=server, is_=is_, port=port)
        return port


def network_stop(application) -> None:
    with _net_lock:
        server = _net.get("server")
        _net.update(server=None, is_=None, port=None)
        application.config["INVITE"] = None          # Open sessions are also rejected on the next request
    if server is not None:
        try:
            server.close()
        except Exception:
            pass
