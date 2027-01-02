/**
 * User manuals as PKM learned them: one folder for each program, one function for each thing a user wants to do there, in the agreed format
 * (manual.md, <area>/<function>.md, _data/desktop.json). Where PKM itself keeps user manuals (`pkm.manuals`, 5.1.62 or later) they stand in its
 * Library (store-pkm.ts); what was learned here before is carried over once. With an older PKM they stand here, in the plugin's own folder, and
 * the text is made from the data each time, so that both always say the same.
 *
 * Private from the first moment. Who found it out stands beside it.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PluginContext } from "@pkm/sdk";
import { isHis, mask } from "./mask.js";
import { made } from "./made.js";
import { clean } from "./request.js";
import { type Stage, stagesOf } from "./known.js";
import * as pkm from "./store-pkm.js";

/** Loses data, cannot be undone, costs money, asks something, sends data out. */
export type Danger = "loses" | "final" | "costs" | "asks" | "sends";
/** `area`: of a whole area of the program. */
export interface Caution { kind?: Danger; text: string; by?: By; area?: string }
/** `new`: only the name is known. `partly`: from help, a model, or tried without proof. `proven`: a program read the result back. `absent`: looked for, not there. */
export type State = "new" | "partly" | "proven" | "absent";
export type By = "pkm" | "you" | "together";
export interface Proof { at: number; version?: string; way: "desktop"; saw: string; digest: string; ms?: number }
/** An Action or Recipe that does a function, with what it has done so far (made.ts). The best one is `main`. */
export interface Way { name: string; title: string; kind: "action" | "recipe"; role?: "main" | "alternative"; runs?: number; ok?: number; ms?: number; last?: "ok" | "failed"; /** To be checked again: another version. */ again?: true }
/** How it is learned, and what is found out beside the steps (KINDS.md; PKM's Library: `pkm.manuals`, USER-MANUALS.md "Kinds"). */
export type Kind = "now" | "mode" | "steps" | "later" | "yours" | "outside";
export interface Value { name: string; type: "text" | "number" | "formula" | "choice" | "colour" | "place" | "file" | "key"; range?: string; example?: string; tried?: string[] }
export interface Facts {
  kind?: Kind; needs?: string[]; makes?: string[]; values?: Value[]; /** Rules of a drag, and by how much they may be off. */ drag?: Array<{ of: "start" | "end" | "size"; by: string; px?: number }>;
  /** Of a family: how many were tried. */ tried?: { n: number; of: number; like?: string }; /** Why not by trying. */ apart?: { is: "you" | "outside" | "noway"; why: string; step?: number; said?: string };
  /** Of a setting: what it changes; `saw`: a program saw it. */ effect?: { text: string; saw?: string };
}
export interface Fn extends Facts {
  id: string; name: string; labels: string[]; area: string; /** What a drawing or a task looks for, never by its name (`tool`, `undo`, …). */ role?: string;
  sentence: string; state: State; why?: string; steps: string[]; /** Of each step what is so when it was right, and the seconds it may take. */ then?: Array<string | undefined>; within?: Array<number | undefined>; check: string; cautions: Caution[]; unknown: string[]; sources: string[]; by: By; at: number; proof?: Proof;
  /** What a program needs to do it again: element signs, places, checks. Never given to a model as it is, never shared. */
  machine?: unknown; tasks?: string[]; does?: Way[];
  /** How far each stage is known, as PKM's Library says it; without the Library known.ts works it out. */ stages?: Stage[];
  /** Other ids it was learned under; the Library had it at another place. */ also?: string[];
  /** The functions it is made of (ids), or only names. */ parts?: string[];
}
export interface Manual { app: string; name: string; match: string[]; version?: string; at: number; about: string; cautions: Caution[]; functions: Fn[]; data: Record<string, unknown> }

