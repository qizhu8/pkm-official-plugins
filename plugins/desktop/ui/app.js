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
  let page = null, tasks = null, problem = "", all = false, jobs = null, banner = {};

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
  /** The browser downloads it; in VS Code the system's Save window asks where. */
  function saveFile(name, blob) {
    if (PKM.saveFile) return PKM.saveFile({ name, blob });
    const link = el("a", { href: URL.createObjectURL(blob), download: name });
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }
  /** What its model was shown, one look after the other; asked for when he opens it. */
  const boxes = new Map();
  function saw(task) {
    // The same one while the list is drawn again: what he opened stays, and its pictures are not asked for twice.
    if (boxes.has(task.id)) return boxes.get(task.id);
    const list = el("div", { className: "dc-saw" }), box = el("details", { className: "dc-seen" }, el("summary", { textContent: t("dc.saw") }), list);
    box.ontoggle = async () => {
      if (!box.open || list.childElementCount) return;
      try {
        const { looks } = await call("seen.list", { taskId: task.id });
        if (!looks.length) { list.append(el("p", { className: "pkm-muted", textContent: t("dc.saw.none") })); return; }
        const save = el("button", { type: "button", className: "pkm-btn", textContent: t("dc.saw.save") });
        save.onclick = async () => {
          const restore = PKM.busy(save);
          try { const { name, html } = await call("seen.page", { taskId: task.id }); saveFile(name, new Blob([html], { type: "text/html" })); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); }
        };
        list.append(el("p", { className: "pkm-muted", textContent: t("dc.saw.text") }), save, ...looks.map(l => {
          const item = el("figure", {}, el("figcaption", { textContent: `${l.n} · ${l.window}`, dir: "auto" }));
          if (l.picture) {
            const img = el("img", { alt: t("dc.saw.alt", { n: l.n }), width: l.picture.width, height: l.picture.height, loading: "lazy" });
            new IntersectionObserver((seen, eye) => { if (!seen.some(x => x.isIntersecting)) return; eye.disconnect(); void call("seen.picture", { taskId: task.id, n: l.n }).then(r => { img.src = `data:image/jpeg;base64,${r.data}`; }, () => img.remove()); }).observe(img);
            item.append(img);
          } else item.append(el("span", { className: "pkm-muted", textContent: t("dc.saw.words") }));
          return item;
        }));
      } catch (error) { list.replaceChildren(el("p", { className: "pkm-error", textContent: words(error) })); }
    };
    boxes.set(task.id, box);
    return box;
  }
  function past(task) {
    const steps = (task.steps ?? []).filter(s => s.intent), said = task.result?.summary || (task.state === "done" ? "" : task.state === "denied" ? "" : task.reason ?? "");
    const lines = [el("span", { className: "dc-goal", textContent: nameOf(task), dir: "auto" }), el("span", { className: "pkm-muted", textContent: [stateText(task), rows(task), date(task.endedAt ?? task.createdAt)].filter(Boolean).join(" · ") })];
    const inside = [...(said ? [el("p", { textContent: said, dir: "auto" })] : []), ...(steps.length ? [el("ol", {}, ...steps.map(s => el("li", { textContent: s.intent })))] : [])];
    // Tasks of before had no model, or kept nothing.
    if (task.usage?.calls && Date.now() - task.createdAt < 3 * 86_400_000) inside.push(saw(task));
    const mark = icon(task.job?.items?.some(i => i.state === "check") ? "eye" : ICON[task.state] ?? "circle-outline");
    const turn = icon("chevron-right dc-turn");
    if (!inside.length) return el("div", { className: "dc-item" }, mark, el("div", {}, ...lines));
    return el("div", { className: "dc-item" }, mark, el("details", { className: "dc-past" }, el("summary", {}, ...lines, turn), ...inside));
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
      const [a, b, c] = await Promise.all([page ?? call("page"), call("tasks.list"), call("ways.list")]);
      [page, tasks, jobs] = [a, b.tasks, c.jobs];
    } catch (error) { problem = words(error); }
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
    if (m.long) add("line", m.long.lost || !m.long.whole ? part("lost", { n: n(m.long.lost), of: n(m.long.points) }) : part("whole", { of: n(m.long.points), rate: n(Math.round(m.long.points / Math.max(m.long.seconds, 0.1))) }));
    if (m.slow) add("slow", m.slow.perSecond ? part("rate", { rate: n(m.slow.perSecond) }) : part("never"));
    if (m.text) add("typed", m.text.wrong === 0 ? part("right", { of: n(m.text.characters), rate: n(m.text.perSecond) }) : part("wrong", { n: n(m.text.wrong), of: n(m.text.characters) }));
    if (m.kinds) add("kinds", m.kinds.wrong.length ? part("not", { names: m.kinds.wrong.map(k => part(`k.${k.toLowerCase().replace(/\W+/g, "-")}`)).join(", ") }) : part("all", { of: m.kinds.of }));
    if (m.kinds?.taken?.length) add("shortcut", part("taken", { names: m.kinds.taken.join(", ") }));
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
  $("copy").onclick = async () => {
    const { table, last, failed } = hands;
    await PKM.copy([...(table ? [measured(table).map(r => r.join(": ")).join("\n"), JSON.stringify(table)] : []), ...(last ? [failed, JSON.stringify(last)] : [])].join("\n\n"));
  };
  PKM.events(["desktop.hands.changed"], () => void refreshHands());

  addEventListener("pkm:locale", () => { boxes.clear(); render(); renderHands(); });
  PKM.onShow(() => { page = null; void refresh(); void refreshHands(); });
  void refresh();
  void refreshHands();

  $("all").onclick = () => forget($("all"), t("dc.jobs.askAll", { n: jobs.length }), {});
})();
