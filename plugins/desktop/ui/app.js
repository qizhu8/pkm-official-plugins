// Tools › Desktop Control: say what to do on this computer, what runs now, what was done, what PKM knows how to do by itself, and the
// test of mouse and keyboard. The plugin does and keeps all of it; this page only shows it and passes the user's clicks on.
(() => {
  const $ = id => document.getElementById(id);
  const t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.desktop", method, args);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const icon = name => el("span", { className: `codicon codicon-${name}`, ariaHidden: "true" });
  const open = (route, surface) => parent.postMessage({ type: "pkm.open", route, ...(surface ? { surface } : {}) }, "*");
  const words = error => error?.message ?? String(error);
  const date = at => new Date(at).toLocaleString(document.documentElement.lang || undefined, { dateStyle: "medium", timeStyle: "short" });
  const show = (id, on) => { $(id).hidden = !on; };

  // ---- tasks ----
  const FINAL = ["done", "failed", "stopped", "denied"], SHOWN = 5;
  const ICON = { done: "pass", failed: "error", stopped: "circle-slash", denied: "circle-slash" };
  let page = null, tasks = null, problem = "", all = false, jobs = null, guides = null, banner = {}, kept = new Set();

  const nameOf = task => task.job?.title ?? task.goal;
  /** A job: "12 of 45, 1 to check". */
  function rows(task) {
    const items = task.job?.items;
    if (!items?.length) return "";
    const n = (...states) => items.filter(i => states.includes(i.state)).length;
    return [t("dc.rows", { done: n("done"), of: items.length }), ...(n("check") ? [t("dc.rows.check", { n: n("check") })] : []), ...(n("failed") ? [t("dc.rows.failed", { n: n("failed") })] : [])].join(" · ");
  }
  const stateText = task => t(`dc.state.${task.banner?.auto ? "waits" : task.state}`);
  /** A question that only its own card can ask: the page leads to where it is answered. */
  const asks = task => !!task.confirm || !!task.request || task.state === "handoff";

  function running(task) {
    const button = (key, act, cls = "") => { const b = el("button", { type: "button", className: `pkm-btn${cls}`, textContent: t(key) }); b.onclick = () => act(b); return b; };
    const does = (method, args) => async b => { const restore = PKM.busy(b); try { await call(method, args); problem = ""; } catch (error) { problem = words(error); } finally { restore(); await refresh(); } };
    const op = name => does("user.control", { taskId: task.id, op: name });
    const last = task.steps?.at(-1), step = task.state === "running" && last?.intent ? last.intent : "";
    // PKM's own card for what it asks permission for; without one the question is in Needs You.
    const approval = task.state === "needs-grant" ? task.approvalId : task.confirm?.approvalId;
    if (approval && banner.id !== approval) { banner = { id: approval, at: el("div") }; PKM.approvalBanner(banner.at, { id: approval, message: stateText(task), onDecided: () => void refresh() }); }
    const buttons = [...(!approval && (asks(task) || task.state === "needs-grant") ? [button("dc.answer", () => open("shell/activity"), " primary")] : []), ...(task.state === "running" ? [button("dc.pause", op("pause"))] : []), ...(task.state === "paused" ? [button("dc.resume", op("resume"), " primary")] : []), ...(task.state === "needs-grant" ? [] : [button("dc.stop", op("stop"))])];
    return el("div", { className: "dc-item" }, icon(task.state === "running" && !task.banner ? "loading codicon-modifier-spin" : "debug-pause"),
      el("div", {}, el("span", { className: "dc-name dc-goal", textContent: nameOf(task), dir: "auto" }), el("span", { className: "pkm-muted", textContent: [approval ? "" : stateText(task), rows(task)].filter(Boolean).join(" · ") }),
        ...(step ? [el("span", { textContent: step })] : []), ...(approval ? [banner.at] : []), ...(buttons.length ? [el("div", { className: "dc-row" }, ...buttons)] : [])));
  }
  function past(task) {
    const steps = (task.steps ?? []).filter(s => s.intent), said = task.result?.summary || (task.state === "done" ? "" : task.state === "denied" ? "" : task.reason ?? "");
    const lines = [el("span", { className: "dc-goal", textContent: nameOf(task), dir: "auto" }), el("span", { className: "pkm-muted", textContent: [stateText(task), rows(task), date(task.endedAt ?? task.createdAt)].filter(Boolean).join(" · ") })];
    const inside = [...(said ? [el("p", { textContent: said, dir: "auto" })] : []), ...(steps.length ? [el("ol", {}, ...steps.map(s => el("li", { textContent: s.intent })))] : [])];
    if (kept.has(task.id)) { const b = el("button", { type: "button", className: "pkm-btn", textContent: t("dc.saw") }); b.onclick = () => Saw.open(task.id); inside.push(el("div", { className: "dc-row" }, b)); }
    const mark = icon(task.job?.items?.some(i => i.state === "check") ? "eye" : ICON[task.state] ?? "circle-outline");
    const turn = icon("chevron-right dc-turn");
    if (!inside.length) return el("div", { className: "dc-item" }, mark, el("div", {}, ...lines));
    return el("div", { className: "dc-item" }, mark, el("details", { className: "dc-past" }, el("summary", {}, ...lines, turn), ...inside));
  }

  /** What is known of a program: its buttons and what they do, how it behaves, what somebody gave. */
  function program(g) {
    const does = b => {
      const d = b.does;
      if (!d) return b.not ? t("dc.guides.not") : "";
      const what = t(`dc.guides.${d.what}`, { side: d.side ? t(`dc.guides.${d.side}`) : "", title: d.title ?? "" });
      return d.back === null ? `${what} ${t("dc.guides.stays")}` : what;
    };
    const remove = el("button", { type: "button", className: "pkm-btn", textContent: t("dc.jobs.delete") });
    remove.setAttribute("aria-label", t("dc.jobs.deleteOne", { name: g.app }));
    remove.onclick = async () => {
      if (!(await PKM.confirm({ title: t("dc.guides.ask", { name: g.app }), ok: t("dc.jobs.delete"), danger: true }))) return;
      const restore = PKM.busy(remove);
      try { await call("guides.forget", { app: g.app }); await refresh(); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); }
    };
    const from = l => t(`dc.guides.from.${l.from}`);
    return el("div", { className: "dc-item dc-job" }, el("details", {}, el("summary", { textContent: g.app, dir: "auto" }),
      ...(g.lines.length ? [el("ul", {}, ...g.lines.map(l => el("li", {}, el("span", { textContent: l.text, dir: "auto" }), el("span", { className: "pkm-muted", textContent: ` · ${from(l)}` }))))] : []),
      ...(g.buttons.length ? [el("ul", {}, ...g.buttons.map(b => el("li", {}, el("strong", { textContent: b.name, dir: "auto" }), el("span", { textContent: does(b) ? `: ${does(b)}` : "" }))))] : []),
      ...(g.given ? [el("p", { className: "dc-given", textContent: g.given, dir: "auto" })] : [])), remove);
  }
  function render() {
    const live = (tasks ?? []).filter(x => !FINAL.includes(x.state)), over = (tasks ?? []).filter(x => FINAL.includes(x.state));
    show("ask", page?.possible && !live.length);
    show("not-here", page && !page.possible);
    if (page && !page.possible) {
      $("not-here-text").textContent = page.windows.length ? t("dc.else.online", { names: page.windows.join(", ") }) : t("dc.else.none");
      show("ask-chat", page.windows.length > 0);
    }
    $("problem").textContent = problem;
    show("problem", problem);
    show("now", live.length);
    $("running").replaceChildren(...live.map(running));
    // What is open stays open while the list is drawn again.
    const opened = new Set([...$("past").querySelectorAll("details[open]")].map(d => d.closest("[data-id]").dataset.id));
    $("past").replaceChildren(...over.slice(0, all ? undefined : SHOWN).map(x => { const n = past(x); n.dataset.id = x.id; if (opened.has(x.id) && n.querySelector("details")) n.querySelector("details").open = true; return n; }));
    show("before", over.length);
    $("more").textContent = t("dc.more", { n: over.length - SHOWN });
    show("more", !all && over.length > SHOWN);
    show("empty", page?.possible && tasks && !tasks.length);
    show("programs", guides?.length);
    $("programs-n").textContent = guides?.length ? String(guides.length) : "";
    $("guides").replaceChildren(...(guides ?? []).map(program));
    show("known", jobs?.length);
    $("known-n").textContent = jobs?.length ? String(jobs.length) : "";
    show("all", jobs?.length > 1);
    $("jobs").replaceChildren(...(jobs ?? []).map(job => {
      const remove = el("button", { type: "button", className: "pkm-btn", textContent: t("dc.jobs.delete") });
      remove.setAttribute("aria-label", t("dc.jobs.deleteOne", { name: job.title }));
      remove.onclick = () => forget(remove, t("dc.jobs.ask", { name: job.title }), { name: job.name });
      return el("div", { className: "dc-item dc-job" }, el("details", {}, el("summary", { textContent: job.title }),
        el("ol", {}, ...job.steps.map(s => el("li", { textContent: s.holds ? t("dc.jobs.step", { step: s.purpose, sign: s.holds }) : s.purpose })))), remove);
    }));
    const goal = $("goal");
    goal.placeholder = t("dc.ask.placeholder");
    goal.setAttribute("aria-label", goal.placeholder);
    for (const [id, key] of [["settings", "dc.settings"]]) { $(id).title = t(key); $(id).setAttribute("aria-label", t(key)); }
    $("begin").disabled = !goal.value.trim();
  }
  async function forget(button, question, args) {
    if (!(await PKM.confirm({ title: question, ok: t("dc.jobs.delete"), danger: true }))) return;
    const restore = PKM.busy(button);
    try { await call("ways.forget", args); await refresh(); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); }
  }
  async function refresh() {
    try {
      const [a, b, c, d] = await Promise.all([page ?? call("page"), call("tasks.list"), call("ways.list"), call("guides.list")]);
      [page, tasks, jobs, guides] = [a, b.tasks, c.jobs, d.guides];
    } catch (error) { problem = words(error); }
    kept = await Saw.refresh();
    render();
  }
  $("goal").oninput = () => { $("begin").disabled = !$("goal").value.trim(); };
  $("goal").onkeydown = event => { if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); $("ask").requestSubmit(); } };
  $("ask").onsubmit = async event => {
    event.preventDefault();
    const goal = $("goal").value.trim();
    if (!goal || $("begin").disabled) return;
    const restore = PKM.busy($("begin"));
    problem = "";
    try { await call("user.start", { goal }); $("goal").value = ""; } catch (error) { problem = words(error); } finally { restore(); await refresh(); }
  };
  $("more").onclick = () => { all = true; render(); };
  $("settings").onclick = () => open("pkm.settings/settings", "pkm.desktop");
  $("ask-chat").onclick = () => open("pkm.chat/chat");
  document.addEventListener("dc:changed", () => void refresh());
  // A task that runs says much; the page is drawn at most twice a second.
  let soon = null;
  PKM.events(["desktop.task.changed", "desktop.task.ended"], () => { soon ??= setTimeout(() => { soon = null; void refresh(); }, 400); });

  // ---- the test of mouse and keyboard ----
  let hands = null;
  const n = value => Number(value).toLocaleString(document.documentElement.lang || undefined);
  /** The table in words: what was measured, and what came of it. */
  function measured(m) {
    const rows = [], add = (key, text) => text && rows.push([t(`dc.hands.${key}`), text]), part = (key, vars) => t(`dc.hands.${key}`, vars);
    if (m.apart) add("window", part("inside"));
    for (const s of m.screens ?? []) rows.push([part("screen", { n: s.number, scale: Math.round(s.scale * 100) }), part("hits", { ok: s.hits.within1, of: s.hits.of }) + (s.lost ? ` ${part("lost", { n: n(s.lost), of: n(s.of) })}` : "")]);
    if (m.across) add("across", m.across.lost || !m.across.whole ? part("lost", { n: n(m.across.lost), of: n(m.across.of) }) : part("fine"));
    for (const d of m.drawings ?? []) if (d.way === "sketch") rows.push([part("d.still"), part("sketched", { bright: n(d.bright), lines: n(d.lines), strokes: n(d.strokes), seconds: n(d.seconds) })]);
    else rows.push([part(`d.${d.name}`), d.lost || d.strokes !== d.arrived ? part("lost", { n: n(d.lost), of: n(d.points) }) : part("drawn", { strokes: n(d.strokes), points: n(d.points), seconds: n(d.seconds), largest: n(d.largest), mean: n(d.mean) }) + (d.merged ? ` ${part("merged", { n: n(d.merged) })}` : "")]);
    if (m.long) add("line", m.long.lost || !m.long.whole ? part("lost", { n: n(m.long.lost), of: n(m.long.points) }) : part("whole", { of: n(m.long.points), rate: n(Math.round(m.long.points / Math.max(m.long.seconds, 0.1))) }));
    if (m.slow) add("slow", m.slow.perSecond ? part("rate", { rate: n(m.slow.perSecond) }) : part("never"));
    if (m.text) add("typed", m.text.wrong === 0 ? part("right", { of: n(m.text.characters), rate: n(m.text.perSecond) }) : part("wrong", { n: n(m.text.wrong), of: n(m.text.characters) }));
    const names = new Intl.DisplayNames([document.documentElement.lang || "en"], { type: "language" }), tongue = l => ["emoji", "rare", "code"].includes(l.name) ? part(`l.${l.name}`) : names.of(l.name);
    const right = l => `${tongue(l)} ${n(l.right)}/${n(l.of)}`, wrong = l => part("place", { name: tongue(l), at: n(l.at ?? 1), wanted: l.wanted ?? "", got: l.got ?? "" });
    if (m.text?.tongues) add("languages", [m.text.tongues.map(right).join(", "), ...m.text.tongues.filter(l => l.right !== l.of).map(wrong)].join(". "));
    for (const [key, r] of [["caps", m.text?.caps], ["method", m.text?.method]]) if (r) add(key === "caps" ? key : r.on ? "method-on" : "method-off", r.wrong ? [part("wrong", { n: n(r.wrong), of: n(r.of) }), ...r.bad.map(wrong)].join(" ") : part("nothing-wrong", { of: n(r.of) }));
    if (m.kinds) add("kinds", m.kinds.wrong.length ? part("not", { names: m.kinds.wrong.map(k => part(`k.${k.toLowerCase().replace(/\W+/g, "-")}`)).join(", ") }) : part("all", { of: m.kinds.of }));
    if (m.kinds?.taken?.length) add("shortcut", part("taken", { names: m.kinds.taken.join(", ") }));
    if (m.pops) {
      const p = m.pops, all = { ...p, ms: p.limit ?? p.shortest, px: p.small, v: p.speed }, vars = Object.fromEntries(Object.entries(all).filter(([, v]) => typeof v === "number").map(([k, v]) => [k, n(v)]));
      add("pops", [...(vars.ms ? [part(p.screen ? "pops-screen" : "pops-limit", { frame: "?", ...vars })] : []), ...(vars.px ? [part("pops-small", vars)] : []), ...(vars.v ? [part("pops-fast", vars)] : []), part("pops-hits", vars), ...(vars.see ? [part("pops-parts", { find: 0, click: 0, ...vars })] : []), ...(p.beside ? [part("pops-beside", { n: n(p.beside) })] : [])].join(" "));
    }
    if (m.packet) { const p = m.packet; add("packet", [part("packet-is", { opened: n(p.opened), of: n(p.of), messages: n(p.messages), click: n(p.click ?? 0), open: n(p.open ?? 0) }), ...(p.wrong ? [part("packet-wrong", { n: n(p.wrong) })] : [])].join(" ")); }
    for (const by of ["mouse", "esc"]) if (m.stop?.[by]) add(by, m.stop[by].tried ? part("ms", { noticed: n(m.stop[by].noticed), ms: n(m.stop[by].ms), n: n(m.stop[by].doubtful) }) + (m.stop[by].down.length ? ` ${part("down", { names: m.stop[by].down.join(", ") })}` : "") : part("untried"));
    if (m.dies) add("dies", m.dies.isDown ? part("down", { names: "Shift" }) : part("free"));
    for (const q of m.quiet ?? []) add(q.way, !q.works ? part("no") : [part("yes"), q.movesPointer ? part("moves") : part("stays"), ...(q.takesFocus ? [part("focus")] : [])].join(" "));
    return rows;
  }
  function renderHands() {
    const h = hands, m = h?.table, failed = !h?.running && h?.failed;
    show("hands", h?.possible);
    $("test").textContent = t(h?.running ? "dc.hands.stop" : m || h?.last ? "dc.hands.again" : "dc.hands.start");
    $("tested").textContent = m ? t("dc.hands.when", { date: date(m.at) }) : t("dc.hands.never-tested");
    $("testing").textContent = h?.running ?? h?.failed ?? "";
    show("testing", $("testing").textContent);
    $("testing").classList.toggle("pkm-error", !!failed && h.last?.why !== "stopped");
    if (h?.running || failed) $("hands").open = true;
    show("copy", (m || h?.last) && !h.running);
    show("everything", h?.possible && !h.running);
    show("picture", h?.possible && !h.running);
    show("limits", m && !h.running);
    show("same", m?.seed !== undefined && !h.running);
    $("same").textContent = t("dc.hands.same", { n: m?.seed ?? "" });
    for (const id of ["measured", "honest"]) show(id, m && !h.running);
    $("measured").replaceChildren(...(m ? measured(m) : []).flatMap(([what, text]) => [el("dt", { textContent: what }), el("dd", { textContent: text })]));
  }
  async function refreshHands() {
    try { hands = await call("hands.get"); } catch { hands = null; }
    renderHands();
  }
  $("test").onclick = async () => {
    const restore = PKM.busy($("test"));
    try { await call(hands?.running ? "hands.stop" : "hands.test"); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); await refreshHands(); }
  };
  const starts = (id, how) => { $(id).onclick = async () => { const restore = PKM.busy($(id)); try { await call("hands.test", how()); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); await refreshHands(); } }; };
  starts("everything", () => ({ everything: true }));
  starts("limits", () => ({ limits: true }));
  starts("picture", () => ({ picture: true }));
  starts("same", () => ({ seed: hands.table.seed, everything: hands.table.drawings?.length > 2 }));
  $("copy").onclick = async () => {
    const { table, last, failed } = hands;
    await PKM.copy([...(table ? [measured(table).map(r => r.join(": ")).join("\n"), JSON.stringify(table)] : []), ...(last ? [failed, JSON.stringify(last)] : [])].join("\n\n"));
  };
  PKM.events(["desktop.hands.changed"], () => void refreshHands());

  addEventListener("pkm:locale", () => { render(); renderHands(); });
  PKM.onShow(() => { page = null; void refresh(); void refreshHands(); });
  void refresh();
  void refreshHands();

  $("all").onclick = () => forget($("all"), t("dc.jobs.askAll", { n: jobs.length }), {});
})();
