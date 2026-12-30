/**
 * User manuals as PKM learned them: one folder for each program, one function for each thing a user wants to do there, in the agreed format
 * (manual.md, <area>/<function>.md, _data/desktop.json). It has the methods of the contract `pkm.manuals` v1, so that the Knowledge plugin can
 * take its place: `index`, `function`, `learn`, `prove`, `data`. The text is made from the data each time, so that both always say the same.
 *
 * Private from the first moment: only on this computer, for this user, in the plugin's own folder. Who found it out stands beside it.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PluginContext } from "@pkm/sdk";
import { mask } from "./mask.js";
import { made } from "./made.js";
import { clean } from "./request.js";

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
export interface Fn {
  id: string; name: string; labels: string[]; area: string; /** What a drawing or a task looks for, never by its name (`tool`, `undo`, …). */ role?: string;
  sentence: string; state: State; why?: string; steps: string[]; check: string; cautions: Caution[]; unknown: string[]; sources: string[]; by: By; at: number; proof?: Proof;
  /** What a program needs to do it again: element signs, places, checks. Never given to a model as it is, never shared. */
  machine?: unknown; tasks?: string[]; does?: Way[];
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

export async function manual(ctx: PluginContext, app: string): Promise<Manual | null> {
  const id = idOf(app);
  if (!id) return null;
  try { const m = JSON.parse(await readFile(path.join(folder(ctx, id), "_data", "desktop.json"), "utf8")) as Manual; if (!Array.isArray(m.functions)) return null; for (const f of m.functions) if (f.state === "proven" && !f.does) f.does = made(m.app, f); return m; } catch { return null; }
}
export async function manuals(ctx: PluginContext): Promise<Manual[]> {
  const names = await readdir(folder(ctx)).catch(() => [] as string[]);
  return (await Promise.all(names.map(n => manual(ctx, n)))).filter(m => m !== null).sort((a, b) => b.at - a.at);
}
export const forget = (ctx: PluginContext, app: string) => inTurn(() => idOf(app) ? rm(folder(ctx, idOf(app)), { recursive: true, force: true }) : Promise.resolve());

async function change(ctx: PluginContext, app: string, how: (m: Manual) => void): Promise<Manual> {
  return inTurn(async () => {
    const id = idOf(app);
    if (!id) throw new Error("which program?");
    const m = await manual(ctx, app) ?? { app: id, name: app.replace(/\.exe$/i, ""), match: [], at: 0, about: "", cautions: [], functions: [], data: {} };
    how(m);
    m.at = Date.now();
    await write(ctx, m);
    return m;
  });
}
export interface Learned extends Partial<Omit<Fn, "id" | "at" | "proof" | "tasks" | "state">> { name: string; area: string; state?: Exclude<State, "proven">; /** The same task twice writes once. */ task?: string }
/** New knowledge in the place of old: by the function's id. It never makes a function proven, and what is proven stays so while its steps are the same. */
export const learn = (ctx: PluginContext, app: string, more: { name?: string; match?: string[]; version?: string; about?: string; cautions?: Caution[]; functions?: Learned[] }): Promise<Manual> => change(ctx, app, m => {
  if (more.name) m.name = clean(more.name, 120);
  if (more.about) m.about = clean(more.about, 600);
  if (more.version) m.version = more.version;
  m.match = [...new Set([...m.match, ...more.match ?? []])];
  for (const c of more.cautions ?? []) if (!m.cautions.some(x => x.text === c.text)) m.cautions.push(c);
  for (const { task, ...f } of more.functions ?? []) {
    const id = `${idOf(f.area) || "other"}/${idOf(f.name)}`, was = m.functions.find(x => x.id === id);
    if (was && task && was.tasks?.includes(task)) continue;
    const next: Fn = { labels: [], sentence: "", steps: [], check: "", cautions: [], unknown: [], sources: [], by: "pkm", ...was, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)), id, name: f.name, area: f.area, at: Date.now(),
      state: f.state ?? (f.steps?.length ? "partly" : was?.state ?? "new"), ...(task ? { tasks: [...was?.tasks ?? [], task].slice(-20) } : {}) };
    if (was?.by && f.by && was.by !== f.by) next.by = "together";
    if (was?.proof && was.state === "proven" && next.state !== "absent" && digestOf(next.steps, next.check) === was.proof.digest) next.state = "proven"; else if (next.state !== "proven") delete next.proof;
    if (was) m.functions[m.functions.indexOf(was)] = next; else m.functions.push(next);
  }
});
/** Only for what a program saw (trial.ts); no agent and no model gets here. */
export const prove = (ctx: PluginContext, app: string, id: string, p: { saw: string; version?: string; ms?: number }): Promise<Manual> => change(ctx, app, m => {
  const f = m.functions.find(x => x.id === id);
  if (!f) throw new Error(`no function ${id}`);
  f.state = "proven"; delete f.why;
  f.proof = { at: Date.now(), way: "desktop", saw: clean(p.saw, 300), digest: digestOf(f.steps, f.check), ...(p.version ? { version: p.version } : {}), ...(p.ms ? { ms: p.ms } : {}) };
  // What is proven can be done again: its Action is there from now on.
  f.does = made(m.app, f).map(({ again: _, ...w }) => w);
});
/** The Actions of one function, and what a program needs for them. */
export const change1 = (ctx: PluginContext, app: string, id: string, how: (f: Fn) => void) => change(ctx, app, m => { const f = m.functions.find(x => x.id === id); if (f) how(f); });
/** Of runs before 0.7.0-beta.18 in which no button could be pressed: what they wrote says nothing about the program. Proven functions, what he showed, and what stands where stay. */
export async function tidy(ctx: PluginContext): Promise<void> {
  for (const m of await manuals(ctx)) {
    if (!m.functions.some(f => f.state !== "proven" && /stale-target/.test(f.why ?? ""))) continue;
    const gone = m.functions.filter(f => f.by === "pkm" && f.state !== "proven");
    await change(ctx, m.app, x => { x.functions = x.functions.filter(f => !gone.some(g => g.id === f.id)); });
    await Promise.all(gone.map(f => rm(path.join(folder(ctx, m.app), `${f.id}.md`), { force: true })));
  }
}
/** What it is called when he chose it, and by what it is found. */
export const called = (ctx: PluginContext, app: string, name: string, match: string[]) => change(ctx, app, m => { m.name = clean(name, 120) || m.name; m.match = [...new Set([...m.match, ...match])]; });
export const setData = (ctx: PluginContext, app: string, data: Record<string, unknown>) => change(ctx, app, m => { m.data = { ...m.data, ...data }; });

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
    ...(f.steps.length ? ["## Desktop", [...f.steps.map((s, i) => `${i + 1}. ${s}`), `\nCheck: ${f.check || "not known"}`].join("\n")] : []),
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
