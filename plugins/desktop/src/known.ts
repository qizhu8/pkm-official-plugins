/**
 * What is known of a program, as a tree: program → area → function → its stages and parts, each with its cautions and its Actions. For a run the same
 * tree with what this run tried and changed. It is made from the User manual (store.ts), from what tasks and guides said of the program (manual.ts), and
 * from the run (explore.ts); it writes nothing. The format is on one page that the others work by.
 */
import { purposeOf, purposeSaid } from "./purpose.js";
import type { Entry, Manual as Told } from "./manual.js";
import type { Item, Session } from "./explore.js";
import type { Done } from "./exam.js";
import { again, type Caution, type Fn, goneOf, groups, idOf, type Manual, type Way } from "./store.js";

export type StageName = "where" | "use" | "result" | "effect" | "undo" | "settings" | "limits";
export interface Stage { stage: StageName; state: "open" | "said" | "proven"; text?: string; at?: number; saw?: string; version?: string }
/** Why something did not work, as a code with a name; the words are the page's. The technical reason stands beside it, for "Copy result" only. */
export interface Say { is: "covered" | "notSure" | "gone" | "nothing" | "before" | "mayHarm" | "notThere" | "notEmpty" | "openAlready" | "noWindow" | "limit" | "you" | "ended" | "taken" | "noPlan" | "paused" | "other"; name?: string; /** It ended the run. */ twice?: true }
export interface Known {
  id: string; kind: "app" | "area" | "fn" | "part"; name: string; zh?: string; stages?: Stage[]; done?: { proven: number; of: number };
  cautions: Caution[]; /** In it and under it. */ warns: number; does: Way[]; autos: number;
  /** Buttons that were seen and belong to no function yet. */ also?: string[]; /** How many buttons are known of the whole program. */ seen?: number;
  /** Not to be learned by exploring: he does it himself (a password), it reaches outside of the program, or two ways did not do it. */ apart?: Apart;
  /** He took it out: it is not learned until he puts it back. */ gone?: true; /** A task that is repeated by itself. */ route?: string; took?: { times: number; ways: number; first?: number; now?: number };
  absent?: true; again?: true; sentence?: string; /** Of a program: what people have it for, in one line. */ purpose?: string; steps?: string[]; /** Its text is asked for when he opens it (`manuals.page`). */ page?: string; by?: Fn["by"];
  /** Its small tasks (exams.ts): on the program for its main window, else on the area whose functions the task used. */ exams?: Array<Pick<Done, "page" | "task" | "state" | "want" | "got">>;
  run?: { state: Item["state"]; is: "added" | "changed" | "tried" | "next"; say?: Say; tech?: string; saw?: string };
  children: Known[];
}

/** Today a trial says it in an English sentence; here is the one place that reads it. */
export function sayOf(why: string): Say {
  const twice = /twice for the same reason: /.test(why) ? { twice: true as const } : {}, t = why.replace(/^.*twice for the same reason: /, "").replace(/^Tried, not seen: /, ""), name = (re: RegExp) => { const n = re.exec(t)?.[1]?.trim(); return n ? { name: n } : {}; };
  const say = (is: Say["is"], re?: RegExp): Say => ({ is, ...(re ? name(re) : {}), ...twice });
  if (/^stale-target/.test(t)) return say("covered", /^stale-target: (.+?) is no longer there/);
  if (/comes out all the same/.test(t)) return say("notSure");
  if (/was so before anything/.test(t)) return say("before");
  if (/may save, open, close or send|may (change|save|send)|asks? you first/.test(t)) return say("mayHarm");
  if (/^no control|no way found|not in this version/.test(t)) return say("notThere");
  if (/open already/.test(t)) return say("openAlready");
  if (/opened no window/.test(t)) return say("noWindow");
  if (/window is not empty|made empty again/.test(t)) return say("notEmpty");
  if (/window is gone|closed/.test(t)) return say("gone");
  if (/^limit$|limit is reached/.test(t)) return say("limit");
  if (/stopped by (the )?user|stopped by you|^user:/.test(t)) return say("you");
  if (/^paused/.test(t)) return say("paused");
  if (/PKM ended/.test(t)) return say("ended");
  if (/gave no plan/.test(t)) return say("noPlan");
  if (/stands nowhere|is there$|not in sight|nothing called|not found|no line|no paper|beside it|px|shows no number|nothing was drawn|without a state|it was /.test(t)) return say("nothing");
  return say("other");
}

