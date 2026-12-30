/**
 * Functions evaluated inside the page (via `Runtime.callFunctionOn` / `Runtime.evaluate`). They must be
 * self-contained: no closures over module scope.
 */

/**
 * Pages leave parts out of sight undrawn (`content-visibility: auto`), and their words then read as if there were none. Draws
 * them for the moment of reading; what it returns puts everything back, the scroll position too, before anything is painted.
 */
export function drawn(): () => void {
  const undone: Array<() => void> = [], x = scrollX, y = scrollY;
  let roots: ParentNode[] = [document];
  // Layer by layer, and all looked at before any is changed: else the page would be laid out again for each.
  while (roots.length) {
    const left: HTMLElement[] = [];
    const visit = (root: ParentNode) => {
      for (const e of root.children as HTMLCollectionOf<HTMLElement>) {
        if (e.style && (getComputedStyle(e) as any).contentVisibility === "auto") { left.push(e); continue; }
        if (e.shadowRoot) visit(e.shadowRoot);
        if (e.firstElementChild) visit(e);
      }
    };
    for (const r of roots) { if ((r as Element).shadowRoot) visit((r as Element).shadowRoot!); visit(r); }
    for (const e of left) {
      const own = e.hasAttribute("style"), was = e.style.getPropertyValue("content-visibility"), how = e.style.getPropertyPriority("content-visibility");
      undone.push(() => { e.style.removeProperty("content-visibility"); if (was) e.style.setProperty("content-visibility", was, how); if (!own) e.removeAttribute("style"); });
      e.style.setProperty("content-visibility", "visible", "important");
    }
    roots = left;
  }
  return () => { if (!undone.length) return; for (const undo of undone) undo(); if (scrollX !== x || scrollY !== y) scrollTo({ left: x, top: y, behavior: "instant" }); };
}

/** The source of a call that reads the page's words with all of them drawn. `fn` answers at once, without waiting. */
export const reading = (fn: (...args: any[]) => unknown, ...args: unknown[]) => `(() => { const undo = (${drawn.toString()})(); try { return (${fn.toString()})(...${JSON.stringify(args)}); } finally { undo(); } })()`;

