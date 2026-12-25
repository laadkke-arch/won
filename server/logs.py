"""Bounded best-effort console logging. The writer never owns a stream lock."""
import atexit
import logging
import os
import queue
import threading


class Handler(logging.Handler):
    def __init__(self):
        super().__init__()
        self.setFormatter(logging.Formatter('{"level":"%(levelname)s","event":"%(message)s"}'))
        self.lines = queue.Queue(1024)
        self.dropped = 0
        self._closing = threading.Event()
        self._writer = threading.Thread(target=self._run, name="log-writer", daemon=True)
        self._writer.start()
        atexit.register(self.drain)

    def emit(self, record):
        if self._closing.is_set():
            return
        try:
            self.lines.put_nowait((self.format(record) + "\n").encode())
        except Exception:
            self.dropped += 1

    @staticmethod
    def _write(data):
        while data:
            n = os.write(2, data)
            if not n:
                raise OSError
            data = data[n:]

    def _run(self):
        reported = 0
        try:
            while True:
                line = self.lines.get()
                if line is None:
                    return
                count = self.dropped
                if count != reported:
                    self._write(b'{"level":"WARNING","event":"log_dropped"}\n')
                    reported = count
                self._write(line)
                if self._closing.is_set() and self.lines.empty():
                    return
        except OSError:
            self._closing.set()

    def drain(self, timeout=1.0):
        atexit.unregister(self.drain)
        self._closing.set()
        try:
            self.lines.put_nowait(None)
        except queue.Full:
            pass  # The active writer also checks for an empty queue.
        self._writer.join(timeout)
