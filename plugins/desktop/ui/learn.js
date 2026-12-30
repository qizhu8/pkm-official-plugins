// "Learn a program": choose it and a limit. What comes of it is the page of that run and its manual (known.js). The plugin does and keeps all of it.
(() => {
  const $ = id => document.getElementById(id), t = (key, vars) => PKM.t(key, vars), call = (method, args = {}) => PKM.capability("pkm.desktop", method, args);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const words = error => error?.message ?? String(error), show = (id, on) => { $(id).hidden = !on; }, OVER = ["done", "stopped", "failed"];
  let state = null;
  function render() {
    show("learn", state?.possible);
    if (!state?.possible) return;
    const live = state.session && !OVER.includes(state.session.state), pick = $("learn-limit").value || "100";
    show("learn-form", !live); show("learn-title", !live); show("learn-text", !live && !Known.any);
    $("learn-own").textContent = t("dc.learn.own");
    $("learn-limit").replaceChildren(...[100, 300, 1000].map(v => el("option", { value: String(v), textContent: t("dc.learn.limit", { n: v }) }))); $("learn-limit").value = pick;
    $("learn-limit").setAttribute("aria-label", t("dc.learn.most")); $("learn-app").placeholder = t("dc.learn.which"); $("learn-app").setAttribute("aria-label", t("dc.learn.which"));
  }
  async function refresh() { try { state = await call("learn.get"); } catch { state = null; } render(); }
  // "With me" is show.js.
  $("learn-form").onsubmit = async event => {
    event.preventDefault();
    const app = $("learn-app").value.trim();
    if (!app) return $("learn-app").focus();
    const restore = PKM.busy($("learn-own"));
    try { await call("learn.start", { app, limit: Number($("learn-limit").value), mode: "own" }); await Known.follow(); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); await refresh(); }
  };
  let soon = null;
  PKM.events(["desktop.learn.changed", "desktop.task.changed", "desktop.task.ended"], () => { soon ??= setTimeout(() => { soon = null; void refresh(); }, 300); });
  document.addEventListener("dc:known", render);
  addEventListener("pkm:locale", render);
  PKM.onShow(() => void refresh());
  void refresh();
})();
