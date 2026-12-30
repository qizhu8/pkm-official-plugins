// Tools › Desktop Control: Tasks (say what to do, what runs, what was done), Showroom (room.js: the tests) and User manuals (what PKM knows of
// programs, and the jobs it does by itself). The list at the side belongs to the tab. The plugin does and keeps all of it; this page only shows it and passes the clicks on.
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
  const FINAL = ["done", "failed", "stopped", "denied"];
  const ICON = { done: "pass", failed: "error", stopped: "circle-slash", denied: "circle-slash" };
  let page = null, tasks = null, problem = "", jobs = null, guides = null, banner = {}, runs = [];
  /** What is chosen at the side, for each tab; and the tab, which stays when he comes back. */
  const at = { tasks: "now", apps: null }, asked = new Set();
  let part = "tasks", app = null;
  try { part = localStorage.getItem("pkm.desktop.tab") || part; } catch { /* a sandboxed frame may have no storage */ }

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
        ...(Loop.steps(task) ? [Loop.steps(task), ...Loop.question(task)] : step ? [el("span", { textContent: step })] : []), ...(approval ? [banner.at] : []), ...(buttons.length ? [el("div", { className: "dc-row" }, ...buttons)] : [])));
  }
  /** Everything that is over, also what only its pictures are left of. */
  function past() {
    const over = (tasks ?? []).filter(x => FINAL.includes(x.state)), ids = new Set((tasks ?? []).map(x => x.id));
    return [...over.map(x => ({ id: x.id, title: nameOf(x), at: x.endedAt ?? x.createdAt, task: x })), ...runs.filter(r => !ids.has(r.task)).map(r => ({ id: r.task, title: r.title, at: r.at }))].sort((a, b) => b.at - a.at);
  }
  function one({ id, title, at, task }) {
    const steps = (task?.steps ?? []).filter(s => s.intent), said = task?.result?.summary || (!task || ["done", "denied"].includes(task.state) ? "" : task.reason ?? ""), pictures = Saw.view(id), run = runs.find(r => r.task === id);
    const trail = Loop.steps(task), list = trail ? el("details", { className: "pkm-details", open: true }, el("summary", { textContent: task.how || t("dc.steps", { n: trail.children.length }) }), trail) : steps.length ? el("details", { className: "pkm-details" }, el("summary", { textContent: t("dc.steps", { n: steps.length }) }), el("ol", {}, ...steps.map(s => el("li", { textContent: s.intent })))) : null;
    return [
      el("div", { className: "dc-head" }, el("div", {}, el("h3", { textContent: title, dir: "auto" }), el("span", { className: "pkm-muted", textContent: [task && stateText(task), task && rows(task), date(at), run && Saw.count(run)].filter(Boolean).join(" · ") })), ...Saw.buttons(id)),
      // With pictures the results stand above them, check by check.
      ...(said && !pictures ? [el("p", { className: "dc-said", textContent: said, dir: "auto" })] : []), ...(pictures ? [pictures] : []), ...(list ? [list] : []),
    ];
  }

  // ---- user manuals ----
  let page1 = null;
  /** The manual of a program: what to be careful about, then its functions by area, one line each; a click opens how it goes. */
  function manual(m) {
    const remove = el("button", { type: "button", className: "pkm-btn", textContent: t("dc.jobs.delete") });
    remove.setAttribute("aria-label", t("dc.jobs.deleteOne", { name: m.title ?? m.app }));
    remove.onclick = async () => {
      if (!(await PKM.confirm({ title: t("dc.manual.ask", { name: m.title ?? m.app }), ok: t("dc.jobs.delete"), danger: true }))) return;
      const restore = PKM.busy(remove);
      try { await call("manuals.forget", { app: m.app }); await refresh(); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); }
    };
    const areas = new Map();
    for (const e of m.entries) { const area = e.area || t("dc.manual.general"); areas.set(area, [...(areas.get(area) ?? []), e]); }
    return [head(m.title || m.app, [m.title && m.title !== m.app ? m.app : "", m.version ? t("dc.manual.version", { v: m.version }) : "", m.of ? t("dc.manual.count", { described: m.described, of: m.of, proven: m.proven }) : ""].filter(Boolean).join(" · "), remove),
      ...(m.about ? [el("p", { className: "dc-said", textContent: m.about, dir: "auto" })] : []),
      ...(m.cautions.length ? [el("section", { className: "dc-lines" }, el("h4", { textContent: t("dc.manual.cautions") }), cautions(m.cautions))] : []),
      ...[...areas].map(([area, some]) => el("section", { className: "dc-group" }, el("h4", { textContent: area, dir: "auto" }), el("ul", { className: "dc-list" }, ...some.map(e => line(m, e))))),
      el("p", { className: "pkm-muted", textContent: t("dc.manual.text") })];
  }
  const cautions = all => el("ul", { className: "dc-care" }, ...all.map(c => el("li", {}, icon("warning"), el("span", { dir: "auto" }, ...(c.kind ? [el("strong", { textContent: t(`dc.manual.kind.${c.kind}`) }), " · "] : []), c.text))));
  const STATE = { proven: ["pass", "dc-ok"], again: ["question", "dc-warn"], described: ["circle-outline", "pkm-muted"], new: ["circle-large-outline", "pkm-muted"] };
  const titleOf = e => ["behaves", "buttons", "notes"].includes(e.facts) ? t(`dc.manual.${e.facts}`) : e.title;
  function line(m, e) {
    const key = `${m.app}/${e.id}`, open = page1?.key === key, [name, cls] = e.facts ? ["info", "pkm-muted"] : STATE[e.state], said = e.facts ? "" : t(`dc.manual.is.${e.state}`), mark = el("span", { className: `codicon codicon-${name} ${cls}` });
    if (said) { mark.setAttribute("role", "img"); mark.setAttribute("aria-label", said); } else mark.setAttribute("aria-hidden", "true");
    const b = el("button", { type: "button", className: "dc-line dc-alone" }, mark, el("strong", { textContent: titleOf(e), dir: "auto" }), el("span", { className: "dc-figure pkm-muted", textContent: e.state === "proven" ? t("dc.manual.on", { date: day(e.proven.at) }) : e.state === "again" ? t("dc.manual.with", { v: e.proven.version }) : said }));
    b.setAttribute("aria-expanded", String(open));
    b.onclick = async () => {
      if (open) { page1 = null; render(); return; }
      try { page1 = { key, page: await call("manuals.page", { app: m.app, id: e.id }) }; } catch (error) { PKM.toast(words(error), { icon: "error" }); }
      render();
    };
    const li = el("li", { className: open ? "open" : "" }, b);
    li.dataset.key = e.id;
    if (open) li.append(inside(m, page1.page));
    return li;
  }
  const day = at => new Date(at).toLocaleDateString(document.documentElement.lang || undefined, { day: "numeric", month: "short" });
  function inside(m, p) {
    const does = b => { const d = b.does, what = t(`dc.guides.${d.what}`, { side: d.side ? t(`dc.guides.${d.side}`) : "", title: d.title ?? "" }); return d.back === null ? `${what} ${t("dc.guides.stays")}` : what; };
    const remove = el("button", { type: "button", className: "pkm-btn", textContent: t("dc.manual.forget") });
    remove.onclick = async () => { const restore = PKM.busy(remove); try { await call("manuals.forget", { app: m.app, id: p.id }); page1 = null; await refresh(); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); } };
    const part = (key, ...rest) => el("div", { className: "dc-lines" }, el("h4", { textContent: t(key) }), ...rest);
    return el("div", { className: "dc-more" }, p.how ? el("p", { className: "dc-said", textContent: p.how, dir: "auto" }) : el("p", { className: "pkm-muted", textContent: t("dc.manual.empty") }),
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

  // ---- the list at the side ----
  const chosen = PKM.multiSelect($("side"), { rows: "[data-key]:not([data-fixed])", onChange: () => bar() });
  function bar() {
    const n = chosen.keys.length;
    show("chosen", chosen.mode);
    $("chosen").firstElementChild.textContent = t("dc.saw.chosen", { n });
    for (const id of ["saw-pictures", "saw-tasks"]) $(id).disabled = !n;
  }
  /** `key`, `icon`, `title`, `meta`; `fixed`: not one of those that can be chosen together. */
  function row({ key, icon: name, cls = "", label = "", title, meta, fixed }, active, pick) {
    const mark = icon(`${name} ${cls}`), item = el("li", { className: `pkm-tree-item${active ? " active" : ""}`, tabIndex: 0 }, ...(fixed ? [] : [el("input", { type: "checkbox", className: "pkm-select-check", tabIndex: -1, ariaLabel: title })]), mark, el("span", { className: "pkm-title", textContent: title, title, dir: "auto" }), ...(meta ? [el("span", { className: "pkm-meta", textContent: meta })] : []));
    if (label) { mark.removeAttribute("aria-hidden"); mark.setAttribute("role", "img"); mark.setAttribute("aria-label", label); }
    if (active) item.setAttribute("aria-current", "true");
    item.dataset.key = key;
    if (fixed) item.dataset.fixed = "";
    item.onclick = () => { pick(key); render(); };
    item.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); item.onclick(); } };
    return item;
  }
  const inTasks = () => {
    const live = (tasks ?? []).filter(x => !FINAL.includes(x.state)), over = past();
    if (at.tasks !== "now" && !over.some(p => p.id === at.tasks)) at.tasks = "now";
    return { title: "dc.before", n: over.length, items: [{ key: "now", fixed: true, ...(live.length ? { icon: live.some(asks) ? "bell" : "loading", cls: live.some(asks) ? "" : "codicon-modifier-spin", title: t("dc.now"), meta: nameOf(live[0]) } : { icon: "add", title: t("dc.new") }) },
      ...over.map(p => { const run = runs.find(r => r.task === p.id), look = p.task?.job?.items?.some(i => i.state === "check"); return { key: p.id, fixed: !run, icon: look ? "eye" : ICON[p.task?.state] ?? "device-camera", label: p.task ? stateText(p.task) : "", title: p.title, meta: [date(p.at), run?.asks ? t("dc.saw.wants") : ""].filter(Boolean).join(" · ") }; })] };
  };
  const inApps = () => {
    const all = [...(guides ?? []).map(g => ({ key: `app:${g.app}`, icon: "book", title: g.title || g.app, meta: g.of ? t("dc.manual.count", { described: g.described, of: g.of, proven: g.proven }) : "" })), ...(jobs ?? []).map(j => ({ key: `job:${j.name}`, icon: "checklist", title: j.title, group: t("dc.jobs.title") })), ...WithMe.items().map(x => ({ ...x, group: t("dc.show.list") }))];
    app = all.find(x => x.key === at.apps)?.key ?? all[0]?.key ?? null;
    return { title: "dc.manual.programs", n: guides?.length ?? 0, items: all.map(x => ({ ...x, fixed: true })) };
  };
  function side() {
    const { title, n, items } = part === "room" ? Room.side() : part === "apps" ? inApps() : inTasks(), now = part === "room" ? Room.at : part === "apps" ? app : at[part];
    const pick = key => { if (part === "room") Room.pick(key); else at[part] = key; if (part === "apps") WithMe.show(key.startsWith("rec:") ? key.slice(4) : null); };
    $("side-title").textContent = t(title);
    $("side-n").textContent = String(n);
    PKM.keep($("nav"), () => $("side").replaceChildren(...items.flatMap((x, i) => [...(x.group && x.group !== items[i - 1]?.group ? [el("li", { className: "pkm-tree-divider", textContent: x.group })] : []), row(x, x.key === now, pick)])));
    show("choose", part === "tasks" && items.filter(x => !x.fixed).length > 1);
    chosen.sync();
    bar();
  }

  function render() {
    const live = (tasks ?? []).filter(x => !FINAL.includes(x.state)), has = { tasks: true, room: Room.possible, apps: !!(guides?.length || jobs?.length || page?.possible) };
    // Not known yet: the tab he was on waits; not there any more: the first one.
    const here = has[part] || !tasks || part === "room" && Room.possible === null ? part : "tasks";
    if (here !== part) part = here;
    for (const b of $("parts").children) { b.hidden = !has[b.dataset.value]; b.setAttribute("aria-selected", String(b.dataset.value === part)); }
    show("parts", has.room || has.apps);
    for (const s of document.querySelectorAll("[data-part]")) s.hidden = s.dataset.part !== part;
    side();
    const past1 = at.tasks === "now" ? null : past().find(p => p.id === at.tasks), now = !past1;
    show("ask", now && page?.possible && !live.length);
    Loop.render(now && page?.possible && !live.length);
    show("not-here", now && page && !page.possible);
    if (page && !page.possible) {
      $("not-here-text").textContent = page.windows.length ? t("dc.else.online", { names: page.windows.join(", ") }) : t("dc.else.none");
      show("ask-chat", page.windows.length > 0);
    }
    $("problem").textContent = problem;
    show("problem", now && problem);
    show("running", now && live.length);
    $("running").replaceChildren(...live.map(running));
    show("empty", now && page?.possible && tasks && !live.length);
    $("saw-n").textContent = Saw.all();
    show("saw", now && runs.length && !live.length);
    show("saw-all", runs.some(r => !r.keep && !r.running));
    show("one", past1);
    if (past1) {
      // What he opened stays open while it is drawn again.
      const was = $("one").dataset.id === past1.id && !!$("one").querySelector("details[open]");
      PKM.keep($("one"), () => $("one").replaceChildren(...one(past1)));
      $("one").dataset.id = past1.id;
      if (was && $("one").querySelector("details")) $("one").querySelector("details").open = true;
    }
    if (part === "apps") { const [kind, name] = [app?.slice(0, 3), app?.slice(4)]; PKM.keep($("app"), () => $("app").replaceChildren(...(kind === "app" ? manual(guides.find(g => g.app === name)) : kind === "job" ? job(jobs.find(j => j.name === name)) : []))); }
    if (part === "room") Room.render();
    const goal = $("goal");
    goal.placeholder = t("dc.ask.placeholder");
    goal.setAttribute("aria-label", goal.placeholder);
    for (const [id, key] of [["settings", "dc.settings"], ["choose", "dc.saw.choose"], ["saw-pictures", "dc.saw.pictures"], ["saw-tasks", "dc.saw.tasks"], ["unchoose", "dc.saw.close"]]) { $(id).title = t(key); $(id).setAttribute("aria-label", t(key)); }
    $("begin").disabled = !goal.value.trim();
  }
  async function forget(button, question, args) {
    if (!(await PKM.confirm({ title: question, ok: t("dc.jobs.delete"), danger: true }))) return;
    const restore = PKM.busy(button);
    try { await call("ways.forget", args); await refresh(); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); }
  }
  async function refresh() {
    try {
      const [a, b, c, d] = await Promise.all([page ?? call("page"), call("tasks.list"), call("ways.list"), call("manuals.list")]);
      [page, tasks, jobs, guides] = [a, b.tasks, c.jobs, d.manuals];
    } catch (error) { problem = words(error); }
    runs = await Saw.refresh();
    // Somebody asks to see them: that is why the page was opened.
    for (const r of runs) if (r.asks && !asked.has(r.task)) { asked.add(r.task); [part, at.tasks] = ["tasks", r.task]; }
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
    try { await call("user.start", { goal }); $("goal").value = ""; at.tasks = "now"; } catch (error) { problem = words(error); } finally { restore(); await refresh(); }
  };
  $("settings").onclick = () => open("pkm.settings/settings", "pkm.desktop");
  $("ask-chat").onclick = () => open("pkm.chat/chat");
  document.addEventListener("dc:changed", () => void refresh());
  // A task that runs says much; the page is drawn at most twice a second.
  let soon = null;
  PKM.events(["desktop.task.changed", "desktop.task.ended"], () => { soon ??= setTimeout(() => { soon = null; void refresh(); }, 400); });

  PKM.tabs($("parts"), value => { part = value; chosen.setMode(false); try { localStorage.setItem("pkm.desktop.tab", part); } catch { /* as above */ } render(); });
  $("choose").onclick = () => chosen.setMode(!chosen.mode);
  $("unchoose").onclick = () => chosen.setMode(false);
  const away = what => async e => { const keys = chosen.keys; chosen.setMode(false); await Saw.away(e.currentTarget, what, keys); };
  $("saw-pictures").onclick = away("pictures");
  $("saw-tasks").onclick = away("run");
  Room.changed = render;
  // "With me" (show.js): while he is at it, the rest of this tab waits.
  WithMe.mount($("with-me-here"), { button: $("with-me"), program: () => $("learn-app").value, changed: possible => show("with-me-here", possible), busy: on => { for (const id of ["learn-manuals", "app"]) $(id).style.display = on ? "none" : ""; }, opens: id => { at.apps = id && `rec:${id}`; render(); } });

  addEventListener("pkm:locale", render);
  PKM.onShow(() => { page = null; void refresh(); void Room.refresh(); });
  void refresh();
  void Room.refresh();
})();
