"use strict";

const api = window.operator, get = id => document.getElementById(id);
const form = document.querySelector("form");
const fields = ["url", "nickname", "transport", "lock_action", "quality", "view", "pointer"];
let editing, last, connected = false, compact, fullscreen, running;
const text = (id, value) => {
  if (get(id).textContent !== value) get(id).textContent = value;
};
function run(action) {
  text("error", "");
  return action().catch(() => text("error", "Request unavailable. Check the host URL and profile settings."));
}
function button(label, click) {
  const b = document.createElement("button");
  b.textContent = label;
  b.onclick = click;
  return b;
}
function show(data) {
  last = data.last;
  const list = get("hosts");
  list.replaceChildren();
  for (const profile of data.profiles) {
    const row = document.createElement("article"), body = document.createElement("div");
    const name = document.createElement("strong"), state = document.createElement("p");
    name.textContent = profile.nickname;
    state.textContent = profile.transport + " · Checking…";
    body.append(name, state);
    row.append(body, button("Connect", () => run(() => api.open(profile.id))), button("Edit", () => {
      editing = profile.id;
      text("heading", "Edit host");
      for (const field of fields) get(field).value = profile[field];
      for (const field of ["hud", "sound"]) get(field).checked = profile[field];
      get("url").focus();
    }), button("Delete", () => run(async () => {
      show(await api.remove(profile.id));
      if (editing === profile.id) form.reset();
    })));
    list.append(row);
    api.probe(profile.id).then(value => { state.textContent = profile.transport + " · " + value; }).catch(() => {});
  }
}
const refresh = () => run(async () => show(await api.list()));
form.onreset = () => { editing = undefined; text("heading", "Add a host"); };
form.onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const data = Object.fromEntries(fields.map(key => [key, get(key).value]));
    if (editing) data.id = editing;
    data.hud = get("hud").checked;
    data.sound = get("sound").checked;
    const result = await api.save(data);
    if (result.temporary) return text("error", "Temporary tunnel addresses are not saved.");
    show(result);
    form.reset();
  });
};
get("once").onclick = () => run(async () => {
  await api.open({url: get("url").value});
  form.reset();
});
get("stop").onclick = api.stop;
get("disconnect").onclick = () => run(api.close);
get("export").onclick = () => run(api.export);
get("compact").onclick = () => run(() => api.window({compact: !compact}));
get("full").onclick = () => run(() => api.window({fullscreen: !fullscreen}));
get("demo").onclick = () => run(running ? api.endDemo : api.demo);
get("retry").onclick = () => run(async () => {
  if (running) { await api.endDemo(); await api.demo(); }
  else if (last) await api.open(last);
});
let warning = "", report = "", locked = false;
api.subscribe((name, data) => {
  if (name === "status:update") {
    const s = data.status;
    text("role", data.label);
    text("state", [s?.session?.state, s && "Release " + s.release_status, data.legacy && "Page adapter"]
      .filter(Boolean).join(" · "));
    warning = data.shortcut ? "" : "Global shortcut unavailable";
    locked = data.locked;
    get("export").hidden = data.legacy || !s || s.link !== "connected";
  } else if (name === "stop:state") {
    get("stop").disabled = !data.enabled;
    text("stop", data.label);
    report = [data.title, data.notice].filter(Boolean).join(" · ");
    text("detail", data.detail);
  } else if (name === "connect:state") {
    if (connected && !data.open) refresh();
    connected = data.open;
    document.querySelector("main").hidden = connected;
    get("retry").hidden = !data.retry;
    compact = data.compact;
    fullscreen = data.fullscreen;
    text("compact", compact ? "Restore" : "Compact");
    text("full", fullscreen ? "Exit fullscreen" : "Fullscreen");
  } else if (name === "demo:state") {
    running = data.running;
    get("demo").disabled = !data.available;
    text("demo", running ? "Stop demo" : "Start demo");
    text("demo-info", data.message || (data.available ? "Synthetic video and simulated input" : "Set up the demo environment first"));
  }
  get("actions").hidden = !connected || locked;
  text("report", [report, warning].filter(Boolean).join(" · "));
});
refresh();
setInterval(() => { if (!connected) refresh(); }, 30500);
