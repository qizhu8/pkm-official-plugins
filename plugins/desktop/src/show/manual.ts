/**
 * A function he showed goes into the user manual of its program (store.ts, which knows where that is): its steps as text, his cautions, how one
 * sees that it is done. No picture and none of his values go there; what a program needs to do the steps again stays in the recording. What
 * stands there already is shown to him first and replaced only by his click.
 */
import type { PluginContext } from "@pkm/sdk";
import { digestOf, type Fn, functionText, idOf, learn, type Manual, manual as manualBy, manuals, prove } from "../store.js";
import type { Showing } from "./recorder.js";
import type { Derived, Kept, Part } from "./steps.js";
import { planOf } from "./plan.js";
import { markdown, parts, stages, type Tongue } from "./words.js";

const fail = (code: string, words: string) => Object.assign(new Error(words), { code });

/** The manual of this program, when there is one. */
export const manualOf = async (ctx: PluginContext, exe: string): Promise<Manual | null> => (await manuals(ctx)).find(m => m.match.some(x => x.toLowerCase() === exe.toLowerCase())) ?? await manualBy(ctx, exe);
/** What its manual is kept under. */
export const keyOf = (r: { program: { exe: string; book?: string } }) => r.program.book ? `${r.program.book}.exe` : r.program.exe;
const named = (name: string) => (f: Fn) => [f.name, ...f.labels].some(n => n.trim().toLowerCase() === name.trim().toLowerCase());

/** `Label Maker` of `Label Maker - sample.lbl`, when the program itself does not say what it is called. */
export function programName(r: Derived): string {
  const p = r.program.product?.trim();
  if (p && !/\.exe$/i.test(p)) return p;
  const title = r.program.window.split(/\s[-–—|]\s/).map(t => t.trim()).filter(Boolean), exe = r.program.exe.replace(/\.exe$/i, "");
  return title.find(t => t.toLowerCase().replace(/\s/g, "").includes(exe.toLowerCase())) ?? (exe ? exe[0].toUpperCase() + exe.slice(1) : "?");
}

