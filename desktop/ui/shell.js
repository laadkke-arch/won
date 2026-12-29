"use strict";

const api = window.operator, get = id => document.getElementById(id);
const form = document.querySelector("form");
const fields = ["url", "nickname", "transport", "lock_action", "quality", "view", "pointer"];
const cards = new Map();
const probeLabels = {
  checking: "Checking…", reachable: "Reachable", retrying: "No answer yet, retrying",
  unreachable: "Unreachable", tls_error: "Certificate problem", unexpected: "Not a remote console"
};
const links = {connected: "Connected", connecting: "Connecting", reconnecting: "Reconnecting",
  disconnected: "Disconnected", pairing_required: "Pairing required"};
const video = {ready: "Live", waiting: "Waiting", stale: "Stale"};
const demo = {nickname: "Local demo"};
let editing, last, selected, connected = false, compact, fullscreen, running;
let warning = "", report = "", locked = false;

function text(target, value) {
  const node = typeof target === "string" ? get(target) : target;
  if (node.textContent !== value) node.textContent = value;
}
function line(id, value) {
  text(id, value);
  if (get(id).title !== value) get(id).title = value;
}
function error(message) {
  text("error", message);
  if (message) get("error").scrollIntoView({block: "nearest"});
}
function run(action) {
  error("");
  return action().catch(() => error("Request unavailable. Check the host address and profile settings."));
}
function identify() {
  // On a shell reload, wait for both the profile list and the demo status.
  if (connected && !selected && last !== undefined && running !== undefined) {
    selected = cards.get(last)?.profile || (running ? demo : {nickname: "One-time connection"});
  }
  const host = connected && selected;
  line("where", host ? host.nickname + (host.url ? " · " + new URL(host.url).host : "") : "");
}
function openHost(profile, action) {
  if (connected || selected) return;
  return run(async () => {
    selected = profile;
    try { await action(); }
    finally { if (!connected) selected = null; }
  });
}
function connect(profile) {
  openHost(profile, () => api.open(profile.id));
}

function badge(card, value) {
  if (card.probe.dataset.probe === value) return;
  card.probe.dataset.probe = value;
  text(card.probe, probeLabels[value]);
}
async function check(card) {
  if (connected || card.request) return;
  const id = card.profile.id;
  const request = card.request = api.probe(id);
  try {
    const value = await request;
    if (card.request !== request || cards.get(id) !== card) return;
    badge(card, value);
    if (value === "retrying" && !card.retry) {
      card.retry = setTimeout(() => { card.retry = null; check(card); }, 5200);
    }
  } catch { /* The console may already be open. Refresh on disconnect. */ }
  finally { if (card.request === request) card.request = null; }
}
function createCard(id) {
  const row = get("host-card").content.firstElementChild.cloneNode(true);
  const [open, edit, remove] = row.querySelectorAll("button");
  const card = {row, open, probe: row.querySelector(".probe"), name: row.querySelector(".card-name"),
    origin: row.querySelector(".card-origin"), transport: row.querySelector(".transport"),
    last: row.querySelector(".last"), defaults: row.querySelector(".card-defaults")};
  open.onclick = () => connect(card.profile);
  edit.onclick = () => {
    editing = id;
    text("heading", "Edit host");
    for (const field of fields) get(field).value = card.profile[field];
    for (const field of ["hud", "sound"]) get(field).checked = card.profile[field];
    get("url").focus();
  };
  remove.onclick = () => {
    if (!card.confirm) {
      text(remove, "Confirm delete");
      remove.classList.add("confirm");
      card.confirm = setTimeout(() => {
        card.confirm = null;
        text(remove, "Delete");
        remove.classList.remove("confirm");
      }, 4000);
      return;
    }
    run(async () => {
      show(await api.remove(id));
      if (editing === id) form.reset();
    });
  };
  cards.set(id, card);
  return card;
}
const option = (id, value) => get(id).querySelector('[value="' + value + '"]').textContent;
function show(data) {
  last = data.last;
  const list = get("hosts");
  if (get("empty").hidden !== !!data.profiles.length) get("empty").hidden = !!data.profiles.length;
  const ids = new Set(data.profiles.map(p => p.id));
  for (const [id, card] of cards) {
    if (ids.has(id)) continue;
    clearTimeout(card.confirm);
    clearTimeout(card.retry);
    card.row.remove();
    cards.delete(id);
  }
  for (const [i, p] of data.profiles.entries()) {
    const card = cards.get(p.id) || createCard(p.id);
    if (card.profile?.url !== p.url) {
      clearTimeout(card.retry);
      card.request = card.retry = null;
      badge(card, "checking");
    }
    card.profile = p;
    text(card.name, p.nickname);
    text(card.origin, p.url);
    text(card.transport, option("transport", p.transport));
    text(card.defaults, [option("quality", p.quality).split(" — ")[0], option("view", p.view),
      option("pointer", p.pointer), p.hud ? "HUD on" : "HUD off", "On lock: " + option("lock_action", p.lock_action)].join(" · "));
    const isLast = p.id === last;
    if (card.row.dataset.last !== String(isLast)) {
      card.row.dataset.last = String(isLast);
      card.last.hidden = !isLast;
    }
    if (list.children[i] !== card.row) list.insertBefore(card.row, list.children[i] || null);
    check(card);
  }
  identify();
}
const refresh = () => api.list().then(show).catch(() => error("Could not load saved hosts."));
form.onreset = () => { editing = undefined; text("heading", "Add a host"); };
form.onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const data = Object.fromEntries(fields.map(key => [key, get(key).value]));
    if (editing) data.id = editing;
    data.hud = get("hud").checked;
    data.sound = get("sound").checked;
    const result = await api.save(data);
    if (result.temporary) return error("Temporary tunnel addresses are not saved.");
    show(result);
    form.reset();
  });
};
get("once").onclick = () => {
  const url = get("url").value;
  openHost({nickname: "One-time connection", url}, async () => {
    await api.open({url});
    form.reset();
  });
};
get("stop").onclick = api.stop;
get("disconnect").onclick = () => run(api.close);
get("export").onclick = () => run(api.export);
get("compact").onclick = () => run(() => api.window({compact: !compact}));
get("full").onclick = () => run(() => api.window({fullscreen: !fullscreen}));
get("demo").onclick = () => running ? run(api.endDemo) : openHost(demo, api.demo);
get("retry").onclick = () => {
  if (running) openHost(demo, async () => { await api.endDemo(); await api.demo(); });
  else if (cards.has(last)) connect(cards.get(last).profile);
};

