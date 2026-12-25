"""Verify single-writer behavior with the offline capture host example."""
import threading
import time
import unittest
from unittest.mock import patch

from examples.local_host import build_console
from server.relay import Peer
from server.tests.test_app import until


class LocalHost(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.host = build_console()
        self.relay = self.host.relay
        self.sink = self.relay.sink
        self.engine = self.relay.session.engine
        self.peer = Peer()
        self.command_id = 0
        await self.host.start(self.host.app)
        self.addAsyncCleanup(self.host.shutdown, self.host.app)
        self.host.capture.join()
        self.addCleanup(self.host.capture.leave)
        await until(self.host.capture.ready)
        self.assertEqual(await self.relay.call(self.peer, ("hello",)), "controller")

    async def transition(self, command, expected):
        self.command_id += 1
        ack = await self.relay.call(self.peer, ("session", command, self.command_id))
        self.assertTrue(ack["ok"])
        await until(lambda: self.relay.session.snapshot["state"] == expected)
        if expected == "running":
            await until(lambda: self.engine.output is not None)

    async def test_manual_and_engine_holds_never_overlap_or_replay(self):
        self.assertEqual(await self.relay.call(self.peer, ("enable_input",)), "ok")
        await self.relay.call(self.peer, ("button", 0, True, None))
        self.assertEqual(self.sink.buttons, {0})
        await self.transition("start", "running")
        self.assertFalse(self.sink.buttons)
        old = self.engine.output
        old.send("A", True)
        await until(lambda: self.sink.keys == {"A"})
        self.assertEqual(await self.relay.call(self.peer, ("key", "B", True)), "session_active")
        await self.transition("pause", "paused")
        self.assertIsNone(self.engine.output)
        self.assertFalse(self.sink.keys)
        old.send("A", True)
        await self.transition("resume", "running")
        current = self.engine.output
        self.assertIsNot(old, current)
        self.assertGreater(current.generation, old.generation)
        current.send("B", True)
        await until(lambda: "B" in self.sink.keys)
        self.assertEqual(self.sink.keys, {"B"})
        await self.transition("pause", "paused")
        await self.transition("takeover", "stopped")
        current.send("B", True)
        self.assertIsNone(self.engine.output)
        self.assertEqual(await self.relay.call(self.peer, ("key", "C", True)), "input_disabled")
        self.assertEqual(await self.relay.call(self.peer, ("enable_input",)), "ok")
        self.assertEqual(await self.relay.call(self.peer, ("key", "C", True)), "ok")
        self.assertEqual(self.sink.keys, {"C"})
        await self.transition("start", "running")
        self.engine.output.send("D", True)
        await until(lambda: "D" in self.sink.keys)
        self.assertEqual(self.sink.keys, {"D"})

    async def test_emergency_and_engine_fault_revoke_output(self):
        for cause in ("emergency", "fault"):
            await self.transition("start", "running")
            self.engine.output.send("A", True)
            await until(lambda: self.sink.keys == {"A"})
            if cause == "emergency":
                await self.transition("emergency_release", "stopped")
            else:
                self.engine.crash()
                await until(lambda: self.relay.session.snapshot["state"] == "fault")
            self.assertIsNone(self.engine.output)
            self.assertFalse(self.sink.keys or self.sink.buttons)

    async def test_late_resume_gets_no_output_grant(self):
        await self.transition("start", "running")
        old = self.engine.output
        await self.transition("pause", "paused")
        entered, finish = threading.Event(), threading.Event()

        def late_resume():
            entered.set()
            finish.wait(2)
            self.engine.state = "running"
            old.send("A", True)

        with patch.object(self.engine, "resume", side_effect=late_resume):
            try:
                await self.relay.call(self.peer, ("session", "resume", 3))
                await until(entered.is_set)
                await self.relay.call(self.peer, ("session", "emergency_release", 4))
                await until(lambda: self.engine.state == "stopped")
                self.assertIsNone(self.engine.output)
            finally:
                finish.set()
            await until(lambda: self.relay.session.snapshot["state"] == "stopped")
        self.assertEqual(self.sink.edges, 0)
        self.assertIsNone(self.engine.output)

    async def test_writer_rejects_wrong_generation_at_execution(self):
        await self.transition("start", "running")
        grant = self.engine.output
        grant.edges.put_nowait((grant.generation - 1, time.monotonic(), "A", True))
        await until(lambda: self.sink.closed)
        self.assertTrue(self.relay.failed)
        self.assertEqual(self.sink.edges, 0)
        self.assertIsNone(self.engine.output)

    async def test_session_retains_capture_without_a_viewer(self):
        await self.transition("start", "running")
        await self.transition("pause", "paused")
        capture = self.host.capture
        capture.leave()
        try:
            with capture.lock:
                capture.idle = time.monotonic() - 3
                before = capture.latest.seq
            await until(lambda: capture.latest is not None and capture.latest.seq >= before + 2)
            self.assertEqual(self.relay.session.snapshot["state"], "paused")
        finally:
            capture.join()
