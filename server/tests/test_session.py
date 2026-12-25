"""Session lifecycle and fail-closed behavior with memory-only adapters."""
import asyncio
import json
import threading
import time
import unittest
from unittest.mock import patch

import aiohttp

from server.devices import Bridge, FakeHID
from server.engine import FakeEngine
from server.protocol import Invalid, parse
from server.relay import Peer, Relay
from server.tests.test_app import BUTTON, DOWN, ConsoleCase, receive, until
from server.tests.test_devices import MemoryPort


class SessionProtocol(unittest.TestCase):
    def test_strict_schema(self):
        valid = {"type": "session", "id": 1, "command": "start"}
        self.assertEqual(parse(json.dumps(valid)), ("session", "start", 1))
        for change in ({"id": True}, {"id": 0}, {"id": 1.0}, {"id": -3}, {"id": "1"},
                       {"id": 2**53}, {"command": "unknown"}, {"command": []}, {"extra": 1}):
            with self.subTest(change=change), self.assertRaises(Invalid):
                parse(json.dumps({**valid, **change}))
        for raw in ('{"type":"session","command":"stop"}',
                    '{"type":"session","id":1,"id":2,"command":"stop"}'):
            with self.assertRaises(Invalid):
                parse(raw)


class Lifecycle(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.engine = FakeEngine()
        self.sink = FakeHID()
        self.healthy = True
        self.relay = Relay(self.sink, engine=self.engine, capture_ready=lambda: self.healthy)
        self.peer = Peer()
        self.number = 0
        await self.relay.start()
        self.addAsyncCleanup(self.relay.stop)
        self.assertEqual(await self.relay.call(self.peer, ("hello",)), "controller")

    @property
    def state(self):
        return self.relay.session.snapshot

    async def request(self, name, error=None):
        self.number += 1
        ack = await self.relay.call(self.peer, ("session", name, self.number))
        self.assertEqual(ack["reason"], error)
        self.assertIs(ack["ok"], error is None)
        return ack

    async def wait(self, state):
        await until(lambda: self.state["state"] == state and not self.state["pending"])

    async def start(self):
        await self.request("start")
        await self.wait("running")

    async def test_transition_matrix_and_sequence(self):
        for state, invalid, valid, result in (
            ("idle", ("pause", "resume", "stop", "takeover"), "start", "running"),
            ("running", ("start", "resume"), "pause", "paused"),
            ("paused", ("start", "pause"), "resume", "running"),
            ("running", ("start", "resume"), "stop", "stopped"),
            ("stopped", ("pause", "resume", "stop", "takeover"), "start", "running"),
            ("running", (), "pause", "paused"),
            ("paused", (), "stop", "stopped"),
        ):
            before = self.state
            self.assertEqual(before["state"], state)
            for command in invalid:
                await self.request(command, "invalid_transition")
                self.assertIs(self.state, before)
            ack = await self.request(valid)
            self.assertEqual(ack["seq"], before["seq"] + 1)
            await self.wait(result)
            self.assertEqual(self.state["seq"], before["seq"] + 2)
            self.assertGreaterEqual(self.state["updated_ms"], before["updated_ms"])
            self.assertEqual(self.engine.state, result)
        self.assertEqual(list(self.engine.calls),
                         ["start", "pause", "resume", "stop", "start", "pause", "stop"])

    async def test_no_sink_no_controller(self):
        relay = Relay(None, engine=self.engine, capture_ready=lambda: True)
        await relay.start()
        self.addAsyncCleanup(relay.stop)
        self.assertEqual(await relay.call(self.peer, ("hello",)), "viewer")
        self.assertEqual(await relay.call(self.peer, ("session", "start", 1)), "read_only")
        self.assertFalse(self.engine.calls)

    async def test_stalled_start_and_stop_allow_only_emergency(self):
        for stalled, state in (("start", "starting"), ("stop", "stopping")):
            if stalled == "stop":
                await self.start()
            self.engine.hang = stalled
            await self.request(stalled)
            await until(lambda: self.engine.hang is None)
            self.assertEqual(self.state["state"], state)
            for name in ("start", "pause", "resume", "stop", "takeover"):
                await self.request(name, "invalid_transition")
            self.assertEqual(await self.relay.call(self.peer, ("wheel", 1)), "session_active")
            before = self.sink.releases
            await self.request("emergency_release")
            self.assertGreater(self.sink.releases, before)
            await self.wait("stopped")
            self.assertEqual(self.engine.state, "stopped")
            self.assertEqual(self.engine.calls[-1], "emergency_release")

    async def paused(self):
        await self.start()
        await self.request("pause")
        await self.wait("paused")

    async def test_takeover_requires_final_neutral_report(self):
        await self.paused()
        original = self.sink.release
        reports = []

        def fail_final_release():
            reports.append((self.engine.state, self.state["state"], self.relay.session.manual_allowed))
            if self.engine.state == "stopped":
                raise OSError
            original()

        with patch.object(self.sink, "release", side_effect=fail_final_release):
            await self.request("takeover")
            await until(lambda: self.sink.closed)
        self.assertEqual(reports[:2], [("paused", "paused", False), ("stopped", "stopping", False)])
        self.assertEqual(self.state["last_error"], "hid_fault")
        self.assertTrue(self.relay.failed)
        self.assertEqual(await self.relay.call(self.peer, ("wheel", 1)), "unavailable")

    async def test_takeover_stop_failure_latches_fault(self):
        await self.paused()
        self.engine.fail = "stop"
        await self.request("takeover")
        await self.wait("fault")
        self.assertEqual(self.state["last_error"], "engine_fault")
        self.assertEqual(self.engine.calls[-1], "emergency_release")
        await self.request("takeover", "invalid_transition")
        self.assertEqual(await self.relay.call(self.peer, ("key", "A", True)), "session_active")

    async def test_capture_loss_and_shutdown_interrupt_pending_takeover(self):
        for cause in ("capture", "shutdown"):
            await self.paused()
            self.engine.hang = "stop"
            await self.request("takeover")
            await until(lambda: self.engine.hang is None)
            run = self.relay.session.run
            before = self.sink.releases
            if cause == "capture":
                self.healthy = False
                await self.wait("fault")
                self.assertEqual(self.state["last_error"], "capture_unavailable")
                self.healthy = True
                await self.request("emergency_release")
                await self.wait("stopped")
            else:
                await self.relay.stop()
                self.assertTrue(self.sink.closed)
                self.assertEqual(self.state["state"], "stopped")
            self.assertEqual(self.engine.state, "stopped")
            self.assertFalse(run.thread.is_alive())
            self.assertGreaterEqual(self.sink.releases - before, 2)

    async def test_repeated_release_during_blocked_interrupt_always_clears_sink(self):
        await self.paused()
        self.engine.hang = "stop"
        await self.request("takeover")
        await until(lambda: self.engine.hang is None)
        finish = threading.Event()
        emergency = self.engine.emergency_release

        def delayed_emergency():
            finish.wait(2)
            emergency()

        with patch.object(self.engine, "emergency_release", side_effect=delayed_emergency) as release:
            try:
                for command in (("release_all",), ("release_all",),
                                ("session", "emergency_release", self.number),
                                ("session", "emergency_release", 1)):
                    before = self.sink.releases
                    result = await self.relay.call(self.peer, command)
                    if command[0] == "session":
                        self.assertTrue(result["ok"] and result["joined"])
                    else:
                        self.assertEqual(result, "ok")
                    self.assertEqual(self.sink.releases, before + 1)
                    self.assertFalse(self.relay.session.manual_allowed)
                await until(lambda: release.call_count == 1)
            finally:
                finish.set()
            await self.wait("stopped")
            release.assert_called_once_with()
        self.assertEqual(self.engine.state, "stopped")

    async def test_engine_faults_release_and_latch_until_emergency(self):
        for kind, reason in (("crash", "engine_exit"), ("timeout", "engine_timeout"),
                             ("exception", "engine_fault"), ("hang", "engine_timeout")):
            with self.subTest(kind=kind):
                await self.start()
                before = self.sink.releases
                if kind == "crash":
                    self.engine.crash()
                elif kind == "timeout":
                    self.engine.timeout = True
                elif kind == "exception":
                    self.engine.fail = "pause"
                    await self.request("pause")
                else:
                    self.engine.hang = "status"
                await self.wait("fault")
                self.assertEqual(self.state["last_error"], reason)
                self.assertEqual(self.engine.state, "stopped")
                self.assertGreater(self.sink.releases, before)
                self.assertEqual(await self.relay.call(self.peer, ("key", "A", True)), "session_active")
                await self.request("start", "invalid_transition")
                self.engine.fail = None
                self.engine.timeout = False
                await self.request("emergency_release")
                await self.wait("stopped")
                self.assertIsNone(self.state["last_error"])

    async def test_emergency_failure_cannot_restore_manual_input(self):
        await self.start()
        self.engine.fail = "emergency_release"
        before = self.sink.releases
        await self.request("emergency_release")
        await self.wait("fault")
        self.assertGreater(self.sink.releases, before)
        self.assertEqual(self.state["last_error"], "release_failed")
        self.assertFalse(self.relay.session.manual_allowed)
        self.engine.fail = None
        retry = ("session", "emergency_release", self.number)
        accepted = await self.relay.call(self.peer, retry)
        self.assertFalse(accepted["joined"])
        await self.wait("stopped")
        self.assertEqual(await self.relay.call(self.peer, retry), accepted)
        self.assertEqual(self.engine.state, "stopped")

    async def test_start_timeout_without_a_first_heartbeat(self):
        self.engine.hang = "start"
        await self.request("start")
        await self.wait("fault")
        self.assertEqual(self.state["last_error"], "engine_timeout")
        self.assertEqual(self.engine.state, "stopped")
        self.assertEqual(self.engine.calls[-1], "emergency_release")
        self.assertFalse(self.relay.session.manual_allowed)

    async def test_late_start_cannot_restore_input_or_escape_release(self):
        entered, finish = threading.Event(), threading.Event()

        def delayed_start():
            entered.set()
            finish.wait(2)
            self.engine.state = "running"

        with patch.object(self.engine, "start", side_effect=delayed_start):
            try:
                await self.request("start")
                await until(entered.is_set)
                await self.request("emergency_release")
                await self.wait("fault")
                self.assertEqual(self.state["last_error"], "release_timeout")
                self.assertEqual(await self.relay.call(self.peer, ("wheel", 1)), "session_active")
            finally:
                finish.set()
            await until(lambda: self.relay.session.interrupt is None)
        self.assertEqual(self.engine.state, "stopped")
        self.assertEqual(self.engine.calls.count("emergency_release"), 2)
        self.assertFalse(self.relay.session.manual_allowed)
        await self.request("emergency_release")
        await self.wait("stopped")

    async def test_failed_neutral_report_prevents_start(self):
        with patch.object(self.sink, "release", side_effect=[OSError(), None]) as release:
            result = await self.relay.call(self.peer, ("session", "start", 1))
            self.assertEqual(result, "unavailable")
            self.assertEqual(release.call_count, 2)
        self.assertFalse(self.engine.calls)
        self.assertEqual(self.state["last_error"], "hid_fault")
        self.assertTrue(self.sink.closed)

    async def test_hid_fault_stops_engine_and_closes_sink(self):
        await self.start()
        before = self.sink.releases
        with patch.object(self.sink, "tick", side_effect=OSError):
            await until(lambda: self.sink.closed)
        self.assertTrue(self.relay.failed)
        self.assertEqual(self.peer.revoked, "fault")
        self.assertEqual(self.state["last_error"], "hid_fault")
        self.assertEqual(self.engine.state, "stopped")
        self.assertGreater(self.sink.releases, before)

    async def test_emergency_attempts_both_memory_ports_on_write_failure(self):
        # Exercise Bridge.release without importing or emulating any wire format.
        keyboard, mouse = MemoryPort(), MemoryPort()
        with patch("server.devices.load_v2"):
            bridge = Bridge(MemoryPort)
        for link, port in ((bridge.keyboard, keyboard), (bridge.mouse, mouse)):
            link.release_all.side_effect = lambda port=port: port.write(b"")
            link.__exit__.side_effect = lambda *args, port=port: port.close()
        relay = Relay(bridge, capture_ready=lambda: True)
        await relay.start()
        self.addAsyncCleanup(relay.stop)
        peer = Peer()
        self.assertEqual(await relay.call(peer, ("hello",)), "controller")
        await relay.call(peer, ("session", "start", 1))
        await until(lambda: relay.session.snapshot["state"] == "running")
        before = len(mouse.writes)
        keyboard.fail = True
        self.assertEqual(await relay.call(peer, ("session", "emergency_release", 2)), "unavailable")
        self.assertGreater(len(mouse.writes), before)
        self.assertFalse(keyboard.is_open or mouse.is_open)
        self.assertEqual(relay.session.snapshot["state"], "fault")
        self.assertEqual(relay.session.engine.state, "stopped")

    async def test_deadman_works_during_blocked_http_loop(self):
        self.relay.deadman_ms = 250
        await self.start()
        before = self.sink.releases
        asyncio.get_running_loop().slow_callback_duration = 1
        time.sleep(.4)
        self.assertEqual(self.peer.revoked, "deadman")
        self.assertEqual(self.engine.state, "stopped")
        self.assertEqual(self.state["state"], "stopped")
        self.assertGreater(self.sink.releases, before)


class SessionSite(ConsoleCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.session = self.host.relay.session
        self.engine = self.session.engine

    async def controller(self):
        await self.pair()
        ws = await self.connect()
        self.host.capture.join()
        self.addCleanup(self.host.capture.leave)
        await until(self.host.capture.ready)
        return ws

    async def command(self, ws, command, number, reason=None):
        await ws.send_json(dict(type="session", command=command, id=number))
        ack = await receive(ws, "session_ack")
        self.assertEqual((ack["command"], ack["id"]), (command, number))
        self.assertIs(ack["ok"], reason is None)
        self.assertEqual(ack["reason"], reason)
        return ack

    async def wait(self, state):
        await until(lambda: self.session.snapshot["state"] == state)

    async def test_auth_viewers_and_broadcast(self):
        with self.assertRaises(aiohttp.WSServerHandshakeError) as rejected:
            await self.client.ws_connect("/ws", headers=self.headers)
        self.assertEqual(rejected.exception.status, 401)
        ws = await self.controller()
        with self.assertRaises(aiohttp.WSServerHandshakeError) as rejected:
            await self.client.ws_connect("/ws", headers={**self.headers, "Origin": "null"})
        self.assertEqual(rejected.exception.status, 403)
        viewer = await self.connect(False)
        await self.command(viewer, "start", 1, "read_only")
        await self.command(ws, "start", 1)
        await self.wait("running")
        await self.command(viewer, "emergency_release", 2, "read_only")
        async with asyncio.timeout(1):
            while (state := await receive(viewer, "state"))["session"]["state"] != "running":
                pass
        self.assertFalse(state["controller"])
        info = await (await self.get("/api/state")).json()
        self.assertEqual(info["session"], state["session"])
        self.assertEqual(set(info["session"]), {"state", "pending", "last_error", "seq", "updated_ms"})
        self.assertEqual(list(self.engine.calls), ["start"])

    async def test_quality_change_while_running_and_paused_keeps_session_reserved(self):
        await self.pair()
        ws = await self.connect()
        await self.video(ws)
        for number, command, state, quality in ((1, "start", "running", 85), (2, "pause", "paused", 60)):
            await self.command(ws, command, number)
            await self.wait(state)
            await self.video(ws, quality)
            await ws.send_json({"type": "enable_input"})
            self.assertEqual((await receive(ws, "manual_ack"))["reason"], "session_active")
            self.assertEqual(self.session.snapshot["state"], state)
            self.assertEqual(self.engine.state, state)
            self.assertTrue(self.host.capture.ready())
        await self.command(ws, "stop", 3)
        await self.wait("stopped")
        self.assertFalse(self.host.relay.manual()["armed"])
        await self.hold(ws)

    async def test_idempotence_precondition_and_command_order(self):
        await self.pair()
        ws = await self.connect()
        original = self.session.snapshot
        first = await self.command(ws, "start", 1, "capture_unavailable")
        self.assertIs(self.session.snapshot, original)
        stream = await self.get("/stream.mjpg?width=320")
        self.addCleanup(stream.close)
        self.assertEqual(await self.command(ws, "start", 1, "capture_unavailable"), first)
        ack = await self.command(ws, "start", 2)
        await self.wait("running")
        replay = await self.command(ws, "start", 2)
        self.assertEqual(replay["at_ms"], ack["at_ms"])
        self.assertEqual(replay["seq"], ack["seq"])
        self.assertEqual(replay["session"]["state"], "running")
        await self.command(ws, "stop", 2, "id_conflict")
        await self.command(ws, "pause", 1, "out_of_order")
        self.assertEqual(list(self.engine.calls), ["start"])
        await self.command(ws, "emergency_release", 1)
        await self.wait("stopped")
        await self.command(ws, "emergency_release", 3)
        await self.wait("stopped")
        await self.hold(ws)
        await self.command(ws, "emergency_release", 3)
        self.assertFalse(self.sink.keys or self.sink.buttons)

    async def test_manual_arbitration_and_legacy_stop(self):
        ws = await self.controller()
        await self.hold(ws)
        await self.command(ws, "start", 1)
        await self.wait("running")
        self.assertFalse(self.sink.keys or self.sink.buttons)
        for state in ("running", "paused"):
            if state == "paused":
                await self.command(ws, "pause", 2)
                await self.wait(state)
            for msg in (DOWN, BUTTON, dict(type="wheel", delta=2),
                        dict(type="mouse_move", mode="abs", x=.1, y=.3),
                        dict(type="mouse_move", mode="rel", dx=4, dy=5)):
                await ws.send_json(msg)
                self.assertEqual((await receive(ws, "error"))["code"], "session_active")
            self.assertEqual(self.session.snapshot["state"], state)
            self.assertEqual((self.sink.edges, self.sink.position, self.sink.travel, self.sink.scroll),
                             (2, (.25, .5), (0, 0), 0))
        await self.command(ws, "resume", 3)
        await self.wait("running")
        await ws.send_json({"type": "release_all"})
        self.assertEqual((await receive(ws, "released"))["reason"], "manual")
        await self.wait("stopped")
        self.assertEqual(self.engine.state, "stopped")
        await self.hold(ws)

    async def test_takeover_ack_order_viewers_and_manual_exclusion(self):
        ws = await self.controller()
        viewer = await self.connect(False)
        await self.command(ws, "start", 1)
        await self.wait("running")
        await self.command(ws, "takeover", 2, "takeover_requires_pause")
        self.assertEqual(self.engine.state, "running")
        await self.command(ws, "pause", 3)
        await self.wait("paused")
        await self.command(viewer, "takeover", 1, "read_only")
        await self.command(ws, "takeover", 2, "out_of_order")
        await self.command(ws, "takeover", 3, "id_conflict")
        before = self.sink.releases
        finish = threading.Event()
        stop = self.engine.stop

        def delayed_stop():
            finish.wait(2)
            stop()

        with patch.object(self.engine, "stop", side_effect=delayed_stop):
            try:
                ack = await self.command(ws, "takeover", 4)
                self.assertEqual(ack["session"]["state"], "stopping")
                self.assertEqual(ack["session"]["pending"], "takeover")
                self.assertEqual(await self.command(ws, "takeover", 4), ack)
                await self.command(ws, "resume", 4, "id_conflict")
                await self.command(ws, "resume", 5, "invalid_transition")
                await self.command(ws, "takeover", 6, "invalid_transition")
                for event in (DOWN, BUTTON, dict(type="wheel", delta=1),
                              dict(type="mouse_move", mode="rel", dx=1, dy=1),
                              dict(type="mouse_move", mode="abs", x=.5, y=.5)):
                    await ws.send_json(event)
                    self.assertEqual((await receive(ws, "error"))["code"], "session_active")
                self.assertEqual((self.sink.edges, self.sink.scroll, self.sink.position,
                                  self.sink.travel), (0, 0, None, (0, 0)))
            finally:
                finish.set()
            await self.wait("stopped")
        self.assertEqual(self.sink.releases, before + 2)
        self.assertEqual(list(self.engine.calls), ["start", "pause", "stop"])
        self.assertIsNone(self.session.snapshot["pending"])
        self.assertEqual(self.session.snapshot["seq"], ack["seq"] + 1)
        await self.hold(ws)
        for _ in range(2):
            await ws.send_json({"type": "release_all"})
            await receive(ws, "released")
            self.assertFalse(self.sink.keys or self.sink.buttons)
        self.assertEqual(self.engine.calls.count("stop"), 1)

    async def test_emergency_with_conflicting_and_stale_ids_retries_from_fault(self):
        ws = await self.controller()
        await self.command(ws, "start", 10)
        await self.wait("running")
        self.engine.fail = "emergency_release"
        await self.command(ws, "emergency_release", 10)
        await self.wait("fault")
        self.assertEqual(self.session.snapshot["last_error"], "release_failed")
        await self.command(ws, "takeover", 10, "id_conflict")
        self.engine.fail = None
        await self.command(ws, "emergency_release", 1)
        await self.wait("stopped")
        await self.command(ws, "start", 9, "out_of_order")
        await self.hold(ws)
        await self.command(ws, "emergency_release", 10)
        await self.wait("stopped")
        self.assertFalse(self.sink.keys or self.sink.buttons)
        self.assertEqual(self.engine.calls.count("emergency_release"), 3)

    async def test_disconnect_during_takeover_blocks_new_controller_until_quiescent(self):
        ws = await self.controller()
        await self.command(ws, "start", 1)
        await self.wait("running")
        await self.command(ws, "pause", 2)
        await self.wait("paused")
        entered, finish = threading.Event(), threading.Event()

        def delayed_stop():
            entered.set()
            finish.wait(2)

        with patch.object(self.engine, "stop", side_effect=delayed_stop):
            try:
                await self.command(ws, "takeover", 3)
                await until(entered.is_set)
                await ws.close()
                await until(lambda: self.engine.state == "stopped")
                second = await self.connect()
                await self.command(second, "takeover", 1, "invalid_transition")
                await second.send_json(DOWN)
                self.assertEqual((await receive(second, "error"))["code"], "session_active")
                self.assertFalse(self.sink.keys)
            finally:
                finish.set()
            await self.wait("stopped")
        await self.hold(second)

    async def test_capture_error_or_stale_while_paused(self):
        ws = await self.controller()
        for n, failure in enumerate(("failed", "stale")):
            await self.command(ws, "start", 3*n+1)
            await self.wait("running")
            await self.command(ws, "pause", 3*n+2)
            await self.wait("paused")
            before = self.sink.releases
            failure_patch = (patch.object(self.host.capture, "failed", True) if failure == "failed"
                             else patch("server.capture.Frame.age", return_value=2000))
            with failure_patch:
                await self.wait("fault")
            self.assertEqual(self.session.snapshot["last_error"], "capture_unavailable")
            self.assertEqual(self.engine.state, "stopped")
            self.assertGreater(self.sink.releases, before)
            await self.command(ws, "emergency_release", 3*n+3)
            await self.wait("stopped")

    async def test_disconnect_handoff_and_protocol_error(self):
        first = await self.controller()
        await self.command(first, "start", 1)
        await self.wait("running")
        before = self.sink.releases
        await first.close()
        await self.wait("stopped")
        self.assertGreater(self.sink.releases, before)
        second = await self.connect()
        await self.command(second, "start", 1)
        await self.wait("running")
        await second.send_json({"type": "session", "command": "start", "id": False})
        self.assertEqual((await receive(second, "error"))["code"], "invalid")
        await receive(second, "released")
        await self.wait("stopped")
        self.assertEqual(self.engine.state, "stopped")

    async def test_expiry_stops_engine(self):
        ws = await self.controller()
        await self.command(ws, "start", 1)
        await self.wait("running")
        self.host.auth.sessions.clear()
        await self.wait("stopped")
        self.assertEqual(self.engine.state, "stopped")
        self.assertIsNone(self.host.relay.owner)

    async def test_server_shutdown(self):
        ws = await self.controller()
        await self.command(ws, "start", 1)
        await self.wait("running")
        before = self.sink.releases
        run = self.session.run
        await self.runner.cleanup()
        self.runner = None
        self.assertFalse(run.thread.is_alive())
        self.assertEqual(self.session.snapshot["state"], "stopped")
        self.assertEqual(self.engine.state, "stopped")
        self.assertGreater(self.sink.releases, before)
        self.assertTrue(self.sink.closed)
