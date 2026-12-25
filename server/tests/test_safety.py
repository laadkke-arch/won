"""Host safety checks with synthetic capture, memory sinks and controlled clocks."""
import asyncio
from dataclasses import replace
from types import SimpleNamespace
import threading
import time
import unittest
from unittest.mock import DEFAULT, AsyncMock, Mock, patch

from server.__main__ import cleanup
from server.capture import Capture, Synthetic
from server.devices import FakeHID
from server.engine import EngineStatus, FakeEngine
from server.relay import Peer, Relay
from server.session import Session
from server.tests.test_app import BUTTON, DOWN, ConsoleCase, receive, until


class ReleaseDeadline(unittest.TestCase):
    def test_completion_time_decides_even_when_first_poll_is_late(self):
        for elapsed in (.499, .500, .525):
            for shutdown in (False, True):
                with self.subTest(elapsed=elapsed, shutdown=shutdown):
                    engine = FakeEngine()
                    now = 10.0
                    clock = SimpleNamespace(monotonic=lambda: now, time_ns=time.time_ns)

                    def finish():
                        nonlocal now
                        now += elapsed

                    with (patch("server.session.time", clock), patch("server.engine.time", clock),
                          patch.object(engine, "emergency_release", side_effect=finish)):
                        session = Session(engine, lambda: True, lambda: None)
                        session.request("emergency_release", now)
                        session.interrupt.join(1)
                        self.assertFalse(session.interrupt.is_alive())
                        now = 10.6
                        if shutdown:
                            session.shutdown(False)
                        else:
                            session.tick(now)
                        self.assertEqual(session.manual_allowed, elapsed < .5)
                        if elapsed >= .5:
                            self.assertEqual(session.snapshot["last_error"], "release_timeout")
                            session.tick(now + 1)
                            self.assertFalse(session.manual_allowed)

    def test_cached_stopped_response_cannot_confirm_an_interrupt(self):
        engine = FakeEngine()
        cached = EngineStatus("stopped", time.monotonic() - .1)
        session = Session(engine, lambda: True, lambda: None)
        with patch.object(engine, "status", return_value=cached):
            session.request("emergency_release", time.monotonic())
            session.interrupt.join(1)
            session.tick(time.monotonic())
        self.assertEqual(session.snapshot["last_error"], "release_failed")
        self.assertFalse(session.manual_allowed)


