"""Run launcher copies under private temporary directories with no public network."""
import contextlib
import io
import json
import logging
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from unittest.mock import AsyncMock, patch

from server.__main__ import ROOT, arguments, buffered_events, serve
from server.devices import FakeHID
from server.relay import Peer, Relay


class Foreground(unittest.IsolatedAsyncioTestCase):
    async def test_audit_backpressure_does_not_block_release_or_relay_shutdown(self):
        entered, finish = threading.Event(), threading.Event()

        class SlowLog(io.StringIO):
            def write(self, value):
                entered.set()
                finish.wait(3)
                return super().write(value)

        stream = SlowLog()
        logger, handler = logging.Logger("test", logging.INFO), logging.StreamHandler(stream)
        logger.addHandler(handler)
        relay, peer = Relay(FakeHID(), capture_ready=lambda: True), Peer()
        with (patch("server.__main__.log", logger), patch("server.relay.log", logger),
              buffered_events(handler)):
            try:
                logger.info("ready")
                self.assertTrue(entered.wait(1))
                for _ in range(300):
                    logger.info("session_running")
                await relay.start()
                await relay.call(peer, ("hello",))
                await relay.call(peer, ("enable_input",))
                await relay.call(peer, ("key", "A", True))
                self.assertTrue(relay.sink.keys)
                self.assertEqual(await relay.call(peer, ("release_all",)), "ok")
                self.assertFalse(relay.sink.keys)
                await relay.stop()
                self.assertTrue(relay.sink.closed)
            finally:
                finish.set()
                await relay.stop()
        self.assertEqual(stream.getvalue().count("session_running"), 256)
        self.assertIn("audit_overflow", stream.getvalue())

    async def test_stop_without_tunnel_cleans_up(self):
        # Drive the signal callback on every platform, with no listener or files.
        with (patch("server.__main__.os") as platform,
              patch("server.__main__.signal.signal") as register,
              patch("server.__main__.socket.create_server") as create,
              patch("aiohttp.web.SockSite") as site,
              patch("server.__main__.CONNECTION") as path,
              patch("server.__main__.connection") as publish,
              patch("server.__main__.close_tunnel") as close_tunnel,
              self.assertLogs("adjust", level="INFO") as events):
            platform.name = "nt"
            platform.getpid.return_value = 1
            create.return_value.__enter__.return_value.getsockname.return_value = ("127.0.0.1", 1234)
            site.return_value.start = AsyncMock()
            publish.side_effect = lambda *_: register.call_args.args[1](None, None)
            await serve(arguments(["start", "--fake-hid", "--fake-capture"]), io.StringIO())
            path.unlink.assert_called_once_with(missing_ok=True)
            close_tunnel.assert_not_awaited()
            self.assertIn("shutdown_complete", [record.getMessage() for record in events.records])
            self.assertEqual(events.records[-1].getMessage(), "stopped")


@unittest.skipUnless(sys.platform == "linux" and hasattr(os, "pidfd_open"),
                     "Linux launcher tests require pidfd support")
class Commands(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.connection = self.home / "run/connection.txt"
        for name in ("server", "scripts", "web"):
            shutil.copytree(ROOT / name, self.home / name, ignore=shutil.ignore_patterns("tests", "__pycache__"))
        (self.home / ".venv/bin").mkdir(parents=True)
        interpreter = self.home / ".venv/bin/python"
        interpreter.write_text('#!/usr/bin/env bash\nexec "$TEST_PYTHON" "$@"\n')
        interpreter.chmod(0o700)
        self.env = {**os.environ, "TEST_PYTHON": sys.executable}

    def command(self, name, *args, check=True):
        return subprocess.run(["bash", f"scripts/{name}.sh", *args], cwd=self.home, env=self.env,
                              capture_output=True, text=True, timeout=12, check=check)

    def wait_file(self, old=None):
        for _ in range(100):
            if self.connection.exists():
                info = self.connection.read_text().splitlines()
                if len(info) == 2 and info[1] != old:
                    return info
            time.sleep(.05)
        self.fail("no new connection file")

    @contextlib.contextmanager
    def service(self, script, host="127.0.0.1"):
        proc = subprocess.Popen(["bash", f"scripts/{script}.sh", "--fake-hid", "--fake-capture",
                                 "--host", host, "--port", "0"], cwd=self.home, env=self.env, text=True,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            yield proc
        finally:
            if proc.poll() is None:
                proc.terminate()
            try:
                out, err = proc.communicate(timeout=7)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.communicate()
                raise
            self.assertFalse(out)
            for line in err.splitlines():
                self.assertEqual(set(json.loads(line)), {"level", "event"})
            self.assertFalse(self.connection.exists())

    def test_defaults_and_rejections(self):
        args = arguments([])
        self.assertEqual((args.host, args.port, args.hid, args.uvc), ("127.0.0.1", 8788, "fake", False))
        self.assertEqual(arguments(["--no-hid"]).hid, "off")
        self.assertEqual(arguments(["--real-hid", "--uvc"]).hid, "bridge")
        for args in (["--real-hid"], ["--host", "0.0.0.0"], ["--port", "65536"],
                     ["--deadman-ms", "999999"], ["--no-hid", "--real-hid"]):
            with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                arguments(args)

    def test_start_rotate_status_stop(self):
        with self.service("start", "127.0.0.2") as proc:
            url, old = self.wait_file()
            self.assertEqual(self.connection.stat().st_mode & 0o777, 0o600)
            self.assertEqual(self.connection.parent.stat().st_mode & 0o777, 0o700)
            self.assertTrue(url.startswith("URL http://127.0.0.2:"))
            origin = url.split()[1]
            request = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            with request.open(origin, timeout=3) as response:
                self.assertEqual(response.status, 200)
            self.assertFalse(self.command("start", "--port", "0", check=False).returncode == 0)
            status = self.command("status").stdout
            self.assertIn(str(proc.pid), status)
            self.assertFalse(old.split()[-1] in status)
            self.command("rotate")
            _, new = self.wait_file(old)
            self.assertTrue(old != new)
            self.command("stop")
            self.assertEqual(proc.wait(timeout=5), 0)
            with self.assertRaises(OSError):
                socket.create_connection(("127.0.0.2", int(origin.rsplit(":", 1)[1])), .2).close()
            self.assertEqual(self.command("status", check=False).returncode, 1)

    def test_tunnel_process_lifecycle_offline(self):
        binary = self.home / "bin/cloudflared"
        binary.parent.mkdir()
        binary.write_text("""#!/usr/bin/python3
import os, signal, sys
assert sys.argv[1:3] == ["tunnel", "--url"]
assert sys.argv[3].startswith("http://127.0.0.1:")
assert "--no-autoupdate" in sys.argv
with open("run/child.pid", "w") as file:
    print(os.getpid(), file=file)
print("| https://offline-fixture.trycloudflare.com |", flush=True)
print("INF Registered tunnel connection", flush=True)
signal.pause()
""")
        binary.chmod(0o700)
        with self.service("run_remote") as proc:
            url, _ = self.wait_file()
            self.assertTrue(url == "URL https://offline-fixture.trycloudflare.com")
            child = int((self.home / "run/child.pid").read_text())
            self.command("stop")
            self.assertEqual(proc.wait(timeout=5), 0)
            self.assertFalse(Path(f"/proc/{child}").exists())
