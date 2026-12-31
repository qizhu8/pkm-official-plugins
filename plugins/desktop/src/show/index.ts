/** "My steps": what the page, Voice and the explorer ask (`pkm.desktop.record`). Only the user begins, ends and changes a recording. */
import type { CallInfo, PluginContext } from "@pkm/sdk";
import { cannot, type Reason } from "./again.js";
import { keep, manualOf, preview, programName } from "./manual.js";
import { Showing, type ShowHost } from "./recorder.js";
import type { Tongue } from "./words.js";
import type { Program } from "../programs.js";

export const RECORD = "pkm.desktop.record";
export { Showing } from "./recorder.js";
interface Guards { /** The one he chose. */ program(chosen: unknown): Promise<Program>; limits(): Promise<{ blocked: string[]; allowed: string[] }>; /** Throws unless it is his click. */ user(info: CallInfo, args: any): unknown; /** Throws unless it is a page of PKM. */ page(info: CallInfo): void; possible(): boolean; /** What the Agent could not do and he may show, and the lesson that runs. */ lesson(): Promise<Record<string, unknown>>; show(a: { app: string; ids: string[]; lang: Tongue }): Promise<void>; now(lang: Tongue): Promise<void>; later(app: string, ids: string[]): Promise<void>; over(): Promise<void>; /** PKM does it once more (index.ts of the plugin). */ again(a: { id: string; first: string; only?: string; values: Record<string, string>; lang: Tongue }): Promise<void> }

export function showMethods(showing: Showing, host: ShowHost, guards: Guards) {
  const ctx = () => host.ctx(), tongue = (a: any): Tongue => /^zh/i.test(String(a?.lang ?? "")) ? "zh" : "en";
  const his = (work: (a: any) => unknown) => async (args: any, _c: PluginContext, info: CallInfo) => { guards.user(info, args); return work(args ?? {}); };
  const page = (work: (a: any) => unknown) => async (args: any, _c: PluginContext, info: CallInfo) => { guards.page(info); return work(args ?? {}); };
  /** After each change the page gets the whole again. */
  const seen = (a: any) => showing.view(a.id, tongue(a)), change = (work: (a: any) => unknown) => his(a => { work(a); return seen(a); });
  return {
    state: page(async () => ({ possible: guards.possible(), ...showing.status(), asked: showing.asks(), ...await guards.lesson() })),
    talk: his(a => showing.talk(a.use)), there: his(a => showing.there(a.yes)), "mic.test": his(async a => { await showing.tries({ lang: a.lang, name: a.name }); return {}; }), "mic.tested": his(async () => { await showing.tried(); return {}; }), "mic.settings": his(async a => { await showing.settings(a.page); return {}; }),
    windows: his(() => showing.windows()), open: his(async a => { const p = await guards.program(a.program); return showing.open({ entry: p.id, exe: p.exe, name: p.name, ...await guards.limits() }); }),
    start: his(a => showing.start(a)), pause: his(() => showing.pause()), resume: his(() => showing.resume()), undo: his(() => showing.undo()), stop: his(() => showing.stop()), mic: his(a => showing.mic(a.on)),
    list: page(() => ({ recordings: showing.list() })), get: page(seen),
    picture: page(a => { const b = showing.picture(a.id, a.step); return b ? { data: b.toString("base64"), mime: "image/jpeg" } : null; }),
    rename: change(a => showing.rename(a.id, a.title)), step: change(a => showing.step(a.id, a.step, a)), note: change(a => showing.note(a.id, a.note, a)), cut: change(a => showing.cutAt(a.id, a.step, a.on)), part: change(a => showing.part(a.id, a.first, a)),
    caution: change(a => showing.caution(a.id, a.note, a)), input: change(a => showing.input(a.id, a.was, a)), skip: change(a => showing.skip(a.id, a.question)), delete: his(a => showing.delete(a.id)),
    preview: page(a => preview(ctx(), showing, a.id, a.first, tongue(a))),
    keep: his(async a => { const { kept } = await keep(ctx(), showing, a.id, a.first, { lang: tongue(a), replace: a.replace, area: a.area }); return { kept, recording: seen(a) }; }),
    /** PKM does this function once more, with these values. */
    again: his(async a => {
      const r = showing.get(a.id), p = r.parts.find(x => x.first === a.first), values: Record<string, string> = {};
      if (!p) throw Object.assign(new Error("no such function"), { code: "NOT_FOUND" });
      for (const x of r.params) if (!x.secret && typeof a.values?.[x.key] === "string" && a.values[x.key].trim()) values[x.key] = a.values[x.key].slice(0, 2000);
      const only = p.steps.includes(a.only) ? String(a.only) : undefined, no = only ? null : cannot(r, p);
      if (no) showing.triedIs(a.id, p.first, { state: "differs", at: Date.now(), step: no.step, why: JSON.stringify(no.reason satisfies Reason) });
      else await guards.again({ id: a.id, first: p.first, ...(only ? { only } : {}), values, lang: tongue(a) });
      return seen(a);
    }),
    "undo.is": change(a => showing.undoIs(a.id, a.first, a.text)),
    copy: page(a => ({ text: showing.copy(a.id, tongue(a), { plugin: host.version, node: process.version, lang: a.lang }) })),
    /** Those he ticked, one after the other. */
    "left.show": his(async a => { await guards.show({ app: String(a.app ?? ""), ids: (Array.isArray(a.ids) ? a.ids : []).map(String), lang: tongue(a) }); return {}; }),
    "left.later": his(async a => { await guards.later(String(a.app ?? ""), (Array.isArray(a.ids) ? a.ids : []).map(String)); return {}; }),
    "left.now": his(async a => { await guards.now(tongue(a)); return {}; }),
    "left.over": his(async () => { await guards.over(); return {}; }),
    "asked.drop": his(a => { showing.answered(a.asked); return {}; }),
    /** For Voice: whether he turned the microphone on here, and what stands in the window he works in. */
    listening: async (_a: any, _c: PluginContext, info: CallInfo) => { if (info.caller !== "pkm.voice") throw new Error("only PKM's Voice asks this"); return { on: showing.hears(), asked: showing.clicked(), names: showing.names() }; },
  };
}
export { manualOf, programName, proved } from "./manual.js";
export { again, type Hands } from "./again.js";
