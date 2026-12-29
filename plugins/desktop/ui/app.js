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
  $("all").onclick = () => forget($("all"), t("dc.jobs.askAll", { n: jobs.length }), {});
  addEventListener("pkm:locale", render);
  PKM.events(["desktop.task.ended"], () => void refresh());
  PKM.onShow(() => void refresh());
  void refresh();
})();
