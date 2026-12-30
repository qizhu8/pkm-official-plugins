/**
 * A function he showed goes into the user manual of its program (`pkm.manuals` of the Knowledge plugin): its steps as text, his cautions,
 * how one sees that it is done. No picture and none of his values go there; what a program needs to do the steps again stays in the
 * recording. What stands there already is shown to him first and replaced only by his click.
 */
import type { PluginContext } from "@pkm/sdk";
import { digestOf, functionText, idOf, learn, manual as local, manuals, prove } from "../store.js";
import type { Showing } from "./recorder.js";
import type { Derived, Kept, Part } from "./steps.js";
import { planOf } from "./plan.js";
import { markdown, parts, stages, type Tongue } from "./words.js";

const fail = (code: string, words: string) => Object.assign(new Error(words), { code });
interface Found { id: string; name: string; version?: string }
interface Fn { manual: string; function: string | null; state: string | null; text: string; digest: string }

export const possible = (ctx: PluginContext) => ctx.call("pkm.manuals", "find", { program: "-" }, { deadlineMs: 5000 }).then(() => true, () => false);
/** The manual of this program, when there is one. */
async function manualIn(ctx: PluginContext, exe: string): Promise<Found | null> { return (await ctx.call<{ manuals: Found[] }>("pkm.manuals", "find", { program: exe }, { deadlineMs: 10_000 })).manuals[0] ?? null; }

/** Without the kind "manual" in this PKM: the manuals this plugin keeps itself (store.ts), the same that exploring fills. */
const here = async (ctx: PluginContext, exe: string) => (await manuals(ctx)).find(m => m.match.some(x => x.toLowerCase() === exe.toLowerCase())) ?? await local(ctx, exe);
export async function manualOf(ctx: PluginContext, exe: string): Promise<Found | null> {
  if (await possible(ctx)) return manualIn(ctx, exe);
  const m = await here(ctx, exe);
  return m && { id: m.app, name: m.name, ...(m.version ? { version: m.version } : {}) };
}
const named = (name: string) => (f: { name: string; labels: string[] }) => [f.name, ...f.labels].some(n => n.trim().toLowerCase() === name.trim().toLowerCase());
/** What stands there for this function, when it is not what this recording put there itself. */
async function there(ctx: PluginContext, exe: string, p: Part): Promise<{ text: string; digest: string; state: string | null } | null> {
  if (!p.name) return null;
  let found: { text: string; digest: string; state: string | null } | null = null;
  if (await possible(ctx)) {
    const m = await manualIn(ctx, exe), f = m && await ctx.call<Fn>("pkm.manuals", "function", { id: m.id, function: p.name, way: "desktop" }, { deadlineMs: 10_000 }).catch(() => null);
    if (f?.function && f.digest) found = f;
  } else {
    const m = await here(ctx, exe), f = m?.functions.find(named(p.name));
    if (m && f?.steps.length) found = { text: functionText(m, f).replace(/^---[\s\S]*?---\s*/, ""), digest: digestOf(f.steps, f.check), state: f.state };
  }
  return found && found.digest !== p.kept?.digest ? { text: found.text, digest: found.digest, state: found.state } : null;
}
const UNDO = { en: "how to undo it", zh: "怎么撤销" };
/** For programs: a plan that a task can carry out, which recording shows it, and how far each stage is known. */
const machineOf = (r: Derived, p: Part, lang: Tongue, area: string) => { const plan = planOf(r, p, area); return { recording: r.id, first: p.first, stages: stages(r, p, lang), ...(plan ? { plan } : {}) }; };
const unknown = (was: string[], r: Derived, p: Part, lang: Tongue) => [...was.filter(t => t !== UNDO.en && t !== UNDO.zh), ...(stages(r, p, lang).some(s => s.stage === "undo" && s.state === "open") ? [UNDO[lang]] : [])];
/** Outside of the steps: what the manual says beside them. */
function beside(r: Derived, p: Part, lang: Tongue) {
  const text = (name: string) => stages(r, p, lang).find(s => s.stage === name)?.text, where = text("where"), undo = r.undos?.[p.first] === "-" ? "-" : text("undo");
  return { ...(where ? { where } : {}), ...(undo ? { undo } : {}) };
}
/** The same as `pkm.manuals` `learn`, into our own. What stands there already is only replaced when he saw it. */
async function learnHere(ctx: PluginContext, r: Derived, p: Part, o: { lang: Tongue; replace?: unknown; area?: unknown }, cautions: Array<{ kind?: "loses" | "final" | "costs" | "asks" | "sends"; text: string }>) {
  const old = await there(ctx, r.program.exe, p);
  if (old && o.replace !== old.digest) throw fail("EXISTS", "the manual says something else about it: look at both first");
  const was = await here(ctx, r.program.exe), f = was?.functions.find(named(p.name!)), its = parts(r, p, o.lang), area = f?.area ?? (typeof o.area === "string" ? o.area.trim() : ""), name = f?.name ?? p.name!;
  await learn(ctx, was?.app ?? r.program.exe, { ...(was ? {} : { name: programName(r) }), match: [r.program.exe], ...(r.program.version ? { version: r.program.version } : {}),
    functions: [{ name, area, steps: its.steps, check: its.check, by: "you", state: "partly", machine: machineOf(r, p, o.lang, area), unknown: unknown(f?.unknown ?? [], r, p, o.lang), sources: [...new Set([...f?.sources ?? [], `shown ${new Date(r.startedAt).toISOString().slice(0, 10)}`])],
      cautions: [...f?.cautions ?? [], ...cautions.filter(c => !f?.cautions.some(x => x.text === c.text))] }] });
  return { manual: was?.app ?? idOf(r.program.exe), function: `${idOf(area) || "other"}/${idOf(name)}`, state: "partly", digest: digestOf(its.steps, its.check) };
}

