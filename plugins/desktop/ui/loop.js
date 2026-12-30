// How each step of a task was done: one line for each, the rest when it is opened. The words come from the plugin, the same as in the bar on his screen.
// And the choice beside Start: with which User manual.
const Loop = (() => {
  const $ = id => document.getElementById(id), t = (key, vars) => PKM.t(key, vars), call = (method, args = {}) => PKM.capability("pkm.desktop", method, args);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const ICON = { done: "pass", failed: "error", now: "loading codicon-modifier-spin", next: "circle-outline", waits: "question" }, opened = new Set();
  let manuals = [];
  /** To the function in its manual. */
  function open({ app, function: fn }) {
    document.querySelector('#parts [data-value="apps"]').click();
    const at = $(`manual:${app}:${fn}`);
    for (let d = at; d; d = d.parentElement?.closest("details")) d.open = true;
    at?.scrollIntoView({ block: "center" });
  }
  function line(task, s, i) {
    const id = `${task.id}:${i}`, [time, cost] = (s.right ?? "").split(" · "), more = [];
    if (s.ref?.function) { const b = el("button", { type: "button", className: "dc-how", textContent: s.how.text, dir: "auto" }); b.onclick = () => open(s.ref); more.push(b); } else if (s.how) more.push(el("span", { textContent: s.how.text, dir: "auto" }));
    more.push(...(s.under ?? []).map(u => el("span", { className: u.is === "note" ? "pkm-muted" : `dc-wrote ${u.is}`, textContent: u.text, dir: "auto" })));
    if (cost) more.push(el("span", { className: "pkm-muted", textContent: t("dc.loop.credits", { n: cost }) }));
    const wrote = s.under?.some(u => u.is === "wrote"), d = el("details", { open: opened.has(id) }, el("summary", {}, el("span", { className: `codicon codicon-${ICON[s.state]}${s.state === "done" ? " dc-ok" : s.state === "failed" ? " dc-bad" : ""}`, ariaHidden: "true" }), el("strong", { textContent: s.text, dir: "auto" }),
      wrote ? el("span", { className: "codicon codicon-book pkm-muted", ariaHidden: "true" }) : el("span"), el("span", { className: "pkm-muted", textContent: s.state === "next" ? "" : [s.word, time].filter(Boolean).join(" · ") })), el("div", {}, ...more));
    d.ontoggle = () => { if (d.open) opened.add(id); else opened.delete(id); };
    return el("li", { className: `${s.state}${s.inner ? " inner" : ""}` }, d);
  }
  /** Null: this task has no such list (a job with rows has its own). */
  function steps(task) {
    const list = task?.shown?.[/^zh/i.test(document.documentElement.lang) ? "zh-hans" : "en"];
    return list?.length ? el("ol", { className: "dc-trail" }, ...list.map((s, i) => line(task, s, i))) : null;
  }
  /** The one question it has, with its buttons: the same as in the bar. */
  function question(task) {
    const asks = task.trail?.asks;
    if (!asks) return [];
    return [el("strong", { textContent: asks.text, dir: "auto" }), el("div", { className: "dc-row" }, ...asks.buttons.map(b => { const e = el("button", { type: "button", className: `pkm-btn${b.main ? " primary" : ""}`, textContent: b.label }); e.onclick = async () => { const restore = PKM.busy(e); try { await call("trail.answer", { taskId: task.id, ask: asks.id, button: b.id }); } catch (error) { PKM.toast(error?.message ?? String(error), { icon: "error" }); } finally { restore(); } }; return e; }))];
  }
  function render() {
    const s = $("with"), was = s.value;
    s.hidden = !manuals.length;
    s.replaceChildren(el("option", { value: "", textContent: t("dc.loop.none") }), ...manuals.map(m => el("option", { value: m.app, textContent: t("dc.loop.with", { name: m.name }) })));
    if (manuals.some(m => m.app === was)) s.value = was;
    s.setAttribute("aria-label", t("dc.loop.app"));
  }
  /** Whether it was started with a manual. */
  async function start(goal) { const app = $("with").value; if (!app || $("with").hidden) return false; await call("loop.start", { app, goal }); return true; }
  async function refresh() { try { manuals = (await call("learn.get")).manuals.filter(m => m.functions.some(f => f.state === "proven" || f.state === "partly")); } catch { manuals = []; } document.dispatchEvent(new Event("dc:changed")); }
  PKM.events(["desktop.learn.changed"], () => void refresh());
  PKM.onShow(() => void refresh());
  void refresh();
  return { render, steps, question, start };
})();
