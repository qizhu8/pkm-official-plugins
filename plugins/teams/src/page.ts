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
  /** Of a thread: is its first post shown, and buttons to reply to it. */
  post: boolean; replies: number;
  /** `old`: an earlier text of PKM. `part`: a beginning of `ours`. `other`: something of the user. */
  box: "none" | "empty" | "ours" | "old" | "part" | "other";
}

/**
 * `act`: `list`, `open`, `reply`, `focus`, `send`: does it and says whether it could. `id` may name a thread of a channel, as Teams does:
 * `19:…@thread.tacv2;messageid=<first post>`; then the box is the reply box of exactly this thread, never the one for a new post.
 */
export function parts(q: { id: string; ours: string; old: string; app: string; act?: "list" | "open" | "reply" | "focus" | "send" }): Parts & { did: boolean } {
  const [base, root = ""] = q.id.split(";messageid=");
  const norm = (s: string) => s.replace(/[\u200b\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim();
  const words = (n: Node): string => n.nodeType === 3 ? n.nodeValue ?? "" : n instanceof HTMLImageElement ? n.alt : n instanceof HTMLBRElement ? "\n" : [...n.childNodes].map(words).join("") + (n instanceof HTMLParagraphElement || n instanceof HTMLDivElement || n instanceof HTMLLIElement ? "\n" : "");
  const app = [...new Set([document.getElementById(q.app), ...document.querySelectorAll<HTMLElement>(`[data-tid$="${q.app}"]`)])].filter(e => e !== null);
  const all = [...document.querySelectorAll<HTMLElement>("[role=treeitem]")];
  const ends = (v: string) => { for (let i = v.indexOf(base); i >= 0; i = v.indexOf(base, i + 1)) if (!/[\w@.;-]/.test(v[i + base.length] ?? "") && !/[\w-]/.test(v[i - 1] === "_" ? "" : v[i - 1] ?? "")) return true; return false; };
  // The innermost line: a folder's line contains those of its chats.
  const line = all.filter(l => [l, ...l.querySelectorAll("*")].some(e => e.closest("[role=treeitem]") === l && [...e.attributes].some(a => ends(a.value))));
  const headers = [...document.querySelectorAll<HTMLElement>("[id^=chat-header-], [id^=channel-header-]")], header = headers.length === 1 && (headers[0].id === `chat-header-${base}` || headers[0].id === `channel-header-${base}`);
  const inside = (e: HTMLElement | null) => !e ? [] : e.isContentEditable && e.getAttribute("contenteditable") === "true" ? [e] : [...e.querySelectorAll<HTMLElement>("[contenteditable=true]")];
  // A thread: what belongs to its first post. Its reply box is there, or opens by the one button for replies.
  const post = root ? document.querySelector<HTMLElement>(`[data-mid="${root}"]`) ?? document.getElementById(`message-body-${root}`) : null;
  const host = post?.closest<HTMLElement>("[data-tid*='reply-chain'], [data-tid*='replychain'], [data-tid='channel-pane-message'], [role=group], [role=article], li") ?? null;
  const replies = host ? [...host.querySelectorAll<HTMLElement>("button[data-tid*='reply' i], [role=button][data-tid*='reply' i]")].filter(b => !/menu|react|quot|preview|summar|count|expand/i.test(b.dataset.tid ?? "")) : [];
  const named = inside(document.getElementById(`new-message-${q.id}`));
  const boxes = root ? named.length ? named : host ? [...new Set([...host.querySelectorAll<HTMLElement>("[contenteditable=true]")])] : [] : named.length ? named : header ? [...new Set([...document.querySelectorAll<HTMLElement>("[data-tid=ckeditor]")].flatMap(inside))] : [];
  const box = boxes.length === 1 ? boxes[0] : null, SEND = "button[data-tid$='-send'], [role=button][data-tid$='-send']";
  // The Send button that belongs to this box: a channel may show several.
  let around: HTMLElement | null = box;
  while (around && !around.querySelector(SEND)) around = around.parentElement;
  const sends = [...(around ?? document).querySelectorAll<HTMLButtonElement>(SEND)];
  const text = box ? norm(words(box)) : "", ours = norm(q.ours), old = norm(q.old);
  const more = box ? box.querySelectorAll("table, figure, blockquote, video, img:not([alt]), img[alt='']").length + (box.closest("[data-tid^='chat-pane-compose-message']")?.querySelectorAll("[data-tid*='attachment']").length ?? 0) : 0;
  const sendOn = sends.length === 1 && !sends[0].disabled && sends[0].getAttribute("aria-disabled") !== "true";
  const out: Parts = { chatApp: app.length, lines: all.length, line: line.length, headers: headers.length, header, boxes: boxes.length, sends: sends.length, sendOn, post: !!post, replies: replies.length, panes: document.querySelectorAll("[id^=message-pane-layout-]").length,
    box: !box ? "none" : more ? "other" : !text ? box.querySelector("img") ? "other" : "empty" : ours && text === ours ? "ours" : old && text === old ? "old" : ours && ours.startsWith(text) ? "part" : "other" };
  let did = false;
  if (q.act === "list" && app.length === 1) { app[0].click(); did = true; }
  if (q.act === "open" && line.length) { line[0].click(); did = true; }
  if (q.act === "reply" && header && replies.length === 1) { replies[0].click(); did = true; }
  if (q.act === "focus" && header && box) { box.focus(); did = document.activeElement === box; }
  // Everything once more, in the same moment as the click.
  if (q.act === "send" && header && out.box === "ours" && sendOn) { sends[0].click(); did = true; }
  return { ...out, did };
}

export interface Message {
  id: number; mine: boolean; from: string; text: string;
  /** Written by a bot or an app. */ bot?: boolean;
  /** In a channel: the first post of its thread. */ root?: number;
  /** The user is mentioned; the channel, the team or everybody is. From Teams' own list of mentions, never from the text. */ me?: boolean; all?: boolean;
  /** With a link, a file or a picture. */ more?: boolean;
}
export interface Thread { root: number; title: string; at: number; count: number; /** The user wrote in it or is mentioned in it. */ mine: boolean }
export type Messages = { ok: false; why: string } | { ok: true; /** The newest one of the chat, whatever was asked. */ newest: { id: number; mine: boolean } | null; stored: number; list: Message[]; threads?: Thread[]; /** The oldest one Teams has here. */ oldest: number; /** More than could be given. */ cut?: boolean; tenant?: string; group?: string };

/**
 * Messages of one chat from what Teams stored. `commands`: only the user's own ones that begin with the word pkm.
 * `last`: the last ones with their text, for a draft. `written`: only the user's own ones with exactly this text. `new`: who wrote where, without
 * texts. `all`: with texts, for a summary. `threads`: the threads of a channel with their first words. `id` may name a thread.
 */
export async function messages(q: { id: string; mode: "commands" | "last" | "written" | "new" | "all" | "threads"; after: number; text?: string; most?: number }): Promise<Messages> {
  const wait = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const open = (name: string) => new Promise<IDBDatabase | null>(resolve => {
    const r = indexedDB.open(name);
    r.onupgradeneeded = () => r.transaction?.abort();
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); resolve(r.result); };
    r.onerror = r.onblocked = () => resolve(null);
  });
  type Raw = Record<string, any>;
  const [base, only = ""] = q.id.split(";messageid="), channel = /@thread\.(tacv2|skype)$/.test(base);
  const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  const plain = (html: string) => html.replace(/<img\b[^>]*?\balt="([^"]*)"[^>]*>/gi, "$1").replace(/<(?:br|\/p|\/div|\/li)\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, "")
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, n, x, name) => n || x ? String.fromCodePoint(Math.min(parseInt(n ?? x, n ? 10 : 16), 0x10ffff)) : ENTITY[String(name).toLowerCase()] ?? all).replace(/[\u200b\u2060\ufeff]/g, "");
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  const names = (await indexedDB.databases()).map(d => d.name ?? ""), found = new Map<number, Message & { html: string }>(), me = new Set<string>();
  let tenant = "", group = "";
  for (const n of names) { const p = /:conversation-manager:.*?([0-9a-f]{8}-[0-9a-f-]{27})?:([0-9a-f]{8}-[0-9a-f-]{27}):[a-z-]+$/i.exec(n); if (p) { me.add(`8:orgid:${p[2]}`.toLowerCase()); tenant ||= p[1] ?? ""; } }
  if (!me.size) return { ok: false, why: "it is not clear who the user is" };
  let newest: { id: number; mine: boolean } | null = null, stored = 0, looked = 0;
  const listed = (v: unknown): Raw[] => { if (typeof v === "string") { try { v = JSON.parse(v); } catch { return []; } } return Array.isArray(v) ? v.filter(x => x && typeof x === "object") : []; };
  const take = (m: Raw, chain = "") => {
    const id = Number(/^\d{13}$/.test(String(m.id)) ? m.id : 0);
    if (!id || typeof m.content !== "string" || /^(Control|Event|ThreadActivity)\//i.test(String(m.messageType ?? m.messagetype ?? ""))) return;
    if (m.isDeleted === true || Number(m.properties?.deletetime) > 0) return;
    let by = "";
    for (const k of ["creator", "from", "fromUserId", "imdisplaynameId"]) by ||= /(?:8:[a-z]+:[0-9a-f-]{36}|28:[\w:-]+)/i.exec(String(m[k] ?? ""))?.[0].toLowerCase() ?? "";
    // Only a message whose author is known to be the user counts as theirs.
    const mine = me.has(by), name = Object.entries(m).find(([k, v]) => /^(im|from)?display_?name(intoken)?$/i.test(k) && typeof v === "string" && v)?.[1] ?? "";
    const root = channel ? Number(m.rootMessageId ?? m.parentMessageId ?? chain) || id : 0;
    if (only && root !== Number(only)) return;
    if (!newest || id > newest.id) newest = { id, mine };
    if (found.has(id)) return;
    stored++;
    const named = [...listed(m.properties?.mentions), ...listed(m.mentions)], mention = (x: Raw) => String(x.mri ?? x.id ?? "").toLowerCase();
    const files = ["files", "links", "cards"].some(k => listed(m.properties?.[k]).length > 0);
    found.set(id, { id, mine, from: String(name).slice(0, 80), text: plain(m.content).trim(), html: m.content, ...(/^28:/.test(by) ? { bot: true } : {}), ...(root ? { root } : {}), ...(named.some(x => me.has(mention(x))) ? { me: true } : {}),
      ...(named.some(x => /^(channel|team|everyone|tag)$/i.test(String(x.mentionType ?? x.type ?? "")) || mention(x) === base.toLowerCase()) ? { all: true } : {}), ...(files || /<(?:a|img|video|attachment|uriobject)\b/i.test(m.content) ? { more: true } : {}) });
  };
  const walk = (v: unknown, depth: number, chain = "") => {
    if (!v || typeof v !== "object" || depth > 5) return;
    if (!Array.isArray(v) && "content" in v && "id" in v) take(v as Raw, chain);
    for (const x of Array.isArray(v) ? v.slice(-200) : Object.values(v)) walk(x, depth + 1, chain);
  };
  for (const n of names.filter(n => /:conversation-manager:|:replychain-manager:/.test(n))) {
    const db = await open(n);
    if (!db) continue;
    try {
      for (const store of [...db.objectStoreNames].filter(s => /^(conversations|replychains)(-v?\d+)?$/.test(s))) {
        const s = db.transaction(store, "readonly").objectStore(store);
        looked++;
        if (/^conversations/.test(store)) { const c = await wait(s.get(base)) as Raw | undefined; group ||= String(c?.threadProperties?.groupId ?? ""); if (c?.lastMessage) walk({ m: c.lastMessage }, 0); continue; }
        const range = Array.isArray(s.keyPath) && s.keyPath[0] === "conversationId" ? IDBKeyRange.bound([base], [base, []]) : undefined;
        for (const r of await wait(s.getAll(range, range ? undefined : 3000)) as Raw[]) if (r?.conversationId === base) walk(r, 0, String(r.replyChainId ?? ""));
      }
    } catch { /* built otherwise */ } finally { db.close(); }
  }
  if (!looked) return { ok: false, why: "no store of messages" };
  const every = [...found.values()].sort((a, b) => a.id - b.id), list = every.filter(m => m.id > q.after), oldest = every[0]?.id ?? 0;
  const threads = new Map<number, Thread>();
  if (channel) for (const m of every) {
    const t = threads.get(m.root!) ?? { root: m.root!, title: "", at: 0, count: 0, mine: false };
    threads.set(m.root!, { ...t, title: t.title || (q.mode === "threads" ? m.text.replace(/\s+/g, " ").slice(0, 90) : ""), at: m.id, count: t.count + 1, mine: t.mine || m.mine || m.me === true });
  }
  if (q.mode === "threads" || q.mode === "new") return { ok: true, newest, stored, oldest, threads: [...threads.values()].sort((a, b) => b.at - a.at).slice(0, 300), list: q.mode === "threads" ? [] : list.slice(-300).map(({ html: _, text: _t, ...m }) => ({ ...m, text: "" })) };
  if (q.mode === "all") {
    // The newest ones when it is too much for one look.
    const out: Message[] = [];
    let size = 0;
    for (const { html: _, ...m } of list.reverse()) { const text = m.text.slice(0, 1500); size += text.length + 80; if (out.length >= 3000 || size > 300_000) break; out.unshift({ ...m, text }); }
    return { ok: true, newest, stored, oldest, cut: out.length < list.length, tenant, group, list: out };
  }
  const wanted = q.mode === "commands" ? list.filter(m => m.mine && /^pkm(\s|$)/i.test(m.text.normalize("NFKC")) && m.text.length <= 400 && !/<(?!\/?(?:p|div|span|br|b|i|em|strong)\b)[a-z]/i.test(m.html))
    : q.mode === "written" ? list.filter(m => m.mine && norm(m.text) === norm(q.text ?? "")) : list.slice(-(q.most ?? 8));
  return { ok: true, newest, stored, oldest, list: wanted.map(({ html: _, ...m }) => ({ ...m, text: q.mode === "written" ? "" : m.text.slice(0, 1500), from: q.mode === "last" ? m.from : "" })) };
}

