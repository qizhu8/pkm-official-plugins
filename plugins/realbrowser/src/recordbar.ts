/**
 * What the user sees while his own steps are recorded: a red frame around the page and a small bar with what is going on, Pause and
 * Stop. In the world of trackpage.ts with a closed shadow root, so the page can neither press nor read it. Only real clicks count, and
 * agents have no way into a window that is being recorded (control.ts). It goes by itself when PKM no longer says that it is so.
 */
export interface BarState { /** He talks: room for his words. */ wide?: boolean; /** A question to him: all of it can be read. */ asks?: boolean; /** How loud he is, 0 to 1. */ level?: number; state: "recording" | "paused"; words: string; more: string; buttons: Array<{ do: string; text: string; title: string; /** Lit: the microphone listens. */ on?: boolean }>; until: number; /** Places that would cover something in a frame of the page: only PKM can see into it. */ taken: number[] }

export function recordBar() {
  const g = globalThis as any;
  if (window !== window.top) return null;
  if (g.__pkmBar) return g.__pkmBar;
  const make = (tag: string) => document.createElementNS("http://www.w3.org/1999/xhtml", tag) as HTMLElement;
  const host = make("pkm-record"), root = host.attachShadow({ mode: "closed" }), edge = make("div"), bar = make("div"), dot = make("span"), words = make("b"), more = make("span"), keys = make("span"), meter = make("span"), loud = make("span");
  host.style.cssText = "all: initial !important; display: block !important; position: fixed !important; inset: 0 !important; width: auto !important; height: auto !important; margin: 0 !important; border: 0 !important; padding: 0 !important; background: none !important; overflow: visible !important; pointer-events: none !important; z-index: 2147483647 !important; opacity: 1 !important; visibility: visible !important;";
  const RED = "rgb(208, 31, 31)", GREY = "rgb(95, 100, 108)";
  edge.style.cssText = "position: fixed; inset: 0; box-sizing: border-box; pointer-events: none;";
  bar.style.cssText = "position: fixed; display: flex; align-items: center; gap: 8px; padding: 4px 5px 4px 12px; border-radius: 18px; color: #fff; font: 13px/24px system-ui, sans-serif; white-space: nowrap; user-select: none; pointer-events: auto; cursor: grab; box-shadow: 0 2px 10px rgba(0,0,0,.35); max-width: calc(100vw - 24px); box-sizing: border-box; touch-action: none;";
  dot.style.cssText = "width: 9px; height: 9px; border-radius: 50%; background: #fff; flex: none;";
  more.style.cssText = "opacity: .88; overflow: hidden; text-overflow: ellipsis;";
  keys.style.cssText = "display: inline-flex; gap: 4px; flex: none;";
  meter.style.cssText = "display: none; flex: none; width: 70px; height: 6px; border-radius: 3px; background: rgba(255,255,255,.3); overflow: hidden;";
  loud.style.cssText = "display: block; height: 100%; width: 100%; background: #fff; transform-origin: left; transform: scaleX(0); transition: transform .12s linear;";
  meter.append(loud);
  // Only while he draws the bar aside: else the mouse belongs to a frame of the page as soon as it is over one.
  const sheet = make("div");
  sheet.style.cssText = "position: fixed; inset: 0; pointer-events: auto; cursor: grabbing; display: none;";
  bar.append(dot, words, more, meter, keys);
  root.append(edge, sheet, bar);
  const over = () => { drag = null; sheet.style.display = "none"; };
  let state: BarState | null = null, spot: [number, number] | null = null, own = false, drag: { x: number; y: number; at: [number, number]; moved: boolean } | null = null, timer: any = null;
  const say = (what: string) => g.pkmTrack?.(JSON.stringify({ t: "bar", do: what }));
  const TAKES = 'a[href], button, input, select, textarea, label, summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="option"], [onclick], [contenteditable]';
  const free = (x: number, y: number, w: number, h: number) => {
    for (const dx of [4, w / 3, w * 2 / 3, w - 4]) for (const dy of [3, h - 3])
      // What is in a frame is not known here: PKM says that (`taken`).
      for (let e = document.elementsFromPoint(x + dx, y + dy).find(e => e !== host) ?? null; e; e = e.shadowRoot?.elementFromPoint(x + dx, y + dy) ?? null) { if (e.closest(TAKES)) return false; if (!e.shadowRoot) break; }
    return true;
  };
  const place = () => { if (spot) { bar.style.left = `${Math.round(spot[0])}px`; bar.style.top = `${Math.round(spot[1])}px`; } };
  const spotsFor = (w: number, h: number): Array<[number, number]> => { const W = document.documentElement.clientWidth || innerWidth, H = innerHeight; return [[(W - w) / 2, H - h - 10], [W - w - 14, H - h - 10], [14, H - h - 10], [(W - w) / 2, 10], [W - w - 14, 10], [14, 10], [W - w - 14, H / 2], [(W - w) / 2, H / 2]]; };
  let at = 0;
  /** Where it covers nothing to click; where he put it, it stays. */
  const settle = () => {
    if (!state || drag || !host.isConnected || !innerWidth) return;
    const { width: w, height: h } = bar.getBoundingClientRect(), W = document.documentElement.clientWidth || innerWidth, H = innerHeight, inside = (p: [number, number]): [number, number] => [Math.max(8, Math.min(W - w - 8, p[0])), Math.max(8, Math.min(H - h - 8, p[1]))];
    // Under his mouse it does not go away, but it may have grown.
    if (spot && (own || bar.matches(":hover"))) { spot = inside(spot); place(); return; }
    if (spot && spot[0] + w < W && spot[1] + h < H && !state.taken.includes(at) && free(...spot, w, h)) return;
    const spots = spotsFor(w, h), good = spots.findIndex((p, i) => !state!.taken.includes(i) && free(...p, w, h));
    at = Math.max(0, good);
    spot = inside(spots[at]);
    place();
  };
  const stand = () => {
    if (!state || !document.documentElement) return;
    // A dialog of the page makes everything outside of it deaf: then the bar goes into it.
    const modal = [...document.querySelectorAll("dialog:modal")].at(-1), home = modal ?? document.documentElement;
    if (host.parentNode !== home) { home.append(host); try { host.popover = "manual"; host.showPopover(); } catch { /* an old browser */ } }
  };
  const draw = () => {
    if (!state) return;
    const red = state.state === "recording";
    edge.style.border = `4px ${red ? "solid" : "dashed"} ${red ? RED : GREY}`;
    bar.style.background = red ? RED : GREY;
    if (words.textContent !== state.words) words.textContent = state.words;
    if (more.textContent !== state.more) more.textContent = state.more;
    more.style.display = state.more || state.wide ? "" : "none";
    // His words come and go: the bar keeps its size, so that it does not wander.
    more.style.width = state.asks ? "340px" : state.wide ? "250px" : "";
    more.style.whiteSpace = state.asks ? "pre-line" : "";
    more.style.lineHeight = state.asks ? "18px" : "";
    meter.style.display = state.level === undefined ? "none" : "";
    loud.style.transform = `scaleX(${Math.min(1, state.level ?? 0)})`;
    const key = JSON.stringify(state.buttons);
    if (keys.dataset.k !== key) {
      keys.dataset.k = key;
      keys.replaceChildren(...state.buttons.map(b => {
        const e = make("span");
        e.textContent = b.text; e.title = b.title; e.dataset.do = b.do;
        e.setAttribute("role", "button");
        e.style.cssText = `cursor: pointer; padding: 0 11px; border-radius: 13px; background: ${b.on ? "#fff" : "rgba(255,255,255,.22)"}; color: ${b.on ? RED : "#fff"};${b.on ? " font-weight: 600;" : ""}`;
        if (b.do === "mic") {
          const S = "http://www.w3.org/2000/svg", icon = document.createElementNS(S, "svg"), draw = (d: string) => { const p = document.createElementNS(S, "path"); p.setAttribute("d", d); icon.append(p); };
          for (const [k, v] of [["viewBox", "0 0 16 16"], ["width", "13"], ["height", "13"], ["fill", "none"], ["stroke", "currentColor"], ["stroke-width", "1.5"], ["stroke-linecap", "round"]]) icon.setAttribute(k, v);
          draw("M8 1.5a2 2 0 0 1 2 2v4a2 2 0 0 1-4 0v-4a2 2 0 0 1 2-2Z"); draw("M3.8 7.5a4.2 4.2 0 0 0 8.4 0M8 11.8v2.7");
          if (!b.on) draw("M2.5 2l11 12");
          icon.style.cssText = "vertical-align: -2px; margin-inline-end: 5px; pointer-events: none;";
          e.prepend(icon);
        }
        return e;
      }));
    }
    stand();
  };
  const beat = () => {
    if (!state) return;
    if (Date.now() > state.until) { api.hide(); g.__pkmTrack?.record(false); return; }
    stand(); settle();
  };
  // Heard first, so that nothing of it reaches the page. The page sees only that something is there.
  const mine = (e: Event) => e.target === host;
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const) addEventListener(type, e => {
    if (!state || !(mine(e) || drag)) return;
    e.stopImmediatePropagation();
    if (!e.isTrusted) return;
    if (type === "pointerdown") { if (e.button === 0) { const r = bar.getBoundingClientRect(); sheet.style.display = "block"; drag = { x: e.clientX, y: e.clientY, at: [r.left, r.top], moved: false }; host.setPointerCapture(e.pointerId); } e.preventDefault(); return; }
    if (!drag) return;
    // Let go somewhere else: it was not heard here.
    if (type === "pointermove" && !(e.buttons & 1)) { over(); settle(); return; }
    if (type === "pointermove") { if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return; drag.moved = own = true; spot = [drag.at[0] + e.clientX - drag.x, drag.at[1] + e.clientY - drag.y]; place(); return; }
    const was = drag;
    over();
    if (was.moved || type === "pointercancel") { settle(); return; }
    const what = (root.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.dataset?.do;
    if (what) say(what);
  }, true);
  for (const type of ["click", "auxclick", "dblclick", "mousedown", "mouseup", "contextmenu"]) addEventListener(type, e => { if (state && mine(e)) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  const api = {
    show(next: BarState) { state = next; draw(); settle(); timer ??= setInterval(beat, 700); const r = bar.getBoundingClientRect(); return { words: words.textContent, seen: host.isConnected && r.width > 20 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight }; },
    /** Where it could be, for PKM to ask the frames there. */
    spots() { const { width: w, height: h } = bar.getBoundingClientRect(); return own ? [] : spotsFor(w, h).map(([x, y]) => [x, y, w, h]); },
    hide() { state = null; over(); own = false; spot = null; at = 0; clearInterval(timer); timer = null; host.remove(); },
  };
  return g.__pkmBar = api;
}
