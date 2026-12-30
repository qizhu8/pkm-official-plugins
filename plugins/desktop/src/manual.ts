/**
 * User manuals: what is known of a program, divided by function (one thing a user wants to do there), with what to be careful about and how sure
 * it is. Everything else asks only this module: list, index, page, learned, forget. Later the kind "manual" of PKM itself takes its place.
 *
 * One folder for each program: index.json and one file for each function that a task found out. What was tried out by program, went wrong or was
 * handed over stays where it was (guide.ts) and is shown as functions, too: text is divided at its headings. Only on this computer.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PluginContext } from "@pkm/sdk";
import { asText, type Button, doesInWords, forgetGuide, type Guide, guideOf, guides, keyOf, programOf } from "./guide.js";
import { clean } from "./request.js";

/** Loses data, cannot be undone, costs money, asks something, sends something. */
export type Danger = "loses" | "final" | "costs" | "asks" | "sends";
export interface Caution { kind?: Danger; text: string }
/** `proven`: a program saw that it worked; `described`: somebody said or did it, no proof; `new`: only that it exists; `again`: proven with an earlier version. */
export type State = "proven" | "described" | "new" | "again";
export interface Page {
  id: string; title: string; /** Empty: of no part in particular. */ area: string; how: string; cautions: Caution[]; unknown: string[]; from: "task" | "given" | "tried"; at: number;
  /** Not a function: how the program behaves, and its buttons. */ facts?: "behaves" | "buttons" | "notes";
  labels?: string[]; /** Which kind of way it is, when the task was held to one. */ way?: string; proof?: { at: number; version?: string; saw: string; /** Of `how` at that time. */ digest: string };
}
export interface Entry extends Pick<Page, "id" | "title" | "area" | "at" | "facts"> { state: State; proven?: { at: number; version?: string } }
export interface Manual { app: string; title?: string; /** The newest one that was seen. */ version?: string; at: number; about?: string; cautions: Caution[]; entries: Entry[]; described: number; proven: number; of: number }

const MOST = 200, WHOLE = 2400, INDEX = 2400;
const folder = (ctx: PluginContext, app = "") => path.join(ctx.dataDir, "manuals", app && keyOf(app));
const digest = (text: string) => createHash("sha256").update(text.replace(/\s+/g, " ").trim()).digest("base64url").slice(0, 16);
const idOf = (title: string) => title.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || digest(title);
const json = async <T>(file: string): Promise<T | null> => { try { return JSON.parse(await readFile(file, "utf8")) as T; } catch { return null; } };
/** The first two numbers: a repair does not move the buttons. */
const line = (version?: string) => version?.split(".").slice(0, 2).join(".") ?? "";

// ---- text that somebody wrote, divided at its headings ----

const CARE = /caution|warning|careful|avoid|pitfall|danger|do not|don['’]t|注意|警告|小心|危险|切勿|避免/i, OPEN = /not known|unknown|open question|not (yet )?(clear|tried)|未知|不清楚|没试过|待确认/i;
const KINDS: Array<[Danger, RegExp]> = [["loses", /\blos(es?|t|ing)\b|overwrit|delet|discard|eras|丢失|丢掉|覆盖|删除|清空/i], ["final", /undo|undone|irrevers|back(\s|-)?up first|撤销|还原|恢复不了/i], ["costs", /\bcosts?\b|\bpaid\b|\bpay|charg|credits?\b|billing|licen[cs]e|收费|付费|花钱|计费/i], ["sends", /\bsend|upload|publish|\bpost(s|ed)?\b|\bshar(e|es|ed)\b|发送|上传|发布|共享/i], ["asks", /\basks?\b|prompt|dialog|confirm|password|询问|弹出|确认|密码/i]];
export const careful = (text: string): Caution => { const t = clean(text.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ""), 300), kind = KINDS.find(([, re]) => re.test(t))?.[0]; return { ...(kind ? { kind } : {}), text: t }; };
const items = (text: string) => text.split(/\n(?=\s*(?:[-*•]|\d+[.)])\s)|\n\s*\n/).map(s => s.replace(/\s+/g, " ").trim()).filter(Boolean);