const folder = (ctx: PluginContext, id = "") => path.join(ctx.dataDir, "user-manuals", id);
export const idOf = (name: string) => name.toLowerCase().normalize("NFKC").replace(/\.exe$/, "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60);
export const digestOf = (steps: string[], check: string) => createHash("sha256").update([...steps, check].join("\n").replace(/\s+/g, " ").trim()).digest("base64url").slice(0, 16);
/** The first two numbers: a repair does not move the buttons. */
const line = (v?: string) => v?.split(".").slice(0, 2).join(".") ?? "";
/** Proven with these steps, in this version. */
export const again = (f: Fn, version?: string) => f.state === "proven" && !!f.proof && (f.proof.digest !== digestOf(f.steps, f.check) || !!version && !!f.proof.version && line(version) !== line(f.proof.version));

let writing: Promise<unknown> = Promise.resolve();
const inTurn = <T>(work: () => Promise<T>): Promise<T> => { const next = writing.then(work); writing = next.catch(() => undefined); return next; };

const selfNames = new WeakMap<PluginContext["store"], Map<string, pkm.Says>>();
/** What the program says of itself, where somebody has just asked it. In memory only; `app`: the file its manual is kept under, never that of a packed one. */
export function says(ctx: PluginContext, app: string, what: pkm.Says): void {
  const all = selfNames.get(ctx.store) ?? new Map<string, pkm.Says>(), clean = Object.fromEntries((["product", "says", "publisher"] as const).flatMap(k => what[k]?.trim() ? [[k, what[k]!.trim().slice(0, 120)]] : []));
  selfNames.set(ctx.store, all);
  if (idOf(app) && Object.keys(clean).length) { all.delete(idOf(app)); all.set(idOf(app), clean); if (all.size > 300) all.delete(all.keys().next().value!); }
}
const tools: pkm.Tools = { idOf, digestOf, stagesOf: f => stagesOf({ ...f, stages: undefined }), saysOf: (ctx, app) => selfNames.get(ctx.store)?.get(idOf(app)) };
/** What this process knows of the Library: asked once while it is there, again after 5 s while it is not. */
const library = new WeakMap<PluginContext["store"], { at: number; gone?: true; there: Promise<boolean> }>();
/** Whether the manuals stand in PKM's Library. What was written here before, or while it was away for an update, is carried over first. */
async function inLibrary(ctx: PluginContext): Promise<boolean> {
  const was = library.get(ctx.store);
  if (was && (!was.gone || Date.now() - was.at < 5_000)) return was.there;
  const now: { at: number; gone?: true; there: Promise<boolean> } = { at: Date.now(), there: Promise.resolve(false) };
  now.there = (async () => {
    const there = await pkm.there(ctx).catch(error => { ctx.log.warn(`PKM's Library does not answer, the user manuals stay here for now: ${(error as Error).message}`); return false; });
    if (there) await carry(ctx); else { now.at = Date.now(); now.gone = true; }
    return there;
  })();
  library.set(ctx.store, now);
  return now.there;
}
/** The Library, or this folder. An answer that it is gone (an update of PKM's part) is no reason to fail: it is looked for again. */
async function either<T>(ctx: PluginContext, there: () => Promise<T>, here: () => Promise<T>): Promise<T> {
  if (await inLibrary(ctx)) try { return await there(); } catch (error) {
    if (!/no enabled plugin provides/i.test((error as Error).message)) throw error;
    library.delete(ctx.store);
  }
  return here();
}
const withActions = (m: Manual | null) => { for (const f of m?.functions ?? []) if (f.state === "proven" && !f.does) f.does = made(m!.app, f); return m; };

export const manual = (ctx: PluginContext, app: string): Promise<Manual | null> => !idOf(app) ? Promise.resolve(null) : either(ctx, async () => withActions(await pkm.manual(ctx, app, tools)), () => local(ctx, app));
async function local(ctx: PluginContext, app: string): Promise<Manual | null> {
  const id = idOf(app);
  if (!id) return null;
  try { const m = JSON.parse(await readFile(path.join(folder(ctx, id), "_data", "desktop.json"), "utf8")) as Manual; return Array.isArray(m.functions) ? withActions(m) : null; } catch { return null; }
}
export const manuals = (ctx: PluginContext): Promise<Manual[]> => either(ctx, async () => (await pkm.manuals(ctx, tools)).map(m => withActions(m)!), () => locals(ctx));
async function locals(ctx: PluginContext): Promise<Manual[]> {
  const names = await readdir(folder(ctx)).catch(() => [] as string[]);
  return (await Promise.all(names.map(n => local(ctx, n)))).filter(m => m !== null).sort((a, b) => b.at - a.at);
}
export const forget = (ctx: PluginContext, app: string): Promise<void> => inTurn(async () => {
  if (!idOf(app)) return;
  await either(ctx, () => pkm.forget(ctx, app, tools), async () => undefined);
  await rm(folder(ctx, idOf(app)), { recursive: true, force: true });
});

/** What each write to the Library changed, for the list of a task (trail.ts). */
const told = new WeakMap<Manual, pkm.Changes>();
export const changesOf = (m: Manual): pkm.Changes => told.get(m) ?? [];

interface Moved { at: number; /** Functions that say something else in the Library: the user's text there stayed. */ other?: string[] }
/** What was learned in this folder goes into the Library: once, and again only what was learned here since. The folder stays as it is. */
async function carry(ctx: PluginContext): Promise<void> {
  await tidyHere(ctx).catch(() => undefined);
  for (const mine of await locals(ctx)) {
    const file = path.join(folder(ctx, mine.app), "_data", "moved.json"), moved = await readFile(file, "utf8").then(t => JSON.parse(t) as Moved, () => null);
    if (moved && moved.at >= mine.at) continue;
    try {
      const since = moved?.at ?? 0, news = mine.functions.filter(f => f.at > since || (f.proof?.at ?? 0) > since);
      const { manual: now } = await pkm.change(ctx, mine.app, m => {
        if (!m.functions.length && !m.at) m.name = mine.name;
        if (!m.about) m.about = mine.about;
        if (mine.version && (!m.version || mine.version.localeCompare(m.version, "en", { numeric: true }) > 0)) m.version = mine.version;
        m.match = [...new Set([...m.match, ...mine.match])];
        m.cautions.push(...mine.cautions.filter(c => !m.cautions.some(x => pkm.careText(x) === pkm.careText(c))));
        m.data = { ...m.data, ...mine.data };
        for (const f of news) {
          const was = m.functions.find(x => x.id === f.id || x.name.trim().toLowerCase() === f.name.trim().toLowerCase());
          if (!was) m.functions.push(structuredClone(f));
          else if (was.at >= f.at) Object.assign(was, { machine: was.machine ?? f.machine, does: was.does ?? f.does, role: was.role ?? f.role, tasks: was.tasks ?? f.tasks });
          else Object.assign(was, structuredClone(f), { id: was.id, name: was.name, area: was.area, labels: [...new Set([...was.labels, ...f.labels])] });
        }
      }, tools);
      const other = news.filter(f => { const x = now.functions.find(x => x.id === f.id || x.also?.includes(f.id) || x.name.trim().toLowerCase() === f.name.trim().toLowerCase()); return !x || f.steps.length > 0 && digestOf(x.steps, x.check) !== digestOf(f.steps, f.check); }).map(f => f.id);
      await writeFile(file, JSON.stringify({ at: mine.at, ...(other.length ? { other } : {}) } satisfies Moved), { mode: 0o600 });
      ctx.log.info?.(`the user manual of ${mine.name} is in PKM's Library now: ${news.length} functions${other.length ? `; the Library keeps its own text of ${other.join(", ")}` : ""}`);
    } catch (error) { ctx.log.warn(`the user manual of ${mine.name} is not in PKM's Library yet: ${(error as Error).message}`); }
  }
}

async function change(ctx: PluginContext, app: string, how: (m: Manual) => void, asked?: Map<string, string>): Promise<Manual> {
  return inTurn(() => {
    if (!idOf(app)) throw new Error("which program?");
    return either(ctx, async () => { const r = await pkm.change(ctx, app, m => { withActions(m); how(m); }, tools, asked); told.set(withActions(r.manual)!, r.changes); return r.manual; }, () => changeHere(ctx, app, how));
  });
}
async function changeHere(ctx: PluginContext, app: string, how: (m: Manual) => void): Promise<Manual> {
  const id = idOf(app), m = await local(ctx, app) ?? { app: id, name: app.replace(/\.exe$/i, ""), match: [], at: 0, about: "", cautions: [], functions: [], data: {} };
  how(m);
  m.at = Date.now();
  await write(ctx, m);
  return m;
}
/** For what programs find out by themselves (gained.ts). */
export const edit = (ctx: PluginContext, app: string, how: (m: Manual) => void): Promise<Manual> => change(ctx, app, how);
export interface Learned extends Partial<Omit<Fn, "id" | "at" | "proof" | "tasks" | "state" | "apart">> { apart?: Facts["apart"] | false; name: string; area: string; state?: Exclude<State, "proven">; /** The same task twice writes once. */ task?: string;
  /** The digest (`digestOf`) of the steps that he saw there and wants replaced. Without it, steps he wrote himself in PKM's Library stay. */ replace?: string }
const isIt = (id: string) => (f: Fn) => f.id === id || !!f.also?.includes(id);
/** A checkpoint is part of its step. */
export const marks = (f: Pick<Fn, "steps" | "then" | "within">) => f.steps.map((_, i) => `${f.then?.[i] ?? ""}|${f.within?.[i] ?? ""}`).join("\n");
/** New knowledge in the place of old: by the function's id. It never makes a function proven, and what is proven stays so while its steps are the same. */
export const learn = (ctx: PluginContext, app: string, more: { name?: string; match?: string[]; version?: string; about?: string; cautions?: Caution[]; functions?: Learned[] }): Promise<Manual> => change(ctx, app, m => {
  if (more.name) m.name = clean(more.name, 120);
  if (more.about) m.about = clean(more.about, 600);
  if (more.version) m.version = more.version;
  m.match = [...new Set([...m.match, ...(more.match ?? []).filter(x => !isHis(x))])];
  for (const c of more.cautions ?? []) if (!m.cautions.some(x => x.text === c.text)) m.cautions.push(c);
  for (const { task, replace: _r, apart, ...f } of more.functions ?? []) {
    const id = `${idOf(f.area) || "other"}/${idOf(f.name)}`, was = m.functions.find(isIt(id));
    if (!was && (f.by ?? "pkm") === "pkm" && isGone(m, f)) continue;
    if (was && task && was.tasks?.includes(task)) continue;
    const next: Fn = { labels: [], sentence: "", steps: [], check: "", cautions: [], unknown: [], sources: [], by: "pkm", ...was, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)), id: was?.id ?? id, name: f.name, area: f.area, at: Date.now(),
      state: f.state ?? (f.steps?.length ? "partly" : was?.state ?? "new"), ...(task ? { tasks: [...was?.tasks ?? [], task].slice(-20) } : {}) };
    // Other steps bring their own checkpoints; `apart: false`: it can be tried again.
    if (f.steps) for (const k of ["then", "within"] as const) if (!f[k]) delete next[k];
    if (apart === false) delete next.apart; else if (apart) next.apart = apart;
    if (was?.by && f.by && was.by !== f.by) next.by = "together";
    if (was?.proof && was.state === "proven" && next.state !== "absent" && digestOf(next.steps, next.check) === was.proof.digest && marks(next) === marks(was)) next.state = "proven"; else if (next.state !== "proven") delete next.proof;
    if (was) m.functions[m.functions.indexOf(was)] = next; else m.functions.push(next);
  }
}, new Map((more.functions ?? []).flatMap(f => f.replace ? [[`${idOf(f.area) || "other"}/${idOf(f.name)}`, f.replace] as const] : [])));
/** Only for what a program saw (trial.ts); no agent and no model gets here. */
export const prove = (ctx: PluginContext, app: string, id: string, p: { saw: string; version?: string; ms?: number }): Promise<Manual> => change(ctx, app, m => {
  const f = m.functions.find(isIt(id));
  if (!f && goneOf(m).some(g => g.area ? id.startsWith(`${g.area}/`) : g.functions.some(x => x.id === id))) return;
  if (!f) throw new Error(`no function ${id}`);
  f.state = "proven"; delete f.why; delete f.apart;
  f.proof = { at: Date.now(), way: "desktop", saw: clean(p.saw, 300), digest: digestOf(f.steps, f.check), ...(p.version ? { version: p.version } : {}), ...(p.ms ? { ms: p.ms } : {}) };
  // What is proven can be done again: its Action is there from now on.
  f.does = made(m.app, f).map(({ again: _, ...w }) => w);
});
/** The Actions of one function, and what a program needs for them. */
export const change1 = (ctx: PluginContext, app: string, id: string, how: (f: Fn) => void) => change(ctx, app, m => { const f = m.functions.find(isIt(id)); if (f) how(f); });
/** Of runs before 0.7.0-beta.18 in which no button could be pressed: what they wrote says nothing about the program. Proven functions, what he showed, and what stands where stay. */
export const tidy = (ctx: PluginContext): Promise<void> => either(ctx, async () => undefined, () => inTurn(() => tidyHere(ctx)));
async function tidyHere(ctx: PluginContext): Promise<void> {
  for (const m of await locals(ctx)) {
    if (!m.functions.some(f => f.state !== "proven" && /stale-target/.test(f.why ?? ""))) continue;
    const gone = m.functions.filter(f => f.by === "pkm" && f.state !== "proven");
    await changeHere(ctx, m.app, x => { x.functions = x.functions.filter(f => !gone.some(g => g.id === f.id)); });
    await Promise.all(gone.map(f => rm(path.join(folder(ctx, m.app), `${f.id}.md`), { force: true })));
  }
}
/** What it is called when he chose it, and by what it is found. */
export const called = (ctx: PluginContext, app: string, name: string, match: string[]) => change(ctx, app, m => { m.name = clean(name, 120) || m.name; m.match = [...new Set([...m.match, ...match.filter(x => !isHis(x))])]; });
/** He begins anew: what PKM found by itself goes, what he showed or wrote stays. */
export async function restart(ctx: PluginContext, app: string): Promise<void> {
  const m = await manual(ctx, app);
  if (!m) return;
  const gone = m.functions.filter(f => f.by === "pkm");
  await change(ctx, app, x => { x.functions = x.functions.filter(f => f.by !== "pkm"); delete x.data.elements; });
  await Promise.all(gone.map(f => rm(path.join(folder(ctx, m.app), `${f.id}.md`), { force: true })));
}
export const setData = (ctx: PluginContext, app: string, data: Record<string, unknown>) => change(ctx, app, m => { m.data = { ...m.data, ...data }; });

