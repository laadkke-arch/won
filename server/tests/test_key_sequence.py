"""Sequence protocol, deterministic relay steps, fake-engine and socket checks."""
from concurrent.futures import Future
import json
import time
import unittest
from unittest.mock import Mock, patch

from server.app import Console
from server.devices import FakeHID
from server.protocol import Invalid, parse
from server.relay import Peer, Relay
from server.sequence import SEQUENCE, Sequence, duration
from server.tests.test_app import ConsoleCase, HELLO, receive, until

MESSAGE = dict(type="key_sequence", id=7, steps=[["ControlLeft", "AltLeft", "Delete"]], hold_ms=50)
COMMAND = ("key_sequence", 7, [["LCTRL", "LALT", "DELETE"]], 50, 16)


class Protocol(unittest.TestCase):
    def test_duration(self):
        self.assertEqual(duration([["A"]], 30, 16), 46)
        self.assertEqual(duration(COMMAND[2], 50, 16), 98)
        self.assertEqual(duration([["A"]] * 32, 30, 16), 1472)
        self.assertEqual(duration([list("ABCD")] * 32, 30, 16), 3008)

    def test_parser(self):
        self.assertEqual(parse(json.dumps(MESSAGE)), COMMAND)
        self.assertEqual(parse(json.dumps(dict(type="key_sequence", id=1, steps=[["KeyA"]]))),
                         ("key_sequence", 1, [["A"]], 30, 16))
        self.assertEqual(parse(json.dumps(dict(MESSAGE, steps=[["KeyA"]] * 8, hold_ms=250,
                                               gap_ms=250)))[-2:], (250, 250))
        bad = [{k: v for k, v in MESSAGE.items() if k != missing} for missing in ("id", "steps")]
        bad.extend(dict(MESSAGE, id=i) for i in (True, 0, 2**53, 1.0))
        bad.extend(dict(MESSAGE, steps=s) for s in (
            [], [[]], [["KeyA"]] * 33, [["KeyA"] * 5], [["KeyA", "KeyA"]], ["KeyA"], [[[]]], None))
        for name in ("gap_ms", "hold_ms"):
            bad.extend({**MESSAGE, name: v} for v in (True, 15, 251, 30.0, None, "16"))
        bad += [dict(MESSAGE, extra=1), dict(HELLO, features=[]),
                dict(MESSAGE, steps=[["KeyA", "KeyB"]] * 11 + [["KeyA"]] * 6, hold_ms=200, gap_ms=25)]
        for message in bad:
            with self.subTest(message=message), self.assertRaisesRegex(Invalid, "^invalid$"):
                parse(json.dumps(message))
        with self.assertRaisesRegex(Invalid, "unsupported_key"):
            parse(json.dumps(dict(MESSAGE, steps=[["Unknown"]])))

    def test_minimums_and_late_edges(self):
        seq = Sequence(1, [list("AB"), ["C"]], 30, 16, 0)
        for due, edge, done in [(0, ("A", True), 0), (8, ("B", True), 0),
                                (50, ("B", False), 0), (58, ("A", False), 1),
                                (74, ("C", True), 1), (104, ("C", False), 2), (120, (), 2)]:
            self.assertEqual(seq.due, due)
            self.assertIsNone(seq.next(due - 1))
            self.assertEqual(seq.next(20 if due == 8 else due), edge)
            self.assertEqual(seq.steps_done, done)


