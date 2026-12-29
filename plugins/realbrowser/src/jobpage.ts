/**
 * What a job of Desktop Control finds and touches in a page (job.ts). Runs in a world of its own: the page cannot see it, the
 * elements' numbers are not in the page, and nothing here is named by the page. Self-contained, like page.ts.
 */
import type { classifyElement, Classification } from "./page.js";

export interface Around { role: "dialog" | "row" | "menu" | "form" | "group"; name: string }
export interface JobElement { ref: string; role: string; name: string; value?: string; checked?: boolean; disabled?: boolean; files?: string[]; type?: string; in?: Around[] }
export interface Aim { why?: string; x: number; y: number; name: string; risk: Classification }

export function jobPage(classify: typeof classifyElement) {
  const g = globalThis as any;
  if (g.__pkmJob) return g.__pkmJob;
  // Another document has other numbers: one from the page before never means something in this one.
  const doc = Math.random().toString(36).slice(2, 7), byRef = new Map<string, WeakRef<Element>>(), refs = new WeakMap<Element, string>();
  let armed: { of: Element[]; missed: boolean; until: number } | null = null, count = 0, changes = 0, seen = 0, woken: (() => void) | null = null;
  const refOf = (e: Element) => { let r = refs.get(e); if (!r) { r = `e${doc}${++count}`; refs.set(e, r); byRef.set(r, new WeakRef(e)); } return r; };
  const at = (ref: string) => { const e = byRef.get(ref)?.deref(); return e?.isConnected ? e : null; };
  const flat = (t: string | null | undefined) => (t ?? "").replace(/\s+/g, " ").trim();
  const shown = (e: Element) => e.getClientRects().length > 0 && getComputedStyle(e).visibility === "visible";
  const textOf = (id: string | null, root: Document | ShadowRoot) => flat((id ?? "").split(/\s+/).filter(Boolean).map(i => (root.getElementById(i) as HTMLElement | null)?.innerText).join(" "));
  const rootOf = (e: Element) => e.getRootNode() as Document | ShadowRoot;
  /** The words of a label, not those of the field in it. */
  const ownText = (n: Node): string => n.nodeType === 3 ? (n as Text).data : n.nodeType !== 1 || /^(INPUT|SELECT|TEXTAREA|BUTTON|SCRIPT|STYLE)$/.test((n as Element).tagName) ? " " : [...n.childNodes].map(ownText).join(" ");
  const labelOf = (e: Element) => flat([...(e as HTMLInputElement).labels ?? []].map(ownText).join(" "));
  const up = (e: Element): Element | null => e.parentElement ?? ((e.getRootNode() as ShadowRoot).host ?? null);

  const roleOf = (e: Element) => {
    const given = flat(e.getAttribute("role")).split(" ")[0];
    if (given) return given;
    if (e.tagName === "INPUT") return ({ checkbox: "checkbox", radio: "radio", file: "file", submit: "button", button: "button", image: "button", reset: "button", search: "searchbox", range: "slider" } as Record<string, string>)[(e as HTMLInputElement).type] ?? "textbox";
    return ({ A: "link", BUTTON: "button", SUMMARY: "button", SELECT: "combobox", TEXTAREA: "textbox", H1: "heading", H2: "heading", H3: "heading", H4: "heading", DIALOG: "dialog", OPTION: "option" } as Record<string, string>)[e.tagName] ?? ((e as HTMLElement).isContentEditable ? "textbox" : "generic");
  };
  /** Forms laid out as tables: the words of the cell to the left, "Task name:". */
  const cellBefore = (e: Element) => {
    if (!/^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName)) return "";
    for (let c = e.closest("td, th")?.previousElementSibling; c; c = c.previousElementSibling) {
      if (!shown(c)) continue;
      if (c.querySelector("input, select, textarea, button")) return "";
      const t = flat((c as HTMLElement).innerText);
      if (t) return t.replace(/\s*[:：]$/, "");
    }
    return "";
  };
  const nameOf = (e: Element) => {
    const f = e as HTMLInputElement, press = /^(submit|button|reset)$/.test(f.type ?? "") && e.tagName === "INPUT";
    const inside = /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) || f.isContentEditable ? "" : flat(f.innerText);
    return (flat(e.getAttribute("aria-label")) || textOf(e.getAttribute("aria-labelledby"), rootOf(e)) || labelOf(e) || (press ? flat(f.value) || "Submit" : "") || inside
      || flat(e.getAttribute("placeholder")) || flat(e.getAttribute("alt")) || flat(e.querySelector("img[alt], svg title")?.getAttribute("alt") ?? e.querySelector("svg title")?.textContent) || flat(e.getAttribute("title")) || cellBefore(e)).slice(0, 200);
  };
  const AROUND: Record<string, Around["role"]> = { TR: "row", DIALOG: "dialog", FORM: "form", FIELDSET: "group" };
  const kindOf = (e: Element): Around["role"] | null => { const r = flat(e.getAttribute("role")); return r === "alertdialog" ? "dialog" : ["dialog", "row", "menu", "form", "group"].includes(r) ? r as Around["role"] : r ? null : AROUND[e.tagName] ?? null; };
  const surroundings = (e: Element, depth = 0): Around[] => {
    const out: Around[] = [];
    for (let p = up(e); p && out.length < 8; p = up(p)) {
      const role = kindOf(p);
      if (!role) continue;
      const cells = role === "row" ? [...(p as HTMLTableRowElement).cells ?? p.querySelectorAll(":scope > [role=cell], :scope > [role=gridcell], :scope > [role=rowheader]")] : [];
      const name = role === "row" ? flat(cells.length ? cells.map(c => (c as HTMLElement).innerText).join(" ") : (p as HTMLElement).innerText)
        : flat(p.getAttribute("aria-label")) || textOf(p.getAttribute("aria-labelledby"), rootOf(p)) || flat((p.querySelector(role === "group" ? "legend" : role === "dialog" ? "h1, h2, h3, [role=heading]" : "never") as HTMLElement | null)?.innerText);
      out.push({ role, name: name.slice(0, 300) });
      if (role !== "menu" || depth) continue;
      // A menu may stand elsewhere in the page: what opened it says where it belongs.
      const id = p.id, root = rootOf(p), by = (id && root.querySelector(`[aria-controls~="${CSS.escape(id)}"], [aria-owns~="${CSS.escape(id)}"]`)) || (p.getAttribute("aria-labelledby") && root.getElementById(p.getAttribute("aria-labelledby")!.split(/\s+/)[0]))
        || ((l: Element[]) => l.length === 1 ? l[0] : null)([...root.querySelectorAll('[aria-haspopup][aria-expanded="true"]')]);
      if (!by || by.contains(p) || p.contains(by) || up(by)?.contains(p)) continue;
      const theirs = surroundings(by, 1);
      out.push(...theirs.length ? theirs : [{ role: "group" as const, name: nameOf(by) }]);
      break;
    }
    return out;
  };
  const optionText = (s: HTMLSelectElement) => flat([...s.selectedOptions].map(o => o.text).join(", "));
  const valueOf = (e: Element): string | null => {
    const f = e as HTMLInputElement;
    if (f.type === "password") return null;
    if (f.type === "file") return [...f.files ?? []].map(x => x.name).join(", ");
    if (f.type === "checkbox" || f.type === "radio") return String(f.checked);
    if (e.hasAttribute("aria-checked")) return String(e.getAttribute("aria-checked") === "true");
    if (e.tagName === "SELECT") return optionText(e as unknown as HTMLSelectElement);
    if (e.tagName === "INPUT" && !/^(submit|button|reset|image)$/.test(f.type) || e.tagName === "TEXTAREA") return f.value;
    return f.isContentEditable ? f.innerText : null;
  };
  const SELECTOR = 'a[href], button, summary, input:not([type=hidden]), select, textarea, h1, h2, h3, h4, [contenteditable=""], [contenteditable="true"], [role]';
  const all = (root: Document | ShadowRoot | Element, out: Element[] = []): Element[] => {
    for (const e of root.querySelectorAll("*")) { if (e.matches(SELECTOR)) out.push(e); if (e.shadowRoot) all(e.shadowRoot, out); }
    return out;
  };
  const QUIET = /^(presentation|none|generic|row|cell|gridcell|table|grid|rowgroup|list|listitem|document|main|region|navigation|banner|contentinfo|img|form|group|menu|separator)$/;
  /** For a file field that is not shown: its label, or the button beside it. */
  const helper = (e: Element): Element | null => {
    const l = [...(e as HTMLInputElement).labels ?? []].find(shown);
    if (l) return l;
    for (let p = e.parentElement, n = 0; p && n < 3; p = p.parentElement, n++) { const b = [...p.querySelectorAll("button, [role=button], label")].filter(shown); if (b.length === 1) return b[0]; if (b.length) return null; }
    return null;
  };

  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) addEventListener(type, e => {
    if (!armed || !e.isTrusted || Date.now() > armed.until) return;
    // Judged where it is pressed: a menu may close, or something may open, before it is let go.
    if (type === "pointerdown") armed.missed = !e.composedPath().some(x => armed!.of.includes(x as Element)) && !armed.of.some(x => { for (let q: Element | null = e.target as Element; q; q = up(q)) if (q === x) return true; return false; });
    if (armed.missed) { e.stopImmediatePropagation(); e.preventDefault(); }
  }, true);
  new MutationObserver(() => { changes++; woken?.(); }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  return g.__pkmJob = {
    see(limit: number) {
      seen = changes;
      const elements: JobElement[] = [];
      let more = false;
      for (const e of all(document)) {
        const f = e as HTMLInputElement, file = e.tagName === "INPUT" && f.type === "file", role = roleOf(e), aid = file && !shown(e) ? helper(e) : null;
        if (!(shown(e) || aid) || QUIET.test(role)) continue;
        if (elements.length >= limit) { more = true; break; }
        const around = surroundings(e), value = valueOf(e), box = f.type === "checkbox" || f.type === "radio" || e.hasAttribute("aria-checked");
        elements.push({ ref: refOf(e), role, name: nameOf(e) || (aid ? flat((aid as HTMLElement).innerText).slice(0, 200) : ""), ...(f.type === "password" ? { type: "password" } : file ? { files: [...f.files ?? []].map(x => x.name) } : box ? { checked: value === "true" } : value !== null ? { value: value.slice(0, 4000) } : {}),
          ...(f.disabled || e.getAttribute("aria-disabled") === "true" || e.matches(":disabled") ? { disabled: true } : {}), ...(around.length ? { in: around } : {}) });
      }
      const text = (document.body?.innerText ?? "").replace(/\n{2,}/g, "\n");
      return { url: location.href, title: document.title, elements, text: text.slice(0, 20_000), truncated: more || text.length > 20_000 };
    },
    values: (list: string[]) => list.map(ref => { const e = at(ref); return { ref, value: e ? valueOf(e) ?? "" : null }; }),
    /** Where to click it, or why not. */
    aim(ref: string): Aim | { why: string } {
      let e = at(ref);
      if (!e) return { why: "it is not in the page any more" };
      const f = e as HTMLInputElement, risk = classify(e), name = nameOf(e);
      if (f.disabled || e.matches(":disabled") || e.getAttribute("aria-disabled") === "true") return { why: "it is disabled" };
      // A box that is drawn by its label.
      if (!shown(e)) { const l = [...f.labels ?? []].find(shown); if (!l) return { why: "it is not visible" }; e = l; }
      const spot = () => { const r = [...e!.getClientRects()].find(r => r.width > 0 && r.height > 0) ?? e!.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
      let p = spot();
      if (p.x < 0 || p.y < 0 || p.x >= innerWidth || p.y >= innerHeight || !hits(e, p)) { e.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }); p = spot(); }
      if (!hits(e, p)) return { why: "something covers it" };
      return { ...p, name, risk };
    },
    /** For the click that comes now: should the page move under it, whatever else it falls on does not get it. */
    arm(ref: string) { const e = at(ref); if (e) armed = { of: [e, ...(e as HTMLInputElement).labels ?? []], missed: false, until: Date.now() + 5000 }; },
    /** Whether it fell on something else. */
    missed() { const m = !!armed?.missed; armed = null; return m; },
    /** Ready to be typed into: focused, with everything in it selected. `set`: done already (dates and the like). */
    ready(ref: string, text: string): { why?: string; set?: boolean } {
      const e = at(ref) as HTMLInputElement | null;
      if (!e) return { why: "it is not in the page any more" };
      if (e.disabled || e.readOnly || e.matches(":disabled")) return { why: "it cannot be changed" };
      if (!shown(e)) return { why: "it is not visible" };
      const field = e.tagName === "TEXTAREA" || e.tagName === "INPUT" && !/^(checkbox|radio|file|submit|button|image|reset|hidden)$/.test(e.type);
      if (!field && !e.isContentEditable) return { why: "it is not a field for text" };
      e.scrollIntoView({ block: "nearest", behavior: "instant" });
      e.focus();
      if (field && /^(date|time|datetime-local|month|week|color|range)$/.test(e.type)) {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        set.call(e, text);
        if (e.value !== text) return { why: `the field does not take “${text.slice(0, 60)}”` };
        e.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
        e.dispatchEvent(new Event("change", { bubbles: true }));
        return { set: true };
      }
      if (field) { try { e.setSelectionRange(0, e.value.length); } catch { /* number and mail fields */ } e.select(); }
      else getSelection()?.selectAllChildren(e);
      return {};
    },
    /** What was typed is final now, as when one goes on to the next field. */
    leave(ref: string) { (at(ref) as HTMLElement | null)?.blur(); },
    choose(ref: string, option: string): { why?: string } {
      const e = at(ref) as unknown as HTMLSelectElement | null;
      if (!e) return { why: "it is not in the page any more" };
      if (e.tagName !== "SELECT") return { why: "it is not a list of options" };
      if (e.disabled || e.matches(":disabled")) return { why: "it is disabled" };
      const want = flat(option), list = [...e.options].filter(o => !o.disabled), o = list.find(o => flat(o.text) === want) ?? list.find(o => flat(o.text).toLowerCase() === want.toLowerCase());
      if (!o) return { why: `there is no option “${want.slice(0, 60)}”` };
      if (e.multiple) for (const x of e.options) x.selected = x === o; else e.selectedIndex = o.index;
      e.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      e.dispatchEvent(new Event("change", { bubbles: true }));
      return {};
    },
    pressed: (key: "enter" | "space" | undefined) => { let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement; return classify(e, key ?? "enter"); },
    scroll(ref: string) { const e = at(ref); e?.scrollIntoView({ block: "center", behavior: "instant" }); return !!e; },
    file(ref: string) { const e = at(ref) as HTMLInputElement | null; return e?.tagName === "INPUT" && e.type === "file" && !e.disabled ? e : null; },
    files(ref: string) { return [...(at(ref) as HTMLInputElement | null)?.files ?? []].map(f => ({ name: f.name, size: f.size })); },
    changes: () => changes,
    /** Until the page changed since the last look, or `ms` passed. */
    moved: (ms: number) => changes !== seen ? true : new Promise<boolean>(done => { const t = setTimeout(() => { woken = null; done(false); }, ms); woken = () => { woken = null; clearTimeout(t); done(true); }; }),
  };

  /** Whether a click there is a click on it. */
  function hits(e: Element, p: { x: number; y: number }): boolean {
    let h = document.elementFromPoint(p.x, p.y);
    while (h?.shadowRoot) { const inner = h.shadowRoot.elementFromPoint(p.x, p.y); if (!inner || inner === h) break; h = inner; }
    for (let q: Element | null = h; q; q = up(q)) if (q === e) return true;
    return !!h && (e.contains(h) || e.tagName === "INPUT" && [...(e as HTMLInputElement).labels ?? []].some(l => l.contains(h)));
  }
}

/** The user's own clicks and keys in a job's tab (told from the job's by what the job sent). In a world of its own. */
export function userWatch() {
  const g = globalThis as any;
  if (g.__pkmWatch) return g.__pkmWatch;
  const kept: unknown[] = [];
  const say = (what: unknown) => { kept.push(what); if (kept.length > 50) kept.shift(); flush(); };
  const flush = () => { if (typeof g.pkmUser === "function") while (kept.length) g.pkmUser(JSON.stringify(kept.shift())); };
  addEventListener("pointerdown", e => { if (e.isTrusted) say({ x: e.clientX, y: e.clientY }); }, true);
  addEventListener("keydown", e => { if (e.isTrusted && !/^(Control|Shift|Alt|Meta|CapsLock)$/.test(e.key)) say({ key: e.key }); }, true);
  // A click into a frame of the page is not heard here, only that the focus went there.
  addEventListener("blur", () => setTimeout(() => { if (document.activeElement?.tagName === "IFRAME" && document.hasFocus()) say({ frame: true }); }, 0));
  return g.__pkmWatch = { flush };
}
