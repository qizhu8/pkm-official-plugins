/**
 * Pages are never lost when a window opens again. Whatever the browser makes of "continue where you left off": before it opens, what was open
 * is written down (only addresses, only on this computer, only until all are back); afterwards it is compared, and what is missing is opened by its address.
 *
 * A window by hand only is not connected to anything, so its pages are read where the browser itself keeps them for this very purpose: the
 * session file in its profile. Only on the user's click that opens the window again, and only after it closed (on Windows nobody can read it before).
 * The file is a log of commands (components/sessions in Chromium): a closed window is a line at its end, and what was before is still there.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface Page { url: string; active?: boolean }
export interface PageWindow { pages: Page[] }
export interface Kept { at: number; to: "hand" | "control"; windows: PageWindow[]; /** What did not come back; null: not known. */ missing: string[] | null }

/** Pages a user can miss: not an empty tab. */
export const isPage = (url: string) => !!url && !/^(about:blank|about:srcdoc|(chrome|edge|brave|vivaldi|opera):\/\/(newtab|new-tab-page|new-tab-page-third-party|startpage)\b)/i.test(url) && url !== "https://ntp.msn.com/edge/ntp" && !/^https:\/\/ntp\.msn\.com\/edge\/ntp\?/.test(url);

const ID = { tabWindow: 0, tabIndex: 2, prunedBack: 5, navigation: 6, selectedNavigation: 7, selectedTab: 8, windowType: 9, prunedFront: 11, tabClosed: 16, windowClosed: 17, activeWindow: 20, pruned: 24 };
/** What a browser still writes while its windows go, one after another. */
const LAST = new Set([ID.tabIndex, ID.selectedTab, ID.windowType, 14, ID.tabClosed, ID.windowClosed, ID.activeWindow, 21, 23, 32]);

interface Tab { window: number; index: number; urls: Map<number, string>; at: number }
export interface Session { windows: PageWindow[]; /** Where the closing of the windows begins in the file; null: nothing was closed at its end. */ closing: number | null }

/** `before`: as it was before its windows were closed. Null: this is no session file that can be read (an encrypted one, another version). */
export function readSession(data: Buffer, before = false): Session | null {
  if (data.length < 8 || data.toString("latin1", 0, 4) !== "SNSS" || data.readInt32LE(4) !== 3) return null;
  const commands: Array<{ id: number; at: number; body: Buffer }> = [];
  for (let at = 8; at + 3 <= data.length;) {
    const size = data.readUInt16LE(at);
    // The rest was not written any more.
    if (!size || at + 2 + size > data.length) break;
    commands.push({ id: data[at + 2], at, body: data.subarray(at + 3, at + 2 + size) });
    at += 2 + size;
  }
  let from = commands.length;
  while (from > 0 && LAST.has(commands[from - 1].id)) from--;
  while (from < commands.length && commands[from].id !== ID.tabClosed && commands[from].id !== ID.windowClosed) from++;
  const closing = from < commands.length ? commands[from].at : null;
  const tabs = new Map<number, Tab>(), windows = new Map<number, { type: number; selected: number }>();
  let front = -1;
  const tab = (id: number) => { let t = tabs.get(id); if (!t) tabs.set(id, t = { window: -1, index: 0, urls: new Map(), at: 0 }); return t; }, win = (id: number) => { let w = windows.get(id); if (!w) windows.set(id, w = { type: 0, selected: 0 }); return w; };
  for (const { id, body } of before ? commands.slice(0, from) : commands) {
    const n = (i: number) => body.length >= i * 4 + 4 ? body.readInt32LE(i * 4) : 0;
    switch (id) {
      case ID.tabWindow: tab(n(1)).window = n(0); win(n(0)); break;
      case ID.tabIndex: tab(n(0)).index = n(1); break;
      case ID.selectedNavigation: tab(n(0)).at = n(1); break;
      case ID.selectedTab: win(n(0)).selected = n(1); break;
      case ID.windowType: win(n(0)).type = n(1); break;
      case ID.activeWindow: front = n(0); break;
      case ID.tabClosed: tabs.delete(n(0)); break;
      case ID.windowClosed: windows.delete(n(0)); for (const [k, t] of tabs) if (t.window === n(0)) tabs.delete(k); break;
      // A pickle: its size, the tab, the place in its history, the address with its length.
      case ID.navigation: { const size = n(3); if (size > 0 && 16 + size <= body.length) tab(n(1)).urls.set(n(2), body.toString("utf8", 16, 16 + size)); break; }
      case ID.prunedBack: { const t = tab(n(0)); for (const k of t.urls.keys()) if (k >= n(1)) t.urls.delete(k); break; }
      case ID.prunedFront: case ID.pruned: {
        const t = tab(n(0)), first = id === ID.pruned ? n(1) : 0, count = id === ID.pruned ? n(2) : n(1);
        t.urls = new Map([...t.urls].filter(([k]) => k < first || k >= first + count).map(([k, u]) => [k >= first + count ? k - count : k, u]));
        if (t.at >= first + count) t.at -= count; else if (t.at >= first) t.at = Math.max(0, first - 1);
        break;
      }
    }
  }
  const out = [...windows].filter(([, w]) => w.type === 0 || w.type === 1).map(([id, w]) => {
    const own = [...tabs.values()].filter(t => t.window === id && t.urls.size).sort((a, b) => a.index - b.index);
    return { id, pages: own.map((t, i) => ({ url: t.urls.get(t.at) ?? [...t.urls.values()].at(-1)!, ...(t.index === w.selected || own.length === 1 && !i ? { active: true } : {}) })) };
  }).filter(w => w.pages.length);
  out.sort((a, b) => Number(a.id === front) - Number(b.id === front));
  return { windows: out.map(({ pages }) => ({ pages })), closing };
}

