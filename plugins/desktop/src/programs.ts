/**
 * Which program is meant. What a name stands for comes from Windows' own list (the Start menu) and the windows that are open, never from a table
 * in here. A name that is not exactly one of them is asked once; the user's Yes makes it a name of that program ("Also called"), kept with its
 * User manual, where he sees, changes and removes it. The list stays on this computer.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PluginContext } from "@pkm/sdk";
import { idOf, learn, type Manual, manuals, called, says, setData } from "./store.js";
import type { HelperLink } from "./link.js";
import { hide } from "./mask.js";

export interface Program {
  /** The entry of Windows' list, or the whole path of a file he picked. Empty for one that is only known by its open window. */ id: string;
  name: string; exe: string; path: string; store: boolean;
  /** PKM does not work in it: a sign-in or security window · on the list of blocked programs · runs as administrator. */ never?: "system" | "blocked" | "admin";
  /** Its window, when it is open. */ window?: number; title?: string;
  /** What is known of it. */ manual?: { app: string; proven: number; of: number };
  /** His names for it, the first is what he likes to call it. */ names?: string[];
  maker?: string; version?: string;
  /** What the program itself says it is; for a file that only carries another program with one of his models, that one. */ product?: string;
  /** The manual it uses, when that is not the one of its file name. */ book?: string;
  /** A program packed together with a file of his: its own name is his, and is told to nobody. */ packed?: true;
  /** Where it is in the folder he gave. */ inside?: string;
  /** The manual of this file name is of a program at another place: is it the same one, moved or in a new version? */ other?: string;
}
/** As it is kept with the manual. */
interface Kept { id?: string; exe: string; path?: string; maker?: string; version?: string; product?: string }
interface About { path?: string; product?: string; /** What its file calls it. */ says?: string; version?: string; maker?: string; id?: string }
const same = (a?: string, b?: string) => !!a && !!b && a.replaceAll("/", "\\").toLowerCase() === b.replaceAll("/", "\\").toLowerCase();
/** A manual is of one real program: the entry of Windows' list, or the file at its place. One that was written before that was kept: by the name of its file. */
const isOf = (m: Manual, p: Program) => { if (p.book) return m.app === p.book; const k = keptOf(m); return k?.id || k?.path ? !!k.id && k.id === p.id || same(k.path, p.path) || starts(m, k, p) : [...m.match, k?.exe ?? "", `${m.app}.exe`].some(x => x.toLowerCase() === p.exe.toLowerCase()); };
/** A portable program often has a small starter: what it opened, in its own folder, is the same program. */
const starts = (m: Manual, k: Kept, p: Program) => !!k.path && !p.id && !!p.path && p.path.toLowerCase().startsWith(`${k.path.replace(/[\\/][^\\/]*$/, "").toLowerCase()}\\`) && m.match.some(x => x.toLowerCase() === p.exe.toLowerCase());
const keptOf = (m: Manual) => (m.data.program as Kept | undefined) ?? null;
export const namesOf = (m: Manual): string[] => Array.isArray(m.data.names) ? (m.data.names as string[]) : [];

const low = (t: string) => t.normalize("NFKC").toLowerCase().replace(/[\u200e\u200f®™©]/g, "").replace(/[\s_.()\[\]·:,-]+/g, " ").trim();
const stem = (exe: string) => low(exe.replace(/\.exe$/i, ""));
/** `Microsoft.WindowsCalculator_8wekyb3d8bbwe!App` → "microsoft windows calculator": what its maker calls it, also where Windows shows it in another language. */
const inner = (id: string) => /^[A-Za-z]:\\/.test(id) ? "" : low(id.split(/[_!]/)[0].replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[\\{}]/g, " "));

