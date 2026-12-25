"""Foreground process manager for the authorized remote adjustment console."""
import argparse
import asyncio
import contextlib
from ipaddress import ip_address
import json
import logging
from logging.handlers import QueueHandler, QueueListener
import os
from pathlib import Path
import queue
import re
import select
import signal
import socket
import sys
import tempfile
import threading

from . import logs
from .devices import BridgeUnavailable

ROOT = Path(__file__).resolve().parent.parent
RUN = ROOT / "run"
LOCK = RUN / "console.lock"
CONNECTION = RUN / "connection.txt"
TUNNEL = ROOT / "bin" / "cloudflared"
log = logging.getLogger("adjust")


def arguments(argv):
    parser = argparse.ArgumentParser(
        description=__doc__,
        epilog="This CLI always uses FakeEngine. Physical manual input is still possible "
               "with --real-hid. "
               "To run a local session engine, inject it in a trusted capture host "
               "application with Console(sink, source, engine=adapter).")
    parser.add_argument("action", nargs="?", choices=("start", "status", "rotate", "stop"), default="start")
    parser.add_argument("--host", default="127.0.0.1", help="loopback IP address")
    parser.add_argument("--port", type=int, default=8788, help="TCP port, 0 for an ephemeral port")
    parser.add_argument("--deadman-ms", type=int, default=800)
    parser.add_argument("--http-limit", type=int, default=24, help="aggregate handlers including one logout slot")
    parser.add_argument("--http-timeout", type=float, default=5, help="POST and upgrade deadline in seconds")
    parser.add_argument("--tunnel", action="store_true", help="temporary HTTPS for supervised fake demos")
    parser.add_argument("--public-host", metavar="NAME", help="exact HTTPS proxy hostname (Linux)")
    parser.add_argument("--lifeline-stdin", action="store_true", help="stop on end of standard input")
    capture = parser.add_mutually_exclusive_group()
    capture.add_argument("--fake-capture", dest="uvc", action="store_false")
    capture.add_argument("--uvc", action="store_true")
    hid = parser.add_mutually_exclusive_group()
    for flag, mode in [("--fake-hid", "fake"), ("--no-hid", "off"), ("--real-hid", "bridge")]:
        hid.add_argument(flag, dest="hid", action="store_const", const=mode)
    parser.set_defaults(uvc=False, hid="fake")
    args = parser.parse_args(argv)
    if args.action != "start" and (args.lifeline_stdin or args.public_host is not None):
        parser.error("proxy and lifeline options require start")
    if args.public_host is not None:
        if args.tunnel or sys.platform != "linux":
            parser.error("--public-host requires Linux without --tunnel")
        name = args.public_host.lower()
        labels = name.split(".")
        if (not args.public_host.isascii() or len(name) > 253 or len(labels) < 2
                or not all(re.fullmatch("[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?", label)
                           for label in labels)
                or not re.search("[a-z]", labels[-1]) or re.fullmatch("0x[0-9a-f]*", labels[-1])):
            parser.error("expected a DNS hostname")
        args.public_host = name
    if args.host == "localhost":
        args.host = "127.0.0.1"
    try:
        ip = ip_address(args.host)
    except ValueError:
        parser.error("specify a loopback IP")
    if not ip.is_loopback or "%" in args.host:
        parser.error("only loopback is supported")
    args.host = str(ip)
    if not 0 <= args.port <= 65535 or not 250 <= args.deadman_ms <= 2000:
        parser.error("port must be 0..65535 and deadman-ms 250..2000")
    if not 2 <= args.http_limit <= 256 or not 0 < args.http_timeout <= 30:
        parser.error("http-limit must be 2..256 and http-timeout greater than zero and at most 30")
    if args.hid == "bridge" and not args.uvc:
        parser.error("physical HID requires explicit --uvc")
    if sys.platform != "linux" and (args.uvc or args.tunnel or args.action != "start"):
        parser.error("this platform supports only the foreground fake demo, use Ctrl+C to stop")
    if args.action != "start" and not hasattr(os, "pidfd_open"):
        parser.error("management requires Linux pidfd support, use Ctrl+C to stop")
    return args


def configure_logs():
    # Never let library access logs, malformed request details or exception
    # representations containing request data enter the console log.
    logging.getLogger().setLevel(logging.CRITICAL + 1)
    handler = logs.Handler()
    log.setLevel(logging.INFO)
    log.addHandler(handler)
    log.propagate = False
    return handler


