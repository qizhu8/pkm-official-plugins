/**
 * What the user does in a page, step by step, and how each thing he touched is found again (record.ts, replay.ts). Runs in every
 * frame, in the world of its own that jobpage.ts is in: the page can neither see it nor change what it reads. Self-contained.
 *
 * What is secret never leaves the page: what is in a field for a password, a code or a card is not read, not even its length; a
 * page for signing in, for a code or for paying says only that it is one. Text that repeats such a value is told without it.
 */
import type { Around } from "./jobpage.js";
import type { classifyElement } from "./page.js";
import type { Mark, Step, Target } from "./recordmodel.js";

/** `pkm`: PKM's own page. What he presses there answers PKM, it is no step of his. */
export type Kind = "sign-in" | "code" | "payment" | "check" | "pkm";
export type Told =
  | { t: "marks"; marks: Mark[]; secret: boolean }
  | { t: "kind"; kind: Kind | null }
  | { t: "step"; id: string; from: number; to: number; do: Step["do"]; target?: Target; makes?: Step["makes"]; risk?: string; weak?: Step["weak"]; box?: [number, number, number, number]; /** The size of the page's part that shows. */ view?: [number, number]; marks: Mark[]; secret: boolean; /** This one only opened the dialog for the file. */ drop?: string }
  | { t: "more"; id: string; to: number; do?: Step["do"] }
  | { t: "user" };
export interface Found { ref: string | null; score: number; several: number; seen: string[] }

/** What jobpage.ts knows about elements. */
interface Parts {
  FIELD: RegExp; SELECTOR: string; QUIET: RegExp; plain: WeakSet<Element>; classify: typeof classifyElement;
  flat(t: string | null | undefined): string; up(e: Element): Element | null; shown(e: Element): boolean; custom(e: Element): boolean; looksPressed(e: Element): boolean;
  roleOf(e: Element): string; nameOf(e: Element): string; nearOf(e: Element): string; fieldOf(e: Element): string; surroundings(e: Element): Around[];
  all(root: Document | ShadowRoot): Element[]; target(e: Element): Element | null; refOf(e: Element): string; at(ref: string): Element | null;
}

