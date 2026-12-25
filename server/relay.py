"""One hardware caller with a deadline independent of HTTP and video."""
import asyncio
import logging
import queue
import threading
import time
from concurrent.futures import Future
from dataclasses import dataclass

from .protocol import LIMITS

log = logging.getLogger("adjust")


@dataclass(eq=False)
class Peer:
    revoked: str | None = None


class Relay:
    def __init__(self, sink, deadman_ms=800):
        self.sink = sink
        self.deadman_ms = deadman_ms
        self.owner = None
        self.held = (0, 0)
        self.failed = False
        self.keys, self.buttons = set(), set()
        # Each socket awaits a single call. Reserve additional capacity for
        # simultaneous disconnections, logout and process shutdown.
        self._requests = queue.Queue(4 * LIMITS["sockets"] + 4)
        self._thread = threading.Thread(target=self._run, daemon=True, name="control-relay")
        self._gate = threading.Lock()
        self._ready = Future()
        self._stopping = threading.Event()
        self._last = 0

    async def start(self):
        self._thread.start()
        await asyncio.wrap_future(self._ready)

    async def call(self, peer, command):
        # Admission and failure teardown must agree on which futures to resolve.
        with self._gate:
            if self._stopping.is_set() or self.failed:
                return "unavailable"
            result = Future()
            try:
                self._requests.put_nowait((peer, command, result))
            except queue.Full:
                self.failed = True
                self._stopping.set()
                return "unavailable"
        future = asyncio.wrap_future(result)
        if command[0] == "detach":
            return await asyncio.shield(future)
        return await future

    async def stop(self):
        self._stopping.set()
        if self._thread.is_alive():
            await asyncio.to_thread(self._thread.join, 1)
        if self._thread.is_alive():
            log.error("relay_stop_timeout")

    def _clear(self, revoke=None):
        if revoke and self.owner:
            self.owner.revoked = revoke
            self.owner = None
        self.keys.clear()
        self.buttons.clear()
        self.held = (0, 0)
        if self.sink:
            self.sink.release()
        log.info("released_%s", revoke or "request")

    def _command(self, peer, command, now):
        kind, *args = command
        if kind == "hello":
            if self.sink and self.owner is None and peer.revoked is None:
                self.owner = peer
                self._last = now
                return "controller"
            return "viewer"
        if self.owner is not peer:
            return "read_only"
        self._last = now
        if kind == "detach":
            self._clear("disconnect")
        elif kind == "release_all":
            self._clear()
        elif kind in ("key", "button"):
            item, down, *point = args
            held = self.keys if kind == "key" else self.buttons
            if (item in held) == down:
                return "ok"
            if kind == "key" and down and len(held) >= LIMITS["keys"]:
                self._clear()
                return "key_limit"
            if point and point[0] is not None:
                self.sink.absolute(*point[0])
            getattr(self.sink, kind)(item, down)
            (held.add if down else held.discard)(item)
            self.held = len(self.keys), len(self.buttons)
        elif kind in ("relative", "absolute", "wheel"):
            getattr(self.sink, kind)(*args)
        elif kind not in ("heartbeat", "ping"):
            raise ValueError("bad internal command")
        return "ok"

    def _run(self):
        pending = None
        try:
            if self.sink:
                self.sink.open()
            self._ready.set_result(None)
            previous = time.monotonic()
            while not self._stopping.is_set():
                try:
                    peer, command, pending = self._requests.get(timeout=0.005)
                except queue.Empty:
                    pending = None
                now = time.monotonic()
                # A late hardware tick must never resurrect an old report after
                # a bridge watchdog reset, even if messages are waiting.
                if self.owner and (now - self._last >= self.deadman_ms / 1000
                                   or now - previous >= 0.110):
                    self._clear("deadman")
                previous = now
                if self._stopping.is_set():
                    break
                if pending and pending.set_running_or_notify_cancel():
                    pending.set_result(self._command(peer, command, now))
                pending = None
                if self.sink and self.owner and not self._stopping.is_set():
                    if time.monotonic() - previous >= .110:
                        self._clear("deadman")
                    else:
                        self.sink.tick()
        except Exception:
            self.failed = True
            log.error("control_fault")
            if not self._ready.done():
                self._ready.set_exception(RuntimeError("control unavailable"))
        finally:
            with self._gate:
                self._stopping.set()
            if self.sink:
                try:
                    self._clear("fault" if self.failed else "shutdown")
                except Exception:
                    log.error("release_failed")
                try:
                    self.sink.close()
                except Exception:
                    log.error("close_failed")
            while True:
                if pending and (pending.running() or
                                (not pending.done() and pending.set_running_or_notify_cancel())):
                    pending.set_result("unavailable")
                try:
                    _, _, pending = self._requests.get_nowait()
                except queue.Empty:
                    break
