/**
 * What the Agent could not do, he shows, as far as he can and likes: one function after the other, then PKM practises each of them once by
 * itself. Shown once and practised once with a result that a program read is learned; nothing is repeated a third time. "I don't know either" is
 * an answer, too: he is not asked again, and the function is left to the other ways.
 */
import type { PluginContext } from "@pkm/sdk";
import type { DesktopTask } from "../desktop.js";
import type { Session } from "../explore.js";
import { knownOf } from "../goon.js";
import { apartOf, sayOf, type Say } from "../known.js";
import { type Fn, manual, setData } from "../store.js";
import { again, type Came } from "./again.js";
import { handsOf } from "./hands.js";
import { proved } from "./manual.js";
import { showOne } from "./one.js";
import type { Showing } from "./recorder.js";
import type { Tongue } from "./words.js";

export const MOST = 5;
/** What he said about functions he was asked for: not now, or he does not know it either. */
interface Asks { later?: string[]; nobody?: string[] }
export interface Open { id: string; name: string; zh?: string; area: string; expect: string; why: Say | null; /** He does it himself, or it reaches outside: PKM never practises it. */ alone?: true }
const asksOf = (data: Record<string, unknown> | undefined): Asks => (data?.asks as Asks | undefined) ?? {};
const shown = (f: Fn | undefined) => !!f && (f.state === "proven" || f.by !== "pkm" && f.steps.length > 0);

/** Failed for good as far as the Agent knows: it did it in at least two ways, and can say what came of it. */
const stuck = (f: Fn | undefined, tries: number, state: string, why?: string) => /^(partly|blocked)$/.test(state) && !!why && Math.max(f ? new Set((knownOf(f).tries ?? []).map(t => t.steps)).size : 0, f ? 0 : tries) >= 2;
/** The functions of a program that are left: what the Agent could not do, for him to show; and how many it has not really tried yet, which is its own work. */
export async function left(ctx: PluginContext, app: string, run: Session | null): Promise<{ items: Open[]; untried: number }> {
  const m = await manual(ctx, app), { later = [], nobody = [] } = asksOf(m?.data), of = (id: string, name: string) => m?.functions.find(f => f.id === id || f.also?.includes(id) || f.name.toLowerCase() === name.toLowerCase()), items: Open[] = [];
  let untried = 0;
  const all = run ? run.items.map(i => ({ ...i, by: "pkm" })) : (m?.functions ?? []).map(f => ({ id: f.id, name: f.name, zh: undefined, area: f.area, expect: f.sentence, state: f.state === "new" ? "expected" : f.state as string, why: f.why, tries: 0, by: f.by as string }));
  for (const i of all) {
    const f = of(i.id, i.name);
    if (shown(f) || !/^(expected|partly|blocked)$/.test(i.state) || i.by !== "pkm" || f && knownOf(f).refused) continue;
    if (!stuck(f, i.tries, i.state, i.why)) untried++;
    else if (!later.includes(i.id) && !nobody.includes(i.id)) items.push({ id: i.id, name: i.name, ...(i.zh ? { zh: i.zh } : {}), area: i.area, expect: i.expect, why: sayOf(i.why!) });
  }
  return { items, untried };
}
/** These, from the manual: he wants to show them although exploring does not learn them. */
export async function named(ctx: PluginContext, app: string, ids: string[]): Promise<Open[]> {
  return ((await manual(ctx, app))?.functions ?? []).filter(f => ids.includes(f.id)).map(f => ({ id: f.id, name: f.name, ...(f.labels[0] ? { zh: f.labels[0] } : {}), area: f.area, expect: f.sentence, why: null, ...(/^(you|outside)$/.test(apartOf(f)?.is ?? "") ? { alone: true as const } : {}) }));
}
export async function answered(ctx: PluginContext, app: string, kind: keyof Asks, ids: string[]): Promise<void> {
  const asks = asksOf((await manual(ctx, app))?.data);
  await setData(ctx, app, { asks: { ...asks, [kind]: [...new Set([...asks[kind] ?? [], ...ids])] } });
}
/** What he showed and PKM has not done by itself yet. */
export const toPractise = async (ctx: PluginContext, app: string) => ((await manual(ctx, app))?.functions ?? []).flatMap(f => { const k = f.machine as { recording?: string; first?: string } | undefined; return f.state === "partly" && k?.recording && k.first ? [{ id: f.id, name: f.name, recording: k.recording, first: k.first }] : []; });

