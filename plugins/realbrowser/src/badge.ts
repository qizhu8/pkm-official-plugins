/**
 * The label inside the page, where the browser's frame cannot have it (frame.ts). It lives in a world of its own with a closed
 * shadow root: the page can see that something is there and cover it, but not press it or read from it. It sits at the edge the
 * user dragged it to (first: bottom middle), steps aside when it would cover something to click, and only the eye takes clicks.
 */
export const BADGE_WORLD = "pkm-badge";
export interface Place { edge: "bottom" | "top" | "left" | "right"; at: number }
export interface BadgeState { state: "controlled" | "none" | "hidden"; words: string; title: string; until: number | null; none: string; place: Place }
export interface BadgeLook { ok: boolean; why?: string; words: string; rect: [number, number, number, number] | null }

/** Runs in the page's isolated world; `show` answers with what really stands there. */
export function badge(): { show(s: BadgeState): BadgeLook; hide(): void } | null {
  const g = globalThis as any;
  if (window !== window.top) return null;
  if (g.__pkmBadge) return g.__pkmBadge;
  const XHTML = "http://www.w3.org/1999/xhtml", make = (tag: string) => document.createElementNS(XHTML, tag) as HTMLElement;
  const INK = { controlled: "rgb(190, 28, 28)", none: "rgb(95, 100, 108)", hidden: "rgb(20, 22, 26)" };
  const HOST = "all: initial !important; display: block !important; position: fixed !important; z-index: 2147483647 !important; margin: 0 !important; pointer-events: none !important; opacity: 1 !important; visibility: visible !important; transform: none !important; ";
  const host = make("pkm-badge"), root = host.attachShadow({ mode: "closed" }), box = make("div"), words = make("span"), eye = make("span");
  box.style.cssText = "display: inline-flex; align-items: center; gap: 5px; height: 20px; padding: 0 3px 0 9px; border-radius: 10px; color: #fff; font: 11px/20px system-ui, sans-serif; white-space: nowrap; user-select: none; opacity: .82; box-shadow: 0 1px 3px rgba(0,0,0,.35);";
  eye.style.cssText = "display: inline-flex; pointer-events: auto; cursor: pointer; width: 20px; height: 18px; align-items: center; justify-content: center; border-radius: 9px; touch-action: none;";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  for (const [k, v] of [["viewBox", "0 0 16 16"], ["width", "14"], ["height", "14"]]) svg.setAttribute(k, v);
  for (const [k, v] of [["fill", "none"], ["stroke", "#fff"], ["stroke-width", "1.4"], ["stroke-linecap", "round"]]) line.setAttribute(k, v);
  svg.append(line); eye.append(svg); box.append(words, eye); root.append(box);
  let state: BadgeState | null = null, timer: any = null, drag: { x: number; y: number; moved: boolean } | null = null, spot: [number, number] = [0, 0], repairs: number[] = [], later: any = null;
  /** Said once PKM listens to this page (a moment after it came). */
  let unsaid: unknown = null;
  const say = (what: unknown) => { unsaid = what; if (typeof g.pkmEye === "function") { g.pkmEye(JSON.stringify(what)); unsaid = null; } };

  const TAKES = 'a[href], button, input, select, textarea, label, summary, video, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="switch"], [onclick], [contenteditable=""], [contenteditable="true"]';
  const free = (x: number, y: number, w: number, h: number) => {
    for (const dx of [2, w / 2, w - 2]) for (const dy of [2, h - 2])
      for (let e = document.elementsFromPoint(x + dx, y + dy).find(e => e !== host) ?? null; e; e = e.shadowRoot?.elementFromPoint(x + dx, y + dy) ?? null) { if (e.closest(TAKES)) return false; if (!e.shadowRoot) break; }
    return true;
  };
  const point = (p: Place, w: number, h: number): [number, number] => {
    const W = document.documentElement.clientWidth || innerWidth, H = innerHeight, gap = 6, along = p.edge === "bottom" || p.edge === "top";
    const run = Math.max(gap, Math.min((along ? W - w : H - h) - gap, p.at * (along ? W : H) - (along ? w : h) / 2));
    return along ? [run, p.edge === "top" ? gap : H - h - gap] : [p.edge === "left" ? gap : W - w - gap, run];
  };
  const settle = () => {
    if (!state || drag?.moved || !host.isConnected || !innerWidth) return;
    const { width: w, height: h } = box.getBoundingClientRect(), p = state.place, other = ({ bottom: "top", top: "bottom", left: "right", right: "left" } as const)[p.edge];
    let best: [number, number] | null = null;
    out: for (const edge of [p.edge, other]) for (const d of [0, .15, -.15, .3, -.3, .45, -.45]) {
      const at = p.at + d;
      if (at < 0 || at > 1) continue;
      const c = point({ edge, at }, w, h);
      if (free(...c, w, h)) { best = c; break out; }
    }
    const next = best ?? point(p, w, h);
    if (next[0] !== spot[0] || next[1] !== spot[1]) { spot = next; style(); }
  };
  const style = () => { const s = `${HOST}left: ${Math.round(spot[0])}px !important; top: ${Math.round(spot[1])}px !important;`; if (host.getAttribute("style") !== s) host.setAttribute("style", s); };
  const stand = () => { if (!state || !document.documentElement) return; if (host.parentNode !== document.documentElement) document.documentElement.append(host); style(); };
  /** The page took it away or restyled it: back at once, but no fight. */
  const repair = () => {
    if (!state || (host.parentNode === document.documentElement && host.getAttribute("style")?.startsWith(HOST) && host.attributes.length === 1)) return;
    const now = Date.now();
    repairs = repairs.filter(t => now - t < 5000);
    if (repairs.length >= 10) { later ??= setTimeout(() => { later = null; repair(); }, 1000); return; }
    repairs.push(now);
    for (const a of [...host.attributes]) if (a.name !== "style") host.removeAttribute(a.name);
    stand();
  };
  const seen = new MutationObserver(() => { watch(); repair(); });
  let watched: Element | null = null;
  const watch = () => { if (watched === document.documentElement && watched) return; seen.disconnect(); watched = document.documentElement; seen.observe(document, { childList: true }); if (watched) seen.observe(watched, { childList: true }); seen.observe(host, { attributes: true }); };

  const draw = () => {
    if (!state) return;
    const over = state.until !== null && Date.now() > state.until, as = over ? "none" : state.state;
    words.textContent = over ? state.none : state.words;
    box.style.background = INK[as];
    line.setAttribute("d", `M1.8 8Q8 1.4 14.2 8Q8 14.6 1.8 8ZM8 6.2a1.8 1.8 0 1 0 0 3.6a1.8 1.8 0 1 0 0-3.6${as === "hidden" ? "M3 13.4L13 2.6" : ""}`);
    eye.title = `${as === "hidden" ? "Let agents see this tab" : "Hide this tab from agents"}\n${over ? state.none : state.title}`;
    watch(); stand();
  };
  const beat = () => { if (!state || document.hidden) return; if (state.until !== null && Date.now() > state.until) draw(); repair(); settle(); };
  const look = (): BadgeLook => {
    const r = box.getBoundingClientRect(), rect: [number, number, number, number] = [r.x, r.y, r.width, r.height], bad = (why: string): BadgeLook => ({ ok: false, why, words: words.textContent ?? "", rect: null });
    if (!host.isConnected) return bad("it is not in the page");
    let clear = 1;
    for (const e of [box, host, document.documentElement]) {
      const c = getComputedStyle(e);
      clear *= Number(c.opacity);
      if (c.display === "none" || c.visibility !== "visible") return bad("the page does not show it");
    }
    if (clear < .5) return bad("the page made it transparent");
    if (innerWidth && (r.width < 40 || r.height < 10 || r.x < -1 || r.y < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1)) return bad("it is not in sight");
    return { ok: true, words: words.textContent ?? "", rect };
  };

  // First in line for what happens on it, so the page does not hear of it. Only real pointers: no key and no script reaches it.
  const mine = (e: Event) => e.target === host;
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const) window.addEventListener(type, e => {
    if (!state || !(mine(e) || drag)) return;
    e.stopImmediatePropagation();
    if (!e.isTrusted) return;
    if (type === "pointerdown" && e.button === 0) { drag = { x: e.clientX, y: e.clientY, moved: false }; host.setPointerCapture(e.pointerId); e.preventDefault(); return; }
    if (!drag) return;
    if (type === "pointermove") {
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      drag.moved = true;
      const { width, height } = box.getBoundingClientRect();
      spot = [e.clientX - width + 12, e.clientY - height / 2];
      style();
      return;
    }
    const was = drag;
    drag = null;
    if (type === "pointercancel") { settle(); return; }
    if (!was.moved) { if (mine(e)) say({ want: state.state === "hidden" ? "show" : "hide" }); return; }
    const { width, height } = box.getBoundingClientRect(), x = spot[0] + width / 2, y = spot[1] + height / 2, W = innerWidth, H = innerHeight;
    const [edge] = ([["left", x], ["right", W - x], ["top", y], ["bottom", H - y]] as Array<[Place["edge"], number]>).sort((a, b) => a[1] - b[1])[0];
    state.place = { edge, at: Math.max(0, Math.min(1, edge === "left" || edge === "right" ? y / H : x / W)) };
    settle();
    say({ place: state.place });
  }, true);
  for (const type of ["click", "auxclick", "dblclick", "mousedown", "mouseup", "contextmenu"]) window.addEventListener(type, e => { if (state && mine(e)) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  let soon: any = null;
  for (const type of ["resize", "scroll"]) window.addEventListener(type, () => { soon ??= setTimeout(() => { soon = null; settle(); }, 250); }, { capture: true, passive: true });
  for (const type of ["visibilitychange", "resume"]) document.addEventListener(type, () => { draw(); beat(); });
  window.addEventListener("pageshow", () => { draw(); beat(); });

  return g.__pkmBadge = {
    show(next: BadgeState) {
      state = next;
      draw();
      if (host.isConnected) settle();
      timer ??= setInterval(beat, 1000);
      if (unsaid) say(unsaid);
      return look();
    },
    hide() { state = null; clearInterval(timer); timer = null; seen.disconnect(); watched = null; host.remove(); },
  };
}

/** For new documents: it stands before the page's own scripts run. */
export const badgeSource = (s: BadgeState | null) => `(() => { const b = (${badge.toString()})(); return ${s ? `b && b.show(${JSON.stringify(s)})` : "b && b.hide()"}; })()`;
