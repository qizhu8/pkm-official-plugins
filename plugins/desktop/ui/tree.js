// The tree of what PKM knows of a program: program → area → function → parts. One component: small for the list at the side, large for a manual, a run and
// while PKM learns. The plugin makes the data (known.ts); this only shows it, keeps what is folded, and moves by keyboard.
const Tree = (() => {
  const t = (key, vars) => PKM.t(key, vars), el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter(Boolean)); return e; };
  const icon = (name, cls = "") => el("span", { className: `codicon codicon-${name} ${cls}`, ariaHidden: "true" }), zh = () => /^zh/i.test(document.documentElement.lang);
  const KEY = "pkm.desktop.tree", KINDS = ["loses", "final", "costs", "asks", "sends"];
  /** What he folded or unfolded himself; everything else as it is best. */
  let folds = {};
  try { folds = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { /* a sandboxed frame may have no storage */ }
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(folds).slice(-600)))); } catch { /* as above */ } };
  const nameOf = n => n.id.endsWith("/#other") ? t("dc.manual.general") : n.id.endsWith("/#seen") ? t("dc.tree.found", { n: n.seen }) : n.id.endsWith("/#window") ? t("dc.tree.window") : zh() && n.zh ? n.zh : n.name;
  const plain = text => text.replace(/\*\*/g, "");
  /** In his words; the technical reason is only in "Copy result". */
  const say = s => { const key = `dc.tree.say.${s.is}`, one = s.name ? t(`${key}.name`, { name: s.name }) : t(key); return s.twice ? s.is === "covered" && s.name ? t(`${key}.twice`, { name: s.name }) : `${one} ${t("dc.tree.twice")}` : one; };

  /** One piece for each stage: proven full, said half, open empty. */
  function bar(n) {
    if (!n.stages?.length) return null;
    const words = n.stages.map(s => `${t(`dc.tree.stage.${s.stage}`)}: ${t(`dc.tree.is.${s.state}`)}`).join(" · "), b = el("span", { className: "dc-seg", title: words }, ...n.stages.map(s => el("i", { className: s.state })));
    b.setAttribute("role", "img"); b.setAttribute("aria-label", words);
    return b;
  }
  function progress({ proven, of }) { const p = el("span", { className: "dc-prog", ariaHidden: "true" }, el("i")); p.firstChild.style.width = `${of ? Math.round(100 * proven / of) : 0}%`; return p; }
  const nextOpen = n => n.stages?.find(s => s.state !== "proven");
  function figure(n, large) {
    if (n.absent) return t("dc.tree.absent");
    if (n.again) return t("dc.manual.is.again");
    if (!n.stages) return n.done?.of ? t("dc.tree.of", { n: n.done.proven, of: n.done.of }) : n.id.endsWith("/#seen") ? "" : n.also ? t("dc.tree.buttons", { n: n.also.length }) : "";
    if (!n.done.of) return t("dc.tree.untold");
    const open = nextOpen(n);
    return [t("dc.tree.of", { n: n.done.proven, of: n.done.of }), large && n.run?.say ? say(n.run.say) : large && open ? t(open.state === "open" ? "dc.tree.open" : "dc.tree.toProve", { stage: t(`dc.tree.stage.${open.stage}`).toLowerCase() }) : ""].filter(Boolean).join(" · ");
  }
  const RUN = { trying: ["loading codicon-modifier-spin", ""], added: ["add", "dc-ok"], changed: ["edit", "dc-ok"], tried: ["question", "dc-warn"], next: ["circle-outline", "pkm-muted"] };
  const lead = n => n.kind === "app" ? icon("window") : n.run?.state === "trying" ? icon(...RUN.trying) : n.run ? icon(...RUN[n.run.is]) : n.id.endsWith("/#seen") ? icon("list-unordered") : n.kind === "area" ? icon("folder") : n.kind === "part" ? icon("circle-small-filled") : null;
  const marks = n => [n.autos ? el("span", { className: "dc-mark", title: t("dc.tree.autos", { n: n.autos }) }, icon("zap"), String(n.autos)) : null, n.warns ? el("span", { className: "dc-mark dc-warn", title: t("dc.tree.warns", { n: n.warns }) }, icon("warning"), String(n.warns)) : null];

  // ---- what stands under a function when it is open (large only) ----
  function care(c, n, o) {
    const line = el("li", {}, icon("warning"), el("span", { dir: "auto" }, ...(c.kind ? [el("strong", { textContent: t(`dc.manual.kind.${c.kind}`) }), " · "] : []), c.text, el("span", { className: "pkm-muted", textContent: ` · ${t(`dc.tree.from.${c.by ?? "pkm"}`)}` })));
    if (o.care && !n.page) line.append(el("span", { className: "dc-care-act" }, act("edit", "dc.tree.care.change", () => o.edit(n, c)), act("trash", "dc.tree.care.remove", () => o.care(n, c.text, null))));
    return line;
  }
  const act = (name, key, does) => { const b = el("button", { type: "button", className: "pkm-btn icon", title: t(key) }, icon(name)); b.setAttribute("aria-label", t(key)); b.onclick = e => { e.stopPropagation(); does(b); }; return b; };
  /** The form for one caution, new or changed. */
  function careForm(n, c, o) {
    const text = el("input", { className: "pkm-input dc-fill", value: c?.text ?? "", placeholder: t("dc.tree.care.what"), dir: "auto", maxLength: 300 }), kind = el("select", { className: "pkm-select" }, el("option", { value: "", textContent: t("dc.tree.care.any") }), ...KINDS.map(k => el("option", { value: k, textContent: t(`dc.manual.kind.${k}`), selected: c?.kind === k })));
    text.setAttribute("aria-label", t("dc.tree.care.what")); kind.setAttribute("aria-label", t("dc.tree.care.kind"));
    const f = el("form", { className: "dc-row" }, kind, text, el("button", { type: "submit", className: "pkm-btn primary", textContent: t("dc.tree.care.keep") }), act("close", "dc.show.cancel", () => o.edit(null)));
    f.onsubmit = e => { e.preventDefault(); if (text.value.trim()) o.care(n, c?.text ?? null, { ...(kind.value ? { kind: kind.value } : {}), text: text.value.trim() }); else text.focus(); };
    f.onkeydown = e => { e.stopPropagation(); if (e.key === "Escape") o.edit(null); };
    return f;
  }
  const ICON = { proven: ["pass-filled", "dc-ok"], said: ["circle-outline", ""], open: ["circle-large-outline", "pkm-muted"] };
  function stage(s, n) {
    const text = s.stage === "use" && n.steps ? null : s.text, date = s.at && new Date(s.at).toLocaleDateString(document.documentElement.lang || undefined, { day: "numeric", month: "short" });
    return el("li", {}, icon(...ICON[s.state]), el("div", {}, el("span", {}, el("strong", { textContent: t(`dc.tree.stage.${s.stage}`) }), text ? el("span", { textContent: ` ${plain(text)}`, dir: "auto" }) : null, s.state !== "proven" ? el("span", { className: "pkm-muted", textContent: ` · ${t(`dc.tree.is.${s.state}`)}` }) : null),
      ...(s.stage === "use" && n.steps ? [el("ol", { dir: "auto" }, ...n.steps.map(x => el("li", { textContent: plain(x) })))] : []),
      s.stage === "result" && s.saw ? el("span", { className: "pkm-muted", textContent: [t("dc.tree.saw", { saw: s.saw }), date].filter(Boolean).join(" · "), dir: "auto" }) : null));
  }
  const way = w => el("li", {}, icon(w.kind === "recipe" ? "list-tree" : "zap"), el("span", { dir: "auto" }, w.title, " ", el("span", { className: "pkm-chip", textContent: t(w.kind === "recipe" ? "dc.tree.recipe" : "dc.tree.action") }), el("span", { className: "pkm-muted", textContent: [w.again ? t("dc.manual.is.again") : "", w.runs ? t("dc.tree.worked", { n: w.ok ?? 0, of: w.runs }) : "", w.ms ? `${(w.ms / 1000).toFixed(1)} s` : ""].filter(Boolean).map(x => ` · ${x}`).join("") })));
  function inside(n, o) {
    const cares = n.cautions.length ? el("ul", { className: "dc-care" }, ...n.cautions.map(c => o.editing?.n === n.id && o.editing.text === c.text ? el("li", {}, icon("warning"), careForm(n, c, o)) : care(c, n, o))) : null;
    const form = o.editing?.n === n.id && o.editing.text === null ? careForm(n, null, o) : null, add = !o.care || n.page || n.kind === "part" ? null : form ?? (() => { const b = el("button", { type: "button", className: "dc-add", textContent: t("dc.tree.care.add") }); b.onclick = () => o.edit(n); return b; })();
    const also = n.also?.length ? el("p", { className: "dc-also", dir: "auto" }, el("span", { className: "pkm-muted", textContent: `${t("dc.tree.also")} ` }), n.also.join(" · ")) : null;
    if (n.kind === "app" || n.kind === "area") return cares || also || form ? el("div", { className: "dc-in" }, cares, form, also) : null;
    const run = n.run && n.run.is !== "next" && n.run.state !== "trying" && !n.run.say ? el("p", { className: "dc-ran" }, el("strong", { textContent: `${t("dc.tree.thisRun")} ` }), n.run.state === "proven" ? t("dc.tree.proved") : t("dc.tree.tried")) : null;
    return el("div", { className: "dc-in" }, cares, ...(n.sentence ? [el("p", { textContent: n.sentence, dir: "auto" })] : []), n.stages?.length ? el("ul", { className: "dc-stages" }, ...n.stages.map(s => stage(s, n))) : null, n.page ? o.page?.(n) : null, run,
      n.kind === "fn" && !n.absent && !n.page ? n.does.length ? el("ul", { className: "dc-stages" }, ...n.does.map(way)) : el("span", { className: "pkm-muted", textContent: t("dc.tree.noAction") }) : null, add);
  }

  /** `size`: small or large · `current`: the one that is open on the right · `pick(node)`: small only · `run`: what a run did not touch stands back · `live`: PKM is at it. */
  function view(roots, o) {
    const large = o.size === "large", list = el("ul", { className: `dc-tree ${o.size}${o.run ? " run" : ""}` }), key = n => `${large ? "l" : "s"}:${o.of ?? ""}${n.id}`;
    list.setAttribute("role", "tree"); list.setAttribute("aria-label", o.label);
    const busy = n => n.run?.state === "trying" || n.children.some(busy), over = n => n.children.length > 0 && n.children.every(c => c.run && !["expected", "trying"].includes(c.run.state)), ran = n => !!n.run && n.run.is !== "next" || n.children.some(ran);
    const its = n => large ? !!n.children.length || n.kind !== "app" && (n.kind !== "area" || !!(n.also?.length || n.cautions.length)) : n.children.length > 0;
    const isOpen = n => busy(n) && n.kind === "area" ? true : folds[key(n)] ?? (!large ? !!o.found : n.kind === "area" ? n.children.some(c => c.kind === "fn") && !(o.live && over(n)) : n.kind === "app" ? true : false);
    const toggle = (n, on = !isOpen(n)) => { folds[key(n)] = on; keep(); o.changed(); };
    function rows(n, d, into) {
      if (o.only && !ran(n) && !busy(n)) return;
      const can = its(n), on = can && isOpen(n), name = nameOf(n), pale = o.run && !ran(n) && !busy(n);
      const twist = el("span", { className: `dc-twist codicon${can ? ` codicon-chevron-${on ? "down" : "right"}` : ""}`, ariaHidden: "true" });
      const row = el("div", { className: `dc-node ${n.kind}${pale ? " pale" : ""}${o.current === n.id ? " active" : ""}${n.run?.state === "trying" ? " now" : ""}`, tabIndex: -1 }, twist, lead(n), el("span", { className: "dc-n", textContent: name, title: large ? "" : name, dir: "auto" }), ...marks(n), bar(n), n.kind === "app" && !large ? null : el("span", { className: "dc-f pkm-muted", textContent: figure(n, large) }),
        large && o.care && n.kind === "area" && n.children.some(c => c.kind === "fn") ? el("span", { className: "dc-care-act" }, act("comment", "dc.tree.care.add", () => { folds[key(n)] = true; o.edit(n); })) : null);
      row.style.setProperty("--d", d);
      row.dataset.key = n.id;
      const li = el("li", {}, row);
      if (n.kind === "app" && !large) row.append(el("span", { className: "dc-sub pkm-muted" }, ...(n.done.of ? [progress(n.done), t("dc.tree.of", { n: n.done.proven, of: n.done.of })] : [[n.learned ? t(n.learned === 1 ? "dc.tree.triedOnce" : "dc.tree.triedTimes", { n: n.learned }) : "", n.seen ? t("dc.tree.found", { n: n.seen }) : ""].filter(Boolean).join(" · ")])));
      row.setAttribute("role", "treeitem"); row.setAttribute("aria-level", String(d + 1)); if (can) row.setAttribute("aria-expanded", String(on)); if (o.current === n.id) row.setAttribute("aria-current", "true");
      row.onclick = e => { if (large || e.target === twist) { if (can) toggle(n); } else { if (can && !isOpen(n)) { folds[key(n)] = true; keep(); } o.pick(n); } };
      row.onkeydown = e => {
        if (e.target !== row) return;
        const all = [...list.querySelectorAll(".dc-node")], i = all.indexOf(row), rtl = getComputedStyle(list).direction === "rtl", go = x => { if (x) { x.tabIndex = 0; row.tabIndex = -1; x.focus(); } }, k = rtl ? { ArrowLeft: "ArrowRight", ArrowRight: "ArrowLeft" }[e.key] ?? e.key : e.key;
        if (k === "ArrowDown") go(all[i + 1]); else if (k === "ArrowUp") go(all[i - 1]); else if (k === "Home") go(all[0]); else if (k === "End") go(all.at(-1));
        else if (k === "ArrowRight") { if (can && !on) toggle(n, true); else go(all[i + 1]?.closest("li")?.parentElement?.closest("li") === li ? all[i + 1] : null); }
        else if (k === "ArrowLeft") { if (can && on) toggle(n, false); else go(li.parentElement.closest("li")?.querySelector(".dc-node")); }
        else if (k === "Enter" || k === " ") row.onclick(e); else return;
        e.preventDefault(); e.stopPropagation();
      };
      if (on) {
        const more = large ? inside(n, o) : null, under = el("ul", {});
        under.setAttribute("role", "group");
        if (more) { more.style.setProperty("--d", d + 1); li.append(more); }
        for (const c of n.children) rows(c, d + 1, under);
        if (under.children.length) li.append(under);
      }
      into.append(li);
    }
    for (const n of roots) if (o.bare) { const more = inside(n, o); if (more) { more.style.setProperty("--d", 0); list.append(el("li", {}, more)); } for (const c of n.children) rows(c, 0, list); } else rows(n, 0, list);
    (list.querySelector(".dc-node.active") ?? list.querySelector(".dc-node"))?.setAttribute("tabindex", "0");
    return list;
  }
  /** All of them at once; what was chosen by hand before is over. */
  function all(roots, on, o) { const walk = n => { folds[`l:${o.of ?? ""}${n.id}`] = on; n.children.forEach(walk); }; roots.forEach(walk); keep(); o.changed(); }
  /** Opens the way to this one. */
  function reveal(root, id, size = "s", of = "") { const walk = n => { if (n.id === id) return true; const is = n.children.some(walk); if (is) folds[`${size}:${of}${n.id}`] = true; return is; }; walk(root); }
  const open = (id, size = "l", of = "") => { folds[`${size}:${of}${id}`] = true; };
  return { view, all, reveal, open, say, nameOf, progress, bar };
})();
