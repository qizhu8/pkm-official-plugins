// "I'll show it": he shows PKM how something is done in a program and talks. While he does it, the steps as PKM understood them; afterwards the same to
// read through, and what of it goes into the user manual. The plugin records and keeps all of it (`pkm.desktop.record`).
(() => {
  const t = (key, vars) => PKM.t(key, vars), rec = (method, args = {}) => PKM.capability("pkm.desktop.record", method, { lang: document.documentElement.lang || "en", ...args });
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter(Boolean)); return e; };
  const icon = (name, cls = "") => el("span", { className: `codicon codicon-${name} ${cls}`, ariaHidden: "true" }), words = error => error?.message ?? String(error);
  const day = at => new Date(at).toLocaleString(document.documentElement.lang || undefined, { dateStyle: "medium", timeStyle: "short" });
  const muted = text => el("span", { className: "pkm-muted", textContent: text });
  let host = null, state = null, windows = null, view = null, open = null, list = [], problem = "", ways = {}, was = null, wants = null, chosen = null, opened = new Set(), ticked = new Set();

  const button = (key, act, cls = "", vars) => { const b = el("button", { type: "button", className: `pkm-btn${cls}`, textContent: t(key, vars) }); b.onclick = () => during(b, act); return b; };
  const small = (name, key, act) => { const b = el("button", { type: "button", className: "pkm-btn icon", }, icon(name)); b.setAttribute("aria-label", t(key)); Tip.set(b, t(key)); b.onclick = () => during(b, act); return b; };
  async function during(b, act) { const restore = b ? PKM.busy(b) : () => undefined; try { problem = ""; await act(); } catch (error) { problem = words(error); } finally { restore(); await refresh(); } }
  /** A field that is saved when he leaves it. */
  const field = (label, value, save, props = {}) => { const i = el("input", { className: "pkm-input dc-fill", value: value ?? "", placeholder: label, dir: "auto", maxLength: 300, ...props }); i.setAttribute("aria-label", label); i.onchange = () => during(i, () => save(i.value)); i.onkeydown = e => { if (e.key === "Enter") i.blur(); }; return i; };

  // ---- what the Agent could not do ----
  const LESSON = { next: ["circle-outline", ""], shows: ["record", "dc-bad"], shown: ["circle-large-outline", ""], practises: ["loading codicon-modifier-spin", ""], learned: ["pass", "dc-ok"], unclear: ["warning", "dc-warn"], skipped: ["dash", ""], nobody: ["question", ""] };
  function lesson(g) {
    return [el("ul", { className: "dc-lesson" }, ...g.items.map(i => {
      const [name, cls] = LESSON[i.state], sign = icon(name, cls), says = t(`dc.show.lesson.${i.state}`);
      sign.removeAttribute("aria-hidden"); sign.setAttribute("role", "img"); sign.setAttribute("aria-label", says);
      return Tip.set(el("li", {}, sign, el("span", { textContent: i.name, dir: "auto" }), i.state === "unclear" ? el("span", { className: "pkm-muted", textContent: REASON(i.why), dir: "auto" }) : null), says);
    })), ...(g.phase === "over" ? [el("div", { className: "dc-row" }, button("dc.show.lesson.close", () => rec("left.over")))] : [])];
  }
  /** Asked once, on top of what came of a run. Nothing is ticked: he may not know all of them either. */
  function leftOver() {
    const l = state.left;
    if (state.learning) return [el("div", { className: "dc-row" }, button("dc.show.now", () => rec("left.now")))];
    if (!l) return [];
    const more = l.practise ? [el("div", { className: "dc-row" }, button("dc.show.practise", () => rec("left.show", { app: l.app, ids: [] }), "", { n: l.practise }))] : [];
    // What it has not tried is its own work: nothing to ask him for. The page of the run has the button already.
    if (l.untried) return [el("div", { className: "dc-row" }, el("span", { className: "pkm-muted", textContent: t("dc.show.untried", { n: l.untried }) }), Known.at?.startsWith("learn:") ? null : button("dc.tree.on", () => PKM.capability("pkm.desktop", "learn.start", { app: l.title, limit: Number(document.getElementById("learn-limit").value) || 100, mode: "own" }).then(r => Known.follow(r?.attempt)))), ...more];
    if (!l.items.length) return more;
    for (const id of [...ticked]) if (!l.items.some(i => i.id === id)) ticked.delete(id);
    const zh = /^zh/i.test(document.documentElement.lang), go = button("dc.show.left.go", async () => { const ids = [...ticked]; ticked.clear(); await rec("left.show", { app: l.app, ids }); }, " primary");
    go.disabled = !ticked.size;
    return [el("section", { className: "dc-asks" }, el("strong", { textContent: t("dc.show.left", { n: l.items.length }) }), el("div", { className: "dc-ticks" }, ...l.items.map(i => {
      const c = el("input", { type: "checkbox", checked: ticked.has(i.id), disabled: !ticked.has(i.id) && ticked.size >= 5 });
      c.onchange = () => { if (c.checked) ticked.add(i.id); else ticked.delete(i.id); render(); };
      const why = i.why ? t(i.why.name ? `dc.tree.say.${i.why.is}.name` : `dc.tree.say.${i.why.is}`, { name: i.why.name ?? "" }) : "";
      return Tip.set(el("label", {}, c, el("span", { textContent: zh && i.zh ? i.zh : i.name, dir: "auto" }), why ? el("span", { className: "pkm-muted dc-small", textContent: why, dir: "auto" }) : null), i.expect);
    })), el("div", { className: "dc-row" }, go, button("dc.show.left.later", () => rec("left.later", { app: l.app, ids: l.items.map(i => i.id) })))), ...more];
  }

  // ---- before ----
  /** `voice`: what Voice said when he answered "Yes"; `only`: he tests the microphone and nothing begins by itself. */
  let voice = null, only = false, starts = null;
  const lang = () => document.documentElement.lang, both = x => /^zh/i.test(lang()) ? x["zh-hans"] : x.en;
  const start = talk => async () => { const window = chosen.id; voice = null; clearTimeout(starts); starts = null; if (state.test) await rec("mic.tested"); await rec("start", { window, talk, ...(wants ? { asked: wants } : {}) }); chosen = windows = wants = null; };
  /** Yes: another computer of his may have to be allowed once, and the microphone is tried the first time, before he talks into nothing. */
  const begins = use => async () => { only = false; voice = await rec("talk", use ? { use } : {}); if (voice.offer) return; if (voice.test) await rec("mic.test", { lang: lang() }); else await start(true)(); };
  const cancel = () => small("close", "dc.show.cancel", () => { chosen = windows = wants = voice = null; clearTimeout(starts); starts = null; if (state.test) void rec("mic.tested"); });
  /** Is he heard? The level moves, his words come, then one line says it or what is wrong. */
  const again = () => rec("mic.test", { lang: lang() });
  /** Only when there are several. */
  function which(x) {
    if (!(x.all?.length > 1)) return null;
    const s = el("select", { className: "pkm-input" }, ...x.all.map(n => el("option", { value: n, textContent: n, selected: n === x.device })));
    s.setAttribute("aria-label", t("dc.show.mic.which")); s.onchange = () => during(null, () => rec("mic.test", { lang: lang(), name: s.value }));
    return s;
  }
  function trying(x) {
    const v = x.verdict, on = [x.device, x.on].filter(Boolean).join(" → ");
    if (!v && !x.none) {
      const level = el("meter", { min: 0, max: 1, value: Math.sqrt(x.level) }); level.setAttribute("aria-label", t("dc.show.level"));
      return el("div", { className: "dc-row dc-mic" }, icon("mic"), Tip.set(el("strong", { textContent: x.wait ? t("dc.show.wait", { n: x.wait }) : x.words ? `“${x.words}”` : x.say ? t("dc.show.say", { text: x.say }) : t("dc.show.mic.starting"), dir: "auto", tabIndex: 0 }), on), level, which(x), button("dc.show.skip", only ? () => rec("mic.tested") : start(true)), cancel());
    }
    if (v?.ok && !only || x.none) { starts ??= setTimeout(() => { starts = null; void during(null, start(true)); }, x.none ? 0 : 1200); }
    if (x.none) return el("div", { className: "dc-row" }, icon("mic"));
    return el("div", { className: "dc-row dc-mic" }, icon(v.ok ? "pass" : "error", v.ok ? "dc-ok" : "dc-bad"), Tip.set(el("strong", { textContent: v.text, dir: "auto", tabIndex: 0 }), on),
      v.ok ? null : which(x), ...(v.ok ? only ? [button("dc.show.lesson.close", () => rec("mic.tested"))] : [] : [button("dc.show.mic.again", again, " primary"), ...(v.broken === "microphone" ? [button("dc.show.mic.settings", () => rec("mic.settings", { page: "sound" }))] : []), ...(only ? [] : [button("dc.show.mic.without", start(false))])]), cancel());
  }
  /** Asked each time, so that it is not forgotten; both begin at once. */
  function talk() {
    if (state.test) return trying(state.test);
    if (voice?.offer) return el("div", { className: "dc-row" }, icon("mic"), Tip.set(el("strong", { textContent: both(voice.offer.text), dir: "auto", tabIndex: 0 }), voice.offer.lines.map(both)), button("dc.show.use", begins(true), " primary"), button("dc.show.talk.no", start(false)), cancel());
    return el("div", { className: "dc-row" }, icon("mic"), Tip.set(el("strong", { textContent: t("dc.show.talk"), dir: "auto", tabIndex: 0 }), t("dc.show.promise")), button("dc.show.talk.yes", begins(), " primary"), button("dc.show.talk.no", start(false)), small("pulse", "dc.show.mic.test", async () => { only = true; await rec("mic.test", { lang: lang() }); }), cancel());
  }
  function choose() {
    if (chosen) return talk();
    const rows = (windows ?? []).map(w => {
      const b = el("button", { type: "button", className: "dc-line dc-alone", disabled: !!w.elevated }, icon("window"), el("strong", { textContent: w.title || w.app, dir: "auto" }), el("span", { className: "dc-figure pkm-muted", textContent: w.elevated ? t("dc.show.admin") : w.app.replace(/\.exe$/i, "") }));
      b.onclick = () => { chosen = w; render(); };
      return el("li", {}, b);
    });
    return el("section", { className: "dc-lines" }, el("p", { textContent: t("dc.show.which") }), rows.length ? el("ul", { className: "dc-list" }, ...rows) : el("p", { className: "pkm-muted", textContent: t("dc.show.none") }),
      small("close", "dc.show.cancel", () => { windows = null; wants = null; }));
  }
  /** From "I'll show it": the window of his program; with several he picks one. */
  async function withMe() {
    const p = await host.program();
    if (!p) return;
    await look();
    const its = windows.filter(w => !w.elevated && (w.id === p.window || w.app.toLowerCase() === p.exe.toLowerCase()));
    if (its.length) { windows = its; chosen = its.length === 1 ? its[0] : null; return; }
    // Not open: PKM starts it, and goes on when its window is there.
    windows = null;
    const r = await rec("open", { program: { id: p.id } }).catch(() => { throw new Error(t("dc.show.closed", { app: Chooser.called(p) })); });
    windows = r.windows.filter(w => !w.elevated);
    chosen = windows.length === 1 && !r.unsure ? windows[0] : null;
  }
  const look = async () => { open = null; chosen = null; windows = (await rec("windows")).windows; };
  const begin = () => [...leftOver(), 
    ...(state.asked ?? []).map(a => el("div", { className: "dc-row" }, icon("question"), Tip.set(el("strong", { textContent: a.function, dir: "auto", tabIndex: 0 }), t("dc.show.asked", { app: a.program.replace(/\.exe$/i, "") })), button("dc.show.this", async () => { wants = a.id; await look(); }), small("close", "dc.show.no", () => rec("asked.drop", { asked: a.id }))))];

  // ---- while he does it ----
  function live(r) {
    const steps = view?.id === r.id ? view.steps : [], first = Math.max(0, steps.length - 6);
    const on = r.mic === "on", mic = small(on ? "mic" : "mic-off", on ? "dc.show.mic.on" : "dc.show.mic.turn", () => rec("mic", { on: !on })), paused = r.state === "paused";
    if (on) mic.classList.add("dc-ok");
    return [el("div", { className: "dc-row" }, icon(paused ? "debug-pause" : "record", paused ? "" : "dc-bad"), el("strong", { textContent: r.program, dir: "auto" }), muted(String(r.steps)), mic, ...(r.words ? [el("em", { textContent: r.words, dir: "auto" })] : []),
      small(paused ? "debug-continue" : "debug-pause", paused ? "dc.show.go" : "dc.pause", () => rec(paused ? "resume" : "pause")), button("dc.show.done", async () => { const id = r.id; await rec("stop"); if (!state.lesson) { open = id; host.opens(id); } }, " primary")),
      steps.length ? el("ol", { start: first + 1, className: "dc-show" }, ...steps.slice(first).map(s => el("li", {}, ...said(view, s)))) : muted(t("dc.show.do"))];
  }
  function said(r, s) {
    const w = r.says[s.id];
    return [Tip.set(el("span", { textContent: w.text, dir: "auto", tabIndex: 0 }), [w.after, w.how].filter(Boolean).join("\n")), ...r.notes.filter(n => n.step === s.id).map(n => el("div", { className: "dc-word" }, el("span", { textContent: n.text, dir: "auto" })))];
  }

  // ---- afterwards ----
  /** Where it stopped, in his words, never a code. */
  const REASON = why => { try { const w = JSON.parse(why); return t(`dc.show.why.${w.is}`, { name: w.name ?? "" }); } catch { return why ?? ""; } };
  /** What came of a try: a sign when it is good, words when it needs him. */
  function came(x) {
    if (!x) return null;
    if (x.state === "running") return icon("loading codicon-modifier-spin");
    const good = x.state === "proven" || x.state === "done", more = [x.saw ? t("dc.show.again.proven", { saw: x.saw }) : t("dc.show.again.done"), x.undone ? t("dc.show.again.undone") : x.undone === false ? t("dc.show.again.stays") : "", x.old ? t("dc.show.again.old") : ""].filter(Boolean).join("\n");
    if (!good) return el("span", { className: "dc-came" }, icon("warning", "dc-warn"), el("span", { textContent: REASON(x.why), dir: "auto" }));
    const sign = el("span", { className: "dc-came", tabIndex: 0 }, icon(x.state === "proven" ? "pass" : "check", x.old ? "pkm-muted" : "dc-ok"));
    sign.setAttribute("role", "img"); sign.setAttribute("aria-label", more);
    return Tip.set(sign, more);
  }
  const change = (r, method, args) => async () => { view = await rec(method, { id: r.id, ...args }); };
  function step(r, s, p, first) {
    const li = el("li", {}, ...said(r, s)), at = n => r.notes.find(x => x.id === n)?.step === s.id;
    if (s.picture) {
      const picture = el("img", { className: "dc-cut", alt: "" });
      void rec("picture", { id: r.id, step: s.id }).then(x => { if (x) picture.src = `data:${x.mime};base64,${x.data}`; else picture.remove(); }, () => picture.remove());
      li.append(el("div", { className: "dc-row" }, picture, field(t("dc.show.called"), s.target?.called, v => change(r, "step", { step: s.id, called: v })())));
    }
    if (r.questions.some(q => q.step === s.id && q.about === "unread")) li.append(field(t("dc.show.typed"), "", v => v && change(r, "step", { step: s.id, text: v })()));
    for (const w of r.warns.filter(w => !w.taken && at(w.note))) li.append(el("div", { className: "dc-row" }, icon("warning", "dc-warn"), el("span", { textContent: t("dc.show.careful") }), button("dc.show.yes", change(r, "caution", { note: w.note, take: true, kind: w.kind })), button("dc.show.no", change(r, "caution", { note: w.note, take: false }))));
    if (r.warns.some(w => w.taken && at(w.note))) { const sign = icon("warning", "dc-warn dc-careful"); sign.removeAttribute("aria-hidden"); sign.setAttribute("role", "img"); sign.setAttribute("aria-label", t("dc.show.isCareful")); li.querySelector(".dc-word:last-of-type")?.prepend(Tip.set(sign, t("dc.show.isCareful"))); }
    const done = came(r.tried?.[`only:${s.id}`]);
    if (done) li.append(done);
    li.append(el("span", { className: "dc-tools" }, small("play", "dc.show.try", () => rec("again", { id: r.id, first: p.first, only: s.id })), ...(first ? (r.steps[0].id === s.id ? [] : [small("fold-up", "dc.show.join", change(r, "cut", { step: s.id, on: false }))]) : [small("split-vertical", "dc.show.cut", change(r, "cut", { step: s.id, on: true }))]), small("trash", "dc.show.remove", change(r, "step", { step: s.id, remove: true }))));
    return li;
  }
  /** How far it is known, one segment for each stage; what each of them says is in the hint. */
  function known(r, p) {
    const all = r.stages?.[p.first] ?? [], count = all.filter(s => ["where", "use", "result", "undo"].includes(s.stage));
    if (!count.length) return null;
    const says = [t("dc.show.stages", { n: count.filter(s => s.state === "proven").length, of: count.length }), ...all.map(s => `${t(`dc.show.stage.${s.stage}`)}: ${s.stage === "use" ? t("dc.show.steps", { n: s.text ?? 0 }) : s.text ?? "?"} (${t(`dc.show.stage.is.${s.state}`)})`)].join("\n");
    const bar = el("span", { className: "dc-seg", tabIndex: 0 }, ...count.map(s => el("i", { className: s.state })));
    bar.setAttribute("role", "img"); bar.setAttribute("aria-label", says);
    return Tip.set(bar, says);
  }
  const tries = {}, closed = new Set();
  function part(r, p, i) {
    const steps = p.steps.map(id => r.steps.find(s => s.id === id)), way = ways[p.first], kept = p.kept && !p.kept.old, at = `${r.id}:${p.first}`, his = tries[at] ??= {};
    const write = replace => async () => {
      const see = replace ? null : await rec("preview", { id: r.id, first: p.first });
      if (see?.there) { ways[p.first] = see; return; }
      view = (await rec("keep", { id: r.id, first: p.first, ...(replace ? { replace } : {}) })).recording; delete ways[p.first];
      PKM.toast(t("dc.show.written", { name: p.name }), { icon: "book" });
    };
    // One function is open at first: the first that is not in the manual yet.
    const begins = r.parts.find(x => !x.folded && !(x.kept && !x.kept.old)) ?? r.parts.find(x => !x.folded), shown = opened.has(at) || !closed.has(at) && p === begins;
    const head = el("div", { className: "dc-row dc-fn" }), fold = small(shown ? "chevron-down" : "chevron-right", shown ? "dc.show.fold" : "dc.show.open", () => { if (shown) { opened.delete(at); closed.add(at); } else { opened.add(at); closed.delete(at); } });
    fold.setAttribute("aria-expanded", String(shown));
    head.append(fold, shown ? field(t("dc.show.name"), p.name, v => change(r, "part", { first: p.first, name: v })(), { className: "pkm-input dc-title dc-fill" }) : el("strong", { className: "dc-fill", textContent: p.name || r.says[p.first].text, dir: "auto" }), ...[known(r, p)].filter(Boolean));
    if (!shown) return el("section", { className: "dc-group" }, head);
    const varies = r.params.filter(x => !x.secret && p.steps.some(s => x.steps.includes(s))).map(x => {
      const input = el("input", { className: "pkm-input dc-fill", value: x.ask ? his[x.key] ?? x.example : x.example, disabled: !x.ask, dir: "auto", maxLength: 300 }), pin = small(x.ask ? "pin" : "pinned", x.ask ? "dc.show.pin" : "dc.show.unpin", change(r, "input", { was: x.was, ask: !x.ask }));
      input.setAttribute("aria-label", x.key); input.oninput = () => { his[x.key] = input.value; };
      return el("label", { className: "dc-row" }, el("span", { textContent: x.key, dir: "auto" }), input, pin);
    });
    const undo = kept && r.stages?.[p.first]?.some(s => s.stage === "undo" && s.state === "open") ? el("select", { className: "pkm-select" }, ...[["", "dc.show.undo.ask"], ["Ctrl+Z", "dc.show.undo.key"], ["-", "dc.show.undo.none"]].map(([value, key]) => el("option", { value, textContent: t(key) }))) : null;
    if (undo) { undo.setAttribute("aria-label", t("dc.show.undo.ask")); undo.onchange = () => during(undo, change(r, "undo.is", { first: p.first, text: undo.value })); }
    const main = kept ? button("dc.show.again.do", () => rec("again", { id: r.id, first: p.first, values: Object.fromEntries(Object.entries(his).filter(([, v]) => v)) }), " primary") : button(p.kept ? "dc.show.write.again" : "dc.show.write", write(), " primary");
    if (!p.name) { main.disabled = true; }
    Tip.set(main, t(!p.name ? "dc.show.first" : kept ? "dc.show.again.text" : "dc.show.write.text"));
    return el("section", { className: "dc-group" }, head, el("ol", { className: "dc-show" }, ...steps.map((s, i) => step(r, s, p, !i))), ...varies,
      Tip.set(field(t("dc.show.seen"), p.check, v => change(r, "part", { first: p.first, check: v })()), t("dc.show.when")),
      ...(way?.there ? [el("div", { className: "dc-asks" }, el("strong", { textContent: t("dc.show.there") }), el("p", { className: "dc-said pkm-muted", textContent: way.there.text, dir: "auto" }), el("div", { className: "dc-row" }, button("dc.show.replace", write(way.there.digest), " primary"), button("dc.show.leave", () => { delete ways[p.first]; })))]
        : [el("div", { className: "dc-row" }, main, ...(undo ? [undo] : []), ...[came(r.tried?.[p.first])].filter(Boolean))]));
  }
  function after(r) {
    const rest = r.parts.filter(p => p.folded), title = Tip.set(el("h3", { textContent: r.program.product ?? r.program.exe.replace(/\.exe$/i, ""), dir: "auto", tabIndex: 0 }), [day(r.startedAt), t("dc.show.steps", { n: r.steps.length }), r.program.version, r.ended ? t("dc.show.ended", { why: r.ended }) : ""].filter(Boolean).join("\n"));
    const box = rest.length ? el("details", { className: "dc-how", open: opened.has("rest") }, el("summary", { textContent: t("dc.show.rest", { n: rest.length }) }), ...(opened.has("rest") ? rest : []).map(p => el("ol", { className: "dc-show" }, ...p.steps.map((id, i) => step(r, r.steps.find(s => s.id === id), p, !i))))) : null;
    if (box) box.ontoggle = () => { if (box.open) opened.add("rest"); else opened.delete("rest"); if (box.open && box.children.length === 1) render(); };
    return [el("div", { className: "dc-row dc-fn" }, el("div", { className: "dc-fill" }, title), small("copy", "dc.show.copy", async () => { await PKM.copy((await rec("copy", { id: r.id })).text); PKM.toast(t("dc.show.copied"), { icon: "copy" }); }),
      small("trash", "dc.show.delete", async () => { if (await PKM.confirm({ title: t("dc.show.sure"), ok: t("dc.jobs.delete"), danger: true })) { await rec("delete", { id: r.id }); open = null; host.opens(null); } })),
      ...(r.steps.length ? [] : [muted(t("dc.show.nothing"))]), ...r.parts.filter(p => !p.folded).map((p, i) => part(r, p, i)), ...(box ? [box] : []),
      ...r.notes.filter(n => !n.step).map(n => el("div", { className: "dc-word" }, el("span", { textContent: n.text, dir: "auto" })))];
  }

  function render() {
    if (!host || state?.possible !== true) return;
    const now = state.recording, g = state.lesson, body = g ? [...lesson(g), ...(now ? live(now) : [])] : now ? live(now) : windows ? [choose()] : open && view?.id === open ? after(view) : begin();
    if (problem) body.unshift(el("p", { className: "pkm-error", role: "alert", textContent: problem }));
    host.busy(!!(now || windows || open));
    PKM.keep(host.at, () => host.at.replaceChildren(...body));
  }
  let going = null, more = false;
  /** One at a time; what came meanwhile is asked for once more afterwards. */
  function refresh() {
    if (going) { more = true; return going; }
    return going = (async () => {
      do {
        more = false;
        try {
          state = await rec("state");
          if (state.possible !== true) continue;
          const live = state.recording?.id ?? null;
          // He ended it at the bar beside the program: here it is to be read.
          if (was && !live && !state.lesson) { open = was; host.opens(was); }
          was = live;
          if (!live) list = (await rec("list")).recordings;
          const id = live ?? open;
          view = id ? await rec("get", { id }).catch(() => null) : null;
          if (!live && open && !view) open = null;
        } catch (error) { state ??= { possible: false }; problem = words(error); }
      } while (more);
      going = null;
      host.button.hidden = state.possible !== true;
      host.changed(state.possible === true);
      render();
    })();
  }
  let soon = null;
  PKM.events(["desktop.show.changed", "desktop.learn.changed"], () => { soon ??= setTimeout(() => { soon = null; if (host) void refresh(); }, 250); });
  addEventListener("pkm:locale", () => void (host && refresh()));
  /** `button`: "I'll show it"; `program()`: which one he wrote; `changed(possible)`: whether it can be done on this computer; `busy(on)`: he is at it; `opens(id)`: this one is open now, or none. */
  window.WithMe = { mount(at, options) { host = { at, ...options }; host.button.onclick = () => during(host.button, withMe); void refresh(); }, refresh: () => host && refresh(),
    /** For the list at the side: what he showed, and the one that is open. */
    items: () => state?.possible === true ? list.slice(0, 30).map(r => ({ key: `rec:${r.id}`, icon: r.kept ? "pass" : "record", cls: r.kept ? "dc-ok" : "", title: r.title || r.program, meta: `${t("dc.show.steps", { n: r.steps })} · ${day(r.startedAt)}` })) : [],
    show(id) { if (open === id) return; open = id; ways = {}; windows = chosen = null; void refresh(); } };
})();
