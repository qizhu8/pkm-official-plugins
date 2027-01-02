// The one list at the side of Desktop Control, the same for every tab: the programs as trees, or everything that was done ("Attempts"). A click opens it
// on the right in the tab where it belongs. And that right side of "User manuals": a program, an area, a function, or a run in the same tree.
const Known = (() => {
  const $ = id => document.getElementById(id), t = (key, vars) => PKM.t(key, vars), call = (method, args = {}) => PKM.capability("pkm.desktop", method, args);
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter(Boolean)); return e; };
  const icon = (name, cls = "") => el("span", { className: `codicon codicon-${name} ${cls}`, ariaHidden: "true" }), words = error => error?.message ?? String(error), lang = () => document.documentElement.lang || undefined;
  const button = (key, does, cls = "", name = "") => { const b = el("button", { type: "button", className: `pkm-btn${cls}`, textContent: t(key) }); if (name) b.setAttribute("aria-label", name); b.onclick = async () => { const restore = PKM.busy(b); try { await does(b); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); } }; return b; };
  const n2 = v => Number(v).toLocaleString(lang(), { maximumFractionDigits: 2 }), time = at => new Date(at).toLocaleTimeString(lang(), { timeStyle: "short" });
  const took = ms => ms < 60_000 ? t("dc.tree.seconds", { n: Math.max(1, Math.round(ms / 1000)) }) : t("dc.tree.minutes", { n: Math.round(ms / 60_000) });
  const day = at => { const d = new Date(at), today = new Date(), days = Math.round((new Date(today.toDateString()) - new Date(d.toDateString())) / 86_400_000); return days === 0 ? t("dc.tree.today") : days === 1 ? t("dc.tree.yesterday") : d.toLocaleDateString(lang(), { weekday: "short", day: "numeric", month: "long", ...(d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) }); };
  let trees = [], done = [], dock = { order: [], gone: [] }, real = {}, adding = false, host = null, at = null, /** What User manuals shows while something of another tab is chosen. */ here = null, one = null, page = "programs", kind = "", of = "", find = "", only = false, shown = null, editing = null, pages = new Map(), seen = "";
  try { page = localStorage.getItem("pkm.desktop.known") || page; } catch { /* a sandboxed frame may have no storage */ }
  const OVER = ["done", "failed", "stopped"], STATE = { done: ["pass", "dc-ok"], failed: ["error", "dc-bad"], stopped: ["circle-slash", "pkm-muted"], asks: ["bell", "dc-warn"], running: ["loading codicon-modifier-spin", ""] };

  /** With what the page itself knows of: the tests of the Showroom, and tasks of which only pictures are left. */
  let tries = [];
  const merge = () => { const known = new Set(done.map(a => a.id)); tries = [...done, ...host.more().filter(a => !known.has(a.id))].sort((a, b) => b.at - a.at); };
  const tabOf = id => { if (!id) return null; const a = tries.find(x => x.id === id); return a?.kind === "test" || id.startsWith("room:") ? "room" : a?.kind === "task" || !a && id.startsWith("task:") ? "tasks" : "apps"; };
  const where = (id, roots = trees) => { const walk = (n, above) => n.id === id ? { node: n, above } : n.children.map(c => walk(c, [...above, n])).find(Boolean); return roots.map(r => walk(r, [])).find(Boolean) ?? null; };
  const isRun = id => /^(learn|rec|task|room):/.test(id ?? "");
  const pick = id => { merge(); const tab = tabOf(id); if (at !== id) { at = id; editing = null; one = null; only = false; } if (tab === "apps") { here = id; adding = false; WithMe.show(id.startsWith("rec:") ? id.slice(4) : null); } if (isRun(id) && !/^(rec|room):/.test(id)) void load(); host.go(tab, id); };

  // ---- at the side ----
  function side() {
    const jobs = host.jobs();
    merge();
    for (const b of $("known-pages").children) { const which = b.dataset.value; b.setAttribute("aria-pressed", String(which === page)); b.replaceChildren(t(`dc.tree.${which}`), el("span", { className: "pkm-count", textContent: String(which === "programs" ? trees.length : tries.length) })); }
    const search = $("known-find"), wants = page === "programs" && trees.length > 15;
    search.hidden = !wants; search.placeholder = t("dc.tree.find"); search.setAttribute("aria-label", search.placeholder);
    if (!wants) find = "";
    const more = $("known-filter");
    more.hidden = page !== "attempts"; more.classList.toggle("on", !!(kind || of)); more.setAttribute("aria-label", t("dc.tree.kind")); Tip.set(more, [kind ? t(`dc.tree.kind.${kind}`) : "", of ? trees.find(x => x.id === of)?.name ?? of : ""].filter(Boolean).join(" · ") || t("dc.tree.kind"));
    const list = $("known-list");
    if (page === "programs") {
      const hit = n => (`${n.name} ${n.zh ?? ""} ${(n.names ?? []).join(" ")}`).toLowerCase().includes(find.toLowerCase()), cut = n => hit(n) ? n : (c => c.length ? { ...n, children: c } : null)(n.children.map(cut).filter(Boolean)), shown = find ? trees.map(cut).filter(Boolean) : trees;
      PKM.keep(list, () => list.replaceChildren(shown.length ? Tree.view(shown, { size: "small", label: t("dc.tree.programs"), current: at, found: !!find, pick: n => { pick(n.id); document.querySelector(".pkm-split.narrow:not(.collapsed) > .pkm-divider > button")?.click(); }, changed: side }) : el("p", { className: "pkm-muted dc-none-yet", textContent: find ? t("dc.tree.noHit") : "" }),
        ...(jobs.length ? [el("ul", { className: "pkm-tree" }, el("li", { className: "pkm-tree-divider", textContent: t("dc.jobs.title") }), ...jobs.map(j => entry(`job:${j.name}`, icon("checklist"), j.title)))] : [])));
      return;
    }
    const some = tries.filter(a => (!kind || a.kind === kind) && (!of || a.app === of));
    PKM.keep(list, () => list.replaceChildren(some.length ? el("ul", { className: "pkm-tree" }, ...some.flatMap((a, i) => [...(i && day(some[i - 1].at) === day(a.at) ? [] : [el("li", { className: "pkm-tree-divider", textContent: day(a.at) })]), attempt(a)])) : el("p", { className: "pkm-muted dc-none-yet", textContent: kind || of ? t("dc.tree.noHit") : t("dc.tree.noTries") })));
    host.chosen.sync();
  }
  const title = a => a.kind === "own" ? t("dc.tree.learned", { app: a.program }) : a.kind === "with" ? a.what || t("dc.tree.shown", { app: a.program }) : a.what;
  function filter(b) {
    const set = (k, o) => () => { kind = k; of = o; side(); }, many = tries.length > 1 ? ["-", { label: t("dc.saw.choose"), icon: "checklist", run: () => host.chosen.setMode(true) }] : [], apps = [...new Map(tries.filter(a => a.app).map(a => [a.app, a.program]))];
    PKM.menu.context(b, [...["", "own", "with", "task", "test"].map(k => ({ label: t(`dc.tree.kind.${k || "all"}`), checked: kind === k, run: set(k, of) })), ...(apps.length > 1 || of ? ["-", { label: t("dc.tree.allPrograms"), checked: !of, run: set(kind, "") }, ...apps.map(([id, name]) => ({ label: name, checked: of === id, run: set(kind, id) }))] : []), ...many]);
  }
  const figures = a => [a.kind === "own" ? t("dc.tree.counts", { n: a.proven, of: a.of }) : a.kind === "test" ? t("dc.room.passed", { ok: a.proven, of: a.of }) : a.program, a.ms ? took(a.ms) : "", a.nano ? t("dc.tree.credits", { n: n2(a.nano / 1e9) }) : ""].filter(Boolean).join(" · ");
  function entry(key, mark, text, right, tip, label) {
    const row = el("li", { className: `pkm-tree-item${at === key ? " active" : ""}`, tabIndex: 0 }, mark, el("span", { className: "pkm-title", textContent: text, dir: "auto" }), right ? el("span", { className: "pkm-muted", textContent: right }) : null);
    Tip.set(row, text, tip);
    if (at === key) row.setAttribute("aria-current", "true");
    if (label) { mark.removeAttribute("aria-hidden"); mark.setAttribute("role", "img"); mark.setAttribute("aria-label", label); }
    row.dataset.key = key;
    if (key.startsWith("job:")) row.dataset.fixed = ""; else if (page === "attempts") row.prepend(el("input", { type: "checkbox", className: "pkm-select-check", tabIndex: -1, ariaLabel: text }));
    row.onclick = () => pick(key);
    row.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(key); } else if (/^Arrow(Up|Down)$/.test(e.key)) { const all = [...$("known-list").querySelectorAll("[data-key]")]; all[all.indexOf(row) + (e.key === "ArrowUp" ? -1 : 1)]?.focus(); e.preventDefault(); } };
    return row;
  }
  /** One sign for each entry: its program, with how it went on the corner unless it is simply done. Without a program only how it went. */
  function sign(a, bare) {
    const how = icon(...(bare ? ["question", "dc-warn"] : STATE[a.state]));
    return a.app && a.kind !== "test" ? el("span", { className: "dc-sign" }, Chooser.face(real[a.app]?.program ?? trees.find(r => r.id === a.app)?.program, a.program), a.state === "done" && !bare ? null : how) : how;
  }
  function attempt(a) { const bare = a.kind === "own" && a.state === "done" && !a.proven, state = t(`dc.tree.state.${bare ? "bare" : a.state}`); return entry(a.id, sign(a, bare), title(a), time(a.at), [`${state}${a.say ? `: ${Tree.say(a.say)}` : ""}`, [t(`dc.tree.kind.${a.kind}`), figures(a)].join(" · ")].join("\n"), state); }

  // ---- on the right ----
  const head = (name, more, ...buttons) => el("div", { className: "dc-head" }, el("div", {}, el("h3", { textContent: name, dir: "auto" }), more ? el("span", { className: "pkm-muted", textContent: more, dir: "auto" }) : null), ...buttons);
  const limit = () => Math.max(1, Math.round(Number($("learn-limit").value)) || 100), learn = async (app, o) => { const r = await call("learn.start", { app, limit: limit(), mode: "own", ...o, depth: o?.depth ?? Number($("learn-depth").value) }); await follow(r?.attempt); };
  const options = more => ({ size: "large", editing, changed: host.changed, edit: (n, c) => { editing = n ? { n: n.id, text: c?.text ?? null } : null; host.changed(); $("app").querySelector(".dc-in form input")?.focus(); },
    /** Only this one, for the credits in the field above. */
    show: n => { const root = trees.find(r => n.id.startsWith(`${r.id}/`)); void does(() => PKM.capability("pkm.desktop.record", "left.show", { app: root.program?.exe ?? root.app, ids: [n.id.slice(root.id.length + 1)], lang: document.documentElement.lang }).then(() => WithMe.refresh()))(); },
    learn: n => { const root = trees.find(r => n.id.startsWith(`${r.id}/`)); void does(() => learn(root.name, { want: [n.id.slice(root.id.length + 1)] }))(); },
    menu: (b, n) => PKM.menu.context(b, entryMenu(b.closest("[data-key]"), n) ?? []),
    care: async (n, was, now) => { const root = trees.find(r => n.id === r.id || n.id.startsWith(`${r.id}/`)); try { await call("known.care", { app: root.id, ...(n.kind === "fn" ? { fn: n.id.slice(root.id.length + 1) } : n.kind === "area" ? { area: n.name } : {}), was, now }); editing = null; await refresh(); } catch (error) { PKM.toast(words(error), { icon: "error" }); } },
    page: n => { const p = pages.get(n.id); if (!p) { pages.set(n.id, {}); const root = trees.find(r => n.id.startsWith(`${r.id}/`)); void call("manuals.page", { app: root.app, id: n.page }).then(got => { pages.set(n.id, { got, app: root.app }); host.changed(); }, () => pages.delete(n.id)); return null; } return p.got ? host.page(p.app, p.got) : null; }, ...more });
  /** An area, or what one function opens: only that, down to its end. */
  const all = n => { const root = trees.find(r => n.id.startsWith(`${r.id}/`)), name = Tree.nameOf(n); void does(() => learn(root.name, { under: n.kind === "area" ? { area: n.id.slice(n.id.lastIndexOf("#") + 1), name } : { fn: n.id.slice(root.id.length + 1), name } }))(); };
  const folds = (roots, o) => [{ label: t("dc.tree.unfold"), icon: "expand-all", run: () => Tree.all(roots, true, o) }, { label: t("dc.tree.fold"), icon: "collapse-all", run: () => Tree.all(roots, false, o) }];
  const does = act => async () => { try { await act(); } catch (error) { PKM.toast(words(error), { icon: "error" }); } };
  /** Everything that is not the one thing one does here. */
  const more = items => { const b = PKM_ICON("ellipsis", "dc.tree.more", () => undefined); b.setAttribute("aria-haspopup", "menu"); b.onclick = () => PKM.menu.context(b, items); return b; };
  async function rename(r) { const name = await PKM.prompt({ title: t("dc.dock.name", { name: r.name }), value: r.name, ok: t("dc.tree.care.keep") }); if (name?.trim()) { await call("programs.names", { app: r.id, row: true, names: [name.trim(), ...(r.names ?? []).filter(n => n !== name.trim() && n !== r.name)] }); await refresh(); } }
  const startOver = async r => { if (await PKM.confirm({ title: t("dc.tree.over.ask", { name: r.name }), ok: t("dc.tree.over"), danger: true })) await learn(r.name, { over: true }); };
  /** "+": a program that is not there yet. */
  const fresh = () => { adding = true; host.go("apps"); $("learn-app").value = ""; Chooser.take(null); $("learn-app").focus(); };
  const keepDock = change => { dock = { ...dock, ...change }; host.changed(); void call("known.dock", dock).catch(error => PKM.toast(words(error), { icon: "error" })); };
  const docked = () => { const n = id => { const i = dock.order.indexOf(id); return i < 0 ? 1e6 : i; }; return trees.filter(r => r.mine && !dock.gone.includes(r.id)).sort((a, b) => n(a.id) - n(b.id) || a.at - b.at); };
  /** On top of the right side. `chosen`, `pick`: another tab uses the same row for something else. */
  function row(bar, o = {}) {
    const mine = docked(), root = !isRun(here) && here ? trees.find(r => here === r.id || here.startsWith(`${r.id}/`)) : null;
    Dock.draw(bar, { items: mine.map(r => ({ id: r.id, name: r.name, proven: r.done.proven, of: r.done.of, program: real[r.id]?.program ?? r.program, open: !!real[r.id]?.open, gone: !!real[r.id]?.gone, asks: done.some(a => a.app === r.id && a.state === "asks") })), chosen: "chosen" in o ? o.chosen : adding ? null : root?.id, adding: !o.pick && adding,
      pick: o.pick ?? (id => { adding = false; pick(id); }), add: fresh, order: ids => keepDock({ order: ids }),
      menu: id => { const r = trees.find(x => x.id === id); return [{ label: t("dc.dock.rename"), icon: "edit", run: does(() => rename(r)) }, { label: t("dc.tree.over"), icon: "debug-restart", run: does(() => startOver(r)) }, { label: t("dc.dock.remove"), icon: "close", run: () => keepDock({ gone: [...dock.gone, id] }) }]; } });
  }
  /** The program with all PKM knows of it and every run: a manual that is gone while its runs stay would leave the row there. */
  async function forget(r) {
    const its = tries.filter(a => a.app === r.id && OVER.includes(a.state)).map(a => a.id);
    if (!await PKM.confirm({ title: r.mine || r.told ? t("dc.manual.ask", { name: r.name }) : t("dc.jobs.deleteOne", { name: r.name }), message: its.length ? t("dc.tree.runsGo", { n: its.length }) : undefined, ok: t("dc.jobs.delete"), danger: true })) return;
    if (r.mine) await call("learn.forget", { app: r.id }); if (r.told) await call("manuals.forget", { app: r.app });
    if (its.length) await drop(its); else await refresh();
  }
  const care = r => ["-", { label: t("dc.dock.rename"), icon: "edit", run: does(() => rename(r)) }, ...(r.mine ? [{ label: t("dc.tree.avoid"), icon: "circle-slash", run: does(() => avoids(r)) }, { label: t("dc.tree.over"), icon: "debug-restart", run: does(() => startOver(r)) }] : []), { label: t("dc.jobs.delete"), icon: "trash", danger: true, run: does(() => forget(r)) }];
  function program(r) {
    const o = options({ label: r.name, bare: true });
    const top = head(r.name, "", more([Links.item(r.id), ...(r.tried ? [{ label: t("dc.tree.its"), icon: "history", run: () => { of = r.id; show("attempts"); } }] : []), ...(r.mine ? [{ label: t("dc.tree.care.add"), icon: "warning", run: () => o.edit(r) }] : []), ...folds([r], o), ...(r.mine ? ["-", Exams.item(does(() => learn(r.name, { exam: true }))), { label: t("dc.tree.look"), icon: "eye", run: does(() => learn(r.name, { look: true })) }, { label: t("dc.tree.avoid"), icon: "circle-slash", run: does(() => avoids(r)) }, { label: t("dc.tree.over"), icon: "debug-restart", run: does(() => startOver(r)) }] : []), "-", { label: t("dc.dock.rename"), icon: "edit", run: does(() => rename(r)) }, ...(dock.gone.includes(r.id) ? [{ label: t("dc.dock.back"), icon: "pin", run: () => keepDock({ gone: dock.gone.filter(x => x !== r.id) }) }] : []), { label: t("dc.jobs.delete"), icon: "trash", danger: true, run: does(() => forget(r)) }]));
    Tip.set(top.querySelector("h3"), r.sentence, r.seen ? t("dc.tree.found", { n: r.seen }) : "", r.version ? t("dc.manual.version", { v: r.version }) : "", t("dc.manual.text"));
    top.querySelector("h3").after(el("span", { className: "pkm-muted", textContent: r.done.of ? t("dc.tree.of", { n: r.done.proven, of: r.done.of }) : r.learned ? t(r.learned === 1 ? "dc.tree.triedOnce" : "dc.tree.triedTimes", { n: r.learned }) : "" })); top.classList.add("dc-one");
    return [top, ...(r.mine ? [Purpose.line(r.id, r.name, r.purpose)] : []), Tree.view([r], o)];
  }
  function node({ node: n, above }) {
    const path = el("nav", { className: "dc-path" }, ...above.flatMap(a => [link2(Tree.nameOf(a), () => pick(a.id)), icon("chevron-right")]));
    if (shown !== n.id) { shown = n.id; Tree.open(n.id); }
    const o = options({ label: Tree.nameOf(n) });
    return [path, Tree.view([n], o)];
  }
  const link2 = (text, does) => { const b = el("button", { type: "button", className: "dc-add", textContent: text, dir: "auto" }); b.onclick = does; return b; };
  /** What it can do now, in its own words; all of them for a closer look. */
  const said = can => { const names = can.map(f => /^zh/i.test(document.documentElement.lang) && f.zh || f.name), more = names.length - 8; return Tip.set(el("span", { textContent: names.slice(0, more > 1 ? 8 : 99).join(t("dc.learn.comma")) + (more > 1 ? ` ${t("dc.learn.more", { n: more, all: names.length })}` : "") }), more > 1 ? names.join(", ") : ""); };
  /** A small task with what it has learned, on the spot. */
  const tryIt = (s, example) => { const b = el("button", { type: "button", className: "pkm-btn", textContent: t("dc.learn.try", { what: example }), dir: "auto" }); b.onclick = async () => { const restore = PKM.busy(b); try { await call("user.start", { goal: example, app: s.app, credits: 20 }); Known.leave(); host.go("tasks"); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); } }; return el("p", {}, b); };
  /** A run in which PKM tried a program: one line that says how it stands, and the tree of the program with what this run did. */
  function run(a) {
    const r = one?.id === a.id ? one : null, s = r?.session;
    if (!r) return [head(title(a), figures(a)), el("div", { className: "pkm-muted", textContent: t("dc.tree.reading") })];
    const tried = s.items.filter(i => !["expected", "trying"].includes(i.state)).length, proven = s.items.filter(i => i.state === "proven").length, state = r.live ? t(`dc.learn.${s.state}`, { app: s.title }) : [t(`dc.tree.state.${a.state === "done" && !proven ? "bare" : a.state}`), s.say ? Tree.say(s.say) : ""].filter(Boolean).join(": ").replace(/([^.。!?])$/, "$1.").replace(/:\s*\.$/, ".");
    const tip = [s.items.length ? t("dc.tree.count", { tried, of: s.items.length, proven }) : "", s.limit ? t("dc.tree.spent", { n: n2(s.spent), of: n2(s.limit) }) : s.spent ? t("dc.tree.credits", { n: n2(s.spent) }) : "", took((s.endedAt ?? Date.now()) - s.startedAt), `${day(a.at)}, ${time(a.at)}`];
    const o = options({ label: s.title, bare: true, run: true, live: r.live, only, of: r.live ? "live:" : "" }), deep = s.look ? null : s.depth, how = deepOf(s), again = () => learn(s.title, { ...how, ...(s.look ? { look: true } : {}), limit: s.limit >= 1 ? Math.round(s.limit) : limit() }), tree = r.tree?.children.length ? r.tree : null;
    // How far it is through the program: by its buttons, which are there to count; what it expects may grow.
    const c = !s.look && s.cover?.of ? s.cover : null, open = c ? c.of - Math.max(c.used, c.tried ?? 0) : 0, zh = /^zh/i.test(document.documentElement.lang), can = r.can ?? [], example = s.example && (zh && s.example.zh || s.example.en);
    const count = !c ? s.items.length ? t("dc.tree.of", { n: r.live ? tried : proven, of: s.items.length }) : "" : r.live ? t("dc.learn.used", { n: c.used, of: c.of }) : [s.fresh ? `+${s.fresh}` : t("dc.learn.same"), t("dc.learn.now", { n: s.before + s.fresh }), open === 1 ? t("dc.learn.open1") : open ? t("dc.learn.open", { n: open }) : t("dc.learn.all")].join(" · ");
    // The level it is at while it runs; afterwards, in one line, whether there is more below, and the way there.
    const level = deep && r.live && ["tries", "thinks"].includes(s.state) ? t(deep.of ? "dc.depth.level" : "dc.depth.levelAll", { n: deep.at, of: deep.of }) : "", where = [deep?.under ? t("dc.depth.only", { name: deep.under.name }) : "", level].filter(Boolean).join(" · ");
    const below = !r.live && deep && a.state === "done" ? el("p", { className: "dc-row dc-below" }, Tip.set(el("span", { className: "pkm-muted", textContent: [!deep.deeper ? t("dc.depth.end") : t(deep.deeper === 1 ? "dc.depth.below1" : "dc.depth.below", { of: deep.of, n: deep.deeper }), deep.kept ? t("dc.depth.kept", { n: deep.kept }) : ""].filter(Boolean).join(" ") }), [deep.kept ? t("dc.depth.keptWhy") : "", deep.closed?.length ? t("dc.depth.closed", { names: deep.closed.join(", ") }) : ""].filter(Boolean).join(" ")), deep.next !== undefined ? Tip.set(button("dc.depth.go", () => learn(s.title, { limit: s.limit >= 1 ? Math.round(s.limit) : limit(), depth: deep.next })), deep.next1 ? t("dc.depth.costs", { time: took(deep.next1.ms), n: n2(Math.max(.01, deep.next1.nano / 1e9)) }) : "") : null) : null;
    const rest = [Links.item(a.id), ...(tree ? [{ label: t("dc.tree.only"), checked: only, run: () => { only = !only; host.changed(); } }, ...folds([tree], o)] : []), ...(r.live ? [{ label: t("dc.tree.limit"), icon: "credit-card", run: does(async () => { const v = await PKM.prompt({ title: t("dc.learn.most"), value: String(s.limit), ok: t("dc.tree.care.keep") }); if (v !== null) await call("learn.limit", { limit: Number(v) }); }) }] : ["-", { label: t("dc.jobs.delete"), icon: "trash", danger: true, run: does(() => away(a)) }])];
    return [head(title(a), "", ...(r.live ? [button("dc.learn.stop", () => call("learn.stop").then(refresh))] : [PKM_ICON("copy", "dc.learn.copy", async () => PKM.copy((await call("tried.copy", { id: a.id })).text)), button("dc.tree.on", again)]), more(rest)),
      ...(tree?.purpose && a.app ? [Purpose.line(a.app, tree.name, tree.purpose)] : []),
      Tip.set(el("p", { className: "dc-state", role: "status" }, r.live || !c || a.state !== "done" ? `${state} ` : "", el("span", { className: r.live || !c || a.state !== "done" ? "pkm-muted" : "", textContent: [where, count].filter(Boolean).join(" · ") }), c ? Tree.progress({ proven: c.used, of: c.of }) : null), tip),
      ...(below ? [below] : []),
      ...(r.live ? [] : [can.length ? el("p", { className: "dc-can", dir: "auto" }, el("span", { className: "pkm-muted", textContent: `${t("dc.learn.can")} ` }), said(can)) : null, Exams.line(s.exams), example && can.length ? tryIt(s, example) : null].filter(Boolean)),
      ...(r.live && s.asks ? Loop.question({ id: s.taskId, trail: { asks: s.asks } }) : []), ...(s.changed ? [el("p", {}, `${t("dc.learn.left")} `, button("dc.learn.his", async () => { try { await PKM.copy((await call("learn.his", { id: s.id })).text); } catch (error) { PKM.toast(words(error), { icon: "error" }); } }))] : []),
      ...(tree ? [Tree.view([tree], o)] : s.items.length || r.live ? [] : [el("p", { className: "pkm-muted", textContent: t("dc.tree.nothingTried") })])];
  }
  const PKM_ICON = (name, key, does) => { const b = el("button", { type: "button", className: "pkm-btn icon" }, icon(name)); Tip.set(b, t(key)); b.setAttribute("aria-label", t(key)); b.onclick = async () => { const restore = PKM.busy(b); try { await does(); } catch (error) { PKM.toast(words(error), { icon: "error" }); } finally { restore(); } }; return b; };
  const away = a => drop([a.id]);
  /** Deleted together, and back together for ten seconds. Runs of the Showroom are the Showroom's. */
  async function drop(ids) {
    const rooms = ids.filter(i => i.startsWith("room:")).map(i => i.slice(5)), rest = ids.filter(i => !i.startsWith("room:"));
    try {
      const got = rest.length ? await call("tried.delete", { ids: rest }) : null;
      for (const id of rooms) await call("hands.forget", { id });
      if (ids.includes(at)) at = null; if (ids.includes(here)) here = null;
      await Promise.all([refresh(), rooms.length ? Room.refresh() : null]);
      host.undo(t("dc.tree.deleted"), got?.ms ?? 10_000, async () => { if (got) await call("tried.undo", { undo: got.undo }); for (const id of rooms) await call("hands.back", { id }); await Promise.all([refresh(), rooms.length ? Room.refresh() : null]); if (ids.length === 1) pick(ids[0]); });
      document.dispatchEvent(new Event("dc:changed"));
    } catch (error) { PKM.toast(words(error), { icon: "error" }); }
  }
  function main() {
    const job = here?.startsWith("job:") && host.jobs().find(j => `job:${j.name}` === here), a = isRun(here) && tries.find(x => x.id === here), place = !isRun(here) && here && where(here);
    if (job) return host.job(job);
    if (a) return a.id.startsWith("rec:") ? [] : run(a);
    if (!place) return trees.length || tries.length ? [] : [el("p", { className: "pkm-muted", textContent: t("dc.tree.none") })];
    return place.above.length ? node(place) : program(place.node);
  }
  const there = id => !!id && (id.startsWith("job:") ? host.jobs().some(j => `job:${j.name}` === id) : isRun(id) ? tries.some(a => a.id === id) || one?.id === id : !!where(id));
  /** Before anything is drawn: what is gone is no longer chosen; what is learned just now is what he sees. */
  function ready() {
    merge();
    if (at && !there(at)) at = null;
    if (there(here)) return;
    const live = tries.find(a => !OVER.includes(a.state) && a.kind !== "task" && a.kind !== "test");
    here = live?.id ?? trees[0]?.id ?? (host.jobs()[0] ? `job:${host.jobs()[0].name}` : null);
    if (live && !at) at = here;
    WithMe.show(here?.startsWith("rec:") ? here.slice(4) : null);
    if (isRun(here)) void load();
  }
  function render() {
    const page = !isRun(here) && here && where(here), root = page && !page.above.length ? page.node : null, none = !docked().length && !root;
    row($("dock"));
    // The two ways to learn stand beside the program that is chosen, or after "+".
    const gone = !!root && !!real[root.id]?.gone, field = adding || none || gone, into = $("app"), now = adding ? [] : main();
    $("learn-form").classList.toggle("idle", !field && !root); $("learn-form").classList.toggle("gone", gone);
    $("learn-app").closest(".dc-which-field").hidden = !field;
    if (gone) Chooser.lost(root.id, root.name, looks); else Chooser.lost(null);
    const its = real[root?.id]?.program ?? root?.program;
    if (root && !field && Chooser.of !== root.id) { Chooser.take(its ? { ...its, name: root.name, names: root.names } : null, root.name); Chooser.of = root.id; } else if (field) Chooser.of = null;
    $("app-head").replaceChildren(...(root && (!field || gone) ? now.splice(0, 1) : []));
    PKM.keep(into, () => into.replaceChildren(...now));
    const trying = into.querySelector(".dc-node.now");
    // The one that is tried now stays in sight, once for each.
    if (trying && trying.dataset.key !== seen) { seen = trying.dataset.key; trying.scrollIntoView({ block: "nearest" }); }
  }
  /** A run is asked for when it is opened; a task that is chosen and the run of User manuals may be two. */
  let its = null;
  async function load() {
    const mine = here, task = tabOf(at) === "tasks" ? at : null;
    if (isRun(mine) && !mine.startsWith("rec:")) try { const got = await call("tried.get", { id: mine }); if (here === mine) one = { ...got, id: mine }; } catch { if (here === mine) one = null; } else one = null;
    if (task) try { const got = await call("tried.get", { id: task }); if (at === task) its = { ...got, id: task }; } catch { /* only its pictures are left */ } else its = null;
    host.changed();
  }
  async function refresh() {
    try { const got = await call("known.list"); [trees, done] = [got.trees ?? [], got.attempts ?? []]; dock = got.dock ?? dock; } catch { /* an older plugin beside a newer page: the list stays as it was */ }
    pages = new Map([...pages].filter(([, p]) => p.got));
    if (host) { ready(); await load(); }
  }
  function show(which) { page = which; try { localStorage.setItem("pkm.desktop.known", page); } catch { /* as above */ } host.changed(); }
  /** Something began: it is what he sees now, also when it is over a moment later; then it says why. */
  async function follow(id) { adding = false; at = here = id ?? null; one = null; await refresh(); if (isRun(here)) { at = here; show("attempts"); } }
  /** As deep as it was, and the same branch. */
  const deepOf = s => s.look || !s.depth ? {} : { depth: s.depth.of, ...(s.depth.under ? { under: s.depth.under } : {}) };
  /** A task that is repeated by itself: forgotten, or never again by itself. */
  async function drops(root, n, forGood) { await call("known.remove", { app: root.id, route: n.route, forGood }); await refresh(); PKM.toast(t(forGood ? "dc.tree.nevered" : "dc.tree.forgot"), { icon: "trash" }); }
  /** He says beforehand what is not to be learned in a program. */
  async function avoids(r) {
    const was = r.children.find(c => c.id === `${r.id}/#gone`)?.children.find(c => c.id === `${r.id}/gone:avoid`)?.name ?? "";
    const said = await PKM.prompt({ title: t("dc.tree.avoid.title", { name: r.name }), value: was, placeholder: t("dc.tree.avoid.such"), ok: t("dc.tree.care.keep") });
    if (said === null || said === undefined) return;
    await call("known.remove", { app: r.id, avoid: said.trim() }); await refresh();
  }
  /** One function, or all of an area: out of the manual, and not learned again until he puts it back. */
  async function remove(root, n) {
    const id = n.id.slice(root.id.length + 1);
    await call("known.remove", { app: root.id, ...(n.gone ? { back: id.replace(/^gone:/, "") } : n.kind === "area" ? { area: n.name } : { fn: id }) });
    await refresh();
    if (!n.gone) PKM.toast(t("dc.tree.removed", { name: Tree.nameOf(n) }), { icon: "trash" });
  }
  /** By right click, Shift+F10 or a long touch on an entry. */
  function entryMenu(row, n) {
    const id = row.dataset.key, a = tries.find(x => x.id === id), w = !a && !id.startsWith("job:") && where(id), link_ = id.startsWith("job:") ? [] : [Links.item(id)], open = { label: t("dc.tree.openIt"), icon: "go-to-file", run: () => pick(id) };
    const node = n?.kind ? n : w ? w.node : null, whole = node && Tree.whole(node) && !tries.some(x => !OVER.includes(x.state) && x.kind === "own") ? [{ label: t("dc.depth.all"), icon: "type-hierarchy-sub", run: () => all(node) }, "-"] : [];
    const root1 = typeof node?.id === "string" && trees.find(r => node.id.startsWith(`${r.id}/`)), live = tries.some(x => !OVER.includes(x.state) && x.kind === "own");
    const out = root1 && !live && Tree.removable(node) ? [node.route ? { label: t("dc.tree.forget"), icon: "trash", run: does(() => drops(root1, node, false)) } : null, node.route ? { label: t("dc.tree.never"), icon: "trash", danger: true, run: does(() => drops(root1, node, true)) } : node.gone ? { label: t("dc.tree.back"), icon: "discard", run: does(() => remove(root1, node)) } : { label: t("dc.tree.remove"), icon: "trash", danger: true, run: does(() => remove(root1, node)) }].filter(Boolean) : [];
    if (!w && (whole.length || out.length)) return [...whole.slice(0, 1), ...out];
    if (w) { const root = w.above[0] ?? w.node; return [...whole, open, ...link_, ...(w.above.length ? out.length ? ["-", ...out] : [] : care(root))]; }
    if (!a) return id.startsWith("job:") ? [open] : null;
    const over = OVER.includes(a.state), copy = async () => PKM.copy((await call("result.copy", { id })).text);
    const again = !over ? null : a.kind === "own" ? { label: t("dc.tree.on"), icon: "debug-start", run: does(async () => { const { session: s } = await call("tried.get", { id }); await learn(s.title, { limit: s.limit >= 1 ? Math.round(s.limit) : limit(), ...deepOf(s) }); }) } : a.kind === "task" ? { label: t("dc.tree.again"), icon: "debug-start", run: does(async () => host.again((await call("tried.get", { id })).task)) } : null;
    return [open, ...link_, { label: t("dc.learn.copy"), icon: "copy", run: does(copy) }, ...(again ? [again] : []), ...(over ? ["-", { label: t("dc.jobs.delete"), icon: "trash", danger: true, run: () => void drop([id]) }] : [])];
  }
  PKM.menu.bind($("known-list"), "[data-key]", entryMenu);
  // The same on the right, for a function in its tree.
  PKM.menu.bind($("app"), ".dc-node[data-key]", entryMenu);
  $("known-pages").onclick = e => { const b = e.target.closest("button"); if (b) show(b.dataset.value); };
  $("known-find").oninput = () => { find = $("known-find").value.trim(); side(); };
  $("known-filter").onclick = e => filter(e.currentTarget);
  /** Which program each manual is of, whether it is open or gone: asked when the page comes up, it takes Windows a moment. */
  const looks = async () => { try { real = await call("programs.mine", { also: [...new Set([...trees.map(r => r.id), ...tries.map(a => a.app)])].filter(Boolean) }); Chooser.of = null; host?.changed(); } catch { /* not on Windows */ } };
  PKM.onShow(() => void looks());
  void looks();
  let soon = null;
  PKM.events(["desktop.learn.changed", "desktop.show.changed", "desktop.task.ended", "desktop.task.changed"], e => { if ((e?.topic ?? e?.event?.topic) === "desktop.task.changed" && $("known-side").hidden) return; soon ??= setTimeout(() => { soon = null; void refresh(); }, 700); });
  return { row, /** The program of a manual or an attempt, as it is on this computer. */ real: id => real[id]?.program ?? trees.find(r => r.id === id)?.program ?? null, mount: h => { host = h; Chooser.drops($("dock"), fresh); void refresh(); }, render, ready, side, refresh, follow, drop, program: id => trees.find(r => r.id === id) ?? null, /** The entry that is chosen, and in which tab it is shown. */ get at() { return at; }, get tab() { return tabOf(at); }, get task() { return its?.id === at ? its.task : null; }, leave: () => { at = null; its = null; host.changed(); }, /** From elsewhere: the list shows it, too. */ pick: id => { if (isRun(id)) page = "attempts"; pick(id); }, get any() { return trees.length + done.length > 0; },
    /** To one function, from a step that was taken from its manual. */
    open(app, fn) { page = "programs"; const id = `${app}/${fn}`, w = where(id); if (w) Tree.reveal(w.above[0], id); pick(w ? id : app); },
    /** The program with a User manual that these words speak of, by its name or one he gave it. */
    named(text) { const low = text.toLowerCase(), word = n => { const i = low.indexOf(n.toLowerCase()); return n.length > 1 && i >= 0 && !(/^[\x00-\x7f]+$/.test(n) && (/[a-z0-9]/.test(low[i - 1] ?? "") || /[a-z0-9]/.test(low[i + n.length] ?? ""))); }; return trees.find(r => r.mine && r.done.of && [r.name, ...(r.names ?? [])].some(word)) ?? null; } };
})();