interface Machine { stages?: Stage[]; elements?: Array<{ name?: string }>; back?: string }
export function stagesOf(f: Fn): Stage[] {
  if (f.stages) return f.stages;
  const m = (f.machine ?? {}) as Machine, fresh = f.state === "proven", proof = f.proof ? { at: f.proof.at, saw: f.proof.saw, ...(f.proof.version ? { version: f.proof.version } : {}) } : {}, final = f.cautions.some(c => c.kind === "final");
  const is = (stage: StageName, text: string | undefined, proven: boolean): Stage => ({ stage, state: !text ? "open" : proven ? "proven" : "said", ...(text ? { text } : {}), ...(text && proven ? proof : {}) });
  if (Array.isArray(m.stages)) return m.stages.map(s => s.state === "proven" ? { ...proof, ...s } : s);
  const names = [...new Set((m.elements ?? []).map(e => e.name?.trim()).filter(n => !!n))].join(" › "), back = m.back ?? "";
  // Where it is was read from the program itself, whatever came of the steps.
  return [is("where", names || (f.steps.length ? f.steps[0] : undefined), !!names || fresh), is("use", f.steps.length ? String(f.steps.length) : undefined, fresh), is("result", f.check || undefined, fresh),
    // That a setting can be set says nothing yet of what it changes.
    ...(f.kind === "mode" || f.effect ? [{ ...is("effect", f.effect?.text, !!f.effect?.saw), ...(f.effect?.saw ? { saw: f.effect.saw } : {}) }] : []),
    ...(final || /^nothing to undo/.test(back) ? [] : [is("undo", /^Ctrl\+Z/.test(back) ? "Ctrl+Z" : /^by its own way/.test(back) ? back : undefined, fresh)])];
}
const ofEntry = (e: Entry): Stage[] => { const proof = e.proven ? { at: e.proven.at, ...(e.proven.version ? { version: e.proven.version } : {}) } : {}, on = e.state === "proven"; return [{ stage: "where", state: "open" }, { stage: "use", state: e.state === "new" ? "open" : on ? "proven" : "said", ...proof }, { stage: "result", state: on ? "proven" : "open", ...(on ? proof : {}) }, { stage: "undo", state: "open" }]; };

const low = (t: string) => t.trim().toLowerCase();
/** `run`: its items stand in the tree, also those that are not in the manual yet. */
export interface Apart { is: "you" | "outside" | "noway"; why?: string; step?: number; said?: string }
/** From the manual (KINDS-FORMAT.md) where it says so, else from what the trials left. */
export function apartOf(f: Fn): Apart | null {
  const x = f as Fn & { kind?: string; apart?: Apart }, k = f.machine as { refused?: boolean; tries?: Array<{ steps: string }> } | undefined;
  if (f.state === "proven" || f.state === "absent") return null;
  return x.apart ?? (x.kind === "yours" ? { is: "you" } : x.kind === "outside" || k?.refused ? { is: "outside" } : f.by === "pkm" && f.state === "partly" && new Set(k?.tries?.map(t => t.steps)).size >= 2 ? { is: "noway", ...(f.why ? { why: f.why } : {}) } : null);
}
/** What is repeated by itself in a program, with how long it took and takes. */
export const routesNode = (key: string, all: Array<{ id: string; goal: string; steps: string[]; ok: number; first?: number; now?: number; ways: number }>): Known | null => all.length ? { id: `${key}/#routes`, kind: "area", name: "Repeated by itself", cautions: [], warns: 0, does: [], autos: 0,
  children: all.map(r => ({ id: `${key}/route:${r.id}`, kind: "fn", name: r.goal.length > 90 ? `${r.goal.slice(0, 89)}…` : r.goal, route: r.id, cautions: [], warns: 0, does: [], autos: 0, children: [], steps: r.steps, sentence: r.goal, took: { times: r.ok, ways: r.ways, ...(r.first ? { first: r.first, now: r.now } : {}) } })) } : null;