/** What he took out by hand: it is not learned again until he puts it back. With `area`: all that stands there, also what would come. */
export interface Gone { id: string; name: string; zh?: string; area?: string; at: number; functions: Fn[] }
export const goneOf = (m: Manual | null): Gone[] => Array.isArray(m?.data.gone) ? m!.data.gone as Gone[] : [];
/** What he said beforehand is not to be learned here, in his words: "printing, my macros". */
export const avoids = (m: Manual | null): string[] => String(m?.data.avoid ?? "").split(/[,，、;；\n]+/).map(t => t.trim().toLowerCase()).filter(t => t.length > 1 || /[^\x20-\x7e]/.test(t));
/** Whether it speaks of one of them. A Latin word counts as a whole, with or without an s or ing at its end. */
export const avoided = (terms: string[], ...texts: Array<string | undefined>): boolean => terms.some(t => texts.some(x => x && (/^[\x20-\x7e]+$/.test(t) ? new RegExp(`(?<![a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/(?<=[a-z]{3})(?:ing|s)$/, "")}(?:s|es|ing)?(?![a-z0-9])`, "i").test(x) : x.toLowerCase().includes(t))));
export const isGone = (m: Manual | null, f: { name: string; area: string; zh?: string; labels?: string[] }): boolean => { const area = idOf(f.area) || "other", name = f.name.trim().toLowerCase(); return avoided(avoids(m), f.name, f.area, f.zh, ...f.labels ?? []) || goneOf(m).some(g => g.area ? g.area === area : g.functions.some(x => x.name.trim().toLowerCase() === name)); };
export async function takeOut(ctx: PluginContext, app: string, at: { fn?: string; area?: string }): Promise<void> {
  const files: string[] = [];
  const m = await change(ctx, app, m => {
    const area = at.area === undefined ? undefined : idOf(at.area) || "other", out = m.functions.filter(f => area ? (idOf(f.area) || "other") === area : isIt(at.fn ?? "")(f));
    if (!out.length && !area) throw new Error("no such function");
    const before = goneOf(m).filter(g => area && g.functions.some(f => (idOf(f.area) || "other") === area)), one = out[0];
    m.functions = m.functions.filter(f => !out.includes(f));
    files.push(...out.map(f => f.id));
    m.data = { ...m.data, gone: [...goneOf(m).filter(g => !before.includes(g) && g.id !== (area ? `#${area}` : one?.id)), { id: area ? `#${area}` : one.id, name: area ? at.area! : one.name, ...(!area && one.labels[0] ? { zh: one.labels[0] } : {}), ...(area ? { area } : {}), at: Date.now(), functions: [...before.flatMap(g => g.functions), ...out] }] };
  });
  await Promise.all(files.map(id => rm(path.join(folder(ctx, m.app), `${id}.md`), { force: true })));
}
/** He says beforehand what is not to be learned in this program; what is known of it already goes the same way, and can be put back. */
export async function avoid(ctx: PluginContext, app: string, text: string): Promise<number> {
  const said = clean(text, 500), m = await change(ctx, app, m => { m.data = { ...m.data, avoid: said || undefined }; }), terms = avoids(m), out = m.functions.filter(f => avoided(terms, f.name, f.area, ...f.labels));
  for (const f of out) await takeOut(ctx, app, { fn: f.id });
  return out.length;
}
export const putBack = (ctx: PluginContext, app: string, id: string): Promise<Manual> => change(ctx, app, m => {
  const g = goneOf(m).find(x => x.id === id);
  if (!g) throw new Error("it is not there any more");
  m.functions.push(...g.functions.filter(f => !m.functions.some(isIt(f.id))));
  m.data = { ...m.data, gone: goneOf(m).filter(x => x !== g) };
});
/** Functions that an earlier run made of his own things ("Go to my Taxes folder"): the one for all of them takes their place. */
export async function withoutTheirs(ctx: PluginContext, app: string, names: string[], one: string): Promise<string[]> {
  const word = (t: string) => ` ${t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `, all = [...new Set(names.map(n => word(n)))].filter(n => n.trim().length > 1), has = (t: string) => all.some(n => word(t).includes(n));
  const m = await manual(ctx, app), out = m?.functions.filter(f => f.by === "pkm" && has(f.name)) ?? [], said = m?.functions.filter(f => f.by === "pkm" && !has(f.name) && has(f.sentence)) ?? [];
  if (!out.length && !said.length) return [];
  await change(ctx, app, x => {
    x.functions = x.functions.filter(f => !out.some(o => o.id === f.id));
    for (const f of x.functions) if (said.some(o => o.id === f.id)) for (const n of [...names].sort((a, b) => b.length - a.length)) if (n.trim().length > 1) f.sentence = f.sentence.replaceAll(n.trim(), `‹${one}›`);
  });
  await Promise.all(out.map(f => rm(path.join(folder(ctx, m!.app), `${f.id}.md`), { force: true })));
  return out.map(f => f.name);
}