class EventBuffer(QueueHandler):
    """Never wait for stderr from the relay, even during release."""
    overflow = False

    def enqueue(self, record):
        try:
            self.queue.put_nowait(record)
        except queue.Full:
            self.overflow = True


@contextlib.contextmanager
def buffered_events(output):
    # Bound pending audit records independently of the formatted stderr
    # lines. The CLI's output handler never waits on the descriptor, so the
    # listener can finish even if the reader stops before cleanup.
    events = EventBuffer(queue.Queue(256))
    listener = QueueListener(events.queue, output)
    listener.start()
    log.removeHandler(output)
    log.addHandler(events)
    try:
        yield
    finally:
        # The runner has finished device cleanup. Drain before the listener
        # sends its stop marker, which also needs a free slot.
        log.removeHandler(events)
        events.queue.join()
        listener.stop()
        log.addHandler(output)
        if events.overflow:
            log.warning("audit_overflow")


def connection(url, code):
    info = f"URL {url}\nPairing code {code}\n"
    with tempfile.NamedTemporaryFile(dir=RUN, mode="w", delete=False) as file:
        file.write(info)
    os.replace(file.name, CONNECTION)
    if sys.stdout.isatty():
        print(info, end="", flush=True)
    else:
        log.info("connection_file_ready")


def lock_exclusive(file):
    if os.name == "nt":
        import msvcrt
        file.seek(0)
        try:
            msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as exc:
            raise BlockingIOError from exc
    else:
        import fcntl
        fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)


def manage(action):
    # Pin the process before verifying lock ownership. No signaling by name
    # or blind kill of a PID from a stale runtime file.
    try:
        with LOCK.open() as lock:
            lock_exclusive(lock)
            raise ProcessLookupError
    except BlockingIOError:
        pass
    except (ProcessLookupError, FileNotFoundError):
        print("stopped")
        return int(action != "stop")
    info = json.loads(LOCK.read_text())
    pid = info["pid"]
    fd = os.pidfd_open(pid)
    try:
        owned = False
        for entry in Path(f"/proc/{pid}/fd").iterdir():
            with contextlib.suppress(FileNotFoundError):
                if entry.samefile(LOCK):
                    owned = True
        if not owned or Path(f"/proc/{pid}/cwd").resolve() != ROOT:
            raise RuntimeError("lock owner mismatch")
        if action == "status":
            print("running", json.dumps(info, sort_keys=True))
        elif action == "rotate":
            signal.pidfd_send_signal(fd, signal.SIGUSR1)
            print("Rotation requested. Read the new connection file locally.")
        else:
            signal.pidfd_send_signal(fd, signal.SIGTERM)
            poller = select.poll()
            poller.register(fd, select.POLLIN)
            if not poller.poll(10000):
                raise RuntimeError("stop timeout")
            print("stopped")
        return 0
    finally:
        os.close(fd)


async def monitor(process, address, stopped):
    host = None
    try:
        async for line in process.stdout:
            found = re.search(rb"https://([a-z0-9-]+[.]trycloudflare[.]com)\b", line)
            if found:
                host = found.group(1).decode("ascii")
            if host and b"Registered tunnel connection" in line and not address.done():
                address.set_result(host)
        await process.wait()
    finally:
        if not address.done():
            address.set_exception(RuntimeError("tunnel startup failed"))
        stopped.set()


async def close_tunnel(process, reader):
    if process.returncode is None:
        with contextlib.suppress(ProcessLookupError):
            process.terminate()
        try:
            await asyncio.wait_for(process.wait(), 3)
        except TimeoutError:
            with contextlib.suppress(ProcessLookupError):
                process.kill()
            await process.wait()
    await asyncio.gather(reader, return_exceptions=True)


async def cleanup(runner, process, reader):
    log.info("cleanup_started")
    try:
        async with contextlib.AsyncExitStack() as pending:
            if process:
                pending.push_async_callback(close_tunnel, process, reader)
            pending.push_async_callback(runner.cleanup)
            CONNECTION.unlink(missing_ok=True)
    except BaseException:
        log.error("cleanup_failed")
        raise
    log.info("cleanup_complete")


def lifeline(loop, stopped):
    with contextlib.suppress(OSError):
        while os.read(0, 1):
            pass
    with contextlib.suppress(RuntimeError):
        loop.call_soon_threadsafe(stopped.set)


