// "Learn a program": choose it and a limit; the list fills while PKM tries its functions; what came of it is its manual. The plugin does and keeps all of it.
(() => {
  const $ = id => document.getElementById(id), t = (key, vars) => PKM.t(key, vars), call = (method, args = {}) => PKM.capability("pkm.desktop", method, args);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const icon = name => el("span", { className: `codicon codicon-${name}`, ariaHidden: "true" }), words = error => error?.message ?? String(error), show = (id, on) => { $(id).hidden = !on; };
  const zh = () => /^zh/i.test(document.documentElement.lang), OVER = ["done", "stopped", "failed"], n = v => Number(v).toLocaleString(document.documentElement.lang || undefined, { maximumFractionDigits: 2 });
  const ICON = { expected: "circle-outline", trying: "loading codicon-modifier-spin", proven: "pass ok", partly: "question", absent: "circle-slash", "not-tried": "shield", blocked: "warning", new: "circle-outline" };
  let state = null;
  const row = i => el("li", {}, icon(ICON[i.state]), el("div", {}, el("span", { textContent: zh() && i.zh ? i.zh : i.name, dir: "auto" }), el("div", { className: "pkm-muted", textContent: [t(`dc.learn.s.${i.state}`), i.state === "proven" ? i.saw : i.why ?? ""].filter(Boolean).join(" · "), dir: "auto" })));
  function book(m) {
    const named = (m.places ?? []).reduce((sum, g) => sum + g.names.length, 0), proven = m.functions.filter(f => f.state === "proven").length, areas = [...new Set(m.functions.map(f => f.area))];
    const one = f => el("details", { className: "dc-manual", id: `manual:${m.app}:${f.id}` }, el("summary", {}, icon(ICON[f.state] ?? "question"), ` ${zh() && f.labels?.[0] ? f.labels[0] : f.name}`), el("pre", { textContent: f.text.replace(/^---[\s\S]*?---\s*/, "").replace(/^# .*\n+/, "").replace(/^## /gm, "").replace(/\*\*/g, ""), dir: "auto" }));
    const remove = el("button", { type: "button", className: "pkm-btn", textContent: t("dc.jobs.delete") });
    remove.onclick = async () => { if (await PKM.confirm({ title: t("dc.learn.forget", { name: m.name }), ok: t("dc.jobs.delete"), danger: true })) { await call("learn.forget", { app: m.app }).catch(e => PKM.toast(words(e), { icon: "error" })); await refresh(); } };
    return el("div", { className: "dc-item dc-job" }, el("details", {}, el("summary", { textContent: `${t("dc.learn.manual", { name: m.name })} · ${m.functions.length ? t("dc.learn.proven", { n: proven, of: m.functions.length }) : t("dc.learn.seen", { n: n(named) })}` }), ...(m.about ? [el("p", { textContent: m.about, dir: "auto" })] : []),
      ...areas.flatMap(a => [el("h4", { textContent: a, dir: "auto" }), ...m.functions.filter(f => f.area === a).map(one)]),
      ...(named ? [el("details", { className: "dc-manual dc-places" }, el("summary", {}, icon("pass ok"), ` ${t("dc.learn.places", { n: n(named), of: n(m.places.length) })}`), el("ul", {}, ...m.places.map(g => el("li", {}, el("strong", { textContent: g.menu ? t("dc.learn.behind", { name: g.name }) : g.name || t("dc.learn.inWindow"), dir: "auto" }), ` ${g.names.join(" · ")}`))))] : [])), remove);
  }
  function render() {
    show("learn", state?.possible);
    if (!state?.possible) return;
    const s = state.session, live = s && !OVER.includes(s.state), of = s?.items.length ?? 0, tried = s?.items.filter(i => !["expected", "trying"].includes(i.state)).length ?? 0, proven = s?.items.filter(i => i.state === "proven").length ?? 0;
    show("learn-form", !live);
    $("learn-own").textContent = t("dc.learn.own");
    show("with-me", state.modes.includes("with"));
    const pick = $("learn-limit").value || "100";
    $("learn-limit").replaceChildren(...[100, 300, 1000].map(v => el("option", { value: String(v), textContent: t("dc.learn.limit", { n: v }) }))); $("learn-limit").value = pick;
    $("learn-limit").setAttribute("aria-label", t("dc.learn.most")); $("learn-app").placeholder = t("dc.learn.which"); $("learn-app").setAttribute("aria-label", t("dc.learn.which"));
    $("learn-now").textContent = !s ? "" : [live ? t(`dc.learn.${s.state}`, { app: s.title }) : t(`dc.learn.${s.state}`, { app: s.title, why: s.why === "limit" ? t("dc.learn.atLimit") : s.why ?? "" }), of ? t("dc.learn.count", { tried, of, proven }) : "", t("dc.learn.spent", { n: n(s.spent), of: n(s.limit) })].filter(Boolean).join(" ");
    show("learn-now", s); show("learn-list", of); show("learn-stop", live); show("learn-copy", s && !live);
    $("learn-list").replaceChildren(...(s?.items ?? []).map(row));
    const open = new Set([...$("learn-manuals").querySelectorAll("details[open] > summary")].map(x => x.textContent));
    $("learn-manuals").replaceChildren(...state.manuals.map(book));
    for (const x of $("learn-manuals").querySelectorAll("summary")) if (open.has(x.textContent)) x.parentElement.open = true;
  }
  async function refresh() { try { state = await call("learn.get"); } catch { state = null; } render(); }
  const start = mode => async event => {
    event?.preventDefault();
    const app = $("learn-app").value.trim(), b = $(mode === "own" ? "learn-own" : "with-me");
    if (!app) return $("learn-app").focus();
    const restore = PKM.busy(b);
    try { await call("learn.start", { app, limit: Number($("learn-limit").value), mode }); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); await refresh(); }
  };
  $("learn-form").onsubmit = start("own"); $("with-me").onclick = start("with");
  $("learn-stop").onclick = async () => { await call("learn.stop").catch(e => PKM.toast(words(e), { icon: "error" })); await refresh(); };
  $("learn-copy").onclick = async () => { try { await PKM.copy((await call("learn.copy")).text); } catch (error) { PKM.toast(words(error), { icon: "error" }); } };
  let soon = null;
  PKM.events(["desktop.learn.changed", "desktop.task.changed", "desktop.task.ended"], () => { soon ??= setTimeout(() => { soon = null; void refresh(); }, 300); });
  addEventListener("pkm:locale", render);
  PKM.onShow(() => void refresh());
  void refresh();
})();
