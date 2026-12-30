// Settings › Desktop Control: the jobs PKM knows how to do, by the names of their steps, and deleting them. The plugin keeps them.
(() => {
  const $ = id => document.getElementById(id);
  const t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.desktop", method, args);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  let jobs = null, failed = "";

  function render() {
    $("state").textContent = failed || (jobs && !jobs.length ? t("dc.jobs.none") : "");
    $("state").hidden = !$("state").textContent;
    $("all").hidden = !jobs || jobs.length < 2;
    $("jobs").replaceChildren(...(jobs ?? []).map(job => {
      const remove = el("button", { className: "pkm-btn", textContent: t("dc.jobs.delete") });
      remove.setAttribute("aria-label", t("dc.jobs.deleteOne", { name: job.title }));
      remove.onclick = () => forget(remove, t("dc.jobs.ask", { name: job.title }), { name: job.name });
      return el("div", { className: "dc-job" }, el("details", {}, el("summary", { textContent: job.title }),
        el("ol", {}, ...job.steps.map(s => el("li", { textContent: s.holds ? t("dc.jobs.step", { step: s.purpose, sign: s.holds }) : s.purpose })))), remove);
    }));
  }
  async function forget(button, question, args) {
    if (!(await PKM.confirm({ title: question, ok: t("dc.jobs.delete"), danger: true }))) return;
    const restore = PKM.busy(button);
    try { await call("ways.forget", args); await refresh(); } catch (error) { PKM.toast(error?.message ?? String(error), { icon: "error" }); } finally { restore(); }
  }
  async function refresh() {
    try { ({ jobs } = await call("ways.list")); failed = ""; } catch (error) { failed = error?.message ?? String(error); }
    render();
  }
  // ---- the test of mouse and keyboard ----
  let hands = null;
  const n = value => Number(value).toLocaleString(document.documentElement.lang || undefined);
  /** The table in words: what was measured, and what came of it. */
  function measured(m) {
    const rows = [], add = (key, text) => text && rows.push([t(`dc.hands.${key}`), text]), part = (key, vars) => t(`dc.hands.${key}`, vars);
    for (const s of m.screens ?? []) rows.push([part("screen", { n: s.number, scale: Math.round(s.scale * 100) }), part("hits", { ok: s.hits.within1, of: s.hits.of }) + (s.lost ? ` ${part("lost", { n: n(s.lost), of: n(s.of) })}` : "")]);
    if (m.across) add("across", m.across.lost || !m.across.whole ? part("lost", { n: n(m.across.lost), of: n(m.across.of) }) : part("fine"));
    if (m.long) add("line", m.long.lost || !m.long.whole ? part("lost", { n: n(m.long.lost), of: n(m.long.points) }) : part("whole", { of: n(m.long.points), rate: n(Math.round(m.long.points / Math.max(m.long.seconds, 0.1))) }));
    if (m.slow) add("slow", m.slow.perSecond ? part("rate", { rate: n(m.slow.perSecond) }) : part("never"));
    if (m.text) add("typed", m.text.wrong === 0 ? part("right", { of: n(m.text.characters), rate: n(m.text.perSecond) }) : part("wrong", { n: n(m.text.wrong), of: n(m.text.characters) }));
    if (m.kinds) add("kinds", m.kinds.wrong.length ? part("not", { names: m.kinds.wrong.map(k => part(`k.${k.toLowerCase().replace(/\W+/g, "-")}`)).join(", ") }) : part("all", { of: m.kinds.of }));
    for (const by of ["mouse", "esc"]) if (m.stop?.[by]) add(by, m.stop[by].tried ? part("ms", { noticed: n(m.stop[by].noticed), ms: n(m.stop[by].ms), n: n(m.stop[by].doubtful) }) + (m.stop[by].down.length ? ` ${part("down", { names: m.stop[by].down.join(", ") })}` : "") : part("untried"));
    if (m.dies) add("dies", m.dies.isDown ? part("down", { names: "Shift" }) : part("free"));
    for (const q of m.quiet ?? []) add(q.way, !q.works ? part("no") : [part("yes"), q.movesPointer ? part("moves") : part("stays"), ...(q.takesFocus ? [part("focus")] : [])].join(" "));
    return rows;
  }
  function renderHands() {
    const h = hands, m = h?.table;
    $("hands").hidden = !h?.possible;
    $("test").textContent = t(h?.running ? "dc.hands.stop" : m ? "dc.hands.again" : "dc.hands.start");
    $("testing").textContent = h?.running ?? h?.failed ?? (m ? t("dc.hands.when", { date: new Date(m.at).toLocaleString(document.documentElement.lang || undefined), seconds: n(Math.round(m.seconds)) }) : "");
    $("testing").hidden = !$("testing").textContent;
    for (const id of ["copy", "measured", "honest"]) $(id).hidden = !m || !!h.running;
    $("measured").replaceChildren(...(m ? measured(m) : []).flatMap(([what, text]) => [el("dt", { textContent: what }), el("dd", { textContent: text })]));
  }
  async function refreshHands() {
    try { hands = await call("hands.get"); } catch { hands = null; }
    renderHands();
  }
  $("test").onclick = async () => {
    const restore = PKM.busy($("test"));
    try { await call(hands?.running ? "hands.stop" : "hands.test"); } catch (error) { PKM.toast(error?.message ?? String(error), { icon: "error" }); } finally { restore(); await refreshHands(); }
  };
  $("copy").onclick = async () => { await navigator.clipboard.writeText(`${measured(hands.table).map(r => r.join(": ")).join("\n")}\n\n${JSON.stringify(hands.table)}`); PKM.toast(t("dc.hands.copied")); };
  PKM.events(["desktop.hands.changed"], () => void refreshHands());
  addEventListener("pkm:locale", renderHands);
  PKM.onShow(() => void refreshHands());
  void refreshHands();

  $("all").onclick = () => forget($("all"), t("dc.jobs.askAll", { n: jobs.length }), {});
  addEventListener("pkm:locale", render);
  PKM.events(["desktop.task.ended"], () => void refresh());
  PKM.onShow(() => void refresh());
  void refresh();
})();
