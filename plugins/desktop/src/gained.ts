/**
 * What a run finds out about a program is kept by itself, in the program's user manual: no model, no question, nothing to write. The general Actions
 * (`mouse_behavior`, `fill_field`, `type_commands`, `read_in_view`) say what they used and what came of it; here it is put together, once for each
 * control or command, with how often it went right and wrong. The manual's pages are made from it, and the next run goes by it.
 *
 * Only what belongs to the program: no typed text, no value, no file, no title. The words of an error stay out too; only its kind is kept.
 */
import { inflateSync } from "node:zlib";
import type { PluginContext } from "@pkm/sdk";
import type { DesktopTask } from "./desktop.js";
import { ran } from "./made.js";
import { isHis, mask } from "./mask.js";
import type { OwnHands } from "./own.js";
import { clean } from "./request.js";
import { digestOf, edit, type Fn, idOf, type Manual, manual, says } from "./store.js";

interface Count { ok: number; bad: number; at: number; version?: string; /** Of the last time that it went wrong: a word of the program's own kind, no text. */ why?: string; ms?: number }
export interface Control extends Count { role: string; name: string; /** What the hand did when it worked. */ does: string; seconds?: number; /** Where in the window, 0 to 1. */ place?: number[]; opens?: true }
export interface Used {
  v: 1; /** From the click to the first control that answers. */ starts?: { n: number; ms: number; longest: number };
  controls: Record<string, Control>; /** The program's own commands, without what was given to them. */ commands: Record<string, Count>;
  /** Its command line: how it is found and how it waits. */ line?: { field: string; role: string; prompt: string; menu?: string[] };
  /** How it says something about what is clicked in its view. */ view?: Count & { answer?: string; not?: string; corners_by?: string; edges_by?: string; again?: boolean };
  /** Controls that keep the whole program from answering when they are asked what is in them. */ silent: string[];
  /** What went wrong, by the Action and its reason. */ traps: Record<string, { n: number; at: number; version?: string }>;
}
export interface Found {
  action: "mouse_behavior" | "fill_field" | "type_commands" | "read_in_view"; ok: boolean; ms: number; /** One of the card's reasons. */ code?: string; starts?: number; silent?: string[];
  control?: { role: string; name: string; does: string; seconds?: number; place?: number[]; opens?: boolean; /** Nothing came of it. */ idle?: boolean };
  commands?: Array<{ word: string; ok: boolean; ms: number; why?: string }>; line?: Used["line"]; view?: Omit<NonNullable<Used["view"]>, keyof Count>;
}
const MOST = { controls: 500, commands: 400, traps: 80, pages: 200 }, AGAIN_MS = 24 * 3600_000;
/** What he himself stopped or did not allow says nothing about the program. */
const HIS_NO = /^(input|needs-ok|stopped)$/;
export const usedOf = (m: Manual | null): Used => ({ v: 1, controls: {}, commands: {}, silent: [], traps: {}, ...(m?.data.used as Partial<Used> | undefined) });

/** A name that the program itself gave: never a list of his, a file, or a person. */
const ITS = /^(button|menu item|tab item|check box|radio button|combo box|edit|slider|spinner|split button|document|hyperlink)$/;
export const itsOwn = (role: string, name: string) => ITS.test(role) && /\p{L}/u.test(name) && name.length <= 80 && !isHis(name) && mask(name) === name;

