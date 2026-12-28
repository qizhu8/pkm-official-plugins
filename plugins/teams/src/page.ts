/**
 * What runs in the Teams page to write one message. Each function runs there on its own: it must not use anything from
 * outside itself. They find parts by the ids and `data-tid` marks seen in the check of 2026-12, never by words, and only
 * when there is exactly one; else the writer says that Teams changed. What the user has in the box is compared here and
 * never leaves the page.
 */

/** Teams' app Chat in its left bar. */
export const CHAT_APP = "86fcd49b-61a2-4701-b771-54728cd291fb";

export interface Parts {
  chatApp: number; lines: number; /** Lines of the list with this chat's id. */ line: number;
  headers: number; header: boolean; boxes: number; sends: number; sendOn: boolean; panes: number;
  /** `old`: an earlier text of PKM. `part`: a beginning of `ours`. `other`: something of the user. */
  box: "none" | "empty" | "ours" | "old" | "part" | "other";
}

/** `act`: `list`, `open`, `focus`, `send`: does it and says whether it could. */
export function parts(q: { id: string; ours: string; old: string; app: string; act?: "list" | "open" | "focus" | "send" }): Parts & { did: boolean } {
  const norm = (s: string) => s.replace(/[\u200b\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim();
  const words = (n: Node): string => n.nodeType === 3 ? n.nodeValue ?? "" : n instanceof HTMLImageElement ? n.alt : n instanceof HTMLBRElement ? "\n" : [...n.childNodes].map(words).join("") + (n instanceof HTMLParagraphElement || n instanceof HTMLDivElement || n instanceof HTMLLIElement ? "\n" : "");
  const app = [...new Set([document.getElementById(q.app), ...document.querySelectorAll<HTMLElement>(`[data-tid$="${q.app}"]`)])].filter(e => e !== null);
  const all = [...document.querySelectorAll<HTMLElement>("[role=treeitem]")];
  const ends = (v: string) => { for (let i = v.indexOf(q.id); i >= 0; i = v.indexOf(q.id, i + 1)) if (!/[\w@.;-]/.test(v[i + q.id.length] ?? "") && !/[\w-]/.test(v[i - 1] === "_" ? "" : v[i - 1] ?? "")) return true; return false; };
  // The innermost line: a folder's line contains those of its chats.
  const line = all.filter(l => [l, ...l.querySelectorAll("*")].some(e => e.closest("[role=treeitem]") === l && [...e.attributes].some(a => ends(a.value))));
  const headers = [...document.querySelectorAll<HTMLElement>("[id^=chat-header-]")], header = headers.length === 1 && headers[0].id === `chat-header-${q.id}`;
  const inside = (e: HTMLElement | null) => !e ? [] : e.isContentEditable && e.getAttribute("contenteditable") === "true" ? [e] : [...e.querySelectorAll<HTMLElement>("[contenteditable=true]")];
  const named = inside(document.getElementById(`new-message-${q.id}`));
  const boxes = named.length ? named : header ? [...new Set([...document.querySelectorAll<HTMLElement>("[data-tid=ckeditor]")].flatMap(inside))] : [];
  const sends = [...document.querySelectorAll<HTMLButtonElement>("button[data-tid$='-send'], [role=button][data-tid$='-send']")];
  const box = boxes.length === 1 ? boxes[0] : null, text = box ? norm(words(box)) : "", ours = norm(q.ours), old = norm(q.old);
  const more = box ? box.querySelectorAll("table, figure, blockquote, video, img:not([alt]), img[alt='']").length + (box.closest("[data-tid^='chat-pane-compose-message']")?.querySelectorAll("[data-tid*='attachment']").length ?? 0) : 0;
  const sendOn = sends.length === 1 && !sends[0].disabled && sends[0].getAttribute("aria-disabled") !== "true";
  const out: Parts = { chatApp: app.length, lines: all.length, line: line.length, headers: headers.length, header, boxes: boxes.length, sends: sends.length, sendOn, panes: document.querySelectorAll("[id^=message-pane-layout-]").length,
    box: !box ? "none" : more ? "other" : !text ? box.querySelector("img") ? "other" : "empty" : ours && text === ours ? "ours" : old && text === old ? "old" : ours && ours.startsWith(text) ? "part" : "other" };
  let did = false;
  if (q.act === "list" && app.length === 1) { app[0].click(); did = true; }
  if (q.act === "open" && line.length) { line[0].click(); did = true; }
  if (q.act === "focus" && header && box) { box.focus(); did = document.activeElement === box; }
  // Everything once more, in the same moment as the click.
  if (q.act === "send" && header && out.box === "ours" && sendOn) { sends[0].click(); did = true; }
  return { ...out, did };
}

export interface Message { id: number; mine: boolean; from: string; text: string }
export type Messages = { ok: false; why: string } | { ok: true; /** The newest one of the chat, whatever was asked. */ newest: { id: number; mine: boolean } | null; stored: number; list: Message[] };

/**
 * Messages of one chat from what Teams stored. `commands`: only the user's own ones that begin with the word pkm.
 * `last`: the last ones with their text, for a draft. `written`: only the user's own ones with exactly this text.
 */
export async function messages(q: { id: string; mode: "commands" | "last" | "written"; after: number; text?: string; most?: number }): Promise<Messages> {
  const wait = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const open = (name: string) => new Promise<IDBDatabase | null>(resolve => {
    const r = indexedDB.open(name);
    r.onupgradeneeded = () => r.transaction?.abort();
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); resolve(r.result); };
    r.onerror = r.onblocked = () => resolve(null);
  });
  type Raw = Record<string, any>;
  const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  const plain = (html: string) => html.replace(/<img\b[^>]*?\balt="([^"]*)"[^>]*>/gi, "$1").replace(/<(?:br|\/p|\/div|\/li)\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, "")
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, n, x, name) => n || x ? String.fromCodePoint(Math.min(parseInt(n ?? x, n ? 10 : 16), 0x10ffff)) : ENTITY[String(name).toLowerCase()] ?? all).replace(/[\u200b\u2060\ufeff]/g, "");
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  const names = (await indexedDB.databases()).map(d => d.name ?? ""), found = new Map<number, Message & { html: string }>(), me = new Set<string>();
  for (const n of names) { const p = /:conversation-manager:.*:([0-9a-f]{8}-[0-9a-f-]{27}):[a-z-]+$/i.exec(n)?.[1]; if (p) me.add(`8:orgid:${p}`.toLowerCase()); }
  if (!me.size) return { ok: false, why: "it is not clear who the user is" };
  let newest: { id: number; mine: boolean } | null = null, stored = 0, looked = 0;
  const take = (m: Raw) => {
    const id = Number(/^\d{13}$/.test(String(m.id)) ? m.id : 0);
    if (!id || typeof m.content !== "string" || /^(Control|Event|ThreadActivity)\//i.test(String(m.messageType ?? m.messagetype ?? ""))) return;
    if (m.isDeleted === true || Number(m.properties?.deletetime) > 0) return;
    let by = "";
    for (const k of ["creator", "from", "fromUserId", "imdisplaynameId"]) by ||= /8:[a-z]+:[0-9a-f-]{36}/i.exec(String(m[k] ?? ""))?.[0].toLowerCase() ?? "";
    // Only a message whose author is known to be the user counts as theirs.
    const mine = me.has(by), name = Object.entries(m).find(([k, v]) => /^(im|from)?display_?name(intoken)?$/i.test(k) && typeof v === "string" && v)?.[1] ?? "";
    if (!newest || id > newest.id) newest = { id, mine };
    if (!found.has(id)) { stored++; found.set(id, { id, mine, from: String(name).slice(0, 80), text: plain(m.content).trim(), html: m.content }); }
  };
  const walk = (v: unknown, depth: number) => {
    if (!v || typeof v !== "object" || depth > 5) return;
    if (!Array.isArray(v) && "content" in v && "id" in v) take(v as Raw);
    for (const x of Array.isArray(v) ? v.slice(-200) : Object.values(v)) walk(x, depth + 1);
  };
  for (const n of names.filter(n => /:conversation-manager:|:replychain-manager:/.test(n))) {
    const db = await open(n);
    if (!db) continue;
    try {
      for (const store of [...db.objectStoreNames].filter(s => /^(conversations|replychains)(-v?\d+)?$/.test(s))) {
        const s = db.transaction(store, "readonly").objectStore(store);
        looked++;
        if (/^conversations/.test(store)) { const c = await wait(s.get(q.id)) as Raw | undefined; if (c?.lastMessage) walk({ m: c.lastMessage }, 0); continue; }
        const range = Array.isArray(s.keyPath) && s.keyPath[0] === "conversationId" ? IDBKeyRange.bound([q.id], [q.id, []]) : undefined;
        for (const r of await wait(s.getAll(range, range ? undefined : 3000)) as Raw[]) if (r?.conversationId === q.id) walk(r, 0);
      }
    } catch { /* built otherwise */ } finally { db.close(); }
  }
  if (!looked) return { ok: false, why: "no store of messages" };
  const list = [...found.values()].filter(m => m.id > q.after).sort((a, b) => a.id - b.id);
  const wanted = q.mode === "commands" ? list.filter(m => m.mine && /^pkm(\s|$)/i.test(m.text.normalize("NFKC")) && m.text.length <= 400 && !/<(?!\/?(?:p|div|span|br|b|i|em|strong)\b)[a-z]/i.test(m.html))
    : q.mode === "written" ? list.filter(m => m.mine && norm(m.text) === norm(q.text ?? "")) : list.slice(-(q.most ?? 8));
  return { ok: true, newest, stored, list: wanted.map(({ html: _, ...m }) => ({ ...m, text: q.mode === "written" ? "" : m.text.slice(0, 1500), from: q.mode === "last" ? m.from : "" })) };
}