export interface Item { id: string; name: string; state: "next" | "shows" | "shown" | "practises" | "learned" | "unclear" | "skipped" | "nobody"; recording?: string; first?: string; why?: string }
export interface Guide { app: string; title: string; phase: "shows" | "practises" | "over"; items: Item[] }

export class Lesson {
  readonly guide: Guide;
  constructor(private readonly ctx: PluginContext, private readonly showing: Showing, private readonly task: DesktopTask, a: { app: string; title: string; show: Open[]; practise?: Array<{ id: string; name: string; recording: string; first: string }> },
    private readonly o: { lang: Tongue; taken: string; changed(): void }) {
    this.show = a.show;
    this.guide = { app: a.app, title: a.title, phase: "shows", items: [...a.show.map(x => ({ id: x.id, name: o.lang === "zh" && x.zh || x.name, state: "next" as const })), ...(a.practise ?? []).map(x => ({ ...x, state: "shown" as const }))] };
  }
  private readonly show: Open[];
  private is(i: Item, state: Item["state"], more: Partial<Item> = {}) { Object.assign(i, { state }, more); this.o.changed(); }

  async run(): Promise<void> {
    const { guide, task, showing, ctx } = this;
    for (const x of this.show) {
      const i = guide.items.find(i => i.id === x.id)!;
      this.is(i, "shows");
      const one = await showOne(ctx, showing, task, { app: guide.app, name: x.name, area: x.area, expect: x.expect, lang: this.o.lang });
      if (task.final) return;
      if (one) this.is(i, one.fn ? "shown" : "skipped", { recording: one.recording, first: one.first });
      else if (showing.said === "nobody") { await answered(ctx, guide.app, "nobody", [x.id]); this.is(i, "nobody"); } else this.is(i, "skipped");
    }
    guide.phase = "practises";
    await task.resume("lesson");
    for (const i of guide.items) if (i.state === "shown" && !task.final && !this.show.some(x => x.id === i.id && x.alone)) await this.practise(i);
    guide.phase = "over";
    this.o.changed();
  }
  /** Once, at another place or with another number where there is one; what can be taken back is taken back. */
  private async practise(i: Item) {
    const { showing, task } = this, r = showing.get(i.recording!), p = r.parts.find(x => x.first === i.first);
    if (!p) return this.is(i, "unclear");
    this.is(i, "practises");
    const values = Object.fromEntries(r.params.filter(x => x.ask && !x.secret && /^\d+$/.test(x.example)).map(x => [x.key, other(x.example)])), began = Date.now();
    const { hands } = handsOf(task, r, values, { lang: this.o.lang, taken: this.o.taken, name: p.name, ...(p.kept ? { ref: { app: p.kept.manual, function: p.kept.function } } : {}) });
    let came: Came = await again(hands, r, p, values, { elsewhere: true });
    // One other way: exactly as he did it, at the same place with the same values.
    if (came.state === "differs" && !task.final) came = await again(hands, r, p, {}, {});
    const { pattern, ...said } = came, ms = Date.now() - began, now = showing.edit(i.recording!, x => { (x.tried ??= {})[p.first] = { ...said, at: began, ms }; }, false);
    if (came.state === "proven" && await proved(this.ctx, now, now.parts.find(x => x.first === p.first)!, pattern!, { ms, lang: this.o.lang })) return this.is(i, "learned");
    this.is(i, "unclear", { ...(came.why ? { why: came.why } : {}) });
  }
}
/** The same number with another last digit. */
const other = (n: string) => n.slice(0, -1) + String((Number(n.at(-1)) + 1) % 10);
