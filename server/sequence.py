"""Key sequence timing in milliseconds. No clock, device or thread dependencies."""

SEQUENCE = dict(steps=32, keys=4,
                hold_min_ms=16, hold_max_ms=250, hold_default_ms=30,
                gap_min_ms=16, gap_max_ms=250, gap_default_ms=16,
                stagger_ms=8, duration_ms=4000)


def duration(steps, hold_ms, gap_ms):
    return sum(hold_ms + gap_ms + 2 * SEQUENCE["stagger_ms"] * (len(step) - 1)
               for step in steps)


class Sequence:
    def __init__(self, id, steps, hold_ms, gap_ms, now):
        self.id = id
        self.due = now
        self.steps_done = 0
        self._edges = self._schedule(steps, hold_ms, gap_ms)

    @staticmethod
    def _schedule(steps, hold, gap):
        for step in steps:
            for i, key in enumerate(step):
                yield key, True, hold if i == len(step) - 1 else SEQUENCE["stagger_ms"], False
            for i in reversed(range(len(step))):
                yield step[i], False, gap if i == 0 else SEQUENCE["stagger_ms"], i == 0

    def next(self, now):
        """Return None if early, an edge when due, or () after the final gap."""
        if now < self.due:
            return None
        edge = next(self._edges, None)
        if edge is None:
            return ()
        key, down, delay, last = edge
        self.due = now + delay
        self.steps_done += int(last)
        return key, down
