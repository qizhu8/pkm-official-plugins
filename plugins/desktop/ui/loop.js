// How each step of any task was done: the same list as in the bar on his screen. The words come from the plugin.
const Loop = (() => {
  const $ = id => document.getElementById(id), t = (key, vars) => PKM.t(key, vars), call = (method, args = {}) => PKM.capability("pkm.desktop", method, args);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const ICON = { done: "pass", failed: "error", now: "loading codicon-modifier-spin", next: "circle-outline", waits: "question" };
  /** To the function in its manual. */
  function open({ app, function: fn }) {
    Known.open(app, fn);
  }
  const how = s => { const b = el(s.ref?.function ? "button" : "span", { className: `dc-how ${s.how.kind}`, textContent: s.how.text, dir: "auto" }); if (s.ref?.function) { b.type = "button"; b.onclick = () => open(s.ref); } return b; };
  /** Null: this task has no such list (a job with rows has its own). */
  function steps(task) {
    const list = task?.shown?.[/^zh/i.test(document.documentElement.lang) ? "zh-hans" : "en"];
    if (!list?.length) return null;
    return el("ol", { className: "dc-trail" }, ...list.map(s => el("li", { className: `${s.state}${s.inner ? " inner" : ""}` }, el("span", { className: `codicon codicon-${ICON[s.state]}${s.state === "done" ? " dc-ok" : s.state === "failed" ? " dc-bad" : ""}`, ariaHidden: "true" }),
      el("div", {}, el("strong", { textContent: s.text, dir: "auto" }), ...(s.how ? [how(s)] : []), ...(s.under ?? []).map(u => el("span", { className: u.is === "note" ? "pkm-muted" : `dc-wrote ${u.is}`, textContent: u.text, dir: "auto" }))), el("span", { className: "pkm-muted", textContent: s.right ?? "" }))));
  }
  /** The one question it has, with its buttons: the same as in the bar. */
  function question(task) {
    const asks = task.trail?.asks;
    if (!asks) return [];
    return [el("strong", { textContent: asks.text, dir: "auto" }), el("div", { className: "dc-row" }, ...asks.buttons.map(b => { const e = el("button", { type: "button", className: `pkm-btn${b.main ? " primary" : ""}`, textContent: b.label }); e.onclick = async () => { const restore = PKM.busy(e); try { await call("trail.answer", { taskId: task.id, ask: asks.id, button: b.id }); } catch (error) { PKM.toast(error?.message ?? String(error), { icon: "error" }); } finally { restore(); } }; return e; }))];
  }
  return { steps, question };
})();