/** `Label Maker` of `Label Maker - sample.lbl`, when the program itself does not say what it is called. */
export function programName(r: Derived): string {
  const p = r.program.product?.trim();
  if (p && !/\.exe$/i.test(p)) return p;
  const title = r.program.window.split(/\s[-–—|]\s/).map(t => t.trim()).filter(Boolean), exe = r.program.exe.replace(/\.exe$/i, "");
  return title.find(t => t.toLowerCase().replace(/\s/g, "").includes(exe.toLowerCase())) ?? (exe ? exe[0].toUpperCase() + exe.slice(1) : "?");
}

/** What would be written, and what stands there now. */
export async function preview(ctx: PluginContext, showing: Showing, id: unknown, first: unknown, lang: Tongue) {
  const r = showing.get(id), p = partOf(r, first), manual = await manualOf(ctx, r.program.exe);
  return { program: manual?.name ?? programName(r), manual: manual?.id ?? null, name: p.name, text: markdown(r, p, lang), there: await there(ctx, r.program.exe, p) };
}
function partOf(r: Derived, first: unknown): Part {
  const p = r.parts.find(x => x.first === first);
  if (!p) throw fail("NOT_FOUND", "no such function");
  return p;
}

/** By his click. `replace`: the digest of what he saw there. `area`: where in the manual, when he said. */
export async function keep(ctx: PluginContext, showing: Showing, id: unknown, first: unknown, o: { lang: Tongue; replace?: unknown; area?: unknown; automation?: string }): Promise<{ kept: Kept; recording: Derived }> {
  const r = showing.get(id), p = partOf(r, first);
  if (!p.name) throw fail("NO_NAME", "give it a name first: what does one do with it?");
  const manual = await manualOf(ctx, r.program.exe), its = r.warns.filter(w => w.taken && p.steps.includes(r.notes.find(n => n.id === w.note)?.step ?? "")), version = r.program.version;
  const cautions = its.map(w => ({ ...(w.kind ? { kind: w.kind } : {}), text: w.text })), shared = await possible(ctx);
  const done = !shared ? await learnHere(ctx, r, p, o, cautions) : await ctx.call<{ manual: string; function: string; state: string; digest: string }>("pkm.manuals", "learn", {
    ...(manual ? { id: manual.id } : { app: { name: programName(r), match: [r.program.exe], ways: ["desktop"] } }),
    ...(typeof o.area === "string" && o.area.trim() ? { area: o.area.trim() } : {}), title: p.name, way: "desktop", steps: markdown(r, p, o.lang), source: "shown", stages: beside(r, p, o.lang), task: `${r.id}:${p.first}`,
    ...(its.length ? { cautions } : {}), ...(version ? { version } : {}), ...(typeof o.replace === "string" ? { replace: o.replace } : p.kept ? { replace: p.kept.digest } : {}), ...(o.automation ? { automation: o.automation } : {}),
  }, { deadlineMs: 20_000 });
  const kept: Kept = { manual: done.manual, function: done.function, digest: done.digest, at: Date.now(), state: done.state };
  const recording = showing.edit(id, x => { (x.kept ??= {})[p.first] = kept; }, false);
  if (!shared) void ctx.publish("desktop.learn.changed", {}, { durable: false }).catch(() => undefined);
  if (shared) await note(ctx, done.manual, done.function, r.id);
  if (r.asked && recording.parts.every(x => x.kept)) showing.answered(r.asked.id);
  void ctx.publish("desktop.shown", { ...(r.asked ? { asked: r.asked.id } : {}), recording: r.id, program: r.program.exe, functions: recording.parts.flatMap(x => x.kept ? [{ manual: x.kept.manual, function: x.kept.function }] : []) }, { durable: false }).catch(() => undefined);
  return { kept, recording };
}
/** Which recording shows it, beside what else this plugin keeps there (guide.ts). */
async function note(ctx: PluginContext, manual: string, fn: string, recording: string) {
  const { data } = await ctx.call<{ data: Record<string, any> | null }>("pkm.manuals", "data.get", { id: manual }, { deadlineMs: 10_000 }).catch(() => ({ data: undefined as never }));
  // It cannot be read: then nothing of it is written over.
  if (data === undefined) return;
  await ctx.call("pkm.manuals", "data.set", { id: manual, data: { ...(data ?? {}), recordings: { ...(data?.recordings ?? {}), [fn]: recording } } }, { deadlineMs: 10_000 }).catch(error => ctx.log.warn(`the recording of ${fn} is not noted in the manual: ${(error as Error).message}`));
}

