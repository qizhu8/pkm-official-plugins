/**
 * The user manuals in PKM itself (`pkm.manuals`, PKM 5.1.62 or later), for store.ts: the same `Manual` that this plugin works with, read from the
 * pages of the Library and written back there. What a page says (steps, check, cautions, other words) stands only in the page, so what the user
 * changes there counts here. What only a program needs (signs of controls, plans, roles, runs) is kept beside the manual with `data.set`.
 *
 * What this plugin learned before is carried over once (`carry`); its old folder stays as it is.
 */
import type { PluginContext } from "@pkm/sdk";
import type { Stage } from "./known.js";
import type { Caution, Facts, Fn, Manual, Proof } from "./store.js";

/** What the store hands in, so that neither file needs the other to load. */
export interface Tools { idOf(name: string): string; digestOf(steps: string[], check: string): string; /** What this plugin itself knows of each stage. */ stagesOf(f: Fn): Stage[]; /** What this program said of itself (store.ts `says`). */ saysOf(ctx: PluginContext, app: string): Says | undefined }
type State = "none" | "described" | "proven" | "again" | "expected" | "absent";
interface PageStage { stage: Stage["stage"]; state: Stage["state"]; text?: string; digest?: string; proof?: { at: string; version: string; saw: string }; again?: "text" | "version" }
interface PageFn { kind?: Facts["kind"]; apart?: Facts["apart"]; /** PKM 5.1.63. */ facts?: { desktop?: Omit<Facts, "kind" | "effect"> }; stages?: { desktop?: PageStage[] }; parts?: Array<{ id?: string; title: string }>; id: string; area: string; title: string; line: string; state: State; labels: string[]; ways: string[]; text?: string; digests?: Record<string, string>; updated?: string }
interface Page { id: string; name: string; about: string; labels: string[]; match: string[]; ways: string[]; version: string; cautions: string; functions: PageFn[]; text: string; sha256?: string; /** With kinds and facts: PKM 5.1.63 or later. */ apart?: number }
type Brief = Pick<Page, "id" | "name" | "match" | "ways">;
/** Of a function: what its page does not say. `digest`: of the steps in the page that this plugin knows how to do; "" when they are others. */
type Beside = Partial<Fn> & { id: string; digest?: string };
interface Kept { v: 1; app: string; at: number; about?: string; cautions?: Caution[]; functions: Record<string, Beside>; data: Record<string, unknown>; [other: string]: unknown }
interface Read { page: Page; kept: Kept }
/** What one write changed, as `pkm.manuals` says it (trail.ts `ManualChange`). */
export type Changes = Array<{ id: string; what: string; proposed?: true; function?: { id: string; name: string } }>;

const MS = 20_000, call = <T>(ctx: PluginContext, method: string, args: object) => ctx.call<T>("pkm.manuals", method, args, { deadlineMs: MS });
const GONE = /no enabled plugin provides|has no method|provides v\d/i;
/** Whether this PKM keeps user manuals. An older one says no. */
export async function there(ctx: PluginContext): Promise<boolean> {
  // `read` came last: with it all of this is there.
  try { await call(ctx, "read", { id: "no app at all" }); return true; } catch (error) {
    if (/no user manual|which manual/i.test((error as Error).message)) return true;
    if (GONE.test((error as Error).message)) return false;
    throw error;
  }
}

// ---- a page as data ----