async def serve(args, lock):
    from aiohttp import web
    from .app import Console
    from .capture import Synthetic, UVC
    from .devices import Bridge, FakeHID

    loop = asyncio.get_running_loop()
    stopped = asyncio.Event()
    if args.lifeline_stdin:
        threading.Thread(target=lifeline, args=(loop, stopped), daemon=True, name="lifeline").start()
    rotate = asyncio.Event()
    if os.name == "nt":
        # Windows event loops do not provide add_signal_handler.
        def request_stop(signum, frame):
            loop.call_soon_threadsafe(stopped.set)
        signal.signal(signal.SIGINT, request_stop)
        signal.signal(signal.SIGTERM, request_stop)
    else:
        for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
            loop.add_signal_handler(sig, stopped.set)
        loop.add_signal_handler(signal.SIGUSR1, rotate.set)
    if args.tunnel and not TUNNEL.is_file():
        raise RuntimeError("install cloudflared first")
    ipv6 = ":" in args.host
    with socket.create_server((args.host, args.port), family=socket.AF_INET6 if ipv6 else socket.AF_INET) as sock:
        port = sock.getsockname()[1]
        host = f"[{args.host}]" if ipv6 else args.host
        url = f"http://{host}:{port}"
        sink = {"fake": FakeHID, "bridge": Bridge, "off": lambda: None}[args.hid]()
        console = Console(sink, UVC if args.uvc else Synthetic, args.deadman_ms,
                          http_limit=args.http_limit, http_timeout=args.http_timeout)
        if args.public_host:
            console.public_host = args.public_host
            console.proxy = True
            url = "https://" + args.public_host
        runner = web.AppRunner(console.app, access_log=None, handler_cancellation=True,
                               auto_decompress=False, shutdown_timeout=1)
        process = reader = None
        stop_task = asyncio.create_task(stopped.wait())
        try:
            await runner.setup()
            await web.SockSite(runner, sock).start()
            lock.seek(0)
            lock.truncate()
            json.dump(dict(pid=os.getpid(), host=args.host, port=port, tunnel=args.tunnel,
                           capture="uvc" if args.uvc else "fake", hid=args.hid), lock)
            lock.flush()
            if args.tunnel:
                address = loop.create_future()
                process = await asyncio.create_subprocess_exec(
                    TUNNEL, "tunnel", "--url", url, "--no-autoupdate",
                    "--metrics", "127.0.0.1:0", stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.STDOUT, stdin=asyncio.subprocess.DEVNULL,
                    env={"HOME": str(RUN), "PATH": os.defpath, "TMPDIR": str(RUN)})
                reader = asyncio.create_task(monitor(process, address, stopped))
                await asyncio.wait([address, stop_task], timeout=45, return_when=asyncio.FIRST_COMPLETED)
                if not address.done():
                    address.cancel()
                    if stopped.is_set():
                        return
                    raise RuntimeError("tunnel timeout")
                console.public_host = address.result()
                url = "https://" + console.public_host
            connection(url, console.auth.code)
            log.info("ready")
            while not stopped.is_set():
                change = asyncio.create_task(rotate.wait())
                await asyncio.wait([change, stop_task], return_when=asyncio.FIRST_COMPLETED)
                if stopped.is_set():
                    change.cancel()
                    break
                rotate.clear()
                await console.rotate()
                connection(url, console.auth.code)
            if process and process.returncode is not None:
                raise RuntimeError("tunnel exited")
        finally:
            stop_task.cancel()
            await cleanup(runner, process, reader)
            log.info("stopped")


def main():
    os.umask(0o077)
    os.chdir(ROOT)
    args = arguments(sys.argv[1:])
    output = configure_logs()
    RUN.mkdir(mode=0o700, exist_ok=True)
    if os.name != "nt":
        RUN.chmod(0o700)
    if args.action != "start":
        return manage(args.action)
    with LOCK.open("a+") as lock:
        try:
            lock_exclusive(lock)
        except BlockingIOError:
            log.error("already_running")
            return 1
        CONNECTION.unlink(missing_ok=True)
        try:
            with buffered_events(output):
                asyncio.run(serve(args, lock))
        finally:
            lock.truncate(0)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except BridgeUnavailable:
        log.error("hid_v2_unavailable_check_HID_V2_SRC_and_HID_V2_PACKAGE")
        sys.exit(1)
    except Exception:
        log.error("launcher_failed")
        sys.exit(1)
