// Tools › Desktop Control: Tasks (say what to do, what runs, one that is over), Showroom (room.js: the tests) and User manuals (what PKM knows of
// programs, and the jobs it does by itself). The list at the side is one for all of them (known.js); only the right side changes. The plugin does and keeps all of it; this page only shows it and passes the clicks on.
(() => {
  const $ = id => document.getElementById(id);
  const t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.desktop", method, args);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const icon = name => el("span", { className: `codicon codicon-${name}`, ariaHidden: "true" });
  const open = (route, surface) => parent.postMessage({ type: "pkm.open", route, ...(surface ? { surface } : {}) }, "*");
  const words = error => error?.message ?? String(error);
  const again = x => { inApp = not = null; Known.leave(); $("goal").value = x.goal; go("tasks"); $("goal").focus(); };
  const date = at => new Date(at).toLocaleString(document.documentElement.lang || undefined, { dateStyle: "medium", timeStyle: "short" });
  const show = (id, on) => { $(id).hidden = !on; };

  // ---- tasks ----
  const FINAL = ["done", "failed", "stopped", "denied"];
  let waiting = { line: [], held: false }, page = null, tasks = null, problem = "", jobs = null, banner = {}, runs = [];
  /** The tab stays when he comes back. `inApp`: the program of the dock this task is for; `not`: the one he took out of the box. */
  const asked = new Set();
  let inApp = null, not = null;
  let part = "tasks";
  try { part = localStorage.getItem("pkm.desktop.tab") || part; } catch { /* a sandboxed frame may have no storage */ }

  const nameOf = task => task.job?.title ?? task.goal;
  /** A job: "12 of 45, 1 to check". */
  function rows(task) {
    const items = task.job?.items;
    if (!items?.length) return "";
    const n = (...states) => items.filter(i => states.includes(i.state)).length;
    return [t("dc.rows", { done: n("done"), of: items.length }), ...(n("check") ? [t("dc.rows.check", { n: n("check") })] : []), ...(n("failed") ? [t("dc.rows.failed", { n: n("failed") })] : [])].join(" · ");
  }
  const stateText = task => t(`dc.state.${task.thinks ? "thinks" : task.banner?.auto ? "waits" : task.state}`);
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
    const buttons = [...(!approval && !task.thinks && (asks(task) || task.state === "needs-grant") ? [button("dc.answer", () => open("shell/activity"), " primary")] : []), ...(task.state === "running" ? [button("dc.pause", op("pause"))] : []), ...(task.state === "paused" ? [button("dc.resume", op("resume"), " primary")] : []), ...(task.state === "needs-grant" && !task.thinks ? [] : [button("dc.stop", op("stop"))])];
    return el("div", { className: "dc-item" }, icon(task.thinks || task.state === "running" && !task.banner ? "loading codicon-modifier-spin" : "debug-pause"),
      el("div", {}, el("span", { className: "dc-name dc-goal", textContent: nameOf(task), dir: "auto" }), el("span", { className: "pkm-muted", textContent: [approval ? "" : stateText(task), rows(task)].filter(Boolean).join(" · ") }),
        ...(Loop.steps(task) ? [Loop.steps(task), ...Loop.question(task)] : step ? [el("span", { textContent: step })] : []), ...(approval ? [banner.at] : []), ...(buttons.length ? [el("div", { className: "dc-row" }, ...buttons)] : [])));
  }
  /** One line for what waits its turn. After Stop, or when PKM was started again, he says when it begins. */
  function next(w, first) {
    const act = (name, key, method) => { const b = Tip.set(el("button", { type: "button", className: "pkm-btn icon" }, icon(name)), t(key)); b.setAttribute("aria-label", `${t(key)}: ${w.title}`); b.onclick = async () => { const restore = PKM.busy(b); try { await call(method, { id: w.id }); problem = ""; } catch (error) { problem = words(error); } finally { restore(); await refresh(); } }; return b; };
    return el("div", { className: "dc-item dc-next" }, icon("circle-outline"), el("span", { className: "dc-name", textContent: w.title, dir: "auto" }), el("span", { className: "dc-row" }, ...(first ? [act("play", "dc.line.go", "line.go")] : []), act("close", "dc.line.drop", "line.drop")));
  }
  /** Everything that is over, also what only its pictures are left of. */
  function past() {
    const over = (tasks ?? []).filter(x => FINAL.includes(x.state)), ids = new Set((tasks ?? []).map(x => x.id));
    return [...over.map(x => ({ id: x.id, title: nameOf(x), at: x.endedAt ?? x.createdAt, task: x })), ...runs.filter(r => !ids.has(r.task)).map(r => ({ id: r.task, title: r.title, at: r.at }))].sort((a, b) => b.at - a.at);
  }
  const bin = id => { const b = Tip.set(el("button", { type: "button", className: "pkm-btn icon" }, icon("trash")), t("dc.jobs.delete")); b.setAttribute("aria-label", t("dc.jobs.delete")); b.onclick = () => void Known.drop([`task:${id}`]); return b; };
  const link = id => { const b = Tip.set(el("button", { type: "button", className: "pkm-btn icon" }, icon("link")), t("dc.tree.link")); b.setAttribute("aria-label", t("dc.tree.link")); b.onclick = () => void Links.item(`task:${id}`).run(); return b; };
  /** Only for what PKM can do again by itself. */
  const keep = task => {
    const b = Tip.set(el("button", { type: "button", className: "pkm-btn icon" }, icon(task.kept ? "pass" : "save")), t(task.kept ? "dc.kept" : "dc.keep"));
    b.setAttribute("aria-label", t(task.kept ? "dc.kept" : "dc.keep"));
    b.onclick = async () => {
      if (task.kept) return open("pkm.workflows/automation");
      const restore = PKM.busy(b);
      try { await call("task.keep", { taskId: task.id }); PKM.toast(t("dc.kept"), { icon: "pass" }); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); await refresh(); }
    };
    return b;
  };
  function one({ id, title, at, task }) {
    const steps = (task?.steps ?? []).filter(s => s.intent), said = task?.result?.summary || (!task || ["done", "denied"].includes(task.state) ? "" : task.reason ?? ""), pictures = Saw.view(id), run = runs.find(r => r.task === id);
    const trail = Loop.steps(task), list = trail ? trail : steps.length ? el("details", { className: "pkm-details" }, el("summary", { textContent: t("dc.steps", { n: steps.length }) }), el("ol", {}, ...steps.map(s => el("li", { textContent: s.intent })))) : null;
    return [
      el("div", { className: "dc-head" }, el("div", {}, el("h3", { textContent: title, dir: "auto" }), el("span", { className: "pkm-muted", textContent: [task && stateText(task), task && rows(task), date(at), run && Saw.count(run)].filter(Boolean).join(" · ") })), ...(task && !task.job ? [(b => { b.onclick = () => again(task); return b; })(el("button", { type: "button", className: "pkm-btn", textContent: t("dc.tree.again") }))] : []), ...(task?.keeps ? [keep(task)] : []), link(id), ...(Saw.buttons(id).length ? Saw.buttons(id) : [bin(id)])),
      // With pictures the results stand above them, check by check.
      ...(said && !pictures ? [el("p", { className: "dc-said", textContent: said, dir: "auto" })] : []), ...(pictures ? [pictures] : []), ...(list ? [list] : []),
    ];
  }

  // ---- user manuals (known.js) ----
  const cautions = all => el("ul", { className: "dc-care" }, ...all.map(c => el("li", {}, icon("warning"), el("span", { dir: "auto" }, ...(c.kind ? [el("strong", { textContent: t(`dc.manual.kind.${c.kind}`) }), " · "] : []), c.text))));
  /** What somebody wrote about a function, or a task found out: one page of a program. */
  function inside(m, p) {
    const does = b => { const d = b.does, what = t(`dc.guides.${d.what}`, { side: d.side ? t(`dc.guides.${d.side}`) : "", title: d.title ?? "" }); return d.back === null ? `${what} ${t("dc.guides.stays")}` : what; };
    const remove = el("button", { type: "button", className: "pkm-btn", textContent: t("dc.manual.forget") });
    remove.onclick = async () => { const restore = PKM.busy(remove); try { await call("manuals.forget", { app: m.app, id: p.id }); await Known.refresh(); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); } };
    const part = (key, ...rest) => el("div", { className: "dc-lines" }, el("h4", { textContent: t(key) }), ...rest);
    return el("div", { className: "dc-lines" }, p.how ? el("p", { className: "dc-said", textContent: p.how, dir: "auto" }) : el("p", { className: "pkm-muted", textContent: t("dc.manual.empty") }),
      ...(p.cautions.length ? [cautions(p.cautions)] : []),
      ...(p.buttons.length ? [part("dc.manual.named", el("ul", { className: "dc-plain" }, ...p.buttons.map(b => el("li", {}, el("strong", { textContent: b.name, dir: "auto" }), `: ${does(b)}`))))] : []),
      ...(p.unknown.length ? [part("dc.manual.unknown", el("ul", { className: "dc-plain" }, ...p.unknown.map(u => el("li", { textContent: u, dir: "auto" }))))] : []),
      ...(p.proof ? [el("p", { className: "pkm-muted", textContent: [t("dc.manual.saw", { date: date(p.proof.at) }), p.proof.version ? t("dc.manual.version", { v: p.proof.version }) : "", p.proof.saw].filter(Boolean).join(" · "), dir: "auto" })] : []),
      el("p", { className: "pkm-muted", textContent: t(`dc.manual.from.${p.from}`) }), el("div", { className: "dc-row" }, remove));
  }
  const head = (title, more, ...buttons) => el("div", { className: "dc-head" }, el("div", {}, el("h3", { textContent: title, dir: "auto" }), ...(more ? [el("span", { className: "pkm-muted", textContent: more, dir: "auto" })] : [])), ...buttons);
  /** A job it can do by itself: its steps and how it knows that one is done. */
  function job(j) {
    const remove = el("button", { type: "button", className: "pkm-btn", textContent: t("dc.jobs.delete") });
    remove.setAttribute("aria-label", t("dc.jobs.deleteOne", { name: j.title }));
    remove.onclick = () => forget(remove, t("dc.jobs.ask", { name: j.title }), { name: j.name });
    const all = el("button", { type: "button", className: "pkm-btn", textContent: t("dc.jobs.all") });
    all.onclick = () => forget(all, t("dc.jobs.askAll", { n: jobs.length }), {});
    return [head(j.title, "", remove), el("ol", {}, ...j.steps.map(s => el("li", { textContent: s.holds ? t("dc.jobs.step", { step: s.purpose, sign: s.holds }) : s.purpose }))), el("p", { className: "pkm-muted", textContent: t("dc.jobs.text") }), ...(jobs.length > 1 ? [el("div", { className: "dc-row" }, all)] : [])];
  }

  // ---- the list at the side: several chosen at once ----
  const chosen = PKM.multiSelect($("known-list"), { rows: ".pkm-tree-item[data-key]:not([data-fixed])", onChange: () => bar() });
  function bar() {
    const n = chosen.keys.length;
    show("chosen", chosen.mode);
    $("chosen").firstElementChild.textContent = t("dc.saw.chosen", { n });
    $("saw-pictures").disabled = !taskKeys().length;
    $("saw-tasks").disabled = !n;
  }
  const taskKeys = () => chosen.keys.filter(k => k.startsWith("task:") && runs.some(r => `task:${r.task}` === k)).map(k => k.slice(5));
  /** What only this page knows of: runs of the Showroom, and tasks of which only the pictures are left. */
  const more = () => [...Room.items(), ...past().map(p => { const run = runs.find(r => r.task === p.id); return { id: `task:${p.id}`, kind: "task", app: "", program: "", what: p.title, state: run?.asks ? "asks" : p.task ? p.task.state === "denied" ? "stopped" : p.task.state : "done", at: p.task?.createdAt ?? p.at }; })];

  // ---- the one box: in a program of the dock, or one the words speak of ----
  const program = () => inApp ? Known.program(inApp) : (r => r && r.id !== not ? r : null)(Known.named($("goal").value));
  function box() {
    const r = program(), into = $("ask-in"), lang = document.documentElement.lang;
    // What he wrote there stays while the page is drawn anew.
    if (into.dataset.of === (r?.id ?? "") && into.dataset.lang === lang && into.childElementCount) return;
    into.dataset.of = r?.id ?? ""; into.dataset.lang = lang;
    if (!r) { const i = Tip.set(el("button", { type: "button", className: "pkm-btn icon" }, icon("info")), t("dc.ask.note"), t("dc.empty")); i.setAttribute("aria-label", t("dc.ask.note")); into.replaceChildren(i); return; }
    const x = el("button", { type: "button" }, icon("close")), chip = Tip.set(el("span", { className: "pkm-chip dc-chip" }, Chooser.face(Known.real(r.id), r.name), el("span", { textContent: r.name, dir: "auto" }), x), t("dc.ask.manual", { name: r.name }), t("dc.loop.note"));
    x.setAttribute("aria-label", t("dc.ask.without", { name: r.name }));
    x.onclick = () => { not = r.id; inApp = null; render(); $("goal").focus(); };
    const most = el("input", { id: "ask-most", className: "pkm-input", type: "number", min: 1, max: 300, step: 1, value: "20" });
    most.setAttribute("aria-label", t("dc.learn.most"));
    into.replaceChildren(chip, el("label", { className: "dc-row dc-credits" }, most, el("span", { className: "pkm-muted", textContent: t("dc.tree.unit") })));
  }

  function render() {
    const live = (tasks ?? []).filter(x => !FINAL.includes(x.state)), has = { tasks: true, room: Room.possible, apps: !!(Known.any || jobs?.length || page?.possible) };
    // Not known yet: the tab he was on waits; not there any more: the first one.
    const here = has[part] || !tasks || part === "room" && Room.possible === null ? part : "tasks";
    if (here !== part) part = here;
    for (const b of $("parts").children) { b.hidden = !has[b.dataset.value]; b.setAttribute("aria-selected", String(b.dataset.value === part)); }
    show("parts", has.room || has.apps);
    for (const s of document.querySelectorAll("[data-part]")) s.hidden = s.dataset.part !== part;
    Known.ready();
    Known.side();
    bar();
    const id = Known.tab === "tasks" ? Known.at.slice(5) : null, past1 = id && !live.some(x => x.id === id) ? past().find(p => p.id === id) ?? (Known.task ? { id, title: nameOf(Known.task), at: Known.task.endedAt ?? Known.task.createdAt, task: Known.task } : null) : null, now = !past1, free = now && page?.possible && !live.some(x => x.thinks || x.state === "needs-grant");
    show("ask", free);
    if (free) box();
    show("dock", part === "apps" || part === "tasks" && free && Known.any);
    if (part === "tasks" && free) Known.row($("dock"), { chosen: program()?.id ?? null, pick: r => { [inApp, not] = program()?.id === r ? [null, r] : [r, null]; render(); $("goal").focus(); } });
    show("not-here", now && page && !page.possible);
    if (page && !page.possible) {
      $("not-here-text").textContent = page.windows.length ? t("dc.else.online", { names: page.windows.join(", ") }) : t("dc.else.none");
      show("ask-chat", page.windows.length > 0);
    }
    $("problem").textContent = problem;
    show("problem", now && problem);
    show("running", now && (live.length || waiting.line.length));
    $("running").replaceChildren(...live.map(running), ...waiting.line.map((w, i) => next(w, !live.length && i === 0)));
    show("ask-more", runs.some(r => !r.keep && !r.running));
    show("one", past1);
    if (past1) {
      // What he opened stays open while it is drawn again.
      const was = $("one").dataset.id === past1.id && !!$("one").querySelector("details[open]");
      PKM.keep($("one"), () => $("one").replaceChildren(...one(past1)));
      $("one").dataset.id = past1.id;
      if (was && $("one").querySelector("details")) $("one").querySelector("details").open = true;
    }
    if (part === "apps") Known.render();
    document.dispatchEvent(new Event("dc:known"));
    if (part === "room") Room.render();
    const goal = $("goal");
    goal.placeholder = t("dc.ask.placeholder");
    goal.setAttribute("aria-label", goal.placeholder);
    for (const [id, key] of [["settings", "dc.settings"], ["ask-more", "dc.tree.more"], ["saw-pictures", "dc.saw.pictures"], ["saw-tasks", "dc.saw.tasks"], ["unchoose", "dc.saw.close"]]) { $(id).title = t(key); $(id).setAttribute("aria-label", t(key)); }
    $("begin").disabled = !goal.value.trim();
  }
  async function forget(button, question, args) {
    if (!(await PKM.confirm({ title: question, ok: t("dc.jobs.delete"), danger: true }))) return;
    const restore = PKM.busy(button);
    try { await call("ways.forget", args); await refresh(); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); }
  }
  async function refresh() {
    try {
      const [a, b, c] = await Promise.all([page ?? call("page"), call("tasks.list"), call("ways.list")]);
      [page, tasks, jobs, waiting] = [a, b.tasks, c.jobs, { line: b.line ?? [], held: b.held === true }];
    } catch (error) { problem = words(error); }
    runs = await Saw.refresh();
    // Somebody asks to see them: that is why the page was opened.
    for (const r of runs) if (r.asks && !asked.has(r.task)) { asked.add(r.task); Known.pick(`task:${r.task}`); }
    render();
  }
  $("goal").oninput = () => { $("begin").disabled = !$("goal").value.trim(); if (!$("goal").value) not = null; const r = program()?.id ?? ""; if (r !== ($("ask-in").dataset.of ?? "")) render(); };
  $("ask-more").onclick = () => PKM.menu.context($("ask-more"), [{ label: `${t("dc.saw.all")} (${Saw.all()})`, icon: "trash", danger: true, run: () => void Saw.clear($("ask-more")) }]);
  $("goal").onkeydown = event => { if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); $("ask").requestSubmit(); } };
  $("ask").onsubmit = async event => {
    event.preventDefault();
    const goal = $("goal").value.trim();
    if (!goal || $("begin").disabled) return;
    const restore = PKM.busy($("begin"));
    problem = "";
    const r = program();
    try { await call("user.start", { goal, ...(r ? { ...(r.program?.id ? { program: { id: r.program.id } } : { app: r.program?.exe ?? r.name }), credits: Number($("ask-most").value) || 20 } : {}) }); $("goal").value = ""; inApp = not = null; Known.leave(); } catch (error) { problem = words(error); } finally { restore(); await refresh(); }
  };
  $("settings").onclick = () => open("pkm.settings/settings", "pkm.desktop");
  $("ask-chat").onclick = () => open("pkm.chat/chat");
  document.addEventListener("dc:changed", () => void refresh());
  // A task that runs says much; the page is drawn at most twice a second.
  let soon = null;
  PKM.events(["desktop.task.changed", "desktop.task.ended"], () => { soon ??= setTimeout(() => { soon = null; void refresh(); }, 400); });

  const go = value => { if (part !== value) { part = value; chosen.setMode(false); try { localStorage.setItem("pkm.desktop.tab", part); } catch { /* as above */ } } render(); };
  // The tab he is on once more: away from what was opened there, to what one does there.
  $("parts").addEventListener("click", e => { const value = e.target.closest("button")?.dataset.value; if (value === part && Known.tab === value) { if (value === "room") void Room.pick("now"); if (value !== "apps") Known.leave(); } }, true);
  PKM.tabs($("parts"), go);
  $("unchoose").onclick = () => chosen.setMode(false);
  $("saw-pictures").onclick = async e => { const keys = taskKeys(); chosen.setMode(false); await Saw.away(e.currentTarget, "pictures", keys); };
  $("saw-tasks").onclick = async () => { const keys = chosen.keys; chosen.setMode(false); await Known.drop(keys); };
  Room.changed = render;
  Room.leaves = () => { if (Known.tab === "room") Known.leave(); };
  // "I'll show it" (show.js): while he is at it, the rest of this tab waits.
  /** A link was followed. */
  Links.opens = id => Known.refresh().then(() => Known.pick(id));
  WithMe.mount($("with-me-here"), { button: $("with-me"), program: () => Chooser.sure(), changed: possible => show("with-me-here", possible), busy: on => { $("app").style.display = on ? "none" : ""; $("learn-own").classList.toggle("primary", !on); }, opens: id => { if (id) Known.pick(`rec:${id}`); else void Known.follow(); } });
  Known.mount({ changed: render, more, chosen, jobs: () => jobs ?? [], job, page: (app, p) => inside({ app }, p), undo: Saw.undo, again, go: (tab, id) => { if (tab === "room" && id) void Room.pick(id.slice(5)); go(tab ?? part); } });

  addEventListener("pkm:locale", render);
  PKM.onShow(() => { page = null; void refresh(); void Room.refresh(); });
  void refresh();
  void Room.refresh();
})();
