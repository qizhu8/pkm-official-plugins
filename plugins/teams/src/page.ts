/**
 * What runs in the Teams page to write one message. Each function runs there on its own: it must not use anything from
 * outside itself. They find parts by the ids and `data-tid` marks seen in the check of 2026-12, never by words, and only
 * when there is exactly one; else the writer says that Teams changed. What the user has in the box is compared here and
 * never leaves the page.
 */

/**
 * Teams' own apps in its left bar, by their fixed ids. Chat comes first: `3b64df9d…` where chats and channels are one list (Teams' usual
 * view now), `86fcd49b…` where channels are an app of their own (`2a84919f…`). Several open-source programs name both.
 */
export const CHAT_APPS = ["3b64df9d-7e97-4d9c-ac5c-2e0a5d8e6f40", "86fcd49b-61a2-4701-b771-54728cd291fb"], CHANNEL_APPS = [CHAT_APPS[0], "2a84919f-59d8-4441-a975-2a8c2643b741"];

export interface Parts {
  chatApp: number; lines: number; /** Lines of the list with this chat's id. */ line: number;
  headers: number; /** Whose chat is open, by the ids in the page: this one, another one, or no id is there. */ whose: "this" | "other" | "unknown"; boxes: number; sends: number; sendOn: boolean; panes: number;
  /** Of a thread: is its first post shown, and buttons to reply to it. */
  post: boolean; replies: number;
  /** `old`: an earlier text of PKM. `part`: a beginning of `ours`. `other`: something of the user. */
  box: "none" | "empty" | "ours" | "old" | "part" | "other";
}

/**
 * `act`: `line`, `reply`, `focus`, `send`: does it and says whether it could. `id` may name a thread of a channel, as Teams does:
 * `19:…@thread.tacv2;messageid=<first post>`; then the box is the reply box of exactly this thread, never the one for a new post.
 */
