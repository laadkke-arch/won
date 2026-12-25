"""Proxy boundary and subprocess shutdown with fake-only local hosts."""
import contextlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import aiohttp
from multidict import CIMultiDict

from server.__main__ import ROOT, arguments
from server.auth import Pairing, authorized_origin
from server.tests.test_app import ConsoleCase


class Options(unittest.TestCase):
    def reject(self, *args):
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as error:
            arguments(list(args))
        self.assertEqual(error.exception.code, 2)

    @patch.object(sys, "platform", "linux")
    def test_dns_only(self):
        for value in ("Console.Example.NET", "host.example-net.ts.net", "bench.lan"):
            self.assertEqual(arguments(["--public-host", value]).public_host, value.lower())
        for value in ("10.0.0.5", "127.1", "0x7f.1", "host.0xff", "1.2.3.0x", "[::1]", "localhost", "example",
                      "-a.net", "a-.net", "a..net", "a.net.", "a" * 64 + ".net",
                      "a." * 125 + "test", "a.net:443", "https://a.net", "a.net/path", ""):
            self.reject("--public-host=" + value)
        self.reject("--public-host", "a.net", "--tunnel")
        self.reject("status", "--public-host", "a.net")
        self.reject("stop", "--lifeline-stdin")

    def test_platform(self):
        for platform in ("win32", "darwin"):
            with patch.object(sys, "platform", platform):
                self.reject("--public-host", "a.net")

    def test_legacy_tunnel_cap(self):
        auth = Pairing()
        req = SimpleNamespace(remote="127.0.0.1", host="a.net", headers={})
        for i in range(512):
            req.headers["CF-Connecting-IP"] = f"192.0.{i // 256}.{i % 256}"
            self.assertFalse(auth.limited(req, "a.net"))
        self.assertEqual(len(auth.attempts), 512)
        self.assertTrue(auth.limited(req, None))

    def test_peer_and_forwarded_scheme(self):
        headers = CIMultiDict({"Host": "a.net", "X-Forwarded-Proto": "https"})
        req = SimpleNamespace(remote="192.0.2.1", headers=headers, method="GET", secure=False,
                              path="/", transport=SimpleNamespace(get_extra_info=lambda _: ("127.0.0.1", 1)))
        self.assertFalse(authorized_origin(req, "a.net"))
        req.remote = "127.0.0.1"
        self.assertTrue(authorized_origin(req, "a.net"))
        headers.add("X-Forwarded-Proto", "https")
        self.assertFalse(authorized_origin(req, "a.net"))
        headers["X-Forwarded-Proto"] = "http"
        self.assertFalse(authorized_origin(req, "a.net"))


class Proxy(ConsoleCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.host.public_host = "a.net"
        self.host.proxy = True
        self.public = {"Host": "A.NET", "Origin": "https://a.net", "X-Forwarded-Proto": "https"}

    async def test_one_bucket_separate_from_loopback(self):
        for i in range(6):
            for field in ("CF-Connecting-IP", "X-Forwarded-For", "X-Real-IP", "Forwarded"):
                self.public[field] = f"192.0.2.{i}"
            r = await self.client.post("/api/pair", headers=self.public, json={"code": ""})
            self.assertEqual(r.status, 401 if i < 5 else 429)
        self.assertEqual(set(self.host.auth.attempts), {"proxy"})
        await self.pair()

    async def test_https_origin(self):
        self.headers = self.public
        self.assertTrue((await self.pair())["secure"])
        await self.connect()
        self.headers["Origin"] = "http://a.net"
        with self.assertRaises(aiohttp.WSServerHandshakeError) as error:
            await self.connect()
        self.assertEqual(error.exception.status, 403)
        self.assertEqual((await self.client.post("/api/logout", headers=self.headers, json={})).status, 403)


@contextlib.contextmanager
def service(*flags, stdin=subprocess.PIPE):
    with tempfile.TemporaryDirectory() as directory:
        home = Path(directory)
        shutil.copytree(ROOT / "server", home / "server", ignore=shutil.ignore_patterns("tests", "__pycache__"))
        file = home / "run" / "connection.txt"
        with subprocess.Popen([sys.executable, "-B", "-m", "server", "--port", "0", *flags],
                              cwd=home, stdin=stdin, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as child:
            try:
                events = []
                for line in child.stderr:
                    record = json.loads(line)
                    assert set(record) == {"level", "event"}
                    events.append(record["event"])
                    if events[-1] == "ready":
                        break
                assert events[-1] == "ready"
                yield child, file
            finally:
                if child.stdin and not child.stdin.closed:
                    child.stdin.close()
                if child.poll() is None:
                    child.kill()
                child.wait(timeout=5)


class Lifeline(unittest.TestCase):
    def test_eof_removes_connection(self):
        with service("--lifeline-stdin") as (child, file):
            child.stdin.write(b"ignored")
            child.stdin.flush()
            self.assertTrue(file.exists())
            child.stdin.close()
            self.assertEqual(child.wait(timeout=3), 0)
            self.assertFalse(file.exists())
            self.assertFalse(child.stdout.read())
            events = [json.loads(line)["event"] for line in child.stderr]
            self.assertEqual([event for event in events if event.startswith(("cleanup_", "shutdown_"))],
                             ["cleanup_started", "shutdown_started", "shutdown_complete", "cleanup_complete"])
            self.assertEqual(events[-1], "stopped")

    def test_blocked_descriptor_does_not_block_exit(self):
        script = """
import asyncio, threading, time
from server.__main__ import lifeline
threading.Thread(target=lifeline, args=(asyncio.new_event_loop(), asyncio.Event()), daemon=True).start()
time.sleep(.1)
"""
        with subprocess.Popen([sys.executable, "-B", "-c", script], stdin=subprocess.PIPE,
                              stderr=subprocess.PIPE) as child:
            self.assertEqual(child.wait(timeout=3), 0)
            self.assertEqual(child.stderr.read(), b"")

    def test_no_flag(self):
        with service(stdin=subprocess.DEVNULL) as (child, file):
            time.sleep(.2)
            self.assertIsNone(child.poll())
            self.assertTrue(file.exists())
