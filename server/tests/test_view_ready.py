"""Per-socket stream progress is advisory, including during a session."""
from unittest.mock import AsyncMock, patch

from server.app import Stream
from server.tests.test_app import ConsoleCase, HELLO, receive, until


class ViewReady(ConsoleCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        await self.pair()

    async def test_controller_only(self):
        owner = await self.connect()
        viewer = await self.connect(False)
        self.assertIs((await receive(owner, "state"))["view_ready"], False)
        self.assertNotIn("view_ready", await receive(viewer, "state"))

    async def state(self, peer):
        ws = AsyncMock()
        token, _ = self.host.sockets[peer]
        await self.host.send_state(ws, token, peer)
        return ws.send_json.await_args.args[0]

    async def test_progress_across_session_states(self):
        ws = await self.connect()
        peer = self.host.relay.owner
        self.host.capture.join()
        self.addCleanup(self.host.capture.leave)
        await until(self.host.capture.ready)
        # Control the last successful write without waiting out the controller deadline.
        stream = Stream("", 320, 20, 60)
        peer.view_ready = stream.fresh
        self.assertIs((await self.state(peer))["view_ready"], False)
        for number, command, state in ((1, "start", "running"), (2, "pause", "paused")):
            await ws.send_json(dict(type="session", command=command, id=number))
            self.assertTrue((await receive(ws, "session_ack"))["ok"])
            await until(lambda: self.host.relay.session.snapshot["state"] == state)
            stream.frame_sent()
            self.assertIs((await self.state(peer))["view_ready"], True)
            stream.last -= 3
            self.assertTrue(self.host.capture.ready())
            self.assertIs((await self.state(peer))["view_ready"], False)
            stream.frame_sent()
            self.assertIs((await self.state(peer))["view_ready"], True)
            with patch.object(self.host.capture, "ready", return_value=False):
                self.assertIs((await self.state(peer))["view_ready"], False)
        stream.revoked.set()
        self.assertIs((await self.state(peer))["view_ready"], False)

    async def test_independent_of_session_admission(self):
        ws = await self.connect()
        await self.video(ws)
        peer = self.host.relay.owner
        await until(peer.view_ready)
        with patch.object(self.host.relay.session, "capture_ready", return_value=False):
            self.assertIs((await self.state(peer))["view_ready"], True)

    async def test_existing_shapes(self):
        ws = await self.connect(hello=False)
        await ws.send_json(HELLO)
        hello = await receive(ws, "hello")
        info = await (await self.get("/api/state")).json()
        common = {"version", "ok", "manual", "modes", "release_status", "limits", "deadman_ms",
                  "controller", "session", "features", "sequence"}
        self.assertEqual(set(hello), common | {"type", "view_id"})
        self.assertEqual(set(info), common | {"capture", "stream", "connections", "held", "errors"})
        for message in (hello, info, await receive(ws, "state")):
            self.assertEqual(set(message["session"]), {"state", "pending", "last_error", "seq", "updated_ms"})
