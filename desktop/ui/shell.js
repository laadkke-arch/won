"use strict";

const api = window.operator, get = id => document.getElementById(id);
const form = document.querySelector("form");
const fields = ["url", "nickname", "transport", "lock_action", "quality", "view", "pointer"];
const cards = new Map();
let lang = document.documentElement.dataset.shellLang || api.initialLang;
const tr = (en, ko) => lang === "ko" ? ko : en;

// Bind only declared copy, before any profile content or editable values arrive.
function copySlots(root) {
  const slots = [];
  for (const [key, prop] of [["ko", "textContent"], ["ko-label", "ariaLabel"],
    ["ko-title", "title"], ["ko-placeholder", "placeholder"]]) {
    for (const node of root.querySelectorAll("[data-" + key + "]")) {
      const en = node[prop], ko = node.getAttribute("data-" + key);
      slots.push(() => {
        const value = tr(en, ko);
        if (node[prop] !== value) node[prop] = value;
      });
    }
  }
  return () => slots.forEach(write => write());
}
const translatePage = copySlots(document);
const probeLabels = {
  checking: ["Checking…", "확인 중…"], reachable: ["Reachable", "연결 가능"],
  retrying: ["No answer yet, retrying", "응답 없음(재시도 중)"], unreachable: ["Unreachable", "연결 불가"],
  tls_error: ["Certificate problem", "인증서 오류"], unexpected: ["Not a remote console", "원격 콘솔이 아닙니다"]
};
const links = {connected: ["Connected", "연결됨"], connecting: ["Connecting", "연결 중"],
  reconnecting: ["Reconnecting", "재연결 중"], disconnected: ["Disconnected", "연결 끊김"],
  pairing_required: ["Pairing required", "페어링 필요"]};
const video = {ready: ["Live", "실시간"], waiting: ["Waiting", "대기 중"], stale: ["Stale", "화면 지연"]};
const sessions = {starting: "시작 중", running: "실행 중", paused: "일시정지됨", stopping: "정지 중", fault: "오류"};
const releases = {sent: "해제 전송 완료", pending: "해제 확인 중", failed: "해제 실패", unknown: "해제 상태 불명"};
const demo = {};
let editing, last, selected, savedCard, connected = false, compact, fullscreen, running;
let transportChosen = false;
let warning = "", report = "", locked = false;
let lastError = ["", ""];

function text(target, value) {
  const node = typeof target === "string" ? get(target) : target;
  if (node.textContent !== value) node.textContent = value;
}
function line(id, value) {
  text(id, value);
  if (get(id).title !== value) get(id).title = value;
}
function error(en = "", ko = "") {
  lastError = [en, ko];
  text("error", tr(en, ko));
  if (en) get("error").scrollIntoView({block: "nearest"});
}
function run(action) {
  error();
  clearSaved();
  return action().catch(() => error("Request unavailable. Check the host address and profile settings.",
    "요청을 처리할 수 없습니다. 호스트 주소와 프로필 설정을 확인하세요."));
}
function clearSaved() {
  if (savedCard) savedCard.saved.hidden = true;
  savedCard = null;
}
function addressHint(url) {
  const temporary = api.temporary(url);
  get("origin-hint").hidden = temporary;
  get("tunnel-warning").hidden = !temporary;
  if (!editing && !transportChosen) get("transport").value = temporary ? "other" : "tailscale";
}
function identify() {
  // On a shell reload, wait for both the profile list and the demo status.
  if (connected && !selected && last !== undefined && running !== undefined) {
    selected = cards.get(last)?.profile || (running ? demo : {});
  }
  const host = connected && selected;
  const name = host === demo ? tr("Local demo", "로컬 데모") :
    host?.nickname ?? tr("One-time connection", "일회성 연결");
  line("where", host ? name + (host.url ? " · " + new URL(host.url).host : "") : "");
}
function openHost(profile, action) {
  if (connected || selected) return;
  return run(async () => {
    selected = profile;
    // The request can resolve before connect:state arrives. Keep the
    // selected host until disconnect unless creating the view failed.
    let opened = false;
    try { opened = await action(); }
    finally { if (!opened && selected === profile) selected = null; }
  });
}
function connect(profile) {
  openHost(profile, () => api.open(profile.id));
}