function renderStatus(data) {
  const s = data.status;
  const link = s?.link;
  const role = Object.hasOwn(links, data.label) ? "Offline" : data.label;
  const session = s?.session;
  const active = session && !["idle", "stopped"].includes(session.state);
  const control = active ? "Session " + session.state : s?.controller && s.input !== "off" ? "Input " + s.input : "";
  const state = [control, s && "Release " + s.release_status, data.legacy && "Page adapter"].filter(Boolean).join(" · ");
  text("conn", links[link] ?? "No status");
  text("video", video[s?.video] ?? "—");
  text("role", role);
  text("state", state);
  get("pill-control").title = [role, state].filter(Boolean).join(" · ");
  get("pill-link").dataset.tone = !link ? "" : link === "connected" ? "good" :
    ["disconnected", "pairing_required"].includes(link) ? "danger" : "caution";
  get("pill-video").dataset.tone = !s ? "" : s.video === "ready" ? "good" : s.video === "waiting" ? "caution" : "danger";
  get("pill-control").dataset.tone = s?.release_status === "failed" || s?.alert === "fault" ? "danger" :
    s && (s.release_status !== "sent" || session?.pending) ? "caution" :
    s?.input === "live" || session?.state === "running" ? "good" : "";
  warning = data.shortcut ? "" : "Global shortcut unavailable";
  locked = data.locked;
  get("export").hidden = data.legacy || link !== "connected";
}
function renderConnection(data) {
  const leaving = connected && !data.open;
  connected = data.open;
  document.querySelector("main").hidden = connected;
  get("retry").hidden = !data.retry;
  compact = data.compact;
  fullscreen = data.fullscreen;
  text("compact", compact ? "Restore" : "Compact");
  text(get("full").querySelector("span"), fullscreen ? "Exit fullscreen" : "Fullscreen");
  get("compact").setAttribute("aria-pressed", String(compact));
  get("full").setAttribute("aria-pressed", String(fullscreen));
  if (leaving) {
    const target = selected;
    selected = null;
    refresh().then(() => {
      if (!connected) (cards.get(target?.id)?.open ?? get(target === demo ? "demo" : "url")).focus();
    });
  }
  identify();
}
api.subscribe((name, data) => {
  if (name === "status:update") {
    renderStatus(data);
  } else if (name === "stop:state") {
    get("stop").disabled = !data.enabled;
    get("stop").title = data.label;
    text("stop", data.label);
    report = [data.title, data.notice].filter(Boolean).join(" · ");
    line("detail", data.detail);
  } else if (name === "connect:state") {
    renderConnection(data);
  } else if (name === "demo:state") {
    running = data.running;
    get("demo").disabled = !data.available;
    text("demo", running ? "Stop demo" : "Start demo");
    text("demo-info", data.message || (data.available ? "Synthetic video and simulated input" : "Set up the demo environment first"));
    identify();
  }
  get("actions").hidden = !connected || locked;
  line("report", [report, warning].filter(Boolean).join(" · "));
});
refresh();
setInterval(() => { if (!connected) refresh(); }, 30500);
