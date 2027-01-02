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
  const nameOf = n => n.id.endsWith("/#other") ? t("dc.manual.general") : n.id.endsWith("/#apart") ? t("dc.tree.apart", { n: n.children.length }) : n.id.endsWith("/#routes") ? t("dc.tree.routes", { n: n.children.length }) : n.id.endsWith("/gone:avoid") ? t("dc.tree.avoided", { what: n.name }) : n.id.endsWith("/#gone") ? t("dc.tree.gone", { n: n.children.length }) : n.id.endsWith("/#seen") ? t("dc.tree.found", { n: n.seen }) : n.id.endsWith("/#window") ? t("dc.tree.window") : zh() && n.zh ? n.zh : n.name;
  const plain = text => text.replace(/\*\*/g, "");
  /** In his words; the technical reason is only in "Copy result". */
  const say = s => { const key = `dc.tree.say.${s.is}`, one = s.name ? t(`${key}.name`, { name: s.name }) : t(key); return s.twice ? s.is === "covered" && s.name ? t(`${key}.twice`, { name: s.name }) : `${one} ${t("dc.tree.twice")}` : one; };

  /** One piece for each stage: proven full, said half, open empty. */
  function bar(n) {
    if (!n.stages?.length || n.apart) return null;
    const words = n.stages.map(s => `${t(`dc.tree.stage.${s.stage}`)}: ${t(`dc.tree.is.${s.state}`)}`).join("\n"), b = el("span", { className: "dc-seg" }, ...n.stages.map(s => el("i", { className: s.state })));
    b.setAttribute("role", "img"); b.setAttribute("aria-label", words);
    return b;
  }
  function progress({ proven, of }) { const p = el("span", { className: "dc-prog", ariaHidden: "true" }, el("i")); p.firstChild.style.width = `${of ? Math.round(100 * proven / of) : 0}%`; return p; }
  const nextOpen = n => n.stages?.find(s => s.state !== "proven");
  /** Beside the name only where no bar says it. */
  const sec = ms => (ms / 1000).toFixed(1);
  const figure = n => n.took ? [n.took.times ? t("dc.tree.times", { n: n.took.times }) : "", n.took.first ? (n.took.first - n.took.now > 150 ? t("dc.tree.faster", { from: sec(n.took.first), to: sec(n.took.now) }) : t("dc.tree.secs", { n: sec(n.took.now) })) : "", n.took.ways > 1 ? t("dc.tree.ways", { n: n.took.ways }) : ""].filter(Boolean).join(" · ") : n.gone || /\/#(apart|gone|routes)$/.test(n.id) ? "" : n.absent ? t("dc.tree.absent") : !n.stages && n.kind !== "app" && n.done?.of ? t("dc.tree.of", { n: n.done.proven, of: n.done.of }) : !n.stages && !n.children.length && n.also ? String(n.also.length) : "";
  /** Everything else about it, for a closer look. */
  function hint(n) {
    const open = nextOpen(n), about = n.kind === "app" ? [n.done.of ? t("dc.tree.provenOf", { n: n.done.proven, of: n.done.of }) : "", !n.done.proven && n.learned ? t(n.learned === 1 ? "dc.tree.triedOnce" : "dc.tree.triedTimes", { n: n.learned }) : "", n.seen ? t("dc.tree.found", { n: n.seen }) : "", n.version ? t("dc.manual.version", { v: n.version }) : ""]
      : n.apart ? [] : n.stages?.length ? [n.again ? t("dc.manual.is.again") : t("dc.tree.of", { n: n.done.proven, of: n.done.of }) + (open ? ` · ${t(open.state === "open" ? "dc.tree.open" : "dc.tree.toProve", { stage: t(`dc.tree.stage.${open.stage}`).toLowerCase() })}` : "")] : [];
    return [...about, n.apart ? [t(`dc.tree.apart.${n.apart.is}`), n.apart.said ? `“${n.apart.said}”` : ""].filter(Boolean).join(" ") : "", n.run?.say ? say(n.run.say) : "", n.autos ? t("dc.tree.autos", { n: n.autos }) : "", Exams.hint(n)].filter(Boolean).join("\n");
  }
  const RUN = { trying: ["loading codicon-modifier-spin", ""], added: ["add", "dc-ok"], changed: ["edit", "dc-ok"], tried: ["question", "dc-warn"], next: ["circle-outline", "pkm-muted"] };
  const lead = n => n.again ? icon("history", "dc-warn") : n.kind === "app" ? Chooser.face(Known.real(n.id), n.name) : n.run?.state === "trying" ? icon(...RUN.trying) : n.run ? icon(...RUN[n.run.is]) : n.kind === "part" ? icon("circle-small-filled") : null;
  const warns = n => { if (!n.warns) return null; const m = el("span", { className: "dc-mark dc-warn" }, icon("warning"), String(n.warns)); m.setAttribute("aria-label", t("dc.tree.warns", { n: n.warns })); return m; };

  // ---- what stands under a function when it is open (large only) ----
  function care(c, n, o) {
    const line = el("li", {}, icon("warning"), el("span", { dir: "auto" }, ...(c.kind ? [el("strong", { textContent: t(`dc.manual.kind.${c.kind}`) }), " · "] : []), c.text));
    Tip.set(line, t(`dc.tree.from.${c.by ?? "pkm"}`));
    if (o.care && !n.page) line.append(el("span", { className: "dc-care-act" }, act("edit", "dc.tree.care.change", () => o.edit(n, c)), act("trash", "dc.tree.care.remove", () => o.care(n, c.text, null))));
    return line;
  }
  const act = (name, key, does) => { const b = Tip.set(el("button", { type: "button", className: "pkm-btn icon" }, icon(name)), t(key)); b.setAttribute("aria-label", t(key)); b.onclick = e => { e.stopPropagation(); does(b); }; return b; };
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
    const date = s.at && new Date(s.at).toLocaleDateString(document.documentElement.lang || undefined, { day: "numeric", month: "short" }), name = el("strong", { textContent: t(`dc.tree.stage.${s.stage}`) });
    const steps = s.stage === "use" && n.steps, body = steps ? el("details", {}, el("summary", {}, name, ` ${t(steps.length === 1 ? "dc.tree.step" : "dc.tree.steps", { n: steps.length })}`), el("ol", { dir: "auto" }, ...steps.map(x => el("li", { textContent: plain(x) })))) : el("div", { dir: "auto" }, name, s.text ? ` ${plain(s.text)}` : "");
    return Tip.set(el("li", {}, icon(...ICON[s.state]), body), t(`dc.tree.is.${s.state}`) + (date ? ` · ${date}` : "") + (s.version ? ` · ${t("dc.manual.version", { v: s.version })}` : ""), s.stage === "result" && s.saw ? t("dc.tree.saw", { saw: s.saw }) : "");
  }
  const way = w => Tip.set(el("li", {}, icon(w.kind === "recipe" ? "list-tree" : "zap"), el("span", { textContent: w.title, dir: "auto" })), t(w.kind === "recipe" ? "dc.tree.recipe" : "dc.tree.action"), w.again ? t("dc.manual.is.again") : "", w.runs ? t("dc.tree.worked", { n: w.ok ?? 0, of: w.runs }) : "", w.ms ? `${(w.ms / 1000).toFixed(1)} s` : "");
  function inside(n, o) {
    const edits = o.editing?.n === n.id, form = edits && o.editing.text === null ? careForm(n, null, o) : null;
    const cares = n.cautions.length ? el("ul", { className: "dc-care" }, ...n.cautions.map(c => edits && o.editing.text === c.text ? el("li", {}, icon("warning"), careForm(n, c, o)) : care(c, n, o))) : null;
    const also = n.also?.length ? el("p", { className: "dc-also pkm-muted", textContent: `${n.children.length ? `${t("dc.tree.also")} ` : ""}${n.also.join(" · ")}`, dir: "auto" }) : null;
    if (n.kind === "app" || n.kind === "area") return cares || also || form ? el("div", { className: "dc-in" }, cares, form, also) : null;
    return el("div", { className: "dc-in" }, n.run?.say ? el("p", { textContent: say(n.run.say) }) : null, cares, form, n.stages?.length || n.does.length ? el("ul", { className: "dc-stages" }, ...(n.stages ?? []).map(s => stage(s, n)), ...n.does.map(way)) : null, n.page ? o.page?.(n) : null);
  }

  /** Something can open from it, so all of that can be learned. */
  /** What he may take out by hand, and put back. */
  const removable = n => n.gone || n.route || !n.page && (n.kind === "fn" || n.kind === "area" && !/\/#(gone|routes|seen|window|apart)$/.test(n.id) && n.children.some(c => c.kind === "fn"));
  const whole1 = n => !n.page && !n.apart && !n.gone && !n.route && (n.kind === "fn" && !n.absent || n.kind === "area" && !/\/#(apart|gone|routes|seen|window|other)$/.test(n.id) && (n.children.length > 0 || n.also?.length > 0));
  /** `size`: small or large · `current`: the one that is open on the right · `pick(node)`: small only · `run`: what a run did not touch stands back · `live`: PKM is at it. */
  function view(roots, o) {
    const large = o.size === "large", list = el("ul", { className: `dc-tree ${o.size}${o.run ? " run" : ""}` }), key = n => `${large ? "l" : "s"}:${o.of ?? ""}${n.id}`;
    list.setAttribute("role", "tree"); list.setAttribute("aria-label", o.label);
    const busy = n => n.run?.state === "trying" || n.children.some(busy), over = n => n.children.length > 0 && n.children.every(c => c.run && !["expected", "trying"].includes(c.run.state)), ran = n => !!n.run && n.run.is !== "next" || n.children.some(ran);
    const its = n => large ? !!n.children.length || n.kind !== "app" && (n.kind !== "area" || !!(n.also?.length || n.cautions.length)) : n.children.length > 0;
    const isOpen = n => busy(n) && n.kind === "area" ? true : folds[key(n)] ?? (/\/#(apart|gone|routes)$/.test(n.id) ? false : !large ? !!o.found : n.kind === "area" ? !!o.run && ran(n) && !(o.live && over(n)) : n.kind === "app" ? true : false);
    const toggle = (n, on = !isOpen(n)) => { folds[key(n)] = on; keep(); o.changed(); };
    function rows(n, d, into) {
      if (o.only && !ran(n) && !busy(n)) return;
      const can = its(n), on = can && isOpen(n), name = nameOf(n), pale = o.run && !ran(n) && !busy(n);
      const twist = el("span", { className: `dc-twist codicon${can ? ` codicon-chevron-${on ? "down" : "right"}` : ""}`, ariaHidden: "true" });
      const own = large && o.care && !n.page && !n.gone && !n.route && (n.kind === "fn" && !n.absent || n.kind === "area" && !/\/#(apart|gone|routes)$/.test(n.id) && n.children.some(c => c.kind === "fn")), text = figure(n), whole = large && o.menu && !o.live && (whole1(n) || removable(n));
      const row = el("div", { className: `dc-node ${n.kind}${pale ? " pale" : ""}${o.current === n.id ? " active" : ""}${n.run?.state === "trying" ? " now" : ""}`, tabIndex: -1 }, twist, lead(n), el("span", { className: "dc-n", textContent: name, dir: "auto" }), bar(n), n.kind === "app" && n.done.of ? progress(n.done) : null, text ? el("span", { className: "dc-f pkm-muted", textContent: text }) : null, Exams.mark(n), warns(n),
        own || whole ? el("span", { className: "dc-care-act" }, ...(!own ? [] : [ n.apart && !o.live && o.show ? act("record", "dc.learn.with", () => o.show(n)) : n.kind === "fn" && !o.live && o.learn ? act("play", "dc.tree.try", () => o.learn(n)) : null, act("comment", "dc.tree.care.add", () => { folds[key(n)] = true; o.edit(n); })]), whole ? Object.assign(act("ellipsis", "dc.tree.more", b => o.menu(b, n)), { ariaHasPopup: "menu", ariaLabel: `${t("dc.tree.more")}: ${name}` }) : null) : null);
      Tip.set(row, large ? "" : name, hint(n));
      row.style.setProperty("--d", d);
      row.dataset.key = n.id;
      const li = el("li", {}, row);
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
  return { view, all, reveal, open, say, nameOf, progress, bar, whole: whole1, removable };
})();