/** Letters that are wrong, missing, too many or in the wrong order. */
export function typos(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let p2: number[] = [], p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(p[j] + 1, row[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], p2[j - 2] + 1);
    }
    [p2, p] = [p, row];
  }
  return p[b.length];
}
const COMMON = /^(viewer|manager|file|tools?|player|editor|application|software|microsoft|windows|app|program|inc|ltd|gmbh|corp(oration)?|company|the|and|for)$/;
/** Where installed programs are, and Windows' own folder for what a program unpacks. */
const INSTALLED = /^[a-z]:\\(program files|windows\\|programdata)|\\appdata\\local\\(programs|microsoft)\\/i, UNPACKED = /\\te?mp\\/i;
/** Whether a file is called like the program it is: "WINWORD" for "Microsoft Word", "7zFM" for "7-Zip File Manager". */
export function akin(file: string, ...names: Array<string | undefined>): boolean {
  const bare = (t: string) => low(t).replace(/[^\p{L}\p{N}]/gu, ""), f = bare(file.replace(/\.exe$/i, "").replace(/([_-]?v?\d+(\.\d+)*|[_-]?(x64|x86|win\d*|portable|setup))+$/i, ""));
  return names.some(n => { const words = low(n ?? "").split(" ").filter(w => w.length > 2 && !COMMON.test(w)), all = bare(n ?? ""); return !!all && (f.length > 2 && all.includes(f) || words.some(w => f.includes(bare(w))) || f.length > 2 && f === low(n ?? "").split(" ").map(w => /^\d/.test(w) ? w : w[0]).join("")); });
}
const said = (a: About | null) => [a?.says, a?.product].map(t => t?.trim()).filter((t): t is string => !!t && !/\.exe$|^(application|setup|launcher|electron)$/i.test(t));
const slips = (word: string) => /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(word) ? (word.length > 2 ? 1 : 0) : word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0;

/** How well `q` names it: 100 it is its name, 0 not at all. */
export function fits(p: Program, q: string): number {
  const want = low(q);
  if (!want) return 1;
  const own = [p.name, ...(p.names ?? [])].map(low), exe = stem(p.exe), bare = want.replace(/ exe$/, "");
  if (own.includes(want)) return 100;
  if (exe === bare) return 95;
  if (own.some(n => n.startsWith(want))) return 90;
  if (own.some(n => ` ${n}`.includes(` ${want}`))) return 80;
  if (exe.startsWith(bare)) return 75;
  if (own.some(n => n.includes(want)) || want.length > 2 && own.some(n => n.length > 2 && ` ${want} `.includes(` ${n} `))) return 70;
  const more = `${inner(p.id)} ${exe}`;
  if (want.length > 1 && more.includes(want)) return 60;
  if (want.length > 1 && own.some(n => n.split(" ").map(w => w[0]).join("").startsWith(want))) return 55;
  if (want.length > 2 && low(p.title ?? "").includes(want)) return 50;
  // Every word is there with a slip of the finger.
  const words = [...own.flatMap(n => [n, ...n.split(" ")]), exe, ...inner(p.id).split(" ")];
  const one = (w: string) => { const most = slips(w); return most > 0 && words.some(x => typos(w, x, most) <= most || x.length > w.length && typos(w, x.slice(0, w.length), most) <= most); };
  return one(want) || want.includes(" ") && want.split(" ").every(w => words.some(x => x.startsWith(w)) || one(w)) ? 40 : 0;
}
const group = (p: Program) => p.window !== undefined ? 0 : p.manual ? 1 : 2;
/** Open ones first, then those with a manual, then what is installed; what is meant most likely first among them. */
export function search(all: Program[], q: string): Program[] {
  const slip = (s: number) => s < 50 ? 1 : 0;
  return all.map((p, i) => ({ p, i, s: fits(p, q) })).filter(x => x.s > 0)
    .sort((a, b) => slip(a.s) - slip(b.s) || group(a.p) - group(b.p) || b.s - a.s || (a.p.window !== undefined ? a.i - b.i : a.p.name.localeCompare(b.p.name))).map(x => x.p);
}

