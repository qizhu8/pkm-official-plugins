/**
 * The exams of a program, inside the run that learns it: one question for all pages, then each is done by the runner of his own tasks (Loop.exam) with the
 * manual only: nothing is repaired, no other way is looked for, and he is not asked. What came is read in the window (exam.ts). A page that failed gets one more, with other values.
 */
import type { PluginContext } from "@pkm/sdk";
import type { ChatMessage } from "@pkm/sdk/contracts/model";
import { type Done, endOf, endText, type Exam, judge, made, type PageOf, question, type Shown } from "./exam.js";
import { knownOf, remap } from "./goon.js";
import { clean } from "./request.js";
import { masked } from "./mask.js";
import type { Examined } from "./loop.js";
import { follows } from "./split.js";
import { type Fn, type Manual, manual, setData } from "./store.js";
import type { Stage, Step, Thing } from "./trial.js";

export interface Host {
  ctx: PluginContext; app: string; title: string; version?: string; stage: Stage;
  think(messages: ChatMessage[], most: number): Promise<string>;
  /** One task with the manual only (Loop.exam), in the window that is in front, and its log. */
  run(goal: string, limits: { nano: number; minutes: number }): Promise<{ result: Examined; log: Array<Record<string, unknown>> }>;
  /** Whether another question may be asked. */
  left(): boolean;
  /** As it was at the start. */
  based(): Promise<void>;
  note(what: string, more?: Record<string, unknown>): void;
  doing(n: number, of: number, page: string): void;
}
/** For each: this long, this much (nano credits); so many pages, and so many tries. */
export const LIMITS = { ms: 30_000, nano: 200_000_000, pages: 8, tries: 2 };
const MAIN = "";

// ---- pages ---------------------------------------------------------------------------------------------------------------------

type El = { k?: string; role?: string; name?: string; via?: string };
/** A page is what a list entry or a tab leads to, else a menu; "": the window as it opens. A function belongs to the page its controls stand on. */
export function pageOf(f: Fn, elements: El[]): string {
  const by = new Map(elements.map(e => [e.k, e]));
  for (const e of (knownOf(f).elements ?? []) as El[]) {
    let top: El | undefined;
    for (let x = e.via ? by.get(e.via) : undefined, n = 0; x && n < 20; x = x.via ? by.get(x.via) : undefined, n++) { if (/^(list item|tab item|tree item|radio button)$/.test(x.role ?? "")) return x.name ?? MAIN; top = x; }
    // Behind a button stands what leads to pages, not a page.
    if (top && /^menu item$/.test(top.role ?? "")) return top.name ?? MAIN;
  }
  return MAIN;
}
export function pagesOf(m: Manual, had: Record<string, Done> = {}): PageOf[] {
  const elements = (m.data.elements ?? []) as El[], can = m.functions.filter(f => f.state === "proven"), out = new Map<string, Fn[]>();
  for (const f of can) { const p = pageOf(f, elements); out.set(p, [...out.get(p) ?? [], f]); }
  const main = out.get(MAIN) ?? [], as = (f: Fn) => ({ name: f.name, how: f.sentence, ...(f.kind ? { kind: f.kind } : {}) });
  return [...out].sort((a, b) => Number(b[0] === MAIN) - Number(a[0] === MAIN) || b[1].length - a[1].length).slice(0, LIMITS.pages)
    // What the main window can do (digits, equals) is needed on the other pages, too.
    .map(([p, fs]) => ({ page: p || m.name, functions: [...fs, ...(p === MAIN ? [] : main.slice(0, 25))].map(as), ...(had[p || m.name] ? { had: [had[p || m.name].task.en] } : {}) }));
}

// ---- one exam ------------------------------------------------------------------------------------------------------------------

