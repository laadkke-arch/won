"""One hardware caller with a deadline independent of HTTP and video."""
import asyncio
import logging
import queue
import threading
import time
from collections.abc import Callable
from concurrent.futures import Future
from dataclasses import dataclass

from .engine import FakeEngine
from .protocol import LIMITS
from .session import DECISIONS, Session

log = logging.getLogger("adjust")


@dataclass(eq=False)
class Peer:
    revoked: str | None = None
    release_status: str = "unknown"
    last_ack: dict | None = None
    # Local callers have no browser. A remote peer needs its own stream.
    view_id: int | None = None
    view_ready: Callable[[], bool] | None = None
    viewer: bool = False


class Relay:
    def __init__(self, sink, deadman_ms=800, *, engine=None, capture_ready=lambda: False):
        self.sink = sink
        self.deadman_ms = deadman_ms
        self.owner = None
        self.armed = False
        self._armed_view = None
        self.manual_loss = None
        self.held = (0, 0)
        self.release_status = "unknown"
        self.failed = False
        self.keys, self.buttons = set(), set()
        self.session = Session(engine if engine is not None else FakeEngine(),
                               capture_ready, self._release)
        # Each socket awaits a single call. Reserve additional capacity for
        # simultaneous disconnections, logout and process shutdown.
        self._requests = queue.Queue(4 * LIMITS["sockets"] + 4)
        self._thread = threading.Thread(target=self._run, daemon=True, name="control-relay")
        self._gate = threading.Lock()
        self._ready = Future()
        self._stopping = threading.Event()
        self._shutdown_failed = False
        self._last = 0

    async def start(self):
        self._thread.start()
        try:
            await asyncio.wait_for(asyncio.wrap_future(self._ready), 1)
        except TimeoutError:
            self._fail_closed()
            raise RuntimeError("relay startup timed out") from None

    def _fail_closed(self):
        self.failed = True
        self._stopping.set()
        peer = self.owner
        if peer:
            peer.revoked = "fault"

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
        try:
            async with asyncio.timeout(1):
                if command[0] == "detach":
                    return await asyncio.shield(future)
                return await future
        except TimeoutError:
            self._fail_closed()
            return "unavailable"

    async def stop(self):
        self._stopping.set()
        if self._thread.is_alive():
            await asyncio.to_thread(self._thread.join, 1)
        if self._thread.is_alive():
            self._fail_closed()
            log.error("relay_stop_timeout")
            raise RuntimeError("relay shutdown unconfirmed")
        if self._shutdown_failed:
            raise RuntimeError("relay cleanup failed")

    def _clear(self, revoke=None):
        peer = self.owner if revoke else None
        if peer:
            peer.release_status = "pending"
            peer.revoked = revoke
            self.owner = None
            self.manual_loss = None
            log.info("controller_lost")
        try:
            self.session.interrupt_and_release("hid_fault" if revoke == "fault" else None)
        finally:
            if peer:
                peer.release_status = self.release_status

    def _release(self):
        self.armed = False
        self._armed_view = None
        if self.sink:
            failed = self.release_status == "failed"
            self.release_status = "pending"
            log.info("host_release_pending")
            try:
                self.sink.release()
            except Exception:
                self.release_status = "failed"
                log.error("host_release_failed")
                raise
            self.release_status = "failed" if failed else "sent"
            log.info("host_release_retry_sent" if failed else "host_release_sent")
        self.keys.clear()
        self.buttons.clear()
        self.held = (0, 0)

    def _video_block(self, peer):
        if not self.session.capture_ready():
            return "capture_unavailable"
        view = peer.view_ready
        if peer.view_id is not None and (not view or not view() or
                                         (self.armed and view is not self._armed_view)):
            return "view_unavailable"
        return None

    def manual(self):
        """Readiness to enable is separate from an existing grant."""
        owner = self.owner
        if self.failed or self._stopping.is_set() or self.release_status != "sent":
            reason = "unavailable"
        elif not owner or owner.revoked:
            reason = "no_controller"
        elif not self.session.manual_allowed:
            reason = "session_active"
        else:
            reason = self._video_block(owner)
        return dict(ready=reason is None, armed=self.armed and reason is None,
                    blocked_reason=reason, last_loss=self.manual_loss)

    def _check_video(self, peer):
        reason = self._video_block(peer)
        if reason and self.armed:
            self.manual_loss = reason
            self._release()
            log.info("manual_video_lost")
        return reason

    def _session_command(self, peer, command, command_id, now):
        previous = peer.last_ack
        retry = previous and command_id == previous["id"] and command == previous["command"]
        joined = self.session.interrupt is not None
        if retry:
            if command != "emergency_release":
                return previous
            # An emergency retry must also clear any newly held manual input.
            if self.session.snapshot["state"] != "fault":
                self._release()
                return {**previous, "joined": joined}
        if previous and command_id <= previous["id"] and command != "emergency_release":
            reason = "id_conflict" if command_id == previous["id"] else "out_of_order"
        else:
            reason = self.session.request(command, now)
        ack = dict(id=command_id, command=command, ok=reason is None, reason=reason,
                   seq=self.session.snapshot["seq"], at_ms=time.time_ns() // 1_000_000)
        if command == "emergency_release":
            ack["joined"] = joined
        if not previous or command_id > previous["id"] or retry:
            peer.last_ack = ack
        return ack

    def _command(self, peer, command, now):
        kind, *args = command
        if kind == "hello":
            if self.sink and self.owner is None and peer.revoked is None:
                self.owner = peer
                self._last = now
                log.info("controller_acquired")
                return "controller"
            peer.viewer = True
            log.info("viewer_acquired")
            return "viewer"
        if self.owner is not peer:
            return "read_only"
        self._last = now
        if kind == "detach":
            self._clear("disconnect")
        elif kind == "release_all":
            self._clear()
        elif kind == "session":
            ack = self._session_command(peer, *args, now)
            log.info(DECISIONS[args[0]][ack["ok"]])
            return ack
        elif kind in ("heartbeat", "ping"):
            return "ok"
        elif not self.session.manual_allowed:
            return "session_active"
        elif reason := self._check_video(peer):
            return reason
        elif kind == "enable_input":
            if not self.armed:
                self.manual_loss = None
                self._armed_view = peer.view_ready
                self.armed = True
                log.info("manual_enabled")
        elif not self.armed:
            return "input_disabled"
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
        else:
            raise ValueError("bad internal command")
        return "ok"

    def _run(self):
        pending = None
        try:
            if self.sink:
                self.sink.open()
                self.session.verify_stopped()
                self._release()
            if self._stopping.is_set():
                return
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
                self.session.tick(now)
                # Controller traffic and other viewers cannot renew a lost view.
                if self.owner and self.armed:
                    self._check_video(self.owner)
                # A final release can block while a queued manual edge waits.
                # Recheck authority before dispatching that edge.
                if self._stopping.is_set():
                    break
                if self.owner and time.monotonic() - previous >= .110:
                    self._clear("deadman")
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
                shutting_down = not self.failed
                try:
                    self._clear("fault" if self.failed else "shutdown")
                    self.session.shutdown(self.failed)
                    if shutting_down and self.session.snapshot["last_error"] in (
                            "release_timeout", "release_failed"):
                        self._shutdown_failed = True
                except Exception:
                    self._shutdown_failed = shutting_down
                    self.failed = True
                    log.error("release_failed")
                    self.session.shutdown(True)
                try:
                    self.sink.close()
                except Exception:
                    self._shutdown_failed = True
                    log.error("close_failed")
            while True:
                if pending and (pending.running() or
                                (not pending.done() and pending.set_running_or_notify_cancel())):
                    pending.set_result("unavailable")
                try:
                    _, _, pending = self._requests.get_nowait()
                except queue.Empty:
                    break
