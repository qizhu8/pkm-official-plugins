// The label in the browser's own frame: the eye in the toolbar and a tab group with the words. It decides nothing: Real
// Browser (src/frame.ts) tells it what is true, over DevTools, and reads back what is shown. A state has an end; when nobody
// renews it (PKM is gone), it becomes "Agents can help". A click on the eye opens menu.html; what the user chooses there is only passed on.
const OURS = /^(Agent Controlled|Agent Blind)( · Recording)?$/;
const NONE = "Agents can help";
/** Told apart from an older worker that the browser still runs after an update of PKM: the version in manifest.json. */
globalThis.pkmCode = "1.4";
const INK = { none: "#7a7f87", controlled: "#d01f1f", hidden: "#15171a" };
let said = { until: null, all: { state: "none", title: NONE }, hidden: {}, hiddenTitle: "Agent Blind", groups: {}, words: {}, menu: null };
let turn = Promise.resolve(), expiry = null, first = true;
const made = new Set();

const icons = {};
function icon(state) {
  return icons[state] ??= Object.fromEntries([16, 32].map(size => {
    const c = new OffscreenCanvas(size, size), x = c.getContext("2d");
    x.scale(size / 16, size / 16);
    if (state !== "none") { x.fillStyle = INK[state]; x.beginPath(); x.roundRect(0, 0, 16, 16, 4); x.fill(); }
    x.strokeStyle = x.fillStyle = state === "none" ? INK.none : "#fff";
    x.lineWidth = 1.5; x.lineCap = x.lineJoin = "round";
    x.beginPath(); x.moveTo(1.8, 8); x.quadraticCurveTo(8, 0.6, 14.2, 8); x.quadraticCurveTo(8, 15.4, 1.8, 8); x.closePath(); x.stroke();
    x.beginPath(); x.arc(8, 8, 2, 0, 7); x.fill();
    if (state === "hidden") { x.lineWidth = 3.4; x.strokeStyle = INK.hidden; x.beginPath(); x.moveTo(3, 13.4); x.lineTo(13, 2.6); x.stroke(); x.lineWidth = 1.6; x.strokeStyle = "#fff"; x.stroke(); }
    return [size, x.getImageData(0, 0, size, size)];
  }));
}
const say = what => { try { globalThis.pkmSay?.(JSON.stringify(what)); } catch { /* nobody listens */ } };
const queued = work => { const next = turn.then(work, work); turn = next.catch(() => {}); return next; };

/** The eye. A tab that was hidden once has a look of its own from then on, which is kept up with the rest; the browser forgets it when the tab opens another page, then it is set again. */
async function eye() {
  // Woken, it does not know which tabs had a look of their own; the browser still shows them so.
  if (!knows) { knows = true; for (const t of await chrome.tabs.query({})) if (await chrome.action.getTitle({ tabId: t.id }).catch(() => "") !== await chrome.action.getTitle({})) marked.add(t.id); }
  await chrome.action.setIcon({ imageData: icon(said.all.state) });
  await chrome.action.setTitle({ title: said.all.title });
  for (const id of new Set([...marked, ...Object.keys(said.hidden).map(Number)])) await eyeOf(id).catch(() => { marked.delete(id); });
}
const marked = new Set();
let knows = false;
async function eyeOf(tabId) {
  const hidden = !!said.hidden[tabId];
  if (!hidden && !marked.has(tabId)) return;
  marked.add(tabId);
  await chrome.action.setIcon({ tabId, imageData: icon(hidden ? "hidden" : said.all.state) });
  await chrome.action.setTitle({ tabId, title: hidden ? said.hiddenTitle : said.all.title });
}

/** The words: a group around the tabs that are driven, one around those that are hidden. Nothing moves; other groups stay. */
async function words() {
  const [tabs, groups] = await Promise.all([chrome.tabs.query({}), chrome.tabGroups.query({})]);
  const ours = new Map(groups.filter(g => made.has(g.id) || OURS.test(g.title ?? "")).map(g => [g.id, g]));
  const wanted = t => !t.pinned && (t.groupId === -1 || ours.has(t.groupId)) ? said.groups[t.id] ?? null : null;
  tabs.sort((a, b) => a.windowId - b.windowId || a.index - b.index);
  // A group with a tab that does not belong is dissolved from its end: so every tab keeps its place.
  for (const id of ours.keys()) {
    const inside = tabs.filter(t => t.groupId === id), kind = inside.length ? wanted(inside[0]) : null;
    if (kind && inside.every(t => wanted(t) === kind)) continue;
    for (const t of inside.reverse()) { await chrome.tabs.ungroup(t.id); t.groupId = -1; }
    ours.delete(id);
    made.delete(id);
  }
  let left = null;
  for (const t of tabs) {
    const kind = wanted(t);
    if (kind) {
      if (t.groupId === -1) {
        const join = left && left.windowId === t.windowId && left.kind === kind ? left.group : undefined;
        t.groupId = await chrome.tabs.group(join === undefined ? { tabIds: [t.id], createProperties: { windowId: t.windowId } } : { tabIds: [t.id], groupId: join });
        made.add(t.groupId);
      }
      const g = ours.get(t.groupId), title = said.words[kind], color = kind === "controlled" ? "red" : "grey";
      if (!g || g.title !== title || g.color !== color || g.collapsed) ours.set(t.groupId, await chrome.tabGroups.update(t.groupId, { title, color, collapsed: false }));
    }
    left = kind ? { windowId: t.windowId, kind, group: t.groupId } : null;
  }
}