const sessions = (profile: string) => path.join(profile, "Default", "Sessions");
/** The browser's session files, the newest first. */
function files(profile: string): string[] {
  try { return fs.readdirSync(sessions(profile)).filter(f => /^Session_\d+$/.test(f)).sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).reverse().map(f => path.join(sessions(profile), f)); } catch { return []; }
}
/** What is open now in a browser that runs, by its file. Null: it cannot be read (always so on Windows). */
export function openNow(profile: string): PageWindow[] | null {
  try { const [f] = files(profile); return f ? readSession(fs.readFileSync(f))?.windows ?? null : null; } catch { return null; }
}

/** Until the browser has written down what is open: it does so some seconds after the last change, and on a slow disk for longer. Its size can be seen on Windows too. */
export async function written(profile: string, quietMs = 3000, mostMs = 25_000): Promise<void> {
  const look = () => { try { const [f] = files(profile); return f ? `${f} ${fs.statSync(f).size}` : ""; } catch { return ""; } };
  for (let was = look(), since = Date.now(), end = since + mostMs; Date.now() - since < quietMs && Date.now() < end;) { await new Promise(r => setTimeout(r, 100)); const now = look(); if (now !== was) { was = now; since = Date.now(); } }
}

/** A browser writes its cookies down at most this long after they changed. */
const COOKIES_MS = 30_000, SURE_MS = 2500;
const at = (file: string) => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
/** Whether this computer is so busy that a program that ends may be cut off in its last write: little is idle, or what should happen now happens late. */
async function crowded(): Promise<boolean> {
  const sum = () => os.cpus().reduce((n, c) => [n[0] + c.times.idle, n[1] + Object.values(c.times).reduce((x, y) => x + y, 0)], [0, 0]), before = sum();
  let late = 0;
  for (let i = 0; i < 20; i++) { const t = performance.now(); await new Promise(r => setTimeout(r, 15)); late += performance.now() - t - 15; }
  const now = sum(), all = now[1] - before[1];
  return late / 20 > 6 || all > 0 && (now[0] - before[0]) / all < .4;
}
/**
 * Before a browser is ended to be opened again: a sign-in of the last half minute can still be only in its memory. When it ends it writes that down, and on a
 * computer with time to spare it always gets there (104 of 104). On a busy one the program that writes can be cut off in the middle, and the sign-in is gone
 * (3 of 90): then its own next write is waited for. `wait`: said before that. PKM_REALBROWSER_CROWDED=1/0 decides it for a test.
 */