/** A program saw that these steps do it. Only when the manual still has the same steps. */
export async function proved(ctx: PluginContext, r: Derived, p: Part, saw: string, more: { version?: string; ms?: number; undone: boolean; lang: Tongue }): Promise<boolean> {
  const k = p.kept;
  if (!k || k.old) return false;
  if (await possible(ctx)) return (await ctx.call<{ matched: boolean }>("pkm.manuals", "prove", { id: k.manual, function: k.function, way: "desktop", saw, digest: k.digest, stages: ["where", "use", "result", ...(more.undone ? ["undo"] : [])], ...(more.version ? { version: more.version } : {}) }, { deadlineMs: 20_000 })).matched;
  const f = (await local(ctx, k.manual))?.functions.find(x => x.id === k.function);
  if (!f || digestOf(f.steps, f.check) !== k.digest) return false;
  await learn(ctx, k.manual, { functions: [{ name: f.name, area: f.area, state: "partly", machine: machineOf(r, p, more.lang, f.area), unknown: unknown(f.unknown, r, p, more.lang) }] });
  await prove(ctx, k.manual, k.function, { saw, ...(more.version ? { version: more.version } : {}), ...(more.ms ? { ms: more.ms } : {}) });
  void ctx.publish("desktop.learn.changed", {}, { durable: false }).catch(() => undefined);
  return true;
}
