"""Sinks are called only on the relay thread. No implicit physical devices."""
from contextlib import ExitStack
from importlib import import_module
import os
from pathlib import Path
import string
import sys

KEYS = {f"Key{c}": c for c in string.ascii_uppercase}
KEYS.update({f"Digit{n}": str(n) for n in range(10)})
KEYS.update({f"F{n}": f"F{n}" for n in range(1, 13)})
KEYS.update({code: code.upper() for code in """
Enter Escape Backspace Tab Space Minus Equal Backslash Semicolon Comma Period Slash
CapsLock PrintScreen ScrollLock Pause Insert Home PageUp Delete End PageDown NumLock
""".split()})
KEYS.update(Quote="APOSTROPHE", Backquote="GRAVE", BracketLeft="LEFTBRACKET",
            BracketRight="RIGHTBRACKET", ArrowLeft="LEFT", ArrowRight="RIGHT",
            ArrowDown="DOWN", ArrowUp="UP")
for side in ("Left", "Right"):
    for code, name in zip(("Control", "Shift", "Alt", "Meta"), ("CTRL", "SHIFT", "ALT", "GUI")):
        KEYS[code + side] = side[0] + name

# The reference key-name table stops at NumLock. Preserve distinct keypad
# positions with Keyboard/Keypad page usages, including keypad Enter.
KEYPAD = {"Numpad" + name: usage for usage, name in enumerate(
    "Divide Multiply Subtract Add Enter 1 2 3 4 5 6 7 8 9 0 Decimal".split(), 0x54)}
KEYPAD["NumpadEqual"] = 0x67
KEYS.update({code: code for code in KEYPAD})
BUTTONS = {"left": 0, "right": 1, "middle": 2}


class FakeHID:
    """Bounded test state, never exposed by HTTP."""
    def __init__(self):
        self.keys, self.buttons = set(), set()
        self.position = None
        self.travel = (0, 0)
        self.scroll = self.releases = self.ticks = self.edges = 0
        self.closed = False

    def open(self):
        pass

    def key(self, name, down):
        (self.keys.add if down else self.keys.discard)(name)
        self.edges += 1

    def button(self, index, down):
        (self.buttons.add if down else self.buttons.discard)(index)
        self.edges += 1

    def absolute(self, x, y):
        self.position = (x, y)

    def relative(self, dx, dy):
        self.travel = self.travel[0] + dx, self.travel[1] + dy

    def wheel(self, delta):
        self.scroll += delta

    def release(self):
        self.keys.clear()
        self.buttons.clear()
        self.releases += 1

    def tick(self):
        self.ticks += 1

    def close(self):
        self.closed = True


class BridgeUnavailable(RuntimeError):
    """Missing or incompatible external HID v2 package."""


def load_v2():
    # A physical adapter is always an explicit local opt-in. Do not search
    # arbitrary sibling directories or install a package by name.
    source = os.environ.get("HID_V2_SRC")
    package = os.environ.get("HID_V2_PACKAGE", "hid_bridge")
    if not source or not package.isidentifier():
        raise BridgeUnavailable
    src = Path(source).expanduser().resolve()
    if not (src / package / "hid_v2.py").is_file():
        raise BridgeUnavailable
    saved = sys.dont_write_bytecode
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(src))
    try:
        module = import_module(f"{package}.hid_v2")
        if Path(module.__file__).resolve() != (src / package / "hid_v2.py").resolve():
            raise BridgeUnavailable
        return module
    except ImportError as exc:
        raise BridgeUnavailable from exc
    finally:
        sys.path.pop(0)
        sys.dont_write_bytecode = saved


def exclusive_port(**options):
    import serial
    return serial.Serial(exclusive=True, **options)


class Bridge:
    def __init__(self, serial_factory=exclusive_port):
        self.v2 = load_v2()
        keyboard = os.environ.get("HID_V2_KEYBOARD", "/dev/ttyHID-KBD")
        mouse = os.environ.get("HID_V2_MOUSE", "/dev/ttyHID-MOUSE")
        self.keyboard = self.v2.KeyboardHidTransport(keyboard, serial_factory=serial_factory)
        self.mouse = self.v2.MouseHidTransport(mouse, serial_factory=serial_factory)
        self.ports = ExitStack()

    def open(self):
        try:
            self.ports.enter_context(self.keyboard)
            self.ports.enter_context(self.mouse)
            self.release()
        except Exception:
            self.close()
            raise

    def key(self, name, down):
        if name in KEYPAD:
            # Reuse v2 pacing, modifier tracking and 6KRO for the added bindings.
            self.keyboard._change(self.v2.KeyBinding(usage=KEYPAD[name]), down)
        elif down:
            self.keyboard.key_down(name)
        else:
            self.keyboard.key_up(name)

    def absolute(self, x, y):
        self.mouse.move_absolute(x, y)

    def relative(self, dx, dy):
        self.mouse.move(dx, dy)

    def button(self, index, down):
        self.mouse.button(index, down)

    def wheel(self, delta):
        self.mouse.wheel(delta)

    def release(self):
        try:
            self.keyboard.release_all()
        finally:
            self.mouse.release_all()

    def tick(self):
        self.keyboard.tick()
        self.mouse.tick()

    def close(self):
        self.ports.close()
