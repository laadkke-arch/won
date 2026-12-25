import asyncio
from importlib import import_module
import json
import os
import struct
import time
import unittest
import weakref
from unittest.mock import patch

from server.capture import Capture, Synthetic, UVC
from server.devices import Bridge, BridgeUnavailable, FakeHID, KEYS, KEYPAD
from server.protocol import Invalid, parse
from server.relay import Peer, Relay
from server.tests.test_app import until


class MemoryPort:
    """A strict in-memory serial adapter. Never construct a system serial port."""
    def __init__(self, **config):
        self.config = config
        self.is_open = True
        self.writes = []
        self.fail = False

    def write(self, payload):
        assert self.is_open
        if self.fail:
            raise OSError()
        self.writes.append(payload)
        return len(payload)

    def close(self):
        self.is_open = False


class Devices(unittest.TestCase):
    def test_unconfigured_bridge_fails_closed(self):
        with patch.dict(os.environ, {"HID_V2_SRC": ""}):
            with self.assertRaises(BridgeUnavailable):
                Bridge(MemoryPort)

    @unittest.skipUnless(os.environ.get("HID_V2_SRC"), "optional external HID v2 package unconfigured")
    def test_v2_serial_framing(self):
        ports = []

        def factory(**config):
            ports.append(MemoryPort(**config))
            return ports[-1]

        with patch("serial.Serial", side_effect=AssertionError("physical serial prohibited")):
            bridge = Bridge(factory)
            protocol = import_module(bridge.v2.__package__ + ".protocol")
            decode_frame_v2, KindV2 = protocol.decode_frame_v2, protocol.KindV2
            for name in KEYS.values():
                if name not in KEYPAD:
                    self.assertIsNotNone(bridge.v2.resolve_key(name))
            bridge.open()
            try:
                keyboard, mouse = ports
                self.assertEqual(keyboard.config["baudrate"], 921600)
                self.assertEqual(mouse.config["write_timeout"], .05)
                bridge.key("RCTRL", True)
                bridge.key("A", True)
                bridge.key("Numpad1", True)
                bridge.absolute(.5, 1)
                bridge.button(1, True)
                bridge.relative(-10, 20)
                bridge.relative(3, 5)
                bridge.wheel(-2)
                time.sleep(.003)
                bridge.tick()
                frames = [decode_frame_v2(data) for data in keyboard.writes]
                self.assertEqual([f.seq for f in frames], list(range(len(frames))))
                self.assertEqual(frames[-1].kind, KindV2.KEYBOARD)
                self.assertEqual(tuple(frames[-1].payload), (16, 0, 4, 89, 0, 0, 0, 0))
                frames = [decode_frame_v2(data) for data in mouse.writes]
                self.assertEqual(frames[1].kind, KindV2.MOUSE_ABS)
                self.assertEqual(struct.unpack("<BHHb", frames[1].payload), (0, 16384, 32767, 0))
                self.assertEqual(frames[2].payload[0], 2)
                self.assertEqual(frames[-1].kind, KindV2.MOUSE_REL)
                self.assertEqual(struct.unpack("<Bhhb", frames[-1].payload), (2, -7, 25, -2))
                time.sleep(.045)
                bridge.tick()
                self.assertEqual(struct.unpack("<Bhhb", decode_frame_v2(mouse.writes[-1]).payload),
                                 (2, 0, 0, 0))
                keyboard.fail = True
                with self.assertRaises(OSError):
                    bridge.release()
                self.assertEqual(decode_frame_v2(mouse.writes[-1]).kind, KindV2.RELEASE_ALL)
            finally:
                bridge.close()
            self.assertTrue(all(not p.is_open for p in ports))

    def test_key_map_and_validation(self):
        self.assertEqual(len(set(KEYS.values())), len(KEYS))
        for code, name in KEYS.items():
            self.assertEqual(parse(json.dumps(dict(type="key", code=code, action="up"))), ("key", name, False))
        for bad in [
            dict(type="hello", client="adjust", version=True),
            dict(type="mouse_button", button="left", down=True, x=.1),
            dict(type="mouse_button", button=[], down=True),
            dict(type="mouse_move", mode="abs", x=-1, y=0),
            dict(type="mouse_move", mode="rel", dx=True, dy=0),
            dict(type="mouse_move", mode="rel", dx=1.1, dy=0),
            dict(type="wheel", delta=False),
            dict(type="heartbeat", t=float("inf")),
            dict(type="key", code=3, action="down"),
            dict(type="release_all", repeat=False),
        ]:
            with self.assertRaises(Invalid):
                parse(json.dumps(bad))

    def test_uvc_failure_releases_device(self):
        with patch("server.capture.cv2.VideoCapture") as fake:
            fake.return_value.isOpened.return_value = False
            with self.assertRaises(OSError):
                UVC()
            fake.return_value.release.assert_called_once()


class Safety(unittest.IsolatedAsyncioTestCase):
    async def test_latest_frame_only(self):
        relay = Capture(Synthetic)
        relay.start()
        try:
            self.assertIsNone(relay.latest)
            relay.join()
            await until(lambda: relay.latest is not None)
            old = weakref.ref(relay.latest.pixels)
            seq, _ = await relay.jpeg(0, 854, 70)
            await asyncio.sleep(.32)
            latest, _ = await relay.jpeg(seq, 854, 70)
            self.assertGreater(latest - seq, 3)
            self.assertLessEqual(latest - seq, 10)
            self.assertIsNone(old())
            relay.leave()
        finally:
            await relay.stop()
        self.assertIsNone(relay.latest)
        self.assertFalse(relay.thread.is_alive())

    async def test_physical_fault_disables_control(self):
        sink = FakeHID()
        relay = Relay(sink, capture_ready=lambda: True)
        peer = Peer()
        await relay.start()
        try:
            await relay.call(peer, ("hello",))
            await relay.call(peer, ("enable_input",))
            await relay.call(peer, ("key", "A", True))
            with patch.object(sink, "button", side_effect=OSError()):
                status = await relay.call(peer, ("button", 0, True, None))
            self.assertEqual(status, "unavailable")
            self.assertFalse(sink.keys or sink.buttons)
            self.assertTrue(sink.closed)
            self.assertEqual(peer.revoked, "fault")
            self.assertEqual(await relay.call(Peer(), ("hello",)), "unavailable")
        finally:
            await relay.stop()

    async def test_stalled_tick_revokes_before_next_tick(self):
        sink = FakeHID()
        relay = Relay(sink, capture_ready=lambda: True)
        peer = Peer()
        await relay.start()
        try:
            await relay.call(peer, ("hello",))
            await relay.call(peer, ("enable_input",))
            with patch.object(sink, "tick", side_effect=lambda: time.sleep(.15)):
                await relay.call(peer, ("key", "A", True))
                await until(lambda: peer.revoked == "deadman")
            self.assertFalse(sink.keys)
            self.assertEqual(await relay.call(peer, ("key", "A", True)), "read_only")
        finally:
            await relay.stop()

    async def test_no_hid_read_only(self):
        relay = Relay(None)
        await relay.start()
        try:
            peer = Peer()
            self.assertEqual(await relay.call(peer, ("hello",)), "viewer")
            self.assertEqual(await relay.call(peer, ("key", "A", True)), "read_only")
        finally:
            await relay.stop()
