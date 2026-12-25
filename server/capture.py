"""Read on demand. Share a single latest frame between viewers."""
import asyncio
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import logging
import threading
import time

import cv2
import numpy as np

log = logging.getLogger("adjust")
cv2.setNumThreads(1)


@dataclass(frozen=True)
class Sample:
    """Producer sequence and host-monotonic acquisition time, before fan-out."""
    seq: int
    at: float
    pixels: np.ndarray


class Synthetic:
    def __init__(self):
        self.counter = 0

    def read(self):
        self.counter += 1
        pixels = np.full((720, 1280, 3), (61, 40, 23), np.uint8)
        cv2.putText(pixels, f"Synthetic  {self.counter:08d}", (100, 355),
                    cv2.FONT_HERSHEY_SIMPLEX, 2.5, (210, 236, 250), 5, cv2.LINE_AA)
        x = self.counter * 12 % 1120
        cv2.rectangle(pixels, (x, 440), (x + 160, 470), (172, 220, 83), -1)
        pixels.flags.writeable = False
        return Sample(self.counter, time.monotonic(), pixels)

    def close(self):
        pass


class UVC:
    def __init__(self):
        self.counter = 0
        self.device = cv2.VideoCapture("/dev/video0", cv2.CAP_V4L2)
        try:
            if not self.device.isOpened():
                raise OSError("capture unavailable")
            self.device.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
            self.device.set(cv2.CAP_PROP_FRAME_WIDTH, 1920)
            self.device.set(cv2.CAP_PROP_FRAME_HEIGHT, 1080)
            self.device.set(cv2.CAP_PROP_FPS, 25)
            self.device.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        except Exception:
            self.close()
            raise

    def read(self):
        ok, pixels = self.device.read()
        acquired = time.monotonic()
        if not ok or pixels is None or not pixels.size:
            raise OSError("capture failed")
        self.counter += 1
        pixels.flags.writeable = False
        return Sample(self.counter, acquired, pixels)

    def close(self):
        self.device.release()


@dataclass(frozen=True)
class Frame:
    seq: int
    at: float
    pixels: np.ndarray
    fps: float
    acquisition_seq: int

    def age(self):
        return int((time.monotonic() - self.at) * 1000)


def scaled_height(width, height, target):
    return max(2, round(target * height / width / 2) * 2)


def encode(frame, width, quality):
    pixels = frame.pixels
    h, w = pixels.shape[:2]
    if w != width or h % 2:
        pixels = cv2.resize(pixels, (width, scaled_height(w, h, width)),
                            interpolation=cv2.INTER_AREA if width < w else cv2.INTER_LINEAR)
    ok, buf = cv2.imencode(".jpg", pixels, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise OSError("encoding failed")
    return buf.tobytes()


class Capture:
    def __init__(self, factory=Synthetic):
        self.factory = factory
        self.latest = None
        self.failed = False
        self.viewers = 0
        self.keep_alive = lambda: False
        self.idle = 0
        self.lock = threading.Condition()
        self.done = threading.Event()
        self.thread = threading.Thread(target=self._produce, daemon=True, name="capture-relay")
        # Keep encoding off the default executor used for shutdown joins.
        self._pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="capture-encode")
        self._slots = asyncio.BoundedSemaphore(2)
        self._jobs = set()

    def start(self):
        self.thread.start()

    def join(self):
        with self.lock:
            self.viewers += 1
            self.lock.notify()

    def leave(self):
        with self.lock:
            self.viewers -= 1
            if not self.viewers:
                self.idle = time.monotonic()

    def stats(self):
        frame = self.latest
        if frame is None:
            return dict(width=0, height=0, fps=0, frame_age_ms=None, available=False)
        h, w = frame.pixels.shape[:2]
        age = frame.age()
        available = not self.failed and not self.done.is_set() and age < 2000
        return dict(width=w, height=h, fps=frame.fps if available else 0,
                    frame_age_ms=age, available=available)

    def ready(self):
        frame = self.latest
        return (frame is not None and not self.failed and not self.done.is_set()
                and frame.age() < 2000)

    def _encoded(self, job):
        self._jobs.remove(job)
        self._slots.release()
        if not job.cancelled():
            job.exception()  # The stream may have disconnected during encoding.

    async def jpeg(self, after, width, quality):
        async with asyncio.timeout(3):
            while not self.done.is_set() and not self.failed:
                # Wait before selecting a frame. Only the worker's completion
                # returns the permit, even if its HTTP handler is cancelled.
                await self._slots.acquire()
                current = self.latest
                if self.ready() and current and current.seq > after and current.age() < 1000:
                    try:
                        job = asyncio.get_running_loop().run_in_executor(
                            self._pool, encode, current, width, quality)
                    except BaseException:
                        self._slots.release()
                        raise
                    self._jobs.add(job)
                    job.add_done_callback(self._encoded)
                    payload = await asyncio.shield(job)
                    if self.ready() and current.age() < 1000:
                        return current.seq, payload
                    del job, payload
                else:
                    self._slots.release()
                del current
                await asyncio.sleep(.01)
        raise OSError("capture unavailable")

    async def stop(self):
        self.done.set()
        self._pool.shutdown(wait=False)
        with self.lock:
            self.lock.notify()
        deadline = time.monotonic() + 1
        if self.thread.is_alive():
            await asyncio.to_thread(self.thread.join, 1)
        self.latest = None
        if self._jobs:
            await asyncio.wait(self._jobs, timeout=max(0, deadline - time.monotonic()))
        if self.thread.is_alive() or self._jobs:
            log.error("capture_stop_timeout")
            raise RuntimeError("capture shutdown unconfirmed")
        await asyncio.to_thread(self._pool.shutdown)

    def _produce(self):
        seq = 0
        while not self.done.is_set():
            with self.lock:
                self.lock.wait_for(lambda: self.viewers or self.done.is_set())
                if self.done.is_set():
                    return
            source = None
            try:
                source = self.factory()
                last, acquisition_seq, fps = None, -1, 0
                while not self.done.is_set():
                    start = time.monotonic()
                    with self.lock:
                        if not self.viewers and start - self.idle >= 2 and not self.keep_alive():
                            break
                    sample = source.read()
                    now = time.monotonic()
                    if self.done.is_set():
                        break
                    if (not isinstance(sample, Sample) or type(sample.seq) is not int
                            or sample.seq <= acquisition_seq or type(sample.at) not in (int, float)
                            or not 0 <= now - sample.at < 2 or (last is not None and sample.at <= last)
                            or sample.pixels.flags.writeable or sample.pixels.dtype != np.uint8
                            or sample.pixels.ndim != 3 or sample.pixels.shape[2] != 3
                            or not sample.pixels.size):
                        raise OSError("invalid capture sample")
                    if last is not None:
                        rate = 1 / (sample.at - last)
                        fps = rate if not fps else fps * .9 + rate * .1
                    last, acquisition_seq = sample.at, sample.seq
                    seq += 1
                    self.latest = Frame(seq, sample.at, sample.pixels, round(fps, 1), sample.seq)
                    del sample
                    self.done.wait(max(0, start + 1 / 25 - now))
            except Exception:
                log.warning("capture_unavailable")
                self.failed = True
            finally:
                self.latest = None
                if source is not None:
                    try:
                        source.close()
                    except Exception:
                        log.error("capture_close_failed")
            if self.failed:
                self.done.wait(1)
                self.failed = False
