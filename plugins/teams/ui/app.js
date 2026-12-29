// The Teams page. Everything goes to the view's own plugin (`pkm.teams`), which decides; this page only shows it.
// Each tab is one function that says what should be there; dom.js changes what is different and leaves the rest alone.
(() => {
  const $ = id => document.getElementById(id), t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.teams", method, args);
  const LICENCE = "https://www.microsoft.com/licensing/guidance/Microsoft-365-Unattended-License";
  const TONE = { off: "idle", asked: "warn", starting: "idle", on: "ok", asleep: "ok", "sign-in": "warn", window: "warn", refused: "err", "no-list": "err", changed: "err", stopped: "warn", failed: "err" };
  const KINDS = ["person", "group", "meeting", "channel"], ICON = { person: "account", group: "organization", meeting: "calendar", channel: "megaphone" };
  const TABS = ["general", "auto", "summaries", "settings"], MODES = ["off", "tell", "draft", "auto"], DAYS = 3;
  /** Connected: what is asked for now is done, at the latest when Teams is there again. */
  const WORKS = ["starting", "on", "asleep", "window", "failed", "no-list"], AWAY = ["starting", "failed"];
  const YEAR = 365 * 86_400_000, PART = 30, KEEP_NAMES_MS = 10 * 60_000;

  /** What the page knows. `list`: all chats, groups and own threads; only in this page's memory, dropped ten minutes after it was left. */
  let state = null, list = null, updated = 0, tab = "", problem = "";
  /** What the user did on the page, which no answer of the plugin changes. */
  const ui = { open: "", adding: false, words: "", kind: "", most: PART, old: false, folded: new Map(), spans: new Map(), from: new Map(), edit: new Map(), closed: new Set(), threads: null, folders: null, found: null, link: null, models: null, loading: false, check: "", tries: new Map(), busy: new Set() };

  // ---- small parts
  const el = (tag, props = {}, ...children) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "key" || k === "own" || k === "part") e.dataset[k] = String(v);
      else if (k.startsWith("aria-") || k === "role" || k === "for" || k === "list") e.setAttribute(k, String(v));
      else e[k] = v;
    }
    e.append(...children.flat(9).filter(c => c !== null && c !== undefined && c !== false && c !== ""));
    if (tag === "select" && props.value !== undefined) e.value = String(props.value);
    return e;
  };
  const icon = name => el("span", { className: `codicon codicon-${name}`, "aria-hidden": "true" });
  const lang = () => document.documentElement.lang || undefined, zh = () => /^zh/i.test(lang() ?? "");
  /** A text the plugin gives in both languages. */
  const said = v => !v ? "" : typeof v === "string" ? v : v[zh() ? "zh-hans" : "en"] ?? v.en;
  const card = (key, ...children) => el("div", { key, className: "pkm-card tm-stack tm-card" }, ...children);
  const small = (...children) => el("p", { className: "tm-small" }, ...children);
  const day = at => new Date(at).toLocaleDateString(lang(), { dateStyle: "medium" });
  /** A clock time, not "3 minutes ago": it does not change while nothing happens. */
  const when = at => {
    const d = new Date(at), clock = d.toLocaleTimeString(lang(), { timeStyle: "short" }), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
    return days === 0 ? clock : days === 1 ? t("tm.yesterday", { time: clock }) : days < 7 ? `${d.toLocaleDateString(lang(), { weekday: "short" })} ${clock}` : d.toLocaleDateString(lang(), { year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric", month: "short", day: "numeric" });
  };
  /** The end of a permission: day and clock. */
  const until = at => new Date(at).toLocaleString(lang(), { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const number = (n, digits = 0) => Number(n).toLocaleString(lang(), { maximumFractionDigits: digits });
  const credits = n => t("tm.credits", { n: n > 0 && n < 0.01 ? "< 0.01" : number(n, n < 1 ? 2 : 1) });
  /** Which model, and what it cost: right under a title. */
  const used = u => !u.model ? "" : `${u.model} · ${u.credits !== undefined ? credits(u.credits) : u.unknown ? t("tm.credits.unknown") : t(u.about ? "tm.tokens.about" : "tm.tokens", { n: number(u.tokens) })}`;
  const nameOf = c => c.name || t("tm.noName", { kind: t(`tm.one.${c.kind}`) });
  const link = (href, text) => el("a", { href, target: "_blank", rel: "noreferrer", textContent: text });
  const reason = r => { const part = said(r.part), why = r.why && typeof r.why === "object" ? said(r.why) : ""; return part || why || t(`tm.why.${WHY.includes(r.why) ? r.why : "failed"}`); };
  const WHY = ["draft", "changed", "no-line", "not-ready", "not-allowed", "stopped", "newer", "not-filled", "no-messages", "not-loaded", "no-text", "model", "limit", "unknown"];
  const button = (key, text, run, more = {}) => {
    const { primary, danger, glyph, only, wait, ...rest } = more, id = `${key}`, busy = ui.busy.has(id);
    return el("button", { key: id, type: "button", className: `pkm-btn${primary ? " primary" : ""}${danger ? " danger" : ""}${only ? " icon" : ""}`, onclick: () => run(id), disabled: busy, ...(only ? { title: text, "aria-label": text } : {}), ...rest }, glyph ? icon(busy ? "loading codicon-modifier-spin" : glyph) : "", only ? "" : busy && wait ? wait : text);
  };
  const select = (key, value, options, change, more = {}) => el("select", { key, className: "pkm-select", value, onchange: e => change(e.target.value, e.target), ...more }, ...options.map(([v, text]) => el("option", { value: v, textContent: text })));
  const tick = (key, text, checked, change, more = {}) => el("label", { key, className: "tm-check" }, el("input", { type: "checkbox", checked, onchange: e => change(e.target.checked, e.target), ...more }), el("span", { className: "tm-grow" }, ...[text].flat()));
  const field = (label, control, hint) => el("label", { className: "tm-field" }, el("span", { textContent: label }), control, hint ? el("small", { className: "tm-small", textContent: hint }) : "");
  const fold = (key, title, body, open = false) => {
    const is = ui.folded.get(key) ?? open;
    const d = el("details", { key, className: "pkm-details", ontoggle: e => { if (ui.folded.get(key) !== e.target.open && (ui.folded.get(key) ?? open) !== e.target.open) { ui.folded.set(key, e.target.open); draw(); } } }, el("summary", {}, ...[title].flat()), is ? el("div", { className: "tm-inside tm-stack" }, ...[body()].flat(9)) : "");
    d.open = is;
    return d;
  };

  // ---- talking to the plugin
  const fail = error => PKM.toast(error?.message ?? String(error), { icon: "error" });
  /** What matters of the state: nothing is drawn when it is the same. */
  const core = s => JSON.stringify(s, (k, v) => k === "memory" ? undefined : v);
  function take(next) {
    if (!next) return;
    const changed = !state || core(next) !== core(state), came = !!state && next.canList && !state.canList;
    state = next;
    if (changed) { updated = Date.now(); draw(); }
    // Teams has just started: the chats the user waits for come by themselves.
    if (came && !list && tab === "auto" && wantsList()) void loadList();
  }
  /** A click of the user. `id`: the button that shows it. */
  async function act(id, method, args, done) {
    ui.busy.add(id);
    draw();
    try { const r = await call(method, args); if (done) done(r); if (r && "phase" in r) take(r); return r; }
    catch (error) { fail(error); await look(); return null; }
    finally { ui.busy.delete(id); draw(); }
  }
  let looking = null;
  const look = () => looking ??= call("state").then(take, error => { problem = error?.message ?? String(error); draw(); }).finally(() => { looking = null; });
  /** The names of all chats. In place: what was there stays until the new list is here. */
  const wantsList = () => ui.adding || !state.chosen.length && !state.sections.length;
  async function loadList() {
    if (ui.loading || !state || !WORKS.includes(state.phase) || begins()) return;
    ui.loading = true;
    draw();
    try { list = await call("chats"); problem = ""; updated = Date.now(); } catch (error) { problem = error?.message ?? String(error); } finally { ui.loading = false; draw(); }
  }

  // ---- lists that stay as they are while somebody reads them
  const orders = new Map();
  let over = "";
  /** The items in the order they had when the pointer came; new ones are counted, and wait for a click or until it leaves. */
  function steady(name, items, idOf) {
    const before = orders.get(name), here = over === name;
    if (!here || !before) { orders.set(name, items.map(idOf)); return { items, more: 0 }; }
    const by = new Map(items.map(i => [idOf(i), i])), kept = before.filter(id => by.has(id)).map(id => by.get(id));
    return { items: kept, more: items.length - kept.length };
  }
  const steadyList = (name, items, idOf, row, className = "tm-list", tag = "ul") => {
    const { items: shown, more } = steady(name, items, idOf);
    return el("div", { key: name, className: "tm-stack tm-tight", part: name }, more ? button(`${name}:new`, t("tm.fresh", { n: more }), () => { orders.delete(name); over = ""; draw(); }) : "", el(tag, { className }, ...shown.map(row)));
  };

  /** Teams starts and was not there yet: nobody may think that there is nothing, or that they are not signed in. */
  const begins = () => state.phase === "starting" && !state.known;
  const started = () => t(state.signedIn ? "tm.is.started" : "tm.is.starting");
  const starts = () => card("starts", el("div", { className: "tm-row", role: "status" }, icon("loading codicon-modifier-spin"), el("span", { className: "tm-grow", textContent: started() })));

  // ==== General ======================================================================================================================
  function general() {
    const s = state, on = s.phase !== "off", missing = s.browser === "missing";
    const say = missing ? t("tm.missing") : s.phase === "off" && s.denied ? t("tm.denied") : s.why === "no-window" ? t("tm.noWindow") : s.phase === "starting" ? started() : s.phase === "stopped" ? t("tm.is.stopped", { size: size(s.needed) })
      : s.phase === "asleep" ? t("tm.is.asleep", { time: when(s.nextLook), n: s.every }) : t(s.phase === "sign-in" && s.open ? "tm.is.signing-in" : `tm.is.${s.phase}`);
    const shows = ["sign-in", "refused", "no-list"].includes(s.phase) && s.why !== "no-window";
    const connect = card("connection", el("div", { className: "tm-row", role: "status" }, s.phase === "starting" ? icon("loading codicon-modifier-spin") : "", el("span", { className: "tm-grow", textContent: say })), on && s.account ? small(t("tm.account", { name: s.account })) : "",
      missing ? "" : el("div", { className: "tm-row" },
        !on ? button("connect", t("tm.connect"), id => act(id, "connect"), { primary: true }) : "",
        !on ? s.own.map(b => button(`own:${b.id}`, t("tm.own", { name: b.name }), id => act(id, "connect", { browser: b.id }))) : "",
        s.phase === "stopped" ? button("reopen", t("tm.reopen"), id => act(id, "reopen"), { primary: true }) : "",
        shows ? button("show", t(s.phase === "sign-in" && !s.open ? "tm.signIn" : "tm.show"), id => act(id, "show"), { primary: true }) : "",
        s.phase === "on" ? button("switch", t("tm.switch"), id => act(id, "show", { account: true })) : "",
        on ? button("end", t(s.phase === "asked" ? "tm.cancel" : "tm.end"), id => { list = null; void act(id, "disconnect"); }) : ""));
    if (!on) return [connect, el("ul", { key: "before", className: "tm-notes tm-small" }, el("li", { textContent: t("tm.note.hidden") }), el("li", { textContent: t("tm.note.only") }), el("li", {}, t("tm.note.rules"), " ", link(LICENCE, t("tm.note.licence")))), s.ownThere || s.others ? card("others", there()) : ""];
    if (s.phase === "asked") return [connect];
    const last = s.ownLast, note = s.ownAsking ? t("tm.is.asked") : s.ownOther && !s.ownChat ? t("tm.own.other", { name: s.ownOther }) : s.ownChat && last && last.end !== "sent" ? last.end === "unknown" ? t("tm.own.unknown") : t("tm.own.failed", { why: reason(last) }) : "";
    return [connect, card("ownChat", tick("ownOn", [el("strong", { textContent: t("tm.own.title") }), el("br"), el("span", { className: "tm-small", textContent: t("tm.own.text") })], s.ownChat || s.ownAsking, v => act("ownOn", "own", { on: v }), { disabled: !WORKS.includes(s.phase) && !s.ownChat, role: "switch" }), note ? el("p", { role: "status", textContent: note }) : ""),
      s.ownThere || s.others && s.ownOther ? card("others", there()) : ""];
  }
  const there = () => tick("there", t("tm.there"), state.ownThere, v => act("there", "own", { there: v }), { role: "switch" });

  // ==== Auto reply ===================================================================================================================
  function auto() {
    const s = state, itself = s.chosen.some(c => c.mode === "auto" && !c.paused), paused = s.chosen.filter(c => c.paused);
    if (s.phase === "off") return [card("notyet", el("p", { textContent: t("tm.first") }), el("div", { className: "tm-row" }, button("goGeneral", t("tm.tab.general"), () => go("general"))))];
    return [notice(), begins() ? starts() : "",
      itself || s.stopped ? el("div", { key: "stopRow", className: "tm-row" }, el("span", { className: "tm-grow", role: "status", textContent: s.stopped ? t("tm.auto.stopped") : "" }), button("stop", t(s.stopped ? "tm.auto.again" : "tm.auto.stop"), id => act(id, "auto", { stop: !s.stopped }), { danger: !s.stopped })) : "",
      paused.length ? card("paused", el("p", {}, t("tm.paused")), el("ul", { className: "tm-list" }, paused.map(c => el("li", { key: `p:${c.id}` }, lineName(c), button(`start:${c.id}`, t("tm.paused.start"), id => act(id, "begin", { id: c.id, yes: true }), { primary: true }), button(`keep:${c.id}`, t("tm.paused.keep"), id => act(id, "begin", { id: c.id, yes: false })))))) : "",
      waiting(), answered(), news(), chosen(), begins() ? "" : adder()];
  }
  /** What an update changed about automatic answers: one sentence each, until it was read. */
  function notice() {
    const n = state.notice;
    if (!n.told && !n.ends) return "";
    return card("notice", n.told ? el("p", { textContent: t("tm.notice.told") }) : "", n.ends ? el("p", { textContent: t("tm.notice.ends") }) : "",
      n.ends ? el("ul", { className: "tm-list" }, state.chosen.filter(c => c.until).map(c => el("li", { key: `e:${c.id}` }, lineName(c), el("span", { className: "tm-small", textContent: t("tm.until", { date: until(c.until) }) })))) : "",
      el("div", { className: "tm-row" }, button("noted", t("tm.ok"), id => act(id, "noted"), { primary: true })));
  }
  const lineName = (c, extra) => el("span", { className: "tm-line", title: nameOf(c) }, icon(ICON[c.kind] ?? "comment"), el("span", { className: "tm-name", textContent: nameOf(c) }), extra);

  // ---- drafts that wait
  function waiting() {
    const s = state, f = s.draftFailed, say = s.loading ? t("tm.loading", { name: s.loading }) : s.drafting ? t("tm.drafting") : "";
    if (!s.drafts.length && !say && !f) return "";
    return card("drafts", el("h3", { textContent: t("tm.drafts") }), say ? el("p", { className: "tm-small", role: "status", textContent: say }) : "",
      f ? trouble("draftFailed", t("tm.draft.none", { name: f.name, why: reason(f) }), f.details) : "",
      steadyList("draftList", s.drafts, d => d.id, draft, "tm-stack tm-tight", "div"));
  }
  function draft(d) {
    const editing = ui.edit.has(d.id) && d.state === "ready", busy = d.state === "sending" || ui.busy.has(`send:${d.id}`);
    const note = d.state === "outdated" ? t("tm.draft.outdated") : d.state === "unknown" ? t("tm.draft.unknown") : busy ? t("tm.draft.sending") : d.state === "due" ? t("tm.auto.in", { n: Math.max(0, Math.round((d.due - Date.now()) / 1000)) }) : d.why ? t("tm.draft.failed", { why: reason(d) }) : d.asked ? t("tm.auto.not", { why: said(d.asked) }) : "";
    const send = text => act(`send:${d.id}`, "draft.send", { id: d.id, text }, r => { merge(r); if (r.result?.state === "sent") { ui.edit.delete(d.id); PKM.toast(t("tm.draft.sent"), { icon: "check" }); } });
    const go = (what, args) => act(`${what}:${d.id}`, what, args ?? { id: d.id }, merge);
    return el("div", { key: `d:${d.id}`, className: "tm-item" }, el("h4", { textContent: t("tm.draft.to", { name: d.name }) }), small(used(d)), d.q ? el("p", { className: "tm-quote", textContent: d.who ? `${d.who}: ${d.q}` : d.q }) : "",
      editing ? el("textarea", { key: "edit", className: "pkm-textarea", value: ui.edit.get(d.id), maxLength: 4000, "aria-label": t("tm.draft.to", { name: d.name }), oninput: e => ui.edit.set(d.id, e.target.value) }) : el("p", { className: "tm-text", textContent: d.text }),
      note ? el("p", { role: d.state === "due" ? undefined : "status", className: d.state === "outdated" ? "tm-small" : "", textContent: note }) : "", d.why && d.state === "ready" ? copyDetails(`copy:${d.id}`) : "", why(d), pics(d.pics),
      el("div", { className: "tm-row" },
        d.state === "due" ? [button(`draft.hold:${d.id}`, t("tm.auto.hold"), () => go("draft.hold"), { primary: true }), button(`now:${d.id}`, t("tm.auto.now"), () => send(d.text))] : "",
        d.state === "ready" || d.state === "sending" ? [button(`send:${d.id}`, t("tm.draft.send"), () => send(ui.edit.get(d.id) ?? d.text), { primary: true, disabled: busy }), editing ? "" : button(`edit:${d.id}`, t("tm.draft.edit"), () => { ui.edit.set(d.id, d.text); draw(); }, { disabled: busy })] : "",
        d.state === "outdated" ? button(`draft.renew:${d.id}`, t("tm.draft.renew"), () => go("draft.renew"), { primary: true }) : "",
        d.state === "due" ? "" : button(`draft.drop:${d.id}`, t("tm.draft.drop"), () => { ui.edit.delete(d.id); void go("draft.drop"); }, { disabled: busy })));
  }
  const merge = r => { const { result: _, ...now } = r ?? {}; take({ ...state, ...now }); };
  const why = d => { const parts = [d.said && t("tm.because", { why: d.said }), d.notes?.length && t("tm.notes.used", { list: d.notes.join("; ") })].filter(Boolean); return parts.length ? small(parts.join(" · ")) : ""; };
  /** Pictures in the messages: how many the model saw, how many not and why. */
  function pics(p) {
    if (!p || !p.seen && !p.left) return "";
    const text = [p.seen ? t("tm.pics.seen", { n: p.seen }) : "", p.left ? t("tm.pics.left", { n: p.left }) + (p.why && p.why !== "off" ? ` (${t(`tm.pics.${p.why}`)})` : "") : ""].filter(Boolean).join(" · ");
    return el("div", { className: "tm-row tm-small" }, el("span", { textContent: text }), p.why === "off" ? picsOn() : "");
  }
  const picsOn = () => el("button", { type: "button", className: "tm-link", textContent: t("tm.pics.on"), onclick: () => { ui.folded.set("model", true); go("settings"); } });
  /** What did not work, in words, and the rest to copy. */
  const trouble = (key, text, details) => el("div", { key, className: "tm-row" }, el("span", { className: "tm-grow", role: "status", textContent: text }), details ? button(`${key}:copy`, t("tm.copyDetails"), () => PKM.copy(details, { toast: t("tm.copied") })) : "");
  const copyDetails = key => state.details ? el("div", { className: "tm-row" }, button(key, t("tm.copyDetails"), () => PKM.copy(state.details, { toast: t("tm.copied") }))) : "";

  // ---- what was written in the user's name
  function answered() {
    const s = state, all = [...s.missed.map(m => ({ ...m, missed: true, id: `m:${m.at}:${m.name}` })), ...s.sent].sort((a, b) => b.at - a.at);
    if (!all.length && !s.chosen.some(c => c.mode === "auto")) return "";
    return card("answered", el("div", { className: "tm-row" }, el("h3", { className: "tm-grow", textContent: t("tm.answered") }), all.length ? button("forgetSent", t("tm.forget"), id => act(id, "auto", { forget: true })) : ""),
      all.length ? steadyList("answeredList", all.slice(0, ui.allSent ? 200 : 8), a => a.id, a => el("div", { key: `a:${a.id}`, className: "tm-item" },
        el("div", { className: "tm-row" }, el("h4", { className: "tm-grow", textContent: a.name }), el("span", { className: "tm-small", textContent: when(a.at) })),
        a.missed ? el("p", {}, el("strong", { textContent: t(`tm.missed.${a.state}`) }), a.state === "unknown" ? "" : ` ${reason(a)}`) : small([a.by === "you" ? t("tm.you.sent") : "", used(a)].filter(Boolean).join(" · ")),
        a.q ? el("p", { className: "tm-quote", textContent: a.who ? `${a.who}: ${a.q}` : a.q }) : "", a.text ? el("p", { className: "tm-text", textContent: a.text }) : "", a.missed ? "" : why(a), small(link(a.link, t(a.missed ? "tm.open" : "tm.sent.open")))), "tm-stack tm-tight", "div") : small(t("tm.answered.none")),
      all.length > 8 && !ui.allSent ? button("allSent", t("tm.more", { n: all.length - 8 }), () => { ui.allSent = true; draw(); }) : "");
  }
  function news() {
    const s = state;
    if (!s.heard.length) return "";
    return card("news", el("div", { className: "tm-row" }, el("h3", { className: "tm-grow", textContent: t("tm.new") }), button("forget", t("tm.forget"), id => act(id, "forget"))),
      steadyList("newsList", s.heard.slice(0, 10), h => `${h.at}:${h.name}:${h.from}`, h => el("li", { key: `n:${h.at}:${h.from}` }, el("span", { className: "tm-line" }, icon(ICON[h.kind]), el("span", { className: "tm-name", textContent: h.kind === "person" ? h.name || h.from : t("tm.news", { name: h.from || t("tm.somebody"), chat: h.name }) })), el("span", { className: "tm-small", textContent: when(h.at) }))));
  }

  // ---- the chosen ones: a line each; the rest opens under it
  function chosen() {
    const s = state, by = (a, b) => a.name.localeCompare(b.name), all = s.chosen.filter(c => !c.section).toSorted(by);
    if (!all.length && !s.sections.length) return "";
    return card("chosen", el("h3", { textContent: t("tm.chats") }), el("ul", { className: "tm-list" }, s.sections.map(x => {
      const on = ui.folded.get(`rule:${x.id}`) === true, its = s.chosen.filter(c => c.section === x.id).toSorted(by), name = sectionName(x);
      return el("li", { key: `sec:${x.id}` }, el("span", { className: "tm-line", title: name }, icon(x.pinned ? "pinned" : "folder"), el("span", { className: "tm-name", textContent: name }), el("span", { className: "tm-small tm-n", textContent: String(its.length) })), ruleOf(x), button(`moreSec:${x.id}`, t("tm.sec.more", { name }), () => { ui.folded.set(`rule:${x.id}`, !on); draw(); }, { only: true, glyph: on ? "chevron-down" : "chevron-right", "aria-expanded": String(on) }),
        on ? el("div", { className: "tm-panel" }, small(t("tm.sec.text")), x.left ? small(t("tm.sec.left", { n: x.left })) : "", its.length ? el("ul", { className: "tm-list" }, its.map(chosenLine)) : small(t("tm.sec.none"))) : "");
    }), all.map(chosenLine)));
  }
  const sectionName = x => x.pinned ? t("tm.pinned") : x.name || t("tm.section");
  /** One rule for all chats of a section. Never "Answer by PKM": that is chosen for one chat at a time. */
  const ruleOf = x => select(`rule:${x.id}`, state.sections.find(r => r.id === x.id)?.mode ?? "off", ["off", "tell", "draft"].map(m => [m, t(`tm.mode.${m}`)]), (v, node) => { const before = state.sections.find(r => r.id === x.id)?.mode ?? "off"; void act(`rule:${x.id}`, "section", { id: x.id, mode: v }).then(r => { if (!r) node.value = before; }); }, { "aria-label": t("tm.sec.rule", { name: sectionName(x) }), disabled: ui.busy.has(`rule:${x.id}`) });
  function chosenLine(c) {
    const s = state, on = ui.open === c.id;
    return el("li", { key: `c:${c.id}` }, lineName(c, c.until && !c.ended ? el("span", { className: "tm-small tm-until", textContent: t("tm.until", { date: until(c.until) }) }) : ""), sumButton(c), modeOf(c), button(`more:${c.id}`, t("tm.more.of", { name: nameOf(c) }), () => { ui.open = on ? "" : c.id; ui.threads = null; draw(); }, { only: true, glyph: on ? "chevron-down" : "chevron-right", "aria-expanded": String(on) }),
      c.ended ? el("div", { className: "tm-row tm-wide" }, el("span", { className: "tm-small tm-grow", textContent: t("tm.ended") }), button(`extend:${c.id}`, t("tm.ended.more", { n: DAYS }), id => act(id, "extend", { id: c.id, days: DAYS }))) : "",
      s.unrestored.includes(c.id) ? el("p", { className: "tm-small tm-wide", textContent: t("tm.mark.lost") }) : "", on ? panel(c) : "", under(c));
  }
  /** `inside`: it stands in a section with a rule. */
  function modeOf(c, inside = c.section || c.ruled) {
    const mode = c.section ? "section" : c.mode ?? state.chosen.find(x => x.id === c.id)?.mode ?? "off";
    return select(`mode:${c.id}`, mode, [...(inside ? ["section"] : []), ...MODES].map(m => [m, t(`tm.mode.${m}`)]), (v, node) => void setMode(c, v, mode, node), { "aria-label": t("tm.mode.of", { name: nameOf(c) }), disabled: ui.busy.has(`mode:${c.id}`) });
  }
  async function setMode(c, mode, before, node) {
    const args = { id: c.id, mode }, known = state.chosen.find(x => x.id === c.id);
    if (mode === "auto") {
      if (!state.agreed && !await PKM.confirm({ title: t("tm.auto.ask"), message: t("tm.auto.ask.text"), ok: t("tm.auto.ask.ok") })) { node.value = before; return; }
      args.confirm = true;
      if (!known?.auto) args.auto = { instruction: t("tm.auto.first") };
      ui.open = c.id;
    }
    if (!await act(`mode:${c.id}`, "listen", args)) node.value = before;
  }
  function panel(c) {
    const set = args => act(`set:${c.id}`, "listen", { id: c.id, ...args }), out = [tick("mention", t("tm.mention"), c.mention, v => set({ mention: v }))];
    if (c.kind !== "person") out.push(tick("all", t("tm.mention.all"), c.all, v => set({ all: v }), { disabled: !c.mention }));
    if (c.kind === "channel" && !c.thread) out.push(field(t("tm.scope"), select("scope", c.scope, ["mine", "all"].map(v => [v, t(`tm.scope.${v}`)]), v => set({ scope: v }))));
    if (c.mode === "auto" || c.ended) out.push(...autoFields(c));
    if (c.mode === "auto" || c.mode === "draft") out.push(tryIt(c));
    out.push(periods(c.id));
    if (c.kind !== "channel") out.push(el("div", { className: "tm-row" }, ["read", "unread"].map(v => button(`mark:${v}:${c.id}`, t(`tm.mark.${v}`), id => mark(id, { id: c.id, as: v }), { disabled: !WORKS.includes(state.phase) }))), small(t("tm.mark.hint")));
    return el("div", { key: "panel", className: "tm-panel" }, ...out);
  }
  function autoFields(c) {
    const a = c.auto, put = v => act(`set:${c.id}`, "listen", { id: c.id, auto: v }), waits = [...new Set([30, 60, 300, 900, a.waitSec])].sort((x, y) => x - y);
    const folders = [...new Set([...a.folders, ...(ui.folders ?? [])])].sort();
    return [c.ended ? "" : field(t("tm.until.label"), select(`until:${c.until}`, "", [["", until(c.until)], ...[1, 3, 7].map(n => [String(n), t(`tm.until.${n}`)])], v => v && act(`extend:${c.id}`, "extend", { id: c.id, days: Number(v) })), t("tm.until.hint")),
      field(t("tm.auto.instruction"), el("textarea", { key: "instruction", className: "pkm-textarea", value: a.instruction, maxLength: 600, placeholder: t("tm.auto.example"), onchange: e => put({ instruction: e.target.value }) }), t("tm.auto.instruction.hint")),
      el("div", { className: "tm-row" }, field(t("tm.auto.wait"), select("wait", String(a.waitSec), waits.map(n => [String(n), n < 60 ? t("tm.seconds", { n }) : t("tm.minutes", { n: Math.round(n / 60) })]), v => put({ waitSec: Number(v) }))), field(t("tm.auto.most"), el("input", { key: "most", className: "pkm-input tm-num", type: "number", min: "1", max: "20", value: String(a.perHour), onchange: e => put({ perHour: Number(e.target.value) }) }))),
      field(t("tm.auto.sign"), el("input", { key: "sign", type: "text", className: "pkm-input tm-wideinput", value: a.sign, maxLength: 80, onchange: e => put({ sign: e.target.value }) }), t("tm.auto.sign.hint")),
      el("div", { className: "tm-field" }, el("span", { textContent: t("tm.auto.notes") }), folders.length ? el("div", { className: "tm-pick" }, folders.map(f => tick(`f:${f}`, f, a.folders.includes(f), v => put({ folders: v ? [...a.folders, f] : a.folders.filter(x => x !== f) })))) : "", ui.folders ? "" : button("folders", t("tm.auto.notes.pick"), id => act(id, "folders", {}, r => { ui.folders = r.folders; })), el("small", { className: "tm-small", textContent: t("tm.auto.notes.hint") }))];
  }
  /** What would PKM do with this? Through the same rules and model; nothing is sent. */
  function tryIt(c) {
    const now = ui.tries.get(c.id) ?? { text: "", me: true, result: null }, keep = more => ui.tries.set(c.id, { ...ui.tries.get(c.id) ?? now, ...more }), r = now.result;
    const what = r && (r.end === "send" ? t("tm.try.send", { n: r.waitSec < 60 ? t("tm.seconds", { n: r.waitSec }) : t("tm.minutes", { n: Math.round(r.waitSec / 60) }) }) : r.end === "draft" ? r.asked ? t("tm.try.asked", { why: said(r.asked) }) : t("tm.try.draft") : t(`tm.try.${r.end}`));
    return fold(`try:${c.id}`, t("tm.try"), () => [small(t("tm.try.text")), el("textarea", { key: "tryText", className: "pkm-textarea", value: now.text, maxLength: 1500, placeholder: t("tm.try.example"), "aria-label": t("tm.try"), oninput: e => keep({ text: e.target.value }) }),
      el("div", { className: "tm-row" }, c.kind === "person" ? "" : tick("tryMe", t("tm.try.me"), now.me, v => keep({ me: v })), button(`try:${c.id}`, t("tm.try.go"), id => act(id, "try", { id: c.id, text: ui.tries.get(c.id)?.text ?? "", me: c.kind !== "person" && (ui.tries.get(c.id)?.me ?? true) }, r => keep({ result: r })), { wait: t("tm.drafting") })),
      r ? el("div", { className: "tm-item", role: "status" }, el("strong", { textContent: what }), r.model ? small(used(r)) : "", r.text ? el("p", { className: "tm-text", textContent: r.text }) : "", why(r)) : ""]);
  }
  async function mark(id, args) { await act(id, "mark", args, r => PKM.toast(r.marks.failed || !r.marks.marked ? t("tm.mark.failed") : t("tm.mark.done"), { icon: r.marks.failed || !r.marks.marked ? "error" : "check" })); }

  // ---- add
  function adder() {
    const s = state, open = wantsList();
    if (!list && !s.canList) return card("add", small(t("tm.reading")));
    if (!open) return el("div", { key: "addRow", className: "tm-row" }, button("add", t("tm.add"), () => { ui.adding = true; void loadList(); draw(); }, { glyph: "add" }));
    return card("add", el("h3", { textContent: t("tm.add") }), small(t("tm.add.text")),
      el("div", { className: "tm-row" }, el("input", { key: "search", className: "pkm-input tm-search", type: "search", value: ui.words, placeholder: t("tm.search"), "aria-label": t("tm.search"), autocomplete: "off", oninput: e => { ui.words = e.target.value; ui.most = PART; draw(); searchSoon(); } }), select("kind", ui.kind, [["", t("tm.kind.all")], ...KINDS.map(k => [k, t(`tm.kind.${k}`)])], v => { ui.kind = v; ui.most = PART; draw(); }, { "aria-label": t("tm.kind") })),
      el("div", { key: "adds", part: "adds", className: "tm-stack tm-tight" }, ...suggestions()));
  }
  const row = (c, inside = false) => {
    const has = state.chosen.find(x => x.id === c.id), extra = c.unread ? el("span", { className: c.count ? "pkm-count" : "tm-unread", textContent: c.count ? String(c.count) : "", title: t("tm.unread"), role: "img", "aria-label": c.count ? t("tm.unread.n", { n: c.count }) : t("tm.unread") }) : "";
    return el("li", { key: `r:${c.id}` }, lineName(c, extra), el("span", { className: "tm-small tm-when", textContent: c.at ? when(c.at) : "" }), has ? el("span", { className: "tm-small", textContent: t(`tm.mode.${has.mode}`) }) : modeOf(c, inside));
  };
  function section(key, title, items, more = "", inside = false) {
    if (!items.length) return "";
    return fold(`s:${key}`, [title, " ", el("span", { className: "tm-small", textContent: String(items.length) })], () => [more, el("ul", { className: "tm-list" }, (ui.words.trim() ? items : items.slice(0, ui.most)).map(c => row(c, inside))), !ui.words.trim() && items.length > ui.most ? button(`most:${key}`, t("tm.more", { n: items.length - ui.most }), () => { ui.most += PART * 2; draw(); }) : ""], true);
  }
  /** While searching: whole words first, then the beginning of a word, then the middle. */
  const best = items => {
    const words = ui.words.trim().toLowerCase();
    if (!words) return items.toSorted((a, b) => b.at - a.at);
    const rank = c => { const n = c.name.toLowerCase(), i = n.indexOf(words); return i < 0 ? 3 : i && /[\p{L}\p{N}]/u.test(n[i - 1]) ? 2 : 1; };
    return items.map((c, i) => [rank(c), i, c]).sort((a, b) => a[0] - b[0] || b[2].at - a[2].at || a[1] - b[1]).map(x => x[2]);
  };
  function suggestions() {
    if (!list) return [small(ui.loading ? t("tm.reading") : problem || t("tm.reading"))];
    const words = ui.words.trim().toLowerCase(), fits = (c, group = "") => (!ui.kind || c.kind === ui.kind) && (!words || `${c.name} ${group}`.toLowerCase().includes(words));
    if (ui.link) return [linkResult()];
    const by = new Map(list.chats.map(c => [c.id, c])), shown = new Set(), out = [];
    for (const g of list.groups) {
      const items = g.ids.map(id => by.get(id)).filter(c => c && fits(c, g.name));
      items.forEach(c => shown.add(c.id));
      const bulk = words ? "" : el("div", { key: `all:${g.id}`, className: "tm-row tm-rule" }, el("span", { className: "tm-grow", textContent: t("tm.sec.all") }), ruleOf(g));
      out.push(section(`g:${g.id}`, g.pinned ? t("tm.pinned") : g.name || t("tm.section"), items, [bulk, g.cut ? small(t("tm.section.cut", { n: g.ids.length })) : ""], state.sections.some(x => x.id === g.id)));
    }
    const rest = list.chats.filter(c => !shown.has(c.id) && fits(c)), recent = best(rest.filter(c => ui.old || words || !c.at || c.at > Date.now() - YEAR)), people = recent.filter(c => c.kind !== "channel"), channels = recent.filter(c => c.kind === "channel").sort((a, b) => Number(b.near === true) - Number(a.near === true) || b.at - a.at);
    const threads = (words ? ui.found ?? [] : list.threads).map(x => ({ ...x, kind: "channel", name: x.name ?? x.title })).filter(c => !ui.kind || ui.kind === "channel");
    out.push(section("people", t("tm.part.people"), people), section("threads", t(words ? "tm.part.found" : "tm.part.threads"), threads), section("channels", t("tm.part.channels"), channels));
    if (!ui.old && !words && rest.length > recent.length) out.push(el("div", { key: "oldRow", className: "tm-row" }, button("old", t("tm.older", { n: rest.length - recent.length }), () => { ui.old = true; draw(); })));
    return out.some(Boolean) ? out : [small(t(ui.searching ? "tm.searching" : "tm.none"))];
  }
  function linkResult() {
    const l = ui.link;
    if (!l.id) return small(l.why ? t(`tm.link.${["not-teams", "not-this-kind", "other-company", "no-chat"].includes(l.why) ? l.why : "not-this-kind"}`) : t("tm.searching"));
    if (l.missing && !l.why) return el("div", { className: "tm-stack tm-tight" }, el("p", { textContent: t("tm.link.missing", { name: l.name }) }), el("div", { className: "tm-row" }, button("loadThread", t("tm.link.load"), id => act(id, "find", { text: ui.words, load: true }, r => { ui.link = r.link; }), { primary: true, wait: t("tm.loading", { name: l.name }) })));
    if (l.missing) return trouble("linkFailed", t("tm.link.failed", { why: reason(l) }), l.details);
    return el("ul", { className: "tm-list" }, row({ id: l.id, kind: l.kind, name: l.name, at: 0 }));
  }
  let timer = 0;
  function searchSoon() {
    clearTimeout(timer);
    const text = ui.words.trim(), isLink = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
    if (!isLink) ui.link = null;
    ui.found = null;
    ui.searching = isLink || text.length >= 3;
    if (!ui.searching) return;
    timer = setTimeout(async () => {
      try { const r = await call("find", { text }); if (ui.words.trim() !== text) return; ui.found = r.threads; ui.link = r.link ?? null; } catch (error) { fail(error); }
      ui.searching = false;
      draw();
    }, 500);
  }

  // ==== Summaries ====================================================================================================================
  const POINTS = ["asked", "decided", "open", "news"];
  /** On a line: only what is new. */
  function sumButton(c) {
    const running = state.summing.includes(c.id), n = c.unloaded ? null : c.fresh, none = n === 0;
    const name = running ? t("tm.sum.busy") : none ? t("tm.sum.none") : c.unloaded ? t("tm.sum.load", { name: nameOf(c) }) : t("tm.sum.of", { name: nameOf(c), n: n ?? "" });
    return el("button", { key: `sum:${c.id}`, type: "button", className: "pkm-btn tm-sum", title: name, "aria-label": name, disabled: running || none || !WORKS.includes(state.phase), onclick: () => { ui.closed.clear(); void act(`sum:${c.id}`, "summarize", { id: c.id, span: "new" }); } }, icon(running ? "loading codicon-modifier-spin" : "list-unordered"), el("span", { className: "tm-word", textContent: ` ${t("tm.sum")}` }), n ? ` ${n >= 300 ? "300+" : n}` : "");
  }
  /** Under the line: the newest summary of exactly this one. The same entry as on the tab. */
  function under(c) {
    const s = state.summaries.find(x => x.chat === c.id), f = state.sumFailed?.chat === c.id ? state.sumFailed : null;
    if (f && !state.summing.length) return el("p", { className: "tm-small tm-wide", role: "status", textContent: t(`tm.sum.${f.why}`) });
    if (!s || ui.closed.has(s.id) || Date.now() - s.at > 86_400_000) return "";
    return el("div", { key: `u:${s.id}`, className: "tm-panel" }, block(s, s.blocks[0], true), el("div", { className: "tm-row tm-end" }, button(`close:${s.id}`, t("tm.close"), () => { ui.closed.add(s.id); draw(); })));
  }
  function periods(id) {
    const span = ui.spans.get(id) ?? "read", from = ui.from.get(id) ?? new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10), busy = state.summing.includes(id || "all");
    return el("div", { key: `periods:${id}`, className: "tm-row" }, button(`period:${id}`, busy ? t("tm.sum.busy") : t(id ? "tm.sum" : "tm.sum.all"), b => act(b, "summarize", { id, span: span === "since" ? new Date(`${from}T00:00`).getTime() : span }), { disabled: busy || !WORKS.includes(state.phase) }),
      select(`span:${id}`, span, ["read", "today", "week", "since"].map(v => [v, t(`tm.sum.${v}`)]), v => { ui.spans.set(id, v); draw(); }, { "aria-label": t("tm.sum.span") }), span === "since" ? el("input", { key: "from", className: "pkm-input", type: "date", value: from, "aria-label": t("tm.sum.since"), onchange: e => ui.from.set(id, e.target.value) }) : "");
  }
  const point = (p, chat = "") => el("li", {}, `${p.text} `, el("span", { className: "tm-small" }, link(p.link, [chat, p.who || t("tm.you"), when(p.at)].filter(Boolean).join(", "))));
  /** One chat's part. `alone`: it is all of the summary, so model and credits stand here. */
  function block(s, b, alone) {
    if (!b) return "";
    const facts = [b.messages ? t("tm.sum.count", { n: b.messages }) : "", b.from ? t("tm.sum.after", { date: when(b.from) }) : ""].filter(Boolean).join(" · "), limits = [b.since ? t("tm.sum.from", { date: day(b.since) }) : "", b.cut ? t("tm.sum.cut") : "", b.seen ? t("tm.sum.seen", { n: b.seen }) : "", b.parts ? t("tm.sum.parts", { n: b.parts }) : ""].filter(Boolean).join(" ");
    const marks = b.chat && b.kind !== "channel" && b.messages, items = [
      ...(marks ? [button(`sr:${s.id}:${b.chat}`, t("tm.mark.read"), id => mark(id, { summary: s.id, chat: b.chat, as: "read" }), { only: true, glyph: "mail-read" }), button(`su:${s.id}:${b.chat}`, t("tm.mark.unread"), id => mark(id, { summary: s.id, chat: b.chat, as: "unread" }), { only: true, glyph: "mail" })] : []),
      ...(b.chat && b.since && state.chosen.some(c => c.id === b.chat) ? [button(`so:${s.id}:${b.chat}`, t("tm.sum.older"), id => act(id, "summarize", { id: b.chat, span: Math.min(b.from, b.since - 14 * 86_400_000), older: true }), { only: true, glyph: "history" })] : []),
      ...(alone ? [button(`sd:${s.id}`, t("tm.forget"), id => act(id, "summaries", { drop: s.id }), { only: true, glyph: "trash" })] : [])];
    return el("div", { key: `b:${b.chat || b.name}`, className: "tm-item" }, el("div", { className: "tm-row" }, el("h4", { className: "tm-line" }, icon(ICON[b.kind] ?? "comment"), el("span", { className: "tm-grow", textContent: b.name || t("tm.noName", { kind: "" }) })), ...items),
      small([alone ? used(s) : "", facts].filter(Boolean).join(" · ")), limits ? small(limits) : "", b.blind === "off" || b.blind && b.blind !== "failed" ? el("div", { className: "tm-row tm-small" }, b.blind === "off" ? picsOn() : t(`tm.pics.${b.blind}`)) : "",
      b.missing ? trouble(`bm:${s.id}:${b.chat}`, t("tm.sum.missing", { why: reason(b.missing) }), b.missing.details) : "",
      b.points.length ? POINTS.filter(k => b.points.some(p => p.kind === k)).map(k => [el("strong", { textContent: t(`tm.point.${k}`) }), el("ul", { className: "tm-points" }, b.points.filter(p => p.kind === k).map(p => point(p)))]) : b.missing ? "" : el("p", { textContent: t("tm.sum.empty") }));
  }
  function summaryCard(s) {
    if (s.chat || s.blocks.length === 1) return card(`sum:${s.id}`, block(s, s.blocks[0], true));
    const full = s.blocks.filter(b => b.points.length || b.missing), quiet = s.blocks.filter(b => !b.points.length && !b.missing), mine = s.blocks.flatMap(b => b.points.filter(p => p.kind === "asked").map(p => [p, b.name]));
    const canMark = s.blocks.some(b => b.chat && b.kind !== "channel" && b.messages);
    return card(`sum:${s.id}`, el("div", { className: "tm-row" }, el("h3", { className: "tm-grow", textContent: `${t(s.daily ? "tm.sum.daily" : "tm.sum.title")} · ${when(s.at)}` }),
        canMark ? [button(`ar:${s.id}`, t("tm.mark.read.all"), id => mark(id, { summary: s.id, as: "read" }), { only: true, glyph: "mail-read" }), button(`au:${s.id}`, t("tm.mark.unread.all"), id => mark(id, { summary: s.id, as: "unread" }), { only: true, glyph: "mail" })] : "", button(`sd:${s.id}`, t("tm.forget"), id => act(id, "summaries", { drop: s.id }), { only: true, glyph: "trash" })),
      small([used(s), t("tm.sum.count", { n: s.blocks.reduce((n, b) => n + b.messages, 0) })].filter(Boolean).join(" · ")),
      mine.length ? el("div", { key: "mine", className: "tm-item" }, el("h4", { textContent: t("tm.sum.mine") }), el("ul", { className: "tm-points" }, mine.map(([p, name]) => point(p, name)))) : "",
      ...full.map(b => block(s, { ...b, points: b.points.filter(p => p.kind !== "asked") }, false)).filter((_, i) => full[i].missing || full[i].points.some(p => p.kind !== "asked")),
      quiet.length ? small(t("tm.sum.quiet", { list: quiet.map(b => b.name).join(", ") })) : "");
  }
  function summaries() {
    const s = state;
    if (s.phase === "off") return [card("notyet", el("p", { textContent: t("tm.first") }), el("div", { className: "tm-row" }, button("goGeneral", t("tm.tab.general"), () => go("general"))))];
    if (begins()) return [starts(), ...s.summaries.map(summaryCard)];
    if (!s.chosen.length && !s.summaries.length) return [card("nochats", el("p", { textContent: t("tm.sum.choose") }), el("div", { className: "tm-row" }, button("goAuto", t("tm.tab.auto"), () => go("auto"))))];
    const f = s.sumFailed;
    return [card("make", periods(""), s.loading ? small(t("tm.loading", { name: s.loading })) : "", f && !s.summing.length ? el("p", { role: "status", textContent: t(`tm.sum.${f.why}`) }) : "", s.daily ? small(t("tm.sum.dailyAt", { time: s.daily })) : ""), ...s.summaries.map(summaryCard), s.summaries.length ? small(t("tm.mark.hint")) : ""];
  }

  // ==== Settings =====================================================================================================================
  const size = bytes => bytes ? bytes >= 1e9 ? t("tm.gb", { n: number(bytes / 1e9, 1) }) : t("tm.mb", { n: Math.round(bytes / 1e6) }) : "?";
  function settings() {
    const s = state, u = s.usage;
    if (!ui.models && !ui.asking) { ui.asking = true; void call("models").then(m => { ui.models = m; draw(); }, () => undefined); }
    const m = ui.models, inCredits = m?.inCredits ?? u.inCredits, time = (key, value, label, change) => el("input", { key, className: "pkm-input", type: "time", value, "aria-label": label, onchange: e => change(e.target.value) });
    const amount = inCredits ? el("div", { className: "tm-row" }, el("input", { key: "credits", className: "pkm-input tm-num", type: "number", min: "0", step: "1", value: String(u.creditLimit), "aria-label": t("tm.limit.credits"), onchange: e => act("credits", "model", { credits: Number(e.target.value) }, r => { ui.models = r; void look(); }) }), el("span", { className: "tm-small", textContent: t("tm.used", { n: credits(u.credits) }) }))
      : el("div", { className: "tm-row" }, el("input", { key: "tokens", className: "pkm-input tm-num", type: "number", min: "0", step: "10000", value: String(u.tokenLimit), "aria-label": t("tm.limit.tokens"), onchange: e => act("tokens", "model", { tokens: Number(e.target.value) }, r => { ui.models = r; void look(); }) }), el("span", { className: "tm-small", textContent: t("tm.used", { n: t("tm.tokens", { n: number(u.tokens) }) }) }));
    const from = s.quiet[0], to = s.quiet[1], facts = [[t("tm.fact.allowed"), s.allowedAt && t("tm.fact.allowedText", { date: day(s.allowedAt) })], [t("tm.fact.write"), s.writeSince && t("tm.fact.allowedText", { date: day(s.writeSince) })], [t("tm.fact.memory"), s.memory && size(s.memory)], [t("tm.fact.browser"), s.uses]].filter(f => f[1]);
    return [
      fold("model", [t("tm.settings.model"), m?.used || m?.picked ? el("span", { className: "tm-small", textContent: ` · ${m.used || m.picked}` }) : ""], () => [field(t("tm.model"), select("model", m?.picked ?? "", [["", m?.used && !m.picked ? t("tm.model.auto", { name: m.used }) : t("tm.model.pkm")], ...(m?.models ?? []).map(x => [x.id, x.label])], v => act("model", "model", { model: v }, r => { ui.models = r; }))),
        el("div", { className: "tm-field" }, tick("pictures", t("tm.pics.set"), s.pictures, v => act("pictures", "model", { pictures: v }, r => { ui.models = r; void look(); })), el("small", { className: "tm-small", textContent: t(s.pictures && m && !m.sees ? "tm.pics.blind" : "tm.pics.hint") })),
        el("div", { className: "tm-field" }, el("span", { textContent: t(inCredits ? "tm.limit.credits" : "tm.limit.tokens") }), amount), u.full ? el("p", { role: "status", textContent: t("tm.used.full") }) : "", small(t("tm.settings.text"))], true),
      card("answers", el("h3", { textContent: t("tm.settings.answers") }), el("div", { className: "tm-field" }, el("span", { textContent: t("tm.quiet") }), el("div", { className: "tm-row" }, time("quietFrom", from, t("tm.quiet.from"), v => v && act("quiet", "auto", { from: v, to })), el("span", { "aria-hidden": "true", textContent: "–" }), time("quietTo", to, t("tm.quiet.to"), v => v && act("quiet", "auto", { from, to: v })))),
        field(t("tm.tell"), select("tell", s.tell, ["now", "hour", "day"].map(v => [v, t(`tm.tell.${v}`)]), v => act("tell", "auto", { tell: v })), t("tm.tell.hint")), field(t("tm.daily"), time("daily", s.daily, t("tm.daily"), v => act("daily", "summaries", { daily: v })))),
      s.phase === "off" ? "" : card("runs", el("h3", { textContent: t("tm.runs") }), field(t("tm.runs.how"), select("every", String(s.every), [0, 2, 5, 10, 30].map(n => [String(n), n ? t("tm.runs.every", { n }) : t("tm.runs.open")]), v => act("every", "runs", { every: Number(v) })), s.every ? t("tm.runs.late", { n: s.every }) : ""),
        s.every ? "" : field(t("tm.look"), select("rare", String(s.rare), [["false", t("tm.look.usual")], ["true", t("tm.look.rare")]], v => act("rare", "runs", { rare: v === "true" })), t("tm.look.hint")), facts.length ? el("dl", { className: "pkm-facts" }, facts.map(([a, b]) => el("div", {}, el("dt", { textContent: a }), el("dd", { textContent: b })))) : ""),
      s.phase === "off" || s.phase === "asked" ? "" : fold("faults", t("tm.faults"), faults)];
  }
  function faults() {
    const s = state, r = s.test?.result;
    return [el("div", { className: "tm-row" }, button("test", t("tm.test"), id => act(id, "test"), { disabled: !s.canWrite, wait: t("tm.draft.sending") }), button("copyFault", t("tm.copyDetails"), () => PKM.copy(s.details, { toast: t("tm.copied") }), { disabled: !s.details })),
      r ? r.state === "sent" ? el("p", { role: "status", textContent: t("tm.test.sent") }) : trouble("testFailed", r.state === "unknown" ? t("tm.own.unknown") : t("tm.test.failed", { why: reason(r) }), r.details) : s.write === "asked" && !s.ownAsking ? el("p", { role: "status", textContent: t("tm.is.asked") }) : "",
      small(t("tm.check.text")), el("div", { className: "tm-row" }, button("check", t("tm.check"), id => act(id, "check", {}, r => { ui.check = r.text; }), { disabled: !s.canCheck, wait: t("tm.checking") }), s.wait ? small(t("tm.check.wait", { n: s.wait })) : button("measure", t("tm.measure"), id => act(id, "measure"), { disabled: !WORKS.includes(s.phase) })),
      s.wait ? "" : small(t("tm.measure.text")),
      ui.check ? [el("pre", { className: "tm-result", tabIndex: 0, textContent: ui.check }), el("div", { className: "tm-row" }, button("copy", t("tm.copy"), () => PKM.copy(ui.check, { toast: t("tm.copied") })))] : ""];
  }

  // ==== the page =====================================================================================================================
  const VIEW = { general, auto, summaries, settings };
  const waits = () => ({ auto: state.drafts.filter(d => d.state !== "due" && d.state !== "sending").length + state.missed.filter(m => m.state !== "draft").length + state.chosen.filter(c => c.paused).length + (state.notice.told || state.notice.ends ? 1 : 0), general: ["sign-in", "asked", "changed", "stopped"].includes(state.phase) ? 1 : 0 });
  function draw() {
    if (!state) { if (problem) PATCH($("page"), [small(problem)]); return; }
    if (!tab) { const w = waits(); tab = state.phase === "off" ? "general" : w.general ? "general" : w.auto ? "auto" : TABS.includes(localStorage.getItem("pkm.teams.tab")) ? localStorage.getItem("pkm.teams.tab") : state.chosen.length ? "auto" : "general"; }
    const w = waits();
    PATCH($("tabs"), TABS.map(id => el("button", { key: id, id: `tab-${id}`, type: "button", role: "tab", "aria-selected": String(tab === id), "aria-controls": "page", tabIndex: tab === id ? 0 : -1, onclick: () => go(id), onkeydown: keys }, el("span", { textContent: t(`tm.tab.${id}`) }), w[id] ? [" ", el("span", { className: "pkm-count", textContent: String(w[id]), "aria-label": t("tm.tab.waits", { n: w[id] }) })] : "")));
    const away = AWAY.includes(state.phase) && state.known && tab !== "general";
    PATCH($("page"), [away ? el("p", { key: "away", className: "tm-small", role: "status", textContent: t("tm.reconnecting") }) : "", state.oldBrowser ? el("p", { key: "old", className: "tm-small", textContent: t("tm.oldBrowser") }) : "", ...VIEW[tab]()]);
    const attr = (e, k, v) => { if (e.getAttribute(k) !== v) e.setAttribute(k, v); }, text = (e, v) => { if (e.textContent !== v) e.textContent = v; };
    attr($("page"), "aria-labelledby", `tab-${tab}`);
    text($("chip"), t(`tm.chip.${state.phase}`));
    attr($("chip"), "class", `pkm-chip ${TONE[state.phase] ?? "idle"}`);
    text($("updated"), updated ? t("tm.updated", { time: new Date(updated).toLocaleTimeString(lang(), { timeStyle: "short" }) }) : "");
  }
  /** The user chose a tab. */
  function go(id) {
    tab = id;
    try { localStorage.setItem("pkm.teams.tab", id); } catch { /* not kept */ }
    draw();
    if (id === "auto") { void call("looked").catch(() => undefined); void call("seen").catch(() => undefined); if (!list && wantsList()) void loadList(); }
    if (id === "summaries") void call("seen").catch(() => undefined);
  }
  /** Arrows between the tabs, as in any row of tabs. The user pressed a key: here the focus moves. */
  function keys(e) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key], at = TABS.indexOf(tab), next = e.key === "Home" ? TABS[0] : e.key === "End" ? TABS.at(-1) : step ? TABS[(at + step * (getComputedStyle(document.body).direction === "rtl" ? -1 : 1) + TABS.length) % TABS.length] : null;
    if (!next) return;
    e.preventDefault();
    go(next);
    $(`tab-${next}`).focus();
  }
  const surface = id => { if (TABS.includes(id)) { tab = id; draw(); } };

  document.addEventListener("pointerover", e => { const name = e.target.closest?.("[data-part]")?.dataset.part ?? ""; if (name !== over) { const left = over; over = name; if (left) draw(); } });
  document.documentElement.addEventListener("pointerleave", () => { if (over) { over = ""; draw(); } });
  $("refresh").onclick = () => { orders.clear(); over = ""; void look().then(() => { updated = Date.now(); draw(); if (list) void loadList(); }); };
  setInterval(() => { if (!document.hidden && tab === "auto" && state?.drafts.some(d => d.state === "due")) draw(); }, 1000);
  addEventListener("pkm:locale", () => draw());
  addEventListener("message", e => { if (e.source === parent && e.data?.type === "pkm.surface") surface(e.data.surface); });
  PKM.events(["teams.*"], () => { if (!document.hidden) void look(); });
  // Coming back: what was there is there at once, and then brought up to date in its place.
  let dropped = 0;
  const back = () => { clearTimeout(dropped); void look().then(() => { if (tab === "auto" && state) { void call("looked").catch(() => undefined); void call("seen").catch(() => undefined); if (wantsList()) void loadList(); } }); };
  PKM.onShow(back);
  document.addEventListener("visibilitychange", () => { if (document.hidden) { clearTimeout(dropped); dropped = setTimeout(() => { list = null; ui.found = ui.link = null; }, KEEP_NAMES_MS); } });
  tab = TABS.includes(new URLSearchParams(window.PKM_QUERY ?? location.search).get("surface")) ? new URLSearchParams(window.PKM_QUERY ?? location.search).get("surface") : "";
  back();
})();
