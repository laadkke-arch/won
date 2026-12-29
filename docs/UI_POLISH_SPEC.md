# Operator console UI polish and optimization — engineering specification

**Scope** — Issue #2 ("Operator remote app UI/UX polish — build brief") plus targeted performance work in `web/`, `desktop/` and `server/`.
**Baseline** — `origin/main` at `ad6d617`. **Branch** — `laadkke-arch/operator-ui-polish`.
**Status** — Design only. No code has changed. Every statement about current behavior cites the file it was read from. Figures marked *estimate* were derived from source, not measured; each has a test in [section 6](#6-verification-plan-and-documentation-checklist) that measures it.

**Contents** — [0 Ground rules](#0-ground-rules) · [1 Frozen-test compatibility map](#1-frozen-test-compatibility-map) · [2 Server `view_ready`](#2-server-backward-compatible-view_ready) · [3 Browser console](#3-browser-console-web) · [4 Operator app](#4-operator-app-desktop) · [5 Performance](#5-performance-and-resource-optimizations) · [6 Verification and docs](#6-verification-plan-and-documentation-checklist) · [7 Review focus](#7-review-focus)

Vocabulary used throughout: *capture host*, *source display seat*, *operator app* (Electron), *operator browser*, *session engine*, *HID bridge*, *remote console*. Nothing in this pass may add product names, target names, plans, calibration, device paths, credentials or private hosts to code, copy, tests or docs.

## 0. Ground rules

These rules bind every later section. A change that breaks one is out of scope, however attractive.

| # | Rule | Why |
| --- | --- | --- |
| G-1 | **No existing test file is edited.** That covers `server/tests/*`, `tests_browser/audit.py`, `tests_browser/logic.test.cjs`, `tests_browser/extras.test.cjs`, `tests_browser/mock_host.py`, `desktop/tests/*`. New behavior is covered by **new** files only. | Acceptance criterion 5: existing safety and protocol tests pass unchanged. |
| G-2 | **All core console logic stays in `web/app.js`, `web/style.css`, `web/index.html`, `web/pair.html`.** No new always-loaded asset. | `server/app.py` serves an allowlist; `tests_browser/mock_host.py` serves only `app.js` and `style.css`. `keys.js`, `hud.js`, `diag.js`, `bridge.js` load only when `/api/state` carries a `features` array (`web/app.js:704-712`). |
| G-3 | **`module.exports` of `web/app.js` stays exactly** `presets, retryDelay, framePoint, wheelNotches, browserShortcut, inputPolicy, releaseLabel`. New pure functions are top-level `function` declarations that are **not** exported. | `tests_browser/extras.test.cjs:85` compares the exact key set. New unit tests reach the functions through `vm.runInNewContext(source, {module: {}})`, where top-level function declarations become properties of the context. |
| G-4 | **Zero browser storage, zero inline style or script.** State lives in JS variables for the page lifetime. Dynamic styling uses classes, `data-*` attributes and `style.setProperty` only. | `tests_browser/audit.py` and `server/tests/browser*.py` assert empty `document.cookie`, `localStorage`, `sessionStorage`; the CSP is `style-src 'self'; script-src 'self'` (`server/auth.py`). |
| G-5 | **No protocol change except one optional boolean** (`view_ready`, [section 2](#2-server-backward-compatible-view_ready)). Handshake, commands, `session` snapshot keys, stream query order and `ConsoleCore` API are frozen. | Issue #2 §3; `server/tests/test_session.py:379`, `test_key_sequence.py:289`. |
| G-6 | **No new IPC channel, no IPC schema change, no new Electron file served by `app://`.** | `desktop/src/channels.js` is a closed table; `desktop/tests/operator.test.cjs:151` compares it; T-S3 in `lint-security.test.cjs` rejects any quoted `word:word` literal that is not one of the 19 channel names; `desktop/src/scheme.js:5-6` serves exactly `shell.html`, `shell.css`, `shell.js`. |
| G-7 | **Never auto-start, auto-resume, auto-enable input or replay.** Reconnect, reload, tab return and unlock always land in *input paused*. | Issue #2 §4 P2. |
| G-8 | **No framework, no new dependency.** `desktop/package.json` devDependencies are asserted exactly. | Issue #2 §3; `lint-security.test.cjs`. |
| G-9 | **Safety loops are not tuned.** Relay iteration cadence, deadman, heartbeat period, acknowledgement timeouts, stale thresholds and release paths keep their current values. | They are the fail-safe; see the rejected list in [5.5](#55-considered-and-rejected). |

Deployment assumption confirmed by the owner: the capture host and the operator device are on **different networks** and talk over the internet through an access-controlled HTTPS/WSS route. Every default, copy string and budget below is chosen for 100–500 ms round-trip links first; a loopback demo is the special case.

## 1. Frozen-test compatibility map

This section is the contract the implementation is reviewed against. Each row is an assertion that exists today, where it lives, and how the redesigned UI keeps it true. Line numbers refer to `ad6d617`.

### 1.1 `tests_browser/logic.test.cjs` — in-memory DOM sandbox

The file evaluates `web/app.js` in `vm.runInNewContext` with a hand-written DOM (lines 87-134). The sandbox defines what `app.js` may touch at load time and on the fired events.

| Sandbox fact (line) | Rule for new code |
| --- | --- |
| The global object has only `document, window, WebSocket, performance, AbortSignal, URLSearchParams, location, fetch, setTimeout, clearTimeout, setInterval, clearInterval` (116-121). | `ResizeObserver`, `requestAnimationFrame`, `matchMedia`, `navigator`, `MutationObserver`, `queueMicrotask`, `structuredClone`, `PerformanceObserver` are **absent**. Every use is behind `typeof X === "function"` and has a no-op fallback. `connect()`, `receive()`, `controls()` and `startVideo()` all **run** in the sandbox, so nothing on those paths may name a missing global. Today's only `structuredClone` call sits inside `ConsoleCore.state()`, which the sandbox never calls; W-6 removes it rather than moving it. |
| `document` is a fake element plus `getElementById` (105). There is no `document.body`, `documentElement`, `querySelector`, `createElement`. | New code reaches elements **only** through `byId`. Page-level state attributes go on `<body id="app">` through `byId("app")`. `document.documentElement` and `document.createElement` stay inside handlers the sandbox never fires (fullscreen click, asset loader), as today. |
| Every `getElementById` returns a fresh fake element for any id except `"pair"` (100-104). | New ids are safe. Never branch on "element missing"; in the sandbox nothing is ever missing. |
| A fake element has `dataset`, `classList.{toggle,remove,add}`, `addEventListener`, `fire`, `focus`, `removeAttribute`, `setAttribute`, `requestPointerLock`, `cloneNode`, `replaceWith` (91-98). No `getAttribute`, `querySelector`, `closest`, `contains`, `style`, `getBoundingClientRect`, `append`. | Diff caches are **JS-side maps**; never read state back from the DOM. `getBoundingClientRect`, `style.setProperty`, `closest` may be used only inside pointer, wheel and shortcut paths and only behind optional chaining or `typeof` guards. |
| `addEventListener(name, handler)` stores **one** handler per event name per element; a later registration overwrites the earlier one (93). | Never add a second listener of a type that already exists on the same target. Extend the existing handler. Existing registrations: `window` → `keydown, keyup, mousemove, mouseup, blur, pagehide, pageshow`; `document` → `pointerlockerror, pointerlockchange, mouseleave, visibilitychange, fullscreenchange`; `surface` → `mousedown, contextmenu, auxclick, pointercancel, wheel, blur`; `#arm` → `mousedown, click`; `#stop` → `mousedown, click`; each `#session-*` → `click`; `#quality` → `change`; `#abs`, `#rel`, `#full`, `#help`, `#close`, `#disconnect`, `#retry`, `#logout` → `click`. New types on these targets (`window` `resize`/`scroll`) and listeners on new ids are fine. |
| Fired events are `{preventDefault() {}, ...given}` (94). `window.fire("keydown", {code: "KeyA", target: surface})` has no `key`, `ctrlKey`, `repeat`, `stopPropagation`. `{code: "Escape"}` has no `target`. | The keydown handler must tolerate missing `key`, `target`, modifier flags. Shortcut code reads `typeof event.key === "string"` first and returns when it is not. |
| `setInterval` is a no-op and `setTimeout` records `{fn, ms}` without running (119-120). | Nothing that must happen synchronously may be deferred to a timer, microtask or frame. In particular `#keys`, `#buttons`, `#arm.disabled`, `#input-state` and `#error` are written before the handler returns. |
| `cloneNode` returns a **new empty** fake element; `replaceWith(next)` re-points id `screen` (96-97). | `#screen` properties are written directly on the node, never through the diff cache. |

Assertions and how they stay true:

| Assertion (line) | Kept by |
| --- | --- |
| `releaseLabel("sent") === "Last host release sent"`; other statuses never match `/sent\|released/` (13-15). | `releaseLabel` is unchanged. New plain-language text for an unconfirmed release goes to **other** elements and never passes through `releaseLabel`. |
| `inputPolicy` truth table (11-31). | `inputPolicy` is unchanged and remains the only gate for manual input and takeover. |
| `framePoint` vectors (34-58). | `framePoint` is unchanged. The geometry cache ([5.1](#51-web-console)) changes only where the `rect` argument comes from. |
| `retryDelay` schedule (61). | Unchanged; WAN tolerance is achieved elsewhere. |
| `presets.medium` serializes to `width=1280&fps=20&quality=75`; all presets bounded (64-69). | `presets` object, its key order per entry and all values are unchanged. `medium` stays the default `selected` option. Only option **labels** change. |
| `el("screen").src` matches `/&view=7$/`, later `/width=854.*view=7/`; viewer has no `view=` (138, 197, 207). | Stream URL construction (`web/app.js:449-451`) is unchanged: `URLSearchParams(preset)` then `view` appended last. |
| `el("arm").disabled` truthy while timing is missing, `false` (strict) once ready (139-147, 174, 190, 199, 220). | `#arm.disabled` keeps the expression `!ready() \|\| locking \|\| Boolean(enableTimer)` and is written with a real boolean. `view_ready` is **not** part of `ready()` ([2.4](#24-client-use-and-fallback)). |
| `!el("error").hidden` after a blocked manual state; text matches `/enable input again/` after `last_loss` (145, 157, 220). | `error()` and the three message strings in `updateManual` and `manual_ack` are unchanged. |
| `el("keys").textContent === 0` — strict, a **number** (155). | The diff cache stores and assigns the raw number `keys.size`; no `String()`. |
| `el("input-state").textContent === "Input paused"` (156, 170). | In both cases the tab is controller, session idle, release `sent`, nothing pending. That state keeps the exact string. Only the *blocked* text changes ([3.5](#35-manual-input-bar)). |
| `el("arm").textContent === "Lock pointer"` in relative mode (173). | `#arm` labels are unchanged: `Pause input`, `Lock pointer`, `Enable input`. |
| `el("stop").disabled === false` without video; `el("session-emergency").disabled === false` (175, 178). | Both keep their current expressions (`!connected \|\| !controller`; `!owner`). |
| Sent-message sequences, including "no key replay" and `["hello", "enable_input"]` (150-159, 167, 177-180, 191-198, 209, 219). | No new message types are sent. Pointer de-duplication ([5.4](#54-wan-transit-and-socket-hygiene)) only **removes** `mouse_move` frames and the sandbox never fires `mousemove`. |
| A timer with `ms === 1990` exists after a state with `frame_age_ms: 10` (189). | `timingTimer = setTimeout(…, 2000 - age)` is unchanged. |
| `el("session-state").textContent === "Running"` (200). | `showSession` keeps the capitalized raw state and `dataset.state`. |
| `el("arm").hidden && el("stop").disabled` for a viewer (206). | `arm.hidden = connected && !controller` is unchanged. |
| State messages in this file carry no `view_ready` (124). | Absent means "unknown": behavior is byte-for-byte today's ([2.4](#24-client-use-and-fallback)). |

### 1.2 `tests_browser/audit.py` — Chromium against the mock host

The mock host is a version 1 manual-only host: no `session`, `manual`, `modes`, `features`; only `app.js` and `style.css` are served.

| Assertion (line) | Kept by |
| --- | --- |
| Pair page has `input[type="password"]`, no `#surface, img, video, #role`; makes no request to `/api/state`, `/ws`, `/stream.mjpg`. | `pair.html` keeps `input#code[type=password]`. Icons stay inline `<svg>`. No `img`. `pairing()` makes exactly one `POST /api/pair`. |
| The first `[role="alert"]` in the pair page is the error text; contains "minute" on HTTP 429 (85-88). | `#pair-error` stays the **only** and first `role="alert"`. The 429 string is unchanged. New explanatory copy uses no `role`. |
| Enter submits; the code field is cleared; `form#pair` is used as `#pair button`. | `form#pair` keeps exactly **one** `<button>` (`pairing()` uses `form.querySelector("button")`, `web/app.js:15`). The "where is the code" help is a `<details>` element, not a button. |
| Cookie is HttpOnly SameSite=Strict; all URLs same-origin, no code, no fragment, no query except `/stream.mjpg`; no CSP messages, no page errors. | No new requests, no `data:` URL navigation on load, no inline handlers. |
| `#arm:enabled`, `#screen:visible`, `naturalWidth > 0` (101-104). | Unchanged load path. `#arm` sits in the always-visible dock for a controller. |
| `#rtt:has-text("ms")` must be **visible** (115). | `#rtt` moves into the Connection pill in the top bar and is visible whenever the link is connected ([3.3](#33-three-status-pills)). This is why round-trip time stays in the primary view although Issue #2 lists RTT under Details; it also serves the WAN-first requirement. The pill shows one compact figure; the labeled value is repeated in Details. |
| `inner_text("#role") == "Controller"` (117). | `#role` keeps a single text node with `Controller`, `Read-only` or `Offline`. **No `text-transform`** may apply to it: `innerText` reflects CSS case transforms. The session/input summary is a **sibling** span. |
| First sent message is exactly the hello (118). | Unchanged. |
| `inner_text("#capture")`/`#stream` contain `fps`; `#age` contains `ms` (120-122). | The ids move into the Details panel. `innerText` of a non-rendered element equals `textContent`, so the values must be written on every change **even while Details is hidden**. |
| No horizontal overflow at 1280×800, 390×844, 1024×550, 320×640 (123-126). | Every bar is a wrapping flex container; every flex child has `min-width: 0`; no fixed widths above 300 px; see [3.10](#310-responsive-rules). |
| `#quality` is a visible `<select>`; `#screen` `src` is exactly `/stream.mjpg?width=W&fps=F&quality=Q` (130-136). | `#quality` stays a native select with values `low, medium, high, saver, sharp` in the dock. On the mock host `view_id` is absent, so no `view` parameter. |
| `#full` click → `#full[aria-pressed="true"]` → click again (137-140). | `#full` lives in the top bar, which is never hidden, so it is clickable in fullscreen. Chrome never hides automatically. |
| Pressing `a` while paused sends no key (145-146). | Display shortcuts use `f d h v q c` only, never `a`, `b`, `Enter`, `Tab`, `Escape` ([3.8](#38-display-shortcuts)). |
| `inner_text("#keys") == "3"` then `"0"` immediately (152, 160). | `counts()` stays synchronous and unconditional (diff-gated). |
| Tab leaves the stage and releases; Tab is never sent (161-163). | At least one focusable control follows `#surface` in DOM order (the dock). `surface` `blur` → `release()` is unchanged. |
| At 1280×800 the `#screen` box is **more than 10 px wider** than a 16:9 fit: `min(w, h·16/9) < w − 10` (175-180). | Hard layout invariant **L-1**: the stage is full-bleed horizontally and total chrome height on a legacy host at 1280×800 is in **[90, 110] px** (design value 100). With the stage 1280 px wide the condition needs chrome > 85.6 px. See [3.2](#32-layout-skeleton). |
| At 600×820 the box is **more than 10 px taller** than a 16:9 fit (182-184). | Hard layout invariant **L-2**: the stage fills the remaining height; it is never sized by `aspect-ratio` or `max-height`. |
| Clicks in the bars are ignored; `(.25, .75)` maps within ±.01; button order; a drag to (0,0) clamps to `x == 0, y == 0`; `#buttons` is `"1"`/`"0"` (181-204). | `framePoint` unchanged; every button edge uses a **fresh** `getBoundingClientRect()` ([5.1](#51-web-console) W-1). All stage overlays are `pointer-events: none`. |
| Wheel deltas `[-1, 10]`; `contextmenu` is prevented (209-214). | Unchanged handlers. |
| **50 synthetic `mousemove` events in one task → exactly one `mouse_move`, `x ≈ .5`** (216-224). The preceding `hover()` (208) has already sent the stage center, and the 50th event lands on that same center. | Pointer de-duplication must **not** compare at flush time. The rule in [5.4](#54-wan-transit-and-socket-hygiene) W-10 drops an event only when *no movement is queued*; the first synthetic event differs from the last sent point by 49 px, so a movement is queued and the final point is sent. A flush-level "same as last sent" check would send nothing and fail this test. |
| `#stop` click, Escape, window `blur`, hidden, `pagehide` → `release_all`, `#surface:not(.active)`, counters `"0"`, `#notice:has-text("Host sent release")` (228-261). | Unchanged release paths; the notice string for `released` with reason `manual` is unchanged. |
| After `pagehide`: `inner_text("#link") == "Disconnected"`; `#retry` click reconnects (254-257). | `#link` text tokens are unchanged; `#retry` is visible whenever the tab is not the connected controller. |
| `#rel` click, pointer lock on `#surface`, summed `rel` deltas `(15, -4)`, position-free clicks, unlock releases, `#abs` click (264-282). | `#abs`/`#rel` stay visible buttons in the dock for a controller; the relative summing code is unchanged. Zero-sum suppression ([5.4](#54-wan-transit-and-socket-hygiene)) cannot affect a non-zero sum. |
| `host.age = 3100` → not active, `#arm` disabled, `#error` visible, `#keys` `"0"`; WS loss → `#link:has-text("Reconnecting")`, `#screen` hidden, three `/api/state` attempts at the frozen gaps, no key replay (285-312). | `setStale`, `lost`, `retryDelay`, `clearVideo` are unchanged in effect. |
| `#notice:has-text("Release requested")`, `#error:has-text("Release unconfirmed")`, `#retry` (370-377). | Strings unchanged. |
| Viewer: `#role:has-text("Read-only")`, `#arm` not visible, `#stop` disabled, sends only hello/heartbeat/ping (320-340). | Unchanged gating; the viewer's shortcuts never send. |
| `#help` → `#disconnect` and `#logout` directly clickable (330, 350); `#link` reaches `Disconnected` and `Pairing required`. | Both buttons stay direct children of the dialog's action list, visible as soon as the dialog opens. |

### 1.3 `server/tests/browser.py` — Chromium against the real host

Any console error fails this script.

| Assertion | Kept by |
| --- | --- |
| `#role` text is exactly `Controller` / `Read-only`. | As above. |
| `#screen.naturalWidth == 1280` by default. | `medium` default unchanged. |
| `select_option("#quality", "low"/"medium")` (48, 51); a quality change during a session keeps the session. | Native select, unchanged handler (`startVideo`). |
| `keyboard.press("Enter")`, `press("a")` while paused (54-55, 85, 168). | Shortcut letters exclude them; `Enter` on the focused stage still calls `enable()`. |
| `#session-state[data-state="…"]` is **visible** for controller and viewer. | `#session-state` stays in the action bar, which is visible whenever a session snapshot exists, in every chrome mode. |
| `inner_text("#session-seq") == "#" + seq` on both tabs. | Id moves to Details; written on every snapshot regardless of visibility; text format unchanged. |
| `viewer.locator(".session-controls button:disabled").count() == 6`. | `.session-controls` contains **exactly six** `<button>` elements and nothing else that is a button. `count()` does not need visibility, so the group may be `display: none` for viewers. |
| Viewer `#stop` disabled; `viewer.locator("#arm").is_hidden()` (166). | Unchanged. |
| `inner_text("#host-modes") == "Capture synthetic · Manual fake · Engine fake"`. | Id moves to Details; exact format and separators unchanged; text-only content. The readiness hint repeats the engine mode in a **different** element. |
| With `host.relay.session.capture_ready` patched to `False`: click `#session-start` → `#session-note:has-text("Start rejected")`. | Start must stay **enabled** in that situation. `view_ready` is therefore computed from `Console.capture.ready()` and the stream, **not** from `relay.session.capture_ready` ([2.2](#22-computation)). Test V-3 guards this. |
| `inner_text("#session-note") == "Start accepted."`; `"Manual takeover accepted."`; `#session-note:has-text("Emergency release accepted")`. | `sessionLabels`, the `" accepted."` / `" rejected. "` formats and `sessionReasons` are unchanged. `#session-note` holds only that text. |
| Running: `#arm`, `#session-start`, `#session-takeover`, `#session-resume` disabled (immediate checks); `#session-pause` enabled. | `is_disabled` does not need visibility, so state-irrelevant buttons may be hidden with CSS while their `disabled` values keep today's expressions. |
| `#session-stop` shows `Confirm stop` after the first click; a second click stops. | `command("stop")` two-step logic and the 5 s `confirmTimer` are unchanged. The button contains text only. |
| After stop `#arm` is enabled (immediate check). | `#arm` gating does not include `view_ready`. |
| `inner_text("#input-state") == "Input paused"` after takeover (83). | Exact string kept for the controller-idle-released state. |
| `#session-emergency` is clicked while running, in fault and in stopped/idle with input live; `#stop` is clicked while running. | `#session-emergency` is visible for a controller in **every** session state and in focus view; `#stop` is in the top bar. |
| Fault: `#session-error` contains `unexpectedly`; emergency release clears it. | `sessionReasons.engine_exit` unchanged; `#session-error` keeps `role="alert"`. |
| `#arm` click → `#surface.active`; right-click after hover puts the sink near the center. | Class name unchanged; button edges carry fresh coordinates. |
| `#notice:has-text("Host sent release")` (216); `inner_text("#release-state") == "Last host release sent"`. | `#release-state` keeps `releaseLabel()` text, text-only, no case transform. |
| `#help` → `#logout` → pair page (218); host ends with no streams or sockets (221). | Unchanged. |

### 1.4 `server/tests/test_app.py`, `test_session.py`, `test_safety.py`, `test_key_sequence.py`

| Assertion | Kept by |
| --- | --- |
| Session snapshot key set is exactly `{state, pending, last_error, seq, updated_ms}` (`test_session.py:379`, `test_key_sequence.py:289`). | `view_ready` is a top-level field of the WS `state` message, never inside `session`. |
| `/api/state` field checks (`held`, `capture.frame_age_ms`, `manual`, `controller`, `connections`, `modes`, `release_status`, `stream`). | `/api/state` is **not** changed. |
| No test compares the full key set of a WS `state` message (`test_app.py:391-394` reads `held_buttons`; `test_session.py:374` reads `session`). | An extra key is invisible to them. |
| Multipart format, asset allowlist (`/assets/app.js`, `/assets/style.css` → 200, others 404 unless listed), headers, `id="pair"` in the pair page and not `id="screen"`, `id="screen"` in the console page. | `pair.html` keeps `id="pair"` and gains no element with `id="screen"`; `index.html` keeps `id="screen"`. No new asset. |
| Encoder barrier: two concurrent `capture.jpeg(0, 320, 60)` calls reach two concurrent `encode` calls; six replacements leave `len(capture._jobs) == 2`; final `(calls, peak, active) == (2, 2, 0)`. | No in-flight request joining. See [5.3](#53-server). |
| A replacement controller stream is opened while the first is still open and `connections.viewers == 2` afterwards (`test_safety.py:366-371`). | The server does **not** revoke a controller's previous stream when a replacement binds. Stream teardown is driven by the client ([5.4](#54-wan-transit-and-socket-hygiene) W-12). |

### 1.5 Tests added by PR #1 (not frozen by the brief, still left untouched)

| Assertion | Kept by |
| --- | --- |
| `extras.test.cjs:77` — `ConsoleBridge.status()` has exactly 18 keys. | `web/bridge.js` `status()` is unchanged. `view_ready` is not exposed through the bridge. |
| `extras.test.cjs` — `hud.viewBox`, `hud.alarm`, `diag.snapshot`, `diag.filter`, key and paste vectors. | Those functions are unchanged. HUD and timeline changes live inside `mount()`. |
| `browser_extras.py:45-46` — `#paste-open:enabled` visible at start; `#combo-bar button:first-child` disabled while paused. | `#extras` stays one container, visible by default on a feature host, in the dock. |
| `:57-64` — combo click keeps focus on `#surface`; `#extras-status:has-text("Sent Ctrl")`. | `keys.js` untouched. |
| `:129-137` — with the controller stream stalled and capture healthy: `#alert-chip:has-text("STALE VIDEO")`, `#paste-open` and `#arm` disabled, `#stop` and `#session-emergency` **enabled**, bridge `video === "stale"`. | `ConsoleCore.state().video` keeps its formula. `view_ready` is `false` here, which only affects Start/Resume. |
| `:144-146` — viewer sees `#hud-toggle`; `#combo-bar` and `#paste-open` hidden. | `#display-tools` is visible for viewers; manual-input tools stay hidden by `keys.js`. |
| `:148-156` — after a second tab closes: click `#session-start`, running, fault chip, click `#session-emergency`, stopped. | Start is enabled once the bound stream is fresh again; emergency stays visible in fault. |
| `:159-173` — widths 320, 390, 1024, 1280 × 800 without horizontal overflow; at 1024 and 1280, for `fit`, `actual`, `fill`: `select_option("#view-mode")`, click `#arm`, click `#surface`, sink position within **.005** of the center, click `#stop`. | `#view-mode` is a visible select at ≥ 1000 px. The first pointer move of every live period and every button edge use a fresh rectangle ([5.1](#51-web-console) W-1), so a cached rectangle can never survive a view-mode change into a click. |
| `:176-181` — `#hud-toggle` click → `#hud:has-text("Controller")`, `"Capture" in inner_text("#hud")`, `#hud [data-release="unknown\|pending\|failed\|sent"]`. | HUD slots keep the role word, the word `Capture` and one element whose `data-release` is updated in place. |
| `:182-187` — `page.click("#diag-export")` directly, download with `schema == 1`, no secrets, empty storage. | `#diag-export` stays a visible button in the dock on a feature host. It is **not** moved inside the collapsed Details panel; Details links to it in words. |
| `:190` — `#alert-chip:has-text("OFFLINE")`. | Chip strings unchanged. |
| `:204` — a host without `features`: no optional asset requested and `#extras` hidden. | `#extras` keeps its `hidden` attribute until `hud.js`, `keys.js` or `diag.js` clears it. It is not styled with `display: contents`. |
| `desktop/tests/operator.test.cjs` T-D1 — a profile with `transport: "tailscale"` saves; stored keys equal `profiles.fields`; `lock_action` defaults to `pause`. | `choices.transport` keeps all four values and gains one; `fields` unchanged. |
| T-D3 — `stop.js` labels and the `/safe\|released/i` ban; `result(reply, 1000)` is `fallback`. | `desktop/src/stop.js` is untouched. |
| T-D4 — `delay` schedule; `probe` uses `redirect: "manual"`, `credentials: "omit"`, returns `reachable`, `unexpected`, `tls_error`, `unreachable`. | `delay` unchanged; `probe` keeps its options and return tokens; only its timeout default changes. |
| T-D7 and `:151` — closed IPC schemas. | No payload gains or loses a field. |
| `lint-security.test.cjs` — forbidden APIs, single `new BrowserWindow`, T-S3 literal rule, exact devDependencies. | New desktop strings avoid the `word:word` shape (write `"Lock action · Pause"`, not `"lock:pause"`). |
| `e2e/operator.spec.cjs` — shell selectors `#demo`, `#role:text-is(…)` exact text, `#actions` hidden while locked, `#stop` texts from `stop.js`, `#report:has-text(…)`, `#retry`, `#full`, `#compact:text-is("Restore"\|"Compact")`, `#url`, `#once`, `#nickname`, `#save`, `#error:has-text("Temporary tunnel addresses are not saved.")`, `#hosts button:first-of-type` (448, 469), `#state:has-text("Page adapter")` (454). | Ids and exact strings are kept. In each host card the **first** `<button>` of its parent is Connect, and no other button precedes the first card inside `#hosts` ([4.3](#43-host-cards)). |
| Same file — console page: `#arm:enabled`, `#session-start:enabled`, `#session-state[data-state]`, `#session-note` texts, `innerText("#session-note") === ""` after a drop, `#input-state` `Input paused`, `#surface.active`, `#code`, `#pair button`. | As in 1.3. `#session-note` is cleared only where it is cleared today. |
| Same file — in the 780×620 compact window the centers of `#arm`, `#surface`, `#session-start` are not covered by another element after `scrollIntoView`. | Hard layout invariant **L-3**: the console page has **no** `position: fixed` or `position: sticky` element and no overlay with pointer events inside the stage. |
| Same file — an unmodified older console page still works through the page adapter (`desktop/src/preload-console.js:95-102` reads `#role` `Offline`/`Controller`, `#input-state` `Input live`/`Input paused`). | Those four strings remain exact in the new page as well, so the adapter also understands a new page served without the bridge. |

### 1.6 Element inventory

Every existing id survives. "Always written" means the value is assigned (diff-gated) regardless of visibility.

| Id | New home | Visible by default | Notes |
| --- | --- | --- | --- |
| `#link` | top bar, Connection pill | yes | tokens `Connecting, Connected, Reconnecting, Disconnected, Pairing required` |
| `#rtt` | top bar, Connection pill | yes while connected | `"N ms"` or `"—"`; outside any live region |
| `#role` | top bar, Control pill | yes | text-only; `Controller`, `Read-only`, `Offline` |
| `#help`, `#full`, `#stop` | top bar | yes | never hidden in any mode |
| `#error` | banner under the top bar | when set | `role="alert"` |
| `#session-panel` | action bar | when a session snapshot exists | `hidden` otherwise |
| `#session-state` | action bar | yes (with panel) | `data-state` kept |
| `#session-note`, `#session-error`, `#release-state` | action bar | yes (with panel) | exact strings kept |
| `#session-start … #session-emergency` | action bar, `.session-controls` | by state ([3.4](#34-action-bar-and-start-flow)) | exactly six buttons, text-only |
| `#surface`, `#screen`, `#placeholder`, `#hud`, `#alert-chip` | stage | as today | overlays `pointer-events: none` |
| `#input-state`, `#abs`, `#rel`, `#arm`, `#retry`, `#notice` | dock, manual group | yes | `#arm` hidden for viewers as today |
| `#quality` | dock, view group | yes | native select |
| `#extras` and its children | dock, second group | on a feature host | container semantics unchanged |
| `#capture`, `#stream`, `#age`, `#keys`, `#buttons`, `#session-seq`, `#host-modes` | Details panel | no | always written |
| `#guide`, `#close`, `#disconnect`, `#logout`, `#logout-error`, `#paste…` | dialogs | as today | |

New ids (all optional for older tests): `#app`, `#pill-link`, `#pill-video`, `#video-state`, `#pill-control`, `#control-state`, `#chrome-toggle`, `#details-toggle`, `#details`, `#action-reason`, `#ready-list`, `#manual-reason`, `#view-warn`, `#timeline`, `#reconnect`, and Details slots prefixed `#d-`.

## 2. Server: backward-compatible `view_ready`

### 2.1 The gap

`Relay.manual()` (`server/relay.py:161-173`) returns `blocked_reason: "session_active"` **before** it looks at video whenever a session is not idle or stopped. So while a session is `starting`, `running`, `paused` or `stopping`, the controller cannot learn whether its own selected stream is progressing. Resume is exactly the moment that knowledge matters: the operator must not resume against a stream the host no longer sees moving.

### 2.2 Computation

One optional boolean on the WebSocket `state` message, sent **only to the controller socket**.

```python
# server/app.py — Console.send_state
async def send_state(self, ws, token, peer):
    info = self.summary(token)
    controller = self.relay.owner is peer and not peer.revoked
    extra = {}
    if controller:
        view = peer.view_ready            # bound by Console.stream() to Stream.fresh
        extra["view_ready"] = bool(view is not None and view() and self.capture.ready())
    await send(ws, "state", controller=controller,
               release_status=info["release_status"], session=info["session"], manual=info["manual"],
               capture_fps=info["capture"]["fps"], frame_age_ms=info["capture"]["frame_age_ms"],
               stream_fps=info["stream"]["fps"], held_keys=info["held"]["keys"],
               held_buttons=info["held"]["mouse_buttons"], **extra)
    return info["session"]["seq"]
```

Meaning: `true` exactly when (a) the stream bound to **this** controller socket's `view_id` has written a frame within the last two seconds and is not revoked (`Stream.fresh`, `server/app.py:37-38`), and (b) the host's capture is fresh (`Capture.ready`, `server/capture.py:139-142`). It is evaluated in every session state, which is the whole point.

Three details are deliberate:

1. **`self.capture.ready()`, not `self.relay.session.capture_ready()`.** `server/tests/browser.py` patches `host.relay.session.capture_ready` to `False` and then requires `#session-start` to remain clickable so the host itself rejects the command ("Start rejected"). The two callables are the same function in production (`Console.__init__` passes `capture_ready=self.capture.ready`), so production semantics are identical, and the frozen test keeps passing.
2. **Not in `hello`.** The stream cannot exist before the hello reply delivers `view_id`; the value would always be `false`.
3. **Not in `/api/state`.** That response is per cookie, not per socket; it cannot name "this controller's stream". Adding a field there would also touch a surface more tests read.

Viewers receive no `view_ready` key at all. A viewer has no bound stream and no control actions.

### 2.3 What does not change

Handshake fields, command set, acknowledgement shapes, `session` snapshot keys, `manual` keys, `/api/state`, stream query parameters, state cadence (0.5 s or on a session sequence change), admission logic. The host stays the only authority: `view_ready` is advisory UI data and no server decision reads it.

### 2.4 Client use and fallback

```js
let hostView;                       // true | false | undefined ("host did not say")

// receive(), case "state", directly after the ownership check and before updateStats():
hostView = controller && typeof data.view_ready === "boolean" ? data.view_ready : undefined;

// drop() and ownership(false): hostView = undefined;
```

| Consumer | Rule |
| --- | --- |
| `#session-start.disabled` | today's expression `\|\| hostView === false` |
| `#session-resume.disabled` | today's expression `\|\| hostView === false` |
| Inline reason ([3.4](#34-action-bar-and-start-flow)) | code `stream_stalled` when it is the deciding cause |
| Video pill ([3.3](#33-three-status-pills)) | `Stalled` when `videoReady && !stale && hostView === false` |
| Details | "Host sees this stream: yes / no / not reported" |

It is **not** added to `fresh()`, `ready()`, `#arm`, `canSend()`, `enableTyping()` or `sequence()`. Manual input is already gated by the host through `manual.ready` and `manual_ack`; several frozen tests read `#arm` immediately after a state change and must not see an extra half-second dependency.

**Older hosts.** A host that omits the field leaves `hostView === undefined`. `undefined === false` is false, so every expression reduces to today's. No capability flag, no version bump, no warning. The mock host and every state message in `logic.test.cjs` exercise this path.

**Expected transient.** After the first frame of a new or replacement stream the client's `videoReady` turns true up to 0.5 s before the next `state` confirms `view_ready: true`. During that window Start shows "The host sees no progress on this video stream yet." All existing tests click Start through an actionability wait, so the delay is invisible to them.

### 2.5 Tests

New file `server/tests/test_view_ready.py` (see [6.2](#62-new-tests)): V-1 field presence and type per role; V-2 values across first frame, stall, recovery, `running` and `paused`; V-3 independence from a patched `relay.session.capture_ready`; V-4 unchanged key sets for `hello`, `/api/state` and the session snapshot.

## 3. Browser console (`web/`)

### 3.1 Design language

One calm accent for *active control*, amber for *caution*, red for *stop*. Everything else is neutral. No gradients, no decorative icons, no animation except a 120 ms opacity/transform transition on panels.

The token block is shared verbatim by `web/style.css` and `desktop/ui/shell.css` between the markers `/* tokens:start */` and `/* tokens:end */`. The desktop shell cannot load the host's stylesheet (`app://shell`, `style-src 'self'`), so the block is duplicated and test P-2 asserts the two copies are identical.

```css
/* tokens:start */
:root {
  color-scheme: dark;
  --page: #0d1117;  --panel: #161d26;  --raised: #1b2430;
  --edge: #2e3948;  --edge-strong: #394759;
  --ink: #eff5fa;   --muted: #a9b6c7;
  --accent: #6ee6c2;  --accent-ink: #081f1a;  --accent-soft: #17332f;  --accent-edge: #43776d;
  --caution: #eac07c; --caution-soft: #402919; --caution-text: #ffd3ab;
  --danger: #ff847d;  --danger-ink: #300504;  --danger-soft: #3b2125;
  --danger-edge: #a85048; --danger-text: #ffaaa4;
  --focus: #96c8ff;
  --radius: 7px;  --radius-lg: 14px;
  --ctl: 36px;  --ctl-compact: 30px;  --ctl-touch: 44px;
  --gap: 8px;   --pad: clamp(10px, 1.2vw, 20px);
  --text: 14px/1.4 system-ui, "Malgun Gothic", sans-serif;
  --mono: 13px/1.4 ui-monospace, monospace;
  --mint: var(--accent);            /* kept: existing rules reference it */
}
/* tokens:end */
```

Shared component rules, identical in both stylesheets: buttons and selects `min-height: var(--ctl)`, `border-radius: var(--radius)`, 1 px `--edge-strong` border; `:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px }`; primary = solid `--accent` with `--accent-ink`; stop = solid `--danger` with `--danger-ink`; caution chips = `--caution` text on `--caution-soft`; disabled = `opacity: .55`. All existing colors already equal these values, so the palette does not shift; the change is that every literal is replaced by a token.

**Text rules that protect the frozen tests:** no `text-transform` and no generated text inside any element whose `innerText` a test reads (`#role`, `#link`, `#rtt`, `#session-state`, `#session-seq`, `#session-note`, `#release-state`, `#host-modes`, `#input-state`, `#session-stop`, `#keys`, `#buttons`, `#capture`, `#stream`, `#age`). Icons and check marks come from `::before`/`::after` or sibling `<svg aria-hidden="true">`; pseudo-element content is not part of `innerText`.

### 3.2 Layout skeleton

```
┌──────────────────────────────────────────────────────────────────────────┐
│ top bar   ◎  [● Connected 42 ms] [● Live] [Controller · Input paused]     │ 48 px
│                                   [Focus] [Details] [⤢] [Connection] [STOP]│
├──────────────────────────────────────────────────────────────────────────┤
│ #error (only when set)                                                    │
├──────────────────────────────────────────────────────────────────────────┤
│ action bar  Session [Stopped]  Last host release sent   Ready. Engine: … │ 48 px
│                                             [Start]      [Emergency release]│
├──────────────────────────────────────────────────────────┬───────────────┤
│                                                          │ Details       │
│                     stage (#surface)                     │ (closed by    │
│                  full-bleed, fills the rest              │  default)     │
│                                                          │               │
├──────────────────────────────────────────────────────────┴───────────────┤
│ dock  [● Input paused] [Absolute|Relative] [Enable input] hint  [Quality▾]│ 52 px
│       [Ctrl+Alt+Del …] [Paste text…]   [Fit▾] [HUD] [♪] [Save diagnostics]│ 44 px *
└──────────────────────────────────────────────────────────────────────────┘
                                                  * feature hosts only (#extras)
```

Body markup (attributes abbreviated; existing ids keep their existing attributes unless stated):

```html
<body class="console" id="app" data-chrome="full">
  <header>
    <h1 class="identity"><svg class="mark" …/><span>Remote console</span></h1>
    <div class="pills">
      <div class="pill" id="pill-link" title="Connection between this app and the capture host">
        <span class="light" id="link" role="status">Connecting</span>
        <b id="rtt" aria-label="Round-trip time">—</b>
      </div>
      <div class="pill" id="pill-video" title="Video from the source display">
        <span class="light" id="video-state" role="status">Waiting</span>
      </div>
      <div class="pill" id="pill-control" role="status" title="Who controls the source display">
        <span id="role">Waiting</span><span id="control-state"></span>
      </div>
    </div>
    <button id="chrome-toggle" aria-pressed="false" title="Focus view: hide tools, keep status and STOP (C)">…<span>Focus</span></button>
    <button id="details-toggle" aria-expanded="false" aria-controls="details" title="Details (D)">…<span>Details</span></button>
    <button id="full" aria-label="Toggle fullscreen" aria-pressed="false" title="Fullscreen (F)">…<span>Fullscreen</span></button>
    <button id="help" aria-haspopup="dialog" aria-label="Connection and help">…<span>Connection</span></button>
    <button id="stop" disabled aria-keyshortcuts="Escape"
            title="Controller only. Release all input and stop the session now (Esc)">… STOP <span>· Release all</span></button>
  </header>
  <div id="error" role="alert" hidden></div>
  <section id="session-panel" aria-label="Session control" hidden>
    <div class="session-summary">
      <strong>Session</strong>
      <b id="session-state">Offline</b>
      <span id="release-state" role="status">Host release unknown</span>
      <span id="session-note" role="status"></span>
      <span id="session-error" role="alert"></span>
      <span id="action-reason" role="status"></span>
      <ul id="ready-list" aria-label="Ready check">
        <li id="ready-control"></li><li id="ready-video"></li>
        <li id="ready-release"></li><li id="ready-engine"></li>
      </ul>
    </div>
    <div class="session-controls">   <!-- exactly these six buttons, text only -->
      <button id="session-start" class="primary" disabled aria-describedby="action-reason">Start</button>
      <button id="session-pause" disabled aria-describedby="action-reason">Pause</button>
      <button id="session-resume" class="primary" disabled aria-describedby="action-reason">Resume</button>
      <button id="session-takeover" disabled aria-describedby="action-reason">Take manual control</button>
      <button id="session-stop" disabled aria-describedby="action-reason">Stop</button>
      <button id="session-emergency" disabled
              title="Stop the session, release all input and reset a fault. Acknowledged by the host.">Emergency release</button>
    </div>
  </section>
  <main>
    <div id="surface" tabindex="0" role="group" aria-label="Source display"
         aria-describedby="notice" aria-keyshortcuts="Enter Escape">
      <img id="screen" alt="Source display" draggable="false" hidden>
      <p id="placeholder">Connecting to the capture host…</p>
      <div id="hud" hidden></div>
      <strong id="alert-chip" role="alert" hidden></strong>
    </div>
    <aside id="details" aria-label="Details" hidden>…see 3.7…</aside>
  </main>
  <div class="dock">
    <div class="manual" role="group" aria-label="Manual input">
      <b id="input-state" class="light">Input paused</b>
      <div class="switch" role="group" aria-label="Pointer mode">
        <button id="abs" aria-pressed="true"
                title="Absolute: the pointer on the source display follows your pointer over the video.">Absolute</button>
        <button id="rel" aria-pressed="false"
                title="Relative: your pointer is locked to the video and only movement is sent. Esc releases it.">Relative</button>
      </div>
      <button id="retry" hidden>Reconnect</button>
      <button id="arm" class="arm" disabled aria-describedby="manual-reason">Enable input</button>
      <span id="manual-reason"></span>
      <span id="notice" role="status">Waiting for a connection.</span>
    </div>
    <div class="view" role="group" aria-label="Video">
      <label for="quality">Quality</label>
      <select id="quality" title="Lower presets use less data on slow links.">…five options, see 3.6…</select>
    </div>
    <div id="extras" hidden>
      <div id="combo-bar" role="group" aria-label="Special keys" hidden></div>
      <button id="paste-open" aria-haspopup="dialog" hidden>Paste text…</button>
      <button id="paste-cancel" hidden>Cancel</button>
      <span id="extras-status" role="status"></span>
      <div id="display-tools" hidden>
        <select id="view-mode" aria-label="Viewport" title="Fill crops the image. The absolute pointer cannot reach cropped margins.">…</select>
        <span id="view-warn" hidden>Fill crops the edges. The absolute pointer cannot reach cropped areas.</span>
        <button id="hud-toggle" aria-pressed="false" title="On-video status (H)">HUD</button>
        <label><input type="checkbox" id="alert-sound"> Alert sound</label>
      </div>
      <button id="diag-export" hidden>Save diagnostics</button>
    </div>
  </div>
  <dialog id="guide" …>…see 3.9…</dialog>
  <dialog id="paste" …>…unchanged…</dialog>
</body>
```

The old `<footer>` is removed; its six counters move into `#details`. The old `.strip` and `.tools` rows merge into `.dock`.

Sizing rules:

```css
.console { height: 100dvh; display: flex; flex-direction: column }
header   { flex: none; min-height: 48px; padding: 6px var(--pad); display: flex; flex-wrap: wrap; gap: var(--gap) }
#session-panel { flex: none; min-height: 48px; padding: 6px var(--pad); display: flex; flex-wrap: wrap; gap: var(--gap) }
main     { flex: 1 1 auto; min-height: 180px; display: grid; grid-template-columns: minmax(0, 1fr) auto; padding: 0 }
#surface { min-width: 0; min-height: 0; contain: layout paint; border-radius: 0; … }
.dock    { flex: none; padding: 7px var(--pad); display: flex; flex-wrap: wrap; gap: 6px var(--gap) }
.dock    { min-height: 52px }
#quality { max-width: 24ch }          /* long option labels show in the list, not in the closed control */
#notice  { flex: 1 1 12ch; min-width: 0 }
```

Hard layout invariants (each has a test in [6.2](#62-new-tests)):

| # | Invariant | Reason |
| --- | --- | --- |
| **L-1** | At 1280×800 on a host without session and extras, `header + .dock` is **90–110 px** tall (design 48 + 52 = 100) and `main` has **no horizontal padding**. Stage is then 1280×700; a 16:9 fit is 1244 px wide, 36 px narrower than the box. | `audit.py:180` requires more than 10 px of pillarbox. The **lower** bound is the frozen requirement and is guaranteed by the explicit `min-height` of the top bar (48 px) and of the dock row (52 px): no font or wrap can make the bars shorter. The upper bound is this design's own budget; a wrapped row would only add pillarbox. |
| **L-2** | The stage always fills the remaining height. No `aspect-ratio`, no `max-height`, no portrait-specific stage height. | `audit.py:183` requires more than 10 px of letterbox at 600×820. |
| **L-3** | The console page has no `position: fixed` or `sticky` element. Every descendant of `#surface` has `pointer-events: none`. | Electron E2E checks `elementFromPoint` at the centers of `#arm`, `#surface`, `#session-start`; `mousemove` requires `event.target === surface` (`web/app.js:797`). |
| **L-4** | `#stop` and `#full` are inside `<header>`, which no mode hides. | Issue #2 §4 A; `audit.py:137-140`. |
| **L-5** | No horizontal overflow from 320 px upward in every session state and chrome mode. | `audit.py:126`, `browser_extras.py:161`. |

Stage gain, *estimate*: today's chrome at 1280×800 on a feature host is roughly 350 px (header, session panel, strip, tools, extras, footer in `web/style.css`), leaving a stage near 450 px tall. The new default leaves about 608 px (48 + 48 + 52 + 44 of chrome), and focus view about 720 px. Test B-4 asserts the new numbers; it does not assert the old ones.

### 3.3 Three status pills

Three concepts, always in this order, always visible, never mixed.

| Pill | Elements | Values | Color |
| --- | --- | --- | --- |
| **Connection** — this app ↔ capture host | `#link`, `#rtt` | `Connecting`, `Connected`, `Reconnecting`, `Disconnected`, `Pairing required`; RTT `N ms` while connected | accent when connected; caution while connecting or reconnecting; danger when disconnected or pairing required |
| **Video** — live, waiting or stale | `#video-state` | `Live`, `Waiting`, `Stale`, `Stalled`, `No video` | accent / caution / danger / caution / muted |
| **Control** — who drives the source display | `#role`, `#control-state` | role `Controller`, `Read-only`, `Offline`; then one summary | accent when input is live or a session runs; caution when blocked; muted otherwise |

`#app` carries `data-link`, `data-video`, `data-role`, `data-session`, `data-input`, `data-chrome`; all pill and bar styling keys off those attributes. Color is never the only signal: each state has distinct text.

```js
function videoState(m) {                     // m: the model of 3.12
  if (!m.connected) return {code: "off", text: "No video"};
  if (!m.videoReady) return {code: "waiting", text: "Waiting"};
  if (m.stale) return {code: "stale", text: "Stale"};
  if (m.hostView === false || m.videoBlocked) return {code: "stalled", text: "Stalled"};
  return {code: "live", text: "Live"};
}

function controlSummary(m) {
  if (!m.connected) return "";
  if (!m.controller) return "watching";
  const s = m.session?.state;
  if (s === "fault") return "Session fault";
  if (s === "starting") return "Session starting…";
  if (s === "running") return "Session running";
  if (s === "paused") return "Session paused";
  if (s === "stopping") return "Session stopping…";
  if (m.active) return "Input live";
  if (m.enabling) return "Enabling input…";
  if (m.release !== undefined && m.release !== "sent") return "Release unconfirmed";
  return "Input paused";
}
```

`#control-state` is rendered as ` · summary` with the separator in CSS (`#control-state:not(:empty)::before { content: " · " }`), so `#role` keeps its exact text.

`Live` is an honest label with a stated limit: it means the host reports a capture frame younger than two seconds, this tab has decoded a first frame, and (when the host reports it) the stream is progressing. It does not measure network transit delay. Details says so in words ([3.7](#37-details-panel-and-hud)).

**RTT on a WAN.** `#rtt` gets `data-level` from a pure function:

```js
function rttLevel(ms) { return !Number.isFinite(ms) ? "none" : ms < 150 ? "good" : ms < 400 ? "slow" : "poor"; }
```

`good` is plain, `slow` is caution-colored, `poor` is caution-colored with the pill title "High latency. The pointer will feel delayed. Try Low or Saver." The thresholds are operator-experience heuristics, not protocol values. `#rtt` has a fixed width (`min-width: 6ch; text-align: right; font-variant-numeric: tabular-nums; contain: content`) so a changing number never shifts the bar.

### 3.4 Action bar and Start flow

The action bar is the only place session commands live. It is visible whenever the host reports a session snapshot and hidden (`hidden` attribute) otherwise, which removes six permanently disabled buttons from manual-only hosts.

State chip: `#session-state` keeps the capitalized state word and `data-state`. Release status sits next to it as its own labeled chip (`#release-state`, `data-release` = `sent | pending | failed | unknown`): calm with a check mark for `sent`, caution for `pending` and `unknown`, danger for `failed`. Engine state and host release are thus two separate, plainly labeled facts.

Buttons shown per state (CSS on `#session-panel[data-state]`; hidden buttons keep their `disabled` logic):

| Session state | Shown, left to right | Primary | `#action-reason` when nothing blocks |
| --- | --- | --- | --- |
| `idle`, `stopped` | Start · Emergency release | **Start** (solid accent) | "Ready. Start runs the host's configured session (engine: *mode*)." — the engine clause appears only when `modes.engine` is reported |
| `starting` | Start (disabled, busy) · Emergency release | — | "Starting the host session…" |
| `running` | Pause · Stop · Emergency release | Pause | "Manual input is blocked while the session runs." |
| `paused` | Resume · Take manual control · Stop · Emergency release | **Resume** | "Resume continues the session. Take manual control ends it." |
| `stopping` | Stop (disabled, busy) · Emergency release | — | "Stopping. Waiting for the host to release input…" |
| `fault` | Emergency release (solid danger) | Emergency release | "Session fault: *cause*. Check the capture host, then use Emergency release to reset." — *cause* is the existing `sessionReasons` text |
| viewer, any state | none (`.session-controls` not displayed) | — | "Read-only. Another tab has control." |

Emergency release is always the right-most button, separated by a wider gap, danger-outlined, never behind a confirmation, and visible to a controller in every state and every chrome mode. Stop keeps the existing two-step interaction: first click turns it into `Confirm stop` for five seconds.

**Disabled reasons.** One pure function per gated action. The `disabled` property keeps today's boolean expression verbatim (plus `hostView === false` for Start and Resume); the reason function supplies the words. Test U-1 enumerates the whole input space and asserts `reason !== null` is **equal** to the legacy boolean, so text and state can never disagree.

```js
function startReason(m) {                    // null means "allowed"
  if (!m.connected) return "offline";
  if (!m.controller) return "viewer";
  if (!m.session) return "no_session";
  if (m.waiting || m.session.pending) return "pending";
  if (m.releasing) return "release_pending";
  if (!["idle", "stopped"].includes(m.session.state)) return "session_" + m.session.state;
  if (m.release !== undefined && m.release !== "sent") return "release_" + m.release;
  if (!m.videoReady) return "no_video";
  if (m.stale) return "stale_video";
  if (m.hostView === false) return "stream_stalled";
  if (m.active || m.locking || m.enabling) return "input_live";
  return null;
}

function resumeReason(m) {
  if (!m.connected) return "offline";
  if (!m.controller) return "viewer";
  if (!m.session) return "no_session";
  if (m.waiting || m.session.pending) return "pending";
  if (m.releasing) return "release_pending";
  if (m.session.state !== "paused") return "session_" + m.session.state;
  if (!m.videoReady) return "no_video";
  if (m.stale) return "stale_video";
  if (m.hostView === false) return "stream_stalled";
  return null;
}
```

| Code | Text in `#action-reason` and in the button's `title` |
| --- | --- |
| `offline` | Not connected to the capture host. |
| `viewer` | Read-only. Another tab has control. |
| `pending` | Waiting for the host to confirm the last command… |
| `release_pending` | Waiting for the host to confirm input release… |
| `release_failed` | Host release failed. Check the HID bridge before continuing. |
| `release_unknown` | Host release is not confirmed yet. |
| `no_video` | Waiting for live video. |
| `stale_video` | Video is stale. Waiting for fresh frames. |
| `stream_stalled` | The host sees no progress on this video stream yet. |
| `input_live` | Pause manual input before starting a session. |
| `session_fault` | Session fault. Use Emergency release to reset. |

Pause, Stop and Take manual control are disabled only by `pending`, `release_pending` or (takeover) an unconfirmed release; they reuse the same texts. Every visible disabled button carries its reason in `title`, and all gated buttons point at `#action-reason` with `aria-describedby`, so the reason is exposed as text, not color.

**Ready check (P1).** `#ready-list` shows four items while the state is `idle` or `stopped`, at widths ≥ 1100 px, outside focus view. Each item changes its **text** and `data-ok`:

| Item | ok | not ok |
| --- | --- | --- |
| `#ready-control` | Controller | Not controller |
| `#ready-video` | Live video | No live video |
| `#ready-release` | Release confirmed | Release unconfirmed |
| `#ready-engine` | Engine: *mode* | Engine: not reported (`data-ok="na"`, neutral) |

It uses only fields the host already sends. The engine item is informational; it is never red and never blocks Start, because the host keeps final admission authority and no engine health check exists.

### 3.5 Manual input bar

Manual input is a separate, deliberate step in a separate place: the action bar is above the stage, the manual group is below it. Read left to right it is *state → pointer mode → enable*.

```js
function manualState(m) {
  if (!m.connected) return {code: "offline", text: "Not connected"};
  if (!m.controller) return {code: "viewer", text: "Watching only"};
  const s = m.session?.state;
  if (s === "fault") return {code: "blocked", text: "Blocked: session fault"};
  if (s && !["idle", "stopped"].includes(s)) return {code: "session", text: "Unavailable during session"};
  if (m.releasing || (m.release !== undefined && m.release !== "sent")) {
    return {code: "release", text: "Blocked: release unconfirmed"};
  }
  if (m.waiting || m.session?.pending) return {code: "pending", text: "Waiting for the host…"};
  if (m.enabling) return {code: "enabling", text: "Enabling input…"};
  if (m.active) return {code: "live", text: "Input live"};
  return {code: "paused", text: "Input paused"};
}
```

The order mirrors today's expression (`web/app.js:191-192`): blocked first, then enabling, then live, then paused. `Input live`, `Input paused` and `Enabling input…` are today's exact strings and appear in exactly today's conditions; only the former catch-all `Manual input off` is split into plain reasons. Test U-3 asserts that equivalence against `inputPolicy` over the whole input space.

| Element | Behavior |
| --- | --- |
| `#input-state` | Text from `manualState`. `Input live` is accent with a filled dot; `release` and `blocked` are caution or danger, visibly different from an ordinary `Input paused`. |
| `#surface.active` | Unchanged 2 px accent outline and crosshair. It is the second, on-video signal that input is live. |
| `#abs` / `#rel` | Chosen **before** enabling; disabled exactly as today. Switching mode while paused writes a one-line explanation to `#notice` (the two `title` strings in 3.2), unless a release request is in flight. |
| `#arm` | Labels unchanged: `Enable input`, `Lock pointer`, `Pause input`. Styled as an accent **outline** button (`.arm`), deliberately unlike the solid Start. `disabled` keeps `!ready() \|\| locking \|\| enabling`. |
| `#manual-reason` | Why `#arm` is disabled, when it is visible and disabled: `no_video` → "Waiting for live video."; `stale_video` → "Video is stale."; host `blocked_reason` `view_unavailable` → "The host sees no progress on this video stream."; `capture_unavailable` → "Capture is unavailable on the host."; `session` → "Stop the session first, or pause it and take manual control."; `release` → "Input stays blocked until the host confirms release." Empty otherwise. |
| `#notice` | Existing transient messages, unchanged strings. |
| `#retry` | Shown as today when this tab is not the connected controller. Label: `Reconnect` when disconnected, `Reconnect for control` for a viewer, `Pair again` when pairing ended. |
| Held counts | `#keys`, `#buttons` live in Details. They are still written synchronously on every edge. |

For a viewer the pointer switch, `#arm` and `#manual-reason` are not displayed; the group shows `Watching only` and `#retry`. A viewer therefore sees no enabled control action anywhere: session buttons are not displayed, `#stop` is disabled with its "Controller only" title, manual controls are absent. Test B-3 asserts this by enumerating visible enabled buttons.

On touch-only devices (`@media (pointer: coarse) and (hover: none)`) a static line appears in the manual group: "Touch screens can watch and use STOP. Keyboard and pointer control need a hardware keyboard and mouse." Nothing is disabled on that basis; the note is CSS-only.

### 3.6 Stage, view modes, overlays, fullscreen and focus view

**Proportion.** `#screen` keeps `object-fit: contain` in an absolutely positioned box, and `hud.js` keeps `viewBox()` for the scaled modes. The image is never stretched.

| Mode (`#view-mode`) | Behavior | Label |
| --- | --- | --- |
| `fit` (default) | Whole picture, bars where the aspect differs. | Fit |
| `actual` | One image pixel per CSS pixel, shrunk only if the stage is smaller; never enlarged. | 1:1 |
| `fill` | Covers the stage and crops the overflow. | Fill |

Fill keeps the existing `title` warning and additionally shows `#view-warn` in caution color while selected. `hud.js` toggles it inside its existing `resize()` (`warn.hidden = mode.value !== "fill"`), keeping `mode.onchange` and `toggle.onclick` as **property** handlers because `bridge.js` tests for them (`web/bridge.js:22,30`).

**Quality presets.** Values, order of query parameters and the default are frozen. Only labels change, and they describe the WAN trade-off:

| value | Option label |
| --- | --- |
| `saver` | Saver — least data · 640 px · 8 fps |
| `low` | Low — slow or high-latency links · 854 px · 12 fps |
| `medium` (selected) | Medium — balanced · 1280 px · 20 fps |
| `sharp` | Sharp — crisp text, fewer frames · 1920 px · 12 fps |
| `high` | High — fast links · 1920 px · 25 fps |

Options are listed from least to most data. That ordering is a qualitative reading of the preset parameters; the spec makes no bitrate claim, because JPEG size depends on content. No automatic switching is added (deferred by Issue #2); hints in Details are advisory.

**Stage overlay.** `#placeholder` becomes the single plain-language stage note. It is a paragraph with `pointer-events: none`, no `tabindex`, no dialog semantics; it cannot take or trap focus and it sits inside the stage, so it can never cover the top bar or the action bar.

```js
function stageNote(m) {
  if (m.link === "pairing_required") return "Pairing ended. Pair this device again.";
  if (m.link === "disconnected") return "Disconnected. Select Reconnect to continue.";
  if (m.link === "reconnecting") return "Connection lost. Reconnecting…";
  if (!m.connected) return "Connecting to the capture host…";
  if (!m.videoReady) return m.videoRetry ? "Video unavailable. Retrying…" : "Waiting for video…";
  if (m.stale) return "Video is not updating. Input is paused.";
  if (m.hostView === false || m.videoBlocked) return "The video stream has stalled.";
  return "";
}
```

While a decoded frame is on screen but stale or stalled, `#surface` gets the class `frozen`: `#surface.frozen #screen { filter: grayscale(.7) brightness(.55) }`. A frozen picture must look frozen; the last frame is never presented as live. On a feature host `hud.js` additionally shows `#alert-chip` (`STALE VIDEO`, `OFFLINE`, `FAULT`, `role="alert"`) and the colored inset ring; both remain. `#placeholder` is centered when no frame is shown and anchored bottom-center when it overlays a frozen frame, so it never sits on the chip (top-right) or the HUD (top-left).

**Fullscreen.** `#full` keeps `document.documentElement.requestFullscreen()`. In fullscreen the stage is edge to edge: no outer padding, no radius, no shadow.

**Focus view.** `#chrome-toggle` sets `data-chrome="min"`:

| Kept | Hidden |
| --- | --- |
| Top bar at 40 px: three pills, Focus, Fullscreen, Connection, **STOP** | Identity text, Details button and panel |
| Action bar at 40 px: state chip, release chip, state buttons including **Emergency release** | `#session-note`, `#action-reason`, `#ready-list` |
| Stage | Dock (manual input, quality, extras) |

The chrome stays a bar and does **not** float over the video: a floating control would take pointer events away from part of the source display, and absolute pointer input could then not reach that area.

Focus view is only ever *entered* by the operator (button or the `C` shortcut while paused). It is *left* automatically, and the preference reset to `full`, whenever attention is needed: `#error` becomes non-empty, the link leaves `connected`, the role changes, the session enters `fault`, or the video is stale or stalled. Entering focus view while input is live is impossible by construction: the button click moves focus off the stage, which releases input, and the shortcut works only while paused. With the dock hidden the operator re-enables input with `Enter` on the focused stage (existing behavior) or by leaving focus view.

### 3.7 Details panel and HUD

`#details-toggle` (and `D` while paused) opens `#details`. It is closed on every page load. At ≥ 1100 px it is a 300 px column to the right of the stage; below that it is a sheet under the stage with its own scroll and `max-height: 40dvh`. Opening it resizes the stage, which is safe: the button click moves focus off the stage and releases input first, and the shortcut only works while paused.

```html
<aside id="details" aria-label="Details" hidden>
  <section aria-label="Connection details">
    <h2>Connection</h2>
    <dl>
      <dt>Round trip</dt>        <dd id="d-rtt">—</dd>         <!-- "42 ms · worst 180 ms" -->
      <dt>Control link</dt>      <dd id="d-link">—</dd>
      <dt>Reconnects</dt>        <dd id="d-reconnects">0</dd>
    </dl>
  </section>
  <section aria-label="Video details">
    <h2>Video</h2>
    <dl>
      <dt>Capture rate</dt>      <dd id="capture">—</dd>
      <dt>Stream rate</dt>       <dd id="stream">—</dd>
      <dt>Frame age on host</dt> <dd id="age">—</dd>
      <dt>Resolution</dt>        <dd id="d-res">—</dd>         <!-- "1280 × 720 shown · source 1920 × 1080" -->
      <dt>Host sees this stream</dt><dd id="d-view">—</dd>     <!-- yes / no / not reported -->
    </dl>
    <p id="d-hint"></p>
    <p class="fine">Frame age is measured on the capture host. It does not include network transit or buffering delay.</p>
  </section>
  <section aria-label="Control details">
    <h2>Control</h2>
    <dl>
      <dt>Keys held here</dt>    <dd id="keys">0</dd>
      <dt>Buttons held here</dt> <dd id="buttons">0</dd>
      <dt>Held on host</dt>      <dd id="d-held">—</dd>        <!-- "0 keys · 0 buttons" -->
      <dt>State sequence</dt>    <dd id="session-seq"></dd>
      <dt>Host modes</dt>        <dd id="host-modes"></dd>
    </dl>
  </section>
  <section id="d-recent" aria-label="Recent changes" hidden>
    <h2>Recent changes</h2>
    <ol id="timeline"><li></li><li></li><li></li><li></li><li></li><li></li></ol>
  </section>
  <section aria-label="Next step"><h2>Next step</h2><p id="d-guide"></p></section>
  <p class="fine">Save diagnostics exports a redacted report: states and counters only, never codes, addresses, input or frames.</p>
</aside>
```

Write policy (this is the "skip hidden subtrees" optimization, bounded by the frozen tests):

| Group | Written |
| --- | --- |
| Legacy ids `#capture #stream #age #keys #buttons #session-seq #host-modes` | Always, diff-gated. Tests read them while the panel is closed. They are inside a `display: none` subtree then, so a write costs no style, layout or paint. |
| New slots `#d-rtt #d-link #d-reconnects #d-res #d-view #d-held #d-hint #d-guide` | Only while the panel is open, plus one full pass when it opens. |
| `#timeline` | By `diag.js`, only while open, only when the event list changed since the last paint. |

**Recent changes.** `diag.js` already keeps at most 50 events, each a `{t_ms, event}` pair whose `event` is one of 22 fixed tokens (`web/diag.js:4-11`). Details shows the **six most recent**, newest first, as `HH:MM:SS label`. The label comes from a closed map, so the list is redacted by construction: no host text, no input, no addresses can appear.

| Token | Label | Token | Label |
| --- | --- | --- | --- |
| `link_connecting` | Connecting | `session_idle` | Session idle |
| `link_connected` | Connected | `session_starting` | Session starting |
| `link_reconnecting` | Connection lost, reconnecting | `session_running` | Session running |
| `link_disconnected` | Disconnected | `session_paused` | Session paused |
| `link_pairing_required` | Pairing ended | `session_stopping` | Session stopping |
| `role_controller` | This tab has control | `session_stopped` | Session stopped |
| `role_viewer` | This tab is read-only | `session_fault` | Session fault |
| `release_unknown` | Host release unknown | `alert_none` | Alert cleared |
| `release_pending` | Host release pending | `alert_offline` | Alert: offline |
| `release_sent` | Host release sent | `alert_stale` | Alert: stale video |
| `release_failed` | Host release failed | `alert_fault` | Alert: fault |

The clock time is derived at paint time as `Date.now() − (performance.now() − t_ms)` and is static text; nothing ticks. The stored events and the exported snapshot are unchanged. `diag.js` clears the `hidden` attribute of `#d-recent` when it mounts, so a host without the optional assets shows no empty section. `ConsoleDiag`'s exports stay `{snapshot, filter}`.

**Next step (fault guidance).** One sentence, chosen in this order:

| Condition | `#d-guide` |
| --- | --- |
| Pairing ended | Pair this device again with the code from the host operator. |
| Not connected | The app retries on its own. Nothing is replayed after reconnecting and input stays paused. |
| Read-only | Another tab controls the host. Reconnect when it disconnects. |
| Session fault | *cause*. Check the capture host. When it is safe, use Emergency release to reset. |
| Release failed | The host could not confirm releasing input. Check the HID bridge at the capture host. Start and manual input stay blocked. |
| Release pending or unknown | Waiting for the host to confirm release. Start and manual input stay blocked until it does. |
| Video stale or stalled | Video is not updating. Check the capture host and the link. Enable input again once the picture moves. |
| Otherwise | No action needed. |

**WAN hints.** Three pure functions feed `#d-link`, `#d-hint`, the RTT pill and one HUD line. They are advisory; nothing switches automatically.

```js
function rttLevel(ms) { /* 3.3 */ }

// samples: up to the last 10 round-trip values. deadmanMs: host value from /api/state, default 800.
function linkHealth(samples, deadmanMs) {
  if (samples.length < 3) return "unknown";
  return Math.max(...samples) >= .75 * deadmanMs ? "unsteady" : "steady";
}

// One call per state message. `slow` counts consecutive slow samples and is kept by the caller.
function transitSlow(streamFps, captureFps, presetFps) {
  const expected = Math.min(presetFps, captureFps > 0 ? captureFps : presetFps);
  return streamFps > 0 && streamFps < .7 * expected;
}
```

| Signal | Text |
| --- | --- |
| `linkHealth` `steady` | Steady |
| `linkHealth` `unsteady` | Unsteady. If no heartbeat reaches the host for *deadman* s, the host releases input and stops a running session. |
| three consecutive `transitSlow` | The stream delivers *x* of *y* frames per second. The link or the host encoder is the limit. Try Low or Saver. |
| `rttLevel` `poor` | Round trip is high. Pointer and video will lag. Try Low or Saver. |

The `unsteady` sentence describes existing host behavior (`server/relay.py:105-117`, `306-308`): the controller deadline revokes the controller and calls `interrupt_and_release`. The stream-rate signal is the host's own send rate for this stream (`Stream.frame_sent`, `server/app.py:40-45`), which falls when the connection applies back-pressure. It cannot see delay buffered beyond the host's socket, which is why the fixed "frame age" sentence stays in the panel. `ConsoleCore.state()` gains one closed-token object, `wan: {rtt, link, transit}`, so `hud.js` can show the line; `bridge.status()` does not forward it.

**HUD.** `hud.js` builds its nodes **once** in `mount()` and afterwards only assigns changed values:

```
<text line1>                      "Controller · running → pause · off"
"\nHost release " <b data-release>sent</b>
"\n" <b>capture</b> " " <b>manual</b> " " <b>engine</b>
<text metrics>                    "\nCapture 24.0 fps · Stream 19.8 fps\nFrame age 12 ms · RTT 42 ms\nKeys 0 · Buttons 0"
<text hint>                       "" or "\nLink unsteady · stream slow"
```

Each slot has a last-value entry; `update()` writes a slot only when its string differs. The words `Controller`/`Read-only`/`Offline`, `Capture` and the `data-release` element are preserved for `browser_extras.py:176-181`. The 500 ms interval stays because it drives the ten-second "waiting" alarm; while the HUD is hidden it returns before touching any slot, as it does today.

### 3.8 Display shortcuts

Active **only while input is paused**, so a key meant for the source display can never be eaten and a display key can never be forwarded.

| Key | Action | Same as |
| --- | --- | --- |
| `F` | Fullscreen on/off | `#full` |
| `D` | Details open/closed | `#details-toggle` |
| `H` | HUD on/off (feature hosts) | `#hud-toggle` |
| `V` | Next viewport mode (feature hosts) | `#view-mode` |
| `Q` | Next quality preset | `#quality` |
| `C` | Focus view on/off | `#chrome-toggle` |

```js
function displayShortcut(event, live) {          // returns an action name or null
  if (live || event.repeat || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return null;
  if (typeof event.key !== "string" || event.key.length !== 1) return null;
  return {f: "fullscreen", d: "details", h: "hud", v: "view", q: "quality", c: "chrome"}[event.key.toLowerCase()] ?? null;
}
```

Rules:

- `live` is `active || locking || Boolean(enableTimer) || Boolean(typingGrant) || Boolean(sequencing)`.
- Ignored when `event.target?.closest?.("input, textarea, select, dialog, [contenteditable]")` matches or `guide.open` is true.
- Implemented **inside the existing** `window` `keydown` handler, after the Escape branch and before `if (event.target !== surface) return;`. No second `keydown` listener.
- The letters avoid every key the existing suites press while paused (`a`, `b`, `Enter`, `Tab`, `Escape`). The Electron accelerators all need Ctrl+Shift or F11 (`desktop/main.js:216-233`), so they do not collide; in compact watch mode the app already blocks page keys.
- Hints appear only in button `title` attributes and in the help dialog. Nothing is added to the persistent view.
- Each action calls the same code path as its button, so `release()` side effects and view-mode handling are identical.

### 3.9 Pairing page and connection dialog

**Pairing page.** Short, keyboard-first, and explicit about where the code comes from.

```html
<main class="card">
  <div class="identity"><svg class="mark" …/> Remote console</div>
  <h1>Pair this device</h1>
  <p>Enter the pairing code from the person operating the capture host.</p>
  <form id="pair" method="post" action="/api/pair" autocomplete="off">
    <label for="code">Pairing code</label>
    <input type="password" autocomplete="off" id="code" required maxlength="64" autofocus
           autocapitalize="off" spellcheck="false" aria-describedby="pair-error">
    <p id="pair-error" role="alert"></p>
    <button class="primary" type="submit">Pair and connect <svg aria-hidden="true" …/></button>
    <p id="pair-status" aria-live="polite"></p>
  </form>
  <details class="more">
    <summary>Where does the code come from?</summary>
    <p>The capture host shows it to its operator. Ask them to read it to you over a channel you trust.
       The code is typed here only. It is never put in a link, and this page does not store it.</p>
  </details>
  <noscript>Enable JavaScript to pair.</noscript>
</main>
```

- `#pair-error` stays the first and only `role="alert"`; `#pair-status` deliberately uses `aria-live` without a role so the frozen `[role="alert"]` lookup still finds the error.
- The form keeps exactly one button; `<summary>` is not a button element.
- While the request is in flight `#pair-status` reads "Contacting the capture host…" and the button is disabled (as today). On a distant link this replaces several seconds of silence. The 8 s timeout and the three error strings are unchanged.
- `autofocus` puts the caret in the field; Enter submits.

**Connection dialog (`#guide`).** Title "Connection". Three actions, each with its consequence in one line, in increasing severity:

| Button | Line under it |
| --- | --- |
| `#reconnect` — Reconnect | Opens a fresh connection. Nothing is replayed and input stays paused. |
| `#disconnect` — Disconnect | Closes this tab's connection and releases input. Pairing is kept. |
| `#logout` — Sign out | Ends pairing for this browser, including other tabs. You will need the code again. |

`#reconnect` is new: `guide.close(); connect();`. `connect()` already releases, drops and starts clean (`web/app.js:680-684`). `#disconnect` and `#logout` keep their ids, handlers and immediate visibility.

Help text below the actions, rewritten for an operator, five short blocks: *Watch and control* (enable input, Esc releases, Tab leaves the stage), *Session* (Start runs the host's configured session; Pause, Resume, Take manual control, Stop twice, Emergency release), *One controller* (others watch), *Slow or distant links* (lower the preset first; a silent control link makes the host release input and stop a running session by itself; reconnect and enable again), *Shortcuts while input is paused* (the table in 3.8).

**Connection states and the one next step.**

| State | Shown as | Next step |
| --- | --- | --- |
| Connecting | Connection pill caution; stage note | — |
| Reconnecting | Pill caution; stage note; `#notice` "Connection lost. Retrying in N s." | `#retry` Reconnect (retries now) |
| Disconnected | Pill danger; stage note | `#retry` Reconnect |
| Pairing ended | Pill danger; `#error` | `#retry` Pair again |
| Read-only | Control pill; `#notice` | `#retry` Reconnect for control |
| Host released on a silent link | `#notice` after the reconnect: "The host released input after a gap in the control link. Enable input again when the link is steady." | `#arm` |

The last row is new and matters on a WAN. Today a `released` message with `reason: "deadman"` is followed by the socket closing, and the explanation is overwritten by the reconnect notice. The client now remembers that reason across the reconnect (one boolean, cleared by the next successful `activate()`), shows the sentence instead of the generic hint, and counts it in Details under *Reconnects*. Nothing is re-enabled automatically.

### 3.10 Responsive rules

| Condition | Rules |
| --- | --- |
| width ≥ 1100 px | Details is a right column (300 px, 320 px from 1400 px). `#ready-list` visible in idle/stopped. Top bar and first dock row are single rows of fixed height (L-1). |
| 921–1099 px | Details becomes a sheet under the stage. `#ready-list` hidden; the reason line remains. Identity text hidden. |
| < 1400 px | Focus, Details, Fullscreen and Connection show icons only; their `aria-label` and `title` remain. This keeps the top bar on one row at 1280 px whatever the font metrics. |
| ≤ 920 px | STOP shows `STOP` without "· Release all". |
| ≤ 720 px | Pills wrap to a second top-bar row. Session buttons stretch to equal width. Dock groups stack; the quality select spans the row. |
| ≤ 380 px | Identity mark only. Pointer switch keeps both buttons, shorter padding. |
| height ≤ 560 px and width ≥ 721 px | Compact controls: `--ctl: var(--ctl-compact)`; bar padding 3 px. |
| `pointer: coarse` | `--ctl: var(--ctl-touch)`. STOP and Emergency release at least 96 × 48 px. Touch note in the manual group (3.5). |
| portrait | No special stage sizing (L-2). The picture is centered with bars; panels are collapsible through Details and focus view. |
| `:fullscreen` | Stage edge to edge. Focus view available. |
| inside the operator app (`window.operatorShell?.version === 1`) | `#app[data-shell="desktop"]`: identity hidden and top bar at 40 px, because the app's own strip sits directly above. Pills stay: the page must remain usable when the strip is hidden in fullscreen. |

At any size the page may scroll vertically when the wrapped bars and the 180 px minimum stage exceed the viewport; it never scrolls horizontally (L-5). STOP is in the first row of the document and `Esc` works from anywhere.

### 3.11 Accessibility and motion

| Concern | Decision |
| --- | --- |
| Alerts (`role="alert"`) | Only actionable faults: `#error`, `#session-error`, `#alert-chip`, `#logout-error`, `#pair-error`. |
| Polite status (`role="status"`) | `#link`, `#video-state`, `#pill-control`, `#release-state`, `#session-note`, `#action-reason`, `#notice`, `#extras-status`. |
| No live region | `#rtt`, all Details values, `#session-state` and `#input-state` (their changes are already announced through the Control pill), the HUD. |
| Re-announcement | Every text write is diff-gated ([5.1](#51-web-console) W-2), so an unchanged status is never rewritten and never re-read by a screen reader. Today each 2 Hz state message reassigns several status texts. |
| Disabled reasons | `title` on each disabled button plus `aria-describedby` to the reason line. |
| Not color alone | Every state has its own words; check marks and warning glyphs accompany color. |
| Focus | Visible 3 px ring on every control. DOM order equals visual order: top bar → banner → action bar → stage → Details → dock. Overlays are not focusable. The only modal surfaces are the two existing `<dialog>` elements. |
| Toggle state | `aria-pressed` on `#chrome-toggle`, `#full`, `#abs`, `#rel`, `#hud-toggle`; `aria-expanded` on `#details-toggle`. |
| Motion | Only `opacity` and `transform` transitions, 120 ms. `@media (prefers-reduced-motion: reduce)` sets `transition: none; animation: none` globally. The busy indicator on Start/Stop is a static "…" in that mode. |
| Contrast | Text tokens on their backgrounds are unchanged from today's palette; disabled controls rely on `opacity` as before. |

### 3.12 Rendering architecture in `app.js`

All visible state flows through one model and four tiny write helpers. Nothing reads the DOM to decide what to write.

```js
const shown = new Map();                       // "id\nprop" → last value written
function put(id, prop, value) {                // property: textContent, disabled, hidden, title
  const key = id + "\n" + prop;
  if (shown.has(key) && shown.get(key) === value) return;
  shown.set(key, value);
  byId(id)[prop] = value;                      // raw value: numbers stay numbers
}
function mark(id, name, value) { /* same gate; byId(id).dataset[name] = value */ }
function flag(id, name, on)   { /* same gate; byId(id).classList.toggle(name, on) */ }
function aria(id, name, value){ /* same gate; byId(id).setAttribute(name, value) */ }

const model = () => ({
  link, connected, controller, relative,
  session: session && {state: session.state, pending: session.pending, last_error: session.last_error},
  waiting: waiting != null, releasing: Boolean(releaseTimer),
  release: releaseTimer ? "pending" : releaseStatus,        // undefined when the host does not report it
  videoReady, stale, hostView, videoBlocked: videoBlocked(), videoRetry: videoFailures > 0,
  blocked: manual?.blocked_reason ?? null,
  active, locking, enabling: Boolean(enableTimer),
  engine: modes?.engine ?? null
});
```

Rules:

| # | Rule |
| --- | --- |
| R-1 | A property is written **either always through a helper or never**. Mixed writers would desynchronize the cache. Properties owned by other modules (`#extras-status`, `#combo-bar`, `#hud`, `#alert-chip`, `#view-mode.value`, `#quality.value`, `#logout.disabled`) and anything on `#screen` are never cached. |
| R-2 | `controls()` remains the single choke point. Its existing assignments become `put`/`flag` calls with the **same expressions**; then it derives `videoState`, `controlSummary`, `manualState`, `startReason`, `resumeReason`, `stageNote` from `model()` and writes them. |
| R-3 | `counts()` keeps running synchronously at the end of `controls()` and on every key or button edge, and still calls `notify()`. |
| R-4 | Pure functions take the model, return codes or strings, and touch nothing. They are top-level declarations (G-3). |
| R-5 | New browser APIs are feature-tested at the call site (`typeof ResizeObserver === "function"`). |
| R-6 | Preferences (`chrome`, Details open, quality, pointer mode, view mode, HUD) are plain variables. Reload returns to defaults. |

## 4. Operator app (`desktop/`)

### 4.1 What must not change

The redesign is confined to `desktop/ui/shell.html`, `shell.css`, `shell.js`, plus four small edits in `desktop/main.js`, one in `desktop/src/reconnect.js` and one in `desktop/src/profiles.js` (listed in 4.6 and [5.2](#52-operator-app)). Everything below keeps its code and its behavior:

| Area | Kept exactly |
| --- | --- |
| Isolation | `security.preferences`, `verified`, `guard`, `sender`; one `BrowserWindow`; memory-only sessions per connection (`session.fromPartition(randomUUID(), {cache: false})`); `backgroundThrottling: false`; shell CSP. |
| IPC | The 19 channels, their directions and their closed schemas. |
| STOP | `press()`, `command("emergency_release")` with its 1000 ms limit, `stop.result`, `fallback()`, `outcome()`, every string in `desktop/src/stop.js`. |
| Fail-safe status | `monitor()` (status is `null` after 3000 ms without a valid publish), "Status unknown", "Close console view". |
| Focus safety | `blur()`, `lock()`, `suspend`, minimize and hide handling. |
| Compact watch mode | `setCompact()`, `watch()` with `Input.setIgnoreInputEvents`, the always-on-top retry, the key and mouse guards in `accelerators()`. |
| Tray, shortcut | Tray menu and tooltip; global `Control+Alt+Shift+Escape`; `F11` and the `Ctrl+Shift+M/D/V/Q/H` accelerators. |
| Older pages | The page adapter in `preload-console.js` and the `legacy` flag. |
| Geometry | The strip is **94 px** high. `layout()` positions the console view at `y = 94`, and the shell cannot report a different height without a new channel (G-6). |

### 4.2 Shell structure

```html
<body>
  <header>                                           <!-- height: 94px, unchanged -->
    <div class="row">
      <div class="pills">
        <div class="pill" id="pill-link"><span class="light" id="conn">Not connected</span></div>
        <div class="pill" id="pill-video"><span class="light" id="video">—</span></div>
        <div class="pill" id="pill-control"><b id="role">Not connected</b><span id="state"></span></div>
      </div>
      <span id="where"></span>
      <nav id="actions" hidden>
        <button id="export">Diagnostics</button>
        <button id="compact" title="Watch only · Ctrl+Shift+M">Compact</button>
        <button id="full" title="F11">Fullscreen</button>
        <button id="disconnect">Disconnect</button>
      </nav>
      <button id="stop" disabled>Not connected</button>
    </div>
    <div id="report" role="status"></div>
    <div id="detail"></div>
  </header>
  <main>
    <section class="intro">…</section>
    <div class="columns">
      <section>
        <h2>Capture hosts</h2>
        <div id="empty" hidden>…first-run guidance, text only…</div>
        <div id="hosts"></div>
        <article>…local demo, #demo-info, #demo…</article>
        <button id="retry" hidden>Reconnect</button>
        <p class="hint">STOP shortcut …</p>
      </section>
      <form autocomplete="off">…see 4.4…</form>
    </div>
    <p id="error" role="alert"></p>
  </main>
</body>
```

`shell.css` starts with the shared token block (3.1) and uses the same button, select, focus-ring, pill and badge rules as the console, so the two surfaces look like one product: same control height, same radius, same accent, caution and danger colors.

### 4.3 Host cards

One card per saved profile, **updated in place** and keyed by `profile.id` ([5.2](#52-operator-app) D-4).

```html
<article class="card" data-last="true">
  <div class="card-body">
    <strong class="card-name">Remote host</strong>
    <code class="card-origin">https://console.example.net</code>
    <p class="card-meta">
      <span class="badge">Named HTTPS tunnel / proxy</span>
      <span class="badge probe" data-probe="reachable">Reachable</span>
      <span class="badge" hidden>Last used</span>
    </p>
    <p class="card-defaults">Medium · Fit · Absolute · HUD off · On lock: Pause</p>
  </div>
  <div class="card-actions">
    <button class="primary">Connect</button><button>Edit</button><button>Delete</button>
  </div>
</article>
```

| Part | Content |
| --- | --- |
| Name | The nickname. |
| Origin | The stored origin, scheme included, so a loopback `http://` entry is visibly different from a remote `https://` one. |
| Transport badge | A label for the operator's own reference. It changes no network behavior (as `desktop/README.md` already states). |
| Probe badge | Live reachability, see 4.6. |
| Defaults | The non-secret presentation defaults already stored in the profile: quality, viewport, pointer, HUD, lock action. Separator is ` · `; never write a `word:word` literal (T-S3). |
| Connect | Primary. It is the **first `<button>` inside `.card-actions`**, and `#hosts` contains no other button before the first card, so `#hosts button:first-of-type` keeps resolving to the first host's Connect. |
| Edit | Loads the form, heading "Edit host", focus on the address (today's behavior). |
| Delete | Two steps like Stop: first click turns it into `Confirm delete` for four seconds. |

There is no "paired" badge and there cannot be one: every connection uses a fresh in-memory session, so no credential outlives a connection. The card and the first-run text say that the pairing code is entered each time. This is a security property, not a missing feature.

### 4.4 First run, empty state and the form — WAN first

The app assumes the capture host is somewhere else on the internet. Guidance, ordering and placeholders lead with remote HTTPS routes; loopback and LAN come last.

**Empty state** (`#empty`, shown when the profile list is empty; text only):

> **No saved hosts yet**
> 1. Ask the capture host's operator for its HTTPS address. A remote host is reached over an access-controlled route, such as a private VPN name or a named HTTPS tunnel with an identity check.
> 2. Add it on the right, then select **Connect**.
> 3. Type the pairing code the operator reads to you. It is entered on the console page each time and is never saved in a profile, a link or diagnostics.
>
> Using a temporary tunnel address for a short supervised demo? Choose **Open once**. To look around without a host, start the local demo.

**Form.**

| Field | Change |
| --- | --- |
| `#url` | Label "Host address (HTTPS)". Placeholder stays `https://console.example.net`. Hint: "The capture host's access-controlled HTTPS address. Plain HTTP is accepted for loopback only." |
| `#once` | "Open once without saving". Hint: "For a temporary supervised tunnel address. It is never saved." |
| `#nickname` | Placeholder "Remote host". |
| `#transport` | Options in this order, first one preselected for a new host: `tailscale` → "Tailscale HTTPS", `tunnel` → "Named HTTPS tunnel / proxy", `lan_https` → "LAN HTTPS", `local` → "Local loopback", `other` → "Other". |
| `#quality` | Same five values with the WAN labels of 3.6; `medium` stays first and default. Explicit `value` attributes replace today's bare options. |
| others | `#lock_action`, `#view`, `#pointer`, `#hud`, `#sound`, `#save`, reset: unchanged ids and values. |

`desktop/src/profiles.js`: `choices.transport` becomes `["other", "local", "lan_https", "tailscale", "tunnel"]`. Index 0 stays `other`, so one-time and programmatic profiles keep today's default; `tailscale` stays valid for stored profiles and for T-D1; `desktop/src/diagnostics.js` reads the same list, so the new value is exported as itself. The first transport label reuses the token the repository already stores; it is a network-route label, not a domain term. Caveat for `desktop/README.md`: a profile saved with `tunnel` is not accepted by an older build of the app.

Errors stay in `#error` with today's strings, including "Temporary tunnel addresses are not saved."

### 4.5 Connected strip

When a console view is open the strip shows the same three concepts as the console page, the host's name, and STOP.

| Element | Source (all from the existing `status:update` payload) | Text |
| --- | --- | --- |
| `#conn` | `status.link`, or no status | `Connected`, `Connecting`, `Reconnecting`, `Disconnected`, `Pairing required`; `No status` when `status` is `null` |
| `#video` | `status.video` | `Live` (`ready`), `Waiting`, `Stale`; `—` without status |
| `#role` | `label` | Shown verbatim when it is `Controller`, `Read-only`, `Status unknown`, `Pairing required` or `Not connected` (the E2E suite matches these exactly). The raw link tokens the main process sends for other links are shown as `Offline`. |
| `#state` | `status.session.state`, `status.input`, `status.release_status`, `legacy` | e.g. `Session running · Release sent`, `Input live · Release sent`, `… · Page adapter`. The substring `Page adapter` is preserved. |
| `#where` | Shell-local memory of what was opened | `nickname · host`. The shell already knows it: it initiated `connect:open`, `demo:start` or the retry. Cleared when `connect:state.open` turns false. No IPC change. |
| `#stop` | `stop:state` | Unchanged labels; solid danger, at least 118 px wide, right-most, never inside `#actions`. |
| `#report`, `#detail` | `stop:state` | Unchanged strings; one line each with `title` carrying the full text. |

Pill colors follow the console's rules. `#actions` stays hidden while the session is locked, as today. In the 780 px compact window pill names collapse to their state words and `#where` is hidden; STOP keeps its size.

Entering a host: the list is replaced by the console view and `#where` names the host. Leaving: **Disconnect** returns to the list and moves keyboard focus to that host's Connect button. Reconnect (`#retry`) stays a separate button on the list, and sign-out stays a console-page action, so the three verbs remain distinct in the app as well.

### 4.6 Reachability that tolerates a distant host

A probe is one credential-free `GET /` (`desktop/src/reconnect.js`). On a relayed or freshly woken route the TCP, TLS and HTTP exchanges can take several round trips of 300–500 ms each; today's 3 s limit and the unconditional "Checking…" repaint produce false "unreachable" flashes.

| Change | Detail |
| --- | --- |
| Timeout | `probe(session, origin, timeout = 8000)`. Card probes use the default. The in-session `health()` check passes `5000`. Options, return tokens and error mapping are unchanged, so T-D4 passes untouched. |
| Hysteresis | New pure function in `reconnect.js`, exported next to `probe` and `delay`: |

```js
// One failed probe is "retrying"; only a second consecutive failure is "unreachable".
function settle(previous = {fails: 0}, result) {
  if (result !== "unreachable") return {fails: 0, badge: result};        // reachable, tls_error, unexpected
  const fails = previous.fails + 1;
  return {fails, badge: fails >= 2 ? "unreachable" : "retrying"};
}
```

| Change | Detail |
| --- | --- |
| Cache in `profiles:probe` | Keeps one entry per profile id with the `settle` state. A `reachable`, `unreachable`, `tls_error` or `unexpected` result is reused for 30 s (today's value); a `retrying` result for 5 s. The handler still returns a plain string, now one of five tokens. |
| Shell | A card keeps its previous badge while a new probe runs; "Checking…" appears only before the first answer. On `retrying` the shell schedules one re-probe of that card after 5.2 s. Regular refresh stays at 30.5 s. |
| Labels | `reachable` → Reachable; `retrying` → No answer yet, retrying; `unreachable` → Unreachable; `tls_error` → Certificate problem; `unexpected` → Not a remote console. |

A certificate error is shown at once and is never softened: it is not a latency symptom.

Known WAN limit, to be documented and **not** changed: the app's STOP waits at most 1000 ms for the host's acknowledgement (`stop.result`, asserted by T-D3). On a link whose round trip approaches one second the app reports "Host release NOT confirmed" and closes the view. That is the intended fail-safe reading of a slow link.

## 5. Performance and resource optimizations

Every item states what the code does today (with the line it was read from), the exact change, the invariant that makes it safe, the effect to expect, and the test that measures it. Effects are stated as counts that follow from the code. No timing figure in this section was measured; where a number would need a profiler it is left to the named test.

Tiers: **M** mandatory, **R** recommended (do last, drop if any existing suite changes behavior), **D** deferred with reason.

### 5.1 Web console

**W-1 (M) — Pointer geometry without a layout query per move.**

*Today.* `position()` calls `image.getBoundingClientRect()` for every `mousemove` (`web/app.js:776-779, 798`). Chromium delivers `mousemove` aligned to frames, so that is once per displayed frame, typically 60–240 times a second, not the mouse's polling rate. When nothing dirtied layout the call is cheap. When something did (a status text rewritten by the 2 Hz state message, a banner appearing), the call forces a synchronous style and layout pass inside the input handler.

*Change.*

```js
let frameRect = null, rectAt = 0;
const staleRect = () => { frameRect = null; };
function position(event, fresh = false) {
  const now = performance.now();
  if (fresh || !frameRect || now - rectAt > 250) {
    frameRect = image.getBoundingClientRect();        // DOMRect is a snapshot, safe to keep
    rectAt = now;
  }
  return framePoint(frameRect, image.naturalWidth, image.naturalHeight, event, buttons.size > 0);
}
```

| Caller | Rectangle |
| --- | --- |
| `mousemove` | cached |
| `mousedown`, `mouseup`, `wheel` | **always fresh** (`position(event, true)`) |

`staleRect()` is called from: a `ResizeObserver` on `surface` and on the current `image` (re-observed after every `replaceWith`); `window` `resize` and `scroll` (new listener types, `{passive: true}`); the **existing** `fullscreenchange` handler; `startVideo()`; `image.onload`; `activate()`; a `change` listener on `#view-mode`; the Details and focus-view toggles.

*Why it is pixel-exact.* `framePoint` and its inputs are unchanged; only the moment the rectangle is read moves. Three independent guards bound any staleness: (1) every click, release and wheel step reads a fresh rectangle, so a button event can never use an old one; (2) `activate()` invalidates, so the first move of every live period is exact, which is what `browser_extras.py:164-171` observes after a view-mode change; (3) a 250 ms lifetime caps the effect of any layout shift no observer anticipated to a quarter second of hover motion.

*Kept semantics.* Each event is still evaluated individually, so "the last in-frame point wins and moves over the bars are ignored" is unchanged, as is the 50-moves-one-frame behavior.

*Effect.* Layout queries on the pointer path drop from one per move to at most four per second plus one per edge. The CPU saved is small; the gain is that pointer handling can no longer be stalled by a forced layout. *Tests:* U-8 (call count and fresh-on-edge), B-6 (count in Chromium over 300 moves).

**W-2 (M) — Diff-gated DOM writes.**

*Today.* `controls()` runs at least once per `state` message (via `updateManual`) and assigns `textContent` on `#release-state`, `#input-state`, `#arm`, then `counts()` assigns `#keys` and `#buttons`; `updateStats()` assigns `#capture`, `#stream`, `#age` (`web/app.js:182-208, 466-485`). Assigning `textContent` replaces the text node even when the string is identical. That is at least eight node replacements per message, sixteen a second while idle, each dirtying style and layout, and several of the targets are live regions.

*Change.* The `put`/`mark`/`flag`/`aria` helpers of [3.12](#312-rendering-architecture-in-appjs). Every assignment in `controls()`, `counts()`, `connection()`, `showSession()`, `updateStats()`, `notice()`, `error()`, `cancelStop()` and the `pong` branch goes through them.

*Invariants.* Raw values are assigned (the number `0` for `#keys`); the first write of every property always happens; writes stay synchronous; one writer per property (R-1).

*Effect.* An idle connected console performs no DOM mutation outside `#rtt` (at most one per second) and the hidden Details subtree. Unchanged status is never re-announced. *Tests:* U-5 (setter counts in the sandbox), B-6 (`MutationObserver` over five idle seconds).

**W-3 (M) — Do not render what is not shown.**

New Details slots are written only while the panel is open, with one full pass on opening; the timeline is repainted only when its event list changed (3.7). The legacy counters are the bounded exception: tests read them while hidden, so they are still written, into a `display: none` subtree where a write triggers no style, layout or paint. The HUD keeps its early return while hidden. *Test:* U-5, X-1, X-2.

**W-4 (M) — HUD slots instead of rebuilding.**

*Today.* While the HUD is visible, `update()` runs on every core notification and every 500 ms, and each run allocates four `<b>` elements and about twenty strings and swaps them in with `hud.replaceChildren(…)` (`web/hud.js:79-85`).

*Change.* Nodes are created once in `mount()`; `update()` compares each slot's string with its last value and assigns only on a difference (3.7). *Effect.* Zero allocations of DOM nodes after mount; zero writes when nothing changed. *Test:* X-1.

**W-5 (M) — Containment.**

```css
#surface { contain: layout paint }
.pill, #rtt, #input-state { contain: content }
#details { contain: content }
```

Layout or paint work inside the stage (HUD text, chip, stage note) cannot invalidate the bars, and a changing RTT figure cannot relayout the top bar. `#surface` already clips its content (`overflow: hidden`); its own outline and shadow are drawn by the element itself and are not clipped by its containment. *Optional, measure first:* `will-change: transform` on `#screen` to keep video frames on their own compositor layer. Adopt it only if the browser's layer inspection shows HUD or chip repaints on every frame; it costs one full-frame layer of memory.

**W-6 (M) — Stop cloning the summary on every snapshot.**

*Today.* `ConsoleCore.state()` runs `structuredClone(summary)` on every call (`web/app.js:977`). The HUD, diagnostics recorder and bridge each call it on every notification, and `notify()` fires on every socket message and on every `counts()`.

*Change.* `summary` is already a private structure: `connect()` builds it with `pick()` from freshly parsed JSON (`web/app.js:698-703`). Freeze it in place, recursively, with `Object.freeze` where it is assigned, and return that same object from `state()`. No clone is needed at all. Do **not** call `structuredClone` in `connect()`: the unit sandbox has no such global and `connect()` runs there, so the call would throw into the `catch` and every `logic.test.cjs` console test would fail. Consumers only read the object. *Effect.* Zero clones instead of many per second. *Test:* U-12.

### 5.2 Operator app

**D-1 (M) — Poll the cursor only when it can matter.**

*Today.* `refresh()` runs every 250 ms and always calls `screen.getCursorScreenPoint()` and `win.getContentBounds()` (`desktop/main.js:441-451`). The result is used only to decide whether to reveal the strip, and the strip can be hidden only when a console is open **and** the window is fullscreen.

*Change.*

```js
let idleTicks = 0;
function refresh() {
  if (quitting || win.isDestroyed()) return;
  if (!current) { if (++idleTicks % 4 === 0) render(); return; }        // D-5
  const fresh = current.monitor.read(), s = fresh.status, full = win.isFullScreen();
  if (fresh.leaveFullscreen && full) win.setFullScreen(false);
  if (full) {
    const atTop = screen.getCursorScreenPoint().y - win.getContentBounds().y;
    if (atTop >= 0 && atTop < 5) revealUntil = performance.now() + 2000;
  }
  const hide = full && s?.alert === "none" && !pendingStop && !notice && performance.now() >= revealUntil;
  if (hide !== stripHidden) { stripHidden = hide; layout(); }
  render();
}
```

`hide` is the same boolean as today for every input: with no console open it was already false. *Effect.* No native cursor or bounds query outside fullscreen sessions. *Test:* P-4 (truth table of the extracted predicate), E-4.

**D-2 (M) — Send IPC only when something changed.**

*Today.* `render()` sends four messages unconditionally (`desktop/main.js:78-86`). It is called four times a second by `refresh()` and, while connected, twice more by `received()` on the bridge's 500 ms publish. That is 16 messages a second with no host and 24 while connected, each serialized, delivered and handled by the shell even when nothing changed.

*Change.*

```js
const lastIpc = new Map();
function push(name, data, key = JSON.stringify(data)) {
  if (lastIpc.get(name) === key) return;
  lastIpc.set(name, key);
  send(name, data);
}
```

- `stop:state`, `connect:state`, `demo:state`: key is the payload itself.
- `status:update`: the payload is unchanged (closed schema), but the key is a projection of what the shell renders — `label, locked, shortcut, legacy, status.link, status.controller, status.session.state, status.session.pending, status.release_status, status.input, status.video, status.alert`. The publish counter `n` and the moving metrics are excluded, otherwise the gate would never close.
- `shell.on("did-finish-load", () => { lastIpc.clear(); render(); })`: a reloaded shell receives the full state at once.

The two pure pieces, the status key projection and the strip-reveal predicate of D-1, are exported from `desktop/src/status.js` so they can be unit-tested without Electron; `main.js` keeps the map and the `send` call. No served file and no channel table changes.

*Invariant.* The shell reads no field outside the key. Fail-safe timing is untouched: "Status unknown" is derived in the main process from `monitor().read()` and changes `label`, which is in the key. *Effect.* Zero IPC messages per second while nothing changes. *Tests:* P-3, E-4.

**D-3 (M) — Stop retrying a shortcut that is registered.**

*Today.* `setInterval(register, 5000)` runs forever (`desktop/main.js:485-490`). *Change.* Keep the timer handle; on success clear it and call `render()` so the "Global shortcut unavailable" warning disappears immediately. Retrying continues only while registration fails. A later loss of the accelerator is not detected today either; that does not change.

**D-4 (M) — Update host cards in place.**

*Today.* `show()` empties `#hosts` and rebuilds every card, then re-probes each one, on load, after each disconnect and every 30.5 s (`desktop/ui/shell.js:20-43, 107`). Focus inside the list is lost and every badge flashes "Checking…".

*Change.* `const cards = new Map()` from profile id to the card's nodes. `show(data)` creates missing cards, updates changed text through the existing `text()` helper, removes cards whose id is gone, and reorders only when the order differs. Probe results update one badge. *Effect.* A refresh with unchanged profiles performs zero DOM mutations; keyboard focus and hover survive. *Test:* E-2.

**D-5 (M) — Idle shell.** With no console open nothing in `render()` depends on time, so `refresh()` renders once a second instead of four times (the gate of D-2 then sends nothing). Fullscreen enter and leave handlers call `render()` directly.

### 5.3 Server

**S-1 — `view_ready`.** Two attribute reads and two comparisons per controller state message. No measurable cost.

**S-2 (D) — Reusing an encoded frame between viewers.**

`Capture.jpeg()` encodes per call (`server/capture.py:150-174`). Two viewers with the same width and quality therefore encode the same frame twice.

| Variant | Verdict |
| --- | --- |
| Join an encode that is **in flight** for the same `(seq, width, quality)` | **Rejected.** `test_cancelled_encodes_keep_both_slots_until_workers_finish` starts two `capture.jpeg(0, 320, 60)` calls and requires two concurrent `encode` calls and two jobs. Joining would produce one. |
| Reuse a **completed** payload: a loop-thread-only map for one frame sequence keyed by `(width, quality)`, looked up before a permit is taken under the same predicates (`seq > after`, `ready()`, `age() < 1000`), stored only by a non-cancelled waiter after its freshness check, cleared when the sequence advances, in `leave()` at zero viewers and in `stop()` | **Safe, and deferred.** It cannot change the barrier test (both calls start before either completes) and does not touch permits. It helps only when two streams ask for the same preset at the same time. The confirmed deployment is one remote operator, where the saving is zero, while the change adds retained encoded bytes and a memory statement in `SECURITY.md` ("latest frame and at most two submitted encodes") that would have to be amended. Revisit if a capture host shows encoder saturation with several same-preset viewers; it then ships alone, last, with its own test (two same-preset readers, one `encode` call per frame after the first completes) and the documentation change. |

No other server change is proposed. The relay loop, state cadence, stream pacing and write timeouts are safety or contract values (G-9).

### 5.4 WAN transit and socket hygiene

**W-10 (M) — Do not resend a pointer position the host already has.**

```js
let hostPoint = null;                      // last absolute point this tab told the host

// clearInput():  hostPoint = null;

// mousemove, absolute branch
const point = position(event);
if (!point) return;
if (!movement && hostPoint && point.x === hostPoint.x && point.y === hostPoint.y) return;
movement = {mode: "abs", ...point};

// mousemove, relative branch
if (!movement && !Math.round(event.movementX) && !Math.round(event.movementY)) return;

// flushMove()
if (pending.mode === "rel" && !pending.dx && !pending.dy) return;         // summed to nothing
lastMove = performance.now();
if (send({type: "mouse_move", ...pending}) && pending.mode === "abs") hostPoint = {x: pending.x, y: pending.y};

// mousedown / mouseup, after a successful send that carried a point
hostPoint = {x: point.x, y: point.y};      // the relay positions first (server/relay.py:262-263)
```

The rule is deliberately **handler-level**: a move is dropped only when it equals the last point the host was told *and nothing is queued*. If a different point is already queued, the new one replaces it and is sent, even when it equals `hostPoint`. `tests_browser/audit.py:208-224` depends on exactly that: `hover()` sends the stage center, then fifty synthetic moves sweep back to the same center inside one task and exactly one frame is expected. A comparison at flush time would send nothing.

`hostPoint` is cleared on every pause, release, blur, mode switch and drop (all pass through `clearInput()`), so the first move of a live period is always sent. Comparison is exact equality of the normalized values; nothing is quantized or rounded, so no reachable position is lost. Clicks always carry their own fresh coordinates and are never suppressed.

*Effect.* A resting pointer produces no pointer frames and no HID reports on the host, where today every re-dispatched `mousemove` at an unchanged position (the browser re-evaluates hover after layout changes) becomes a frame. On a WAN the idle uplink is then heartbeats only. *Tests:* U-7, B-7.

**W-11 (R) — Coalesce absolute moves while the uplink is behind.**

`send()` gives up the connection when `socket.bufferedAmount` exceeds 16384 (`web/app.js:294-298`). On a stalled uplink, queued pointer frames push toward that limit and, once the link recovers, replay positions that are already history.

```js
function flushMove(force) {
  clearTimeout(moveTimer);
  moveTimer = null;
  if (movement && !force && movement.mode === "abs" && socket?.bufferedAmount > 2048 && canSend()) {
    moveTimer = setTimeout(flushMove, 17);          // keep only the newest point until the buffer drains
    return;
  }
  …existing body…
}
```

Button and wheel paths call `flushMove(true)`: an edge is never delayed. Relative deltas are never deferred, because their sum is clamped to ±127 and deferral would lose motion. Heartbeats, keys, releases and session commands are untouched, as is the 16384 limit. In the unit sandbox `bufferedAmount` is `undefined` and the branch is inert. *Test:* U-7b.

**W-12 (M) — End the old video stream before starting the next.**

*Finding.* `clearVideo()` already removes `src` from the current image before `startVideo()` clones and replaces it (`web/app.js:408-417, 424-425`), and the same function runs on retry, drop and page hide. HTML's image-update steps treat a removed and an empty `src` alike: the current request is aborted. Reading the code I found no path that leaves a second stream attached. Whether a lingering stream exists in practice is a measurement question, answered by B-7.

*Change.* Make the order an explicit, tested invariant and use the idiom browsers are known to honor for multipart streams:

```js
function clearVideo() {
  clearTimeout(frameTimer);
  videoReady = false;
  image.onload = image.onerror = null;
  image.hidden = true;
  image.src = "";                    // abort the in-flight multipart response now
  image.removeAttribute("src");      // same final DOM state as today; no error event for an empty src
  …
}
```

The detach happens while the node is still in the document and before `cloneNode`. Removing the attribute afterwards keeps the clone identical to today's (no `src`), which matters because a present-but-empty `src` makes browsers fire `error` on the element.

*Not done on the server.* Revoking a controller's previous stream when its replacement binds would end the old response sooner behind a buffering proxy, but `test_safety.py:366-371` opens a replacement while the first stream is open and requires two viewers afterwards. If B-7 ever shows lingering streams with the hardened client, the cause is between the proxy and the host and is handled there, not by changing `Console.stream()`.

*Effect.* At most one extra frame is encoded for a stream the operator has left; the host notices on its next write. *Tests:* U-9 (operation order), B-7 (after six rapid preset switches the host has one stream and `capture.viewers == 1` within two seconds).

**W-13 (M) — Keep the heartbeat on time.**

The host releases input and stops a running session when no controller message arrives for `deadman_ms` (800 by default); the client sends a heartbeat every 100 ms from the main thread (`web/app.js:734-743`). Network jitter eats most of that margin on a distant link, so the page must not add its own.

Work on the main thread during live control after this pass:

| Source | Rate | Cost after this pass |
| --- | --- | --- |
| `mousemove` | per frame | arithmetic only (W-1, W-10) |
| move flush | ≤ 59 / s | one `send` |
| heartbeat, ping | 10 / s, 1 / s | one `send` each |
| `state` message | 2 / s | JSON parse, model, zero DOM writes when unchanged (W-2) |
| `pong` | 1 / s | one text write in a contained box |
| HUD, bridge | 2 / s each | string compares (W-4), one IPC publish in the app |

Budget, asserted by B-6 on the synthetic host: over ten seconds of continuous pointer motion with Details open and the HUD on, the interval between consecutive heartbeat `send` calls never exceeds 300 ms. The same test records the longest main-thread task and fails above 200 ms; the bound is loose on purpose, because shared CI runners add their own pauses.

Rejected alternative: moving the heartbeat to a worker. It needs a new script asset (G-2), and the socket lives on the main thread anyway.

Documented limit, not changed here: browsers throttle timers in hidden tabs to roughly one per second, slower than the control deadline, so a hidden controller tab is expected to be released by the host and to reconnect as paused. The operator app disables background throttling (`desktop/src/security.js:12`) and is the recommended client for a supervised session over a WAN. This follows from the code and from browser timer policy; B-10 records what actually happens before the sentence goes into `web/README.md`.

**W-14 — Transit visibility.** The RTT level on the Connection pill (3.3), the link and stream-rate hints and the fixed "frame age is measured on the host" sentence in Details (3.7), and the WAN preset labels (3.6). Advisory only.

**W-15 — Client timeouts on a distant link (reviewed, unchanged).**

| Timer (`web/app.js`) | Value | At a 500 ms round trip |
| --- | --- | --- |
| Pairing request | 8 s | several round trips of headroom; the new status line covers the wait |
| `/api/state` before connecting | 6 s | covers a cold route; a miss shows `Reconnecting` with the frozen backoff, never an error dialog |
| Socket silence watchdog | 5 s | the host sends state every 0.5 s |
| First video frame | 10 s, three tries | unchanged |
| Enable, session command, release acknowledgement | 2.5 s | five round trips; a miss drops the link and pauses input, which is the correct reading of an unconfirmed command |
| Reconnect backoff | 0.5 s … 15 s | frozen by `logic.test.cjs` |

None is lengthened: each one that expires leaves the console paused and reconnecting, which is the safe outcome on a link that slow. What changes is that the operator is told why (3.9, last table row) and sees the latency level before it becomes a failure (3.3).

### 5.5 Considered and rejected

| Idea | Why not |
| --- | --- |
| Join in-flight encodes | Breaks the encoder barrier test (5.3). |
| Revoke the previous controller stream on replacement | `test_safety.py:366-371` requires both to count as viewers. |
| Change relay cadence, deadman, heartbeat period, acknowledgement or stale timeouts | Safety values (G-9). A slow link must fail safe, not be accommodated. |
| Heartbeat in a worker | New asset; socket is on the main thread. |
| Drive the pointer flush from `requestAnimationFrame` | Frames stop in occluded windows; the 17 ms timer is what the frozen suites time against; no gain. |
| Defer raw coordinates and compute the point at flush | Loses the last in-frame point when the pointer leaves the picture; changes "bar moves are ignored" semantics. |
| Compare pointer positions at flush time | Fails `audit.py:216-224` (5.4 W-10). |
| Coalesce `notify()` into a microtask | It would reorder "status published" and "command acknowledged" as seen by the operator app's STOP path. Microseconds gained, ordering risk taken. |
| Draw video on a canvas or count frames on the client | Main-thread decode and copy, new failure modes; `<img>` streaming is the cheapest path. |
| Floating or sticky STOP over the video | Takes pointer area from the source display and breaks L-3. |
| `display: contents` on `#extras` | Changes what "visible" means for an element the suites test with `is_hidden`. |
| Automatic quality switching, automatic chrome hiding | Deferred by Issue #2; "never automatic" for chrome. |
| Pause video or disconnect when the tab has been hidden for a while | Real WAN saving, but it is a behavior change and the frozen suites manipulate visibility. Needs an owner decision; see [7.2](#72-open-decisions-for-the-owner). |
| Add `view_ready` to `/api/state` or `hello` | Not per socket; not available before the stream exists (2.2). |
| Persist preferences in browser storage | Zero-storage assertions (G-4). |
| Resize the app's 94 px strip | Fixed in `layout()`; the shell cannot report a height without a new channel. |
| Reuse completed encodes now | No benefit for one operator; changes a documented memory bound (5.3). |

### 5.6 Budgets

| Budget | Target | Test |
| --- | --- | --- |
| Stage height, 1280×800, host without session and extras | 690–710 px | L-1, B-L1 |
| Stage height, 1280×800, feature host, idle | ≥ 590 px | B-4 |
| Stage height, 1280×800, focus view | ≥ 700 px | B-5 |
| DOM mutations, idle connected, 5 s, outside `#rtt` and `#details` | 0 | B-6 |
| `#screen` layout queries during 300 moves in 1 s | ≤ 6 | B-6 |
| HUD node allocations after mount | 0 | X-1 |
| Pointer frames from a resting pointer, 3 s | 0 | B-7 |
| Host streams after six rapid preset switches, within 2 s | 1 | B-7 |
| Longest gap between heartbeat sends, 10 s live | < 300 ms | B-6 |
| IPC messages main → shell, idle, 3 s (no host; connected and steady) | 0; 0 | E-4 |
| Card DOM mutations on an unchanged refresh | 0 | E-2 |

## 6. Verification plan and documentation checklist

### 6.1 Baseline and the unchanged-test proof

1. Before the first edit, run every suite listed in `VERIFICATION.md` and record the counts. The documented baseline is 116 discovered server tests, 20 web Node tests, 13 desktop unit and lint tests, 11 + 11 + 10 Chromium checks and 14 Electron E2E tests.
2. After every implementation step, run the same suites again.
3. Acceptance criterion 5 is proven mechanically: `git diff --stat ad6d617 -- server/tests tests_browser desktop/tests` lists **only added files**. Any modified line in an existing test file fails the review.

### 6.2 New tests

All new tests use the synthetic source, the in-memory sink and the fake session engine. None needs a device or a network beyond loopback.

**Web unit — `tests_browser/ui.test.cjs`** (Node; loads `web/app.js` with `vm.runInNewContext` like `logic.test.cjs`, with fake elements whose property setters count writes, a fake `getBoundingClientRect` and a fake socket with a settable `bufferedAmount`).

| Id | Asserts |
| --- | --- |
| U-1 | For every combination of the model fields that feed them, `startReason(m) !== null` equals the legacy Start expression and `resumeReason(m) !== null` equals the legacy Resume expression, both built in the test from `inputPolicy` and the formulas at `web/app.js:199-203`. With `hostView: false` both are non-null with code `stream_stalled`. |
| U-2 | Every reason code maps to a sentence; no code string can reach the page. |
| U-3 | `manualState(m).text` is `Input paused`, `Input live` or `Enabling input…` exactly when the legacy expression produced them; every blocked case yields one of the new sentences. |
| U-4 | Tables for `videoState`, `controlSummary`, `stageNote`; thresholds of `rttLevel`, `linkHealth`, `transitSlow`. |
| U-5 | Two identical `state` messages cause zero property writes on the second. Legacy counters are written with Details closed. `#keys` receives the number `0`. Details-only slots receive nothing while closed and a full pass on opening. |
| U-6 | Without `view_ready` the `disabled` values of all six session buttons and of `#arm` equal the baseline for a scripted sequence. With `view_ready: false` Start and Resume are disabled and `#arm` is unaffected. The value is forgotten on drop and on loss of ownership. |
| U-7 | A move equal to the last sent point with nothing queued arms no timer and sends nothing. A→B→A inside one window sends A. The memory is cleared by pause. A relative sum of zero is not sent. **U-7b:** with `bufferedAmount` above 2048 an absolute move is held and the newest point is sent after it drains; a button edge sends at once; relative moves are never held. |
| U-8 | N moves call the rectangle query once; a move 251 ms later calls it again; every button and wheel event calls it; each invalidation hook forces one call. Coordinates equal `framePoint` on the true rectangle. |
| U-9 | On a preset change the old image receives `src = ""`, then `removeAttribute("src")`, then `replaceWith`, in that order, with its handlers already cleared. |
| U-10 | Shortcuts act only while paused; ignore repeats, modifiers, composition, targets inside inputs and dialogs, and events without `key`; map exactly the six letters. |
| U-11 | Focus view is entered only by the toggle and is left on each listed condition; a later return to normal does not re-enter it. |
| U-12 | `ConsoleCore.state().summary` is the same frozen object across calls within a connection; `wan` holds only the documented tokens. |
| U-13 | After `released` with reason `deadman` and a reconnect, the notice carries the link-gap sentence, input is paused, no `enable_input` is sent; a successful enable clears it. |
| X-1 | `hud.js`: after mount, repeated `update()` with equal state creates no node and writes nothing; a changed release status updates one `data-release`. The text contains the role word and `Capture`. |
| X-2 | `diag.js`: the timeline shows the six newest events, newest first, with labels from the closed map; nothing is painted while Details is closed; the section stays hidden when the module is not loaded. `snapshot()` output is unchanged. |

**Server unit — `server/tests/test_view_ready.py`.**

| Id | Asserts |
| --- | --- |
| V-1 | A controller `state` message carries a boolean `view_ready`; a viewer's carries no such key. |
| V-2 | `false` before the bound stream's first frame, `true` after it, `false` once that stream stalls while capture stays ready, `true` again after recovery; `true` and `false` are both reported while the session is `running` and `paused`; `false` when capture is not ready. |
| V-3 | Patching `relay.session.capture_ready` to return `False` does not change `view_ready`. |
| V-4 | Key sets of `hello`, of `/api/state` and of the session snapshot equal the baseline sets. |

**Chromium, real host — `server/tests/browser_polish.py`** (same harness as `browser_extras.py`).

| Id | Asserts |
| --- | --- |
| B-1 | The acceptance walk: pair, see video, pills read `Connected` / `Live` / `Controller`, Start with its ready line, Running, Pause, Resume, Pause, Take manual control, Stopped with release confirmed, enable input, type and click, then release on Esc, STOP, blur, hidden, disconnect and stalled video. At each step the reason line and the manual state text match section 3. |
| B-2 | With the session paused and the controller stream stalled, Resume is disabled with the stalled-stream sentence; it re-enables after recovery. The host is never asked to resume in between. |
| B-3 | A viewer has no visible enabled control action: no session button, no `#arm`, no pointer switch. `#retry` is the only enabled button in the manual group and `#stop` is disabled. Details and HUD work. |
| B-4 | At 1280×800, 1024×550, 390×844, 320×640 and in every session state: no horizontal overflow; `#stop` is inside the viewport without scrolling at the three larger sizes; at 1280×800 idle the stage is at least 590 px tall and the picture keeps its aspect ratio. |
| B-5 | Focus view hides the dock and Details, keeps pills, STOP and Emergency release, and leaves a stage of at least 700 px at 1280×800; a fault, a stalled stream and a lost link each restore full chrome; the fullscreen stage touches the viewport edges. |
| B-6 | Idle connected for five seconds: a `MutationObserver` records nothing outside `#rtt` and `#details`. During 300 synthetic moves in one second the rectangle query on `#screen` runs at most six times. During ten seconds of live motion the heartbeat gap stays under 300 ms and the longest task under 200 ms. |
| B-7 | After six rapid preset changes the host holds one stream and one capture viewer within two seconds. A pointer resting on the stage for three seconds produces no pointer message at the host. |
| B-8 | Every visible disabled button has a non-empty `title`; roles match 3.11; with reduced motion emulated `document.getAnimations()` is empty; every toggle exposes `aria-pressed` or `aria-expanded`. |
| B-9 | Shortcuts in the real page: each letter while paused; none while live; none while typing in the paste dialog. |
| B-10 | With host replies delayed by 300 ms (a test-only wrapper around the server's `send`), the pill shows the slow level, no reconnect occurs, enable and Start still succeed. Separately, records what a hidden tab does to the controller role, for the README sentence in 5.4. |

**Chromium, mock host — `tests_browser/polish_audit.py`.**

| Id | Asserts |
| --- | --- |
| B-L1 | On a version 1 manual-only host: no session panel, no extras, pills work, and at 1280×800 `header + .dock` is 90–110 px with a full-width stage (invariant L-1, the margin the frozen audit relies on). At 600×820 the stage is more than 348 px tall (L-2). No element is `position: fixed` or `sticky` (L-3). |
| B-L2 | Pairing page: one button in the form, `#pair-error` is the first alert, the explanation opens without a request, the status line appears during a slow request, Enter submits, no storage. |

**Desktop unit — `desktop/tests/polish.test.cjs`.**

| Id | Asserts |
| --- | --- |
| P-1 | `settle` table: one failure is `retrying`, two are `unreachable`, a success resets, `tls_error` and `unexpected` pass through at once. `probe` uses 8000 ms unless told otherwise. `choices.transport` contains the four existing values plus `tunnel`, with `other` first. |
| P-2 | The token block between the markers is identical in `web/style.css` and `desktop/ui/shell.css`. |
| P-3 | The IPC gate (exported from `desktop/src/status.js` so no served or channel file changes): equal keys send once; a different key sends; clearing sends again; the status key ignores `n` and the metric fields and reacts to every field the shell renders. |
| P-4 | The strip-reveal predicate is false whenever no console is open or the window is not fullscreen. |

**Electron E2E — `desktop/tests/e2e/polish.spec.cjs`.**

| Id | Asserts |
| --- | --- |
| E-1 | With no profiles the first-run guidance is shown, names HTTPS routes before loopback, and contains no field for a code. |
| E-2 | A saved host renders name, origin, transport badge, probe badge and defaults; the badge goes from `Checking…` to `Reachable`; after a refresh the same DOM node is still in place and no mutation was recorded. |
| E-3 | Connected to the demo: three pills and STOP in the strip, `#where` names the host, values follow status changes; a second window is `Read-only` with the disabled STOP label. |
| E-4 | The shell receives zero IPC messages during three idle seconds with no host, and zero during three steady connected seconds. |
| E-5 | A reloaded shell shows the correct state at once (the gate was reset). |
| E-6 | An unreachable origin shows `No answer yet, retrying` first and `Unreachable` after the confirming probe; a reachable card never shows either. |
| E-7 | Delete needs a second click; Disconnect returns focus to the host's Connect button. |

Expected totals if nothing else changes: server 120, web Node 35, desktop unit and lint 17, Chromium 11 real-host + 13 fixture + 10 extras + 10 polish, Electron E2E 21. `VERIFICATION.md` records the real numbers. If `.github/workflows/tests.yml` names test files explicitly, the new files are added there.

### 6.3 Acceptance criteria to evidence

| Criterion (Issue #2 §5) | Evidence |
| --- | --- |
| 1 — full browser flow on the fake demo | B-1, B-2, U-13, plus the untouched `browser.py` and `audit.py` |
| 2 — same flows in the operator app | E-1 … E-7, plus the untouched `operator.spec.cjs` |
| 3 — proportion, uncluttered view, STOP and Emergency reachable everywhere | L-1 … L-5, B-4, B-5, B-L1 |
| 4 — disabled Start/Resume with a readable reason; session blocks manual input; fault guidance | U-1, U-2, U-3, U-6, B-2, B-3, B-8 |
| 5 — existing tests unchanged; focused new tests | 6.1 step 3; every table above |
| 6 — documentation | 6.4 |
| Optimizations | 5.6 budgets with B-6, B-7, X-1, E-2, E-4, U-5, U-7, U-8 |

### 6.4 Documentation checklist

| File | Update |
| --- | --- |
| `README.md` | Operator walk-through in the new layout: three pills, action bar, manual input bar, Details. A short "Connecting from another network" paragraph that points to the existing security and deployment guidance. Preset guidance for slow links. Shortcut list. Known limits: hidden browser tabs, the app's one-second STOP confirmation. |
| `web/README.md` | Layout map; the stable-selector contract (table 1.6); rendering rules R-1 … R-6; how `view_ready` is used and ignored; the pointer path (cache, de-duplication, coalescing); Details and timeline; accessibility decisions. |
| `desktop/README.md` | Host cards, first-run guidance, transport labels and the `tunnel` downgrade caveat, probe timeout and two-step unreachable rule, connected strip, idle behavior, WAN limits. |
| `docs/PROTOCOL.md` | `state` message: optional `view_ready` (boolean, controller socket only), its exact meaning, "older hosts omit it; clients treat absence as unknown". Clarify that `frame_age_ms` and `stream_fps` are measured on the host. Client note: an unchanged absolute pointer position is not resent. No version change. |
| `VERIFICATION.md` | New suites and counts; the budget results; a plain statement that latency behavior was exercised with simulated delay on the fake host only. No physical-device or live-network claim. |
| `CHANGELOG.md` | One entry under the current unreleased milestone: UI restructure, `view_ready`, performance items, WAN items, new tests. |
| `docs/DEPLOYMENT.md` (optional) | One paragraph on operating across networks: expected feel by round-trip level and what the control deadline does on a silent link. |
| `SECURITY.md` | No change in this pass. It changes only if S-2 ever ships. |
| This file | Kept in sync with decisions taken during implementation; linked from Issue #2. |

No doc may contain a private host name, device path, code, frame or product-specific term.

### 6.5 Implementation order

Each step ends with all existing suites green and its own commit.

1. Baseline run and counts.
2. Server `view_ready`, `test_view_ready.py`, `docs/PROTOCOL.md`.
3. `app.js` rendering core with **no markup change**: write helpers, model, pure functions, W-2, W-6. This is a pure refactor and the safest point to catch a sandbox violation.
4. Markup and stylesheet restructure: top bar and pills, action bar, dock, Details container. Check L-1 … L-5 immediately.
5. Reasons, ready check, manual states, stage note, focus view, shortcuts.
6. Details content, HUD slots, timeline (`hud.js`, `diag.js`), WAN hints.
7. Pointer path: W-1, W-10, W-12, then W-11.
8. Pairing page and connection dialog.
9. Operator app: tokens and restyle, cards and first run, probe changes, then D-1 … D-5.
10. Remaining new tests, documentation, verification evidence.

## 7. Review focus

### 7.1 Edge cases to verify before implementation starts

Ordered by how silently each one would break a frozen suite or a safety property.

1. **`view_ready` source.** It must read `Console.capture.ready()`, not `relay.session.capture_ready`. Otherwise the patched-capture step of `browser.py` finds Start disabled and "Start rejected" never appears (2.2, V-3).
2. **Pointer de-duplication level.** Handler-level only. A flush-time comparison makes `audit.py:216-224` wait forever for a frame that is never sent (5.4 W-10).
3. **Chrome height window.** On a manual-only host at 1280×800 the bars must total 90–110 px and the stage must be full width, or the pillarbox assertion at `audit.py:180` fails; the stage must never be aspect-sized, or `audit.py:183` fails (L-1, L-2).
4. **Things that must stay in the primary view.** `#rtt` visible while connected; `#full` clickable in fullscreen; `#diag-export`, `#paste-open`, `#hud-toggle`, `#view-mode`, `#quality`, `#abs`, `#rel` visible by default; Emergency release visible to a controller in every state including idle with live input.
5. **`innerText` traps.** No `text-transform`, no child elements and no generated text inside the elements listed in 3.1; `#role` stays one text node; `#keys` receives a number.
6. **Sandbox rules.** One listener per event type per target; every newer API feature-tested; no DOM reads for decisions; nothing synchronous moved behind a timer or microtask (1.1).
7. **Exact counts.** `.session-controls` holds six buttons and nothing else clickable; `form#pair` holds one button; `#pair-error` is the first `role="alert"`; in each host card Connect is the first button of its parent and no button precedes the first card in `#hosts`.
8. **Geometry cache.** Fresh rectangle on every button and wheel event and on the first move after `activate()`; observer re-attached after each image replacement; `#view-mode` change invalidates; 250 ms lifetime as the backstop (`browser_extras.py` tolerance is .005).
9. **Write-cache discipline.** One writer per property; nothing on `#screen`, nothing owned by `keys.js`, `hud.js`, `diag.js` or the bridge goes through the cache (R-1).
10. **No fixed, sticky or interactive overlay.** The Electron compact test probes the centers of `#arm`, `#surface`, `#session-start`; `mousemove` requires `event.target === surface` (L-3).
11. **`#extras` semantics.** Still hidden by attribute on a host without features; never `display: contents`.
12. **Stream teardown.** `src = ""` then `removeAttribute("src")`, handlers cleared first, before `cloneNode`; no server-side revocation of the previous stream (`test_safety.py:366-371`).
13. **Operator app gate.** The status key must contain every field the shell renders and must be cleared when the shell loads; "Status unknown" must still appear within the existing three-second window.
14. **Operator app strings.** `#role` exact labels, `Page adapter` substring, every `stop.js` string, `Restore`/`Compact`; no new `word:word` literal anywhere under `desktop/`.
15. **Probe softening.** Only `unreachable` gets the two-step rule; a certificate error is immediate. The per-profile state resets when the profile's address changes.
16. **Focus view.** STOP and Emergency release remain; it is never entered automatically; each abnormal condition leaves it and resets the preference.
17. **Start transient.** Up to half a second of "host sees no progress yet" after a first or replacement frame must gate only Start and Resume, never `#arm`.
18. **Frozen summary object.** No consumer of `ConsoleCore.state().summary` mutates it (`diag.js`, `bridge.js` read only).

### 7.2 Open decisions for the owner

| Decision | Default in this spec |
| --- | --- |
| Pause the video stream, or disconnect, after a browser tab has been hidden for a while. It would save WAN bandwidth and avoid the release-and-reconnect cycle of a throttled hidden tab, but it changes behavior and touches code the frozen suites drive through visibility events. | Not included. Documented as a limit; the operator app is recommended for supervised sessions. |
| Wording of the first transport label. | "Tailscale HTTPS", reusing the stored token already in the repository. "Private VPN HTTPS" is the vendor-neutral alternative. |
| Encoded-frame reuse between same-preset viewers (S-2). | Deferred: no benefit with one operator. |
| `will-change: transform` on the video element. | Measure first; adopt only on evidence. |
| Visible name "Remote adjust" → "Remote console" in the browser pages, matching the app. | Rename, provided a search of tests and docs finds no dependency on the old string; otherwise keep. |
| RTT levels at 150 ms and 400 ms. | Heuristic starting points; adjust from operator feedback. |

### 7.3 What this document does not claim

No timing, bitrate or frame-rate figure here was measured. Nothing here was verified on a physical capture device, a physical HID bridge or a real wide-area link. Behavior attributed to browsers (frame-aligned `mousemove`, hidden-tab timer throttling, aborting an image request when `src` is cleared) is stated from platform specifications and from reading this repository's code, and each has a named test that will confirm or correct it.
