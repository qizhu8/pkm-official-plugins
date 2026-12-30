// What is only worth knowing on a closer look: `Tip.set(element, text)`. It comes on hover, on keyboard focus and on a long touch, can be read by a screen
// reader, and goes with Esc. Several lines with \n. What costs or loses something, and what he must decide, never stands only here.
const Tip = (() => {
  let box = null, at = null, soon = null, touch = null, watch = null, mouse = null;
  const hide = () => { clearTimeout(soon); clearInterval(watch); at?.removeAttribute("aria-describedby"); box?.remove(); box = at = null; };
  /** The page is drawn anew while PKM works: the same place has another element then. */
  const now = e => e.isConnected ? e : mouse && document.elementFromPoint(...mouse)?.closest("[data-tip]") || null;
  function show(old) {
    const e = now(old);
    if (!e?.dataset.tip) { hide(); return; }
    if (at === e) return;
    hide();
    watch = setInterval(() => { if (!at.isConnected) show(at); else if (box.textContent !== at.dataset.tip) box.textContent = at.dataset.tip ?? ""; }, 150);
    at = e;
    box = Object.assign(document.createElement("div"), { className: "dc-tip", id: "dc-tip", textContent: e.dataset.tip, dir: "auto" });
    box.setAttribute("role", "tooltip");
    document.body.append(box);
    e.setAttribute("aria-describedby", "dc-tip");
    const r = e.getBoundingClientRect(), b = box.getBoundingClientRect(), under = r.bottom + 4 + b.height < innerHeight;
    box.style.left = `${Math.max(6, Math.min(r.left + 10, innerWidth - b.width - 6))}px`;
    box.style.top = `${under ? r.bottom + 4 : Math.max(6, r.top - b.height - 4)}px`;
  }
  const of = event => event.target.closest?.("[data-tip]");
  const later = (e, ms) => { clearTimeout(soon); soon = setTimeout(() => show(e), ms); };
  document.addEventListener("pointermove", event => { mouse = event.pointerType === "touch" ? null : [event.clientX, event.clientY]; }, { passive: true });
  document.addEventListener("pointerover", event => { if (event.pointerType === "touch") return; mouse = [event.clientX, event.clientY]; const e = of(event); if (e && e === at) return; if (e) later(e, at ? 80 : 450); else hide(); });
  document.addEventListener("focusin", event => { const e = of(event); if (e && e.matches(":focus-visible")) { mouse = null; later(e, 250); } });
  document.addEventListener("focusout", hide);
  document.addEventListener("pointerdown", event => { hide(); const e = event.pointerType === "touch" && of(event); if (e) touch = setTimeout(() => show(e), 500); });
  for (const over of ["pointerup", "pointercancel"]) document.addEventListener(over, () => clearTimeout(touch));
  document.addEventListener("keydown", event => { if (event.key === "Escape" && box) { hide(); event.stopPropagation(); } }, true);
  addEventListener("scroll", hide, true);
  return { set(e, ...text) { const t = text.flat().filter(Boolean).join("\n"); if (t) e.dataset.tip = t; else delete e.dataset.tip; return e; }, hide };
})();