/** The user adds, changes or takes away a caution: of a function, of an area, or of the whole program. `was`: the text that stands there. */
export const careIs = (ctx: PluginContext, app: string, at: { fn?: string; area?: string }, was: string | null, now: { kind?: Danger; text: string } | null) => change(ctx, app, m => {
  const f = at.fn ? m.functions.find(x => x.id === at.fn) : null;
  if (at.fn && !f) throw new Error(`no function ${at.fn}`);
  const list = (f ?? m).cautions, i = was === null ? -1 : list.findIndex(c => c.text === was && (f || (c.area ?? "") === (at.area ?? "")));
  if (was !== null && i < 0) throw new Error("this caution is no longer there");
  const next: Caution[] = now ? [{ text: clean(now.text, 300), by: "you", ...(now.kind ? { kind: now.kind } : {}), ...(at.area && !f ? { area: at.area } : {}) }] : [];
  if (now && !next[0].text) throw new Error("what is to be careful about?");
  if (i < 0) list.push(...next); else list.splice(i, 1, ...next);
});

/** What the last look found: every control with a name, by the group or the menu it stands in. Read by a program, so where it is needs no other proof. */
export interface Seen { role: string; name: string; id?: string; k?: string; via?: string; group?: string }
export function groups(m: Manual): Array<{ name: string; menu: boolean; names: string[] }> {
  const all = (Array.isArray(m.data.elements) ? m.data.elements : []) as Seen[], byK = new Map(all.map(x => [x.k, x])), out = new Map<string, { name: string; menu: boolean; names: string[] }>();
  for (const x of all) {
    if (!x.name?.trim() || !/button|menu item|list item|tab item|check box|radio button|combo box|slider|edit|hyperlink|spinner/.test(x.role) || /dismiss/i.test(x.id ?? "")) continue;
    const via = x.via ? byK.get(x.via) : undefined, name = via?.name ?? x.group ?? "", key = `${via ? ">" : ""}${name}`, g = out.get(key) ?? { name, menu: !!via, names: [] };
    const n = mask(x.name);
    if (!g.names.includes(n)) g.names.push(n);
    out.set(key, g);
  }
  return [...out.values()];
}