function badge(card, value) {
  if (card.probe.dataset.probe !== value) card.probe.dataset.probe = value;
  text(card.probe, tr(...probeLabels[value]));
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
  const card = {row, open, remove, translate: copySlots(row), probe: row.querySelector(".probe"), name: row.querySelector(".card-name"),
    origin: row.querySelector(".card-origin"), transport: row.querySelector(".transport"),
    warning: row.querySelector(".tunnel-warning"), saved: row.querySelector(".saved"),
    last: row.querySelector(".last"), defaults: row.querySelector(".card-defaults")};
  card.name.id = "host-name-" + id;
  card.warning.id = "host-warning-" + id;
  open.onclick = () => connect(card.profile);
  edit.onclick = () => {
    clearSaved();
    error();
    editing = id;
    text("heading", tr("Edit host", "호스트 수정"));
    for (const field of fields) get(field).value = card.profile[field];
    for (const field of ["hud", "sound"]) get(field).checked = card.profile[field];
    addressHint(card.profile.url);
    get("url").focus();
  };
  remove.onclick = () => {
    if (!card.confirm) {
      text(remove, tr("Confirm delete", "삭제 확인"));
      remove.classList.add("confirm");
      card.confirm = setTimeout(() => {
        card.confirm = null;
        text(remove, tr("Delete", "삭제"));
        remove.classList.remove("confirm");
      }, 4000);
      return;
    }
    run(async () => {
      show(await api.remove(id));
      if (editing === id) form.reset();
    });
  };
  card.translate();
  text(remove, tr("Delete", "삭제"));
  cards.set(id, card);
  return card;
}
const option = (id, value) => get(id).querySelector('[value="' + value + '"]').textContent;
function defaults(card) {
  const p = card.profile;
  text(card.transport, option("transport", p.transport));
  text(card.defaults, [option("quality", p.quality).split(" — ")[0], option("view", p.view),
    option("pointer", p.pointer), p.hud ? tr("HUD on", "HUD 켜짐") : tr("HUD off", "HUD 꺼짐"),
    tr("On lock: ", "잠금 시 ") + option("lock_action", p.lock_action)].join(" · "));
}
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
      card.warning.hidden = !api.temporary(p.url);
      card.open.setAttribute("aria-describedby", card.warning.hidden ? card.name.id : card.name.id + " " + card.warning.id);
      badge(card, "checking");
    }
    card.profile = p;
    text(card.name, p.nickname);
    text(card.origin, p.url);
    defaults(card);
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
const refresh = () => api.list().then(show).catch(() => error("Could not load saved hosts.", "저장된 호스트를 불러오지 못했습니다."));
form.oninput = event => {
  clearSaved();
  if (event.target === get("url")) addressHint(event.target.value);
  if (event.target === get("transport")) transportChosen = true;
};
form.onreset = () => {
  editing = undefined;
  transportChosen = false;
  clearSaved();
  error();
  addressHint("");
  text("heading", tr("Add a host", "호스트 추가"));
};
form.onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const data = Object.fromEntries(fields.map(key => [key, get(key).value]));
    if (editing) data.id = editing;
    data.hud = get("hud").checked;
    data.sound = get("sound").checked;
    const result = await api.save(data);
    show(result);
    form.reset();
    // The store appends the saved profile on both create and edit.
    savedCard = cards.get(result.profiles.at(-1).id);
    savedCard.saved.hidden = false;
    savedCard.open.focus({preventScroll: true});
    savedCard.row.scrollIntoView({block: "nearest"});
  });
};
get("once").onclick = () => {
  const url = get("url").value;
  openHost({url}, async () => {
    const opened = await api.open({url});
    form.reset();
    return opened;
  });
};
get("stop").onclick = api.stop;
get("disconnect").onclick = () => run(api.close);
get("export").onclick = () => run(api.export);
get("compact").onclick = () => run(() => api.window({compact: !compact}));
get("full").onclick = () => run(() => api.window({fullscreen: !fullscreen}));
get("demo").onclick = () => running ? run(api.endDemo) : openHost(demo, api.demo);
get("retry").onclick = () => {
  if (running) openHost(demo, async () => { await api.endDemo(); return api.demo(); });
  else if (cards.has(last)) connect(cards.get(last).profile);
};

