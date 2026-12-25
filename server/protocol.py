"""Strict browser message decoding. No supplied strings in errors."""
import json
from .devices import BUTTONS, KEYS
from .sequence import SEQUENCE, duration
from .session import COMMANDS

LIMITS = dict(message_bytes=8192, messages_per_second=180, burst=90,
              keys=6, delta=10, relative=127, streams=6, sockets=12)


class Invalid(ValueError):
    pass


def require(ok, code="invalid"):
    if not ok:
        raise Invalid(code)


def unique(pairs):
    data = dict(pairs)
    require(len(data) == len(pairs))
    return data


def decode(raw):
    try:
        data = json.loads(raw, object_pairs_hook=unique)
    except (ValueError, RecursionError):
        raise Invalid("invalid") from None
    require(isinstance(data, dict))
    return data


def position(d):
    for k in ("x", "y"):
        require(type(d[k]) in (int, float) and 0 <= d[k] <= 1)
    return d["x"], d["y"]


def parse(raw):
    d = decode(raw)
    kind = d.get("type")
    fields = d.keys() - {"type"}
    if kind == "hello":
        require(fields == {"client", "version"} and d["client"] == "adjust"
                and type(d["version"]) is int and d["version"] == 1)
        return kind,
    if kind in ("ping", "heartbeat"):
        require(fields == {"t"} and type(d["t"]) in (int, float) and 0 <= d["t"] < 2**53)
        return kind, d["t"]
    if kind in ("release_all", "enable_input"):
        require(not fields)
        return kind,
    if kind == "session":
        require(fields == {"command", "id"} and d["command"] in COMMANDS
                and type(d["id"]) is int and 0 < d["id"] < 2**53)
        return kind, d["command"], d["id"]
    if kind == "key_sequence":
        require({"id", "steps"} <= fields <= {"id", "steps", "hold_ms", "gap_ms"})
        require(type(d["id"]) is int and 0 < d["id"] < 2**53)
        require(isinstance(d["steps"], list) and 1 <= len(d["steps"]) <= SEQUENCE["steps"])
        steps = []
        for step in d["steps"]:
            require(isinstance(step, list) and 1 <= len(step) <= SEQUENCE["keys"])
            require(all(isinstance(code, str) for code in step))
            require(len(set(step)) == len(step))
            require(all(code in KEYS for code in step), "unsupported_key")
            steps.append([KEYS[code] for code in step])
        hold = d.get("hold_ms", SEQUENCE["hold_default_ms"])
        gap = d.get("gap_ms", SEQUENCE["gap_default_ms"])
        require(type(hold) is int and SEQUENCE["hold_min_ms"] <= hold <= SEQUENCE["hold_max_ms"])
        require(type(gap) is int and SEQUENCE["gap_min_ms"] <= gap <= SEQUENCE["gap_max_ms"])
        require(duration(steps, hold, gap) <= SEQUENCE["duration_ms"])
        return kind, d["id"], steps, hold, gap
    if kind == "key":
        require(fields == {"code", "action"} and d["action"] in ("down", "up"))
        require(isinstance(d["code"], str) and d["code"] in KEYS, "unsupported_key")
        return kind, KEYS[d["code"]], d["action"] == "down"
    if kind == "mouse_button":
        require(fields in ({"button", "down"}, {"button", "down", "x", "y"}))
        require(isinstance(d["button"], str) and d["button"] in BUTTONS and type(d["down"]) is bool)
        return "button", BUTTONS[d["button"]], d["down"], position(d) if "x" in d else None
    if kind == "mouse_move":
        if d.get("mode") == "abs":
            require(fields == {"mode", "x", "y"})
            return "absolute", *position(d)
        require(fields == {"mode", "dx", "dy"} and d["mode"] == "rel")
        require(type(d["dx"]) is int and type(d["dy"]) is int)
        return "relative", *(min(127, max(-127, d[k])) for k in ("dx", "dy"))
    if kind == "wheel":
        require(fields == {"delta"} and type(d["delta"]) is int and -10 <= d["delta"] <= 10)
        return kind, d["delta"]
    raise Invalid("invalid")
