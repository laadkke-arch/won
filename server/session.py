"""Session transitions are serialized with input and deadlines on the relay."""
import threading
import time

from .engine import EngineRun, SessionEngine

TIMEOUT = .5
TRANSITIONS = {
    "start": (("idle", "stopped"), "starting", "running"),
    "pause": (("running",), "running", "paused"),
    "resume": (("paused",), "paused", "running"),
    "stop": (("running", "paused"), "stopping", "stopped"),
}
COMMANDS = (*TRANSITIONS, "emergency_release")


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

    @property
    def manual_allowed(self):
        return self.snapshot["state"] in ("idle", "stopped")

    def request(self, command, now):
        """Return an admission error or None. Completion is reported in state."""
        if command == "emergency_release":
            self.abort(force=True)
            self.release()
            return None
        allowed, interim, _ = TRANSITIONS[command]
        if self.snapshot["pending"] or self.snapshot["state"] not in allowed:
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
            self.run.commands.put(command)
        return None

    def abort(self, error=None, *, force=False):
        """Block manual input immediately. The caller releases HID independently."""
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
        self.interrupt = threading.Thread(target=self._interrupt, daemon=True,
                                          name="session-release")
        self.interrupt.start()

    def _interrupt(self):
        try:
            self.engine.emergency_release()
            if self.run:
                # Never readmit input over a late start or resume.
                self.run.thread.join()
            status = self.engine.status()
            if status.state != "stopped":
                self.engine.emergency_release()
                status = self.engine.status()
            self.released = status.state == "stopped" and status.fresh(TIMEOUT)
        except Exception:
            self.released = False

    def _fault(self, reason):
        self.abort(reason)
        self.release()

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
            self.release()
            self._publish("fault" if error else "stopped", error=error)
            return
        if not self.run or self.snapshot["state"] == "fault":
            return
        if not self.capture_ready():
            return self._fault("capture_unavailable")
        alive = self.run.thread.is_alive()
        if self.run.error:
            return self._fault(self.run.error)
        pending = self.snapshot["pending"]
        report = self.run.report
        if (pending and now >= self.deadline) or (report and not report.fresh(TIMEOUT)):
            return self._fault("engine_timeout")
        if report and pending and report.state == TRANSITIONS[pending][2]:
            if report.state == "stopped":
                self.run = None
                self.release()
            self._publish(report.state)
        elif not alive:
            self._fault("engine_exit")

    def shutdown(self, failed):
        if self.interrupt:
            self.interrupt.join(TIMEOUT)
            if self.interrupt.is_alive():
                self._publish("fault", error="release_timeout")
                return
            if not self.released:
                self._publish("fault", error="release_failed")
                return
            self.run = self.interrupt = None
            error = self.snapshot["last_error"]
            self._publish("fault" if error else "stopped", error=error)
        if failed:
            self._publish("fault", error="hid_fault")