const shown = (all: Array<{ role: string; name: string; value?: string; id?: string }>): Shown[] => all.map(t => ({ role: t.role, name: t.name, ...(t.value ? { value: t.value } : {}), ...(t.id ? { id: t.id } : {}) }));
/** The manual with its plans on the controls as they are numbered now. */
function here(m: Manual, things: Thing[]): Manual {
  return { ...m, functions: m.functions.map(f => { const k = knownOf(f); if (!k.plan) return f; const plan = k.elements?.length ? remap(k.plan, k.elements, things) : k.plan; return { ...f, machine: { ...k, plan: plan ?? undefined } }; }) };
}
/** What was really pressed and typed, from the runner's own log: of a part that was repeated only the last time counts, the first was taken back. */
function deeds(log: Array<Record<string, unknown>>, name: (k: string) => string): { did: Array<{ type: string } | { press: string }>; steps: Step[][] } {
  const last = new Map<string, Step[]>();
  for (const l of log) if (l.what === "tried" && Array.isArray(l.steps)) last.set(String(l.part), l.steps as Step[]);
  return { steps: [...last.values()], did: [...last.values()].flat().map(s => "press" in s ? { press: name(s.press) } : "type" in s ? { type: s.type } : { press: "key" in s ? s.key : Object.keys(s)[0] }) };
}
export async function sit(h: Host, m: Manual, x: Exam, tries: number): Promise<Done> {
  const { stage } = h, at = Date.now(), elements = (m.data.elements ?? []) as El[];
  let nano = 0;
  const out = (state: Done["state"], more: Partial<Done> = {}): Done => ({ ...x, state, want: [], got: [], at: Date.now(), ...(h.version ? { version: h.version } : {}), tries, ms: Date.now() - at, nano, ...more });
  const told = (d: Done, more: Record<string, unknown> = {}) => { h.note("exam", { page: x.page, task: x.task.en, state: d.state, want: d.want, got: d.got, why: d.why, uses: d.uses, ...more }); return d; };
  await h.based();
  const entry = elements.find(e => e.name === x.page && /^(list item|tab item|tree item|radio button)$/.test(e.role ?? ""));
  if (entry?.k) await stage.step({ press: entry.k });
  await stage.home();
  const before = shown(await stage.look()), known = here(m, stage.things), { result, log } = await h.run(x.task.en, { nano: LIMITS.nano, minutes: LIMITS.ms / 60_000 });
  nano = result.nano;
  const { did, steps } = deeds(log, k => stage.things.find(t => t.k === k)?.name ?? elements.find(e => e.k === k)?.name ?? "?"), used = [...new Set(steps.flatMap(s => follows({ plan: { name: "", area: "", expect: "", steps: s, check: { gone: true } }, aim: [], use: [] }, known, stage.things)).map(f => f.name))], uses = used.length ? { uses: used } : {};
  const end = (after: Shown[] | null) => judge(x, { before, after, did, changed: result.parts.some(p => p.state === "done") });
  if (result.status === "limit") return told(out("unclear", { why: "it took too long" }));
  if (result.status === "cannot") return told(out("wrong", { why: `the manual does not lead to it: ${clean(result.why, 160)}` }));
  if (result.status === "failed" || !did.length) {
    // What a part did that was not as expected is taken back: what it showed is in its own word, read by program.
    const want = x.right.flatMap(r => { const e = endOf(r); return e ? [endText(e)] : []; }), saw = clean(result.parts.findLast(p => p.saw)?.saw ?? result.why, 120);
    return told(out(did.length ? "wrong" : "unclear", { want, got: did.length && saw ? [saw] : [], why: clean(result.why, 200), ...uses }));
  }
  const now = shown(result.now), more = result.texts.filter(t => t.text && !now.some(n => n.value === t.text || n.name === t.text)).map(t => ({ role: t.role, name: t.name, value: t.text! })), r = end([...now, ...more]);
  if (r.state === "right" && !used.length) Object.assign(r, { state: "wrong", why: "it was done with nothing the manual knows" });
  return told(out(r.state, { ...r, ...uses }), { did: did.map(d => "press" in d ? d.press : `"${d.type}"`).slice(0, 60) });
}

// ---- all of them ---------------------------------------------------------------------------------------------------------------

export const examsOf = (m: Manual | null): Record<string, Done> => (m?.data.exams ?? {}) as Record<string, Done>;
const standsFor = (d: Done | undefined, version?: string) => !!d && (d.state === "right" || d.state === "none") && (!version || d.version === version);
/** Those that have none yet, failed, or were passed in another version. `again`: he asked for it, so all of them with other values. */
export async function examine(h: Host, again = false): Promise<Done[]> {
  const m = await manual(h.ctx, h.app);
  if (!m) return [];
  const had = examsOf(m), all = pagesOf(m, had), todo = all.filter(p => again || !standsFor(had[p.page], h.version)), out: Done[] = [];
  if (!todo.length || !h.left()) return [];
  // The manual may go into his own backup: nothing of his that stood in the window goes along.
  const keep = async (d: Done) => { const now = await manual(h.ctx, h.app); await setData(h.ctx, h.app, { exams: { ...examsOf(now), [d.page]: { ...d, ...masked({ got: d.got, ...(d.why ? { why: d.why } : {}) }) } } }); };
  const ask = async (pages: PageOf[]) => made(await h.think(question(h.title, m.about, pages), 600 + 350 * pages.length), pages);
  // His own task for a page stays; only the others are thought of.
  const his = todo.flatMap(p => had[p.page]?.by === "you" ? [had[p.page] as Exam] : []), rest = todo.filter(p => !his.some(x => x.page === p.page));
  const set = rest.length ? await ask(rest) : { exams: [], none: [] };
  for (const n of set.none) { const d: Done = { page: n.page, task: { en: "" }, right: [], uses: [], state: "none", want: [], got: [], why: n.why, at: Date.now(), ...(h.version ? { version: h.version } : {}), tries: 0 }; await keep(d); h.note("no exam", { page: n.page, why: n.why }); }
  const list = [...his, ...set.exams];
  for (const [i, x] of list.entries()) {
    h.doing(i + 1, list.length, x.page);
    let d = await sit(h, m, x, 1);
    if (d.state !== "right" && h.left()) {
      // Other values: the same answer by chance, or a value that only this one stumbled over, tells nothing.
      const page = all.find(p => p.page === x.page)!, next = x.by === "you" ? x : (await ask([{ ...page, had: [x.task.en] }])).exams[0];
      if (next) d = await sit(h, m, next, 2);
    }
    await keep(d);
    out.push(d);
  }
  return out;
}