// ---- as text ----

const MARK: Record<State, string> = { new: "[ ]", partly: "[/]", proven: "[x]", absent: "[-]" };
const care = (c: Caution) => `- ${c.kind ? `[${c.kind}] ` : ""}${c.area ? `${c.area}: ` : ""}${c.text}`;
const front = (o: Record<string, unknown>) => ["---", ...Object.entries(o).map(([k, v]) => `${k}: ${JSON.stringify(v)}`), "---"].join("\n");
const sorted = (m: Manual) => { const areas = [...new Set(m.functions.map(f => f.area))]; return areas.map(a => ({ area: a, functions: m.functions.filter(f => f.area === a) })); };
export function functionText(m: Manual, f: Fn): string {
  return [front({ schema: "pkm.knowledge/v1", name: f.name, labels: f.labels, does: f.does?.map(w => `automation:${w.name}`) ?? [], proof: f.proof ? [`${new Date(f.proof.at).toISOString().slice(0, 10)}, ${f.proof.version || "version not known"}, desktop, pkm.desktop: ${f.proof.saw} (${f.proof.digest})`] : [], by: f.by, ...(f.role ? { role: f.role } : {}) }),
    `# ${f.name}`, f.sentence, ...(f.cautions.length ? ["## Cautions", f.cautions.map(care).join("\n")] : []),
    ...(f.steps.length ? ["## Desktop", [...f.steps.map((s, i) => `${i + 1}. ${s}${f.then?.[i] ? `\n   Then${f.within?.[i] ? ` (within ${f.within[i]} s)` : ""}: ${f.then[i]}` : ""}`), `\nCheck: ${f.check || "not known"}`].join("\n")] : []),
    ...(f.why || f.unknown.length ? ["## Not known yet", [...(f.why ? [f.why] : []), ...f.unknown].map(t => `- ${t}`).join("\n")] : []), ...(f.sources.length ? ["## Sources", f.sources.map(s => `- ${s}`).join("\n")] : [])].join("\n\n") + "\n";
}
export function manualText(m: Manual): string {
  return [front({ schema: "pkm.knowledge/v1", name: m.name, description: m.about, labels: [], match: m.match, ways: ["desktop"], version: m.version ?? "" }), `# ${m.name}`, m.about, ...(m.cautions.length ? ["## Cautions", m.cautions.map(care).join("\n")] : []),
    "## Contents", ...sorted(m).map(({ area, functions }) => `### ${area || "Other"}\n${functions.map(f => `- ${MARK[f.state]} ${f.state === "new" || f.state === "absent" ? f.name : `[${f.name}](${f.id}.md)`}: ${f.state === "absent" ? "not there" : f.sentence}`).join("\n")}`),
    ...(groups(m).length ? [`## Where things are\n\n${groups(m).map(g => `- ${g.menu ? `Behind “${g.name}”` : g.name || "In the window"}: ${g.names.join(", ")}`).join("\n")}`] : []),
    "`[ ]` not learned, `[/]` partly, `[x]` proven by a program check, `[-]` looked for, not there."].filter(Boolean).join("\n\n") + "\n";
}
async function write(ctx: PluginContext, m: Manual) {
  const dir = folder(ctx, m.app), put = async (file: string, text: string) => { await mkdir(path.dirname(file), { recursive: true, mode: 0o700 }); await writeFile(`${file}.new`, text, { mode: 0o600 }); await rename(`${file}.new`, file); };
  await put(path.join(dir, "_data", "desktop.json"), JSON.stringify(m));
  await put(path.join(dir, "manual.md"), manualText(m));
  for (const f of m.functions) if (f.state === "partly" || f.state === "proven") await put(path.join(dir, `${f.id}.md`), functionText(m, f));
}