/** The parts of a text by its headings: each is a function; what it warns of and what it does not know stand apart. */
export function divide(text: string, at: number): { about: string; cautions: Caution[]; pages: Page[] } {
  const parts: Array<{ level: number; title: string; body: string }> = [{ level: 0, title: "", body: "" }];
  let code = false;
  for (const l of text.replace(/\r/g, "").split("\n")) {
    if (/^\s*```/.test(l)) code = !code;
    const m = code ? null : /^(#{1,6})\s+(.+?)\s*#*$/.exec(l);
    if (m) parts.push({ level: m[1].length, title: clean(m[2].replace(/[*_`]/g, ""), 100), body: "" }); else parts.at(-1)!.body += `${l}\n`;
  }
  const pages: Page[] = [], cautions: Caution[] = [], above: Array<{ level: number; title: string; page?: Page }> = [], ids = new Set<string>();
  // One heading over everything is the name of the text, not a part of it.
  const tops = parts.filter(p => p.level === Math.min(...parts.slice(1).map(x => x.level))), cover = parts.length > 2 && tops.length === 1 && tops[0] === parts[1] ? tops[0] : null;
  let about = parts[0].body.trim();
  for (const p of parts.slice(1)) {
    if (p === cover) { about = [about, p.body.trim()].filter(Boolean).join("\n\n"); continue; }
    while (above.length && above.at(-1)!.level >= p.level) above.pop();
    const body = p.body.trim(), page = above.findLast(a => a.page)?.page;
    if (CARE.test(p.title)) { (page?.cautions ?? cautions).push(...items(body).map(careful)); continue; }
    if (OPEN.test(p.title) && page) { page.unknown.push(...items(body).map(s => clean(s.replace(/^[-*•]\s+/, ""), 300))); continue; }
    // A heading with nothing under it but other headings is the name of an area.
    const next = parts[parts.indexOf(p) + 1], area = !body && !!next && next.level > p.level;
    above.push({ level: p.level, title: p.title });
    if (area) continue;
    let id = idOf(p.title);
    for (let n = 2; ids.has(id); n++) id = `${idOf(p.title)}-${n}`;
    ids.add(id);
    const warns = body.split("\n").filter(l => /^\s*(?:[-*•>]\s*)?\**(caution|warning|careful|注意|警告|小心)[*:：\s]/iu.test(l)), made: Page = { id, title: p.title, area: above.slice(0, -1).map(a => a.title).slice(0, 2).join("/"), how: body.split("\n").filter(l => !warns.includes(l)).join("\n").trim(), cautions: warns.map(w => careful(w.replace(/^\s*(?:[-*•>]\s*)?\**[^:：]*[:：]\**\s*/, "") || w)), unknown: [], from: "given", at };
    pages.push(made);
    above.at(-1)!.page = made;
  }
  // No headings: one page of notes.
  if (!pages.length && about) { pages.push({ id: "notes", title: "Notes", area: "", how: about, cautions: [], unknown: [], from: "given", at, facts: "notes" }); about = ""; }
  return { about: about.slice(0, 1200), cautions, pages };
}

// ---- one program ----

