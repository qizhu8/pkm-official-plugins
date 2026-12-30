/**
 * In the middle of a task: PKM could not do a part, he shows it, and the task goes on. The task is paused and its hands are free meanwhile, so
 * that nothing PKM does lands in his recording. He says when he is done with Stop at the bar; without a step it is as if he had not shown it.
 */
import type { PluginContext } from "@pkm/sdk";
import type { DesktopTask } from "../desktop.js";
import { type Fn, manual } from "../store.js";
import { again, type Came } from "./again.js";
import { handsOf } from "./hands.js";
import { keep, manualOf, possible } from "./manual.js";
import type { Showing } from "./recorder.js";
import type { Tongue } from "./words.js";

export interface Wanted { /** mspaint.exe */ app: string; name: string; area: string; expect?: string; why?: string; lang: Tongue; /** With the microphone, as he had it last. */ talk?: boolean }
/** `fn`: how it stands in the manual now, described and not proven; null when his own text there says something else, which stays. */
export interface One { recording: string; first: string; fn: Fn | null }

export async function showOne(ctx: PluginContext, showing: Showing, task: DesktopTask, a: Wanted): Promise<One | null> {
  await task.pause("show");
  const { asked } = showing.ask({ program: a.app, function: a.name, ...(a.why ? { why: a.why } : {}), task: task.id });
  try {
    showing.forTask = task.id;
    const { windows } = await showing.windows(), its = windows.find(w => !w.elevated && w.app.toLowerCase() === a.app.toLowerCase());
    if (!its) return null;
    const { recording } = await showing.start({ window: its.id, asked, lang: a.lang, talk: a.talk ?? showing.talks });
    const id = recording!.id;
    while (showing.status().recording?.id === id) {
      if (task.final) { await showing.stop().catch(() => undefined); return null; }
      await new Promise(r => setTimeout(r, 200));
    }
    let r = showing.get(id);
    if (!r.steps.length || task.final) return null;
    // All of it is this one function, whatever it looks like.
    const first = r.steps[0].id;
    r = showing.edit(id, x => { x.cuts = []; x.names = { [first]: a.name }; });
    const { kept } = await keep(ctx, showing, id, first, { lang: a.lang, area: a.area }).catch(error => { if (error.code === "EXISTS") return { kept: null }; throw error; });
    if (!kept) return { recording: id, first, fn: null };
    const m = await possible(ctx) ? null : await manual(ctx, (await manualOf(ctx, a.app))?.id ?? a.app);
    return { recording: id, first, fn: m?.functions.find(f => f.id === kept.function) ?? null };
  } finally { showing.forTask = null; showing.answered(asked); }
}

/** What he showed, inside a task that runs: with other values, nothing undone afterwards. */
export async function doShown(showing: Showing, task: DesktopTask, a: { recording: string; first: string; values?: Record<string, string>; lang: Tongue; taken: string; under?: string }): Promise<Came> {
  const r = showing.get(a.recording), p = r.parts.find(x => x.first === a.first), k = p?.kept;
  if (!p) throw new Error("no such function");
  const { hands } = handsOf(task, r, a.values ?? {}, { lang: a.lang, taken: a.taken, name: p.name, ...(a.under ? { under: a.under } : {}), ...(k ? { ref: { app: k.manual, function: k.function } } : {}) });
  return again(hands, r, p, a.values ?? {}, { keep: true });
}
