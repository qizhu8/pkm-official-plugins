// User manuals: at the side the programs as trees, or everything that was done ("Attempts"); on the right the one that is open: a program, an area, a
// function, or a run with what it tried and changed in the same tree.
const Known = (() => {
  const $ = id => document.getElementById(id), t = (key, vars) => PKM.t(key, vars), call = (method, args = {}) => PKM.capability("pkm.desktop", method, args);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter(Boolean)); return e; };
  const icon = (name, cls = "") => el("span", { className: `codicon codicon-${name} ${cls}`, ariaHidden: "true" }), words = error => error?.message ?? String(error), lang = () => document.documentElement.lang || undefined;
  const button = (key, does, cls = "", name = "") => { const b = el("button", { type: "button", className: `pkm-btn${cls}`, textContent: t(key) }); if (name) b.setAttribute("aria-label", name); b.onclick = async () => { const restore = PKM.busy(b); try { await does(b); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); } }; return b; };
  const n2 = v => Number(v).toLocaleString(lang(), { maximumFractionDigits: 2 }), time = at => new Date(at).toLocaleTimeString(lang(), { timeStyle: "short" });
  const took = ms => ms < 60_000 ? t("dc.tree.seconds", { n: Math.max(1, Math.round(ms / 1000)) }) : t("dc.tree.minutes", { n: Math.round(ms / 60_000) });
  const day = at => { const d = new Date(at), today = new Date(), days = Math.round((new Date(today.toDateString()) - new Date(d.toDateString())) / 86_400_000); return days === 0 ? t("dc.tree.today") : days === 1 ? t("dc.tree.yesterday") : d.toLocaleDateString(lang(), { weekday: "short", day: "numeric", month: "long", ...(d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) }); };
  let trees = [], tries = [], host = null, at = null, one = null, page = "programs", kind = "", of = "", find = "", only = false, editing = null, pages = new Map(), seen = "";
  try { page = localStorage.getItem("pkm.desktop.known") || page; } catch { /* a sandboxed frame may have no storage */ }
  const OVER = ["done", "failed", "stopped"], KIND = { own: "search", with: "record", task: "checklist" }, STATE = { done: ["pass", "dc-ok"], failed: ["error", "dc-bad"], stopped: ["circle-slash", "pkm-muted"], asks: ["bell", "dc-warn"], running: ["loading codicon-modifier-spin", ""] };

  const where = (id, roots = trees) => { const walk = (n, above) => n.id === id ? { node: n, above } : n.children.map(c => walk(c, [...above, n])).find(Boolean); return roots.map(r => walk(r, [])).find(Boolean) ?? null; };
  const isRun = id => /^(learn|rec|task):/.test(id ?? "");
  const pick = id => { if (at === id) return; at = id; editing = null; one = null; only = false; WithMe.show(id?.startsWith("rec:") ? id.slice(4) : null); if (isRun(id) && !id.startsWith("rec:")) void load(); host.changed(); };

  // ---- at the side ----
  function side() {
    const jobs = host.jobs(), live = tries.filter(a => !OVER.includes(a.state));
    for (const b of $("known-pages").children) { const which = b.dataset.value; b.setAttribute("aria-pressed", String(which === page)); b.replaceChildren(t(`dc.tree.${which}`), el("span", { className: "pkm-count", textContent: String(which === "programs" ? trees.length : tries.length) })); }
    const search = $("known-find"), wants = page === "programs" && trees.length > 15;
    search.hidden = !wants; search.placeholder = t("dc.tree.find"); search.setAttribute("aria-label", search.placeholder);
    if (!wants) find = "";
    $("known-filter").hidden = page !== "attempts";
    const list = $("known-list");
    if (page === "programs") {
      const hit = n => (`${n.name} ${n.zh ?? ""} ${(n.names ?? []).join(" ")}`).toLowerCase().includes(find.toLowerCase()), cut = n => hit(n) ? n : (c => c.length ? { ...n, children: c } : null)(n.children.map(cut).filter(Boolean)), shown = find ? trees.map(cut).filter(Boolean) : trees;
      PKM.keep(list, () => list.replaceChildren(shown.length ? Tree.view(shown, { size: "small", label: t("dc.tree.programs"), current: at, found: !!find, pick: n => { pick(n.id); document.querySelector(".pkm-split.narrow:not(.collapsed) > .pkm-divider > button")?.click(); }, changed: side }) : el("p", { className: "pkm-muted dc-none-yet", textContent: t(find ? "dc.tree.noHit" : "dc.tree.none") }),
        ...(jobs.length ? [el("ul", { className: "pkm-tree" }, el("li", { className: "pkm-tree-divider", textContent: t("dc.jobs.title") }), ...jobs.map(j => entry(`job:${j.name}`, icon("checklist"), j.title, "")))] : [])));
      return;
    }
    const pickKind = $("known-kind"), was = kind;
    pickKind.replaceChildren(...["", "own", "with", "task"].map(k => el("option", { value: k, textContent: t(`dc.tree.kind.${k || "all"}`) }))); pickKind.value = was; pickKind.setAttribute("aria-label", t("dc.tree.kind"));
    const chip = $("known-of"), program = of && trees.find(x => x.id === of);
    chip.hidden = !of;
    if (of) { chip.replaceChildren(program ? Tree.nameOf(program) : of, icon("close")); chip.setAttribute("aria-label", t("dc.tree.allPrograms")); chip.title = t("dc.tree.allPrograms"); }
    const some = tries.filter(a => (!kind || a.kind === kind) && (!of || a.app === of));
    PKM.keep(list, () => list.replaceChildren(some.length ? el("ul", { className: "pkm-tree" }, ...some.flatMap((a, i) => [...(i && day(some[i - 1].at) === day(a.at) ? [] : [el("li", { className: "pkm-tree-divider", textContent: day(a.at) })]), attempt(a)])) : el("p", { className: "pkm-muted dc-none-yet", textContent: t("dc.tree.noTries") })));
    if (live.length && !at) at = live[0].id;
  }
  const title = a => a.kind === "own" ? t("dc.tree.learned", { app: a.program }) : a.kind === "with" ? a.what || t("dc.tree.shown", { app: a.program }) : a.what;
  const figures = a => [a.kind === "own" ? t("dc.tree.counts", { n: a.proven, of: a.of }) : a.program, time(a.at), a.ms ? took(a.ms) : "", a.nano ? t("dc.tree.credits", { n: n2(a.nano / 1e9) }) : ""].filter(Boolean).join(" · ");
  function entry(key, mark, text, meta, label) {
    const row = el("li", { className: `pkm-tree-item${at === key ? " active" : ""}`, tabIndex: 0 }, mark, el("span", { className: "pkm-title", textContent: text, title: text, dir: "auto" }), meta ? el("span", { className: "pkm-meta", textContent: meta }) : null);
    if (at === key) row.setAttribute("aria-current", "true");
    if (label) { mark.removeAttribute("aria-hidden"); mark.setAttribute("role", "img"); mark.setAttribute("aria-label", label); }
    row.dataset.key = key;
    row.onclick = () => pick(key);
    row.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(key); } else if (/^Arrow(Up|Down)$/.test(e.key)) { const all = [...$("known-list").querySelectorAll("[data-key]")]; all[all.indexOf(row) + (e.key === "ArrowUp" ? -1 : 1)]?.focus(); e.preventDefault(); } };
    return row;
  }
  function attempt(a) { const bare = a.kind === "own" && a.state === "done" && !a.proven, row = entry(a.id, icon(...(bare ? ["question", "dc-warn"] : STATE[a.state])), title(a), figures(a), t(`dc.tree.state.${bare ? "bare" : a.state}`)), k = icon(KIND[a.kind], "pkm-muted"); k.title = t(`dc.tree.kind.${a.kind}`); row.querySelector(".pkm-title").after(k); return row; }

  // ---- on the right ----
  const head = (name, more, ...buttons) => el("div", { className: "dc-head" }, el("div", {}, el("h3", { textContent: name, dir: "auto" }), more ? el("span", { className: "pkm-muted", textContent: more, dir: "auto" }) : null), ...buttons);
  const options = more => ({ size: "large", editing, changed: host.changed, edit: (n, c) => { editing = n ? { n: n.id, text: c?.text ?? null } : null; host.changed(); $("app").querySelector(".dc-in form input")?.focus(); },
    care: async (n, was, now) => { const root = trees.find(r => n.id === r.id || n.id.startsWith(`${r.id}/`)); try { await call("known.care", { app: root.id, ...(n.kind === "fn" ? { fn: n.id.slice(root.id.length + 1) } : n.kind === "area" ? { area: n.name } : {}), was, now }); editing = null; await refresh(); } catch (error) { PKM.toast(words(error), { icon: "error" }); } },
    page: n => { const p = pages.get(n.id); if (!p) { pages.set(n.id, {}); const root = trees.find(r => n.id.startsWith(`${r.id}/`)); void call("manuals.page", { app: root.app, id: n.page }).then(got => { pages.set(n.id, { got, app: root.app }); host.changed(); }, () => pages.delete(n.id)); return null; } return p.got ? host.page(p.app, p.got) : null; }, ...more });
  const careful = (r, o) => r.mine ? link("dc.tree.care.add", () => o.edit(r)) : null;
  const both = (roots, o) => el("div", { className: "dc-row dc-folds" }, link("dc.tree.unfold", () => Tree.all(roots, true, o)), link("dc.tree.fold", () => Tree.all(roots, false, o)), careful(roots[0], o));
  const link = (key, does) => { const b = el("button", { type: "button", className: "dc-add", textContent: t(key) }); b.onclick = does; return b; };
  function program(r) {
    const o = options({ label: r.name, bare: true }), forget = button("dc.jobs.delete", async () => { if (!await PKM.confirm({ title: t("dc.manual.ask", { name: r.name }), ok: t("dc.jobs.delete"), danger: true })) return; if (r.mine) await call("learn.forget", { app: r.id }); if (r.told) await call("manuals.forget", { app: r.app }); await refresh(); }, "", t("dc.jobs.deleteOne", { name: r.name }));
    const known = r.done.of ? t("dc.tree.provenOf", { n: r.done.proven, of: r.done.of }) : r.learned ? t(r.learned === 1 ? "dc.tree.triedOnce" : "dc.tree.triedTimes", { n: r.learned }) : "";
    return [head(r.name, [known, r.seen ? t("dc.tree.found", { n: r.seen }) : "", r.version ? t("dc.manual.version", { v: r.version }) : ""].filter(Boolean).join(" · "), r.tried ? button("dc.tree.its", () => { of = r.id; show("attempts"); }) : null, r.mine || r.told ? forget : null), window.Chooser?.names && r.mine ? Chooser.names({ app: r.id, name: r.name, names: r.names }) : null,
      r.done.of ? Tree.progress(r.done) : null, r.sentence ? el("p", { className: "dc-said", textContent: r.sentence, dir: "auto" }) : null, r.children.length ? both([r], o) : null, Tree.view([r], o), el("p", { className: "pkm-muted", textContent: t("dc.manual.text") })].filter(Boolean);
  }
  function node({ node: n, above }) {
    const path = el("nav", { className: "dc-path" }, ...above.flatMap(a => [link2(Tree.nameOf(a), () => pick(a.id)), icon("chevron-right")]));
    Tree.open(n.id);
    const o = options({ label: Tree.nameOf(n) });
    return [path, Tree.view([n], o)];
  }
  const link2 = (text, does) => { const b = el("button", { type: "button", className: "dc-add", textContent: text, dir: "auto" }); b.onclick = does; return b; };
  /** A run in which PKM tried a program: one line that says how it stands, and the tree of the program with what this run did. */
  function run(a) {
    const r = one?.id === a.id ? one : null, s = r?.session;
    if (!r) return [head(title(a), figures(a)), el("div", { className: "pkm-muted", textContent: t("dc.tree.reading") })];
    const tried = s.items.filter(i => !["expected", "trying"].includes(i.state)).length, proven = s.items.filter(i => i.state === "proven").length, state = r.live ? t(`dc.learn.${s.state}`, { app: s.title }) : [t(`dc.tree.state.${a.state === "done" && !proven ? "bare" : a.state}`), s.say ? Tree.say(s.say) : ""].filter(Boolean).join(": ").replace(/([^.。!?])$/, "$1.").replace(/:\s*\.$/, ".");
    const line = [s.items.length ? t("dc.tree.count", { tried, of: s.items.length, proven }) : "", s.limit ? t("dc.tree.spent", { n: n2(s.spent), of: n2(s.limit) }) : s.spent ? t("dc.tree.credits", { n: n2(s.spent) }) : "", took((s.endedAt ?? Date.now()) - s.startedAt)].filter(Boolean).join(" · ");
    const o = options({ label: s.title, bare: true, run: true, live: r.live, only, of: r.live ? "live:" : "" }), again = () => call("learn.start", { app: s.title, limit: [100, 300, 1000].includes(s.limit) ? s.limit : 100, mode: "own" }).then(refresh);
    const remove = PKM_ICON("trash", "dc.jobs.delete", () => away(a));
    return [head(title(a), `${day(a.at)}, ${time(a.at)}`, ...(r.live ? [button("dc.learn.stop", () => call("learn.stop").then(refresh))] : [button("dc.learn.copy", async () => PKM.copy((await call("tried.copy", { id: a.id })).text)), button("dc.tree.again", again), remove])),
      el("p", { className: "dc-state", role: "status" }, el("strong", { textContent: state }), ` ${line}`),
      ...(r.tree?.children.length ? [el("div", { className: "dc-row dc-folds" }, ...both([r.tree], o).children, (() => { const b = link("dc.tree.only", () => { only = !only; host.changed(); }); b.setAttribute("aria-pressed", String(only)); return b; })()), Tree.view([r.tree], o)] : s.items.length || r.live ? [] : [el("p", { className: "pkm-muted", textContent: t("dc.tree.nothingTried") })])];
  }
  const PKM_ICON = (name, key, does) => { const b = el("button", { type: "button", className: "pkm-btn icon", title: t(key) }, icon(name)); b.setAttribute("aria-label", t(key)); b.onclick = async () => { const restore = PKM.busy(b); try { await does(); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); } }; return b; };
  async function away(a) { const { undo, ms } = await call("tried.delete", { ids: [a.id] }); pick(null); await refresh(); host.undo(t("dc.tree.deleted"), ms, async () => { await call("tried.undo", { undo }); at = a.id; await refresh(); }); }
  function main() {
    const job = at?.startsWith("job:") && host.jobs().find(j => `job:${j.name}` === at), a = isRun(at) && tries.find(x => x.id === at), place = !isRun(at) && at && where(at);
    if (job) return host.job(job);
    if (a) return a.kind === "with" && a.id.startsWith("rec:") ? [] : a.kind === "task" ? one?.id === a.id ? [...host.task(one.task), el("div", { className: "dc-row" }, ...(OVER.includes(a.state) ? [button("dc.tree.again", () => host.again(one.task)), button("dc.jobs.delete", () => away(a))] : []))] : [] : run(a);
    if (!place) return trees.length || tries.length ? [] : [el("p", { className: "pkm-muted", textContent: t("dc.tree.none") })];
    return place.above.length ? node(place) : program(place.node);
  }
  function render() {
    // Nothing chosen, or it is gone: what works now, else the newest program.
    if (!at || !(at.startsWith("job:") ? host.jobs().some(j => `job:${j.name}` === at) : isRun(at) ? tries.some(a => a.id === at) || one?.id === at : where(at))) { const live = tries.find(a => !OVER.includes(a.state) && a.kind !== "task"); at = page === "attempts" ? (live ?? tries.find(a => !of || a.app === of))?.id ?? null : live?.id ?? trees[0]?.id ?? (host.jobs()[0] ? `job:${host.jobs()[0].name}` : null); if (at?.startsWith("rec:")) WithMe.show(at.slice(4)); else if (isRun(at)) void load(); }
    side();
    const into = $("app"), now = main();
    PKM.keep(into, () => into.replaceChildren(...now));
    const trying = into.querySelector(".dc-node.now");
    // The one that is tried now stays in sight, once for each.
    if (trying && trying.dataset.key !== seen) { seen = trying.dataset.key; trying.scrollIntoView({ block: "nearest" }); }
  }
  async function load() { const id = at; if (!isRun(id) || id.startsWith("rec:")) { one = null; return; } try { const got = await call("tried.get", { id }); if (at === id) { one = { ...got, id }; host.changed(); } } catch { if (at === id) one = null; } }
  async function refresh() {
    try { const got = await call("known.list"); [trees, tries] = [got.trees ?? [], got.attempts ?? []]; } catch { /* an older plugin beside a newer page: the list stays as it was */ }
    pages = new Map([...pages].filter(([, p]) => p.got));
    await load();
    host?.changed();
  }
  function show(which) { page = which; try { localStorage.setItem("pkm.desktop.known", page); } catch { /* as above */ } host.changed(); }
  /** Something began: it is what he sees now. */
  async function follow() { at = null; one = null; await refresh(); if (isRun(at)) show("attempts"); }
  $("known-pages").onclick = e => { const b = e.target.closest("button"); if (b) show(b.dataset.value); };
  $("known-find").oninput = () => { find = $("known-find").value.trim(); side(); };
  $("known-kind").onchange = () => { kind = $("known-kind").value; side(); };
  $("known-of").onclick = () => { of = ""; side(); };
  let soon = null;
  PKM.events(["desktop.learn.changed", "desktop.show.changed", "desktop.task.ended", "desktop.task.changed"], e => { if ((e?.topic ?? e?.event?.topic) === "desktop.task.changed" && $("known-side").hidden) return; soon ??= setTimeout(() => { soon = null; void refresh(); }, 700); });
  return { mount: h => { host = h; void refresh(); }, render, refresh, follow, /** From elsewhere: the list shows it, too. */ pick: id => { if (isRun(id)) page = "attempts"; pick(id); }, get any() { return trees.length + tries.length > 0; },
    /** To one function, from a step that was taken from its manual. */
    open(app, fn) { page = "programs"; const id = `${app}/${fn}`, w = where(id); at = w ? id : app; if (w) Tree.reveal(w.above[0], id); host.changed(); } };
})();