class Simulated(unittest.TestCase):
    def setUp(self):
        self.sink = FakeHID()
        self.sink.key = Mock(wraps=self.sink.key)
        self.relay = Relay(self.sink, capture_ready=lambda: True, clock=lambda: self.now)
        self.peer = Peer()
        self.previous = 0
        self.step(0, ("hello",))
        self.assertEqual(self.step(0, ("enable_input",)), "ok")

    def step(self, ms, command=None, peer=None):
        self.now = ms / 1000
        result = Future()
        if command:
            self.relay._requests.put((peer or self.peer, command, result))
        before = self.sink.edges
        self.previous = self.relay._iterate(self.previous)
        self.assertLessEqual(self.sink.edges - before, 1)
        self.assertEqual(self.relay.held, (len(self.sink.keys), len(self.sink.buttons)))
        if command:
            return result.result(timeout=0)

    def test_order_motion_and_completion(self):
        self.assertEqual(self.step(0, COMMAND), dict(id=7, ok=True, duration_ms=98))
        self.step(1, ("relative", 1, 2))
        self.step(2, ("absolute", .5, .5))
        for ms in (8, 16, 66, 74, 82, 97):
            self.step(ms)
            self.assertIsNone(self.peer.sequence_done)
        self.step(98)
        self.assertEqual(self.peer.sequence_done, dict(id=7, ok=True, steps_done=1))
        self.assertEqual([c.args for c in self.sink.key.call_args_list],
                         [(k, True) for k in COMMAND[2][0]] + [(k, False) for k in reversed(COMMAND[2][0])])
        self.assertEqual((self.sink.travel, self.sink.position, self.sink.releases), ((0, 0), None, 0))
        self.assertEqual(self.relay.held, (0, 0))

    def test_silence(self):
        self.step(0, ("key_sequence", 1, [["A"]] * 32, 30, 16))
        self.relay.deadman_ms = 250
        for ms in range(10, 250, 10):
            self.step(ms)
            self.assertEqual(self.relay._last, 0)
            self.assertIsNone(self.peer.revoked)
        self.step(250)
        self.assertEqual(self.peer.revoked, "deadman")
        self.assertFalse(self.sink.keys)

    def test_stall_immediately_before_edge(self):
        self.step(0, COMMAND)
        self.relay.session.tick = lambda now: setattr(self, "now", .13)
        self.step(8)
        self.assertEqual(self.peer.revoked, "deadman")
        self.assertEqual(self.sink.edges, 1)
        self.assertFalse(self.sink.keys)

    def test_interrupts_discard_the_trigger(self):
        for command in [("key", "A", True), ("button", 0, True, (.5, .5)), ("wheel", 2), ("release_all",)]:
            with self.subTest(command=command):
                self.setUp()
                self.step(0, COMMAND)
                self.assertEqual(self.step(8, command), "ok")
                self.step(90)
                self.assertEqual(self.peer.sequence_done, dict(id=7, ok=False, steps_done=0,
                                 reason="released" if command[0] == "release_all" else "input"))
                self.assertEqual((self.sink.edges, self.sink.releases, self.sink.position, self.sink.scroll),
                                 (1, 1, None, 0))
                self.assertEqual(self.relay.held, (0, 0))

    def test_admission(self):
        self.assertEqual(self.step(0, COMMAND, Peer()), "read_only")
        self.step(1, ("key", "A", True))
        self.assertEqual(self.step(2, COMMAND)["reason"], "input_held")
        self.step(3, ("release_all",))
        self.assertEqual(self.step(3, COMMAND), "input_disabled")
        self.step(3, ("enable_input",))
        self.step(4, COMMAND)
        self.assertEqual(self.step(5, COMMAND)["reason"], "busy")
        self.step(6, ("release_all",))
        self.step(6, ("enable_input",))
        self.assertEqual(self.step(7, COMMAND)["reason"], "busy")

    def test_video_expires_between_admission_and_first_edge(self):
        # Loop check, command admission, then the independently paced edge.
        self.relay.session.capture_ready = Mock(side_effect=[True, True, False])
        self.assertTrue(self.step(0, COMMAND)["ok"])
        self.assertFalse(self.relay.armed)
        self.assertEqual(self.sink.edges, 0)
        self.assertEqual(self.sink.releases, 1)
        self.assertEqual(self.peer.sequence_done, dict(id=7, ok=False, steps_done=0,
                                                      reason="capture_unavailable"))

    def test_replacing_selected_view_before_next_edge_disarms(self):
        self.step(0, ("release_all",))
        self.peer.view_id = 1
        self.peer.view_ready = lambda: True
        self.step(0, ("enable_input",))
        self.assertTrue(self.step(0, COMMAND)["ok"])
        self.peer.view_ready = lambda: True
        self.step(8, ("heartbeat", 1))
        self.assertEqual(self.peer.sequence_done["reason"], "view_unavailable")
        self.assertEqual(self.sink.edges, 1)
        self.assertFalse(self.sink.keys or self.relay.armed)
        self.assertEqual(self.step(9, COMMAND), "input_disabled")

    def test_capture_stalls_during_hold_and_never_resumes(self):
        self.assertTrue(self.step(0, COMMAND)["ok"])
        self.step(8)
        self.assertEqual(self.sink.keys, {"LCTRL", "LALT"})
        self.relay.session.capture_ready = lambda: False
        self.step(9)
        self.assertEqual(self.peer.sequence_done["reason"], "capture_unavailable")
        self.assertFalse(self.sink.keys or self.relay.armed)
        self.relay.session.capture_ready = lambda: True
        self.step(16)
        self.assertEqual(self.sink.edges, 2)
        self.assertEqual(self.step(17, COMMAND), "input_disabled")


