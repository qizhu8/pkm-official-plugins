// The programs PKM has a User manual of, as a dock: one row of their icons. A thin ring says how much is proven, a dot that it is open now, a sign that it
// needs him; the name and the figures are for a closer look. He drags them into his order; the last one adds a program.
const Dock = (() => {
  const t = (key, vars) => PKM.t(key, vars), el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter(Boolean)); return e; };
  const icon = name => el("span", { className: `codicon codicon-${name}`, ariaHidden: "true" });
  let at = null;
  /** `items`: { id, name, proven, of, program?, open?, asks?, gone? } · `chosen` · `pick(id)` · `add()` · `order(ids)` · `menu(id)`: the entries of its menu. */
  function draw(bar, { items, chosen, adding, pick, add, order, menu }) {
    const ids = items.map(i => i.id), move = (id, to) => { const next = ids.filter(x => x !== id); next.splice(Math.max(0, Math.min(to, next.length)), 0, id); if (next.join() !== ids.join()) order(next); };
    const tile = i => {
      const face = el("span", { className: "dc-face" }, el("span", { className: "dc-letter", textContent: [...i.name][0]?.toUpperCase() ?? "?" })), b = el("button", { type: "button", className: `dc-app${i.id === chosen ? " on" : ""}`, tabIndex: -1 }, face, i.open ? el("i", { className: "dc-open" }) : null, i.asks || i.gone ? icon("warning") : null);
      const entry = i.program?.id || i.program?.path;
      if (entry) void Chooser.icon(entry).then(data => { if (data) face.replaceChildren(el("img", { src: `data:image/png;base64,${data}`, alt: "", draggable: false })); });
      b.style.setProperty("--part", `${i.of ? Math.round(100 * i.proven / i.of) : 0}%`);
      const said = [i.name, i.of ? t("dc.tree.provenOf", { n: i.proven, of: i.of }) : t("dc.tree.untold"), i.open ? t("dc.dock.open") : "", i.gone ? t("dc.dock.gone") : i.asks ? t("dc.tree.state.asks") : ""].filter(Boolean);
      Tip.set(b, said[0], said.slice(1).join(" · ")); b.setAttribute("aria-label", said.join(", ")); b.setAttribute("aria-pressed", String(i.id === chosen)); b.dataset.key = i.id;
      let moved = false;
      b.onclick = () => { if (moved) { moved = false; return; } at = i.id; pick(i.id); };
      b.oncontextmenu = e => { e.preventDefault(); Tip.hide(); const n = ids.indexOf(i.id); PKM.menu.context(b, [...menu(i.id), ...(ids.length > 1 ? ["-", { label: t("dc.dock.left"), icon: "arrow-left", disabled: !n, run: () => move(i.id, n - 1) }, { label: t("dc.dock.right"), icon: "arrow-right", disabled: n === ids.length - 1, run: () => move(i.id, n + 1) }] : [])]); };
      // By mouse, pen or finger: it moves once the pointer has gone a little way with the button down.
      b.onpointerdown = down => {
        if (down.button || ids.length < 2) return;
        const tiles = () => [...bar.querySelectorAll(".dc-app[data-key]")], rtl = getComputedStyle(bar).direction === "rtl";
        let to = null, on = false;
        moved = false;
        const go = e => {
          if (!on && Math.abs(e.clientX - down.clientX) < 8) return;
          if (!on) { on = moved = true; Tip.hide(); b.setPointerCapture(down.pointerId); b.classList.add("away"); }
          b.style.translate = `${e.clientX - down.clientX}px 0`;
          const rest = tiles().filter(x => x !== b), n = rest.filter(x => { const r = x.getBoundingClientRect(), mid = r.x + r.width / 2; return rtl ? e.clientX < mid : e.clientX > mid; }).length;
          to = n;
          rest.forEach((x, k) => { x.classList.toggle("before", k === n); x.classList.toggle("after", n === rest.length && k === n - 1); });
        };
        const end = e => {
          b.removeEventListener("pointermove", go); b.removeEventListener("pointerup", end); b.removeEventListener("pointercancel", end);
          b.classList.remove("away"); b.style.translate = "";
          for (const x of tiles()) x.classList.remove("before", "after");
          if (on && e.type === "pointerup") move(i.id, to);
          setTimeout(() => { moved = false; });
        };
        b.addEventListener("pointermove", go); b.addEventListener("pointerup", end); b.addEventListener("pointercancel", end);
      };
      return b;
    };
    const plus = el("button", { type: "button", className: `dc-app dc-plus${adding ? " on" : ""}`, tabIndex: -1 }, el("span", { className: "dc-face" }, icon("add")));
    Tip.set(plus, t("dc.dock.add")); plus.setAttribute("aria-label", t("dc.dock.add")); plus.onclick = add;
    bar.setAttribute("role", "toolbar"); bar.setAttribute("aria-label", t("dc.tree.programs"));
    PKM.keep(bar, () => bar.replaceChildren(...items.map(tile), plus));
    const all = [...bar.children], first = all.find(b => b.dataset.key === at) ?? all.find(b => b.dataset.key === chosen) ?? all[0];
    first.tabIndex = 0;
    // The chosen one is in sight, once: he may scroll away from it.
    if (chosen && bar.dataset.shown !== chosen) { bar.dataset.shown = chosen; all.find(b => b.dataset.key === chosen)?.scrollIntoView({ block: "nearest", inline: "center" }); }
    bar.onkeydown = e => {
      const i = all.indexOf(document.activeElement), rtl = getComputedStyle(bar).direction === "rtl", step = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 }[e.key];
      if (i < 0 || !step && e.key !== "Home" && e.key !== "End") return;
      e.preventDefault();
      if (step && e.ctrlKey) { if (all[i].dataset.key) { at = all[i].dataset.key; move(at, i + step); } return; }
      const to = e.key === "Home" ? all[0] : e.key === "End" ? all.at(-1) : all[(i + step + all.length) % all.length];
      all[i].tabIndex = -1; to.tabIndex = 0; to.focus(); to.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
  }
  return { draw };
})();
