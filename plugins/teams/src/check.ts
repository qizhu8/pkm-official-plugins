/**
 * "Check what PKM can read": looks once at the open Teams page and says how it is built, so that reading can be built on
 * facts. The report holds counts, field names and kinds of values. Never a name, a text, an id, an address or a token.
 *
 * - Fields of records are named only when many records have them; a table keyed by data (people, ids) is only counted.
 * - A value is reduced to its kind (`text 3–80`, `time`, `chat id 19…thread.v2`). Words are shown only from the list below.
 * - The sign-in storage of the page (localStorage) is not opened at all.
 * - `leaks` looks at the finished report once more, outside the page. What does not look like structure stops it.
 *
 * `inspect` runs in the page: it must not use anything from outside itself.
 */

/** Words of Teams' own structure that may be shown. Everything else becomes `?`. */
export const WORDS = `teams react web client manager conversation conversations chat chats channel channels message messages replychain replychains reply chain metadata folder folders user users profile profiles
 contact contacts capi capiv people presence activity activities notification notifications draft drafts file files calendar meeting meetings team thread threads space topic streamofnotes notes group groups one oneonone
 list item items tree header pane viewport body content title name author time timestamp unread read status icon badge count filter filters search section sections pinned favorites favorite recent recentchats
 mutedchats meetingchats teamsandchannels quickviews userdefined muted hidden app apps bar button menu more options new send compose editor ck ckeditor input box left rail right side slot wrapper container layout virtual
 loader loading avatar image attachment attachments reaction reactions summary mention mentions link preview card day divider last first entity entities sync store db cache settings config tenant home orgid
 primary secondary main self owner admin member members general type text html richtext control event call en us gb de fr zh cn hans hant ja ko es it pt br v1 v2 v3 true false idna me trigger ms searchux dnd live region id by key index`
  .split(/\s+/);

export interface Report {
  page: Record<string, string | number | boolean>;
  databases: string[];
  stores: string[];
  shapes: Record<string, string[]>;
  facts: Record<string, string | number>;
  marks: string[];
}

