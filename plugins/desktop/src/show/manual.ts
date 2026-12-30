/**
 * A function he showed goes into the user manual of its program (`pkm.manuals` of the Knowledge plugin): its steps as text, his cautions,
 * how one sees that it is done. No picture and none of his values go there; what a program needs to do the steps again stays in the
 * recording. What stands there already is shown to him first and replaced only by his click.
 */
import type { PluginContext } from "@pkm/sdk";
import type { Showing } from "./recorder.js";
import type { Derived, Kept, Part } from "./steps.js";
import { markdown, type Tongue } from "./words.js";

const fail = (code: string, words: string) => Object.assign(new Error(words), { code });
interface Found { id: string; name: string; version?: string }
interface Fn { manual: string; function: string | null; state: string | null; text: string; digest: string }

export const possible = (ctx: PluginContext) => ctx.call("pkm.manuals", "find", { program: "-" }, { deadlineMs: 5000 }).then(() => true, () => false);
/** The manual of this program, when there is one. */
export async function manualOf(ctx: PluginContext, exe: string): Promise<Found | null> { return (await ctx.call<{ manuals: Found[] }>("pkm.manuals", "find", { program: exe }, { deadlineMs: 10_000 })).manuals[0] ?? null; }

/** `Label Maker` of `Label Maker - sample.lbl`, when the program itself does not say what it is called. */
export function programName(r: Derived): string {
  const p = r.program.product?.trim();
  if (p && !/\.exe$/i.test(p)) return p;
  const title = r.program.window.split(/\s[-–—|]\s/).map(t => t.trim()).filter(Boolean), exe = r.program.exe.replace(/\.exe$/i, "");
  return title.find(t => t.toLowerCase().replace(/\s/g, "").includes(exe.toLowerCase())) ?? (exe ? exe[0].toUpperCase() + exe.slice(1) : "?");
}

/** What would be written, and what stands there now. */
export async function preview(ctx: PluginContext, showing: Showing, id: unknown, first: unknown, lang: Tongue) {
  const r = showing.get(id), p = partOf(r, first), text = markdown(r, p, lang), manual = await manualOf(ctx, r.program.exe);
  const there = manual && p.name ? await ctx.call<Fn>("pkm.manuals", "function", { id: manual.id, function: p.name, way: "desktop" }, { deadlineMs: 10_000 }).catch(() => null) : null;
  const other = there?.function && there.digest && there.digest !== p.kept?.digest ? { text: there.text, digest: there.digest, state: there.state } : null;
  return { program: manual?.name ?? programName(r), manual: manual?.id ?? null, name: p.name, text, there: other };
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
  const done = await ctx.call<{ manual: string; function: string; state: string; digest: string }>("pkm.manuals", "learn", {
    ...(manual ? { id: manual.id } : { app: { name: programName(r), match: [r.program.exe], ways: ["desktop"] } }),
    ...(typeof o.area === "string" && o.area.trim() ? { area: o.area.trim() } : {}), title: p.name, way: "desktop", steps: markdown(r, p, o.lang), source: "shown", task: `${r.id}:${p.first}`,
    ...(its.length ? { cautions: its.map(w => ({ ...(w.kind ? { kind: w.kind } : {}), text: w.text })) } : {}), ...(version ? { version } : {}), ...(typeof o.replace === "string" ? { replace: o.replace } : p.kept ? { replace: p.kept.digest } : {}), ...(o.automation ? { automation: o.automation } : {}),
  }, { deadlineMs: 20_000 });
  const kept: Kept = { manual: done.manual, function: done.function, digest: done.digest, at: Date.now(), state: done.state };
  const recording = showing.edit(id, x => { (x.kept ??= {})[p.first] = kept; }, false);
  await note(ctx, done.manual, done.function, r.id);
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