export function trackPage() {
  const g = globalThis as any;
  if (g.__pkmTrack) return g.__pkmTrack;
  const { FIELD, SELECTOR, QUIET, flat, up, shown, custom, roleOf, nameOf, nearOf, fieldOf, surroundings, all, looksPressed, plain, target, refOf, at, classify } = g.__pkmJob.parts as Parts;
  const doc = Math.random().toString(36).slice(2, 8), kept: string[] = [];
  // Before PKM has said whether this is recorded, what happens waits here, in the page: a click can come before that word. A no throws it away.
  let on = true, told = false, count = 0, replaying = false;
  const flush = () => { if (told && typeof g.pkmTrack === "function") while (kept.length) g.pkmTrack(kept.shift()); };
  const say = (what: Told) => { kept.push(JSON.stringify(what)); if (kept.length > 200) kept.shift(); flush(); };
  /** On the computer's clock, when it happened and not when it was heard. */
  const when = (e: Event) => Math.round(Date.now() - Math.max(0, performance.now() - e.timeStamp));
  /** PKM's own things in the page: its bar, its label, its questions. */
  const ours = (e: Event) => e.composedPath().some(x => (x as Element).localName?.startsWith("pkm-") || (x as Element).hasAttribute?.("data-pkm-panel"));

  // ---- what is secret -----------------------------------------------------------------------------------------------------

  const PASSWORD = /pass\s?(word|wd|code|phrase)|\bpwd\b|secret|\b(access|auth|bearer|refresh|api)\s?token\b|\btoken\b(?!s)|(api|access|account|private|storage)\s?key|connection\s?string|\bsas\b|\bssn\b|\bpin\b|密码|口令|密钥|令牌/i;
  const CODE = /one.?time|\botp\b|\bmfa\b|\b2fa\b|\btotp\b|(verif\w*|security|auth\w*|confirmation) code|验证码|校验码/i;
  const CARD = /^cc-(number|csc|exp|name)|card\s?(number|no\b)|\bcvc\b|\bcvv\b|\bcsc\b|\biban\b|卡号|安全码/i;
  const TEXTS = /^(text|email|tel|number|search|url|)$/;
  /** Shown in plain now, a password all the same. */
  const was = new WeakSet<Element>(), held = new Map<Element, string>();
  const named = (e: Element) => flat([e.getAttribute("name"), e.id, e.getAttribute("autocomplete"), e.getAttribute("aria-label"), e.getAttribute("placeholder"), e.getAttribute("title"), nameOf(e), nearOf(e)].join(" ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " "));
  const secretField = (e: Element | null): boolean => {
    if (!e || !(FIELD.test(e.tagName) || (e as HTMLElement).isContentEditable)) return false;
    const f = e as HTMLInputElement;
    if (f.type === "password") { was.add(e); return true; }
    if (was.has(e)) return true;
    if (e.tagName === "SELECT" || !(TEXTS.test(f.type ?? "") || e.tagName === "TEXTAREA" || f.isContentEditable)) return false;
    const auto = e.getAttribute("autocomplete") ?? "", hides = (getComputedStyle(e) as any).webkitTextSecurity;
    if (/^(cc-|one-time-code|current-password|new-password)/.test(auto) || hides && hides !== "none") return true;
    // Six little boxes for a code.
    if (f.maxLength === 1 && e.parentElement && e.parentElement.parentElement!.querySelectorAll("input[maxlength='1']").length >= 4) return true;
    const n = named(e);
    return PASSWORD.test(n) || CODE.test(n) || CARD.test(n);
  };
  const deep = (selector: string, root: Document | ShadowRoot = document, out: Element[] = []): Element[] => {
    for (const e of root.querySelectorAll(selector)) out.push(e);
    for (const host of hosts(root)) deep(selector, host.shadowRoot!, out);
    return out;
  };
  const known = new WeakMap<Document | ShadowRoot, { at: number; list: Element[] }>();
  const hosts = (root: Document | ShadowRoot): Element[] => {
    const old = known.get(root);
    if (old && performance.now() - old.at < 400) return old.list;
    const list = [...root.querySelectorAll("*")].filter(e => e.shadowRoot);
    known.set(root, { at: performance.now(), list });
    return list;
  };
  const secrets = () => {
    for (const e of deep("input[type=password]")) { was.add(e); held.set(e, (e as HTMLInputElement).value); }
    for (const e of held.keys()) if (e.isConnected) held.set(e, (e as HTMLInputElement).value ?? ""); 
    return [...new Set(held.values())].filter(v => v.length > 2).sort((a, b) => b.length - a.length);
  };
  const clean = (t: string, hide = secrets()) => { for (const s of hide) if (t.includes(s)) t = t.split(s).join("••••"); return t; };
  const HOSTS = /^(login|log-in|signin|sign-in|logon|auth|oauth2?|sso|accounts|idp|adfs|sts|passport|device)\./i, PATHS = /\/(log-?in|sign-?in|logon|oauth2?|authorize|saml2?|mfa|2fa)(\/|$|\.)/i;
  const kindNow = (): Kind | null => {
    const fields = deep("input").filter(shown) as HTMLInputElement[], texts = fields.filter(e => TEXTS.test(e.type)), words = texts.map(named);
    if (document.querySelector("link[data-pkm-ui-kit], link[href$='pkm-ui/pkm-ui.css']")) return "pkm";
    if (HOSTS.test(location.hostname)) return "sign-in";
    if (texts.some((e, i) => CARD.test(e.getAttribute("autocomplete") ?? "") || CARD.test(words[i]))) return "payment";
    if (texts.some((e, i) => e.getAttribute("autocomplete") === "one-time-code" || CODE.test(words[i]) || e.maxLength === 1 && texts.filter(x => x.maxLength === 1).length >= 4)) return "code";
    if (deep(".g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey], iframe[src*='captcha'], iframe[src*='turnstile'], iframe[src*='arkose']").some(shown)) return "check";
    const secret = fields.filter(e => (e.type === "password" || was.has(e)) && e.getAttribute("autocomplete") !== "new-password");
    // A form that also has a password among many fields is no page for signing in; only that field is left out.
    if (secret.length && texts.filter(e => !was.has(e)).length <= 2 || PATHS.test(location.pathname) && (secret.length || texts.length)) return "sign-in";
    return texts.length && texts.length <= 2 && texts.some(e => e.getAttribute("autocomplete") === "username") ? "sign-in" : null;
  };
  let kind: Kind | null = null;
  const look = () => { const now = kindNow(); if (now !== kind) { kind = now; say({ t: "kind", kind }); } return kind; };

  // ---- what can be seen ---------------------------------------------------------------------------------------------------

  const MARKS: Array<[Mark["kind"], string]> = [["dialog", "dialog[open], [role=dialog], [role=alertdialog]"], ["heading", "h1, h2, h3, h4, [role=heading], legend, caption"], ["alert", "[role=alert], [role=status], [aria-live=polite], [aria-live=assertive]"],
    ["tab", '[role=tab][aria-selected="true"]'], ["panel", "[role=tabpanel], [role=complementary], [role=region], aside"], ["menu", "[role=menu], [role=listbox]"]];
  const marks = (): Mark[] => {
    const out: Mark[] = [], hide = secrets(), add = (kind: Mark["kind"], name: string) => { if (name && out.length < 400) out.push({ kind, name: clean(name, hide).slice(0, 160) }); };
    for (const [kind, selector] of MARKS) for (const e of deep(selector).slice(0, 80)) {
      if (!shown(e) || e.localName.startsWith("pkm-")) continue;
      const own = flat(e.getAttribute("aria-label")) || flat((e.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map(i => (e.getRootNode() as Document).getElementById(i)?.textContent).join(" "));
      add(kind, kind === "menu" ? own || "menu" : own || (/^(dialog|panel)$/.test(kind) ? flat((e.querySelector("h1, h2, h3, [role=heading], legend") as HTMLElement | null)?.innerText) : flat((e as HTMLElement).innerText)));
    }
    // Short lines of text that stand alone.
    let n = 0;
    const visit = (root: Document | ShadowRoot) => {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let t = walk.nextNode() as Text | null; t && n < 1500 && out.length < 400; t = walk.nextNode() as Text | null, n++) {
        const p = t.parentElement, words = flat(t.data);
        if (words.length < 2 || words.length > 80 || !p || /^(SCRIPT|STYLE|NOSCRIPT|OPTION|TEXTAREA|TITLE)$/.test(p.tagName) || !shown(p)) continue;
        add("text", words);
      }
      for (const h of hosts(root)) if (!h.localName.startsWith("pkm-")) visit(h.shadowRoot!);
    };
    visit(document);
    return out;
  };
  /** Whether a picture of the page would show something secret: then none is kept. */
  const secretShown = () => {
    if (deep("input, textarea").some(e => shown(e) && (e as HTMLInputElement).type !== "password" && !!(e as HTMLInputElement).value && secretField(e))) return true;
    const hide = secrets(), text = hide.length ? document.body?.innerText ?? "" : "";
    return hide.some(s => text.includes(s));
  };
  let last = "", soon: any = null;
  const report = () => { soon = null; if (!on) return; look(); const now = marks(), key = JSON.stringify(now); if (key !== last) { last = key; say({ t: "marks", marks: now, secret: secretShown() }); } };
  const later = () => { if (on && told) soon ??= setTimeout(report, 200); };
  new MutationObserver(l => {
    for (const m of l) if (m.type === "attributes" && m.attributeName === "type" && m.oldValue === "password") was.add(m.target as Element);
    for (const e of document.querySelectorAll("input[type=password]")) was.add(e);
    later();
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue: true, attributeFilter: ["type", "aria-selected", "open", "hidden", "class", "style", "aria-expanded"] });

  // ---- names --------------------------------------------------------------------------------------------------------------

  const TEST = ["data-testid", "data-test-id", "data-test", "data-automation-id", "data-automationid", "data-telemetryname", "data-cy", "data-qa"];
  /** Made by a program anew each time. */
  const made = (t: string) => !t || t.length > 80 || /\d{3,}|[0-9a-f]{8}|[:{}\s]/i.test(t);
  const testOf = (e: Element) => { for (const a of TEST) { const v = flat(e.getAttribute(a)); if (v && !made(v)) return v; } return ""; };
  const CELL = "td, th, [role=gridcell], [role=cell], [role=rowheader], [role=columnheader]", ROW = "tr, [role=row]";
  const near = (e: Element, selector: string): Element | null => { for (let p: Element | null = e; p; p = up(p)) if (p.matches(selector)) return p; return null; };
  const words = (e: Element) => flat((e as HTMLElement).innerText ?? e.textContent);
  const cellsOf = (row: Element) => { const c = [...row.querySelectorAll(CELL)].filter(shown); return c.length ? c : [...row.children].filter(shown); };
  const rowOf = (e: Element): Target["row"] => {
    const row = near(e, ROW);
    if (!row || near(row, "thead")) return undefined;
    const cells = cellsOf(row), own = cells.findIndex(c => c.contains(e) && words(c) && !e.matches("button, input, [role=button], [role=checkbox]")), i = own >= 0 ? own : cells.findIndex(c => /[\p{L}\p{N}]/u.test(words(c)) && !c.querySelector("input[type=checkbox], button")), key = i < 0 ? "" : words(cells[i]).slice(0, 120);
    if (!key) return undefined;
    const table = near(row, "table, [role=grid], [role=table], [role=treegrid]"), heads = table ? [...table.querySelectorAll("th, [role=columnheader]")].filter(shown) : [];
    const at = cells[i].getBoundingClientRect(), head = heads.find(h => { const r = h.getBoundingClientRect(); return Math.abs(r.left - at.left) < 12; }) ?? heads[i], column = head && head !== cells[i] ? words(head).replace(/[^\p{L}\p{N} _.-]/gu, "").trim().slice(0, 60) : "";
    return { key, ...(column ? { column } : {}), text: words(row).slice(0, 300) };
  };
  const scrolls = (e: Element) => e.scrollHeight > e.clientHeight + 20 && e.clientHeight > 40 && /auto|scroll|overlay/.test(getComputedStyle(e).overflowY);
  const listOf = (e: Element): Target["list"] => {
    const box = roleOf(e) === "option" ? near(e, "[role=listbox]") : null, by = box && !flat(box.getAttribute("aria-label")) ? deep('[aria-expanded="true"][aria-haspopup], [role=combobox][aria-expanded="true"]')[0] : null;
    if (box) return { role: "listbox", name: (flat(box.getAttribute("aria-label")) || (by ? nameOf(by) : "")).slice(0, 80), at: 0 };
    for (let p = up(e); p && p !== document.body && p !== document.documentElement; p = up(p)) if (scrolls(p)) { const n = near(p, "[aria-label], [aria-labelledby]") ?? p; return { role: roleOf(p), name: nameless(n) ? "" : flat(n.getAttribute("aria-label")).slice(0, 80), at: Math.round(100 * p.scrollTop / Math.max(1, p.scrollHeight - p.clientHeight)) / 100 }; }
    return undefined;
  };
  const nameless = (e: Element) => !flat(e.getAttribute("aria-label"));
  const LOOSE = /^(generic|cell|gridcell|row|rowheader|listitem|clickable|)$/;
  const PRESS = /^(button|link|menuitem|menuitemradio|menuitemcheckbox|tab|option|treeitem|clickable|generic|cell|gridcell|rowheader|listitem)$/;
  const describe = (e: Element): Target => {
    const field = FIELD.test(e.tagName) || custom(e) || (e as HTMLElement).isContentEditable, secret = secretField(e), hide = secrets(), row = rowOf(e), list = listOf(e), beside = nearOf(e), mine = fieldOf(e), test = testOf(e), hint = flat(e.getAttribute("placeholder"));
    const around = surroundings(e).filter(a => a.role !== "row" && a.name).slice(0, 3).map(a => ({ role: a.role, name: clean(a.name, hide).slice(0, 120) }));
    const t: Target = { role: roleOf(e), name: secret ? nameOf(e) : clean(nameOf(e), hide), tag: e.localName, ...(test ? { testid: test } : {}), ...(field && mine && !made(mine) ? { field: mine } : {}), ...(hint ? { placeholder: hint.slice(0, 80) } : {}),
      ...(beside ? { near: clean(beside, hide).slice(0, 80) } : {}), ...(around.length ? { in: around } : {}), ...(row ? { row: { ...row, key: clean(row.key, hide), text: clean(row.text, hide) } } : {}), ...(list ? { list } : {}), score: 0 };
    // Found again now by its names alone: that is what they are worth.
    const l = rate(t), own = l.find(x => x.e === e), top = own ? l.filter(x => x.n >= own.n - 4) : [];
    t.score = own?.n ?? 0;
    if (top.length > 1) { t.nth = top.map(x => x.e).sort((a, b) => a.compareDocumentPosition(b) & 4 ? -1 : 1).indexOf(e) + 1; t.of = top.length; }
    return t;
  };
  const plainly = (t: string) => flat(t).toLowerCase().replace(/\s*[(（[]\s*\d[\d,.+ ]*[)）\]]\s*$/, "").replace(/[\s….:：]+$/, "");
  /** How well two names fit: 1 the same, 0 not at all. */
  const fit = (want: string, is: string): number => want === is ? 1 : plainly(want) === plainly(is) && plainly(want) ? .95 : 0;
  /** Everything the names could mean, and how well. */
  const rate = (t: Target): Array<{ e: Element; n: number }> => {
    const pool = new Set<Element>(all(document)), out: Array<{ e: Element; n: number }> = [], want = t.name;
    if (LOOSE.test(t.role)) {
      for (const e of deep(`${CELL}, li, [role=listitem], [role=row]`)) pool.add(e);
      if (want) for (const e of deep("span, div, p, b, strong, small, em, label, dd, dt")) if (!e.querySelector("div, p, table, ul") && fit(want, words(e))) pool.add(e);
    }
    const press = PRESS.test(t.role);
    for (const e of pool) {
      const role = roleOf(e);
      if (role === t.role ? false : !(press && PRESS.test(role))) continue;
      const file = e.tagName === "INPUT" && (e as HTMLInputElement).type === "file";
      if (!shown(e) && !file && !target(e)) continue;
      const name = nameOf(e) || (LOOSE.test(role) ? words(e).slice(0, 200) : ""), test = testOf(e);
      let n = want ? 60 * fit(want, name) : name ? 0 : 20;
      if (t.testid) n += test === t.testid ? 40 : test ? -10 : 0;
      if (want && n < 40) continue;
      n += role === t.role ? 15 : 4;
      if (t.field) n += fieldOf(e) === t.field ? 20 : 0;
      if (t.placeholder) n += flat(e.getAttribute("placeholder")) === t.placeholder ? 10 : 0;
      if (t.near) n += fit(t.near, nearOf(e)) * 10;
      if (!want && n < 40) continue;
      if (t.row) {
        const row = near(e, ROW);
        if (!row) continue;
        const text = words(row);
        // Another row is another thing, however well the rest fits.
        if (!cellsOf(row).some(c => fit(t.row!.key, words(c))) ) continue;
        const theirs = new Set(text.split(" ")), mine = t.row.text.split(" ");
        n += 30 + 6 * mine.filter(x => theirs.has(x)).length / Math.max(1, mine.length);
      }
      const around = surroundings(e), dialog = (l: Array<{ role: string }> | undefined) => !!l?.some(a => a.role === "dialog");
      for (const a of t.in ?? []) if (around.some(x => x.role === a.role && fit(a.name, x.name))) n += 8;
      if (dialog(t.in) !== dialog(around)) n -= dialog(t.in) ? 25 : 12;
      out.push({ e, n });
    }
    // A link in a cell of the same name: one thing, not two.
    return out.filter(x => !out.some(y => y !== x && y.n >= x.n && x.e.contains(y.e) && !(y.n === x.n && roleOf(x.e) === t.role && roleOf(y.e) !== t.role))).sort((a, b) => b.n - a.n);
  };
  const find = (t: Target): Found => {
    const l = rate(t), top = l[0], good = top && top.n >= (t.score || 60) * .7 ? l.filter(x => x.n >= top.n - 4) : [];
    let one: Element | null = good.length === 1 ? good[0].e : null;
    if (good.length > 1 && t.of === good.length && t.nth) one = good.map(x => x.e).sort((a, b) => a.compareDocumentPosition(b) & 4 ? -1 : 1)[t.nth - 1];
    // What is called nearly so, for him to choose from.
    const seen = one ? [] : [...new Set(all(document).filter(e => shown(e) && (roleOf(e) === t.role || PRESS.test(t.role) && PRESS.test(roleOf(e)))).map(e => nameOf(e).slice(0, 80)).filter(Boolean))].map(n => ({ n, k: alike(n, t.name) })).filter(x => x.k > .25).sort((a, b) => b.k - a.k).slice(0, 5).map(x => clean(x.n));
    return { ref: one && refOf(one), score: top?.n ?? 0, several: good.length, seen };
  };
  const pairs = (t: string) => { const s = plainly(t), out = new Set<string>(); for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2)); return out; };
  const alike = (a: string, b: string) => { const x = pairs(a), y = pairs(b); let n = 0; for (const p of x) if (y.has(p)) n++; return x.size + y.size ? 2 * n / (x.size + y.size) : 0; };

  // ---- the user's steps ---------------------------------------------------------------------------------------------------

  const fieldFor = (e: Element | null): Element | null => { for (let p = e; p; p = up(p)) { if (FIELD.test(p.tagName)) return p; if ((p as HTMLElement).isContentEditable && !(p.parentElement as HTMLElement | null)?.isContentEditable) return p; } return null; };
  const isText = (e: Element) => e.tagName === "TEXTAREA" || (e as HTMLElement).isContentEditable || e.tagName === "INPUT" && TEXTS.test((e as HTMLInputElement).type) || (e as HTMLInputElement).type === "password";
  const isSet = (e: Element) => e.tagName === "INPUT" && /^(date|time|datetime-local|month|week|color|range)$/.test((e as HTMLInputElement).type);
  /** An editor keeps its text elsewhere than in the field that hears the keys. */
  const editor = (e: Element) => !!near(e, ".monaco-editor, .cm-editor, .CodeMirror, .ace_editor") || e.tagName === "TEXTAREA" && (r => r.width < 12 || r.height < 6)(e.getBoundingClientRect());
  /** What he pressed: the nearest thing made for it, else the cell or the words. */
  const pressed = (e: Event): Element | null => {
    const path = e.composedPath().filter(x => (x as Node).nodeType === 1) as Element[], first = path[0];
    for (let x: Element | null = first ?? null; x; x = up(x)) {
      if (x.localName === "label" && (x as HTMLLabelElement).control) return (x as HTMLLabelElement).control;
      if ((x.matches(SELECTOR) || x.matches("[onclick]")) && !QUIET.test(roleOf(x)) && !/^(heading|dialog|tabpanel|toolbar|complementary|search|application|log|status|alert|tablist|radiogroup|tree|listbox|article|presentation|figure|feed)$/.test(roleOf(x)) || looksPressed(x) && (plain.add(x), true)) return x;
    }
    const cell = first && near(first, `${CELL}, li`);
    if (cell && words(cell)) return cell;
    return first && first !== document.body && first !== document.documentElement && words(first) && words(first).length <= 120 ? first : null;
  };
  const checkedOf = (e: Element): boolean | null => (e as HTMLInputElement).type === "checkbox" || (e as HTMLInputElement).type === "radio" ? (e as HTMLInputElement).checked : e.hasAttribute("aria-checked") ? e.getAttribute("aria-checked") === "true" : null;
  const openOf = (e: Element): boolean | null => e.hasAttribute("aria-expanded") ? e.getAttribute("aria-expanded") === "true" : e.localName === "summary" ? (e.parentElement as HTMLDetailsElement).open : null;
  const boxOf = (e: Element): [number, number, number, number] => { const r = (target(e) ?? e).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round) as [number, number, number, number]; };
  type Draft = Omit<Extract<Told, { t: "step" }>, "t" | "id" | "marks" | "secret" | "to">;
  const tell = (d: Draft, to: number): string => { const id = `${doc}${++count}`; say({ t: "step", id, ...d, to, marks: marks(), secret: secretShown() }); return id; };
  const draft = (e: Element, from: number, what: Step["do"]): Draft => {
    const t = describe(e), risk = classify(e), was = checkedOf(e), press = what.tool === "act" && what.action.type === "click";
    return { from, do: what, target: t, box: boxOf(e), view: [innerWidth, innerHeight], ...(press && was !== null ? { makes: { checked: (e as HTMLInputElement).type === "radio" || roleOf(e) === "radio" || !was } } : press && openOf(e) !== null ? { makes: { open: !openOf(e) } } : {}), ...(press && (risk.risky || risk.signs) ? { risk: risk.kind ?? "submit" } : {}), ...(!t.name && !t.testid && !t.field && !t.near ? { weak: "nameless" as const } : t.of && t.of > 1 ? { weak: "several" as const } : {}) };
  };
  let down: { x: number; y: number; e: Element; d: Draft; marks: Mark[]; secret: boolean } | null = null, before: { id: string; e: Element; at: number; x: number; y: number } | null = null;
  let typing: { id: string; e: Element; text: string; editor: boolean } | null = null;
  const stopTyping = () => { typing = null; };
  const live = (e: Event) => on && !replaying && e.isTrusted && !ours(e) && !look();
  const mods = (e: MouseEvent | KeyboardEvent) => [e.ctrlKey && "CTRL", e.altKey && "ALT", e.shiftKey && "SHIFT", e.metaKey && "META"].filter(Boolean) as string[];
  const act = (type: "click" | "double_click" | "right_click", more: Record<string, unknown> = {}): Step["do"] => ({ tool: "act", action: { type, ...more } }) as Step["do"];

  addEventListener("pointerdown", e => {
    if (replaying && e.isTrusted && !ours(e) && !expecting()) say({ t: "user" });
    down = null;
    if (!live(e)) return;
    stopTyping();
    const x = pressed(e);
    if (!x) return;
    const field = fieldFor(x), menu = field && (field.getAttribute("role") === "combobox" || field.hasAttribute("aria-haspopup") || (field as HTMLInputElement).readOnly);
    // Into a field: what is entered there says it. A list and a file have their own word.
    if (e.button === 0 && field && (field.tagName === "SELECT" || (field as HTMLInputElement).type === "file" || isSet(field) || (isText(field) && !menu))) return;
    const keys = mods(e), type = e.button === 2 ? "right_click" : "click";
    down = { x: e.clientX, y: e.clientY, e: x, d: draft(x, when(e), act(type, { ...(e.button === 1 ? { button: "middle" } : {}), ...(keys.length ? { modifiers: keys } : {}) })), marks: marks(), secret: secretShown() };
  }, true);
  addEventListener("pointerup", e => {
    const d = down;
    down = null;
    if (!d || !e.isTrusted || !on || ours(e)) return;
    const to = when(e);
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) {
      // Drawn somewhere: a thing that is made for it, not words that were marked.
      if (near(d.e, '[draggable="true"], [role=slider], [role=separator]')) { const id = `${doc}${++count}`; say({ t: "step", id, ...d.d, weak: "drag", to, marks: d.marks, secret: d.secret }); }
      return;
    }
    // The second press of a double click: said by the browser itself, right after.
    if (before && before.e === d.e && to - before.at < 600 && Math.hypot(before.x - e.clientX, before.y - e.clientY) < 6 && e.button === 0) return;
    const id = `${doc}${++count}`;
    say({ t: "step", id, ...d.d, to, marks: d.marks, secret: d.secret });
    before = { id, e: d.e, at: to, x: e.clientX, y: e.clientY };
  }, true);
  addEventListener("dblclick", e => { if (live(e) && before && when(e) - before.at < 800) { say({ t: "more", id: before.id, to: when(e), do: act("double_click") }); before = null; } }, true);

  const typed = (e: Event, x: Element, text: string | undefined, how: { editor?: boolean } = {}) => {
    const secret = secretField(x), at = when(e), what = (): Step["do"] => ({ tool: "act", action: secret ? { type: "type", secret: true } : { type: "type", text: clean(typing!.text), ...(typing!.editor ? { editor: true as const } : {}) } });
    if (secret) held.set(x, (x as HTMLInputElement).value ?? "");
    if (!typing || typing.e !== x) {
      typing = { id: "", e: x, text: text ?? "", editor: !!how.editor };
      typing.id = tell(draft(x, at, what()), at);
      return;
    }
    if (text !== undefined) typing.text = text;
    say({ t: "more", id: typing.id, to: at, do: what() });
  };
  addEventListener("input", e => {
    if (!live(e)) return;
    const x = fieldFor(e.composedPath()[0] as Element), f = x as HTMLInputElement | null, i = e as InputEvent;
    if (!x || !f) return;
    if (x.tagName === "SELECT") { stopTyping(); const s = x as unknown as HTMLSelectElement, option = flat([...s.selectedOptions].map(o => o.text).join(", ")); tell(draft(x, when(e), { tool: "act", action: { type: "choose", option } }), when(e)); return; }
    if (!isText(x) && !isSet(x)) return;
    if (!editor(x) || secretField(x)) { typed(e, x, secretField(x) ? undefined : f.isContentEditable ? f.innerText.replace(/\n$/, "") : f.value); return; }
    const old = typing?.e === x ? typing.text : "", data = i.data ?? "";
    typed(e, x, /^delete.*Backward/.test(i.inputType) ? old.slice(0, -1) : /Paragraph|LineBreak/.test(i.inputType) ? `${old}\n` : i.inputType === "insertFromPaste" ? old + pasted : old + data, { editor: true });
  }, true);
  // The dialog for a file: what opened it is no step of its own.
  let opener: string | null = null;
  addEventListener("click", e => { const x = e.composedPath()[0] as HTMLInputElement; if (on && x?.tagName === "INPUT" && x.type === "file") opener = before && Date.now() - before.at < 1500 ? before.id : null; }, true);
  let pasted = "";
  addEventListener("paste", e => { pasted = (e as ClipboardEvent).clipboardData?.getData("text/plain") ?? ""; const x = e.composedPath()[0] as Element; if (live(e) && x?.matches?.(".native-edit-context")) typed(e, x, (typing?.e === x ? typing.text : "") + pasted, { editor: true }); }, true);
  addEventListener("change", e => {
    if (!live(e)) return;
    const x = e.composedPath()[0] as HTMLInputElement;
    if (x?.tagName !== "INPUT") return;
    if (x.type === "file") { stopTyping(); if (x.files?.length) tell({ ...draft(x, when(e), { tool: "upload", files: [...x.files].map(f => f.name) }), ...(opener ? { drop: opener } : {}) }, when(e)); opener = null; }
    // Fields that put what was typed into their own form when one leaves them.
    else if (typing?.e === x && isText(x) && !secretField(x) && !typing.editor && x.value !== typing.text) typed(e, x, x.value);
  }, true);
  const NAMES: Record<string, string> = { " ": "SPACE", ArrowUp: "UP", ArrowDown: "DOWN", ArrowLeft: "LEFT", ArrowRight: "RIGHT" };
  addEventListener("keydown", e => {
    if (replaying && e.isTrusted && !ours(e) && !expecting() && !/^(Control|Shift|Alt|Meta|CapsLock)$/.test(e.key)) say({ t: "user" });
    if (!live(e) || /^(Control|Shift|Alt|Meta|CapsLock|Dead|Process|Unidentified|Tab)$/.test(e.key) || e.isComposing || e.repeat) return;
    const x = e.composedPath()[0] as Element | null, field = x && fieldFor(x), keys = mods(e), combo = keys.some(k => k !== "SHIFT"), at = when(e), print = e.key.length === 1;
    if (x?.matches?.(".native-edit-context") && !combo) { const old = typing?.e === x ? typing.text : ""; typed(e, x, print ? old + e.key : e.key === "Enter" ? `${old}\n` : e.key === "Backspace" ? old.slice(0, -1) : old, { editor: true }); return; }
    const press = (key = NAMES[e.key] ?? (print ? e.key.toUpperCase() : e.key.toUpperCase())) => { stopTyping(); const on = field ?? (x && x !== document.body && x !== document.documentElement ? x : null), what: Step["do"] = { tool: "act", action: { type: "keypress", keys: [...keys, key] } }, risk = e.key === "Enter" && x ? classify(x, "enter") : null;
      tell(on ? { ...draft(on, at, what), ...(risk?.risky || risk?.signs ? { risk: risk.kind ?? "submit" } : {}) } : { from: at, do: what }, at); };
    if (e.ctrlKey && e.altKey && print) return;
    if (combo) { if (!/^[acvxzyf]$/i.test(e.key) || /^a$/i.test(e.key) && field && editor(field)) if (!secretField(field)) press(); return; }
    if (e.key === "Enter" || e.key === " ") {
      const active = x?.getAttribute("aria-activedescendant"), chosen = active ? (x!.getRootNode() as Document).getElementById(active) : null;
      // The entry that is marked is what he chooses, however he came to it.
      if (e.key === "Enter" && chosen && shown(chosen)) { stopTyping(); tell(draft(chosen, at, act("click")), at); return; }
      if (field && isText(field)) { if (e.key === "Enter" && field.tagName !== "TEXTAREA" && !(field as HTMLElement).isContentEditable) press(); return; }
      const on = x && pressed(e);
      if (on && on.tagName !== "SELECT") { stopTyping(); tell(draft(on, at, act("click")), at); }
      return;
    }
    if (e.key === "Escape" || /^F\d+$/.test(e.key) || e.key === "Delete" && !field) press();
    else if (print && !field && x && !near(x, "[role=listbox], [role=menu], [role=tree], [role=combobox]")) press();
  }, true);
  addEventListener("focusin", e => { const x = e.composedPath()[0] as HTMLInputElement; if (x?.type === "password") was.add(x); }, true);

  // ---- repeating ----------------------------------------------------------------------------------------------------------

  let until = 0, hover: { path: Element[]; x: number; y: number } | null = null;
  const expecting = () => Date.now() < until;
  addEventListener("pointermove", e => { if (replaying) hover = { path: e.composedPath().filter(x => (x as Node).nodeType === 1) as Element[], x: e.clientX, y: e.clientY }; }, true);
  const lists = (t: Target): Element[] => {
    const l = deep("*").filter(e => shown(e) && scrolls(e)), size = (e: Element) => e.clientWidth * e.clientHeight, same = (e: Element) => t.list ? (roleOf(e) === t.list.role ? 1 : 0) + (t.list.name && flat(near(e, "[aria-label]")?.getAttribute("aria-label")) === t.list.name ? 2 : 0) : 0;
    return l.sort((a, b) => same(b) - same(a) || size(b) - size(a)).slice(0, 4);
  };
  return g.__pkmTrack = {
    doc, flush,
    record(now: boolean) {
      const first = !told;
      if (told && on === now) return;
      told = true; on = now;
      if (!now) { kept.length = 0; last = ""; typing = null; down = null; before = null; return; }
      flush();
      if (!first) kind = null;
      if (!look()) say({ t: "kind", kind: null });
      last = ""; report();
    },
    /** What can be seen now, and whether it is a page for the user alone. */
    /** Whether something to press lies there. */
    takes: (l: number[][]) => l.map(([x, y, w, h]) => { for (let i = 0; i <= 6; i++) for (const dy of [2, h / 2, h - 2]) { const px = x + 2 + (w - 4) * i / 6, py = y + dy; let e = px >= 0 && py >= 0 && px < innerWidth && py < innerHeight ? document.elementFromPoint(px, py) : null; while (e?.shadowRoot) { const q = e.shadowRoot.elementFromPoint(px, py); if (!q || q === e) break; e = q; } for (let q = e; q; q = up(q)) if (q !== document.body && q !== document.documentElement && (q.matches("a[href], button, input, select, textarea, label, summary, [role=button], [role=link], [role=menuitem], [role=tab], [role=checkbox], [role=option], [role=treeitem], [onclick], [contenteditable]") || looksPressed(q))) return true; } return false; }),
    now: () => ({ marks: marks(), kind: kindNow(), secret: secretShown(), title: document.title }),
    kind: kindNow,
    /** What things here are called, for his words about them: what can be used first, then what stands alone. Nothing on a page for the user alone. */
    names() {
      if (kindNow()) return [];
      const hide = secrets(), out = new Set<string>(), add = (t: string) => { if (t && t.length <= 60 && out.size < 500) out.add(clean(t, hide)); };
      for (const e of all(document)) if (shown(e) && !secretField(e)) add(nameOf(e));
      for (const m of marks()) add(m.name);
      return [...out];
    },
    replay(now: boolean) { if (!told) { told = true; on = false; kept.length = 0; } replaying = now; },
    /** What comes next is PKM's own, for so long. */
    mine(ms: number) { until = Date.now() + ms; },
    find,
    /** Whether the pointer is on it, and where the page saw it. */
    over(ref: string) { const e = at(ref), h = hover; return { on: !!e && !!h && h.path.some(x => x === e || [...(e as HTMLInputElement).labels ?? []].includes(x as HTMLLabelElement)), x: h?.x ?? null, y: h?.y ?? null }; },
    away() { hover = null; },
    lists: (t: Target) => lists(t).map(refOf),
    /** On through a list: from its start, or by the better part of what is seen. False: this was the end. */
    roll(ref: string, start: boolean) { const e = at(ref); if (!e) return false; const old = e.scrollTop; e.scrollTop = start ? 0 : old + e.clientHeight * .75; return start || e.scrollTop > old + 1; },
    state: (ref: string) => { const e = at(ref); return { checked: e && checkedOf(e), open: e && openOf(e) }; },
    secretAt: (ref: string) => secretField(at(ref)),
    editorAt: (ref: string) => { const e = at(ref); return !!e && editor(e); },
    empty: (ref: string) => !(at(ref) as HTMLInputElement | null)?.value,
    element: (ref: string) => at(ref),
    describe: (ref: string) => { const e = at(ref); return e && describe(e); },
  };
}
