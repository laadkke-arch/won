# Capture host deployment and operations

Use a dedicated, unprivileged account on a supervised Linux x86-64 capture host. The operator needs a browser. Leave the source display seat unchanged. The steps below start with synthetic video, in-memory input and the bundled `FakeEngine`. Keep the HID bridge disconnected during these checks.

## Prepare a private checkout

Use Git, Bash, 64-bit CPython 3.11–3.14 with `venv` and pip, and a current kernel with pidfd support and access to the account's own process information. The optional user unit needs a systemd user manager. Use Node 24 to reproduce the logic tests. Start in a private parent directory and review the revision before running it. Leave the external bridge package unconfigured for this baseline.

```sh
umask 077
git clone https://github.com/laadkke-arch/won.git
cd won
git rev-parse HEAD
unset HID_V2_SRC
python3 -m venv .venv
bash scripts/setup.sh
.venv/bin/python -m pip check
.venv/bin/python -B -m unittest discover -v -s server/tests
.venv/bin/python -B -m examples.local_host
node --test "tests_browser/*.test.cjs"
.venv/bin/python -B -m server --help
```

The helper reuses `.venv`, installs [the dependencies](../requirements.txt) and prepares `run/`. Check [expected skips and optional browser checks](../VERIFICATION.md) before continuing. Run all commands below from this checkout unless stated otherwise.

## Keep settings on the capture host