class HostSafety(unittest.IsolatedAsyncioTestCase):
    async def test_cancelled_encodes_keep_both_slots_until_workers_finish(self):
        capture = Capture()
        capture.start()
        capture.join()
        workers = set()
        lock, full, finish = threading.Lock(), threading.Event(), threading.Event()
        active = peak = calls = 0

        def encode(*_):
            nonlocal active, peak, calls
            with lock:
                workers.add(threading.current_thread())
                active += 1
                calls += 1
                peak = max(active, peak)
                if active == 2:
                    full.set()
            try:
                if not finish.wait(3):
                    raise TimeoutError
                return b"discard"
            finally:
                with lock:
                    active -= 1

        def submit():
            return asyncio.create_task(capture.jpeg(0, 320, 60))

        with patch("server.capture.encode", side_effect=encode):
            tasks = [submit(), submit()]
            try:
                await until(full.is_set)
                for task in tasks:
                    task.cancel()
                results = await asyncio.gather(*tasks, return_exceptions=True)
                self.assertTrue(all(isinstance(x, asyncio.CancelledError) for x in results))
                tasks = [submit() for _ in range(6)]
                await asyncio.sleep(0)  # All replacements have reached their first await.
                self.assertEqual(len(capture._jobs), 2)
                self.assertEqual(calls, 2)
                stop = asyncio.create_task(capture.stop())
                await until(capture.done.is_set)
                self.assertFalse(stop.done())
                finish.set()
                await stop
                results = await asyncio.gather(*tasks, return_exceptions=True)
                self.assertTrue(all(isinstance(x, OSError) for x in results))
            finally:
                finish.set()
                await asyncio.gather(*tasks, return_exceptions=True)
                await capture.stop()
        self.assertEqual((calls, peak, active), (2, 2, 0))
        self.assertFalse(capture._jobs or any(t.is_alive() for t in workers))

    async def test_encode_result_discarded_if_capture_fails_before_completion(self):
        capture = Capture()
        capture.start()
        capture.join()
        self.addAsyncCleanup(capture.stop)

        def fail(*_):
            capture.failed = True
            return b"expired"

        with patch("server.capture.encode", side_effect=fail):
            with self.assertRaises(OSError):
                await capture.jpeg(0, 320, 60)
        self.assertFalse(capture._jobs)

    async def test_file_cleanup_failure_still_closes_runner_and_tunnel(self):
        runner, process, reader = AsyncMock(), object(), object()
        with (patch("server.__main__.CONNECTION") as connection,
              patch("server.__main__.close_tunnel") as close):
            connection.unlink.side_effect = OSError
            with self.assertRaises(OSError):
                await cleanup(runner, process, reader)
            runner.cleanup.assert_awaited_once_with()
            close.assert_awaited_once_with(process, reader)

    async def test_startup_needs_exclusive_open_fresh_stop_and_neutral(self):
        for failure in ("open", "running", "stale", "release"):
            with self.subTest(failure=failure):
                sink, engine = FakeHID(), FakeEngine()
                if failure == "open":
                    sink.open = Mock(side_effect=OSError)
                elif failure == "running":
                    engine.start()
                elif failure == "stale":
                    engine.status = Mock(return_value=EngineStatus("stopped", time.monotonic() - 1))
                else:
                    sink.release = Mock(side_effect=OSError)
                relay = Relay(sink, engine=engine)
                with self.assertRaises(RuntimeError):
                    await relay.start()
                await relay.stop()
                self.assertEqual(await relay.call(Peer(), ("hello",)), "unavailable")
                self.assertTrue(sink.closed)
                self.assertEqual(engine.state, "stopped")
                self.assertEqual(sink.edges, 0)

    async def test_stalled_tick_reports_unhealthy_shutdown(self):
        sink, peer = FakeHID(), Peer()
        relay = Relay(sink)
        await relay.start()
        entered, finish = threading.Event(), threading.Event()

        def blocked_tick():
            entered.set()
            finish.wait(3)

        sink.tick = blocked_tick
        try:
            await relay.call(peer, ("hello",))
            await until(entered.is_set)
            with self.assertRaisesRegex(RuntimeError, "shutdown unconfirmed"):
                await relay.stop()
            self.assertTrue(relay.failed)
            self.assertEqual(peer.revoked, "fault")
            self.assertEqual(await relay.call(peer, ("wheel", 1)), "unavailable")
        finally:
            finish.set()
            await relay.stop()
        self.assertTrue(sink.closed)

    async def test_cached_or_stale_capture_is_never_restamped(self):
        sample = Synthetic().read()
        for item in (sample, replace(sample, at=time.monotonic() - 3), sample.pixels):
            source = Mock()
            source.read.return_value = item
            capture = Capture(lambda: source)
            capture.start()
            try:
                capture.join()
                if item is sample:
                    await until(capture.ready)
                    self.assertEqual(capture.latest.at, sample.at)
                    self.assertEqual(capture.latest.acquisition_seq, sample.seq)
                await until(lambda: capture.failed)
                self.assertFalse(capture.ready())
                self.assertIsNone(capture.latest)
            finally:
                await capture.stop()
            source.close.assert_called_once_with()

    async def test_capture_timeout_propagates_and_late_read_cannot_publish(self):
        entered, finish = threading.Event(), threading.Event()

        def read():
            entered.set()
            finish.wait(3)
            return Synthetic().read()

        source = Mock()
        source.read.side_effect = read
        capture = Capture(lambda: source)
        capture.start()
        try:
            capture.join()
            await until(entered.is_set)
            with self.assertRaisesRegex(RuntimeError, "shutdown unconfirmed"):
                await capture.stop()
        finally:
            finish.set()
            await capture.stop()
        self.assertIsNone(capture.latest)
        source.close.assert_called_once_with()