export interface Found { /** What was asked for. */ name: string; program?: Program; /** Not sure: these come nearest, the best first. */ ask?: Program[] }
/** One name of a task or a question. A file name is what it says; everything else has to be the name of exactly one program. */
export function meant(all: Program[], name: string): Found {
  const want = low(name), same = (l: Program[]) => new Set(l.map(p => p.exe.toLowerCase())).size === 1;
  const his = all.filter(p => p.names?.some(n => low(n) === want));
  if (his.length && same(his)) return { name, program: his[0] };
  if (/\.exe$/i.test(name.trim())) {
    const file = name.trim().replace(/^.*[\\/]/, "").toLowerCase(), its = all.filter(p => p.exe.toLowerCase() === file);
    return { name, program: its.find(p => p.window !== undefined) ?? its.sort((a, b) => a.name.length - b.name.length)[0] ?? { id: "", name: file.replace(/\.exe$/, ""), exe: file, path: "", store: false } };
  }
  const exact = all.filter(p => low(p.name) === want);
  if (exact.length && same(exact)) return { name, program: exact.find(p => p.window !== undefined) ?? exact[0] };
  const near = search(all.filter(p => !p.never), name), one = new Map(near.map(p => [`${p.exe.toLowerCase()}|${p.name}`, p]));
  return { name, ask: [...one.values()].slice(0, 6) };
}

interface Host { ctx(): PluginContext; link(): Promise<HelperLink>; /** Of the settings. */ blocked(): Promise<{ blocked: string[]; allowed: string[] }> }
const ICON_MS = 30 * 86_400_000, FRESH_MS = 5 * 60_000, OPEN_MS = 45_000;

export class Programs {
  private installed: { at: number; all: Program[] } | null = null;
  private ready: { link: HelperLink; timer: NodeJS.Timeout } | null = null;
  /** What was found by a path; an entry of the list only once it has a manual. */
  private readonly files = new Map<string, Program>();
  private readonly icons = new Map<string, Promise<string | null>>();
  constructor(private readonly host: Host) {}
  private readonly told = new Map<string, Promise<About | null>>();
  /** Programs that are started by a file that is not called like them: manual → that file. On this computer only. */
  private async starts(): Promise<Record<string, { id: string; exe: string; path: string; name?: string }>> { return (await this.host.ctx().store.get<Record<string, { id: string; exe: string; path: string; name?: string }>>("starts").catch(() => null))?.value ?? {}; }
  /** What was hidden before PKM was started again stays hidden. */
  async remember() { for (const [app, s] of Object.entries(await this.starts())) hide(s.exe.replace(/\.exe$/i, ""), s.name ?? app); }
  /**
   * What a file is that Windows' list does not have: by what it says of itself. Another file of a program he has a manual of uses that manual. A file that is
   * called quite differently carries a model of his together with its viewer: it is shown as the viewer, and its own name goes nowhere.
   */
  private async know(p: Program, link: HelperLink, books: Manual[]): Promise<Program> {
    if (!p.path || p.id && p.id !== p.path) return p;
    const key = p.path.toLowerCase();
    if (!this.told.has(key)) this.told.set(key, link.request<About | null>("about", { path: p.path }, 8000).catch(() => null));
    const a = await this.told.get(key)!, w = this.who(p.exe, p.path, a, books);
    return w ? { ...p, name: w.name, product: w.product, ...(a?.maker ? { maker: a.maker } : {}), ...(a?.version ? { version: a.version } : {}), ...(w.book ? { book: w.book } : {}), ...(w.packed ? { packed: true as const } : {}) } : p;
  }
  /** A folder says something only when it is one of a program (a version in its name): others are his. */
  private who(exe: string, at: string, a: About | null, books: Manual[]): { name: string; product: string; book?: string; packed: boolean } | null {
    const names = said(a), stem = exe.replace(/\.exe$/i, ""), dirs = at.split("\\").slice(1, -1).filter(d => /\d+\.\d|portable/i.test(d)), own = books.some(m => m.app === idOf(exe));
    // It says nothing of itself: it is not asked for on the web by a name that may be his.
    if (!names.length) { if (!own && !INSTALLED.test(at) && !dirs.some(d => akin(stem, d))) hide(stem, "this program"); return null; }
    const mine = own || INSTALLED.test(at) || akin(stem, ...names, a?.maker) || dirs.some(d => akin(d, ...names)), like = books.find(m => m.app !== idOf(exe) && [m.name, ...m.match, ...namesOf(m), keptOf(m)?.product ?? ""].some(n => n && names.some(x => low(x) === low(n.replace(/\.exe$/i, "")))) && (!keptOf(m)?.maker || !a?.maker || low(keptOf(m)!.maker!) === low(a.maker)));
    if (!mine) hide(stem, names[0]);
    const book = own ? undefined : like?.app ?? (mine ? undefined : idOf(names[0]));
    says(this.host.ctx(), `${book ?? idOf(exe)}.exe`, { product: a?.product, says: a?.says, publisher: a?.maker });
    return { name: names[0], product: names.at(-1)!, ...(book ? { book } : {}), packed: !mine };
  }
  /** A window he shows something in: when its file is called quite differently from the program, that program and its manual. */
  async bookOf(exe: string, about: About | null): Promise<{ name: string; book: string } | null> {
    const w = said(about).length ? this.who(exe, about?.path ?? "", about, await manuals(this.host.ctx())) : null;
    return w?.book ? { name: w.name, book: w.book } : null;
  }