export async function signInsWritten(profile: string, wait: () => void = () => undefined, busy: () => Promise<boolean> = crowded): Promise<void> {
  const cookies = () => Math.max(...["Default/Network/Cookies", "Default/Cookies"].map(f => at(path.join(profile, f)))), changed = Math.max(0, ...files(profile).map(at));
  const safe = () => Date.now() - changed > COOKIES_MS + SURE_MS || cookies() > changed + SURE_MS;
  if (safe() || process.env.PKM_REALBROWSER_CROWDED === "0" || process.env.PKM_REALBROWSER_CROWDED !== "1" && !await busy()) return;
  wait();
  while (!safe()) await new Promise(r => setTimeout(r, 200));
}

/**
 * After it closed: what was open, and the file so that the browser opens just that. `oneByOne`: its windows were closed one after
 * another (Windows, without the eye): then all but the last count as closed by the user, and the end of the file is taken off again.
 */
export function afterClosing(profile: string, folder: string, oneByOne: boolean): PageWindow[] | null {
  const all = files(profile);
  let unknown = !all.length;
  for (const [n, file] of all.entries()) {
    let data: Buffer;
    try { data = fs.readFileSync(file); } catch { unknown = true; continue; }
    const now = readSession(data), was = oneByOne ? readSession(data, true) : now;
    if (!now || !was) { unknown = true; continue; }
    if (!was.windows.length) continue;
    // As it was, should anything go wrong with it.
    const safe = path.join(folder, "session-before");
    try { fs.mkdirSync(safe, { recursive: true, mode: 0o700 }); fs.copyFileSync(file, path.join(safe, path.basename(file))); } catch { /* the list is there too */ }
    if (oneByOne && now.closing !== null) fs.truncateSync(file, now.closing);
    // One that was begun after the last window closed, with nothing in it, would be taken for the last one.
    for (const empty of all.slice(0, n)) try { fs.renameSync(empty, path.join(safe, path.basename(empty))); } catch { /* it stays */ }
    return was.windows;
  }
  return unknown ? null : [];
}

export const pagesOf = (windows: PageWindow[]) => windows.flatMap(w => w.pages).filter(p => isPage(p.url));
const plain = (url: string) => url.replace(/#$/, "");
/** What of `wanted` is not there. A page that led somewhere else meanwhile (a sign-in) is known by its history; one that cannot be told apart counts for one. */
export function missing(wanted: Page[], have: Array<{ url: string; history?: string[] }>): string[] {
  const left = have.filter(h => isPage(h.url) || h.history?.some(isPage)), out: string[] = [];
  const take = (test: (h: { url: string; history?: string[] }) => boolean) => { const i = left.findIndex(test); if (i >= 0) left.splice(i, 1); return i >= 0; };
  const rest = wanted.filter(p => isPage(p.url) && !take(h => plain(h.url) === plain(p.url)));
  for (const p of rest) if (!take(h => !!h.history?.some(u => plain(u) === plain(p.url)))) out.push(p.url);
  return out.slice(Math.min(left.filter(h => isPage(h.url)).length, out.length));
}

/** Written down next to the profile, for its owner only, until all are back. */
export class PageBook {
  constructor(private readonly folder: (identity: string) => string) {}
  private file(identity: string) { return path.join(this.folder(identity), "pages.json"); }
  get(identity: string): Kept | null { try { return JSON.parse(fs.readFileSync(this.file(identity), "utf8")); } catch { return null; } }
  write(identity: string, kept: Kept) { fs.writeFileSync(this.file(identity), JSON.stringify(kept), { mode: 0o600 }); }
  done(identity: string) { fs.rmSync(this.file(identity), { force: true }); fs.rmSync(path.join(this.folder(identity), "session-before"), { recursive: true, force: true }); }
}
