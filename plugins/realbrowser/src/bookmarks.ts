/**
 * Bookmarks: one tree per identity (`identities/<id>/bookmarks.json`) and one shared by every identity
 * (`bookmarks-shared.json` in the plugin's data). Each tree has the bookmarks bar and "other bookmarks"; the shared
 * tree is shown as the folder "Shared" at the end of every identity's bar. Ids of shared items start with `s:` so one
 * API edits both. Import and export use the Netscape bookmark file format (every browser reads and writes it) and
 * Chrome / Edge's own `Bookmarks` JSON file (read only, from a file the user picked from the list we found).
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface Bookmark { id: string; title: string; url?: string; children?: Bookmark[]; addedAt: number }
export interface Tree { bar: Bookmark[]; other: Bookmark[] }

export const SHARED = "shared";
const MAX_NODES = 20_000;
const MAX_TITLE = 500;
const MAX_URL = 8192;

/** URLs a bookmark may hold: http(s), ftp, file and about:blank; never javascript: or data:. */
export function bookmarkUrl(url: unknown): string {
  if (typeof url !== "string" || !url.trim() || url.length > MAX_URL) throw new Error("a bookmark needs an address (http or https)");
  let u: URL;
  const raw = url.trim();
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`); } catch { throw new Error(`not an address: ${raw.slice(0, 100)}`); }
  if (!["http:", "https:", "ftp:", "file:"].includes(u.protocol) && u.href !== "about:blank") throw new Error(`bookmarks keep http(s) addresses, not ${u.protocol}`);
  return u.href;
}
const title = (t: unknown, fallback = "") => (typeof t === "string" ? t : fallback).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, MAX_TITLE);

function count(list: Bookmark[]): number { return list.reduce((n, b) => n + 1 + (b.children ? count(b.children) : 0), 0); }

export class BookmarkStore {
  private tree: Tree;
  constructor(readonly file: string, private readonly prefix = "") {
    this.tree = { bar: [], other: [] };
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      if (Array.isArray(data?.bar)) this.tree.bar = data.bar;
      if (Array.isArray(data?.other)) this.tree.other = data.other;
    } catch { /* none yet */ }
  }

  get(): Tree { return this.tree; }
  size(): number { return count(this.tree.bar) + count(this.tree.other); }

  private save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.tree, null, 1) + "\n", { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  newId() { return `${this.prefix}${randomUUID().slice(0, 12)}`; }

  /** The list a parent id names: "bar" / "other" (the roots), the store's own root, or a folder. */
  private listOf(parentId: string | undefined): Bookmark[] {
    if (!parentId || parentId === "bar" || parentId === SHARED) return this.tree.bar;
    if (parentId === "other") return this.tree.other;
    const found = this.find(parentId);
    if (!found?.node.children) throw new Error(`no folder ${parentId}`);
    return found.node.children;
  }

  find(id: string): { node: Bookmark; list: Bookmark[]; index: number } | null {
    const walk = (list: Bookmark[]): ReturnType<BookmarkStore["find"]> => {
      for (const [index, node] of list.entries()) {
        if (node.id === id) return { node, list, index };
        if (node.children) { const f = walk(node.children); if (f) return f; }
      }
      return null;
    };
    return walk(this.tree.bar) ?? walk(this.tree.other);
  }

  add(spec: { parentId?: string; title?: string; url?: string; folder?: boolean; index?: number }): Bookmark {
    if (this.size() >= MAX_NODES) throw new Error(`at most ${MAX_NODES} bookmarks`);
    const node: Bookmark = spec.folder ? { id: this.newId(), title: title(spec.title) || "Folder", children: [], addedAt: Date.now() } // i18n-ok: data default
      : { id: this.newId(), title: title(spec.title), url: bookmarkUrl(spec.url), addedAt: Date.now() };
    if (!spec.folder && !node.title) node.title = node.url!;
    const list = this.listOf(spec.parentId);
    const at = Number.isInteger(spec.index) ? Math.max(0, Math.min(list.length, spec.index!)) : list.length;
    list.splice(at, 0, node);
    this.save();
    return node;
  }

  update(id: string, patch: { title?: string; url?: string }): Bookmark {
    const f = this.find(id);
    if (!f) throw new Error(`no bookmark ${id}`);
    if (patch.title !== undefined) f.node.title = title(patch.title) || f.node.title;
    if (patch.url !== undefined && !f.node.children) f.node.url = bookmarkUrl(patch.url);
    this.save();
    return f.node;
  }

  remove(id: string): boolean {
    const f = this.find(id);
    if (!f) return false;
    f.list.splice(f.index, 1);
    this.save();
    return true;
  }

  /** Move within this store (a folder never into itself). */
  move(id: string, parentId: string | undefined, index: number) {
    const f = this.find(id);
    if (!f) throw new Error(`no bookmark ${id}`);
    if (parentId && f.node.children && (parentId === id || (() => { const inner = (l: Bookmark[]): boolean => l.some(b => b.id === parentId || (!!b.children && inner(b.children))); return inner(f.node.children!); })()))
      throw new Error("a folder cannot go into itself");
    const target = this.listOf(parentId);
    f.list.splice(f.index, 1);
    const at = Math.max(0, Math.min(target.length, Number.isInteger(index) ? index : target.length));
    target.splice(at, 0, f.node);
    this.save();
  }

  /** Take a node out (for a move to the other store). */
  take(id: string): Bookmark {
    const f = this.find(id);
    if (!f) throw new Error(`no bookmark ${id}`);
    f.list.splice(f.index, 1);
    this.save();
    return f.node;
  }

  /** Put nodes in (imports, moves from the other store); ids are renewed for this store. */
  put(parentId: string | undefined, nodes: Bookmark[], index?: number): number {
    const fresh = (b: Bookmark): Bookmark => ({ ...b, id: this.newId(), ...(b.children ? { children: b.children.map(fresh) } : {}) });
    const list = this.listOf(parentId);
    const added = nodes.map(fresh);
    if (this.size() + count(added) > MAX_NODES) throw new Error(`at most ${MAX_NODES} bookmarks`);
    list.splice(index ?? list.length, 0, ...added);
    this.save();
    return count(added);
  }

  /** Bookmarks of a URL (for the star in the address field). */
  byUrl(url: string): Bookmark[] {
    const out: Bookmark[] = [];
    const walk = (l: Bookmark[]) => { for (const b of l) { if (b.url === url) out.push(b); if (b.children) walk(b.children); } };
    walk(this.tree.bar); walk(this.tree.other);
    return out;
  }
}

/** Every bookmark with its folder path, for search and for agents. */
export function flatten(tree: Tree, rootNames = { bar: "Bookmarks bar", other: "Other bookmarks" }): Array<{ id: string; title: string; url: string; folder: string }> { // i18n-ok: data
  const out: Array<{ id: string; title: string; url: string; folder: string }> = [];
  const walk = (list: Bookmark[], folder: string) => {
    for (const b of list) b.children ? walk(b.children, `${folder}/${b.title}`) : b.url && out.push({ id: b.id, title: b.title, url: b.url, folder });
  };
  walk(tree.bar, rootNames.bar);
  walk(tree.other, rootNames.other);
  return out;
}

export function search(tree: Tree, query: string, limit = 200) {
  const q = query.trim().toLowerCase();
  const all = flatten(tree);
  return (q ? all.filter(b => b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q) || b.folder.toLowerCase().includes(q)) : all).slice(0, limit);
}

// ---- Netscape bookmark file (HTML) ----------------------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const unesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");

export function toHtml(tree: Tree): string {
  const lines = ["<!DOCTYPE NETSCAPE-Bookmark-file-1>", "<!-- This is an automatically generated file. -->",
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">', "<TITLE>Bookmarks</TITLE>", "<H1>Bookmarks</H1>", "<DL><p>"];
  const write = (list: Bookmark[], depth: number) => {
    const pad = "    ".repeat(depth);
    for (const b of list) {
      const added = Math.floor((b.addedAt || 0) / 1000);
      if (b.children) {
        lines.push(`${pad}<DT><H3 ADD_DATE="${added}">${esc(b.title)}</H3>`, `${pad}<DL><p>`);
        write(b.children, depth + 1);
        lines.push(`${pad}</DL><p>`);
      } else lines.push(`${pad}<DT><A HREF="${esc(b.url ?? "")}" ADD_DATE="${added}">${esc(b.title)}</A>`);
    }
  };
  lines.push(`    <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>`, "    <DL><p>");
  write(tree.bar, 2);
  lines.push("    </DL><p>");
  write(tree.other, 1);
  lines.push("</DL><p>");
  return lines.join("\n") + "\n";
}

/**
 * Parse a Netscape bookmark file. The folder marked PERSONAL_TOOLBAR_FOLDER (or the first folder named like a
 * bookmarks bar) becomes the bar; everything else goes to "other". Addresses that are not http(s) are skipped.
 */
export function parseHtml(html: string): { tree: Tree; skipped: number } {
  if (html.length > 20 * 1024 * 1024) throw new Error("the file is larger than 20 MB");
  if (!/<DL/i.test(html)) throw new Error("not a bookmarks file (no <DL> list)");
  const root: Bookmark = { id: "", title: "", children: [], addedAt: 0 };
  const stack: Bookmark[] = [root];
  let pending: Bookmark | null = null;
  let bar: Bookmark | null = null;
  let skipped = 0, nodes = 0;
  const re = /<DT>\s*<H3([^>]*)>([\s\S]*?)<\/H3>|<DT>\s*<A([^>]*)>([\s\S]*?)<\/A>|<DL[^>]*>|<\/DL>/gi;
  for (const m of html.matchAll(re)) {
    if (++nodes > MAX_NODES) throw new Error(`at most ${MAX_NODES} bookmarks`);
    const top = stack.at(-1)!;
    const added = (attrs: string) => { const a = /ADD_DATE="(\d+)"/i.exec(attrs); return a ? Number(a[1]) * 1000 : Date.now(); };
    if (m[1] !== undefined) {
      pending = { id: "", title: title(unesc(m[2].replace(/<[^>]*>/g, ""))), children: [], addedAt: added(m[1]) };
      if (!bar && (/PERSONAL_TOOLBAR_FOLDER="true"/i.test(m[1]) || /^(bookmarks (bar|toolbar)|favorites bar|书签栏|收藏夹栏)$/i.test(pending.title))) bar = pending;
      top.children!.push(pending);
    } else if (m[3] !== undefined) {
      const href = /HREF="([^"]*)"/i.exec(m[3])?.[1];
      try {
        const url = bookmarkUrl(unesc(href ?? ""));
        top.children!.push({ id: "", title: title(unesc(m[4].replace(/<[^>]*>/g, ""))) || url, url, addedAt: added(m[3]) });
      } catch { skipped++; }
    } else if (/^<DL/i.test(m[0])) {
      if (pending) { stack.push(pending); pending = null; }
      else if (stack.length > 1 || root.children!.length) stack.push(top); // a stray list stays in its parent
    } else if (stack.length > 1) stack.pop();
  }
  const rest = root.children!.filter(b => b !== bar);
  return { tree: { bar: bar?.children ?? [], other: rest }, skipped };
}

// ---- Chrome / Edge `Bookmarks` (JSON) -------------------------------------------------------------------------------

export function parseChrome(text: string): { tree: Tree; skipped: number } {
  let data: any;
  try { data = JSON.parse(text); } catch (error) { throw new Error(`not a Chrome bookmarks file: ${(error as Error).message}`); }
  if (!data?.roots) throw new Error("not a Chrome bookmarks file (no roots)");
  let skipped = 0, nodes = 0;
  const convert = (list: any[]): Bookmark[] => (Array.isArray(list) ? list : []).flatMap((n): Bookmark[] => {
    if (++nodes > MAX_NODES) throw new Error(`at most ${MAX_NODES} bookmarks`);
    // Chrome's date_added counts microseconds since 1601-01-01.
    const addedAt = Number(n?.date_added) ? Math.round(Number(n.date_added) / 1000 - 11_644_473_600_000) : Date.now();
    if (n?.type === "folder") return [{ id: "", title: title(n.name), children: convert(n.children), addedAt }];
    try { const url = bookmarkUrl(n?.url); return [{ id: "", title: title(n.name) || url, url, addedAt }]; } catch { skipped++; return []; }
  });
  const r = data.roots;
  const other = [...convert(r.other?.children)];
  const synced = convert(r.synced?.children);
  if (synced.length) other.push({ id: "", title: title(r.synced?.name, "Mobile bookmarks"), children: synced, addedAt: Date.now() }); // i18n-ok: data
  return { tree: { bar: convert(r.bookmark_bar?.children), other }, skipped };
}

/** Chrome / Edge / Chromium / Brave `Bookmarks` files of this computer's user (each profile). */
export function browserBookmarkFiles(home = os.homedir(), platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env) {
  const bases: Array<{ browser: string; dir: string }> = platform === "win32"
    ? [["Chrome", "Google/Chrome"], ["Edge", "Microsoft/Edge"], ["Chromium", "Chromium"], ["Brave", "BraveSoftware/Brave-Browser"]]
      .map(([browser, rel]) => ({ browser, dir: path.join(env.LOCALAPPDATA ?? path.join(home, "AppData", "Local"), rel, "User Data") }))
    : platform === "darwin"
      ? [["Chrome", "Google/Chrome"], ["Edge", "Microsoft Edge"], ["Chromium", "Chromium"], ["Brave", "BraveSoftware/Brave-Browser"]]
        .map(([browser, rel]) => ({ browser, dir: path.join(home, "Library", "Application Support", rel) }))
      : [["Chrome", "google-chrome"], ["Edge", "microsoft-edge"], ["Chromium", "chromium"], ["Brave", "BraveSoftware/Brave-Browser"]]
        .map(([browser, rel]) => ({ browser, dir: path.join(env.XDG_CONFIG_HOME ?? path.join(home, ".config"), rel) }));
  const out: Array<{ browser: string; profile: string; path: string; bytes: number; modifiedAt: number }> = [];
  for (const { browser, dir } of bases) {
    let profiles: string[] = [];
    try { profiles = fs.readdirSync(dir).filter(n => n === "Default" || /^Profile \d+$/.test(n)); } catch { continue; }
    for (const profile of profiles) {
      const file = path.join(dir, profile, "Bookmarks");
      try { const st = fs.statSync(file); if (st.isFile()) out.push({ browser, profile, path: file, bytes: st.size, modifiedAt: st.mtimeMs }); } catch { /* none */ }
    }
  }
  return out;
}