/** What stands there for this function, when it is not what this recording put there itself. */
function there(m: Manual | null, p: Part): { text: string; digest: string; state: string; by: Fn["by"] } | null {
  const f = p.name ? m?.functions.find(named(p.name)) : undefined;
  if (!m || !f?.steps.length) return null;
  const digest = digestOf(f.steps, f.check);
  return digest === p.kept?.digest ? null : { text: functionText(m, f).replace(/^---[\s\S]*?---\s*/, "").replace(/^# .*\n+/, ""), digest, state: f.state, by: f.by };
}
/** What would be written, and what stands there now. */
export async function preview(ctx: PluginContext, showing: Showing, id: unknown, first: unknown, lang: Tongue) {
  const r = showing.get(id), p = partOf(r, first), m = await manualOf(ctx, keyOf(r));
  return { program: m?.name ?? programName(r), manual: m?.app ?? null, name: p.name, text: markdown(r, p, lang), there: there(m, p) };
}
function partOf(r: Derived, first: unknown): Part {
  const p = r.parts.find(x => x.first === first);
  if (!p) throw fail("NOT_FOUND", "no such function");
  return p;
}

const UNDO = { en: "how to undo it", zh: "怎么撤销" };
/** For programs: a plan that a task can carry out, which recording shows it, and how far each stage is known. */
const machineOf = (r: Derived, p: Part, lang: Tongue, area: string) => { return { recording: r.id, first: p.first, stages: stages(r, p, lang), ...planOf(r, p, area) }; };
const unknown = (was: string[], r: Derived, p: Part, lang: Tongue) => [...was.filter(t => t !== UNDO.en && t !== UNDO.zh), ...(stages(r, p, lang).some(s => s.stage === "undo" && s.state === "open") ? [UNDO[lang]] : [])];

/** `replace`: the digest of what he saw there. `area`: where in the manual, when he said. `over`: also what PKM found by itself gives way, he showed it because that did not work. */
export async function keep(ctx: PluginContext, showing: Showing, id: unknown, first: unknown, o: { lang: Tongue; replace?: unknown; area?: unknown; over?: boolean }): Promise<{ kept: Kept; recording: Derived }> {
  const r = showing.get(id), p = partOf(r, first);
  if (!p.name) throw fail("NO_NAME", "give it a name first: what does one do with it?");
  const m = await manualOf(ctx, keyOf(r)), old = there(m, p), replace = old && o.over && old.by === "pkm" ? old.digest : o.replace;
  if (old && replace !== old.digest) throw fail("EXISTS", "the manual says something else about it: look at both first");
  const f = m?.functions.find(named(p.name)), its = parts(r, p, o.lang), area = f?.area ?? (typeof o.area === "string" ? o.area.trim() : ""), name = f?.name ?? p.name;
  const cautions = r.warns.filter(w => w.taken && p.steps.includes(r.notes.find(n => n.id === w.note)?.step ?? "")).map(w => ({ ...(w.kind ? { kind: w.kind } : {}), text: w.text }));
  const now = await learn(ctx, m?.app ?? keyOf(r), { ...(m ? {} : { name: programName(r) }), match: [keyOf(r)], ...(r.program.version ? { version: r.program.version } : {}),
    functions: [{ name, area, steps: its.steps, check: its.check, by: "you", state: "partly", machine: machineOf(r, p, o.lang, area), unknown: unknown(f?.unknown ?? [], r, p, o.lang), sources: [...new Set([...f?.sources ?? [], `shown ${new Date(r.startedAt).toISOString().slice(0, 10)}`])],
      cautions: [...f?.cautions ?? [], ...cautions.filter(c => !f?.cautions.some(x => x.text === c.text))], ...(typeof replace === "string" ? { replace } : p.kept ? { replace: p.kept.digest } : {}) }] });
  const it = now.functions.find(named(name)), kept: Kept = { manual: now.app, function: it?.id ?? `${idOf(area) || "other"}/${idOf(name)}`, digest: digestOf(its.steps, its.check), at: Date.now(), state: it?.state ?? "partly" };
  const recording = showing.edit(id, x => { (x.kept ??= {})[p.first] = kept; }, false);
  if (r.asked && recording.parts.every(x => x.kept || x.folded)) showing.answered(r.asked.id);
  void ctx.publish("desktop.shown", { ...(r.asked ? { asked: r.asked.id } : {}), recording: r.id, program: keyOf(r), functions: recording.parts.flatMap(x => x.kept ? [{ manual: x.kept.manual, function: x.kept.function }] : []) }, { durable: false }).catch(() => undefined);
  void ctx.publish("desktop.learn.changed", {}, { durable: false }).catch(() => undefined);
  return { kept, recording };
}

/** A program saw that these steps do it. Only when the manual still has the same steps. */
export async function proved(ctx: PluginContext, r: Derived, p: Part, saw: string, more: { version?: string; ms?: number; lang: Tongue }): Promise<boolean> {
  const k = p.kept, f = k && !k.old ? (await manualBy(ctx, k.manual))?.functions.find(x => x.id === k.function || x.also?.includes(k.function)) : undefined;
  if (!k || !f || digestOf(f.steps, f.check) !== k.digest) return false;
  await learn(ctx, k.manual, { functions: [{ name: f.name, area: f.area, state: "partly", machine: machineOf(r, p, more.lang, f.area), unknown: unknown(f.unknown, r, p, more.lang) }] });
  await prove(ctx, k.manual, f.id, { saw, ...(more.version ? { version: more.version } : {}), ...(more.ms ? { ms: more.ms } : {}) });
  void ctx.publish("desktop.learn.changed", {}, { durable: false }).catch(() => undefined);
  return true;
}