function renderStatus(data) {
  const s = data.status;
  const link = s?.link;
  const role = link && !["connected", "pairing_required"].includes(link) ? tr("Offline", "오프라인") : data.label;
  const session = s?.session;
  const active = session && !["idle", "stopped"].includes(session.state);
  const control = active ? tr("Session " + session.state, "세션 " + sessions[session.state]) :
    s?.controller && s.input !== "off" ? tr("Input " + s.input, s.input === "live" ? "입력 활성" : "입력 일시정지됨") : "";
  const state = [control, s && tr("Release " + s.release_status, releases[s.release_status]),
    data.legacy && tr("Page adapter", "이전 버전 호환 모드")].filter(Boolean).join(" · ");
  text("conn", link ? tr(...links[link]) : tr("No status", "상태 정보 없음"));
  text("video", s ? tr(...video[s.video]) : "—");
  text("role", role);
  text("state", state);
  get("pill-control").title = [role, state].filter(Boolean).join(" · ");
  get("pill-link").dataset.tone = !link ? "" : link === "connected" ? "good" :
    ["disconnected", "pairing_required"].includes(link) ? "danger" : "caution";
  get("pill-video").dataset.tone = !s ? "" : s.video === "ready" ? "good" : s.video === "waiting" ? "caution" : "danger";
  get("pill-control").dataset.tone = s?.release_status === "failed" || s?.alert === "fault" ? "danger" :
    s && (s.release_status !== "sent" || session?.pending) ? "caution" :
    s?.input === "live" || session?.state === "running" ? "good" : "";
  warning = data.shortcut ? "" : tr("Global shortcut unavailable", "전역 단축키를 사용할 수 없습니다.");
  locked = data.locked;
  get("lang").hidden = locked;
  get("export").hidden = data.legacy || link !== "connected";
}
function renderConnection(data) {
  const leaving = connected && !data.open;
  connected = data.open;
  document.querySelector("main").hidden = connected;
  get("retry").hidden = !data.retry;
  compact = data.compact;
  fullscreen = data.fullscreen;
  text("compact", compact ? tr("Restore", "복원") : tr("Compact", "작은 창"));
  text(get("full").querySelector("span"), fullscreen ? tr("Exit fullscreen", "전체화면 종료") : tr("Fullscreen", "전체화면"));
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
    text("demo", running ? tr("Stop demo", "데모 중지") : tr("Start demo", "로컬 데모 시작"));
    text("demo-info", data.message || (data.available ? tr("Synthetic video and simulated input", "가상 화면과 모의 입력") :
      tr("Set up the demo environment first", "먼저 데모 환경을 설정하세요.")));
    identify();
  }
  get("actions").hidden = !connected || locked;
  line("report", [report, warning].filter(Boolean).join(" · "));
});
function setLanguage(value) {
  lang = value;
  document.documentElement.lang = lang;
  translatePage();
  const toggle = get("lang");
  toggle.lang = tr("ko", "en");
  toggle.title = tr("Switch to Korean", "영어로 전환");
  text(toggle, tr("한국어", "EN"));
  text("heading", editing ? tr("Edit host", "호스트 수정") : tr("Add a host", "호스트 추가"));
  text("error", tr(...lastError));
  for (const card of cards.values()) {
    card.translate();
    badge(card, card.probe.dataset.probe);
    text(card.remove, card.confirm ? tr("Confirm delete", "삭제 확인") : tr("Delete", "삭제"));
    defaults(card);
  }
  identify();
}
get("lang").onclick = async () => {
  if (locked) return;
  get("lang").disabled = true;
  const previous = lang;
  setLanguage(tr("ko", "en"));
  try {
    const applied = await api.window({lang});
    if (applied !== lang) setLanguage(applied);
  } catch { setLanguage(previous); }
  finally { get("lang").disabled = false; }
};
setLanguage(lang);
refresh();
setInterval(() => { if (!connected) refresh(); }, 30500);
