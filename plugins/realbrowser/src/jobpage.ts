/**
 * What a job of Desktop Control finds and touches in a page (job.ts). Runs in a world of its own: the page cannot see it, the
 * elements' numbers are not in the page, and nothing here is named by the page. Self-contained, like page.ts.
 */
import type { classifyElement, Classification } from "./page.js";

export interface Around { role: "dialog" | "row" | "menu" | "form" | "group"; name: string }
export interface JobElement { ref: string; role: string; name: string; value?: string; checked?: boolean; disabled?: boolean; files?: string[]; type?: string; in?: Around[];
  /** What the page itself calls the field. */
  field?: string;
  /** The words beside or above it. */
  near?: string;
  /** The how manyth of its role in its nearest dialog, form or row. */
  at?: number;
  /** A list or menu it opens is open. */
  open?: boolean;
  selected?: boolean;
  /** It stands inside this one, which has the same name: both are one thing. */
  inside?: string }
export interface Box { x: number; y: number; width: number; height: number }
export interface Aim { why?: string; x: number; y: number; name: string; risk: Classification }

export function jobPage(classify: typeof classifyElement) {
  const g = globalThis as any;
  if (g.__pkmJob) return g.__pkmJob;
  // Another document has other numbers: one from the page before never means something in this one.
  const doc = Math.random().toString(36).slice(2, 7), byRef = new Map<string, WeakRef<Element>>(), refs = new WeakMap<Element, string>();
  let armed: { of: Element[]; missed: boolean; until: number } | null = null, count = 0, changes = 0, seen = 0, woken: (() => void) | null = null, watching: AbortController | null = null;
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

  /** Without a role, but made to be clicked. */
  const plain = new WeakSet<Element>();
  /** Made of plain elements: what it shows is its value, not its name. */
  const custom = (e: Element) => !/^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) && /^(combobox|listbox|textbox|searchbox|spinbutton|slider)$/.test(flat(e.getAttribute("role")).split(" ")[0]);
  const FIELD = /^(INPUT|SELECT|TEXTAREA)$/;
  const roleOf = (e: Element) => {
    const given = flat(e.getAttribute("role")).split(" ")[0];
    if (given) return given;
    if (e.tagName === "INPUT") return ({ checkbox: "checkbox", radio: "radio", file: "file", submit: "button", button: "button", image: "button", reset: "button", search: "searchbox", range: "slider" } as Record<string, string>)[(e as HTMLInputElement).type] ?? "textbox";
    return ({ A: "link", BUTTON: "button", SUMMARY: "button", SELECT: "combobox", TEXTAREA: "textbox", H1: "heading", H2: "heading", H3: "heading", H4: "heading", DIALOG: "dialog", OPTION: "option" } as Record<string, string>)[e.tagName] ?? ((e as HTMLElement).isContentEditable ? "textbox" : plain.has(e) ? "clickable" : "generic");
  };
  /** Forms laid out as tables: the words of the cell to the left, "Task name:". */
  const cellBefore = (e: Element) => {
    if (!FIELD.test(e.tagName) && !custom(e)) return "";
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
    const inside = FIELD.test(e.tagName) || f.isContentEditable || custom(e) ? "" : flat(f.innerText);
    return (flat(e.getAttribute("aria-label")) || textOf(e.getAttribute("aria-labelledby"), rootOf(e)) || labelOf(e) || (press ? flat(f.value) || "Submit" : "") || inside
      || flat(e.getAttribute("placeholder")) || flat(e.getAttribute("alt")) || flat(e.querySelector("img[alt], svg title")?.getAttribute("alt") ?? e.querySelector("svg title")?.textContent) || flat(e.getAttribute("title")) || cellBefore(e)).slice(0, 200);
  };
  /** The words beside it, or above it. */
  const nearOf = (e: Element): string => {
    const beside = cellBefore(e);
    if (beside) return beside.slice(0, 120);
    const cell = e.closest("td"), head = cell && cell.closest("table")?.tHead?.rows[0]?.cells[cell.cellIndex];
    if (head && flat(head.innerText)) return flat(head.innerText).slice(0, 120);
    for (let p: Node = e, n = 0; n < 4 && p.parentNode && p !== document.body; p = p.parentNode, n++) {
      for (let s = p.previousSibling; s; s = s.previousSibling) {
        if (s.nodeType === 1 && ((s as Element).matches("input, select, textarea, button, script, style") || (s as Element).querySelector("input, select, textarea, button"))) return "";
        const t = s.nodeType === 3 ? flat((s as Text).data) : s.nodeType === 1 && shown(s as Element) ? flat((s as HTMLElement).innerText) : "";
        if (t) return t.replace(/\s*[:：]$/, "").slice(-120);
      }
    }
    return "";
  };
  const fieldOf = (e: Element) => [e.getAttribute("name"), e.id].map(flat).find(n => n && n.length <= 60 && !/\d{4}|[0-9a-f]{8}|[:\s{}]/i.test(n)) ?? "";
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
    if (f.isContentEditable) return f.innerText;
    if (!custom(e) || e.querySelector("input, select, textarea")) return null;
    return flat(e.getAttribute("aria-valuetext") ?? e.getAttribute("aria-valuenow") ?? (e.getAttribute("role") === "listbox" ? [...e.querySelectorAll('[role=option][aria-selected="true"]')].map(o => (o as HTMLElement).innerText).join(", ") : (e as HTMLElement).innerText));
  };
  const PRESSED = "a[href], button, summary, label, input, select, textarea, [onclick], [role=button], [role=link], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=tab], [role=checkbox], [role=radio], [role=switch], [role=combobox], [role=treeitem], [contenteditable]";
  /** Nothing says that it can be clicked but its own handler or the pointer over it; the outermost such element. */
  const looksPressed = (e: Element) => {
    if (e.hasAttribute("onclick")) return !up(e)?.closest(PRESSED);
    const p = up(e);
    return !!p && getComputedStyle(e).cursor === "pointer" && getComputedStyle(p).cursor !== "pointer" && !p.closest(PRESSED) && !e.matches("body, html, label, svg *");
  };
  const SELECTOR = 'a[href], button, summary, input:not([type=hidden]), select, textarea, h1, h2, h3, h4, [contenteditable=""], [contenteditable="true"], [role]';
  const all = (root: Document | ShadowRoot | Element, out: Element[] = []): Element[] => {
    for (const e of root.querySelectorAll("*")) { if (e.matches(SELECTOR)) out.push(e); else if (looksPressed(e)) { plain.add(e); out.push(e); } if (e.shadowRoot) all(e.shadowRoot, out); }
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
  /** What one element is, as `see` tells it. */
  const describe = (e: Element, aid: Element | null = null): JobElement => {
    const f = e as HTMLInputElement, role = roleOf(e), around = surroundings(e), value = valueOf(e), box = f.type === "checkbox" || f.type === "radio" || e.hasAttribute("aria-checked");
    const field = FIELD.test(e.tagName) || custom(e) ? fieldOf(e) : "", near = role === "heading" || role === "link" ? "" : nearOf(e);
    return { ref: refOf(e), role, name: nameOf(e) || (aid ? flat((aid as HTMLElement).innerText).slice(0, 200) : ""), ...(f.type === "password" ? { type: "password" } : e.tagName === "INPUT" && f.type === "file" ? { files: [...f.files ?? []].map(x => x.name) }
      : box ? { checked: value === "true" } : value !== null ? { value: value.slice(0, 5000) } : {}),
      ...(f.disabled || e.getAttribute("aria-disabled") === "true" || e.matches(":disabled") ? { disabled: true } : {}), ...(e.hasAttribute("aria-expanded") ? { open: e.getAttribute("aria-expanded") === "true" } : {}),
      ...(e.hasAttribute("aria-selected") ? { selected: e.getAttribute("aria-selected") === "true" } : {}), ...(field ? { field } : {}), ...(near ? { near } : {}), ...(around.length ? { in: around } : {}) };
  };
  const homeOf = (e: Element): Element => { for (let p = up(e); p; p = up(p)) if (/^(dialog|form|row)$/.test(kindOf(p) ?? "")) return p; return document.documentElement; };
  /** What is clicked for it, and where: a box that is drawn by its label is clicked there. */
  const target = (e: Element): Element | null => shown(e) ? e : [...(e as HTMLInputElement).labels ?? []].find(shown) ?? null;
  const spot = (e: Element) => { const r = [...e.getClientRects()].find(r => r.width > 0 && r.height > 0) ?? e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  return g.__pkmJob = {
    see(limit: number) {
      seen = changes;
      const elements: JobElement[] = [], listed = new Map<Element, JobElement>(), counts = new Map<Element, Record<string, number>>();
      let more = false;
      for (const e of all(document)) {
        const f = e as HTMLInputElement, role = roleOf(e), aid = e.tagName === "INPUT" && f.type === "file" && !shown(e) ? helper(e) : null;
        if (!(shown(e) || aid) || QUIET.test(role)) continue;
        if (elements.length >= limit) { more = true; break; }
        const one = describe(e, aid), home = homeOf(e), n = counts.get(home) ?? {};
        counts.set(home, n);
        one.at = n[role] = (n[role] ?? 0) + 1;
        for (let p = up(e); p && p !== home; p = up(p)) { const o = listed.get(p); if (o) { if (o.name === one.name && o.name) one.inside = o.ref; break; } }
        listed.set(e, one);
        elements.push(one);
      }
      const text = (document.body?.innerText ?? "").replace(/\n{2,}/g, "\n");
      return { url: location.href, title: document.title, elements, text: text.slice(0, 20_000), truncated: more || text.length > 20_000 };
    },
    refOf,
    /** The words of the page, for lines that are in no field. */
    text: () => flat(document.body?.innerText),
    /** Where they are now, for frames around them; with `come` in sight first. */
    places(list: string[], come: boolean) {
      const found = list.map(at).map(e => e && (target(e) ?? helper(e)));
      const box = (e: Element | null): Box | null => { const r = e?.getBoundingClientRect(); return r && r.width > 0 ? { x: r.left, y: r.top, width: r.width, height: r.height } : null; };
      if (come) {
        const inside = (e: Element) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; }, first = found.find(e => e && !inside(e));
        if (first) { first.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }); const start = found.find(Boolean)!; if (!inside(start)) start.scrollIntoView({ block: "start", behavior: "instant" }); }
      }
      return { boxes: found.map(box), view: { width: innerWidth, height: innerHeight } };
    },
    values: (list: string[]) => list.map(ref => { const e = at(ref); return { ref, value: e ? valueOf(e) ?? "" : null }; }),
    /** Where to click it, or why not. */
    aim(ref: string): Aim | { why: string } {
      const own = at(ref);
      if (!own) return { why: "it is not in the page any more" };
      const f = own as HTMLInputElement, risk = classify(own), name = nameOf(own), e = target(own);
      if (f.disabled || own.matches(":disabled") || own.getAttribute("aria-disabled") === "true") return { why: "it is disabled" };
      if (!e) return { why: "it is not visible" };
      let p = spot(e);
      if (p.x < 0 || p.y < 0 || p.x >= innerWidth || p.y >= innerHeight || !hits(e, p)) { e.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }); p = spot(e); }
      if (!hits(e, p)) return { why: "something covers it" };
      return { ...p, name, risk };
    },
    /** A click made in the page itself: a real mouse press would take the focus from the program the user works in. False: nothing was pressed. */
    tap(ref: string): boolean {
      const own = at(ref), e = own && target(own), p = e && spot(e);
      if (!e || !p || !hits(e, p)) return false;
      let on = document.elementFromPoint(p.x, p.y)!;
      for (let i; on.shadowRoot && (i = on.shadowRoot.elementFromPoint(p.x, p.y)) && i !== on; ) on = i;
      const say = (type: string, buttons: number, detail: number) => {
        const how = { bubbles: !type.endsWith("enter"), cancelable: true, composed: true, view: window, clientX: p.x, clientY: p.y, screenX: screenX + p.x, screenY: screenY + p.y, button: 0, buttons, detail };
        return on.dispatchEvent(type.startsWith("pointer") ? new PointerEvent(type, { ...how, detail: 0, pointerId: 1, pointerType: "mouse", isPrimary: true }) : new MouseEvent(type, how));
      };
      for (const type of ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"]) say(type, 0, 0);
      say("pointerdown", 1, 0);
      if (say("mousedown", 1, 1)) { let n: Element | null = on; while (n && !(n as HTMLElement).matches("a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]")) n = up(n); if (n) (n as HTMLElement).focus({ preventScroll: true }); else (document.activeElement as HTMLElement | null)?.blur?.(); }
      say("pointerup", 0, 0);
      say("mouseup", 0, 1);
      if (!on.isConnected) return false;
      say("click", 0, 1);
      return true;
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
    /** The user does a row himself: what he did, told by the elements. Never what is in a password field. */
    watch(on: boolean) {
      watching?.abort();
      watching = null;
      if (!on) return;
      const how = { capture: true, signal: (watching = new AbortController()).signal }, tell = (type: string, e: Element | null, more = {}) => { if (e && (e as HTMLInputElement).type !== "password") g.pkmUser?.(JSON.stringify({ did: { type, element: describe(e, null), ...more } })); };
      const PRESS = `${SELECTOR}, [onclick]`, pressed = (e: Event) => { for (let x = e.composedPath()[0] as Element | null; x; x = up(x)) if (x.nodeType === 1 && (x.matches(PRESS) && !QUIET.test(roleOf(x)) || looksPressed(x) && (plain.add(x), true))) return x; return null; };
      addEventListener("click", e => { const x = pressed(e); if (e.isTrusted && e.detail !== 0 && x && !(FIELD.test(x.tagName) && !/^(submit|button|image|reset)$/.test((x as HTMLInputElement).type)) && roleOf(x) !== "heading" && !x.matches("[contenteditable]")) tell("click", x); }, how);
      addEventListener("change", e => {
        const x = e.composedPath()[0] as HTMLInputElement;
        if (!e.isTrusted || !FIELD.test(x?.tagName ?? "")) return;
        tell(x.type === "checkbox" || x.type === "radio" ? "check" : x.type === "file" ? "upload" : x.tagName === "SELECT" ? "choose" : "fill", x, { value: valueOf(x) });
      }, how);
      addEventListener("keydown", e => { if (e.isTrusted && e.key === "Enter") tell("press", e.composedPath()[0] as Element, { value: "Enter" }); }, how);
    },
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