/** Takeover triggers on the current page: captcha, payment, mfa, login (in that order of precedence). */
export function detectPage(): { kind: string; evidence: string } | null {
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const text = (document.body?.innerText ?? "").slice(0, 20000).toLowerCase();
  const fields = [...document.querySelectorAll("input, iframe")].filter(visible) as Array<HTMLInputElement & HTMLIFrameElement>;
  const inputs = fields.filter(e => e.tagName === "INPUT");
  const describe = (e: Element) => ["name", "id", "autocomplete", "aria-label", "placeholder"].map(a => e.getAttribute(a) ?? "").join(" ").toLowerCase();
  const frame = fields.find(e => e.tagName === "IFRAME" && /recaptcha|hcaptcha|turnstile|captcha|arkose|funcaptcha/.test(e.src || ""));
  if (frame || document.querySelector(".g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey]") || /\bcaptcha\b|i'm not a robot|verify you are human/.test(text))
    return { kind: "captcha", evidence: frame ? `iframe ${frame.src.slice(0, 120)}` : "captcha marker" };
  const card = inputs.find(e => /^cc-(number|csc|exp)/.test(e.getAttribute("autocomplete") ?? "") || /card.?number|cardnumber|\bcvc\b|\bcvv\b|security.?code/.test(describe(e)));
  if (card) return { kind: "payment", evidence: `input ${describe(card).trim().slice(0, 80)}` };
  const otp = inputs.find(e => e.getAttribute("autocomplete") === "one-time-code" || /\b(otp|mfa|2fa|totp|one.?time|verification.?code|passcode)\b/.test(describe(e)));
  if (otp || (/verification code|authenticator app|two-factor|2-step|one-time (pass)?code/.test(text) && inputs.some(e => /^(text|tel|number)$/.test(e.type))))
    return { kind: "mfa", evidence: otp ? `input ${describe(otp).trim().slice(0, 80)}` : "verification text" };
  const password = inputs.find(e => e.type === "password");
  if (password) return { kind: "login", evidence: `password input ${describe(password).trim().slice(0, 80)}` };
  return null;
}

export interface Classification {
  found: boolean;
  risky: boolean;
  kind?: string;
  label?: string;
  url?: string;
  form?: { action: string; method: string; fields: Array<{ name: string; type: string; value: string }> } | null;
  editable?: boolean;
  password?: boolean;
  /** Sends a form with a password in it: a sign-in for `act`, which leaves such pages to the user. Elsewhere it submits like any other. */
  signs?: true;
  host?: string;
}

/**
 * What a click at a point (or on a selector, or Enter in the focused field) would do: submit/send/purchase/delete-like
 * actions are risky and need the user's confirmation. Login forms and search boxes are not (login is takeover's).
 */
export function classifyElement(el: Element | null, key?: "enter" | "space"): Classification {
  if (!el || el === document.body && key) return { found: !!el, risky: false, host: location.hostname };
  // Enter or Space on a button presses it; Space in a field, or on something else, does nothing of the kind.
  const presses = !!key && !!el.closest("button, input[type=submit], input[type=image], input[type=button], a[href], [role=button], [role=link], [role=menuitem]");
  if (key === "space" && !presses) return { found: true, risky: false, host: location.hostname };
  const target = { focus: !!key && !presses };
  const input = el as HTMLInputElement;
  const editable = (el as HTMLElement).isContentEditable || (el.tagName === "INPUT" && !/^(button|submit|image|checkbox|radio|file|reset)$/.test(input.type)) || el.tagName === "TEXTAREA";
  const base = { found: true, editable, password: el.tagName === "INPUT" && input.type === "password", host: location.hostname };
  const control = (target.focus ? el : el.closest("button, input[type=submit], input[type=image], input[type=button], a[href], [role=button], [role=link]") ?? el) as HTMLButtonElement;
  const form = (control.form ?? control.closest("form")) as HTMLFormElement | null;
  // Not drawn yet (out of sight): its words all the same.
  const label = ((control as HTMLElement).innerText || control.textContent?.trim() || control.value || control.getAttribute("aria-label") || control.title || "").trim().replace(/\s+/g, " ").slice(0, 120);
  const submits = target.focus
    ? !!form && control.tagName === "INPUT" && editable
    : !!form && ((control.type as string) === "submit" || (control.type as string) === "image" || (control.tagName === "BUTTON" && (control.getAttribute("type") ?? "submit") === "submit"));
  const words: Array<[RegExp, string]> = [[/\b(pay|purchase|buy|order|checkout|place order|subscribe)\b/i, "purchase"], [/\b(send|post|publish|reply|share)\b/i, "send"],
    [/\b(delete|remove|erase)\b/i, "delete"], [/\b(submit|confirm|transfer|apply)\b/i, "submit"]];
  let kind: string | undefined = target.focus ? undefined : words.find(([re]) => re.test(label))?.[1];
  const login = !!form?.querySelector("input[type=password]");
  // A search asks and changes nothing: marked as one, or a plain form whose button says so, or that only puts a query into the address.
  const go = target.focus ? form?.querySelector<HTMLButtonElement>("button:not([type=button]):not([type=reset]), input[type=submit], input[type=image]") : control;
  const says = (go?.innerText || go?.textContent || go?.value || go?.getAttribute("aria-label") || go?.title || "").trim().replace(/\s+/g, " ");
  const plain = !!form && !form.querySelector("textarea, [contenteditable], input[type=password], input[type=file], input[type=email], input[type=tel], [autocomplete^=cc-]"), boxes = plain ? [...form.querySelectorAll("input")].filter(i => /^(text|search)$/.test(i.type)) : [];
  const search = !!form && (form.getAttribute("role") === "search" || !!form.querySelector("input[type=search]")
    || boxes.length > 0 && says.length < 30 && /^(?:(?:search|find|look ?up|suchen?|finden|rechercher|buscar|cerca|pesquisar|zoeken|sök|szukaj|поиск|найти)(?!\p{L})|搜|查找|查询|查詢|検索|검색)/iu.test(says)
    || boxes.length === 1 && form.method === "get" && /^(q|query|search|s|keywords?|suche)$/i.test(boxes[0].name));
  if (!kind && submits && !login && !search) kind = "submit";
  if (kind === "submit" && form?.querySelector("[autocomplete^=cc-]")) kind = "purchase";
  if (!kind && !(submits && login)) return { ...base, risky: false, label };
  const fields = form ? [...form.elements].filter(e => (e as HTMLInputElement).name && (e as HTMLInputElement).type !== "hidden").slice(0, 30).map(e => {
    const f = e as HTMLInputElement;
    return { name: f.name, type: f.type, value: f.type === "password" ? "••••" : String(f.value ?? "").slice(0, 200) };
  }) : [];
  return { ...base, ...(kind ? { risky: true, kind } : { risky: false, signs: true as const }), label, url: location.href, form: form ? { action: form.action, method: (form.method || "get").toLowerCase(), fields } : null };
}

/** What would be lost, or disturbed, when somebody else worked in this page: fields that are not as the page came, and what plays. */
export function pageWork(): { active: boolean; filled: string[]; typing: boolean; playing: boolean } {
  const filled: string[] = [];
  for (const [n, e] of document.querySelectorAll('input:not([type=hidden]), select, textarea, [contenteditable=""], [contenteditable="true"]').entries()) {
    const f = e as HTMLInputElement, s = e as unknown as HTMLSelectElement;
    const dirty = e.tagName === "SELECT" ? [...s.options].some(o => o.defaultSelected) ? [...s.options].some(o => o.selected !== o.defaultSelected) : !s.multiple && s.selectedIndex > 0
      : f.type === "checkbox" || f.type === "radio" ? f.checked !== f.defaultChecked : f.type === "file" ? !!f.files?.length : "defaultValue" in e ? f.value !== f.defaultValue : false;
    if (dirty) filled.push(`${n} ${f.type === "checkbox" || f.type === "radio" ? f.checked : f.type === "password" ? "" : f.value}`);
  }
  const at = document.activeElement as HTMLInputElement | null, media = [...document.querySelectorAll("video, audio")] as HTMLMediaElement[];
  return { active: (navigator as any).userActivation?.hasBeenActive !== false, filled, typing: !!at && (at.isContentEditable ? !!at.innerText.trim() : /^(INPUT|TEXTAREA)$/.test(at.tagName) && !/^(checkbox|radio|button|submit|file|hidden|reset|image)$/.test(at.type) && !!at.value && at.value !== at.defaultValue),
    playing: media.some(m => !m.paused && !m.ended && m.readyState > 2 && (!!m.srcObject || !m.muted)) };
}

/** Center of an element (scrolled into view), in CSS pixels of the viewport. */
export function locate(selector: string): { x: number; y: number; width: number; height: number } | null {
  const el = document.querySelector(selector);
  if (!el) return null;
  el.scrollIntoView({ block: "center", inline: "center" });
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), width: Math.round(r.width), height: Math.round(r.height) };
}

