"""Read on demand. Share a single latest frame between viewers."""
import asyncio
from dataclasses import dataclass
import logging
import threading
import time

import cv2
import numpy as np

log = logging.getLogger("adjust")
cv2.setNumThreads(1)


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
        return pixels

    def close(self):
        pass


class UVC:
    def __init__(self):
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
        if not ok or pixels is None or not pixels.size:
            raise OSError("capture failed")
        return pixels

    def close(self):
        self.device.release()


@dataclass(frozen=True)
class Frame:
    seq: int
    at: float
    pixels: np.ndarray
    fps: float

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
        self.idle = 0
        self.lock = threading.Condition()
        self.done = threading.Event()
        self.thread = threading.Thread(target=self._produce, daemon=True, name="capture-relay")
        self.encoders = asyncio.Semaphore(2)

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
        return dict(width=w, height=h, fps=frame.fps if age < 2000 else 0,
                    frame_age_ms=age, available=age < 2000)

    def ready(self):
        frame = self.latest
        return (frame is not None and not self.failed and not self.done.is_set()
                and frame.age() < 2000)

    async def jpeg(self, after, width, quality):
        deadline = time.monotonic() + 3
        while not self.done.is_set() and time.monotonic() < deadline:
            if self.failed:
                raise OSError("capture unavailable")
            async with self.encoders:
                current = self.latest
                if current and current.seq > after and current.age() < 1000:
                    payload = await asyncio.to_thread(encode, current, width, quality)
                    if current.age() < 1000:
                        return current.seq, payload
            current = None
            await asyncio.sleep(0.01)
        raise OSError("no fresh frame")

    async def stop(self):
        self.done.set()
        with self.lock:
            self.lock.notify()
        if self.thread.is_alive():
            await asyncio.to_thread(self.thread.join, 1)
        self.latest = None
        if self.thread.is_alive():
            log.error("capture_stop_timeout")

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
                last, fps = None, 0
                while not self.done.is_set():
                    start = time.monotonic()
                    with self.lock:
                        if not self.viewers and start - self.idle >= 2:
                            break
                    pixels = source.read()
                    now = time.monotonic()
                    if last and now > last:
                        rate = 1 / (now - last)
                        fps = rate if not fps else fps * .9 + rate * .1
                    last = now
                    seq += 1
                    self.latest = Frame(seq, now, pixels, round(fps, 1))
                    del pixels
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
