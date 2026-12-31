// "Learn a program": choose it and a limit. What comes of it is the page of that run and its manual (known.js). The plugin does and keeps all of it.
(() => {
  const $ = id => document.getElementById(id), t = (key, vars) => PKM.t(key, vars), call = (method, args = {}) => PKM.capability("pkm.desktop", method, args);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const words = error => error?.message ?? String(error), show = (id, on) => { $(id).hidden = !on; }, OVER = ["done", "stopped", "failed"];
  let state = null;
  try { const d = localStorage.getItem("pkm.desktop.depth"); if (["3", "5", "0"].includes(d)) $("learn-depth").value = d; } catch { /* as below */ }
  function render() {
    show("learn-form", false);
    if (!state?.possible) return;
    const live = state.session && !OVER.includes(state.session.state);
    show("learn-form", !live);
    $("learn-own").textContent = t("dc.learn.own"); Tip.set($("learn-own"), t("dc.learn.text")); Tip.set($("with-me"), t("dc.learn.with.text"));
    $("learn-depth").onchange = () => { try { localStorage.setItem("pkm.desktop.depth", $("learn-depth").value); } catch { /* a sandboxed frame may have no storage */ } };
    $("learn-depth").setAttribute("aria-label", t("dc.depth.which")); Tip.set($("learn-depth"), t("dc.depth.tip"));
    $("learn-limit").setAttribute("aria-label", t("dc.learn.most")); Tip.set($("learn-limit"), t("dc.tree.most")); $("learn-app").placeholder = t("dc.learn.which"); $("learn-app").setAttribute("aria-label", t("dc.learn.which"));
  }
  async function refresh() { try { state = await call("learn.get"); } catch { state = null; } render(); }
  Chooser.mount($("learn-app"));
  // "I'll show it" is show.js.
  $("learn-form").onsubmit = async event => {
    event.preventDefault();
    if (!$("learn-limit").reportValidity()) return;
    const restore = PKM.busy($("learn-own"));
    try { if (!(await Chooser.sure())) return; const r = await call("learn.start", { program: Chooser.id, limit: Number($("learn-limit").value), mode: "own", depth: Number($("learn-depth").value) }); await Known.follow(r?.attempt); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); await refresh(); }
  };
  let soon = null;
  PKM.events(["desktop.learn.changed", "desktop.task.changed", "desktop.task.ended"], () => { soon ??= setTimeout(() => { soon = null; void refresh(); }, 300); });
  document.addEventListener("dc:known", render);
  addEventListener("pkm:locale", render);
  PKM.onShow(() => void refresh());
  void refresh();
})();