const does = (b: Button) => `- ${b.name}${b.does ? `: ${doesInWords(b.does)}` : b.not ? `: not tried (${b.not})` : ""}`;
/** What was tried out and handed over, as pages. */
function fromGuide(g: Guide): { about: string; cautions: Caution[]; pages: Page[] } {
  const given = g.given ? divide(g.given, g.at) : { about: "", cautions: [], pages: [] }, pages = [...given.pages];
  if (g.lines.length) pages.push({ id: "how-it-behaves", title: "How it behaves", area: "", facts: "behaves", how: g.lines.map(l => `- ${l.text} [${l.from}]`).join("\n"), cautions: [], unknown: [], from: "tried", at: Math.max(...g.lines.map(l => l.at)) });
  if (g.buttons.length) pages.push({ id: "buttons", title: "Buttons", area: "", facts: "buttons", how: g.buttons.map(does).join("\n"), cautions: [], unknown: [], from: "tried", at: g.at });
  // Pressed once and not to be brought back: whoever comes next has to know.
  const stuck = g.buttons.filter(b => b.does?.back === null && b.does.what !== "nothing").map((b): Caution => ({ kind: "final", text: `“${b.name}” could not be undone when it was tried` }));
  return { about: given.about, cautions: [...given.cautions, ...stuck], pages };
}
interface Kept { app: string; title?: string; version?: string; at: number; /** Taken away by him: a page of a given text comes from there again and again. */ gone?: string[] }
async function read(ctx: PluginContext, app: string): Promise<{ kept: Kept | null; guide: Guide | null; about: string; cautions: Caution[]; pages: Page[] } | null> {
  if (!keyOf(app)) return null;
  const [kept, guide] = await Promise.all([json<Kept>(path.join(folder(ctx, app), "index.json")), guideOf(ctx, app)]);
  if (!kept && !guide) return null;
  const files = (await readdir(path.join(folder(ctx, app), "functions")).catch(() => [] as string[])).filter(f => f.endsWith(".json"));
  const own = (await Promise.all(files.map(f => json<Page>(path.join(folder(ctx, app), "functions", f))))).filter(p => p !== null), ids = new Set(own.map(p => p.id));
  const other = guide ? fromGuide(guide) : { about: "", cautions: [], pages: [] };
  // A function that a task did stands in the place of what was only said about it; what was said stays readable in it.
  const said = new Map(other.pages.map(p => [p.id, p]));
  for (const p of own) { const s = said.get(p.id); if (s) { p.area ||= s.area; p.cautions = [...p.cautions, ...s.cautions.filter(c => !p.cautions.some(x => x.text === c.text))]; p.unknown = [...new Set([...p.unknown, ...s.unknown])]; if (s.how && !p.how.includes(s.how)) p.how += `\n\n${s.how}`; } }
  return { kept, guide, about: other.about, cautions: other.cautions, pages: [...own, ...other.pages.filter(p => !ids.has(p.id))].filter(p => !kept?.gone?.includes(p.id)) };
}
function stateOf(p: Page, version?: string): State {
  if (!p.how.trim()) return "new";
  if (!p.proof || digest(p.how.split("\n\n")[0]) !== p.proof.digest) return "described";
  return p.proof.version && version && line(p.proof.version) !== line(version) ? "again" : "proven";
}
function manualOf(app: string, r: NonNullable<Awaited<ReturnType<typeof read>>>): Manual {
  const version = r.kept?.version, entries = r.pages.map((p): Entry => ({ id: p.id, title: p.title, area: p.area, at: p.at, state: stateOf(p, version), ...(p.facts ? { facts: p.facts } : {}), ...(p.proof ? { proven: { at: p.proof.at, ...(p.proof.version ? { version: p.proof.version } : {}) } } : {}) }));
  const real = entries.filter(e => !e.facts), title = r.kept?.title ?? r.guide?.title;
  return { app: r.kept?.app ?? r.guide?.app ?? programOf(app), ...(title ? { title } : {}), ...(version ? { version } : {}), at: Math.max(r.kept?.at ?? 0, r.guide?.at ?? 0), ...(r.about ? { about: r.about } : {}), cautions: r.cautions, entries, described: real.filter(e => e.state !== "new").length, proven: real.filter(e => e.state === "proven").length, of: real.length };
}
export async function list(ctx: PluginContext): Promise<Manual[]> {
  const apps = new Set([...(await guides(ctx)).map(g => keyOf(g.app)), ...await readdir(path.join(ctx.dataDir, "manuals")).catch(() => [] as string[])]);
  return (await Promise.all([...apps].map(async a => { const r = await read(ctx, a); return r && manualOf(a, r); }))).filter(m => m !== null).sort((a, b) => b.at - a.at);
}
/** One function with everything about it. The buttons it speaks of, with what they did when they were tried. */
export async function page(ctx: PluginContext, app: string, id: string): Promise<(Page & { state: State; buttons: Array<Omit<Button, "look">> }) | null> {
  const r = await read(ctx, app), p = r?.pages.find(p => p.id === id);
  if (!r || !p) return null;
  const named = p.facts ? [] : (r.guide?.buttons ?? []).filter(b => b.does && b.name.length > 2 && new RegExp(`(?<![\\p{L}\\p{N}])${b.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(p.how));
  return { ...p, state: stateOf(p, r.kept?.version), buttons: named.map(({ look: _, ...b }) => b) };
}

let writing: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> { const next = writing.then(work); writing = next.catch(() => undefined); return next; }
async function save(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(`${file}.new`, JSON.stringify(value), { mode: 0o600 });
  await rename(`${file}.new`, file);
}
const keep = async (ctx: PluginContext, app: string, more: Partial<Kept>) => { const file = path.join(folder(ctx, app), "index.json"), was = await json<Kept>(file); await save(file, { app: programOf(app), at: 0, ...was, ...more }); };
/** The version he has now: only written when there is a manual, and when it is another one. */
export const seen = (ctx: PluginContext, app: string, version: string | undefined, title?: string) => inTurn(async () => { const r = version ? await read(ctx, app) : null; if (r && r.kept?.version !== version) await keep(ctx, app, { version, ...(title && !r.kept?.title && !r.guide?.title ? { title: clean(title, 120) } : {}), at: r.kept?.at ?? r.guide?.at ?? 0 }); });

/** `learned` of done: "Crop a picture | Home > Crop, drag, Enter | the rest of the picture is gone". */
export function readLearned(given: unknown): Array<{ title: string; how: string; care: string }> {
  return (typeof given === "string" ? given.split("\n") : Array.isArray(given) ? given.map(String) : []).slice(0, 5).flatMap(l => { const [title, how, care] = l.replace(/^\s*[-*•]\s*/, "").split(/\s*[|｜]\s*/); return clean(title, 100) && clean(how, 600) ? [{ title: clean(title, 100), how: clean(how, 600), care: clean(care, 300).replace(/^(careful|caution|注意|小心)\s*[:：]\s*/i, "") }] : []; });
}
/** What a task found out. `saw`: every check of the task was read by program; without it nothing is proven. */
export const learned = (ctx: PluginContext, app: string, what: { title: string; how: string; care?: string; way?: string }, proof?: { saw: string; version?: string }) => inTurn(async () => {
  const r = await read(ctx, app), id = r?.pages.find(p => p.title.toLowerCase() === what.title.toLowerCase())?.id ?? idOf(what.title), file = path.join(folder(ctx, app), "functions", `${id}.json`), was = await json<Page>(file), now = Date.now();
  if (!was && (r?.pages.filter(p => p.from === "task").length ?? 0) >= MOST) return;
  const same = was && digest(was.how) === digest(what.how), cautions = [...(was?.cautions ?? []), ...(what.care && !was?.cautions.some(c => c.text === what.care) ? [careful(what.care)] : [])].slice(-10);
  // Another way than the proven one, and nobody proved it: the proven one stays.
  if (was?.proof && !same && !proof) { await save(file, { ...was, cautions }); return; }
  const next: Page = { ...(was ?? { unknown: [] }), id, title: was?.title ?? what.title, area: was?.area ?? "", how: what.how, cautions, unknown: was?.unknown ?? [], from: "task", at: now, ...(what.way ? { way: what.way } : {}), ...(proof ? { proof: { at: now, ...(proof.version ? { version: proof.version } : {}), saw: clean(proof.saw, 200), digest: digest(what.how) } } : {}) };
  await save(file, next);
  await keep(ctx, app, { at: now, ...(proof?.version ? { version: proof.version } : {}), ...(r?.kept?.gone?.includes(id) ? { gone: r.kept.gone.filter(g => g !== id) } : {}) });
});
/** One function, or the whole manual with everything that was tried. */
export const forget = (ctx: PluginContext, app: string, id?: string) => inTurn(async () => {
  if (id === undefined) { await rm(folder(ctx, app), { recursive: true, force: true }); await forgetGuide(ctx, app); return; }
  const r = await read(ctx, app);
  if (!r?.pages.some(p => p.id === id)) throw new Error("no such function");
  await rm(path.join(folder(ctx, app), "functions", `${id}.json`), { force: true });
  await keep(ctx, app, { gone: [...new Set([...(r.kept?.gone ?? []), id])], at: r.kept?.at ?? r.guide?.at ?? 0 });
});

// ---- for a model ----

/** Words, and pairs of characters where there are no spaces. */
function wordsOf(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(w)) for (let i = 0; i + 1 < w.length; i++) out.add(w.slice(i, i + 2));
    else if (w.length > 2 && !/^(the|and|for|with|from|this|that|into|how|what|then|its|are|was|open|use)$/.test(w)) out.add(w.replace(/(?<=\w{3})(ing|es|s|ed)$/, ""));
  }
  return out;
}
const mark = { proven: "x", again: "?", described: "/", new: " " } as const;
const care = (c: Caution[]) => c.map(x => `- ${x.kind ? `[${{ loses: "loses data", final: "cannot be undone", costs: "costs", asks: "asks", sends: "sends" }[x.kind]}] ` : ""}${x.text}`);
const pageText = (p: Page, state: State) => [`## ${p.title}${state === "proven" ? " [proven]" : state === "again" ? " [proven with an earlier version]" : p.facts ? "" : " [not proven]"}`, p.how, ...(p.cautions.length ? ["Careful:", ...care(p.cautions)] : []), ...(p.unknown.length ? ["Not known:", ...p.unknown.map(u => `- ${u}`)] : [])].join("\n");
/**
 * What a model is told of a program at the beginning. A small manual whole; of a large one what to be careful about, the contents, and the
 * functions that this goal is about. The rest it asks for one by one (`more`).
 */
export async function index(ctx: PluginContext, app: string, goal: string): Promise<{ text: string; more: boolean } | null> {
  const r = await read(ctx, app);
  if (!r) return null;
  const m = manualOf(app, r), states = new Map(m.entries.map(e => [e.id, e.state]));
  const head = `# ${m.app}${m.version ? ` ${m.version}` : ""}: user manual`, cautions = m.cautions.length ? ["## Careful", ...care(m.cautions).slice(0, 12)] : [];
  // As it always was for what was only tried out.
  if (r.guide && r.pages.every(p => p.facts)) { const text = asText(r.guide); return { text: [text, ...cautions].join("\n"), more: false }; }
  const all = [head, ...(r.about ? [r.about] : []), ...cautions, ...r.pages.map(p => pageText(p, states.get(p.id)!))].join("\n");
  if (all.length <= WHOLE) return { text: all, more: false };
  const goals = wordsOf(goal), hits = (text: string) => [...wordsOf(text)].filter(w => goals.has(w)).length;
  const ranked = r.pages.map(p => ({ p, score: 4 * hits(`${p.title} ${(p.labels ?? []).join(" ")}`) + 2 * hits(p.area) + Math.min(3, hits(p.how)) })).filter(x => x.score >= 4).sort((a, b) => b.score - a.score).slice(0, 3).map(x => x.p);
  const areas = new Map<string, Page[]>();
  for (const p of r.pages) areas.set(p.area, [...(areas.get(p.area) ?? []), p]);
  const near = new Set(ranked.map(p => p.area)), rows: string[] = [];
  let room = INDEX;
  for (const [area, some] of [...areas].sort(([a], [b]) => Number(near.has(b)) - Number(near.has(a)))) {
    const full = `- ${area || "General"}: ${some.map(p => `[${mark[states.get(p.id)!]}] ${p.title} (${p.id})`).join("; ")}`, short = `- ${area || "General"}: ${some.length} functions; read (area:${area || "General"}) for their names`;
    const row = full.length <= room || near.has(area) ? full : short;
    room -= row.length;
    rows.push(row);
  }
  const text = [head, ...cautions, "## Contents ([x] proven, [?] proven with an earlier version, [/] not proven, [ ] not described yet). Read a page with the tool manual before you do it", ...rows, ...ranked.map(p => pageText(p, states.get(p.id)!).slice(0, 1800))].join("\n");
  return { text, more: true };
}
/** A page for the model by its id or title, or the names in an area. */
export async function lookUp(ctx: PluginContext, app: string, wanted: string): Promise<string> {
  const r = await read(ctx, app), asked = clean(wanted, 120), area = /^\(?area:\s*(.*?)\)?$/i.exec(asked)?.[1];
  if (!r) return "there is no manual of this program";
  const version = r.kept?.version;
  if (area !== undefined) return r.pages.filter(p => (p.area || "General").toLowerCase() === area.toLowerCase()).map(p => `[${mark[stateOf(p, version)]}] ${p.title} (${p.id})`).join("\n") || "no such area";
  const p = r.pages.find(p => p.id === asked) ?? r.pages.find(p => p.title.toLowerCase() === asked.toLowerCase()) ?? (() => { const w = wordsOf(asked); return r.pages.map(p => ({ p, n: [...wordsOf(p.title)].filter(x => w.has(x)).length })).sort((a, b) => b.n - a.n).find(x => x.n > 0)?.p; })();
  return p ? pageText(p, stateOf(p, version)).slice(0, 6000) : "no such page; the contents name all there are";
}
