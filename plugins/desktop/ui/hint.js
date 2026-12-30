// What explains something and need not be read each time: it comes when he rests on it with the mouse, when the keyboard is on it, or with a long touch.
// `Hint.on(element, text)`: the text, or a function that gives it. Never for what he has to decide, what costs or loses something, or an error.
const Hint = (() => {
  let tip = null, at = null, soon = null;
  const hide = () => { clearTimeout(soon); if (at) at.removeAttribute("aria-describedby"); at = null; if (tip) tip.hidden = true; };
  function show(target, text) {
    const says = typeof text === "function" ? text() : text;
    if (!says || !target.isConnected) return;
    if (!tip) { tip = Object.assign(document.createElement("div"), { id: "dc-hint", className: "dc-hint", dir: "auto" }); tip.setAttribute("role", "tooltip"); document.body.append(tip); }
    tip.textContent = says; tip.hidden = false; at = target; target.setAttribute("aria-describedby", "dc-hint");
    const r = target.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight, below = r.bottom + h + 8 < innerHeight;
    tip.style.left = `${Math.max(4, Math.min(innerWidth - w - 4, r.left))}px`; tip.style.top = `${below ? r.bottom + 4 : Math.max(4, r.top - h - 4)}px`;
  }
  function on(target, text) {
    const later = ms => () => { clearTimeout(soon); soon = setTimeout(() => show(target, text), ms); };
    target.addEventListener("pointerenter", e => { if (e.pointerType !== "touch") later(400)(); }); target.addEventListener("pointerleave", hide);
    target.addEventListener("pointerdown", e => { if (e.pointerType === "touch") later(500)(); else hide(); });
    target.addEventListener("focus", () => { if (target.matches(":focus-visible")) show(target, text); }); target.addEventListener("blur", hide);
    return target;
  }
  addEventListener("scroll", hide, true); addEventListener("keydown", e => { if (e.key === "Escape") hide(); });
  return { on, hide };
})();