/** An entry of a menu or list, by its words. `deletes`: a list may act as soon as something is chosen, so nothing is yet; `agreed` chooses it. */
export function menuOption(selector: string, words: string, agreed: boolean): { chosen: true } | { deletes: string } | { x: number; y: number; selector: string } | { select: true; options: string[] } | { several: number } | null {
  const flat = (t: string | null | undefined) => (t ?? "").replace(/\s+/g, " ").trim(), want = flat(words).toLowerCase(), opener = document.querySelector(selector);
  if (!opener) throw new Error(`no element matches ${selector}`);
  if (opener.tagName === "SELECT") {
    const s = opener as HTMLSelectElement, list = [...s.options].filter(o => !o.disabled && !(o.parentElement as HTMLOptGroupElement).disabled), o = list.find(x => flat(x.text).toLowerCase() === want) ?? list.find(x => x.value === words);
    if (s.matches(":disabled")) throw new Error("the list is disabled");
    if (!o) return { select: true, options: list.slice(0, 50).map(x => flat(x.text)) };
    if (!agreed && /\b(delete|remove|erase)\b/i.test(o.text)) return { deletes: flat(o.text) };
    if (s.multiple) for (const x of s.options) x.selected = x === o; else s.selectedIndex = o.index;
    s.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    s.dispatchEvent(new Event("change", { bubbles: true }));
    return { chosen: true };
  }
  const shown = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  const own = [opener.getAttribute("aria-controls"), opener.getAttribute("aria-owns")].flatMap(i => i?.split(/\s+/) ?? []).map(i => document.getElementById(i)).filter(e => e && shown(e)) as Element[];
  const inside = (root: ParentNode) => [...root.querySelectorAll("[role=option], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=treeitem], [role=menu] :is(li, a, button), [role=listbox] li")]
    .filter(e => shown(e) && !e.contains(opener) && !opener.contains(e) && e.getAttribute("aria-disabled") !== "true" && !e.matches(":disabled") && (flat((e as HTMLElement).innerText).toLowerCase() === want || flat(e.getAttribute("aria-label")).toLowerCase() === want))
    .filter((e, _, l) => !l.some(x => x !== e && e.contains(x)));
  const mine = own.flatMap(inside), found = mine.length ? mine : inside(document);
  if (found.length > 1) return { several: found.length };
  const e = found[0];
  if (!e) return null;
  let id = e.getAttribute("data-pkm-ref");
  if (!id) { id = String(Number(document.documentElement.getAttribute("data-pkm-refs") ?? 0) + 1); document.documentElement.setAttribute("data-pkm-refs", id); e.setAttribute("data-pkm-ref", id); }
  e.scrollIntoView({ block: "nearest", inline: "nearest" });
  const r = e.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), selector: `[data-pkm-ref="${id}"]` };
}

