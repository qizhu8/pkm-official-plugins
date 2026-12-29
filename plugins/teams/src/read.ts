/**
 * What runs in the Teams page (Teams on the web, 2026-12). Each function runs there on its own: it must not use anything
 * from outside itself. They read the page and what Teams stored in the browser. The only thing one of them does to the
 * page is to leave a chat that Teams opened by itself (`ready`).
 *
 * Teams keeps a database for each kind of data, person and language: `Teams:conversation-manager:react-web-client:
 * <tenant>:<person>:<language>` with the store `conversations`. Store names may get a number (`replychains-3`), so they are
 * looked for by pattern, and every reader says `why` when it does not find what it knows, instead of guessing.
 */

export interface Ready { /** Teams' own page is there: its left bar, or the list. */ page: boolean; lines: number; /** Real ones: Teams' own entries are there before the first chat has arrived. */ chats: number; account: string; /** Chats open in the page now, and whether one was left just now. */ open: number; left: string }

/** Fixed ids of Teams' own apps in its left bar. Calls first: it is part of Teams, Calendar brings Outlook with it. */
export const QUIET_PAGES = ["20c3440d-c67e-4420-9f80-0e50c39693df", "ef56c0de-36fc-4ef8-b417-3d82ba9d073c"];

/** Is the list there, who is signed in, and is a chat open? Then the page goes elsewhere: an open chat may count as read. */
export async function ready(pages: string[]): Promise<Ready> {
  const lines = document.querySelectorAll("[role=treeitem]").length;
  const wait = <T>(r: IDBRequest<T>) => new Promise<T | null>(resolve => { r.onsuccess = () => resolve(r.result); r.onerror = () => resolve(null); });
  let name = "", chats = 0;
  for (const { name: db } of await indexedDB.databases()) {
    if (!db || !/:conversation-manager:/.test(db)) continue;
    const r = indexedDB.open(db);
    r.onupgradeneeded = () => r.transaction?.abort();
    const d = await wait(r);
    if (!d) continue;
    try {
      const kept = [...d.objectStoreNames].find(s => /^conversations(-v?\d+)?$/.test(s)) ?? "", store = d.transaction(kept, "readonly").objectStore(kept), count = wait(store.count(IDBKeyRange.bound("19:", "19;"))), own = wait(store.get("48:notes"));
      chats += await count ?? 0;
      name ||= String((await own as any)?.chatTitle?.shortTitle ?? "");
    } catch { /* built otherwise */ } finally { d.close(); }
  }
  const label = document.getElementById("idna-me-control-avatar-trigger")?.getAttribute("aria-label") ?? "";
  const address = /[\w.+-]+@[\w-]+(\.[\w-]+)+/.exec(label)?.[0] ?? "";
  const button = (id: string) => document.getElementById(id) ?? document.querySelector<HTMLElement>(`[data-tid$="${id}"]`);
  const open = document.querySelectorAll("[id^=chat-header-], [id^=channel-header-], [id^=message-pane-layout-], [id^=new-message-]").length;
  let left = "";
  if (open) for (const id of pages) {
    const e = button(id);
    if (!e) continue;
    e.click();
    left = id;
    break;
  }
  return { page: lines > 0 || pages.some(button), lines, chats, account: [name, address].filter(Boolean).join(" · ").slice(0, 120) || label.slice(0, 120), open, left };
}

export type Kind = "person" | "group" | "meeting" | "channel";
export interface Chat { id: string; kind: Kind; /** Empty: Teams has no name for it here. */ name: string; /** Last activity, 0: none known. */ at: number; unread: boolean; /** A channel the user shows or follows in their list. */ near?: boolean; /** How many are unread; missing: at least one, or not known. */ count?: number }
/** Part of Teams' own left side: what is pinned, and the user's groups. `cut`: Teams has stored only the first ones here. */
export interface Group { id: string; name: string; pinned: boolean; ids: string[]; cut?: boolean }
/** `marked`: the user marked it as unread (Teams keeps a mark of its own for that). */
export interface Look { id: string; at: number; read: number; mine: boolean; from: string; marked?: string }
export type Reading = { ok: false; why: string } | { ok: true; total: number; chats: Chat[]; looks: Look[]; names: Record<string, number>; groups?: Group[]; /** For the check: how many records were left out or lost something, and why. */ left?: Record<string, number> };

/**
 * The chats. Without `ids`: all of them, for the page where the user chooses. With `ids`: only these are read, for new
 * messages; `withSections`: also which chats stand in which section now. `why`: Teams stores them otherwise than PKM knows.
 */