export function knownTree(key: string, name: string, m: Manual | null, told: Told | null, run?: Session | null, lang = "en"): Known {
  const node = (id: string, kind: Known["kind"], n: string, more: Partial<Known> = {}): Known => ({ id, kind, name: n, cautions: [], warns: 0, does: [], autos: 0, children: [], ...more });
  const root = node(key, "app", name, { cautions: [...(m?.cautions ?? []).filter(c => !c.area), ...(told?.cautions ?? []).filter(c => !m?.cautions.some(x => x.text === c.text))], ...(purposeOf(m?.data) ? { purpose: purposeSaid(purposeOf(m?.data)!, lang) } : {}), ...(m?.about || told?.about ? { sentence: m?.about || told?.about } : {}) });
  const area = (n: string): Known => { const id = `${key}/#${idOf(n) || "other"}`, was = root.children.find(a => a.id === id); if (was) return was; const made = node(id, "area", n, { cautions: (m?.cautions ?? []).filter(c => c.area && low(c.area) === low(n)) }); root.children.push(made); return made; };
  const count = (n: Known) => { const s = n.stages ?? []; n.done = { proven: s.filter(x => x.state === "proven").length, of: s.length }; return n; };
  const byId = new Map<string, Known>(), fns = m?.functions ?? [], parts = new Set(fns.flatMap(f => f.parts ?? []));
  const made = (f: Fn, kind: "fn" | "part" = "fn", deep = 0): Known => {
    const n = count(node(kind === "fn" ? `${key}/${f.id}` : `${key}/${f.id}#part`, kind, f.name, { ...(f.labels[0] ? { zh: f.labels[0] } : {}), cautions: f.cautions, does: f.does ?? [], by: f.by, ...(f.sentence && low(f.sentence) !== low(f.name) ? { sentence: f.sentence } : {}), ...(f.steps.length ? { steps: f.steps } : {}), ...(f.state === "absent" ? { absent: true as const } : { stages: stagesOf(f) }), ...(again(f, m?.version) ? { again: true as const } : {}) }));
    if (deep < 3) n.children = (f.parts ?? []).map(p => { const x = fns.find(y => y.id === p); return x ? made(x, "part", deep + 1) : node(`${key}/${f.id}/${idOf(p)}`, "part", p, { stages: [], done: { proven: 0, of: 0 } }); });
    return n;
  };
  for (const f of fns) if (!parts.has(f.id) || f.steps.length) { const n = made(f); for (const id of [f.id, ...f.also ?? []]) byId.set(id, n); area(f.area || "Other").children.push(n); }
  for (const e of told?.entries ?? []) if (!e.facts && !fns.some(f => low(f.name) === low(e.title))) area(e.area || "Other").children.push(count(node(`${key}/told:${e.id}`, "fn", e.title, { page: e.id, stages: ofEntry(e), ...(e.state === "again" ? { again: true as const } : {}) })));

  for (const { page, task, state, want, got, uses } of Object.values((m?.data.exams ?? {}) as Record<string, Done>)) {
    const areas = uses.flatMap(u => fns.find(f => low(f.name) === low(u))?.area ?? []), most = areas.sort((a, b) => areas.filter(x => x === b).length - areas.filter(x => x === a).length)[0];
    const at = page === m!.name ? root : root.children.find(a => low(a.name) === low(page)) ?? root.children.find(a => most && low(a.name) === low(most)) ?? root;
    (at.exams ??= []).push({ page, task, state, want, got });
  }

  let apart: Known | null = null;
  for (const i of run?.items ?? []) {
    let n = byId.get(i.id) ?? [...byId.values()].find(x => low(x.name) === low(i.name));
    if (!n) { n = count(node(`${key}/${i.id}`, "fn", i.name, { ...(i.zh ? { zh: i.zh } : {}), stages: (["where", "use", "result", "undo"] as const).map(stage => ({ stage, state: "open" as const })) })); byId.set(i.id, n); area(i.area || "Other").children.push(n); }
    const proof = fns.find(f => `${key}/${f.id}` === n.id)?.proof?.at ?? 0, why = i.why && i.state !== "proven" ? i.why : "";
    n.run = { state: i.state, is: i.state === "expected" ? "next" : i.state === "proven" || proof >= (run?.startedAt ?? Infinity) ? "added" : "tried", ...(why ? { say: i.say ?? sayOf(why), tech: why } : {}), ...(i.saw && i.state === "proven" ? { saw: i.saw } : {}) };
  }

  // Once a run is over, or none is shown: what exploring does not learn stands together at the end, and in none of the figures.
  if (!run || run.endedAt) {
    const box = node(`${key}/#apart`, "area", "Not by exploring");
    for (const f of fns) {
      const is = apartOf(f), n = is && byId.get(f.id), at = n && root.children.find(a => a.children.includes(n));
      if (!is || !n || !at) continue;
      n.apart = is; at.children.splice(at.children.indexOf(n), 1); box.children.push(n);
      if (!at.children.length && !at.cautions.length) root.children.splice(root.children.indexOf(at), 1);
    }
    if (box.children.length) apart = box;
  }
  const out = node(`${key}/#gone`, "area", "Not to be learned", { children: [...(m?.data.avoid ? [node(`${key}/gone:avoid`, "fn", String(m.data.avoid), { gone: true })] : []), ...goneOf(m).map(g => node(`${key}/gone:${g.id}`, "fn", g.name, { ...(g.zh ? { zh: g.zh } : {}), gone: true }))] });
  if (m) {
    const used = new Set(fns.flatMap(f => ((f.machine as Machine | undefined)?.elements ?? []).map(e => low(e.name ?? "")))), all = groups(m), loose = node(`${key}/#seen`, "area", "Buttons found");
    root.seen = all.reduce((sum, g) => sum + g.names.length, 0);
    for (const g of all) {
      const free = g.names.filter(n => !used.has(low(n)));
      if (!free.length) continue;
      const at = root.children.find(a => a.children.length && low(a.name) === low(g.name)) ?? loose.children.find(a => low(a.name) === low(g.name || "Window")) ?? (a => (loose.children.push(a), a))(node(`${loose.id}/#${idOf(g.name || "Window")}`, "area", g.name || "Window"));
      at.also = [...at.also ?? [], ...free];
    }
    if (loose.children.length) root.children.push(loose);
  }
  if (apart) root.children.push(apart);
  if (out.children.length) root.children.push(out);
  const sum = (n: Known): void => {
    n.children.forEach(sum);
    n.warns = n.cautions.length + n.children.reduce((a, c) => a + c.warns, 0);
    n.autos = n.does.length + n.children.reduce((a, c) => a + c.autos, 0);
    if (n.kind === "area" || n.kind === "app") {
      const all = (n.kind === "area" ? n.children : n.children.flatMap(a => a.children)).filter(c => c.kind === "fn" && !c.apart && !c.gone), real = all.filter(f => !f.absent);
      n.done = { proven: real.filter(f => !f.again && f.done!.of > 0 && f.done!.proven === f.done!.of).length, of: real.length };
    }
  };
  sum(root);
  const buttons = root.children.find(c => c.id === `${key}/#seen`);
  if (buttons) buttons.seen = buttons.children.reduce((a, c) => a + c.also!.length, 0);
  return root;
}