  private async helper(): Promise<HelperLink> {
    if (this.ready?.link.alive) { this.ready.timer.refresh(); return this.ready.link; }
    const link = await this.host.link(), timer = setTimeout(() => void this.close(), OPEN_MS);
    timer.unref?.();
    this.ready = { link, timer };
    return link;
  }
  limits() { return this.host.blocked(); }
  /** He installed something: it is asked anew. */
  again() { this.installed = null; }
  async close() { const r = this.ready; this.ready = null; if (r) { clearTimeout(r.timer); await r.link.close().catch(() => undefined); } }

  /** All of them, with what is open and what is known of each. `link`: the helper of a task that is there already. */
  async all(link?: HelperLink): Promise<Program[]> {
    const l = link ?? await this.helper(), { blocked, allowed } = await this.host.blocked(), books = await manuals(this.host.ctx());
    if (!this.installed || Date.now() - this.installed.at > FRESH_MS) {
      const r = await l.request<{ programs: Array<Program & { never: Program["never"] | null }> }>("programs.list", { blocked, allowed, files: [...books.flatMap(m => keptOf(m)?.path ?? []), ...Object.values(await this.starts()).map(s => s.path)] }, 30_000);
      this.installed = { at: Date.now(), all: dedupe(r.programs.map(({ never, ...p }) => ({ ...p, ...(never ? { never } : {}) }))) };
    }
    const all = await Promise.all(this.installed.all.map(p => this.know({ ...p }, l, books))), { windows } = await l.request<{ windows: Array<{ id: number; app: string; title: string; elevated: boolean }> }>("show.windows", {}, 10_000).catch(() => ({ windows: [] }));
    for (const w of windows) {
      const a = await l.request<About | null>("about", { window: w.id }, 5000).catch(() => null);
      // The process says best which it is. Two files of the same name in two places are two programs.
      // What a packed program unpacked and started is that program.
      const its = (x: Program) => a?.id && x.id === a.id || !!x.packed && said(a).includes(x.name) && low(a?.maker ?? "") === low(x.maker ?? "") || x.exe.toLowerCase() === w.app.toLowerCase() && (!a?.path || !x.path || same(a.path, x.path));
      // Another window of one that is there already.
      if (all.some(x => x.window !== undefined && its(x))) continue;
      const p = all.find(x => x.window === undefined && !!a?.id && x.id === a.id) ?? all.find(x => x.window === undefined && its(x));
      const more = { window: w.id, title: w.title, ...(a?.version ? { version: a.version } : {}), ...(a?.maker ? { maker: a.maker } : {}), ...(w.elevated ? { never: "admin" as const } : {}) };
      if (p) { Object.assign(p, more); if (said(a).length) says(this.host.ctx(), `${p.book ?? idOf(p.exe)}.exe`, { product: a!.product, says: a!.says, publisher: a!.maker }); } else all.push(await this.know({ id: "", name: [a?.says, a?.product].find(n => n && !/\.exe$/i.test(n)) || w.title || w.app.replace(/\.exe$/i, ""), exe: w.app, path: a?.path ?? "", store: false, ...more, ...(neverOf(w.app, blocked, allowed, w.elevated)) }, l, books));
    }
    for (const p of all) { const m = books.find(x => x.app === idOf(p.exe)), k = m && keptOf(m); if (k?.path && (p.path || p.id) && !isOf(m!, p)) p.other = k.path; }
    for (const m of books) {
      const real = m.functions.filter(f => f.state !== "absent"), names = namesOf(m), its = all.filter(p => isOf(m, p));
      for (const p of its) Object.assign(p, { manual: { app: m.app, proven: real.filter(f => f.state === "proven").length, of: real.length }, ...(names.length ? { names } : {}) });
    }
    return all;
  }
  /** For the page: the first of what fits. With no match the nearest ones, said so. */
  async find(q: string, most = 60): Promise<{ programs: Program[]; more: number; nearest?: true; /** He gave a path; nothing is there. */ path?: string }> {
    if (/[\\/]|^\s*["“%]/.test(q)) {
      const { blocked, allowed } = await this.host.blocked(), r = await (await this.helper()).request<{ path: string | null; programs: Array<Program & { never: Program["never"] | null }> }>("programs.at", { path: q, blocked, allowed }, 20_000);
      const books = await manuals(this.host.ctx()), all = await this.all();
      const l = await this.helper(), programs = (await Promise.all(r.programs.map(async p => ({ ...await this.know(p as Program, l, books), never: p.never })))).map(({ never, ...p }): Program => {
        const m = books.find(x => x.app === idOf(p.exe)), k = m && keptOf(m), had = all.find(x => same(x.path, p.path));
        return { ...p, ...had, ...(p.inside ? { inside: p.inside } : {}), ...(never ? { never } : {}), ...(!had && k?.path && !isOf(m!, p) ? { other: k.path } : {}) };
      });
      for (const p of programs) this.files.set(p.id, p);
      return { programs, more: 0, path: r.path ?? q.trim() };
    }
    // What PKM does not work in is there only for whoever asks for it by name.
    const all = await this.all(), hits = search(all, q).filter(p => q.trim() || !p.never);
    if (hits.length || !q.trim()) return { programs: hits.slice(0, most), more: Math.max(0, hits.length - most) };
    const want = low(q), near = all.filter(p => !p.never).map(p => ({ p, d: Math.min(...[p.name, ...(p.names ?? []), stem(p.exe)].map(n => typos(want, low(n).slice(0, want.length + 2), 9))) })).sort((a, b) => a.d - b.d).slice(0, 3).filter(x => x.d <= Math.max(3, want.length / 2));
    return { programs: near.map(x => x.p), more: 0, nearest: true };
  }
  /** By what Windows starts the program of this file name: as its manual says, else the only one of the list, the open one first. */
  async entry(app: string, link?: HelperLink): Promise<string | null> {
    const key = idOf(app), m = (await manuals(this.host.ctx())).find(x => x.app === key), k = m && keptOf(m);
    if (k?.id || k?.path) return k.id || k.path!;
    const its = (await this.all(link)).filter(p => idOf(p.exe) === key && (p.id || p.path)), p = its.find(x => x.window !== undefined) ?? (its.length === 1 ? its[0] : null);
    return p ? p.id || p.path : null;
  }
  /** Kept on this computer: the dock stands there at once. Asked again after a month. */
  icon(id: string): Promise<string | null> {
    if (!id || id.length > 1000) return Promise.resolve(null);
    const had = this.icons.get(id);
    if (had) return had;
    const file = path.join(this.host.ctx().dataDir, "icons", `${createHash("sha256").update(id.toLowerCase()).digest("hex").slice(0, 32)}.png`);
    const work = (async () => {
      if (await stat(file).then(s => Date.now() - s.mtimeMs < ICON_MS, () => false)) return (await readFile(file)).toString("base64");
      const data = (await (await this.helper()).request<{ data: string } | null>("programs.icon", { entry: id }, 10_000).catch(() => null))?.data ?? null;
      if (data) await mkdir(path.dirname(file), { recursive: true, mode: 0o700 }).then(() => writeFile(file, Buffer.from(data, "base64"), { mode: 0o600 })).catch(() => undefined);
      else this.icons.delete(id);
      return data;
    })();
    this.icons.set(id, work);
    if (this.icons.size > 1000) this.icons.delete(this.icons.keys().next().value!);
    return work.catch(() => { this.icons.delete(id); return null; });
  }
  /** Each manual with its program as it is now: open, or gone from its place. A manual that has none yet gets the only program of that file name; with two of
   *  that name he is asked. */
  async mine(also: string[] = []): Promise<Record<string, { program?: Kept; open: boolean; gone?: true }>> {
    const all = await this.all(), out: Record<string, { program?: Kept; open: boolean; gone?: true }> = {};
    for (const m of await manuals(this.host.ctx())) {
      const k = keptOf(m), its = all.filter(p => isOf(m, p)), bound = !!(k?.id || k?.path), known = its.filter(p => p.id || p.path);
      if (!bound && known.length === 1) await this.bind(m.app, known[0]);
      out[m.app] = { ...(bound ? { program: k! } : known.length === 1 ? { program: kept(known[0]) } : {}), open: its.some(p => p.window !== undefined), ...(all.length && (bound ? !its.length : known.length > 1) ? { gone: true as const } : {}) };
    }
    // Programs without a manual, for their icons: the only one of that file name.
    for (const id of also) if (!out[id]) { const its = all.filter(p => idOf(p.exe) === id && (p.id || p.path)); if (its.length === 1) out[id] = { program: kept(its[0]), open: its[0].window !== undefined }; }
    return out;
  }
  /** This manual is of this program from now on: his choice. */
  async bind(app: string, p: Program): Promise<void> {
    const ctx = this.host.ctx(), m = (await manuals(ctx)).find(x => x.app === app), now = { ...(m && isOf(m, p) ? keptOf(m) : {}), ...kept(p) };
    if (p.packed) {
      const s = await this.starts();
      if (p.path && !UNPACKED.test(p.path) && s[app]?.path !== p.path) await ctx.store.commit({ changes: [{ key: "starts", value: { ...s, [app]: { id: p.path, exe: p.exe, path: p.path, name: p.name } } }] });
      if (m && !keptOf(m)) await setData(ctx, app, { program: { exe: `${app}.exe`, product: p.product, ...(p.maker ? { maker: p.maker } : {}) } });
      return;
    }
    if (!m || JSON.stringify(keptOf(m)) === JSON.stringify(now)) return;
    const moved = !!keptOf(m)?.path && !isOf(m, p);
    await setData(ctx, app, { program: now });
    // Another place may be another version: what was proven is to be checked again there.
    const version = p.version ?? (moved && p.path ? (await (await this.helper()).request<{ version?: string } | null>("about", { path: p.path }, 5000).catch(() => null))?.version : undefined);
    if (moved && version && version !== m.version) await learn(ctx, app, { version });
  }
  /** The manual of this file name is of a program at another place, and he has not said yet that it is the same one. */
  async taken(p: Program): Promise<string | null> {
    if (p.book) return null;
    const m = (await manuals(this.host.ctx())).find(x => x.app === idOf(p.exe)), k = m && keptOf(m);
    return m && (k?.id || k?.path) && !isOf(m, p) ? k.path || k.exe : null;
  }
  /** Windows' own window to choose a file; he takes the time he needs. */
  async file(): Promise<Program | null> {
    const { blocked, allowed } = await this.host.blocked(), p = await (await this.helper()).request<(Program & { never: Program["never"] | null }) | null>("programs.file", { blocked, allowed }, 10 * 60_000);
    if (!p) return null;
    const { never, ...one } = p, made = { ...one, ...(never ? { never } : {}) };
    if (this.installed && !this.installed.all.some(x => x.id === made.id)) this.installed.all.push(made);
    return made;
  }
  /** The one of the list with this id, or with this open window. */
  async one(c: { id?: unknown; window?: unknown; exe?: string }): Promise<Program> {
    const p = (await this.all()).find(x => c.exe ? x.exe.toLowerCase() === c.exe.toLowerCase() : c.id ? x.id === c.id : typeof c.window === "number" && x.window === c.window) ?? (typeof c.id === "string" ? this.files.get(c.id) : undefined)
      ?? (c.exe ? await this.starts().then(async s => { const at = s[idOf(c.exe!)]; return at ? (await this.all()).find(x => x.id === at.id) : undefined; }) : undefined);
    if (!p) throw new Error("that program is not there any more; choose it again");
    if (p.never) throw new Error(`PKM does not work in ${p.name}`);
    return p;
  }

  /** His Yes: the name is one of that program from now on. It is a name of one program only; `move`: he said that this one gets it. */
  async named(p: Program, name: string, move = false): Promise<void> {
    const ctx = this.host.ctx(), want = low(name), all = await manuals(ctx), m = all.find(x => p.manual?.app === x.app), other = all.find(x => x !== m && namesOf(x).some(n => low(n) === want));
    if (!want || want.length > 80) throw new Error("a name of up to 80 letters");
    if (other && !move) throw Object.assign(new Error(`“${name}” is ${namesOf(other)[0] ?? other.name} already`), { code: "TAKEN", other: other.name });
    if (other) await setData(ctx, other.app, { names: namesOf(other).filter(n => low(n) !== want) });
    const app = m?.app ?? idOf(p.exe), names = m ? namesOf(m) : [];
    await setData(ctx, app, { program: kept(p),
      names: names.some(n => low(n) === want) || low(p.name) === want ? names : [...names, name.trim()] });
    if (!m) await called(ctx, app, p.name, [p.exe]);
  }
  /** What stands under "Also called" of a manual, as he left it. */
  async setNames(app: string, names: string[], move = false): Promise<void> {
    const ctx = this.host.ctx(), all = await manuals(ctx), m = all.find(x => x.app === app), clean = [...new Map(names.map(n => n.trim().slice(0, 80)).filter(Boolean).map(n => [low(n), n])).values()].slice(0, 20);
    if (!m) throw new Error("no such manual");
    for (const x of all) if (x !== m) for (const n of namesOf(x)) if (clean.some(c => low(c) === low(n))) {
      if (!move) throw Object.assign(new Error(`“${n}” is ${x.name} already`), { code: "TAKEN", other: x.name });
      await setData(ctx, x.app, { names: namesOf(x).filter(y => low(y) !== low(n)) });
    }
    await setData(ctx, app, { names: clean });
  }
}
const kept = (p: Program): Kept => ({ ...(p.id ? { id: p.id } : {}), exe: p.exe, ...(p.path ? { path: p.path } : {}), ...(p.maker ? { maker: p.maker } : {}), ...(p.product ? { product: p.product } : {}) });
/** One entry for each: the same program under the same name is there once. */
function dedupe(all: Program[]): Program[] {
  const out = new Map<string, Program>();
  for (const p of all) { const k = `${low(p.name)}|${(p.path || p.exe).toLowerCase()}`; if (!out.has(k)) out.set(k, p); }
  return [...out.values()];
}
function neverOf(exe: string, blocked: string[], allowed: string[], elevated: boolean): Pick<Program, "never"> {
  const is = (l: string[]) => l.some(x => x.toLowerCase() === exe.toLowerCase());
  return elevated ? { never: "admin" } : !is(allowed) && is(blocked) ? { never: "blocked" } : {};
}