/** What belongs to Python and not to the program it runs in. */
const PYTHON = /^(?:if|elif|while|for|and|or|not|in|return|print|lambda|exec|eval|len|range|str|int|float|bool|dict|list|tuple|set|zip|map|filter|sum|min|max|abs|round|open|enumerate|sorted|reversed|isinstance|getattr|setattr|hasattr|any|all|type|super|repr|next|iter|format|(?:math|os|sys|json|base64|zlib|re|time)\..+)$/;
function wordsOf(line: string, own: Set<string>): string[] {
  const l = line.replace(/(["'])(?:\\.|(?!\1).)*\1/g, '""');
  for (const m of l.matchAll(/(?:^|[;,(\s])([\p{L}_][\w]*)\s*(?==(?!=)|\bin\b)/gu)) own.add(m[1]);
  for (const m of l.matchAll(/\b(?:def|class)\s+(\w+)\s*\(([^)]*)/g)) { own.add(m[1]); for (const a of m[2].split(",")) if (/^\s*\*{0,2}(\w+)/.test(a)) own.add(/^\s*\*{0,2}(\w+)/.exec(a)![1]); }
  const native = /^\s*(_[A-Za-z]{2,30})\b/.exec(l)?.[1], calls = [...l.matchAll(/(?<![\w.])([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*\(/g)].map(m => m[1]).filter(w => !PYTHON.test(w)).map(w => w.split("."));
  return [...new Set([...(native ? [native] : []), ...calls.flatMap(p => p.length === 1 ? own.has(p[0]) ? [] : [p[0]] : [own.has(p[0]) || p.length > 3 ? `….${p.at(-1)}` : p.join(".")])])];
}
/** The commands of each line, without values and without names that were given there: `b = Part.makeBox(200, 100)` is `Part.makeBox`, `b.fuse(x)` is `….fuse`. */
export function commandsIn(lines: string[]): string[][] {
  const own = new Set<string>();
  // What a packed script defines is its own, too.
  for (const l of scriptIn(lines)) wordsOf(l, own);
  return lines.map(l => wordsOf(l, own));
}
/** A script that is handed over packed (`exec(zlib.decompress(base64.b64decode("…")))`), as lines. */
function scriptIn(lines: string[]): string[] {
  return lines.flatMap(l => /\bzlib\b/.test(l) ? [...l.matchAll(/(["'])([A-Za-z0-9+/=]{40,})\1/g)].flatMap(m => { try { return inflateSync(Buffer.from(m[2], "base64"), { maxOutputLength: 2_000_000 }).toString("utf8").split(/\r?\n/); } catch { return []; } }) : []);
}
/** Its commands: that they are right is known when every line that used it is done. */
export function packedCommands(lines: string[]): string[] { const own = new Set<string>(), script = scriptIn(lines); for (const l of script) wordsOf(l, own); return [...new Set(script.flatMap(l => wordsOf(l, own)))]; }
export const kindOfError = (text: string) => /\b[A-Z][A-Za-z]{2,40}(?:Error|Exception)\b/.exec(text)?.[0];

const counted = (was: Count | undefined, ok: boolean, now: number, version?: string, ms?: number, why?: string): Count => {
  const { why: old, ...w } = was ?? { ok: 0, bad: 0, at: 0 } as Count, last = ok ? undefined : why ?? old;
  return { ...w, ok: w.ok + Number(ok), bad: w.bad + Number(!ok), at: now, ...(version ? { version } : {}), ...(last ? { why: last } : {}), ...(ok && ms !== undefined ? { ms: w.ms === undefined ? Math.round(ms) : Math.round(w.ms * .7 + ms * .3) } : {}) };
};
const newest = <T extends { at: number }>(all: Record<string, T>, most: number): Record<string, T> => { const e = Object.entries(all); return e.length <= most ? all : Object.fromEntries(e.sort((a, b) => b[1].at - a[1].at).slice(0, most)); };

/** What was known and what was found now, as one. */
export function together(was: Used, found: Found[], now: number, version?: string): Used {
  const u = structuredClone(was);
  for (const f of found) {
    if (f.starts) u.starts = { n: (u.starts?.n ?? 0) + 1, ms: Math.round(u.starts ? u.starts.ms * .7 + f.starts * .3 : f.starts), longest: Math.max(u.starts?.longest ?? 0, Math.round(f.starts)) };
    const c = f.control, his = !f.ok && HIS_NO.test(f.code ?? "");
    if (c && !his && itsOwn(c.role, c.name)) {
      const key = `${c.role}|${c.name}`, old = u.controls[key], ok = f.ok && !c.idle;
      u.controls[key] = { ...old, ...counted(old, ok, now, version, f.ms, c.idle ? "no-effect" : f.code), role: c.role, name: c.name, does: ok || !old ? c.does : old.does,
        ...(ok && c.seconds ? { seconds: c.seconds } : {}), ...(c.place ? { place: c.place.map(v => Math.round(v * 1000) / 1000) } : {}), ...(ok && c.opens ? { opens: true as const } : {}) };
    }
    for (const x of f.commands ?? []) u.commands[x.word] = counted(u.commands[x.word], x.ok, now, version, x.ms, x.why);
    if (f.line) u.line = { ...u.line, ...f.line };
    if (f.view) u.view = { ...counted(u.view, f.ok, now, version, f.ms, f.code), ...(f.ok || !u.view?.ok ? f.view : Object.fromEntries((["answer", "not", "corners_by", "edges_by", "again"] as const).flatMap(k => u.view![k] === undefined ? [] : [[k, u.view![k]]]))) };
    for (const s of f.silent ?? []) if (!u.silent.includes(s)) u.silent.push(s);
    if (!f.ok && f.code && !his) { const k = `${f.action}: ${f.code}`; u.traps[k] = { n: (u.traps[k]?.n ?? 0) + 1, at: now, ...(version ? { version } : {}) }; }
  }
  return { ...u, controls: newest(u.controls, MOST.controls), commands: newest(u.commands, MOST.commands), traps: newest(u.traps, MOST.traps), silent: u.silent.slice(-40) };
}

interface PageOf { area: string; name: string; sentence: string; steps: string[]; check: string; saw: string; /** The control it is about: a function that is called so already is the one. */ control?: string }
function pageOf(f: Found, u: Used): PageOf | null {
  const c = f.control;
  if (c && itsOwn(c.role, c.name)) {
    if (f.action === "fill_field") return { area: "Fields", name: c.name, control: c.name, sentence: `A field of the window: ${c.role}.`, steps: [`Click the field “${c.name}”`, "Select all in it and type the new text"], check: "The text stands in the field", saw: "what was typed stood in the field" };
    const hand = ({ double_click: "Double-click", triple_click: "Click three times on", right_click: "Right-click", long_press: "Press and hold", drag: "Drag", firm_press: "Press firmly (a third of a second)" } as Record<string, string>)[c.does] ?? "Click";
    return /^(hover|scroll)$/.test(c.does) ? null : { area: "Controls", name: c.name, control: c.name, sentence: c.opens ? `The ${c.role} “${c.name}” opens a window.` : `The ${c.role} “${c.name}” changes what the window shows.`, steps: [`${hand} “${c.name}”`], check: c.opens ? "Another window is in front" : "Something changes in the window", saw: c.opens ? "a window opened" : "the window changed" };
  }
  if (f.action === "type_commands" && f.line) return { area: "Commands", name: "Type commands", sentence: "The program has a command line that does what is typed there.", steps: [...(u.line?.menu?.length ? [`If it is not open: ${u.line.menu.map(x => `“${x}”`).join(" › ")}`] : []), f.line.field.trim() ? `Click the field “${f.line.field.trim()}”` : `Click the field whose last line is “${f.line.prompt}”`, "Type one line and press Enter", "Wait until it is ready for the next line"], check: `“${f.line.prompt}” stands there again and no error is said`, saw: "each line was done and the prompt came back" };
  if (f.action === "read_in_view" && f.view) { const by = [...new Set([f.view.corners_by, f.view.edges_by].filter(Boolean))]; return { area: "Measuring", name: "Read in the view", sentence: "The program says something about the corner or edge that is clicked.", steps: [...(by.length ? [`Choose what can be clicked: ${by.map(x => `“${x}”`).join(" or ")}`] : []), "Click a corner or an edge of what is shown", "Read the field with the answer", ...(f.view.again === false ? [] : ["Click the same place again to let it go"])], check: "The field shows a new answer", saw: "places were clicked and the program said something about them" }; }
  return null;
}
/** The pages: what worked gets one with its proof; what stands there already keeps its words and is only counted. */
export function pages(m: Manual, found: Found[], u: Used, now: number, version?: string): void {
  for (const f of found) {
    const p = f.ok || !HIS_NO.test(f.code ?? "") ? pageOf(f, u) : null; if (!p) continue;
    const id = `${idOf(p.area)}/${idOf(p.name)}`, low = p.control?.trim().toLowerCase(), was = m.functions.find(x => x.id === id || x.also?.includes(id)) ?? (low ? m.functions.find(x => x.name.trim().toLowerCase() === low || x.labels.some(l => l.trim().toLowerCase() === low)) : undefined);
    if (!was && (!f.ok || idOf(p.name) === "" || m.functions.filter(x => /^(controls|fields)\//.test(x.id)).length >= MOST.pages)) continue;
    const fn: Fn = was ?? { id, name: p.name, area: p.area, labels: [], sentence: p.sentence, state: "partly", steps: p.steps, check: p.check, cautions: [], unknown: [], sources: [], by: "pkm", at: now }, ours = !was || was.by === "pkm" && was.id === id && !was.machine;
    if (ours && f.ok) {
      const other = digestOf(fn.steps, fn.check) !== digestOf(p.steps, p.check);
      if (other) Object.assign(fn, { steps: p.steps, check: p.check, sentence: p.sentence, at: now });
      if (other || !fn.proof || fn.state !== "proven" || now - fn.proof.at > AGAIN_MS || version && fn.proof.version !== version) { fn.state = "proven"; delete fn.why; fn.proof = { at: now, way: "desktop", saw: p.saw, digest: digestOf(fn.steps, fn.check), ms: Math.round(f.ms), ...(version ? { version } : {}) }; }
    }
    const ways = fn.does ?? [];
    fn.does = ran(ways.some(w => w.name === f.action) ? ways : [...ways, { name: f.action, title: f.action, kind: "action" }], f.action, f.ok, f.ms);
    if (!was) m.functions.push(fn);
  }
}

interface Who { app: string; version?: string; product?: string; maker?: string }
/** One for the plugin: it gathers for a moment, so that a Recipe of twenty clicks writes once. */
export class Gains {
  private readonly who = new WeakMap<DesktopTask, Map<string, Promise<Who | null>>>();
  private readonly had = new WeakMap<DesktopTask, Map<string, Promise<Used>>>();
  private readonly waits = new Map<string, { who: Who; found: Found[] }>();
  private timer: NodeJS.Timeout | null = null;
  private writing: Promise<void> = Promise.resolve();
  constructor(private readonly ctx: () => PluginContext, private readonly restMs = 2000) {}

  private async asks(task: DesktopTask, program: string): Promise<Who | null> {
    const low = (s: string) => s.toLowerCase().replace(/\.exe$/, ""), all = (await task.link.request<{ windows: Array<{ app: string; window?: number; front?: boolean }> }>("own.windows", {}, 10_000)).windows.filter(w => w.app);
    const w = all.find(w => w.front && (!program || low(w.app).startsWith(low(program)) || low(program).startsWith(low(w.app)))) ?? all.find(w => program && low(w.app) === low(program)) ?? all.find(w => w.front);
    if (!w || isHis(w.app)) return null;
    const about = w.window === undefined ? null : await task.link.request<{ version?: string; product?: string; maker?: string } | null>("about", { window: w.window }, 5000).catch(() => null);
    return { app: /\.exe$/i.test(w.app) ? w.app.toLowerCase() : `${w.app.toLowerCase()}.exe`, ...(about?.version && /[1-9]/.test(about.version) ? { version: about.version } : {}), ...(about?.product ? { product: clean(about.product, 120) } : {}), ...(about?.maker ? { maker: clean(about.maker, 120) } : {}) };
  }
  private whose(task: DesktopTask, program: string): Promise<Who | null> {
    const of = this.who.get(task) ?? new Map<string, Promise<Who | null>>(); this.who.set(task, of);
    // Without a name it is what is in front, and that may be another one the next time.
    const p = program && of.get(program) || this.asks(task, program).catch(() => null);
    of.set(program, p); void p.then(r => { if (!r) of.delete(program); });
    return p;
  }
  /** What was found out before, for this run; the helper hears at once what it must not ask. Never a reason to fail. */
  async knows(task: DesktopTask, program = ""): Promise<Used> {
    const who = await this.whose(task, program); if (!who) return usedOf(null);
    const of = this.had.get(task) ?? new Map<string, Promise<Used>>(); this.had.set(task, of);
    const p = of.get(who.app) ?? (async () => { const u = usedOf(await manual(this.ctx(), who.app)); if (u.silent.length) await task.link.request("silent", { know: u.silent.map(id => [who.app, id]) }, 5000); return u; })().catch(() => usedOf(null));
    of.set(who.app, p); return p;
  }
  async add(task: DesktopTask, program: string, found: Found): Promise<void> {
    if (!found.ok && HIS_NO.test(found.code ?? "") && !found.commands?.length) return;
    try {
      const who = await this.whose(task, program); if (!who) return;
      const { all } = await task.link.request<{ all: string[][] }>("silent", {}, 5000).catch(() => ({ all: [] as string[][] })), silent = all.filter(([a]) => a.toLowerCase() === who.app).map(([, id]) => id), w = this.waits.get(who.app) ?? { who, found: [] };
      w.found.push(silent.length ? { ...found, silent } : found); this.waits.set(who.app, w);
      this.timer ??= setTimeout(() => void this.flush(), this.restMs); this.timer.unref?.();
    } catch (error) { this.ctx().log.warn(`what was found out is not kept: ${(error as Error).message}`); }
  }
  /** Writes what waits. */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer); this.timer = null;
    const all = [...this.waits.values()]; this.waits.clear();
    return this.writing = this.writing.then(async () => {
      for (const { who, found } of all) try {
        says(this.ctx(), who.app, { ...(who.product ? { product: who.product } : {}), ...(who.maker ? { publisher: who.maker } : {}) });
        await edit(this.ctx(), who.app, m => {
          const now = Date.now(), u = together(usedOf(m), found, now, who.version);
          if (!m.at && !m.functions.length && who.product && mask(who.product) === who.product) m.name = who.product;
          if (!m.match.some(x => x.toLowerCase() === who.app)) m.match.push(who.app);
          if (who.version) m.version = who.version;
          m.data = { ...m.data, used: u }; pages(m, found, u, now, who.version);
        });
      } catch (error) { this.ctx().log.warn(`what was found out about ${who.app} is not kept: ${(error as Error).message}`); }
    });
  }
}
/** Since PKM itself opened it, once: how long it took until it answers. */
export function started(mine: OwnHands | undefined): number | undefined { const at = mine?.openedAt; if (!at) return undefined; mine!.openedAt = 0; return Date.now() - at; }