export async function inspect(words: string[]): Promise<Report> {
  const known = new Set(words), began = performance.now(), MOST = 2000;
  const mask = (s: string) => s.slice(0, 200).replace(/[^\W_]+/g, part => /^\d+$/.test(part) ? "#"
    : known.has(part.toLowerCase()) || part.split(/(?<=[a-z])(?=[A-Z])/).every(w => known.has(w.toLowerCase())) ? part : "?").replace(/[^\x20-\x7e]/g, "?");
  const idKind = (s: string): string | null => {
    const m = /^19:(meeting_)?[^@]*@(thread\.v2|thread\.tacv2|thread\.skype|unq\.gbl\.spaces)(;messageid=\d+)?$/.exec(s);
    if (m) return `chat id 19:${m[1] ? "meeting_" : ""}…@${m[2]}${m[3] ? ";message" : ""}`;
    if (/^48:[a-z]+$/.test(s)) return known.has(s.slice(3)) ? `chat id ${s}` : "chat id 48:?";
    if (/^8:orgid:[0-9a-f-]{36}$/i.test(s)) return "person id 8:orgid";
    if (/^(8|28|4):/.test(s)) return `id ${s.split(":")[0]}:…`;
    return null;
  };
  const kindOf = (v: unknown): string => {
    if (v === null) return "null";
    if (typeof v === "boolean") return String(v);
    if (typeof v === "number") return v > 1.4e12 && v < 2.5e12 ? "time ms" : v > 1.4e9 && v < 2.5e9 ? "time s" : v === 0 ? "0" : Number.isInteger(v) ? "whole number" : "number";
    if (Array.isArray(v)) return "list";
    if (typeof v === "object") return v instanceof Date ? "date" : "record";
    if (typeof v !== "string") return typeof v;
    if (v === "") return "empty text";
    const id = idKind(v);
    if (id) return id;
    if (/^1\d{12}(;1?\d*;.*)?$/.test(v)) return v.includes(";") ? "times joined by ;" : "time ms as text";
    if (/^\d{4}-\d\d-\d\dT[\d:.]+Z?$/.test(v)) return "ISO time";
    if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(v)) return "guid";
    if (/^\d+$/.test(v)) return "digits";
    if (/^https?:/.test(v)) return "address";
    if (/^\s*[[{]/.test(v)) return "JSON text";
    if (/^\s*</.test(v)) return "HTML text";
    return v.length < 24 && known.has(v.toLowerCase()) ? `"${v}"` : "text";
  };

  // ---- shapes of records
  interface Seen { n: number; kinds: Map<string, number>; min: number; max: number }
  // A key is a field's name when it looks like one and many records have it. Ids and the like count as one key, `*`.
  const isName = (k: string) => /^[a-z_$][A-Za-z_$]*\d{0,2}$/.test(k) && k.length <= 40;
  const shape = (records: unknown[]): string[] => {
    const fields = new Map<string, Seen>(), children = new Map<string, Map<string, number>>(), parents = new Map<string, number>();
    const walk = (v: unknown, path: string, depth: number) => {
      if (!v || typeof v !== "object" || v instanceof Date) return;
      if (Array.isArray(v)) { for (const x of v.slice(0, 5)) { note(x, `${path}[]`); walk(x, `${path}[]`, depth + 1); } return; }
      if (depth > 4) return;
      parents.set(path, (parents.get(path) ?? 0) + 1);
      const keys = children.get(path) ?? new Map<string, number>();
      children.set(path, keys);
      for (const [key, x] of Object.entries(v).slice(0, 300)) {
        const k = isName(key) ? key : "*";
        keys.set(k, (keys.get(k) ?? 0) + 1);
        if (keys.size > 400) break;
        note(x, `${path}.${k}`);
        walk(x, `${path}.${k}`, depth + 1);
      }
    };
    const note = (v: unknown, path: string) => {
      const f = fields.get(path) ?? { n: 0, kinds: new Map(), min: Infinity, max: 0 };
      fields.set(path, f);
      f.n++;
      const kind = kindOf(v);
      f.kinds.set(kind, (f.kinds.get(kind) ?? 0) + 1);
      const size = typeof v === "string" ? v.length : Array.isArray(v) ? v.length : -1;
      if (size >= 0) { f.min = Math.min(f.min, size); f.max = Math.max(f.max, size); }
    };
    for (const r of records) walk(r, "", 0);
    const out: string[] = [];
    const tell = (path: string, label: string, depth: number) => {
      const keys = children.get(path);
      if (!keys) return;
      const total = parents.get(path) ?? 1, need = Math.max(3, Math.ceil(total * 0.05));
      const usual = [...keys].some(([k, n]) => k !== "*" && n > total / 2);
      const names = [...keys].filter(([k, n]) => k === "*" || n >= need || total < 3 && known.has(k.toLowerCase()));
      // Ids beside words, very many keys, or none that most records have: the keys are data, such as people.
      const data = keys.has("*") || keys.size > 120 || keys.size > 15 && !usual || names.length < keys.size / 3;
      const told = data ? names.filter(([k, n]) => k === "*" || n > total * 0.5 || known.has(k.toLowerCase())) : names;
      for (const [k] of told) {
        const at = `${path}.${k}`, f = fields.get(at)!, shown = label ? `${label}.${k}` : k;
        const kinds = [...f.kinds].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([kind, n]) => `${kind} ${n}`).join(", ");
        out.push(`${shown}: in ${f.n} of ${total}: ${kinds}${f.max > 0 && f.min !== Infinity ? ` (size ${f.min}–${f.max})` : ""}`);
        tell(at, shown, depth + 1);
        const list = fields.get(`${at}[]`);
        if (list) {
          out.push(`${shown}[]: ${[...list.kinds].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([kind, n]) => `${kind} ${n}`).join(", ")}`);
          tell(`${at}[]`, `${shown}[]`, depth + 1);
        }
      }
      const rest = keys.size - told.length;
      if (rest > 0) out.push(`${label || "record"}: ${rest} more keys, not shown`);
    };
    tell("", "", 0);
    return out.slice(0, 160);
  };

  // ---- databases, read only
  const wait = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const open = (name: string) => new Promise<IDBDatabase | null>(resolve => {
    const r = indexedDB.open(name);
    // It is there already: an upgrade would mean that we are making one.
    r.onupgradeneeded = () => { r.transaction?.abort(); };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); resolve(r.result); };
    r.onerror = r.onblocked = () => resolve(null);
  });
  const out: Report = { page: {}, databases: [], stores: [], shapes: {}, facts: {}, marks: [] };
  const names = (await indexedDB.databases()).map(d => d.name ?? "").filter(Boolean);
  const groups = new Map<string, number>();
  for (const n of names) groups.set(mask(n), (groups.get(mask(n)) ?? 0) + 1);
  out.databases = [...groups].sort().slice(0, 80).map(([n, c]) => `${n}${c > 1 ? ` ×${c}` : ""}`);
  const read = async (db: IDBDatabase, store: string, most: number) => {
    const s = db.transaction(store, "readonly").objectStore(store);
    return { count: await wait(s.count()), records: await wait(s.getAll(undefined, most)) as Array<Record<string, any>> };
  };
  let chats: Array<Record<string, any>> = [], folders: Array<Record<string, any>> = [], chains: Array<Record<string, any>> = [];
  const wanted = names.filter(n => /conversation|folder|replychain/i.test(n)).slice(0, 24);
  for (const name of wanted) {
    const db = await open(name);
    if (!db) { out.stores.push(`${mask(name)}: cannot be opened`); continue; }
    try {
      for (const store of [...db.objectStoreNames].slice(0, 12)) {
        const s = db.transaction(store, "readonly").objectStore(store), key = Array.isArray(s.keyPath) ? s.keyPath.map(mask).join(" + ") : s.keyPath ? mask(String(s.keyPath)) : "none";
        const list = /^conversations$/i.test(store) ? chats : /^folders$/i.test(store) ? folders : /^replychains$/i.test(store) ? chains : null;
        const { count, records } = await read(db, store, list === chats ? MOST : list ? 400 : 0);
        out.stores.push(`${mask(name)} › ${mask(store)}: ${count} records, key ${key}, ${s.indexNames.length} indexes`);
        if (list) for (const r of records) list.push(r);
      }
    } catch (error) { out.stores.push(`${mask(name)}: ${(error as Error).name}`); } finally { db.close(); }
  }
  // The same chat may be in several databases (one per language): the newest counts.
  const at = (c: Record<string, any>) => Number(c.lastMessageTimeUtc) || Date.parse(c.lastMessageTimeUtc) || Number(c.lastMessage?.id) || Date.parse(c.lastMessage?.composetime ?? c.lastMessage?.composeTime) || 0;
  const byId = new Map<string, Record<string, any>>();
  for (const c of chats) { const id = String(c.id ?? ""); if (!byId.has(id) || at(c) > at(byId.get(id)!)) byId.set(id, c); }
  chats = [...byId.values()];
  out.shapes = { conversations: shape(chats), folders: shape(folders), replychains: shape(chains) };

  // ---- can the list be made of it?
  const count = (label: string, n: number | string) => { out.facts[label] = n; };
  const filled = (v: unknown) => typeof v === "string" && v.trim() !== "";
  const kinds = new Map<string, number>();
  for (const [id, c] of byId) { const k = `${idKind(id) ?? "other id"} / ${typeof c.threadProperties?.threadType === "string" ? kindOf(c.threadProperties.threadType) : "no threadType"}`; kinds.set(k, (kinds.get(k) ?? 0) + 1); }
  for (const [k, n] of [...kinds].sort((a, b) => b[1] - a[1]).slice(0, 14)) count(`chats: ${k}`, n);
  const real = chats.filter(c => !/^48:(?!notes$)/.test(String(c.id)) && c.threadProperties?.isDeleted !== true && c.threadProperties?.isDeleted !== "true");
  count("chats without system ones and deleted ones", real.length);
  count("with a ready title (chatTitle.shortTitle)", real.filter(c => filled(c.chatTitle?.shortTitle)).length);
  count("with a topic (threadProperties.topic)", real.filter(c => filled(c.threadProperties?.topic)).length);
  count("with neither", real.filter(c => !filled(c.chatTitle?.shortTitle) && !filled(c.threadProperties?.topic)).length);
  count("with a last time", real.filter(c => at(c) > 0).length);
  count("with a last message", real.filter(c => c.lastMessage && typeof c.lastMessage === "object").length);
  count("whose last message has text", real.filter(c => filled(c.lastMessage?.content)).length);
  count("whose last message has a sender's name", real.filter(c => Object.keys(c.lastMessage ?? {}).some(k => /^(im|from)?displayname/i.test(k) && filled(c.lastMessage[k]))).length);
  const now = Date.now(), newest = Math.max(0, ...real.map(at));
  count("newest activity, minutes ago", newest ? Math.round((now - newest) / 60_000) : "none");
  for (const [label, days] of [["today or yesterday", 2], ["in 30 days", 30], ["in 365 days", 365]] as const) count(`active ${label}`, real.filter(c => at(c) > now - days * 86_400_000).length);
  // Where the read mark may be.
  const horizon = (c: Record<string, any>) => { for (const p of [c.properties, c.threadProperties, c]) for (const k of Object.keys(p ?? {})) if (/^consumptionhorizon$/i.test(k)) return p[k]; return undefined; };
  const readTo = (c: Record<string, any>) => { const h = horizon(c); return typeof h === "string" ? Number(h.split(";")[0]) : Number(h?.originalArrivalTime ?? h?.messageId) || 0; };
  count("with a read mark (consumptionhorizon)", real.filter(c => horizon(c) !== undefined).length);
  count("unread by that mark", real.filter(c => readTo(c) > 0 && (Number(c.lastMessage?.id) || at(c)) > readTo(c)).length);
  // Are new messages of chats nobody opened in the message store?
  const chained = new Set(chains.map(c => String(c.conversationId ?? c.conversationid ?? "")));
  count("of the 20 newest chats, with messages stored", real.sort((a, b) => at(b) - at(a)).slice(0, 20).filter(c => chained.has(String(c.id))).length);
  count("message chains looked at", chains.length);

  // ---- what the page shows
  const all = (selector: string) => document.querySelectorAll(selector).length;
  const lines = [...document.querySelectorAll<HTMLElement>("[role=treeitem]")];
  const ids = [...byId.keys()].filter(id => id.length > 12);
  const attributes = (e: Element) => [e, ...e.querySelectorAll("*")].flatMap(x => [...x.attributes].map(a => a.value)).join("\n");
  const me = document.getElementById("idna-me-control-avatar-trigger"), label = me?.getAttribute("aria-label") ?? "";
  const own = byId.get("48:notes")?.chatTitle?.shortTitle;
  Object.assign(out.page, {
    browser: /(Edg|Chrome)\/\d+/.exec(navigator.userAgent.replace(/Chrome\/\d+(?=.*Edg)/, ""))?.[0] ?? "other",
    host: ["teams.cloud.microsoft", "teams.microsoft.com"].includes(location.hostname) ? location.hostname : "other", language: mask(document.documentElement.lang || "none"),
    visible: document.visibilityState === "visible", focused: document.hasFocus(), "service worker": !!navigator.serviceWorker?.controller,
    "lines in the chat list": lines.length, "lines that carry a chat id": lines.filter(l => { const text = attributes(l); return ids.some(id => text.includes(id)); }).length,
    "message panes": all("[id^=message-pane-layout-]"), "messages shown": all("[id^=message-body-]"), "chat headers": all("[id^=chat-header-]"), "message boxes": all("[id^=new-message-]"),
    "account button": !me ? "none" : `label of ${label.length}${/@/.test(label) ? ", with an address" : ""}${filled(own) && label.includes(String(own).replace(/\s*[(（].*$/, "")) ? ", with the name" : ""}`,
    "own chat's title": filled(own) ? `text of ${String(own).length}` : "none",
  });
  const marks = new Map<string, number>();
  for (const e of document.querySelectorAll("[data-tid]")) { const t = mask(e.getAttribute("data-tid") ?? ""); marks.set(t, (marks.get(t) ?? 0) + 1); }
  out.marks = [...marks].filter(([t]) => /[a-z]{2}/i.test(t.replace(/\?/g, ""))).sort((a, b) => b[1] - a[1]).slice(0, 80).map(([t, n]) => `${t} ×${n}`);
  out.page["milliseconds this took"] = Math.round(performance.now() - began);
  return out;
}

