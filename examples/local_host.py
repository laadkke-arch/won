"""Fake capture host. Run with python -B -m examples.local_host, no listener."""
import asyncio
import queue
import time

from aiohttp import web

from server.app import Console
from server.capture import Synthetic
from server.devices import FakeHID, KEYS
from server.engine import FakeEngine
from server.session import Session


class OutputGrant:
    """One bounded, revocable output channel per running generation."""
    def __init__(self, generation):
        self.generation = generation
        self.edges = queue.Queue(maxsize=8)
        self.overflow = False

    def send(self, name, down):
        try:
            self.edges.put_nowait((self.generation, time.monotonic(), name, down))
        except queue.Full:
            self.overflow = True
            raise


class LocalEngine(FakeEngine):
    """A fake adapter with an optional host-local channel for synthetic key edges."""
    output: OutputGrant | None = None


class SharedHID(FakeHID):
    """Only the relay calls sink methods, including tick and release."""
    session: Session  # Bound once before startup.

    def __init__(self, engine: LocalEngine):
        super().__init__()
        self.engine = engine
        self.grant = None

    def tick(self):
        state = self.session.snapshot
        if state["state"] == "running" and not state["pending"]:
            if self.grant is None:
                self.grant = OutputGrant(state["seq"])
                self.engine.output = self.grant
            if self.grant.overflow:
                raise RuntimeError("output overflow")
            try:
                generation, at, name, down = self.grant.edges.get_nowait()
            except queue.Empty:
                pass
            else:
                if (generation != state["seq"] or not 0 <= time.monotonic() - at < .110
                        or name not in KEYS.values() or type(down) is not bool):
                    raise RuntimeError("invalid output")
                self.key(name, down)
        super().tick()

    def release(self):
        # Producers retain only the channel for their own running period.
        # A late write to an old channel can never reach this sink.
        self.grant = self.engine.output = None
        super().release()


def build_console():
    engine = LocalEngine()
    sink = SharedHID(engine)
    host = Console(sink, Synthetic, engine=engine)
    sink.session = host.relay.session
    return host


async def main():
    host = build_console()
    runner = web.AppRunner(host.app, access_log=None, handler_cancellation=True,
                           auto_decompress=False, shutdown_timeout=1)
    await runner.setup()
    try:
        host.capture.join()  # Simulate demand without opening a network port.
        async with asyncio.timeout(3):
            while not host.capture.ready():
                await asyncio.sleep(.01)
    finally:
        host.capture.leave()
        await runner.cleanup()
    print("Synthetic capture and in-memory relay started and stopped.")


if __name__ == "__main__":
    asyncio.run(main())