/** For the check: how messages, mentions and threads are stored. Counts only. */
export async function counts(): Promise<Record<string, string | number>> {
  const wait = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  type Raw = Record<string, any>;
  const out: Record<string, number> = {}, add = (k: string, n = 1) => { out[k] = (out[k] ?? 0) + n; }, chats = new Map<string, number[]>(), now = Date.now();
  const names = (await indexedDB.databases()).map(d => d.name ?? "").filter(n => /:replychain-manager:/.test(n));
  const see = (m: Raw, chat: string) => {
    const id = Number(m.id), channel = /@thread\.(tacv2|skype)$/.test(chat), where = channel ? "channels" : "chats";
    if (!/^\d{13}$/.test(String(m.id)) || typeof m.content !== "string") return;
    add(`messages in ${where}`);
    chats.set(chat, [...chats.get(chat) ?? [], id]);
    if (now - id < 7 * 86_400_000) add(`messages in ${where}, of the last 7 days`);
    if (/^28:|:28:/.test(String(m.creator ?? m.from ?? ""))) add("messages by bots");
    if (/8:[a-z]+:[0-9a-f-]{36}/i.test(String(m.creator ?? ""))) add("messages with an author's id (creator)");
    for (const k of ["rootMessageId", "parentMessageId"]) if (m[k] !== undefined) { add(`messages in ${where} with ${k}`); if (String(m[k]) !== String(m.id)) add(`replies in ${where} by ${k}`); }
    for (const [k, v] of [["properties.mentions", m.properties?.mentions], ["mentions", m.mentions]] as const) {
      if (v === undefined || v === null) continue;
      let list: unknown = v;
      if (typeof v === "string") { try { list = JSON.parse(v || "[]"); } catch { add(`${k} that cannot be read`); continue; } }
      if (!Array.isArray(list) || !list.length) continue;
      add(`messages with ${k}, as ${typeof v === "string" ? "text" : "list"}`);
      for (const x of list) add(`kind of mention: ${/^(person|channel|team|everyone|tag|bot)$/i.test(String((x as Raw)?.mentionType)) ? (x as Raw).mentionType : "other"}${/^8:/.test(String((x as Raw)?.mri)) ? ", with a person's id" : ""}`);
    }
  };
  const walk = (v: unknown, chat: string, depth: number) => { if (!v || typeof v !== "object" || depth > 5) return; if (!Array.isArray(v) && "content" in v && "id" in v) see(v as Raw, chat); for (const x of Object.values(v)) walk(x, chat, depth + 1); };
  for (const n of names) {
    const r = indexedDB.open(n);
    r.onupgradeneeded = () => r.transaction?.abort();
    const db = await wait(r).catch(() => null);
    if (!db) continue;
    try { for (const s of [...db.objectStoreNames].filter(s => /^replychains(-v?\d+)?$/.test(s))) for (const c of await wait(db.transaction(s, "readonly").objectStore(s).getAll(undefined, 5000)) as Raw[]) { add("reply chains"); walk(c, String(c.conversationId ?? ""), 0); } } finally { db.close(); }
  }
  const sizes = [...chats.values()].map(l => l.length).sort((a, b) => a - b), spans = [...chats.values()].map(l => (now - Math.min(...l)) / 86_400_000).sort((a, b) => a - b), middle = (l: number[]) => l.length ? Math.round(l[l.length >> 1]) : 0;
  const scripts = performance.getEntriesByType("resource").map(e => e.name.split(/[?#]/)[0]).filter(n => n.endsWith(".js")).map(n => (n.split("/").pop() ?? "").toLowerCase().split(/[^a-z]+/).filter(w => /^[a-z]{3,20}$/.test(w)).slice(0, 4).join("-"));
  return { ...out, "chats and channels with messages stored": chats.size, "messages stored of one, middle and most": `${middle(sizes)}, ${sizes.at(-1) ?? 0}`, "days back the oldest one goes, middle and most": `${middle(spans)}, ${Math.round(spans.at(-1) ?? 0)}`,
    // Whether the parts for calls and meetings are files of their own. Only words of a file's name, never its number or address.
    "script files loaded": scripts.length, "script files for calls and meetings": [...new Set(scripts.filter(f => /call|meet|webrtc|media|stage/.test(f)))].slice(0, 25).join(" ") || "none by name",
    "page: posts with data-mid": document.querySelectorAll("[data-mid]").length };
}

/** Shows what is above in the open chat, so that Teams loads older messages. False: there is no list to move. */
export async function older(): Promise<boolean> {
  const list = document.querySelector<HTMLElement>("[data-tid='message-pane-list-viewport'], [data-tid='channel-pane-viewport']");
  if (!list) return false;
  list.scrollTop = 0;
  list.dispatchEvent(new Event("scroll"));
  return true;
}

/**
 * Teams' own menu at a chat's line in the list, for "Mark as read" and "Mark as unread". Found by their ids, never by words.
 * `items`: entries of the menu that is open; `names`: their ids as Teams calls them, for the check.
 */
export function menu(q: { id: string; want: "read" | "unread"; act?: "open" | "press" | "close" }): { line: number; items: number; fits: number; names: string[]; did: boolean } {
  const ends = (v: string) => { for (let i = v.indexOf(q.id); i >= 0; i = v.indexOf(q.id, i + 1)) if (!/[\w@.;-]/.test(v[i + q.id.length] ?? "") && !/[\w-]/.test(v[i - 1] === "_" ? "" : v[i - 1] ?? "")) return true; return false; };
  const line = [...document.querySelectorAll<HTMLElement>("[role=treeitem]")].filter(l => [l, ...l.querySelectorAll("*")].some(e => e.closest("[role=treeitem]") === l && [...e.attributes].some(a => ends(a.value))));
  const items = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")], id = (e: HTMLElement) => [e, ...e.querySelectorAll<HTMLElement>("[data-tid]")].map(x => x.dataset.tid || x.id).find(Boolean) ?? "";
  const fits = items.filter(e => q.want === "unread" ? /unread/i.test(id(e)) : /mark[-_a-z]*read/i.test(id(e)) && !/unread/i.test(id(e)));
  let did = false;
  if (q.act === "open" && line.length) { const r = line[0].getBoundingClientRect(); line[0].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, view: window, button: 2, clientX: r.x + 8, clientY: r.y + 8 })); did = true; }
  if (q.act === "press" && fits.length === 1 && fits[0].getAttribute("aria-disabled") !== "true") { fits[0].click(); did = true; }
  if (q.act === "close") { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true })); did = true; }
  return { line: line.length, items: items.length, fits: fits.length, names: items.map(id).filter(n => /^[a-z][a-z_-]{2,40}$/i.test(n)).slice(0, 20), did };
}