export function parts(q: { id: string; ours: string; old: string; apps: string[]; act?: "line" | "reply" | "focus" | "send" }): Parts & { did: boolean } {
  const [base, root = ""] = q.id.split(";messageid=");
  const norm = (s: string) => s.replace(/[\u200b\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim();
  const words = (n: Node): string => n.nodeType === 3 ? n.nodeValue ?? "" : n instanceof HTMLImageElement ? n.alt : n instanceof HTMLBRElement ? "\n" : [...n.childNodes].map(words).join("") + (n instanceof HTMLParagraphElement || n instanceof HTMLDivElement || n instanceof HTMLLIElement ? "\n" : "");
  const app = q.apps.flatMap(id => [...new Set([document.getElementById(id), ...document.querySelectorAll<HTMLElement>(`[data-tid$="${id}"]`)])]).filter(e => e !== null);
  const all = [...document.querySelectorAll<HTMLElement>("[role=treeitem]")];
  const ends = (v: string) => { for (let i = v.indexOf(base); i >= 0; i = v.indexOf(base, i + 1)) if (!/[\w@.;-]/.test(v[i + base.length] ?? "") && !/[\w-]/.test(v[i - 1] === "_" ? "" : v[i - 1] ?? "")) return true; return false; };
  // The innermost line: a folder's line contains those of its chats.
  const line = all.filter(l => [l, ...l.querySelectorAll("*")].some(e => e.closest("[role=treeitem]") === l && [...e.attributes].some(a => ends(a.value))));
  const SEND = "button[data-tid$='-send'], [role=button][data-tid$='-send'], button[name=send]", headers = [...document.querySelectorAll<HTMLElement>("[id^=chat-header-], [id^=channel-header-]")];
  // Where Teams writes a conversation's id beside what is open; the Send button names the one it sends to.
  const ids = [...headers.map(e => e.id.replace(/^(chat|channel)-header-/, "")), ...[...document.querySelectorAll<HTMLElement>("[id^=message-pane-layout-], [id^=new-message-]")].map(e => e.id.replace(/^(message-pane-layout|new-message)-/, "")), ...[...document.querySelectorAll<HTMLElement>(SEND)].map(e => e.getAttribute("data-track-thread-id") ?? "")]
    .map(v => /(?:19:[\w.-]+@[\w.]+|48:[a-z]+)/i.exec(v)?.[0] ?? "").filter(Boolean);
  const whose = ids.includes(base) ? ids.every(v => v === base) ? "this" : "other" : ids.length ? "other" : "unknown";
  const inside = (e: Element | null) => !e ? [] : e instanceof HTMLElement && e.getAttribute("contenteditable") === "true" ? [e] : [...e.querySelectorAll<HTMLElement>("[contenteditable=true]")];
  // A thread: what belongs to its first post. All its replies open in place of the posts; else the post with its last ones is there.
  const deep = root ? [...document.querySelectorAll<HTMLElement>("[data-tid=channel-replies-viewport]")].find(v => v.querySelector(`[data-reply-chain-id="${root}"], [data-mid="${root}"]`)) ?? null : null;
  const post = root ? deep?.querySelector<HTMLElement>(`[data-mid="${root}"], [data-reply-chain-id="${root}"]`) ?? document.querySelector<HTMLElement>(`[data-mid="${root}"]`) ?? document.getElementById(`message-body-${root}`) : null;
  let host = post?.closest<HTMLElement>("[data-tid='channel-pane-message'], [data-tid*='reply-chain'], [data-tid*='replychain'], [role=group], [role=article], li") ?? null;
  if (deep) for (host = deep; host.parentElement && !inside(host).length;) host = host.parentElement;
  const buttons = host && !deep ? [...host.querySelectorAll<HTMLElement>("button[data-tid*='reply' i], [role=button][data-tid*='reply' i]")].filter(b => !/menu|react|quot|preview|summar|count|expand/i.test(b.dataset.tid ?? "")) : [];
  // Without a button for a reply: the one that opens all replies, where the box is.
  const replies = buttons.length ? buttons : host && !deep ? [...host.querySelectorAll<HTMLElement>("[data-tid=response-summary-button]")] : [];
  const named = inside(document.getElementById(`new-message-${q.id}`));
  const boxes = root ? named.length ? named : inside(host) : named.length ? named : headers.length || whose === "this" ? [...new Set([...document.querySelectorAll<HTMLElement>("[data-tid=ckeditor]")].flatMap(inside))] : [];
  const box = boxes.length === 1 ? boxes[0] : null;
  // The Send button that belongs to this box: a channel may show several.
  let around: HTMLElement | null = box;
  while (around && !around.querySelector(SEND)) around = around.parentElement;
  const sends = [...(around ?? document).querySelectorAll<HTMLButtonElement>(SEND)];
  const text = box ? norm(words(box)) : "", ours = norm(q.ours), old = norm(q.old);
  const more = box ? box.querySelectorAll("table, figure, blockquote, video, img:not([alt]), img[alt='']").length + (box.closest("[data-tid^='chat-pane-compose-message']")?.querySelectorAll("[data-tid*='attachment']").length ?? 0) : 0;
  const sendOn = sends.length === 1 && !sends[0].disabled && sends[0].getAttribute("aria-disabled") !== "true";
  const out: Parts = { chatApp: app.length, lines: all.length, line: line.length, headers: headers.length, whose, boxes: boxes.length, sends: sends.length, sendOn, post: !!post, replies: replies.length, panes: document.querySelectorAll("[id^=message-pane-layout], [data-tid=message-pane-list-viewport], [data-tid=channel-pane-viewport], [data-tid=channel-replies-viewport]").length,
    box: !box ? "none" : more ? "other" : !text ? box.querySelector("img") ? "other" : "empty" : ours && text === ours ? "ours" : old && text === old ? "old" : ours && ours.startsWith(text) ? "part" : "other" };
  let did = false;
  if (q.act === "line" && line.length) { line[0].click(); did = true; }
  if (q.act === "reply" && whose !== "other" && replies.length === 1) { replies[0].click(); did = true; }
  if (q.act === "focus" && whose !== "other" && box) { box.focus(); did = document.activeElement === box; }
  // Everything once more, in the same moment as the click.
  if (q.act === "send" && whose !== "other" && out.box === "ours" && sendOn) { sends[0].click(); did = true; }
  return { ...out, did };
}

/**
 * The ways to a chat, one step of one way at a time. `address`: Teams' own route inside the open page (`#/l/chat/<id>/conversations`), as its links
 * have it; nothing is loaded again. `button`: Chat in the left bar, by its id. `label`: by its name in the bar, in the languages of the list.
 * `more`: the bar's menu for what has no room. `reload`: the whole page once more, at that address.
 */
export type Way = "address" | "button" | "label" | "more" | "reload";
export function reach(q: { route: string; way: Way; apps: string[] }): { did: boolean; found: number } {
  const bars = [...document.querySelectorAll<HTMLElement>("[data-tid=app-bar-wrapper], [data-tid*='app-layout-area--nav'], [role=navigation]")], buttons = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>("button, [role=button], [role=menuitem], [role=tab]")];
  const known = (list: HTMLElement[]) => q.apps.flatMap(id => list.filter(e => e.id === id || (e.dataset.tid ?? "").endsWith(id)));
  const press = (list: HTMLElement[]) => { list[0]?.click(); return { did: list.length > 0, found: list.length }; };
  if (q.way === "address") { if (location.hash === q.route) history.replaceState(history.state, "", location.pathname + location.search); location.hash = q.route; return { did: true, found: 1 }; }
  // The browser needs a moment to take the new address: loaded again at once, it would open the chat before this one.
  if (q.way === "reload") {
    const to = `${location.origin}/v2/${q.route}`;
    setTimeout(() => { location.replace(to); setTimeout(() => { if (location.hash !== q.route) history.replaceState(history.state, "", to); setTimeout(() => location.reload(), 150); }, 250); }, 50);
    return { did: true, found: 1 };
  }
  if (q.way === "button") return press(known(buttons(document)));
  if (q.way === "label") return press(buttons(bars[0] ?? document.createElement("i")).filter(e => /^(chats?|chatten|conversations?|discussions?|czat|чат|чаты|聊天|聊天室|チャット|채팅|دردشة|צ'אט|แชท|sohbet|trò chuyện)(\s|\(|,|$)/i.test((e.getAttribute("aria-label") ?? e.textContent ?? "").trim())));
  // The menu: opened by the first call, looked into by the next ones.
  const inMenu = known(buttons(document).filter(e => !bars.some(b => b.contains(e))));
  if (inMenu.length) return press(inMenu);
  const more = [...new Set(document.querySelectorAll<HTMLElement>("[data-tid*='app-bar-overflow'], [data-tid*='app-bar-more'], [data-tid=appbar-flyout-button]"))];
  if (more.length && more[0].getAttribute("aria-expanded") !== "true") more[0].click();
  return { did: false, found: more.length };
}

export interface Message {
  id: number; mine: boolean; from: string; text: string;
  /** Written by a bot or an app. */ bot?: boolean;
  /** In a channel: the first post of its thread. */ root?: number;
  /** The user is mentioned; the channel, the team or everybody is. From Teams' own list of mentions, never from the text. */ me?: boolean; all?: boolean;
  /** With a link, or something of `parts`. */ more?: boolean;
  /** What is in it that is no text. In the text each stands as `[picture]`, `[file: name]` and the like, so that it is never left out in silence. */
  parts?: Attachment[];
}
/** `ref`: Teams' own id of the stored object, `src`: its address, as it stands in the message, `name`: a file's name or a picture's description, `at`: the place in the text. */
export interface Attachment { kind: "picture" | "sticker" | "video" | "voice" | "file" | "card"; at: number; ref?: string; src?: string; name?: string; size?: number; type?: string }
export interface Thread { root: number; title: string; at: number; count: number; /** The user wrote in it or is mentioned in it. */ mine: boolean }
export type Messages = { ok: false; why: string } | { ok: true; /** The newest one of the chat, whatever was asked. */ newest: { id: number; mine: boolean } | null; stored: number; list: Message[]; threads?: Thread[]; /** The oldest one Teams has here. */ oldest: number; /** More than could be given. */ cut?: boolean; tenant?: string; group?: string; /** The user's own id. */ me?: string;
  /** What Teams has stored of it, apart from the last message that stands in the list: how many, from when to when. */ kept: { n: number; newest: number; oldest: number }; /** When the chat began, 0: not known. */ created: number };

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
  const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`, "i").exec(tag)?.[1] ?? "";
  // What is no text gets a name where it stands. An emoji is a picture in Teams, and a text for everybody else.
  const named = (html: string, parts: Attachment[]) => html.replace(/<img\b[^>]*>|<(video|audio|uriobject)\b[^>]*>[\s\S]*?<\/\1>|<attachment\b[^>]*>(?:<\/attachment>)?/gi, tag => {
    const type = attr(tag, "itemtype"), alt = attr(tag, "alt").trim(), uri = /^<(video|audio|uriobject)/i.test(tag) ? attr(tag, "type") || tag.slice(1, 6) : "";
    if (/^<attachment/i.test(tag)) return "";
    if (!uri && (/emoji/i.test(type) || alt && [...alt].length <= 4 && !/[a-z0-9]/i.test(alt))) return alt;
    const kind = /video/i.test(uri) ? "video" as const : /audio|voice/i.test(uri) ? "voice" as const : uri && !/pict|image/i.test(uri) ? "file" as const : /giphy|sticker|animated/i.test(type) ? "sticker" as const : "picture" as const;
    const ref = /\/objects\/([\w-]{5,150})/i.exec(tag)?.[1] ?? attr(tag, "itemid").slice(0, 150), what = /^(image|picture|bild|图片|图像)$/i.test(alt) ? "" : alt.slice(0, 120), src = attr(tag, "src").replace(/&amp;/g, "&");
    parts.push({ kind, at: 0, ...(ref ? { ref } : {}), ...(ref && kind === "picture" && src.length < 1000 && /^https:\/\/[^\s]+\/objects\//i.test(src) ? { src } : {}), ...(what ? { name: what } : {}) });
    return ` [${kind === "voice" ? "voice message" : kind}${what ? `: ${what}` : ""}] `;
  });
  const plain = (html: string) => html.replace(/<li\b[^>]*>/gi, "\n- ").replace(/<(?:br|\/p|\/div|\/tr|\/h\d|\/pre|\/blockquote)\b[^>]*>/gi, "\n").replace(/<\/t[dh]>/gi, " | ").replace(/<[^>]*>/g, "")
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, n, x, name) => n || x ? String.fromCodePoint(Math.min(parseInt(n ?? x, n ? 10 : 16), 0x10ffff)) : ENTITY[String(name).toLowerCase()] ?? all).replace(/[\u200b\u2060\ufeff]/g, "");
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  const names = (await indexedDB.databases()).map(d => d.name ?? ""), found = new Map<number, Message & { html: string }>(), me = new Set<string>();
  let tenant = "", group = "", created = 0;
  const kept = { n: 0, newest: 0, oldest: 0 };
  for (const n of names) { const p = /:conversation-manager:.*?([0-9a-f]{8}-[0-9a-f-]{27})?:([0-9a-f]{8}-[0-9a-f-]{27}):[a-z-]+$/i.exec(n); if (p) { me.add(`8:orgid:${p[2]}`.toLowerCase()); tenant ||= p[1] ?? ""; } }
  if (!me.size) return { ok: false, why: "it is not clear who the user is" };
  let newest: { id: number; mine: boolean } | null = null, stored = 0, looked = 0;
  const listed = (v: unknown): Raw[] => { if (typeof v === "string") { try { v = JSON.parse(v); } catch { return []; } } return Array.isArray(v) ? v.filter(x => x && typeof x === "object") : []; };
  const take = (m: Raw, chain = "") => {
    const id = Number(/^\d{13}$/.test(String(m.id)) ? m.id : 0);
    if (id && chain && (!only || Number(m.rootMessageId ?? m.parentMessageId ?? chain) === Number(only))) { kept.n++; kept.newest = Math.max(kept.newest, id); kept.oldest = Math.min(kept.oldest || id, id); }
    if (!id || typeof m.content !== "string" || /^(Control|Event|ThreadActivity)\//i.test(String(m.messageType ?? m.messagetype ?? ""))) return;
    if (m.isDeleted === true || Number(m.properties?.deletetime) > 0) return;
    let by = "";
    for (const k of ["creator", "from", "fromUserId", "imdisplaynameId"]) by ||= /(?:8:[a-z]+:[0-9a-f-]{36}|28:[\w:-]+)/i.exec(String(m[k] ?? ""))?.[0].toLowerCase() ?? "";
    // Only a message whose author is known to be the user counts as theirs.
    const mine = me.has(by) || m.isSentByCurrentUser === true, name = Object.entries(m).find(([k, v]) => /^(im|from)?display_?name(intoken)?$/i.test(k) && typeof v === "string" && v)?.[1] ?? "";
    const root = channel ? Number(m.rootMessageId ?? m.parentMessageId ?? chain) || id : 0;
    if (only && root !== Number(only)) return;
    if (!newest || id > newest.id) newest = { id, mine };
    if (found.has(id)) return;
    stored++;
    const parts: Attachment[] = [], base64 = /^\s*\{"/.test(m.content) && /"(attachments|body)"/.test(m.content);
    let text = base64 ? "[card]" : plain(named(m.content, parts)).replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    for (const f of listed(m.properties?.files)) { const name = String(f.title ?? f.fileName ?? f.name ?? "").slice(0, 120), type = String(f.type ?? f.fileType ?? "").slice(0, 20); parts.push({ kind: "file", at: text.length, ...(name ? { name } : {}), ...(type ? { type } : {}), ...(Number(f.fileSize ?? f.size) > 0 ? { size: Number(f.fileSize ?? f.size) } : {}) }); text += `${text ? "\n" : ""}[file${name ? `: ${name}` : ""}]`; }
    if (base64 || listed(m.properties?.cards).length) { parts.push({ kind: "card", at: text.length }); if (!base64) text += `${text ? "\n" : ""}[card]`; }
    const people = [...listed(m.properties?.mentions), ...listed(m.mentions)], mention = (x: Raw) => String(x.mri ?? x.id ?? "").toLowerCase();
    const links = listed(m.properties?.links).length > 0;
    found.set(id, { id, mine, from: String(name).slice(0, 80), text, html: m.content, ...(/^28:/.test(by) ? { bot: true } : {}), ...(root ? { root } : {}), ...(people.some(x => me.has(mention(x))) ? { me: true } : {}),
      ...(people.some(x => /^(channel|team|everyone|tag)$/i.test(String(x.mentionType ?? x.type ?? "")) || mention(x) === base.toLowerCase()) ? { all: true } : {}), ...(links || parts.length || /<a\b/i.test(m.content) ? { more: true } : {}), ...(parts.length ? { parts: parts.slice(0, 20) } : {}) });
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
        if (/^conversations/.test(store)) { const c = await wait(s.get(base)) as Raw | undefined; group ||= String(c?.threadProperties?.groupId ?? ""); created ||= Number(c?.threadProperties?.createdat) || 0; if (c?.lastMessage) walk({ m: c.lastMessage }, 0); continue; }
        const range = Array.isArray(s.keyPath) && s.keyPath[0] === "conversationId" ? IDBKeyRange.bound([base], [base, []]) : undefined;
        for (const r of await wait(s.getAll(range, range ? undefined : 3000)) as Raw[]) if (r?.conversationId === base) walk(r, 0, String(r.replyChainId ?? "?"));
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
  if (q.mode === "threads" || q.mode === "new") return { ok: true, newest, stored, oldest, kept, created, tenant, group, me: [...me][0], threads: [...threads.values()].sort((a, b) => b.at - a.at).slice(0, 300), list: q.mode === "threads" ? [] : list.slice(-300).map(({ html: _, text: _t, parts: _p, ...m }) => ({ ...m, text: "" })) };
  if (q.mode === "all") {
    // The newest ones when it is too much for one look.
    const out: Message[] = [];
    let size = 0;
    for (const { html: _, ...m } of list.reverse()) { const text = m.text.slice(0, 1500); size += text.length + 80; if (out.length >= 3000 || size > 300_000) break; out.unshift({ ...m, text }); }
    return { ok: true, newest, stored, oldest, kept, created, cut: out.length < list.length, tenant, group, list: out };
  }
  const wanted = q.mode === "commands" ? list.filter(m => m.mine && /^pkm(\s|$)/i.test(m.text.normalize("NFKC")) && m.text.length <= 400 && !/<(?!\/?(?:p|div|span|br|b|i|em|strong)\b)[a-z]/i.test(m.html))
    : q.mode === "written" ? list.filter(m => m.mine && norm(m.text) === norm(q.text ?? "")) : list.slice(-(q.most ?? 8));
  return { ok: true, newest, stored, oldest, kept, created, list: wanted.map(({ html: _, ...m }) => ({ ...m, text: q.mode === "written" ? "" : m.text.slice(0, 1500), from: q.mode === "last" ? m.from : "" })) };
}

/** The first words of threads that Teams has stored, in any channel: for the search. The newest ones that have all the words. */
export async function findThreads(q: { words: string[]; most: number; /** Only those the user wrote in or is mentioned in. */ mine?: string }): Promise<Array<{ id: string; title: string; at: number }>> {
  const wait = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  type Raw = Record<string, any>;
  const out = new Map<string, { id: string; title: string; at: number }>(), plain = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&(quot|#34);/g, '"').replace(/&(apos|#39);/g, "'").replace(/\s+/g, " ").trim();
  for (const { name } of await indexedDB.databases()) {
    if (!/:replychain-manager:/.test(name ?? "")) continue;
    const r = indexedDB.open(name!);
    r.onupgradeneeded = () => r.transaction?.abort();
    const db = await wait(r).catch(() => null);
    if (!db) continue;
    try {
      for (const store of [...db.objectStoreNames].filter(s => /^replychains(-v?\d+)?$/.test(s))) for (let after: IDBValidKey | undefined; ;) {
        // In parts: there may be ten thousand.
        const s = db.transaction(store, "readonly").objectStore(store), range = after === undefined ? undefined : IDBKeyRange.lowerBound(after, true), [keys, list] = await Promise.all([wait(s.getAllKeys(range, 500)), wait(s.getAll(range, 500))]) as [IDBValidKey[], Raw[]];
        for (const c of list) {
          if (!/@thread\.(tacv2|skype)$/.test(String(c.conversationId))) continue;
          const root = String(c.replyChainId ?? "").slice(0, 13), all = Object.values(c.messageMap ?? {}) as Raw[], first = all.find(m => String(m.id) === root) ?? all.find(m => String(m.parentMessageId) === String(m.id));
          if (!first || typeof first.content !== "string" || !/^\d{13}$/.test(String(first.id))) continue;
          if (q.mine && !all.some(m => m.isSentByCurrentUser === true || JSON.stringify(m.properties?.mentions ?? "").toLowerCase().includes(q.mine!))) continue;
          const title = plain(`${first.properties?.subject ?? first.properties?.title ?? ""} ${first.content}`).slice(0, 400), low = title.toLowerCase();
          if (q.words.every(w => low.includes(w))) out.set(`${c.conversationId};messageid=${first.id}`, { id: `${c.conversationId};messageid=${first.id}`, title: title.slice(0, 90), at: Number(c.latestDeliveryTime) || Number(first.id) });
        }
        if (keys.length < 500) break;
        after = keys.at(-1);
      }
    } catch { /* built otherwise */ } finally { db.close(); }
  }
  return [...out.values()].sort((a, b) => b.at - a.at).slice(0, q.most);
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
  const list = document.querySelector<HTMLElement>("[data-tid=channel-replies-viewport], [data-tid='message-pane-list-viewport'], [data-tid='channel-pane-viewport']");
  if (!list) return false;
  // A little down and up again: a list that is at its top already would not notice.
  list.scrollTop = Math.min(80, list.scrollHeight);
  await new Promise(resolve => { setTimeout(resolve, 60); });
  list.scrollTop = 0;
  list.dispatchEvent(new Event("scroll"));
  list.dispatchEvent(new WheelEvent("wheel", { deltaY: -400, bubbles: true }));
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

/** For the check: every button of the left bar, the size of the page, and which app it shows. Labels only when they are Teams' own words. */
export function bar(): string[] {
  const APPS: Record<string, string> = { "14d6962d-6eeb-4f48-8890-de55454bb136": "Activity", "86fcd49b-61a2-4701-b771-54728cd291fb": "Chat (alone)", "3b64df9d-7e97-4d9c-ac5c-2e0a5d8e6f40": "Chat (with channels)", "2a84919f-59d8-4441-a975-2a8c2643b741": "Teams",
    "ef56c0de-36fc-4ef8-b417-3d82ba9d073c": "Calendar", "20c3440d-c67e-4420-9f80-0e50c39693df": "Calls", "5af6a76b-40fc-4ba1-af29-8f49b08e44fd": "Files", "b5abf2ae-c16b-4310-8f8a-d3bcdb52f162": "Copilot", "ac40aa4a-fef1-4896-aea2-46d1c14dbfd5": "Apps" };
  const WORDS = ["Activity", "Chat", "Teams", "Calendar", "Calls", "Files", "OneDrive", "Copilot", "Apps", "More", "View more apps", "Help", "Communities", "Assignments", "Shifts", "Approvals", "Planner", "People", "Store"];
  const kind = (v: string) => { const g = /[0-9a-f]{8}-[0-9a-f-]{27}/i.exec(v)?.[0].toLowerCase(); return !v ? "none" : g ? `${v.length > g.length ? `${v.slice(0, v.toLowerCase().indexOf(g)).replace(/[^a-z-]/gi, "") || "?"} + ` : ""}${APPS[g] ?? "id of another app"}` : /^[a-z][a-z_-]{2,40}$/i.test(v) ? v : "other"; };
  const wrap = document.querySelector<HTMLElement>("[data-tid=app-bar-wrapper]"), title = document.title.replace(/^\(\d+\)\s*/, "").split(" | ")[0].trim();
  const out = [`size of the page: ${innerWidth} × ${innerHeight}, shown as ${document.visibilityState}`, `the page is on: ${WORDS.includes(title) ? title : "something else"}; address ${location.pathname.replace(/[^/a-z0-9]/gi, "")}${location.hash ? ` with ${location.hash.split("/").slice(0, 3).join("/").replace(/[^#/a-z]/gi, "")}` : ""}`, `bar: ${wrap ? `${Math.round(wrap.getBoundingClientRect().width)} × ${Math.round(wrap.getBoundingClientRect().height)}` : "not found"}, ${document.querySelectorAll("[role=navigation]").length} navigation areas`];
  for (const e of (wrap ?? document.querySelector("[role=navigation]"))?.querySelectorAll<HTMLElement>("button, [role=button], [role=tab], [role=menuitem], a") ?? []) {
    const label = (e.getAttribute("aria-label") ?? "").trim(), word = WORDS.find(w => label === w || label.startsWith(`${w} `) || label.startsWith(`${w},`)), keys = /\((?:Ctrl|Alt|Shift|\+|\d|\s)+\)/.exec(label)?.[0] ?? e.getAttribute("aria-keyshortcuts")?.replace(/[^\w+]/g, "").slice(0, 20) ?? "", b = e.getBoundingClientRect();
    out.push(`button: data-tid ${kind(e.dataset.tid ?? "")}, id ${kind(e.id)}, role ${e.getAttribute("role") ?? e.tagName.toLowerCase()}, label ${word ?? (label ? `text of ${label.length}` : "none")}${keys ? ` ${keys}` : ""}, ${b.width && b.height && b.bottom <= innerHeight + 1 ? "visible" : "not visible"}${/true|page/.test(`${e.getAttribute("aria-selected")}${e.getAttribute("aria-pressed")}${e.getAttribute("aria-current")}`) ? ", chosen" : ""}`);
  }
  return out;
}