class Realtime(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.sink, self.peer = FakeHID(), Peer()
        self.relay = Relay(self.sink, capture_ready=lambda: True)
        await self.relay.start()
        self.addAsyncCleanup(self.relay.stop)
        await self.call(("hello",))
        self.assertEqual(await self.call(("enable_input",)), "ok")

    async def call(self, command):
        return await self.relay.call(self.peer, command)

    async def test_edge_failure(self):
        self.sink.key = Mock(side_effect=OSError)
        await self.call(COMMAND)
        await until(lambda: self.sink.closed)
        self.assertTrue(self.relay.failed)
        self.assertEqual(self.peer.revoked, "fault")
        self.assertIsNone(self.peer.sequence_done)
        self.assertEqual(await self.call(COMMAND), "unavailable")

    async def test_session_boundaries(self):
        session = self.relay.session

        async def blocked(state):
            await until(lambda: session.snapshot["state"] == state)
            self.assertEqual(await self.call(COMMAND), "session_active")

        session.engine.hang = "start"
        await self.call(COMMAND)
        await self.call(("session", "start", 1))
        self.assertFalse(self.sink.keys)
        self.assertEqual(self.peer.sequence_done["reason"], "released")
        await blocked("starting")
        await blocked("fault")
        self.peer.sequence_done = None
        await self.call(("session", "emergency_release", 2))
        await until(lambda: session.manual_allowed)
        self.assertEqual(await self.call(COMMAND), "input_disabled")
        await self.call(("enable_input",))
        await self.call(COMMAND)
        await self.call(("session", "emergency_release", 3))
        self.assertEqual(self.peer.sequence_done["reason"], "released")
        self.peer.sequence_done = None
        await until(lambda: session.manual_allowed)
        await self.call(("session", "start", 4))
        await blocked("running")
        await self.call(("session", "pause", 5))
        await blocked("paused")
        session.engine.hang = "stop"
        await self.call(("session", "stop", 6))
        await blocked("stopping")
        await self.call(("session", "emergency_release", 7))


class Wire(ConsoleCase):
    async def test_sequence_requires_capture_controller_stream_and_grant(self):
        await self.pair()
        ws = await self.connect()

        async def rejected(reason):
            await ws.send_json(MESSAGE)
            self.assertEqual((await receive(ws, "error"))["code"], reason)
            self.assertEqual(self.sink.edges, 0)

        await rejected("capture_unavailable")
        viewer = await self.get("/stream.mjpg?width=320")
        self.addCleanup(viewer.close)
        await rejected("view_unavailable")
        await self.video(ws)
        await rejected("input_disabled")
        await self.arm(ws)
        await ws.send_json(dict(type="release_all"))
        await receive(ws, "released")
        await rejected("input_disabled")

    async def test_controller_stream_loss_aborts_sequence_despite_healthy_viewer(self):
        await self.pair()
        ws = await self.connect()
        viewer = await self.get("/stream.mjpg?width=320")
        self.addCleanup(viewer.close)
        await self.arm(ws)
        selected = next(s for s in self.host.streams if s.quality == 60)
        with self.assertLogs("adjust", level="INFO") as audit:
            await ws.send_json(dict(MESSAGE, hold_ms=250))
            self.assertTrue((await receive(ws, "sequence_ack"))["ok"])
            await until(lambda: self.sink.keys)
            with patch.object(selected, "frame_sent"):
                selected.last = time.monotonic() - 2
                await ws.send_json(dict(type="heartbeat", t=1))
                result = await receive(ws, "sequence_done")
                self.assertEqual((result["ok"], result["steps_done"], result["reason"]),
                                 (False, 0, "view_unavailable"))
                await until(lambda: not self.sink.keys)
                self.assertTrue(any(s.fresh() for s in self.host.streams))
                self.assertFalse(self.host.relay.armed)
        self.assertIn("manual_video_lost", [entry.getMessage() for entry in audit.records])
        self.assertIn("sequence_aborted", [entry.getMessage() for entry in audit.records])
        await until(lambda: self.host.relay.manual()["ready"])
        await ws.send_json(MESSAGE)
        self.assertEqual((await receive(ws, "error"))["code"], "input_disabled")
        await self.arm(ws)
        await ws.send_json(MESSAGE)
        self.assertTrue((await receive(ws, "sequence_ack"))["ok"])
        self.assertTrue((await receive(ws, "sequence_done"))["ok"])

    async def test_advertisement_and_legacy_messages(self):
        await self.pair()
        ws = await self.connect(hello=False)
        await ws.send_json(HELLO)
        state = await (await self.get("/api/state")).json()
        for item in (state, await ws.receive_json()):
            self.assertEqual(item["features"], ["key_sequence"])
            self.assertEqual(item["sequence"], SEQUENCE)
            self.assertEqual(set(item["session"]), {"state", "pending", "last_error", "seq", "updated_ms"})
            self.assertEqual(set(item["modes"]), {"capture", "manual", "engine"})
        self.assertEqual(set(state["held"]), {"keys", "mouse_buttons"})
        off = Console(None).summary(None)
        self.assertEqual(off["features"], [])
        self.assertNotIn("sequence", off)
        for kind in ("heartbeat", "ping"):
            await ws.send_json(dict(type=kind, t=1))
        await ws.send_json(dict(type="release_all"))
        while (message := await ws.receive_json())["type"] != "released":
            self.assertIn(message["type"], ("state", "pong"))

    async def test_real_sequence_and_disconnect(self):
        await self.pair()
        ws = await self.connect()
        viewer = await self.connect(False)
        await viewer.send_json(MESSAGE)
        self.assertEqual((await receive(viewer, "error"))["code"], "read_only")
        await self.arm(ws)
        began = time.monotonic()
        await ws.send_json(MESSAGE)
        self.assertTrue((await receive(ws, "sequence_ack"))["ok"])
        self.assertEqual((await receive(ws, "sequence_done"))["steps_done"], 1)
        self.assertGreaterEqual(time.monotonic() - began, .098)
        self.assertEqual(self.sink.edges, 6)
        self.host.capture.join()
        self.addCleanup(self.host.capture.leave)
        await until(self.host.capture.ready)
        await ws.send_json(dict(type="session", command="start", id=7))
        await receive(ws, "session_ack")
        await ws.send_json(MESSAGE)
        self.assertEqual((await receive(ws, "error"))["code"], "session_active")
        await ws.send_json(dict(type="release_all"))
        await receive(ws, "released")
        await until(lambda: self.host.relay.session.manual_allowed)
        await self.arm(ws)
        await ws.send_json(dict(MESSAGE, hold_ms=250))
        await receive(ws, "sequence_ack")
        await until(lambda: self.sink.keys)
        await ws.close()
        await until(lambda: self.host.relay.owner is None and not self.sink.keys)
        ws = await self.connect()
        await ws.send_json(dict(MESSAGE, hold_ms=15))
        self.assertEqual((await receive(ws, "error"))["code"], "invalid")
        await receive(ws, "released")
        await ws.receive()
        self.assertTrue(ws.closed)
