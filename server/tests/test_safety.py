"""Host safety checks with synthetic capture, memory sinks and controlled clocks."""
import asyncio
from dataclasses import replace
from types import SimpleNamespace
import threading
import time
import unittest
from unittest.mock import AsyncMock, Mock, patch

from server.__main__ import cleanup
from server.capture import Capture, Synthetic
from server.devices import FakeHID
from server.engine import EngineStatus, FakeEngine
from server.relay import Peer, Relay
from server.session import Session
from server.tests.test_app import ConsoleCase, receive, until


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
