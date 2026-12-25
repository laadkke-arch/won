"""Session transitions are serialized with input and deadlines on the relay."""
import logging
import threading
import time

from .engine import TIMEOUT, EngineRun, EngineStatus, SessionEngine

log = logging.getLogger("adjust")

TRANSITIONS = {
    "start": (("idle", "stopped"), "starting", "running"),
    "pause": (("running",), "running", "paused"),
    "resume": (("paused",), "paused", "running"),
    "stop": (("running", "paused"), "stopping", "stopped"),
    "takeover": (("paused",), "stopping", "stopped"),
}
COMMANDS = (*TRANSITIONS, "emergency_release")
# Log only precomputed event names. Adapter objects and request values never
# become logging arguments, including on a failed transition.
DECISIONS = {name: (f"session_{name}_rejected", f"session_{name}_accepted") for name in COMMANDS}
OUTCOMES = {name: f"session_{name}" for name in ("idle", "running", "paused", "stopped")}
FAULTS = {name: f"session_fault_{name}" for name in (
    "capture_unavailable", "engine_exit", "engine_timeout", "engine_fault",
    "release_timeout", "release_failed", "hid_fault")}


class Session:
    def __init__(self, engine: SessionEngine, capture_ready, release):
        self.engine = engine
        self.capture_ready = capture_ready
        self.release = release
        self.run = None
        self.interrupt = None
        self.deadline = 0
        self.snapshot = {}
        self._publish("idle")

    def _publish(self, state, pending=None, error=None):
        # Replace the whole snapshot. HTTP and WS readers never observe a
        # mixture of fields from different transitions.
        self.snapshot = dict(state=state, pending=pending, last_error=error,
                             seq=self.snapshot.get("seq", -1) + 1,
                             updated_ms=time.time_ns() // 1_000_000)
        if state == "fault":
            log.warning(FAULTS.get(error, "session_fault"))
        elif not pending:
            log.info(OUTCOMES.get(state, "session_unknown"))

    def verify_stopped(self):
        """Do not give an unknown or already running adapter manual access."""
        started = time.monotonic()
        try:
            report = self.engine.status()
            if (not isinstance(report, EngineStatus) or report.state != "stopped"
                    or not report.fresh(TIMEOUT, since=started)
                    or time.monotonic() - started >= TIMEOUT):
                raise RuntimeError("unconfirmed startup")
        except Exception:
            self.interrupt_and_release("engine_fault", force=True)
            raise

    @property
    def manual_allowed(self):
        return self.snapshot["state"] in ("idle", "stopped") and not self.snapshot["pending"]

    def request(self, command, now):
        """Return an admission error or None. Completion is reported in state."""
        if command == "emergency_release":
            self.interrupt_and_release(force=True)
            return None
        allowed, interim, _ = TRANSITIONS[command]
        if self.snapshot["pending"]:
            return "invalid_transition"
        if command == "takeover" and self.snapshot["state"] == "running":
            return "takeover_requires_pause"
        if self.snapshot["state"] not in allowed:
            return "invalid_transition"
        if command == "start" and not self.capture_ready():
            return "capture_unavailable"
        if command != "resume":
            self.release()
        self._publish(interim, command)
        self.deadline = now + TIMEOUT
        if command == "start":
            self.run = EngineRun(self.engine)
        else:
            # Takeover is a console policy. Existing adapters only need stop().
            self.run.commands.put("stop" if command == "takeover" else command)
        return None

    def interrupt_and_release(self, error=None, *, force=False):
        """Always clear the sink, even if an interrupt is pending or fails."""
        try:
            self._abort(error, force=force)
        finally:
            self.release()

    def _abort(self, error, *, force):
        if self.interrupt:
            if error:
                self._publish("stopping", "emergency_release", error)
            return
        if not force and self.snapshot["state"] == "fault":
            error = error or self.snapshot["last_error"]
        if not force and not self.run:
            if error and error != self.snapshot["last_error"]:
                self._publish("fault", error=error)
            return
        if self.run:
            self.run.cancel()
        self._publish("stopping", "emergency_release", error)
        self.deadline = time.monotonic() + TIMEOUT
        self.released = False
        worker = threading.Thread(target=self._interrupt, daemon=True, name="session-release")
        worker.start()
        self.interrupt = worker

    def _interrupt(self):
        try:
            issued = time.monotonic()
            self.engine.emergency_release()
            if self.run:
                # Never readmit input over a late start or resume.
                self.run.thread.join()
            status = self.engine.status()
            if status.state != "stopped":
                issued = time.monotonic()
                self.engine.emergency_release()
                status = self.engine.status()
            self.released = (isinstance(status, EngineStatus) and status.state == "stopped"
                             and status.fresh(TIMEOUT, since=issued))
        except Exception:
            self.released = False
        finally:
            self.finished_at = time.monotonic()

    def tick(self, now):
        if self.interrupt:
            if self.interrupt.is_alive():
                if now >= self.deadline and self.snapshot["state"] != "fault":
                    self._publish("fault", error="release_timeout")
                return
            self.interrupt = None
            # Keep an unconfirmed run for the next emergency attempt. Its
            # outstanding adapter call may still return after a failed release.
            if self.released:
                self.run = None
            error = self.snapshot["last_error"] if self.released else "release_failed"
            if self.finished_at >= self.deadline:
                error = "release_timeout"
            self.release()
            self._publish("fault" if error else "stopped", error=error)
            return
        if not self.run or self.snapshot["state"] == "fault":
            return
        if not self.capture_ready():
            return self.interrupt_and_release("capture_unavailable")
        alive = self.run.thread.is_alive()
        if self.run.error:
            return self.interrupt_and_release(self.run.error)
        pending = self.snapshot["pending"]
        report = self.run.report
        if (pending and now >= self.deadline) or (report and not report.fresh(TIMEOUT)):
            return self.interrupt_and_release("engine_timeout")
        if report and pending and report.state == TRANSITIONS[pending][2]:
            if report.state == "stopped":
                if alive:
                    return
                self.run = None
            if report.state in ("paused", "stopped"):
                self.release()
            self._publish(report.state)
        elif not alive:
            self.interrupt_and_release("engine_exit")

    def shutdown(self, failed):
        if self.interrupt:
            self.interrupt.join(TIMEOUT)
        if failed:
            self._publish("fault", error="hid_fault")
        elif self.interrupt:
            # Apply the same deadline and final neutral report as a live stop.
            self.tick(time.monotonic())