/** Focus an editable element and clear it; false when it does not exist. */
export function focusField(target: { selector?: string; x?: number; y?: number }, clear: boolean): boolean {
  const el = (target.selector ? document.querySelector(target.selector) : document.elementFromPoint(target.x ?? 0, target.y ?? 0)) as HTMLInputElement | null;
  if (!el) return false;
  el.focus();
  if (clear && "value" in el) { el.value = ""; el.dispatchEvent(new Event("input", { bubbles: true })); }
  return document.activeElement === el;
}

/**
 * A compact, agent-friendly snapshot: interactive elements, headings and landmarks with a `ref` usable as selector
 * `[data-pkm-ref="N"]`. Password values are never included.
 */
export function snapshot(limit: number): { nodes: Array<Record<string, unknown>>; truncated: boolean } {
  const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
  const roleOf = (el: Element): string => el.getAttribute("role") ?? ({ A: "link", BUTTON: "button", SELECT: "combobox", TEXTAREA: "textbox", H1: "heading", H2: "heading",
    H3: "heading", H4: "heading", FORM: "form", NAV: "navigation", MAIN: "main", IMG: "img", LABEL: "label" } as Record<string, string>)[el.tagName]
    ?? (el.tagName === "INPUT" ? ({ checkbox: "checkbox", radio: "radio", submit: "button", button: "button", image: "button", search: "searchbox" } as Record<string, string>)[(el as HTMLInputElement).type] ?? "textbox" : "generic");
  const nameOf = (el: Element) => {
    const labelled = el.getAttribute("aria-labelledby");
    const byLabel = (el as HTMLInputElement).labels?.[0]?.innerText;
    return (el.getAttribute("aria-label") || (labelled && document.getElementById(labelled)?.innerText) || byLabel || (el as HTMLElement).innerText
      || el.getAttribute("placeholder") || el.getAttribute("alt") || el.getAttribute("title") || (el as HTMLInputElement).value || "").trim().replace(/\s+/g, " ").slice(0, 120);
  };
  const all = [...document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, [role], h1, h2, h3, h4, form, nav, main, img[alt]")].filter(visible);
  let ref = Number(document.documentElement.getAttribute("data-pkm-refs") ?? 0);
  const nodes = all.slice(0, limit).map(el => {
    let id = el.getAttribute("data-pkm-ref");
    if (!id) { id = String(++ref); el.setAttribute("data-pkm-ref", id); }
    const f = el as HTMLInputElement;
    const node: Record<string, unknown> = { ref: id, role: roleOf(el), name: nameOf(el) };
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT") {
      node.type = f.type;
      if (f.name) node.field = f.name;
      node.value = f.type === "password" ? (f.value ? "••••" : "") : String(f.value ?? "").slice(0, 200);
      if (f.type === "checkbox" || f.type === "radio") node.checked = f.checked;
    }
    if (el.tagName === "A") node.href = (el as HTMLAnchorElement).href;
    if ((el as HTMLButtonElement).disabled) node.disabled = true;
    return node;
  });
  document.documentElement.setAttribute("data-pkm-refs", String(ref));
  return { nodes, truncated: all.length > limit };
}