/**
 * Whether the page shows the chat list, and who is signed in as Teams says it (shown to the user in PKM's settings only).
 * Runs in the page.
 */
export async function ready(): Promise<{ lines: number; chats: number; account: string }> {
  const lines = document.querySelectorAll("[role=treeitem]").length;
  const wait = <T>(r: IDBRequest<T>) => new Promise<T | null>(resolve => { r.onsuccess = () => resolve(r.result); r.onerror = () => resolve(null); });
  let name = "", chats = 0;
  for (const { name: db } of await indexedDB.databases()) {
    if ( !db || !/conversation-manager/.test(db)) continue;
    const r = indexedDB.open(db);
    r.onupgradeneeded = () => r.transaction?.abort();
    const d = await wait(r);
    if (!d) continue;
    try {
      const store = d.transaction("conversations", "readonly").objectStore("conversations"), count = wait(store.count()), own = wait(store.get("48:notes"));
      chats += await count ?? 0;
      name ||= String((await own as any)?.chatTitle?.shortTitle ?? "");
    } catch { /* built otherwise */ } finally { d.close(); }
  }
  const label = document.getElementById("idna-me-control-avatar-trigger")?.getAttribute("aria-label") ?? "";
  const address = /[\w.+-]+@[\w-]+(\.[\w-]+)+/.exec(label)?.[0] ?? "";
  return { lines, chats, account: [name, address].filter(Boolean).join(" · ").slice(0, 120) || label.slice(0, 120) };
}

/** What in a finished report does not look like structure. Anything found: the report is not shown. */
export function leaks(report: Report): string[] {
  const found: string[] = [], look = (s: string) => {
    const rest = s.replace(/8:orgid|19:(meeting_)?…@(thread\.v2|thread\.tacv2|thread\.skype|unq\.gbl\.spaces)/g, "");
    if (/@|https?:|eyJ|\d{8,}|[0-9a-f]{12,}|[^\x20-\x7e…–×›]/i.test(rest) || s.length > 400) found.push(s.slice(0, 12));
  };
  for (const [k, v] of [...Object.entries(report.page), ...Object.entries(report.facts)]) { look(k); look(String(v)); }
  for (const s of [...report.databases, ...report.stores, ...report.marks, ...Object.values(report.shapes).flat()]) look(s);
  return found;
}
