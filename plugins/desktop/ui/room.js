// The Showroom: every test of mouse and keyboard on one line, with the newest result of each, and the past runs in the same list. The plugin
// runs them and keeps what was measured (hands.ts); here it is put into words.
const Room = (() => {
  const $ = id => document.getElementById(id), t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.desktop", method, args);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter(Boolean)); return e; };
  const failed = error => PKM.toast(error?.message ?? String(error), { icon: "error" });
  const language = () => document.documentElement.lang || undefined;
  const n = value => Number(value).toLocaleString(language());
  const date = at => new Date(at).toLocaleString(language(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  const BASIC = ["screens", "across", "text", "clicks", "basic", "signature", "slow", "quiet", "fingers", "stop"];
  const GROUPS = [["basic", [["", BASIC]]], ["advanced", [["drawing", ["solids", "still", "own"]], ["shooting", ["pops"]], ["fast", ["packet"]]]]];
  const ADVANCED = GROUPS[1][1].flatMap(([, ids]) => ids).filter(id => id !== "own");
  /** These draw or show the same again when they get the number of that run. */
  const SEEDED = ["basic", "signature", "solids", "still", "pops", "packet"];

  let state = null, at = "now", old = null, open = null;
  const pictures = new Map();
  const api = { possible: null, changed: () => undefined, /** What was chosen is no longer shown. */ leaves: () => undefined, get at() { return at; } };

  // ---- what was measured, in words ----
  /** Several ways drawn at the same time are told one by one. */
  const single = drawn => (drawn ?? []).flatMap(d => d.parts ?? [d]).filter(d => !d.why);
  /** What is said about one test: pairs of what, and what came of it. */
  function about(id, m) {
    const rows = [], part = (key, vars) => t(`dc.hands.${key}`, vars), add = (key, text) => text && rows.push([part(key), text]);
    const drawn = d => d && (d.way === "sketch" ? part("sketched", { bright: n(d.bright), lines: n(d.lines), strokes: n(d.strokes), seconds: n(d.seconds) })
      : d.lost || d.strokes !== d.arrived ? part("lost", { n: n(d.lost), of: n(d.points) }) : part("drawn", { strokes: n(d.strokes), points: n(d.points), seconds: n(d.seconds), largest: n(d.largest), mean: n(d.mean) }) + (d.merged ? ` ${part("merged", { n: n(d.merged) })}` : ""));
    if (id === "screens") for (const s of m.screens ?? []) rows.push([part("screen", { n: s.number, scale: Math.round(s.scale * 100) }), part("hits", { ok: s.hits.within1, of: s.hits.of }) + (s.lost ? ` ${part("lost", { n: n(s.lost), of: n(s.of) })}` : "")]);
    if (id === "across" && m.across) add("across", m.across.lost || !m.across.whole ? part("lost", { n: n(m.across.lost), of: n(m.across.of) }) : part("fine"));
    const d = m.drawings?.find(d => d.name === id);
    if (d) add("result", drawn(d));
    if (id === "basic" && m.long) add("line", m.long.lost || !m.long.whole ? part("lost", { n: n(m.long.lost), of: n(m.long.points) }) : part("whole", { of: n(m.long.points), rate: n(Math.round(m.long.points / Math.max(m.long.seconds, 0.1))) }));
    if (id === "own") for (const d of single(m.drawn)) rows.push([part(`w.${d.way}`), d.like === undefined ? part("sketched", { bright: n(Math.round(d.bright)), lines: n(Math.round(d.lines)), strokes: n(d.strokes), seconds: n(d.seconds) }) : part("alike", { like: n(Math.round(d.like)), strokes: n(d.strokes), seconds: n(d.seconds) })]);
    if (id === "slow" && m.slow) add("slow", m.slow.perSecond ? part("rate", { rate: n(m.slow.perSecond) }) : part("never"));
    if (id === "text" && m.text) {
      add("typed", m.text.wrong === 0 ? part("right", { of: n(m.text.characters), rate: n(m.text.perSecond) }) : part("wrong", { n: n(m.text.wrong), of: n(m.text.characters) }));
      const names = new Intl.DisplayNames([language() || "en"], { type: "language" }), tongue = l => ["emoji", "rare", "code"].includes(l.name) ? part(`l.${l.name}`) : names.of(l.name);
      const right = l => `${tongue(l)} ${n(l.right)}/${n(l.of)}`, wrong = l => part("place", { name: tongue(l), at: n(l.at ?? 1), wanted: l.wanted ?? "", got: l.got ?? "" });
      if (m.text.tongues) add("languages", [m.text.tongues.map(right).join(", "), ...m.text.tongues.filter(l => l.right !== l.of).map(wrong)].join(". "));
      for (const [key, r] of [["caps", m.text.caps], ["method", m.text.method]]) if (r) add(key === "caps" ? key : r.on ? "method-on" : "method-off", r.wrong ? [part("wrong", { n: n(r.wrong), of: n(r.of) }), ...r.bad.map(wrong)].join(" ") : part("nothing-wrong", { of: n(r.of) }));
    }
    if (id === "clicks" && m.kinds) {
      add("kinds", m.kinds.wrong.length ? part("not", { names: m.kinds.wrong.map(k => part(`k.${k.toLowerCase().replace(/\W+/g, "-")}`)).join(", ") }) : part("all", { of: m.kinds.of }));
      if (m.kinds.taken?.length) add("shortcut", part("taken", { names: m.kinds.taken.join(", ") }));
    }
    if (id === "pops" && m.pops) {
      const p = m.pops, all = { ...p, ms: p.limit ?? p.shortest, px: p.small, v: p.speed }, vars = Object.fromEntries(Object.entries(all).filter(([, v]) => typeof v === "number").map(([k, v]) => [k, n(v)]));
      add("result", [...(vars.ms ? [part(p.screen ? "pops-screen" : "pops-limit", { frame: "?", ...vars })] : []), ...(vars.px ? [part("pops-small", vars)] : []), ...(vars.v ? [part("pops-fast", vars)] : []), part("pops-hits", vars), ...(vars.see ? [part("pops-parts", { find: 0, click: 0, ...vars })] : []), ...(p.beside ? [part("pops-beside", { n: n(p.beside) })] : [])].join(" "));
    }
    if (id === "packet" && m.packet) { const p = m.packet; add("result", [part("packet-is", { opened: n(p.opened), of: n(p.of), messages: n(p.messages), click: n(p.click ?? 0), open: n(p.open ?? 0) }), ...(p.wrong ? [part("packet-wrong", { n: n(p.wrong) })] : [])].join(" ")); }
    if (id === "stop") {
      for (const by of ["mouse", "esc"]) if (m.stop?.[by]) add(by, m.stop[by].tried ? part("ms", { noticed: n(m.stop[by].noticed), ms: n(m.stop[by].ms), n: n(m.stop[by].doubtful) }) + (m.stop[by].down.length ? ` ${part("down", { names: m.stop[by].down.join(", ") })}` : "") : part("untried"));
      if (m.dies) add("dies", m.dies.isDown ? part("down", { names: "Shift" }) : part("free"));
    }
    if (id === "quiet") for (const q of m.quiet ?? []) add(q.way, !q.works ? part("no") : [part("yes"), q.movesPointer ? part("moves") : part("stays"), ...(q.takesFocus ? [part("focus")] : [])].join(" "));
    if (id === "fingers" && m.fingers) {
      for (const r of m.fingers.rows) rows.push([part("fingers-n", { n: n(r.n) }), r.error ? part("fingers-none", { why: r.error }) : [part("fingers-is", { whole: n(r.whole), n: n(r.n), rate: n(r.rate) }), ...(r.takesFocus ? [part("fingers-taken")] : []), ...(r.down ? [part("fingers-down", { n: n(r.down) })] : [])].join(" ")]);
      if (m.fingers.stop) rows.push([part("fingers-stop"), m.fingers.stop.stopped && !m.fingers.stop.down ? part("fingers-up") : part("fingers-down", { n: n(m.fingers.stop.down) })]);
    }
    return rows;
  }
  /** The one number that matters. */
  function figure(id, m) {
    const d = m.drawings?.find(d => d.name === id), of = (a, b) => `${n(a)} / ${n(b)}`, sum = (all, f) => all.reduce((s, x) => s + f(x), 0), pc = v => `${n(Math.round(v))} %`;
    if (id === "still") return d ? pc(Math.min(d.bright, d.lines)) : "";
    if (d) return `${n(d.largest)} px`;
    if (id === "own") return m.drawn?.length ? pc(Math.max(0, ...single(m.drawn).map(d => d.like ?? Math.min(d.bright, d.lines)))) : "";
    if (id === "screens") return m.screens?.length ? of(sum(m.screens, s => s.hits.within1), sum(m.screens, s => s.hits.of)) : "";
    if (id === "across") return m.across ? of(m.across.of - m.across.lost, m.across.of) : "";
    if (id === "text") return !m.text ? "" : m.text.wrong ? of(m.text.characters - m.text.wrong, m.text.characters) : m.text.perSecond ? `${n(m.text.perSecond)}/s` : "";
    if (id === "clicks") return m.kinds ? of(m.kinds.of - m.kinds.wrong.length, m.kinds.of) : "";
    if (id === "slow") return m.slow?.perSecond ? `${n(m.slow.perSecond)}/s` : "";
    if (id === "quiet") return m.quiet?.length ? of(m.quiet.filter(q => q.works).length, m.quiet.length) : "";
    if (id === "fingers") { const r = m.fingers?.rows.at(-1); return r ? of(r.whole, r.n) : ""; }
    if (id === "stop") { const ms = m.stop?.mouse?.noticed ?? m.stop?.itself?.ms; return ms === undefined ? "" : `${n(ms)} ms`; }
    if (id === "pops") return m.pops ? m.pops.limit ? `${n(m.pops.limit)} ms` : of(m.pops.hit, m.pops.of) : "";
    if (id === "packet") return m.packet ? of(m.packet.opened, m.packet.of) : "";
    return "";
  }
  /** "Best 9.4 s, last 12.9 s". */
  function trend(id, one) {
    if (typeof one?.best !== "number" || typeof one.value !== "number" || one.best === one.value) return "";
    const unit = v => ["pops", "packet", "stop"].includes(id) ? `${n(v)} ms` : ["text", "slow"].includes(id) ? `${n(v)}/s` : `${n(v)} s`;
    return t("dc.room.best", { best: unit(one.best), last: unit(one.value) });
  }
  const name = id => t(`dc.test.${id}`);

  // ---- doing it ----
  async function run(b, how) {
    const restore = PKM.busy(b);
    try { await call("hands.test", how); at = "now"; api.leaves(); } catch (error) { failed(error); } finally { restore(); await refresh(); }
  }
  const small = (icon, label, act) => { const b = el("button", { type: "button", className: "pkm-btn icon", title: label }, el("span", { className: `codicon codicon-${icon}` })); b.setAttribute("aria-label", label); b.onclick = () => act(b); return b; };
  const button = (text, act, cls = "") => { const b = el("button", { type: "button", className: `pkm-btn${cls}`, textContent: text }); b.onclick = () => act(b); return b; };

  /** Of one run or of now: what is shown. `one(id)`: its result; `m`: what was measured. */
  function view() {
    const r = state?.running;
    if (at !== "now") { const run = old?.id === at ? old : null; return { past: true, run, m: run?.table ?? {}, one: id => run?.items[id], shown: id => !!run?.items[id] || run?.table.skipped?.[id] }; }
    // While it runs: what is measured already is new, the rest waits.
    if (r) return { r, m: r.table ?? {}, one: id => id in r.ended ? { ok: r.ended[id] } : undefined, shown: () => true };
    return { m: state?.table ?? {}, one: id => state?.table?.items?.[id], shown: () => true };
  }
  function picture(id, runId) {
    const key = `${runId}/${id}`, src = () => { if (!pictures.has(key)) pictures.set(key, call("hands.picture", { id: runId, test: id }).then(r => `data:image/jpeg;base64,${r.data}`)); return pictures.get(key); };
    const img = el("img", { alt: name(id) }), b = el("button", { type: "button", className: "dc-thumb dc-shot" }, img);
    b.setAttribute("aria-label", t("dc.saw.large", { step: name(id) }));
    void src().then(data => { img.src = data; }, () => b.remove());
    b.onclick = () => Saw.enlarge([{ look: { step: name(id) }, src }]);
    return b;
  }
  function item(id, v) {
    const { r, m, past, run: whole } = v, one = v.one(id), running = r?.test === id && !(id in r.ended && id !== "stop"), waits = r?.asked.includes(id) && !one, opened = open === id && !running;
    const skipped = m.skipped?.[id], [icon, cls, said] = running ? ["loading", "codicon-modifier-spin", "running"] : one ? one.ok ? ["pass", "dc-ok", "ok"] : ["error", "dc-bad", "bad"] : ["circle-large-outline", "pkm-muted", "not"];
    const why = one && !one.ok ? t(`dc.bad.${id}`) : over(id, one) ? t("dc.room.over", { s: n(one.seconds), of: n(state.budget[id]) }) : skipped ? t("dc.room.one-screen") : !one && id === "own" ? t("dc.room.own") : id === "stop" && !past && (!one || running) ? t("dc.room.you") : "";
    const mark = el("span", { className: `codicon codicon-${icon} ${cls}` });
    mark.setAttribute("role", "img");
    mark.setAttribute("aria-label", t(`dc.room.is.${said}`));
    const line = el("button", { type: "button", className: "dc-line" }, mark, el("strong", { textContent: name(id) }), el("span", { className: "dc-figure pkm-muted", dir: "ltr", textContent: one ? figure(id, m) : waits ? "…" : "" }), why ? el("span", { className: `dc-why ${one && !one.ok ? "dc-bad" : "pkm-muted"}`, textContent: why }) : null);
    line.setAttribute("aria-expanded", String(opened));
    line.onclick = () => { open = opened ? null : id; render(); };
    const seed = past ? whole?.seed : state?.runs.find(x => x.id === one?.run)?.seed;
    const play = past ? one && !one.ok && id !== "own" ? small("debug-start", t("dc.room.same", { name: name(id), n: seed ?? "" }), b => run(b, { tests: [id], ...(seed !== undefined ? { seed } : {}) })) : null
      : small("debug-start", t("dc.room.run", { name: name(id) }), b => run(b, { tests: [id] }));
    if (play) { play.classList.add("dc-list-end"); play.disabled = !!state?.running; }
    const li = el("li", { className: opened ? "open" : "" }, line, play ?? el("span", { className: "dc-list-end dc-none" }));
    li.dataset.key = id;
    if (opened) li.append(more(id, v, one, seed));
    return li;
  }
  function more(id, { m, past, run: whole }, one, seed) {
    const rows = one ? about(id, m) : [], best = [one?.seconds && state?.budget?.[id] ? t("dc.room.took", { s: n(one.seconds), of: n(state.budget[id]) }) : "", past ? "" : trend(id, one)].filter(Boolean).join(" · "), shot = one?.shot && (past ? whole.id : one.run);
    const extra = past || state?.running ? [] : [...(one && seed !== undefined && SEEDED.includes(id) ? [button(t("dc.hands.same", { n: seed }), b => run(b, { tests: [id], seed }))] : []), ...(id === "own" ? [Tip.set(button(t("dc.room.recipe"), async b => { const restore = PKM.busy(b); try { const { name } = await call("picture.recipe"); parent.postMessage({ type: "pkm.open", url: `pkm://automation/${name}` }, "*"); } catch (error) { failed(error); } finally { restore(); } }), t("dc.room.recipe"), t("dc.room.recipe.tip"))] : []), ...(id === "slow" ? [button(t("dc.hands.limits"), b => run(b, { tests: ["basic", "slow"], limits: true }))] : [])];
    return el("div", { className: "dc-more" }, el("p", { className: "pkm-muted", textContent: t(`dc.what.${id}`) }),
      rows.length ? el("dl", { className: "dc-measured" }, ...rows.flatMap(([what, text]) => [el("dt", { textContent: what }), el("dd", { textContent: text, dir: "auto" })])) : null,
      id === "quiet" && rows.length ? el("p", { className: "pkm-muted", textContent: t("dc.hands.honest") }) : null,
      shot ? picture(id, shot) : null,
      best || one?.at ? el("p", { className: "pkm-muted", textContent: [best, one.at ? date(one.at) : ""].filter(Boolean).join(" · ") }) : null,
      extra.length ? el("div", { className: "dc-row" }, ...extra) : null);
  }
  const passed = items => { const all = Object.values(items ?? {}); return { ok: all.filter(i => i.ok).length, of: all.length }; };
  /** Done, cost, time: each beside what was allowed. */
  const spent = items => { const ids = Object.keys(items ?? {}).filter(id => state?.budget?.[id]), sum = f => ids.reduce((s, id) => s + f(id), 0); return ids.length ? t("dc.room.spent", { s: n(Math.round(sum(id => items[id].seconds ?? 0))), of: n(sum(id => state.budget[id])) }) : ""; };
  const over = (id, one) => state?.budget?.[id] < (one?.seconds ?? 0);
  const copies = (m, items, more) => async () => {
    const list = Object.keys(items ?? {}).flatMap(id => [`${items[id].ok ? "✓" : "✗"} ${name(id)}: ${figure(id, m)}`, ...about(id, m).map(r => `   ${r.join(": ")}`)]);
    await PKM.copy([m.apart ? t("dc.hands.inside") : "", list.join("\n"), ...more].filter(Boolean).join("\n\n"));
  };
  function top(v) {
    if (v.r) {
      const stop = button(t("dc.hands.stop"), async b => { const restore = PKM.busy(b); try { await call("hands.stop"); } catch (error) { failed(error); } finally { restore(); } });
      return [stop, el("span", { role: "status", textContent: v.r.of ? t("dc.room.now", { n: v.r.n, of: v.r.of, name: name(v.r.test) }) : v.r.text })];
    }
    const items = v.past ? v.run?.items : v.m.items, { ok, of } = passed(items);
    const last = state?.runs[0], broken = !v.past && last && !last.done ? [state.failed, JSON.stringify(last)] : [];
    const copy = of || broken.length ? [small("copy", t("dc.hands.copy"), copies(v.m, items, [JSON.stringify(v.past ? v.run : v.m), ...broken]))] : [];
    if (!v.past) return [button(t("dc.room.all"), b => run(b, {}), " primary"), of ? el("span", { className: "pkm-muted", textContent: [t("dc.room.last", { ok, of, date: date(v.m.at) }), spent(items)].filter(Boolean).join(" · ") }) : null, ...copy].filter(Boolean);
    if (!v.run) return [];
    const bin = small("trash", t("dc.saw.delete"), async b => {
      const { id } = v.run, restore = PKM.busy(b);
      try { const { ms } = await call("hands.forget", { id }); at = "now"; api.leaves(); Saw.undo(t("dc.room.deleted", { date: date(v.run.at) }), ms, async () => { await call("hands.back", { id }); await refresh(); Known.pick(`room:${id}`); }); } catch (error) { failed(error); } finally { restore(); await refresh(); }
    });
    return [el("h3", { textContent: date(v.run.at) }), el("span", { className: "pkm-muted", textContent: [t("dc.room.passed", { ok, of }), spent(items), v.run.why === "stopped" ? t("dc.state.stopped") : "", v.run.seed !== undefined ? t("dc.room.number", { n: v.run.seed }) : ""].filter(Boolean).join(" · ") }), ...copy, bin];
  }
  function render() {
    if (!state) return;
    const v = view(), play = (label, tests) => { const b = small("debug-start", label, b => run(b, { tests })); b.disabled = !!state.running; return b; };
    PKM.keep($("room"), () => {
      $("top").replaceChildren(...top(v));
      $("tests").replaceChildren(...GROUPS.map(([group, parts]) => {
        const some = parts.map(([key, ids]) => [key, ids.filter(v.shown)]).filter(([, ids]) => ids.length);
        if (!some.length) return "";
        const title = t(`dc.room.${group}`);
        return el("section", { className: "dc-group" }, el("div", { className: "dc-group-head" }, el("h3", { textContent: title }), v.past ? null : play(t("dc.room.run", { name: title }), group === "basic" ? BASIC : ADVANCED)),
          ...some.flatMap(([key, ids]) => [key ? el("h4", { textContent: t(`dc.room.${key}`) }) : null, el("ul", { className: "dc-list" }, ...ids.map(id => item(id, v)))]).filter(Boolean));
      }).filter(Boolean));
    });
    const text = v.r ? "" : v.past ? v.run && !v.run.done && v.run.why !== "stopped" ? t("dc.room.broke") : "" : state.failed ?? "";
    $("failed").textContent = text;
    $("failed").hidden = !text;
    $("failed").classList.toggle("pkm-error", !(state.runs[0]?.why === "stopped" || !state.runs[0] || state.runs[0].done) || !!v.past);
    $("honest").hidden = !!v.past;
  }

  // ---- the past runs ----
  const same = (a, b) => a.length === b.length && a.every(x => b.includes(x));
  /** For the list at the side of every tab. */
  api.items = () => (state?.runs ?? []).map(r => {
    const { ok, of } = passed(r.items), single = r.asked.length === 1 ? r.asked[0] : null, group = same(r.asked, BASIC) ? "basic" : same(r.asked, ADVANCED) ? "advanced" : null, stopped = r.why === "stopped";
    return { id: `room:${r.id}`, kind: "test", app: "", program: "", what: single ? name(single) : group ? t(`dc.room.${group}`) : t("dc.room.all"), state: of > 0 && ok === of && r.done ? "done" : stopped && ok === of ? "stopped" : "failed", at: r.at, ms: Object.values(r.items).reduce((s, i) => s + (i.seconds ?? 0), 0) * 1000, proven: ok, of };
  });
  api.pick = async key => {
    if (at === key && (key === "now" || old?.id === key)) return;
    at = key; open = null;
    if (key === "now") { api.changed(); return; }
    try { old = await call("hands.run", { id: key }); } catch (error) { at = "now"; failed(error); }
    api.changed();
  };
  async function refresh() {
    try { state = await call("hands.get"); } catch { state = null; }
    api.possible = !!state?.possible;
    if (at !== "now" && !state?.runs?.some(r => r.id === at)) at = "now";
    api.changed();
  }
  Object.assign(api, { refresh, render });
  // The figures come one after the other; the page is drawn at most five times a second.
  let soon = null;
  PKM.events(["desktop.hands.changed"], () => { soon ??= setTimeout(() => { soon = null; void refresh(); }, 200); });
  return api;
})();
