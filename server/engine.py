"""Capture-host session adapter. Adapters never own or receive the HID sink."""
from collections import deque
from dataclasses import dataclass
import queue
import threading
import time
from typing import Protocol

TIMEOUT = .5


@dataclass(frozen=True)
class EngineStatus:
    state: str
    heartbeat: float  # time.monotonic() of the last live response

    def fresh(self, timeout, *, since=0):
        return (type(self.heartbeat) in (int, float)
                and self.heartbeat >= since
                and 0 <= time.monotonic() - self.heartbeat < timeout)


class SessionEngine(Protocol):
    """Commands return after transition. Emergency release must interrupt any call."""
    def start(self) -> None: ...
    def pause(self) -> None: ...
    def resume(self) -> None: ...
    def stop(self) -> None: ...
    def emergency_release(self) -> None: ...
    def status(self) -> EngineStatus: ...


class FakeEngine:
    """Memory-only lifecycle with bounded diagnostics and injectable failures."""
    def __init__(self):
        self.state = "stopped"
        self.calls = deque(maxlen=64)
        self.fail = self.hang = None
        self.timeout = False
        self._interrupt = threading.Event()

    def _call(self, name):
        if name != "status":
            self.calls.append(name)
        if self.fail == name:
            raise RuntimeError
        if self.state == "exited" and name in ("pause", "resume", "stop"):
            raise RuntimeError
        if self.hang == name:
            self.hang = None
            self._interrupt.wait(2)
            raise TimeoutError

    def start(self):
        self._interrupt.clear()
        self._call("start")
        self.state = "running"

    def pause(self):
        self._call("pause")
        self.state = "paused"

    def resume(self):
        self._call("resume")
        self.state = "running"

    def stop(self):
        self._call("stop")
        self.state = "stopped"

    def emergency_release(self):
        self._interrupt.set()
        self._call("emergency_release")
        self.state = "stopped"

    def crash(self):
        self.state = "exited"

    def status(self):
        self._call("status")
        stale = self.timeout and self.state != "stopped"
        return EngineStatus(self.state, time.monotonic() - (60 if stale else 0))


class EngineRun:
    """One serialized adapter loop per run, independent of relay deadlines."""
    def __init__(self, engine: SessionEngine):
        self.engine = engine
        self.report = None
        self.error = None
        self.commands = queue.SimpleQueue()
        self.cancelled = threading.Event()
        self.thread = threading.Thread(target=self._run, daemon=True, name="session-engine")
        self.thread.start()

    def cancel(self):
        self.cancelled.set()
        self.commands.put(None)

    def _run(self):
        command = "start"
        expected = "running"
        try:
            while not self.cancelled.is_set():
                if command:
                    issued = time.monotonic()
                    getattr(self.engine, command)()
                    expected = {"start": "running", "pause": "paused",
                                "resume": "running", "stop": "stopped"}[command]
                if self.cancelled.is_set():
                    return
                status = self.engine.status()
                if not isinstance(status, EngineStatus):
                    self.error = "engine_fault"
                    return
                if status.state != expected:
                    self.error = "engine_exit"
                    return
                if not status.fresh(TIMEOUT, since=issued):
                    self.error = "engine_timeout"
                    return
                self.report = status
                if expected == "stopped":
                    return
                try:
                    command = self.commands.get(timeout=.05)
                except queue.Empty:
                    command = None
        except TimeoutError:
            self.error = "engine_timeout"
        except Exception:
            self.error = "engine_fault"