/**
 * Before an input action: count cross-document navigations the page starts (Navigation API `navigate` event) and
 * mark this document, so `probeNavigation` can tell afterwards — independent of timing — whether one began.
 */
export function armNavigation(): string {
  const w = window as any;
  const hook = (f: any) => {
    try {
      if (!f.__pkmNavHook && f.navigation) {
        f.__pkmNavHook = true;
        f.navigation.addEventListener("navigate", (e: any) => {
          // A link with `download` (also in a frame): a file comes, no page.
          if (typeof e.downloadRequest === "string") w.__pkmFiles = (w.__pkmFiles ?? 0) + 1;
          else if (f === w && !e.destination?.sameDocument) w.__pkmNavs = (w.__pkmNavs ?? 0) + 1;
        });
      }
      for (let i = 0; i < f.frames.length; i++) hook(f.frames[i]);
    } catch { /* another site's frame */ }
  };
  hook(w);
  w.__pkmNavs = w.__pkmFiles = 0;
  w.__pkmDoc = Math.random().toString(36).slice(2);
  return w.__pkmDoc;
}

/**
 * After an input action: let the page run the tasks it queued (form submission is scheduled as a task), then report
 * whether this is still the armed document and how many navigations it started.
 */
export async function probeNavigation(token: string): Promise<{ same: boolean; navigations: number; files: number }> {
  await new Promise(r => setTimeout(r, 0));
  await new Promise(r => { requestAnimationFrame(() => r(null)); setTimeout(r, 100); });
  await new Promise(r => setTimeout(r, 0));
  const w = window as any;
  return { same: w.__pkmDoc === token, navigations: w.__pkmNavs ?? 0, files: w.__pkmFiles ?? 0 };
}

/** Wait condition: a selector exists, or the page text contains a string. */
export function present(selector: string | null, text: string | null): boolean {
  if (selector && !document.querySelector(selector)) return false;
  if (text && !(document.body?.innerText ?? "").includes(text)) return false;
  return true;
}

/** True when the page is the kernel egress proxy's refusal (`403`, text/plain, "pkm egress: …"). */
export function egressRefusal(): string | null {
  const text = document.contentType === "text/plain" ? (document.body?.innerText ?? "") : "";
  return text.startsWith("pkm egress:") ? text.trim().slice(0, 300) : null;
}