const oneLine = (t: string) => t.replace(/\s+/g, " ").trim(), OTHER = /^(where|effect|undo|settings|limits|needs|makes|value|drag|tried|not explored)\s*[:：]/i, THEN = /^(?:then|然后)\s*(?:\(within (\d+) s\)\s*)?[:：]\s*(.+)$/i;
/** The heading's text, and what stands under each section. */
function divide(text: string): { lead: string; of: Map<string, string> } {
  const of = new Map<string, string>(); let at = "", fence = false, lead = "";
  for (const l of text.replace(/\r/g, "").split("\n")) {
    if (/^\s{0,3}(```|~~~)/.test(l)) fence = !fence;
    const head = fence ? null : /^## +(.+?)\s*$/.exec(l);
    if (head) { at = head[1]; of.set(at, ""); } else if (at) of.set(at, `${of.get(at)}${l}\n`); else if (!/^# /.test(l)) lead += `${l}\n`;
  }
  return { lead: lead.trim(), of };
}
const bullets = (text = "") => text.split("\n").flatMap(l => /^\s*[-*] +(.+)$/.exec(l)?.[1].trim() ?? []);
/** `1. …` lines and what stands between them; the line `Check:` says how one sees that it is done. */
function steps(text = ""): Pick<Fn, "steps" | "then" | "within" | "check"> {
  const out: string[] = [], then: Fn["then"] = [], within: Fn["within"] = []; let check = "";
  for (const raw of text.split("\n")) {
    const l = raw.trim(), mark = /^\s/.test(raw) && out.length ? THEN.exec(l) : null, c = /^(?:check|检查|确认)\s*[:：]\s*(.*)$/i.exec(l);
    if (mark) { then[out.length - 1] ??= mark[2]; if (mark[1]) within[out.length - 1] ??= Number(mark[1]); continue; }
    if (!l || OTHER.test(l)) continue;
    if (c) check = c[1] === "not known" ? "" : c[1]; else out.push(l.replace(/^(\d+[.)]|[-*])\s+/, ""));
  }
  const each = <T>(list: Array<T | undefined>) => out.map((_, i) => list[i]);
  return { steps: out, ...(then.length ? { then: each(then) } : {}), ...(within.length ? { within: each(within) } : {}), check };
}
const written = (f: Fn) => `${f.steps.map((x, i) => `${i + 1}. ${x}${f.then?.[i] ? `\n   Then${f.within?.[i] ? ` (within ${f.within[i]} s)` : ""}: ${f.then[i]}` : ""}`).join("\n")}\n\nCheck: ${f.check || "not known"}`;
const FACTS = ["kind", "needs", "makes", "values", "drag", "tried", "apart", "effect"] as const;
const factsOf = (f: Partial<Facts>): Facts => Object.fromEntries(FACTS.flatMap(k => f[k] === undefined || Array.isArray(f[k]) && !f[k].length ? [] : [[k, f[k]]]));
/** Those that a later PKM has to be told: they were found out while it could not keep them. */
const owed = (kept: Beside | undefined) => !!kept && Object.keys(factsOf(kept)).length > 0;
export const careText = (c: Caution & { area?: string }) => oneLine(`${c.area ? `${c.area}: ` : ""}${c.text}`);
const careLine = (c: Caution) => `- ${c.kind ? `[${c.kind}] ` : ""}${careText(c)}`;
/** The cautions as the page says them, with what is kept about each (who said it, of which area). */
function care(text: string | undefined, kept: Caution[] = []): Caution[] {
  return bullets(text).map(l => { const m = /^\[(loses|final|costs|asks|sends)\] +(.*)$/.exec(l), t = m ? m[2] : l; return kept.find(k => careText(k) === oneLine(t) && (k.kind ?? "") === (m?.[1] ?? "")) ?? { ...(m ? { kind: m[1] as Caution["kind"] } : {}), text: t }; });
}

/** What the page says beside the steps; what stands there counts, whoever wrote it. */
function factsFrom(p: PageFn): Facts {
  const effect = p.stages?.desktop?.find(s => s.stage === "effect");
  return factsOf({ ...p.facts?.desktop, kind: p.kind, apart: p.apart, ...(effect?.text ? { effect: { text: effect.text, ...(effect.state === "proven" && effect.proof ? { saw: effect.proof.saw } : {}) } } : {}) });
}
function functionFrom(p: PageFn, k: Beside | undefined, t: Tools, known = false): Fn {
  const { lead, of } = divide(p.text ?? ""), s = steps(of.get("Desktop")), { digest: _d, ...rest } = k ?? { id: `${t.idOf(p.area) || "other"}/${t.idOf(p.title)}` }, open = bullets(of.get("Not known yet"));
  const its = p.stages?.desktop ?? [], use = its.find(x => x.stage === "use"), own = use?.proof, page = p.text !== undefined, why = rest.why;
  // Steps that he changed after the proof have to be checked again; those that this plugin changed are new ones.
  const state: Fn["state"] = p.state === "absent" ? "absent" : !page ? "new" : own && (use!.state === "proven" || use!.again === "version" || rest.state === "proven") ? "proven" : rest.state === "new" ? "new" : s.steps.length || rest.state === "partly" ? "partly" : "new";
  const facts = known ? factsFrom(p) : {}, f: Fn = { by: "you", at: Date.parse(p.updated ?? "") || 0, ...rest, ...facts, name: p.title, area: p.area, labels: p.labels, sentence: page ? lead.split(/\n\s*\n/)[0] ?? "" : p.line, state, steps: s.steps, ...(s.then ? { then: s.then } : {}), ...(s.within ? { within: s.within } : {}), check: s.check, cautions: care(of.get("Cautions"), rest.cautions), unknown: open.filter(o => o !== oneLine(why ?? "")), sources: bullets(of.get("Sources")) } as Fn;
  delete f.proof; if (state === "proven" || !why) delete f.why;
  // Proven for other steps than those that stand there now: `again` sees that by the digest.
  if (state === "proven") f.proof = { at: Date.parse(own!.at), way: "desktop", saw: own!.saw, digest: use!.again === "text" ? "other steps" : t.digestOf(f.steps, f.check), ...(own!.version ? { version: own!.version } : {}), ...(rest.proof?.ms ? { ms: rest.proof.ms } : {}) } as Proof;
  // As known.ts has them; of the use it says how many steps there are.
  if (its.length) f.stages = its.map(({ stage, state, text, proof }) => ({ stage, state, ...(stage === "use" ? f.steps.length ? { text: String(f.steps.length) } : {} : text ? { text } : {}), ...(state === "proven" && proof ? { at: Date.parse(proof.at), saw: proof.saw, ...(proof.version ? { version: proof.version } : {}) } : {}) }));
  return f;
}
/** What is kept of a function; also of one that got its page since, or was only named then. */
const besideOf = (kept: Kept, p: PageFn): Beside | undefined => kept.functions[p.id] ?? kept.functions[p.title];
const keyOf = (page: Brief, t: Tools) => t.idOf(page.match.find(m => /\.exe$/i.test(m)) ?? page.name);
function manualFrom({ page, kept }: Read, t: Tools): Manual {
  const order = Object.keys(kept.functions), at = (p: PageFn) => Math.max(order.indexOf(p.id), order.indexOf(p.title)), { names: _n, ...data } = kept.data;
  // In the order in which they were learned; those the user wrote before them.
  const functions = page.functions.map(p => ({ p, n: at(p) })).sort((a, b) => a.n - b.n).map(({ p }) => functionFrom(p, besideOf(kept, p), t, page.apart !== undefined)), taken = new Set<string>();
  const own = new Map(page.functions.map(p => [p.id, functions.find(f => f.name === p.title && f.area === p.area)]));
  for (const p of page.functions) if (p.parts?.length) own.get(p.id)!.parts = p.parts.map(x => x.id && own.get(x.id)?.id || x.title);
  for (const f of functions) { let id = f.id; for (let n = 2; taken.has(id); n++) id = `${f.id}-${n}`; f.id = id; taken.add(id); }
  return { app: kept.app, name: page.name, match: page.match, ...(page.version ? { version: page.version } : {}), at: kept.at, about: page.about, cautions: care(page.cautions, kept.cautions), functions, data: { ...data, ...(page.labels.length || kept.data.names ? { names: page.labels } : {}) } };
}

// ---- reading ----

const all = async (ctx: PluginContext) => (await call<{ manuals: Brief[] }>(ctx, "find", {})).manuals;
/** What a program says of itself: the names in its file (ProductName, FileDescription, CompanyName). PKM's Library knows what to make of a suite or of Windows. */
export interface Says { product?: string; says?: string; publisher?: string }
/** The manual of this program: by the file it is kept under, else by the product it says it is. An older PKM goes by the file only. */
async function one(ctx: PluginContext, app: string, t: Tools): Promise<Brief | undefined> {
  const by = (await all(ctx)).find(m => isApp(m, app, t)), says = by ? undefined : t.saysOf(ctx, app);
  return by ?? (says && (says.product || says.says) ? (await call<{ manuals: Brief[] }>(ctx, "find", { program: /\.exe$/i.test(app) ? app : `${app}.exe`, ...says })).manuals[0] : undefined);
}
const isApp = (m: Brief, app: string, t: Tools) => [...m.match, m.id, m.name].some(n => t.idOf(n) === t.idOf(app));
async function read(ctx: PluginContext, m: Brief, t: Tools): Promise<Read> {
  const [page, { data }] = await Promise.all([call<Page>(ctx, "read", { id: m.id }), call<{ data: Partial<Kept> | null }>(ctx, "data.get", { id: m.id })]);
  return { page, kept: { v: 1, at: 0, ...data, app: data?.app ?? keyOf(page, t), functions: data?.functions ?? {}, data: data?.data ?? {} } };
}
export async function manual(ctx: PluginContext, app: string, t: Tools): Promise<Manual | null> {
  const m = await one(ctx, app, t);
  return m ? manualFrom(await read(ctx, m, t), t) : null;
}
/** Those of programs with a window; a manual of a web page or a command is not this plugin's. */
export async function manuals(ctx: PluginContext, t: Tools): Promise<Manual[]> {
  const mine = (await all(ctx)).filter(m => m.ways.includes("desktop") || m.match.some(x => /\.exe$/i.test(x)));
  return (await Promise.all(mine.map(async m => manualFrom(await read(ctx, m, t), t)))).sort((a, b) => b.at - a.at);
}
/** By the user's click: to PKM's Trash. */
export async function forget(ctx: PluginContext, app: string, t: Tools): Promise<void> {
  const m = await one(ctx, app, t);
  if (m) await call(ctx, "remove", { id: m.id });
}

// ---- writing: what `how` changed ----

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b), not = (a: string[], b: string[]) => a.filter(x => !b.includes(x));
const PAGE = ["name", "labels", "area", "sentence", "steps", "check", "unknown", "sources"] as const;
/** What it knows of the other stages: said to the page as lines of their own. "-": there is nothing to undo. */
function lines(f: Fn, t: Tools): { where?: string; effect?: string; undo?: string; settings?: string[]; limits?: string[] } {
  const its = t.stagesOf(f), text = (stage: Stage["stage"]) => { const x = its.find(s => s.stage === stage); return x && x.state !== "open" ? x.text : undefined; }, where = text("where"), undo = its.some(s => s.stage === "undo") ? text("undo") : f.cautions.some(c => c.kind === "final") || !f.steps.length ? undefined : "-";
  const many = (stage: "settings" | "limits") => text(stage)?.split("\n").map(oneLine).filter(Boolean);
  // Without a control that has a name, known.ts shows the first step: that says nothing of the place.
  return { ...(where && where !== f.steps[0] ? { where: oneLine(where) } : {}), ...(f.effect?.text ? { effect: oneLine(f.effect.text) } : {}), ...(undo ? { undo: oneLine(undo) } : {}), ...(many("settings")?.length ? { settings: many("settings") } : {}), ...(many("limits")?.length ? { limits: many("limits") } : {}) };
}
const texts = (f: Fn, t: Tools) => [f.steps.length ? lines(f, t) : null, f.parts ?? [], ...PAGE.map(k => f[k]), f.then ?? [], f.within ?? [], f.why ?? "", f.cautions.map(careLine), f.state === "absent"];
const openOf = (f: Fn | undefined) => f ? [...(f.why ? [oneLine(f.why)] : []), ...f.unknown.map(oneLine)] : [];
/** Lines of a section taken away: only the user does that, on a page of this plugin. */
async function without(ctx: PluginContext, id: string, fn: string | undefined, gone: string[]): Promise<void> {
  const at = await call<{ text: string; sha256: string }>(ctx, fn ? "page.function" : "page", { id, ...(fn ? { function: fn } : {}) }), kept = at.text.split("\n").filter(l => !gone.includes(l.replace(/^\s*[-*] +/, "- ").trim())).join("\n").replace(/^## Cautions\s*\n(?=\s*(?:## |$))/m, "");
  if (kept !== at.text) await call(ctx, "save", { id, ...(fn ? { function: fn } : {}), text: kept, sha256: at.sha256 });
}
type Learned = { manual: string; function: string | null; digest: string; changes?: Changes };

/** `asked`: the steps he saw there and wants replaced, by our digest, for each function (store.ts `Learned.replace`). */
export async function change(ctx: PluginContext, app: string, how: (m: Manual) => void, t: Tools, asked: Map<string, string> = new Map()): Promise<{ manual: Manual; changes: Changes }> {
  const known = await one(ctx, app, t), was = known ? await read(ctx, known, t) : null, changes: Changes = [];
  const old = was ? manualFrom(was, t) : { app: t.idOf(app), name: app.replace(/\.exe$/i, ""), match: [], at: 0, about: "", cautions: [], functions: [], data: {} } as Manual, m = structuredClone(old);
  how(m);
  const tell = <T extends { changes?: Changes }>(r: T): T => { changes.push(...r.changes ?? []); return r; };
  const match = m.match.length ? m.match : /\.exe$/i.test(app) ? [app.toLowerCase()] : [], more = not(m.match.map(x => x.toLowerCase()), old.match.map(x => x.toLowerCase())), careful = not(m.cautions.map(careLine), old.cautions.map(careLine)), about = m.about && m.about !== old.about;
  const cautions = (list: Caution[], before: Caution[]) => list.filter(c => !before.some(b => careLine(b) === careLine(c))).map(c => ({ ...(c.kind ? { kind: c.kind } : {}), text: careText(c) }));
  let id = known?.id ?? "";
  if (!id || more.length || careful.length || about || m.version && m.version !== old.version)
    id = tell(await call<Learned>(ctx, "learn", { ...(id ? { id } : {}), app: { name: m.name, ...(m.about ? { about: m.about } : {}), match, ...t.saysOf(ctx, app), ways: ["desktop"] }, ...(m.version ? { version: m.version } : {}), app_cautions: cautions(m.cautions, old.cautions) })).manual;
  const names = (x: Manual) => (Array.isArray(x.data.names) ? x.data.names : []).map(String);
  if (known && m.name !== old.name || !same(names(m), names(old))) await call(ctx, "save", { id, ...(m.name !== old.name ? { name: m.name } : {}), labels: names(m) });
  const less = not(old.cautions.map(careLine), m.cautions.map(careLine)); if (less.length) await without(ctx, id, undefined, less);

  const keeps = (was?.page ?? await call<Page>(ctx, "read", { id })).apart !== undefined;
  // By the place in the Library: the user may have given a function another name there.
  const kept: Kept = was?.kept ?? { v: 1, app: m.app, at: 0, functions: {}, data: {} }, place = new Map<string, string>(), beside: Record<string, Beside> = {};
  was?.page.functions.forEach(p => { const id = besideOf(kept, p)?.id ?? functionFrom(p, undefined, t).id; if (!place.has(id)) place.set(id, p.id); });
  for (const f of m.functions) {
    const before = old.functions.find(x => x.id === f.id), page = was?.page.functions.find(p => p.id === place.get(f.id)); let key = page?.id ?? f.name, digest = (page && besideOf(kept, page))?.digest ?? page?.digests?.desktop ?? "";
    // What this PKM can keep of it: only what is new, so that a line of his stays; `false`: it can be tried again.
    const now = factsOf(f), then_ = keeps && page && owed(besideOf(kept, page)) ? {} : factsOf(before ?? {}), news = <T>(a: T[] = [], b: T[] = []) => a.filter(x => !b.some(y => same(x, y)));
    const facts = !keeps ? {} : { ...(now.kind !== then_.kind ? { kind: now.kind } : {}), ...Object.fromEntries(((["needs", "makes", "values", "drag"] as const).map(k => [k, news<unknown>(now[k], then_[k])] as const)).filter(([, v]) => v.length)), ...(!same(now.tried, then_.tried) ? { tried: now.tried } : {}), ...(!same(now.apart, then_.apart) ? { apart: now.apart ?? false } : {}) };
    const effect = keeps && !same(now.effect?.text, then_.effect?.text);
    if (!before || Object.keys(facts).length || effect || !same(texts(before, t), texts(f, t))) {
      if (f.state === "absent") key = tell(await call<Learned>(ctx, "absent", { id, title: f.name, area: f.area, ...(m.version ? { version: m.version } : {}), at: f.at })).function ?? key;
      else if (f.state === "new" && !f.steps.length && !f.parts?.length && !f.cautions.length && !openOf(f).length && !Object.keys(facts).length && page?.text === undefined) key = (await call<Learned>(ctx, "expect", { id, title: f.name, area: f.area, line: f.sentence, from: f.sources[0] ?? "PKM's look at the program" })).function ?? key;
      else {
        const other = f.steps.length > 0 && (!before || !same([written(before)], [written(f)])), saw = asked.get(f.id), replace = other && before?.steps.length && (saw === undefined ? undefined : saw === t.digestOf(before.steps, before.check) ? page?.digests?.desktop : "changed");
        const r = tell(await call<Learned>(ctx, "learn", { id, ...(page?.text !== undefined ? { function: page.id } : { title: f.name }), area: f.area, line: f.sentence, labels: f.labels, way: "desktop", ...(other ? { steps: written(f) } : {}), ...(f.steps.length ? { stages: lines(f, t) } : effect ? { stages: { effect: f.effect!.text } } : {}), ...facts, ...(f.parts?.length && !same(before?.parts ?? [], f.parts) ? { parts: f.parts.map(x => m.functions.some(y => y.id === x) ? { function: place.get(x) ?? x, title: m.functions.find(y => y.id === x)!.name } : { title: x }) } : {}), source: f.by === "you" ? "shown" : "tried", ...(replace ? { replace } : {}),
          cautions: cautions(f.cautions, before?.cautions ?? []), unknown: not(openOf(f), openOf(before)), known: not(openOf(before), openOf(f)), sources: not(f.sources.map(oneLine), before?.sources.map(oneLine) ?? []) }));
        key = r.function ?? key;
        // He wrote or showed it otherwise: his steps stay, and what was found out is not proven for them.
        if (other) digest = r.changes?.some(c => c.what === "changed" && c.proposed) ? "" : r.digest;
        const gone = not(before?.cautions.map(careLine) ?? [], f.cautions.map(careLine)); if (gone.length) await without(ctx, id, key, gone);
      }
    }
    if (f.proof && f.state === "proven" && (before?.proof?.at !== f.proof.at || before.proof.digest !== f.proof.digest)) tell(await call<{ changes?: Changes }>(ctx, "prove", { id, function: key, way: "desktop", stages: [...new Set(["use", "result", ...t.stagesOf(f).filter(s => s.state === "proven" && s.stage !== "effect").map(s => s.stage)])], saw: f.proof.saw, digest, at: f.proof.at, ...(f.proof.version ? { version: f.proof.version } : {}) }));
    // Where it is was read from the program itself, whatever came of the steps.
    else if (f.state === "partly" && f.steps.length && lines(f, t).where && t.stagesOf(f).some(s => s.stage === "where" && s.state === "proven") && !page?.stages?.desktop?.some(s => s.stage === "where" && s.state === "proven")) await call(ctx, "prove", { id, function: key, way: "desktop", stages: ["where"], saw: "seen in the program's window", ...(m.version ? { version: m.version } : {}) });
    if (keeps && f.effect?.saw && f.effect.saw !== then_.effect?.saw) tell(await call<{ changes?: Changes }>(ctx, "prove", { id, function: key, way: "desktop", stages: ["effect"], saw: f.effect.saw, ...(m.version ? { version: m.version } : {}) }));
    const { name: _na, labels: _l, area: _ar, sentence: _s, steps: _st, check: _c, unknown: _u, sources: _so, stages: _sg, parts: _p, then: _th, within: _wi, ...beyond } = f, rest = keeps ? Object.fromEntries(Object.entries(beyond).filter(([k]) => !(FACTS as readonly string[]).includes(k))) as typeof beyond : beyond, first = beside[key];
    // Learned at another place than where the Library has it: one function, found under both ids; the last one learned stands last.
    if (first) delete beside[key];
    beside[key] = first ? { ...first, ...rest, id: first.id, also: [...new Set([...first.also ?? [], f.id])], digest } : { ...rest, digest };
  }
  // What other parts of this plugin keep there stays (show/manual.ts: recordings).
  const now = await call<{ data: Partial<Kept> | null }>(ctx, "data.get", { id }), { names: _n, ...data } = m.data, cares = m.cautions.filter(c => Object.keys(c).some(x => x !== "text" && x !== "kind"));
  await call(ctx, "data.set", { id, data: { ...now.data, v: 1, app: m.app, at: Date.now(), ...(cares.length ? { cautions: cares } : { cautions: undefined }), functions: beside, data } });
  return { manual: manualFrom(await read(ctx, { id, name: m.name, match, ways: ["desktop"] }, t), t), changes };
}