export async function chats(ids: string[] | null, withSections = false): Promise<Reading> {
  const wait = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const open = (name: string) => new Promise<IDBDatabase | null>(resolve => {
    const r = indexedDB.open(name);
    r.onupgradeneeded = () => r.transaction?.abort();
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); resolve(r.result); };
    r.onerror = r.onblocked = () => resolve(null);
  });
  const all = (await indexedDB.databases()).map(d => d.name ?? ""), own = all.filter(n => /:conversation-manager:/.test(n));
  if (!own.length) return { ok: false, why: "no database of chats" };
  type Raw = Record<string, any>;
  const text = (v: unknown) => typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  /** A name: not JSON, not an id. */
  const name = (v: unknown) => { const t = text(v); return /^[[{<]/.test(t) || /^(19|8|48|28):/.test(t) ? "" : t.slice(0, 80); };
  const time = (v: unknown) => { const n = typeof v === "number" ? v : /^\d{13}$/.test(text(v)) ? Number(v) : /^\d{4}-/.test(text(v)) ? Date.parse(text(v)) : 0; return n > 1.2e12 && n < 4e12 ? n : 0; };
  const last = (c: Raw) => Math.max(time(c.lastMessageTimeUtc), time(c.lastMessage?.id), time(c.lastMessage?.originalArrivalTime ?? c.lastMessage?.originalarrivaltime), time(c.lastMessage?.composeTime ?? c.lastMessage?.composetime));
  const known = new Map<string, Raw>(), me = new Set<string>();
  let total = 0, stores = 0, odd = 0;
  for (const n of own) {
    const db = await open(n);
    if (!db) continue;
    try {
      // The name, or the name with a number when a new version of Teams moved it.
      const names = [...db.objectStoreNames], store = names.find(s => s === "conversations") ?? names.find(s => /^conversations-v?\d+$/.test(s));
      if (!store) continue;
      stores++;
      const s = db.transaction(store, "readonly").objectStore(store);
      const [count, records] = await Promise.all([wait(s.count()), ids ? Promise.all(ids.map(id => wait(s.get(id)))) : wait(s.getAll())]);
      total = Math.max(total, count);
      const person = /:([0-9a-f]{8}-[0-9a-f-]{27}):[a-z-]+$/i.exec(n)?.[1];
      if (person) me.add(`8:orgid:${person}`);
      for (const c of records as Raw[]) {
        if (!c) continue;
        if (typeof c.id !== "string" || typeof c.threadProperties !== "object") { odd++; continue; }
        // The same chat in another language's database: the newer one.
        if (!known.has(c.id) || last(c) > last(known.get(c.id)!)) known.set(c.id, c);
      }
    } finally { db.close(); }
  }
  if (!stores) return { ok: false, why: "no store of chats" };
  if (!total) return { ok: false, why: "no chats stored" };
  if (odd > known.size || (!ids && ![...known.values()].some(c => last(c)))) return { ok: false, why: "chats are stored differently" };

  // ---- pinned ones and the user's sections. Kinds that Teams makes by itself (recent, meetings, muted) only repeat others.
  const sections = async (): Promise<Group[]> => {
    const folders = new Map<string, Raw>();
    for (const n of all.filter(n => /:conversation-folder-manager:/.test(n))) {
      const db = await open(n);
      if (!db) continue;
      try {
        for (const store of [...db.objectStoreNames].filter(s => /^folders/.test(s))) for (const f of await wait(db.transaction(store, "readonly").objectStore(store).getAll()) as Raw[]) {
          if (typeof f?.id !== "string" || !Array.isArray(f.conversations)) continue;
          // The same one in two stores or languages: the one that names more.
          const had = folders.get(f.id);
          if (!had || f.conversations.length > had.conversations.length) folders.set(f.id, { ...had, ...f });
        }
      } catch { /* built otherwise */ } finally { db.close(); }
    }
    const order = (f: Raw) => { for (const k of Object.keys(f)) if (/^(order|sortorder|index|position|rank)$/i.test(k) && Number.isFinite(Number(f[k]))) return Number(f[k]); return Number(f.createdTime) || 0; };
    return [...folders.values()].filter(f => f.isDeleted !== true && !/^(RecentChats|MeetingChats|MutedChats|QuickViews|TeamsAndChannels|Chats|Channels|Communities)$/i.test(String(f.folderType))).sort((a, b) => order(a) - order(b)).map(f => {
      const ids = [...new Set((f.conversations as Raw[]).map(c => text(c?.id)).filter(id => /^19:/.test(id)))];
      return { id: f.id, name: text(f.name).slice(0, 60), pinned: /^favou?rites$/i.test(String(f.folderType)), ids, ...((f.conversations as Raw[]).length >= 10 ? { cut: true } : {}) };
    }).sort((a, b) => Number(b.pinned) - Number(a.pinned));
  };
  const horizon = (c: Raw) => time(text(c.properties?.consumptionhorizon).split(";")[0]);
  const by = (c: Raw) => { const m = c.lastMessage ?? {}; for (const k of ["creator", "from", "fromUserId", "imdisplaynameId"]) { const id = /8:orgid:[0-9a-f-]{36}/i.exec(text(m[k]))?.[0]; if (id) return id; } return ""; };
  const called = (c: Raw) => { for (const [k, v] of Object.entries(c.lastMessage ?? {})) if (/^(im|from)?display_?name(intoken)?$/i.test(k) && name(v)) return name(v); return ""; };
  const mine = (c: Raw) => c.lastMessage?.isSentByCurrentUser === true || me.has(by(c));
  if (ids) return { ok: true, total, chats: [], names: {}, ...(withSections ? { groups: await sections() } : {}), looks: [...known.values()].map(c => ({ id: c.id, at: last(c), read: horizon(c), mine: mine(c), from: called(c), ...(text(c.properties?.consumptionHorizonBookmark) ? { marked: text(c.properties.consumptionHorizonBookmark) } : {}) })) };

  const left: Record<string, number> = { "records": known.size + odd, "left out: no id or no thread data": odd, "left out: Teams' own entries, not chats": [...known.keys()].filter(id => !/^19:/.test(id)).length, "left out: deleted": [...known.values()].filter(c => /^19:/.test(c.id) && String(c.threadProperties?.isdeleted ?? c.threadProperties?.isDeleted) === "true").length };
  // Many records have no last message, although something was written there: then the newest one that Teams has stored counts, else how far the
  // user has read. (The record's version, and the time of an entry in a section, also change without a message: not used.)
  const later = new Map<string, number>(), without = [...known.values()].filter(c => /^19:/.test(c.id) && !last(c)).map(c => String(c.id));
  if (without.length) for (const n of all.filter(n => /:replychain-manager:/.test(n))) {
    const db = await open(n);
    if (!db) continue;
    try {
      for (const store of [...db.objectStoreNames].filter(s => /^replychains(-v?\d+)?$/.test(s))) {
        const s = db.transaction(store, "readonly").objectStore(store);
        if (!Array.isArray(s.keyPath) || s.keyPath[0] !== "conversationId") continue;
        const found = await Promise.all(without.map(id => wait(s.openCursor(IDBKeyRange.bound([id], [id, []]), "prev"))));
        found.forEach((f, i) => { const at = time(f?.value?.latestDeliveryTime) || time(f?.value?.replyChainId); if (at > (later.get(without[i]) ?? 0)) later.set(without[i], at); });
      }
    } catch { /* built otherwise */ } finally { db.close(); }
  }
  const stored = later.size;
  for (const id of without) if (!later.get(id)) { const h = horizon(known.get(id)!); if (h) later.set(id, h); }
  Object.assign(left, { "without a last message": without.length, "their time from stored messages": stored, "their time from the read mark": later.size - stored, "no time known": without.length - later.size });

  const groups = await sections();

  // ---- names: Teams' own title; for people without one the last sender, the people it knows, or the line in the list
  const people = new Map<string, string>(), names: Record<string, number> = { title: 0, topic: 0, person: 0, line: 0, none: 0 };
  for (const c of known.values()) if (by(c) && called(c) && !me.has(by(c))) people.set(by(c), called(c));
  const others = (c: Raw): string[] => {
    const list = Array.isArray(c.members) ? c.members.map((m: Raw) => text(m?.id)) : [];
    const pair = /^19:([0-9a-f-]{36})_([0-9a-f-]{36})@unq/i.exec(c.id);
    return [...new Set([...list, ...(pair ? [`8:orgid:${pair[1]}`, `8:orgid:${pair[2]}`] : [])])].filter(id => /^8:orgid:/.test(id) && !me.has(id));
  };
  const real = [...known.values()].filter(c => /^19:/.test(c.id) && String(c.threadProperties?.isdeleted ?? c.threadProperties?.isDeleted) !== "true");
  const missing = new Set(real.filter(c => c.threadProperties.threadType === "chat" && !name(c.chatTitle?.shortTitle) && !name(c.threadProperties.topic)).flatMap(c => others(c).slice(0, 4)).filter(id => !people.has(id)));
  if (missing.size) for (const n of all.filter(n => /:(profiles|people-[^:]*|[^:]*contacts-manager|[^:]*users?-manager)(:|$)/.test(n)).slice(0, 8)) {
    const db = await open(n);
    if (!db) continue;
    try {
      for (const store of [...db.objectStoreNames].slice(0, 6)) {
        const s = db.transaction(store, "readonly").objectStore(store), first = await wait(s.openCursor());
        const key = text(first?.primaryKey), form = /^8:orgid:/.test(key) ? (id: string) => id : /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(key) ? (id: string) => id.slice(8) : null;
        if (!form || !first || !Object.keys(first.value ?? {}).some(k => /^displayname$/i.test(k))) continue;
        const list = [...missing].filter(id => !people.has(id)).slice(0, 600);
        const found = await Promise.all(list.map(id => wait(s.get(form(id)))));
        list.forEach((id, i) => { const v = found[i] as Raw, k = Object.keys(v ?? {}).find(k => /^displayname$/i.test(k)); if (k && name(v[k])) people.set(id, name(v[k])); });
      }
    } catch { /* built otherwise */ } finally { db.close(); }
  }
  const lines = new Map<string, string>();
  for (const line of document.querySelectorAll<HTMLElement>("[role=treeitem]")) {
    const id = /19:[\w-]+@[\w.]+/.exec([line, ...line.querySelectorAll("*")].flatMap(e => [...e.attributes].map(a => a.value)).join("\n"))?.[0];
    const title = line.querySelector("[id*=title], [data-tid*=title]")?.textContent;
    if (id && name(title)) lines.set(id, name(title));
  }
  const out: Chat[] = [];
  for (const c of real) {
    const p = c.threadProperties, type = p.threadType, channel = type === "space" || type === "topic" || /@thread\.(tacv2|skype)$/.test(c.id), left = others(c);
    const kind: Kind = channel ? "channel" : type === "meeting" || /^19:meeting_/.test(c.id) ? "meeting" : /@unq\./.test(c.id) || (Array.isArray(c.members) && c.members.length <= 2 && !name(p.topic)) ? "person" : "group";
    let called = "", how = "none";
    const say = (h: string, v: string) => { if (!called && v) { called = v; how = h; } };
    if (channel) {
      // A team is its first channel; a channel belongs to a team.
      const team = name(p.spaceThreadTopic) || name(known.get(text(p.spaceId) || text(c.parentId))?.threadProperties?.spaceThreadTopic), topic = name(p.topic) || (type === "space" ? "General" : "");
      say("topic", team && topic ? `${team} › ${topic}` : team || topic);
    } else {
      if (kind === "meeting") say("topic", name(p.topic));
      say("title", name(c.chatTitle?.shortTitle));
      say("topic", name(p.topic));
      say("line", lines.get(c.id) ?? "");
      say("person", left.map(id => people.get(id) ?? "").filter(Boolean).slice(0, 3).join(", "));
    }
    names[how]++;
    out.push({ id: c.id, kind, name: called, at: last(c) || (later.get(c.id) ?? 0), unread: horizon(c) > 0 && last(c) > horizon(c) && !mine(c), ...(channel && (String(c.properties?.favorite) === "true" || String(c.properties?.isfollowed) === "true" || String(c.properties?.ispinned) === "true") ? { near: true } : {}) });
  }
  const meetings = out.filter(c => c.kind === "meeting"), raw = (id: string) => known.get(id)?.threadProperties ?? {};
  Object.assign(left, { "meeting chats": meetings.length, "meeting chats without a name": meetings.filter(c => !c.name).length, "meeting chats without a time": meetings.filter(c => !c.at).length, "meeting chats marked hidden": meetings.filter(c => String(raw(c.id).hidden) === "true").length, "chats marked hidden, shown all the same": out.filter(c => String(raw(c.id).hidden) === "true").length,
    "in a group, without a record here": new Set(groups.flatMap(g => g.ids).filter(id => !known.has(id))).size, "left out: more than 2500": Math.max(0, out.length - 2500) });
  // In a group, but Teams has no record of it here: shown without a name, never dropped.
  for (const id of new Set(groups.flatMap(g => g.ids))) if (!out.some(c => c.id === id)) out.push({ id, kind: /@thread\.(tacv2|skype)$/.test(id) ? "channel" : /^19:meeting_/.test(id) ? "meeting" : /@unq\./.test(id) ? "person" : "group", name: "", at: 0, unread: false });
  out.sort((a, b) => b.at - a.at);
  return { ok: true, total, chats: [...out.filter(c => groups.some(g => g.ids.includes(c.id))), ...out.filter(c => !groups.some(g => g.ids.includes(c.id)))].slice(0, 2500).sort((a, b) => b.at - a.at), looks: [], names, groups, left };
}