/** What stands there now, for `ask` (tab ids). */
async function look(ask) {
  const out = {};
  for (const id of ask) {
    try {
      const t = await chrome.tabs.get(id), own = t.groupId === -1 ? null : await chrome.tabGroups.get(t.groupId);
      out[id] = { title: await chrome.action.getTitle({ tabId: id }), group: own && OURS.test(own.title ?? "") ? own.title : null, collapsed: !!own?.collapsed, free: !t.pinned && (!own || OURS.test(own.title ?? "")) };
    } catch { out[id] = null; }
  }
  return out;
}
/** Tabs as they are; `kind` "popup" has no toolbar. */
globalThis.pkmTabs = async () => {
  const [tabs, windows] = await Promise.all([chrome.tabs.query({}), chrome.windows.getAll({ windowTypes: ["normal", "popup"] })]), kinds = Object.fromEntries(windows.map(w => [w.id, w.type]));
  return tabs.map(t => ({ id: t.id, index: t.index, window: t.windowId, opener: t.openerTabId ?? null, active: t.active, kind: kinds[t.windowId] ?? "other" }));
};
globalThis.pkmShow = (next, ask) => queued(async () => {
  said = next;
  first = false;
  void chrome.storage.session.set({ said }).catch(() => {});
  clearTimeout(expiry);
  if (said.until) {
    expiry = setTimeout(() => void queued(end), said.until - Date.now());
    // The worker may be asleep by then.
    void chrome.alarms.create("end", { when: said.until + 500 });
  } else void chrome.alarms.clear("end");
  await eye();
  let why = null;
  try { await words(); } catch (error) { why = String(error?.message ?? error); }
  first = false;
  return { tabs: await look(ask), why };
});
async function end() {
  if (said.until && Date.now() < said.until) return;
  said = { ...said, until: null, all: { state: "none", title: NONE }, hidden: {}, groups: {} };
  await eye();
  await words();
}
chrome.alarms.onAlarm.addListener(() => void queued(async () => {
  // Woken with nothing known: nobody has told it anything since.
  if (first) { await eye(); await words(); } else await end();
}));

// The page behind the eye asks what is so for a tab, and says what the user chose.
globalThis.pkmChoose = (tab, what, at = `${what}.${tab}.${Date.now()}`) => say({ choose: at });
// It is put to sleep and wakes with nothing: what was said last is kept by the browser as long as it runs.
const memory = chrome.storage.session.get("said").then(({ said: kept }) => { if (kept && first) said = kept; }, () => {});
chrome.runtime.onMessage.addListener((m, from, answer) => {
  if (from.id !== chrome.runtime.id) return;
  if ("menu" in m) { void memory.then(() => answer({ menu: said.menu, now: m.menu === null ? null : said.hidden[m.menu] ? "blind" : "help" })); return true; }
  if (m.choose) pkmChoose(m.tab, m.choose, m.at);
});

// Leftovers of the last time: Edge opens the groups again that were open when its window closed, with their tabs. Those tabs
// come back only for the label, unless this browser is set to open all its pages again (`keep`).
let tidy = null;
globalThis.pkmHello = keep => {
  tidy = { keep, until: Date.now() + 8000 };
  return queued(async () => { for (const t of await chrome.tabs.query({ active: true })) active[t.windowId] ??= { id: t.id, at: 0 }; for (const g of await chrome.tabGroups.query({})) await leftover(g); await eye(); return true; });
};
async function leftover(g) {
  if (!tidy || Date.now() > tidy.until || made.has(g.id) || !OURS.test(g.title ?? "")) return;
  const inside = await chrome.tabs.query({ groupId: g.id }), all = await chrome.tabs.query({ windowId: g.windowId });
  for (const t of inside.reverse()) await (tidy.keep || all.length === inside.length ? chrome.tabs.ungroup(t.id) : chrome.tabs.remove(t.id));
}

let told = null;
const moved = () => { told ??= setTimeout(() => { told = null; say({ tabs: true }); }, 60); };
const active = {}, born = {};
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => { active[windowId] = { id: tabId, was: active[windowId]?.id, at: Date.now() }; say({ front: tabId, window: windowId }); });
chrome.tabs.onCreated.addListener(t => { born[t.windowId] = { id: t.id, at: Date.now(), opener: t.openerTabId, loose: t.groupId === -1 }; moved(); });
for (const e of [chrome.tabs.onRemoved, chrome.tabs.onMoved, chrome.tabs.onAttached, chrome.tabs.onReplaced]) e.addListener(moved);
chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.status) void queued(() => eyeOf(id)).catch(() => {});
  if (change.groupId !== undefined || change.pinned !== undefined) moved();
});
chrome.tabGroups.onCreated.addListener(g => void queued(() => leftover(g)).catch(() => {}));
chrome.tabGroups.onRemoved.addListener(g => { made.delete(g.id); });
chrome.tabGroups.onUpdated.addListener(g => { const at = Date.now(); void queued(() => unfold(g, at)).catch(() => {}); });
async function unfold(g, at) {
  await leftover(g);
  if (!g.collapsed || !made.has(g.id)) return;
  // A click on the words folds the group: the browser then goes to another tab, or opens an empty one. All of that is undone.
  await chrome.tabGroups.update(g.id, { collapsed: false });
  const a = active[g.windowId] && { ...active[g.windowId] }, b = born[g.windowId], inside = new Set((await chrome.tabs.query({ groupId: g.id })).map(t => t.id));
  if (a && at - a.at < 500 && !inside.has(a.id) && inside.has(a.was)) await chrome.tabs.update(a.was, { active: true });
  const all = await chrome.tabs.query({ windowId: g.windowId });
  // The empty tab of the browser's: opened "by" a tab of the group and yet outside it, at that moment. A page's link would be in it.
  if (b && Math.abs(at - b.at) < 100 && a?.id === b.id && b.loose && inside.has(b.opener) && all.length === inside.size + 1 && !inside.has(b.id)) await chrome.tabs.remove(b.id);
}