class ReleaseSite(ConsoleCase):
    async def test_event_log_has_fixed_codes_and_never_echoes_inputs_or_exceptions(self):
        with self.assertLogs("adjust", level="INFO") as audit:
            cookie = await self.pair()
            ws = await self.connect()
            viewer = await self.connect(False)
            await self.hold(ws)
            await ws.send_json(dict(type="session", command="pause", id=12345))
            self.assertFalse((await receive(ws, "session_ack"))["ok"])
            await ws.send_json(dict(type="session", command="start", id=12346))
            self.assertTrue((await receive(ws, "session_ack"))["ok"])
            session = self.host.relay.session
            await until(lambda: session.snapshot["state"] == "running")
            with patch.object(session.engine, "status", side_effect=RuntimeError("private_detail")):
                await until(lambda: session.snapshot["state"] == "fault")
            await ws.send_json(dict(type="session", command="emergency_release", id=12347))
            self.assertTrue((await receive(ws, "session_ack"))["ok"])
            await until(lambda: session.snapshot["state"] == "stopped")
            await viewer.close()
            await ws.close()
            await self.runner.cleanup()
            self.runner = None
        events = [record.getMessage() for record in audit.records]
        self.assertTrue({"controller_acquired", "controller_lost", "viewer_acquired", "viewer_lost",
                         "host_release_pending", "host_release_sent", "session_pause_rejected",
                         "session_start_accepted", "session_running", "session_fault_release_failed",
                         "shutdown_started", "shutdown_complete"} <= set(events), events)
        for record in audit.records:
            self.assertIsNone(record.exc_info)
            self.assertRegex(record.getMessage(), r"^[a-z][a-z0-9_]+$")
        for hidden in (cookie.value, self.host.auth.code, "KeyA", "12345", "12346",
                       "private_detail", "RuntimeError", "127.0.0.1"):
            self.assertNotIn(hidden, " ".join(audit.output))

    async def test_failed_manual_release_audited_without_exception_text(self):
        await self.pair()
        ws = await self.connect()
        await self.hold(ws)
        with (self.assertLogs("adjust", level="INFO") as audit,
              patch.object(self.sink, "release", wraps=self.sink.release,
                           side_effect=[OSError("private_detail"), DEFAULT])):
            await ws.send_json({"type": "release_all"})
            await until(lambda: self.sink.closed)
        self.assertIn("host_release_failed", [event.getMessage() for event in audit.records])
        self.assertNotIn("private_detail", " ".join(audit.output))
        self.assertEqual(self.host.relay.release_status, "failed")

    async def test_no_capture_blocks_manual_but_stop_and_emergency_still_work(self):
        await self.pair()
        ws = await self.connect()
        await ws.send_json({"type": "enable_input"})
        ack = await receive(ws, "manual_ack")
        self.assertFalse(ack["ok"])
        self.assertEqual(ack["reason"], "capture_unavailable")
        state = await (await self.get("/api/state")).json()
        self.assertFalse(state["manual"]["ready"] or state["manual"]["armed"])
        for msg in (DOWN, BUTTON, dict(type="mouse_move", mode="abs", x=.2, y=.3),
                    dict(type="mouse_move", mode="rel", dx=1, dy=1), dict(type="wheel", delta=1)):
            await ws.send_json(msg)
            self.assertEqual((await receive(ws, "error"))["code"], "capture_unavailable")
        self.assertEqual((self.sink.edges, self.sink.scroll, self.sink.position, self.sink.travel),
                         (0, 0, None, (0, 0)))
        before = self.sink.releases
        await ws.send_json({"type": "release_all"})
        self.assertEqual((await receive(ws, "released"))["reason"], "manual")
        await ws.send_json(dict(type="session", command="emergency_release", id=1))
        self.assertTrue((await receive(ws, "session_ack"))["ok"])
        await until(lambda: self.host.relay.session.snapshot["state"] == "stopped")
        self.assertGreaterEqual(self.sink.releases, before + 2)

    async def test_stale_capture_neutralizes_holds_and_requires_deliberate_rearm(self):
        await self.pair()
        ws = await self.connect()
        await self.hold(ws)
        owner = self.host.relay.owner
        before = self.sink.releases
        with patch("server.capture.Frame.age", return_value=2000):
            await until(lambda: self.sink.releases > before)
            self.assertFalse(self.sink.keys or self.sink.buttons)
            info = await (await self.get("/api/state")).json()
            self.assertEqual(info["release_status"], "sent")
            self.assertEqual(info["manual"]["blocked_reason"], "capture_unavailable")
            self.assertEqual(info["session"]["state"], "idle")
            self.assertFalse(info["manual"]["armed"] or info["manual"]["ready"])
            await ws.send_json({"type": "heartbeat", "t": 1})
            await ws.send_json({"type": "enable_input"})
            self.assertFalse((await receive(ws, "manual_ack"))["ok"])
        self.assertIs(self.host.relay.owner, owner)
        await until(lambda: self.host.relay.manual()["ready"])
        await ws.send_json(DOWN)
        self.assertEqual((await receive(ws, "error"))["code"], "input_disabled")
        self.assertFalse(self.sink.keys)
        self.assertEqual(self.sink.releases, before + 1)
        self.assertEqual(self.host.relay.manual()["last_loss"], "capture_unavailable")
        await self.hold(ws)
        self.assertIsNone(self.host.relay.manual()["last_loss"])

    async def test_healthy_viewer_cannot_keep_stalled_controller_armed(self):
        await self.pair()
        ws = await self.connect()
        viewer = await self.connect(False)
        await viewer.send_json({"type": "enable_input"})
        self.assertEqual((await receive(viewer, "error"))["code"], "read_only")
        viewer_stream = await self.get("/stream.mjpg?width=320")
        self.addCleanup(viewer_stream.close)
        await ws.send_json({"type": "enable_input"})
        self.assertEqual((await receive(ws, "manual_ack"))["reason"], "view_unavailable")
        await self.hold(ws)
        # Freeze successful writes to just this stream, even with the same cookie.
        stream = next(s for s in self.host.streams if s.quality == 60)
        with patch.object(stream, "frame_sent"):
            stream.last = time.monotonic() - 2
            await ws.send_json({"type": "ping", "t": 1})
            await until(lambda: not self.sink.keys and not self.sink.buttons)
            info = await (await self.get("/api/state")).json()
            self.assertTrue(info["capture"]["available"])
            self.assertEqual(info["connections"]["viewers"], 2)
            self.assertEqual(info["manual"]["blocked_reason"], "view_unavailable")
            self.assertTrue(any(s.fresh() for s in self.host.streams))
        await until(lambda: self.host.relay.manual()["ready"])
        self.assertFalse(self.host.relay.manual()["armed"])
        self.assertEqual(self.host.relay.manual()["last_loss"], "view_unavailable")

    async def test_stream_binding_requires_matching_controller_cookie(self):
        await self.pair()
        ws = await self.connect()
        self.assertEqual((await self.get("/stream.mjpg?view=0")).status, 400)
        self.headers.pop("Cookie")
        await self.pair()
        self.assertEqual((await self.get(f"/stream.mjpg?view={self.views[ws]}")).status, 400)
        self.assertFalse(self.host.streams)

    async def test_replacing_the_selected_stream_disarms_even_if_both_are_fresh(self):
        await self.pair()
        ws = await self.connect()
        await self.hold(ws)
        replacement = await self.get(f"/stream.mjpg?view={self.views[ws]}&width=320&quality=85")
        self.addCleanup(replacement.close)
        self.assertEqual(replacement.status, 200)
        await until(lambda: not self.sink.keys and not self.sink.buttons)
        info = await (await self.get("/api/state")).json()
        self.assertEqual(info["connections"]["viewers"], 2)
        self.assertTrue(info["manual"]["ready"])
        self.assertFalse(info["manual"]["armed"])
        self.assertEqual(info["manual"]["last_loss"], "view_unavailable")
        await self.hold(ws)

    async def deadman_release(self, fail):
        await self.pair()
        ws = await self.connect()
        await self.hold(ws)
        entered, finish = threading.Event(), threading.Event()
        original = self.sink.release

        def blocked_release():
            if not entered.is_set():
                entered.set()
                finish.wait(2)
                if fail:
                    raise OSError
            original()

        with patch.object(self.sink, "release", side_effect=blocked_release):
            try:
                self.host.relay.deadman_ms = 250
                await until(entered.is_set)
                async with asyncio.timeout(.8):
                    while True:
                        msg = await ws.receive_json()
                        self.assertNotEqual(msg["type"], "released")
                        if msg.get("release_status") == "pending":
                            break
                info = await (await self.get("/api/state")).json()
                self.assertFalse(info["controller"]["active"] or info["controller"]["available"])
                self.assertEqual(info["release_status"], "pending")
                self.assertEqual(info["held"], {"keys": 1, "mouse_buttons": 1})
                self.assertEqual(info["modes"], {"capture": "synthetic", "manual": "fake", "engine": "fake"})
                self.assertTrue(self.sink.keys and self.sink.buttons)
            finally:
                finish.set()
            if fail:
                self.assertEqual((await receive(ws, "error"))["code"], "release_failed")
                await until(lambda: self.sink.closed)
                self.assertEqual(self.host.relay.release_status, "failed")
            else:
                self.assertEqual((await receive(ws, "released"))["reason"], "deadman")
                self.assertEqual(self.host.relay.release_status, "sent")
            self.assertEqual(self.host.relay.held, (0, 0))

    async def test_deadman_reports_only_completed_writes(self):
        await self.deadman_release(False)

    async def test_deadman_does_not_acknowledge_failed_writes(self):
        await self.deadman_release(True)