| Setting | How to configure it |
| --- | --- |
| Listener | Keep `--host 127.0.0.1` and choose a free port, normally `--port 8788`. The CLI accepts only loopback addresses. Use `--port 0` for a local test with an assigned port. |
| Controller silence | `--deadman-ms 800` by default, range 250–2000 ms. Verify loss of control with fakes. The bridge watchdog is independent. |
| HTTP budget | `--http-limit 24` accepts 2–256 active handlers including one reserved logout slot. Allow for a stream and socket per operator. `--http-timeout 5` bounds POSTs and upgrades in seconds, greater than zero through 30. See [admission limits](PROTOCOL.md#http). |
| Capture | The CLI's `--uvc` uses the default V4L2 device. Check device identity and exclusive access locally. A different source requires a local source factory. |
| Manual HID | Only for an authorized physical setup, set `HID_V2_SRC` to the trusted package parent, `HID_V2_PACKAGE` to its import name and `HID_V2_KEYBOARD` and `HID_V2_MOUSE` to distinct verified local device paths. Grant only the required access. The adapter is supplied separately. |
| Session engine | The CLI always runs `FakeEngine`. Even with this engine, `--uvc --real-hid` opens both links, sends neutral reports on startup and allows physical manual input. |

Keep device paths and adapter settings outside the checkout in a private directory (0700) with files at 0600. For non-secret local defaults, the checkout ignores `.env.local`. Confirm with `git check-ignore .env.local`. The CLI and shell helpers do not load dotenv files. Export only reviewed adapter variables from a trusted local launcher. Pass limits as flags. Never put a pairing code in arguments, configuration, environment variables or logs.

For a real session engine, stop the CLI and use one trusted local application outside this repository. Follow the [capture host handoff](CAPTURE_HOST_HANDOFF.md) and [adapter contracts](HOST_INTEGRATION.md). Inject the adapter through `Console(sink, source, engine=adapter)`. Preserve one capture owner, one HID writer, private pairing, rotation and an independent stop path. Each checkout has its own lock, so the local application must enforce exclusive device ownership across checkouts.

## Start and stop in the foreground

```sh
bash scripts/start.sh --host 127.0.0.1 --port 8788 --fake-capture --fake-hid
```

Keep the private terminal open. Use a second terminal for management. Wait for `ready` and a fresh connection file. Check ownership and modes without printing the contents.

```sh
bash scripts/status.sh
stat -c '%a %U %n' run run/console.lock run/connection.txt
ss -ltnp 'sport = :8788'
```

The account must own `run/` (0700), `console.lock` and `connection.txt` (both 0600). Check that the listener belongs to the supervisor and is loopback only. Stop and investigate any discrepancy. Process status alone cannot establish readiness. Pair locally and verify moving video and **Capture synthetic · Manual fake · Engine fake** in the browser.

- **Pair.** Read the connection details in a private interactive terminal or open `run/connection.txt` privately. Give the authorized operator the code through a separate private channel. Keep it out of URLs, history, transcripts and recordings. A paired viewer can reconnect for control. Trust every recipient for that role.
- **Rotate.** Run `bash scripts/rotate.sh` when membership changes or exposure is suspected. The command requests rotation. Wait for the connection file to be replaced and confirm the old sessions and code no longer work before sharing the new code. Browser sessions expire after eight hours. The code remains reusable until rotation or restart.
- **Stop.** Use STOP to interrupt input, verify release, sign out and run `bash scripts/stop.sh` or press Ctrl+C in the foreground terminal. The supervisor should exit cleanly. Verify `bash scripts/status.sh` prints `stopped` and returns 1, the socket is closed, the connection file is gone and any managed tunnel child has exited. An empty lock file is normal.

## Optional systemd user unit

Use [won.service](../examples/won.service) for a manually started, loopback-only fake console. Stop the foreground instance first. As the same account, install a private copy. If one exists, review the differences before replacing it.

```sh
umask 077
unit="$HOME/.config/systemd/user/won.service"
mkdir -p "$HOME/.config/systemd/user" "$HOME/.config/won"
test -e "$unit" || install -m 600 examples/won.service "$unit"
```

Edit the installed copy. Set `WorkingDirectory` to the absolute private checkout path (`%h/won` assumes a checkout named `won` in the account's home). Check the Bash location and keep both fake flags on `ExecStart`. Edit limits there. The optional `EnvironmentFile` reads one `NAME=value` per line from `~/.config/won/console.env`. Use only non-secret process settings, restrict the file to 0600 and omit it for the default demo. Review the journal policy below before starting.

```sh
systemd-analyze --user verify "$unit"
systemctl --user daemon-reload
systemctl --user start won.service
systemctl --user status won.service
journalctl --user -u won.service -b -n 20 -o cat
```

Wait for `ready` from this start and a fresh connection file before running `bash scripts/status.sh`. Check file modes, rotation and pairing as above. The unit directs events to the journal and suppresses standard output. Read pairing details only from the private connection file. Stop with `systemctl --user stop won.service` and verify cleanup. The unit has no automatic start or restart. Investigate a failure before starting again. See [systemd service behavior](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html) and [execution settings](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html).

## Remote access

For physical use, require a supervised VPN with an authenticated HTTPS/WSS proxy or a named tunnel with an identity policy. Keep the origin listener on loopback. On Linux, the CLI accepts `--public-host <hostname>` (non-numeric hostname, mutually exclusive with `--tunnel`) to trust one configured reverse-proxy host with a separate proxy pairing rate-limit bucket, or configure `console.public_host` directly in the trusted local application. The example user unit keeps loopback-only defaults unless explicitly updated. Restrict access to the local hop. At the edge, authenticate individual operators on every route, allow only the intended Host, preserve Origin, strip untrusted forwarding and client-address headers and set a single `X-Forwarded-Proto: https` on the trusted HTTPS hop. Bound connection counts, rates, header sizes and slow clients per identity.

Prove with fakes that an unauthorized user cannot reach even the pairing page. Check wrong origins fail, approved operators see live video and WSS, viewers cannot send input, STOP still works under load and rotation revokes access. Test route loss, disconnect and shutdown before attaching devices.

A **Quick Tunnel** exposes the pairing page publicly. Reserve it for a [short supervised demo](../README.md#optional-quick-tunnel-for-a-short-supervised-fake-demo-only) with both fake flags and no physical devices. Stop it immediately after the demo. Registration alone cannot verify end-to-end access.

## Audit and incident handling

Keep only the CLI's fixed `level` and `event` fields in application logs. Restrict journal and collector access, disable forwarding to shared destinations and set both a size cap and a deletion deadline under local policy. Verify rotation and expiry before retaining logs. Apply the same restrictions to proxies and adapters. Disable access tracing and dumps. Exclude addresses, pairing material, input contents, display data and exception details from reports.

Review `ready`, release failures, `cleanup_complete` and `stopped` locally. A command acceptance and a completed transition are separate events. Drain logs promptly. The 256-event queue can drop events and report `audit_overflow` at shutdown. A blocked destination can delay exit. Treat gaps as incomplete evidence. See [audit and capacity](../SECURITY.md#audit-and-capacity).

If release, ownership or shutdown is uncertain, isolate the bridge locally, stop the engine independently, close remote access and check the source display seat. Keep control disabled until the cause is resolved. For a suspected disclosure, revoke edge access, rotate pairing and verify old sessions fail.

## Supervised neutral-input checklist

Proceed only with separate authorization, a local operator, an independent means to check neutral input and immediate physical isolation. Stop at the first discrepancy.

1. Start with view-only capture (`--uvc --no-hid`). Check moving video, a single capture reader and no controller. Stop this instance before changing modes.
2. With the engine disabled, confirm one writer for both links and neutral startup. Check individual key and button releases, STOP and Esc at the source display seat. Independently verify the bridge watchdog and loss of heartbeat.
3. With the accepted local adapter, check start, pause, resume, paused takeover, stop and emergency release. Confirm no overlap or replay. Test loss of control, video, engine and transport under supervision. Verify both links are neutral after each interruption and before every restart.
4. Verify shutdown closes both links and capture, the operator route is closed and no owner remains. **A successful host write, empty counters and a stopped engine cannot prove physical release.** Record only the outcome and any bounded fault codes. See the [full checklist](HOST_INTEGRATION.md#handoff-checklist).

## Recovery, upgrades and removal

- **Stale runtime.** Stop the unit or foreground owner and close the route. Check status, process ownership, open lock and device handles, and the listener independently. A timeout, lock mismatch or unexpected process requires investigation. Never signal a PID copied from a stale file or unlink a live lock. Only after confirming all owners are gone, remove stale `run/connection.txt` and any identified abandoned temporary files in the private `run/` directory. Leave the empty lock in place. Restart with fakes and verify a fresh code.
- **Upgrade.** Record the known-good revision and dependency versions privately. Prepare the reviewed revision in a separate private checkout and fresh environment, run the offline checks and retain the old installation for rollback. Stop the old owner and verify cleanup before switching the unit's working directory or launcher. Reload changed units, repeat fake pairing, rotation, STOP and shutdown, then repeat the local acceptance checks before restoring access.
- **Rollback.** Close the route, stop the new owner, verify neutral state and cleanup, restore the known-good checkout, environment and private settings, and reload the unit if changed. Repeat the fake checks and supervised acceptance before reopening access. Never restore old connection files.
- **Uninstall.** Close the route, revoke access and stop the supervisor. Confirm cleanup. Remove only the installed user unit and its dedicated settings, then run `systemctl --user daemon-reload`. Retire private runtime files, environments and the checkout after preserving any needed local work. Expire retained logs under the agreed policy.

The repository owner retains the license decision.
