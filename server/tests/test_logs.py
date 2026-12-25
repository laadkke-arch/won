"""Unread descriptor regression checks, with no redirection of the test runner."""
import asyncio
import json
import logging
import subprocess
import sys
import time
import unittest
from unittest.mock import patch

import aiohttp

from server.logs import Handler
from server.tests.test_app import HELLO, receive
from server.tests.test_proxy_lifeline import service


FLOOD = """
import logging, time
from server.logs import Handler
handler = Handler()
record = logging.LogRecord("adjust", logging.INFO, "", 0, "released_request", (), None)
# Fill the pipe before the timed burst so there is a single drop interval.
for i in range(500):
    handler.handle(record)
time.sleep(.05)
start = time.perf_counter()
longest = 0
for _ in range(5000):
    before = time.perf_counter()
    handler.handle(record)
    longest = max(longest, time.perf_counter() - before)
print(time.perf_counter() - start, longest, handler.dropped, flush=True)
"""


class Logs(unittest.TestCase):
    def test_formatter_order_and_partial_writes(self):
        data = bytearray()

        def write(fd, chunk):
            self.assertEqual(fd, 2)
            data.extend(chunk[:7])
            return min(7, len(chunk))

        with patch("server.logs.os.write", write):
            handler = Handler()
            for i in range(100):
                handler.handle(logging.LogRecord("adjust", logging.INFO, "", 0, "pair_%d", (i,), None))
            handler.drain()
        self.assertEqual(data, b"".join(b'{"level":"INFO","event":"pair_%d"}\n' % i for i in range(100)))

    def test_backpressure_and_recovery(self):
        script = FLOOD + """
import sys
sys.stdin.readline()
while not handler.lines.empty():
    time.sleep(.005)
record.msg = "stopped"
handler.handle(record)
handler.drain()
"""
        with subprocess.Popen([sys.executable, "-B", "-c", script], stdout=subprocess.PIPE,
                              stdin=subprocess.PIPE, stderr=subprocess.PIPE) as child:
            elapsed, longest, drops = map(float, child.stdout.readline().split())
            _, data = child.communicate(b"\n", timeout=5)
        self.assertEqual(child.returncode, 0)
        self.assertLess(elapsed, 1)
        self.assertLess(longest, .05)
        self.assertGreater(drops, 0)
        records = [json.loads(line) for line in data.splitlines()]
        self.assertTrue(all(set(r) == {"level", "event"} for r in records))
        self.assertEqual(records.count({"level": "WARNING", "event": "log_dropped"}), 1)
        self.assertEqual(records[-1]["event"], "stopped")

    def test_full_pipe_does_not_block_exit(self):
        with subprocess.Popen([sys.executable, "-B", "-c", FLOOD], stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE) as child:
            self.assertTrue(child.stdout.readline())
            self.assertEqual(child.wait(timeout=3), 0)

    def test_write_error_is_terminal(self):
        with patch("server.logs.os.write", side_effect=OSError) as write:
            handler = Handler()
            record = logging.LogRecord("adjust", logging.INFO, "", 0, "ready", (), None)
            handler.handle(record)
            handler._writer.join(1)
            handler.handle(record)
            handler.drain()
            write.assert_called_once()

    def test_release_while_stderr_is_unread(self):
        async def check(url, code):
            async with aiohttp.ClientSession(url, headers={"Origin": url},
                                             cookie_jar=aiohttp.CookieJar(unsafe=True)) as client:
                async def pair():
                    response = await client.post("/api/pair", json={"code": code})
                    self.assertEqual(response.status, 200)
                    await response.read()

                await pair()
                async with client.ws_connect("/ws") as ws:
                    await ws.send_json(HELLO)
                    self.assertTrue((await receive(ws, "hello"))["controller"])
                    start = time.monotonic()
                    for i in range(1000):
                        await asyncio.sleep(max(0, start + i / 140 - time.monotonic()))
                        await ws.send_json({"type": "release_all"})
                        self.assertEqual((await receive(ws, "released"))["reason"], "manual")
                await pair()
                state = await (await client.get("/api/state")).json()
                self.assertTrue(state["controller"]["available"])
                self.assertEqual((state["limits"]["http_limit"], state["limits"]["http_timeout"]), (7, 2.5))

        with service("--lifeline-stdin", "--http-limit", "7", "--http-timeout", "2.5") as (child, file):
            url, code = file.read_text().splitlines()
            asyncio.run(asyncio.wait_for(check(url.split()[-1], code.split()[-1]), 30))
            child.stdin.close()
            self.assertEqual(child.wait(timeout=3), 0)
