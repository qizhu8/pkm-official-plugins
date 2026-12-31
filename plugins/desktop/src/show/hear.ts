/**
 * What he says while he shows a job, and to which step it belongs. From here to the end copied from Real Browser (src/recordmodel.ts,
 * src/hear.ts, 6139af1): each plugin is built and shipped alone. When both move to one shared folder of the repository, this file goes.
 */
import type { PluginContext } from "@pkm/sdk";
import { AsyncResource } from "node:async_hooks";
import type { Step } from "./steps.js";

/** A sentence said meanwhile. `step`: the one it stands nearest to, or the one the user chose (`chosen`; null: to none). */
export interface Note { id: string; from: number; to: number; text: string; step?: string; chosen?: true; fixed?: Fixed[]; own?: true }
export interface Fixed { was: string; now: string; at: number }
export const NEAR_MS = 3000;

/** The step a sentence stands nearest to: begun at most three seconds before it, or after it. */
export function stepAt(steps: Step[], at: number, near = NEAR_MS): Step | null {
  let best: Step | null = null, least = Infinity;
  for (const s of steps) { const d = at < s.from ? s.from - at : at > s.to ? at - s.to : 0; if (d <= near && d < least) { best = s; least = d; } }
  return best;
}
/**
 * The step he was at when he said this: the one he was just doing, else the next one he did while he spoke or right after; else what he said was about the one
 * before; else what he explains comes first, and the step after it.
 */
export function stepOf(steps: Step[], n: { from: number; to: number }): Step | null {
  const during = steps.find(s => s.from <= n.from && s.to > n.from), next = steps.find(s => s.from > n.from), before = steps.findLast(s => s.to <= n.from);
  if (during) return during;
  if (next && next.from <= n.to + 1500) return next;
  if (before && n.from - before.to <= NEAR_MS) return before;
  if (next && next.from - n.to <= 10_000) return next;
  return before && n.from - before.to <= 30_000 ? before : null;
}
/** Where the words stand that were put right. Only when these changes, and no others, make `text` out of what was heard. */
export function fixedIn(text: string, heard: unknown, fixed: unknown): Fixed[] {
  if (typeof heard !== "string" || !Array.isArray(fixed) || fixed.length > 20) return [];
  const out: Fixed[] = [];
  let made = "", from = 0;
  for (const { was, now } of fixed as Array<{ was?: unknown; now?: unknown }>) {
    const at = typeof was === "string" && was && typeof now === "string" && now ? heard.indexOf(was, from) : -1;
    if (at < 0) return [];
    made += heard.slice(from, at);
    out.push({ was: String(was), now: String(now), at: made.length });
    made += now; from = at + String(was).length;
  }
  return made + heard.slice(from) === text ? out : [];
}
/** Put right once more: what was marked before stands somewhere else now. */
export function fixedAgain(n: Note, text: string, fixed: unknown): boolean {
  const more = fixedIn(text, n.text, fixed);
  if (!more.length) return false;
  let longer = 0;
  const at = more.map(m => { const was = m.at - longer; longer += m.now.length - m.was.length; return was; });
  const moved = (n.fixed ?? []).filter(f => !more.some((m, i) => at[i] < f.at + f.now.length && f.at < at[i] + m.was.length)).map(f => ({ ...f, at: f.at + more.reduce((sum, m, i) => sum + (at[i] < f.at ? m.now.length - m.was.length : 0), 0) }));
  n.text = text; n.fixed = [...moved, ...more].sort((a, b) => a.at - b.at);
  return true;
}
/** Each sentence to its step; what the user chose stays. */
export function join(notes: Note[], steps: Step[]): void {
  for (const n of notes) {
    if (n.chosen) { if (n.step && !steps.some(s => s.id === n.step)) delete n.step; continue; }
    const s = stepOf(steps, n);
    if (s) n.step = s.id; else delete n.step;
  }
}

// ---- listening ----

/** Why it does not listen. `none`: Voice is not installed; `setup`: it has no model that listens; `old`: this version of Voice does not do it for a recording. */
export type Deaf = "none" | "setup" | "old" | "denied" | "no-microphone" | "window" | "failed" | "gone";
/** His words of both languages, as Voice says them. */
export interface Both { en: string; "zh-hans": string }
/** Another computer of his could listen, after his yes. */
export interface Offer { id: string; name: string; text: Both; lines: Both[] }
/** Where he is heard, when he chose another computer of his. */
export interface Place { at: "here" | "server" | "nowhere"; name: string; lines: Both[]; ms?: number }
export interface Heard { from: number; to: number; text: string; /** The words before Voice put names of the page right, and which. */ heard?: string; fixed?: unknown }
export interface Microphone { /** Sound in pieces of a tenth of a second; "on", or why not. */ open(sound: (pcm: Buffer) => void): Promise<string>; close(): Promise<void> }

const PIECE_MS = 100, WARM_MS = 6000, LAST_MS = 9000;
/** The sound is not of a call that began it: it goes on until he ends it. */
const apart = new AsyncResource("pkm.desktop.hear");

/** Whether Voice is there and can listen. */
export async function whyDeaf(ctx: PluginContext): Promise<{ why: Deaf; offer?: Offer } | null> {
  const s = await voice(ctx);
  return s.transcribe ? null : { why: s.why ?? "setup", ...(s.offer ? { offer: s.offer } : {}) };
}
/** What Voice says of itself: whether it listens now, where, and which other computer of his would. */
export async function voice(ctx: PluginContext): Promise<{ transcribe: boolean; why?: Deaf; offer?: Offer; on?: string }> {
  try {
    const s = await ctx.call<{ transcribe?: boolean; offer?: Offer; listensOn?: { at: string; name?: string } }>("pkm.speech", "status", {}, { deadlineMs: 8000 });
    return { transcribe: !!s.transcribe, ...(s.transcribe ? {} : s.listensOn?.at === "server" ? { why: "gone" as const } : s.offer?.id && s.offer.text ? { offer: s.offer } : {}), ...(s.listensOn?.at === "server" && s.listensOn.name ? { on: s.listensOn.name } : {}) };
  } catch (error) { return { transcribe: false, why: /no enabled plugin provides|not enabled|unavailable/i.test((error as Error).message) ? "none" : "failed" }; }
}
/** His yes to an offer: from now on that computer listens. */
export const listenAt = (ctx: PluginContext, o: Offer) => apart.runInAsyncScope(() => ctx.call("pkm.speech", "listenAt", { at: "server", id: o.id }, { deadlineMs: 20_000 }));
/** He is about to talk: the first sentence need not wait for the models. An older Voice does not know it. */
export const warm = (ctx: PluginContext) => void ctx.call("pkm.speech", "warm", {}, { deadlineMs: 8000 }).catch(() => undefined);

export interface Tested { state: "starting" | "says" | "over"; say: string; level: number; words: string; device: string; /** Those he can choose from. */ all: string[]; /** Seconds until he may talk. */ wait?: number; /** The computer that listens, when it is another one. */ on?: string; verdict?: { ok: boolean; text: string; broken?: string }; /** This Voice has no test. */ none?: true }
/** The test before he talks: the very microphone and the very way that are used afterwards. Its sound is not kept. */
export class Test {
  readonly is: Tested = { state: "starting", say: "", level: 0, words: "", device: "", all: [] };
  private duplex: ReturnType<PluginContext["callDuplex"]> | null = null;
  constructor(private readonly ctx: PluginContext, private readonly zh: boolean, private readonly microphone: Microphone & { device(): string; all(): string[] }, /** `often`: only its loudness, ten times a second. */ private readonly changed: (often?: boolean) => void) {}
  async run(): Promise<Tested> {
    const both = (t: unknown) => typeof t === "string" ? t : (t as Both | undefined)?.[this.zh ? "zh-hans" : "en"] ?? "", { is } = this, voiced = new Voiced();
    try {
      const d = this.duplex = apart.runInAsyncScope(() => this.ctx.callDuplex("pkm.speech", "try", {}, { priority: "interactive" } as never));
      const reading = (async () => {
        let rest = "";
        for await (const chunk of d.output as AsyncIterable<Uint8Array>) {
          rest += Buffer.from(chunk).toString("utf8"); const lines = rest.split("\n"); rest = lines.pop()!;
          for (const l of lines) if (l) {
            const e = JSON.parse(l) as { ev: string; text?: unknown; at?: string; name?: string; ms?: number; ok?: boolean; broken?: string };
            if (e.ev === "say") { is.say = both(e.text); is.state = "says"; } else if (e.ev === "where") { if (e.at === "server" && e.name) is.on = e.name; } else if (e.ev === "preparing") is.wait = Math.ceil((Number(e.ms) || 0) / 1000); else if (e.ev === "prepared") delete is.wait; else if (e.ev === "partial") { delete is.wait; is.words = both(e.text); }
            else if (e.ev === "verdict") { is.verdict = { ok: e.ok === true, text: both(e.text), ...(e.broken ? { broken: e.broken } : {}) }; return; }
            this.changed();
          }
        }
        await (d.output as { result?: Promise<unknown> }).result;
      })();
      reading.catch(() => undefined);
      const said = await this.microphone.open(pcm => { voiced.add(pcm, Date.now()); is.level = voiced.level; void d.write(new Uint8Array(pcm)).catch(() => undefined); this.changed(true); }).catch(e => String((e as Error).message));
      is.device = this.microphone.device(); is.all = this.microphone.all(); this.changed();
      if (said !== "on") is.verdict = { ok: false, broken: "microphone", text: said }; else await reading;
    } catch (error) {
      const e = error as { code?: string; message?: string };
      if (/(no|unknown|no such) (method|operation)|does not implement|unsupported/i.test(`${e.code} ${e.message}`)) is.none = true; else is.verdict ??= { ok: false, text: String(e.message ?? error) };
    } finally { await this.end(); }
    is.state = "over";
    this.changed();
    return is;
  }
  /** Also when he skips it. */
  async end() { const d = this.duplex; this.duplex = null; await this.microphone.close().catch(() => undefined); d?.end(); setTimeout(() => (d?.output as { cancel?: () => void } | undefined)?.cancel?.(), 500).unref?.(); }
}
/** Names of what he did beside a sentence, heard as something that sounds like them, put right by Voice. null: this Voice does not do it, or there is none. */
export const putRight = (ctx: PluginContext, text: string, done: string[], known: string[]) => apart.runInAsyncScope(() => ctx.call<{ text: string; fixed: unknown }>("pkm.speech", "put", { text, done, known }, { deadlineMs: 4000 })).catch(() => null);
const deafOf = (error: unknown): Deaf => { const e = error as { reason?: string; code?: string; message?: string }, text = `${e.reason ?? ""} ${e.code ?? ""} ${e.message ?? ""}`; return /server-gone|does not answer\. It listens/.test(text) ? "gone" : /not-asked|only when the user asked/i.test(text) ? "old" : /needs-setup|not set up/i.test(text) ? "setup" : /no enabled plugin provides/i.test(text) ? "none" : "failed"; };

/** Where in the sound somebody spoke, by its loudness: to know when a sentence began, also when it was understood much later. */
export class Voiced {
  readonly parts: Array<{ from: number; to: number }> = [];
  private floor = 200;
  /** How loud it is, 0 to 1. */ level = 0;
  add(pcm: Buffer, at: number) {
    let sum = 0;
    for (let i = 0; i + 1 < pcm.length; i += 2) sum += pcm.readInt16LE(i) ** 2;
    const loud = Math.sqrt(sum / Math.max(1, pcm.length >> 1));
    this.level = Math.min(1, loud / 6000);
    // What is always there is not speech.
    this.floor = loud < this.floor ? loud * .3 + this.floor * .7 : Math.min(1500, this.floor * 1.01 + .5);
    if (loud < Math.max(120, this.floor * 2.5)) return;
    const last = this.parts.at(-1);
    if (last && at - last.to <= 350) last.to = at + PIECE_MS; else this.parts.push({ from: at, to: at + PIECE_MS });
    if (this.parts.length > 500) this.parts.shift();
  }
  /** The first part after `at` that is no single knock. */
  next(at: number) { return this.parts.find(p => p.from >= at - 50 && p.to - p.from >= 2 * PIECE_MS) ?? null; }
}

/** One time of listening: from the microphone going on to its going off. */
export class Talk {
  state: "starting" | "on" | "over" = "starting";
  /** The sentence that is being said, as far as it is understood. */
  words = "";
  /** Nobody listens here, but another computer of his would. */ offer: Offer | null = null;
  place: Place | null = null;
  /** No sound comes from the microphone: why, for the bar. */ silent: Both | null = null;
  /** The models of the other computer load: so many ms more, then he may talk. */ preparing: number | null = null;
  readonly voiced = new Voiced();
  private begun = 0;
  private pieces = 0;
  private lastTo = 0;
  private ended: number | null = null;
  private asr: ReturnType<PluginContext["callDuplex"]> | null = null;
  private reading: Promise<void> = Promise.resolve();
  /** All is understood that was said. */
  done: Promise<void> = Promise.resolve();
  /** The microphone itself is closed: another one may be opened. */ closed: Promise<void> = Promise.resolve();
  constructor(private readonly ctx: PluginContext, private readonly microphone: Microphone, private readonly on: { heard(h: Heard): void; changed(): void; deaf(why: Deaf): void }) {}

  async start(): Promise<void> {
    const no = await whyDeaf(this.ctx);
    if (no) { this.offer = no.offer ?? null; return this.fail(no.why); }
    if (this.ended !== null) return;
    apart.runInAsyncScope(() => {
      const asr = this.asr = this.ctx.callDuplex("pkm.speech", "transcribe", {}, { priority: "interactive" } as never);
      this.reading = (async () => {
        let rest = "";
        for await (const chunk of asr.output as AsyncIterable<Uint8Array>) { rest += Buffer.from(chunk).toString("utf8"); const lines = rest.split("\n"); rest = lines.pop()!; for (const l of lines) if (l) this.event(JSON.parse(l)); }
        await (asr.output as { result?: Promise<unknown> }).result;
      })().catch(error => { if (this.ended === null) this.fail(deafOf(error)); });
    });
    const said = await this.microphone.open(pcm => this.sound(pcm)).catch(() => "failed");
    if (said !== "on") return this.fail(/NotAllowed|Security|denied/i.test(said) ? "denied" : /NotFound|no-microphone/i.test(said) ? "no-microphone" : said === "window" ? "window" : "failed");
    if (this.ended !== null) return void this.microphone.close().catch(() => undefined);
    this.state = "on";
    this.on.changed();
  }
  /** The microphone ended by itself: it was taken out, or Windows took it away. */
  fails(said: string) { this.fail(/denied/i.test(said) ? "denied" : /no-microphone/i.test(said) ? "no-microphone" : "failed"); }
  private fail(why: Deaf) { if (this.state === "over") return; this.off(); this.on.deaf(why); }

  private sound(pcm: Buffer) {
    if (this.ended !== null) return;
    const now = Date.now();
    // By the sound's own clock, which does not jump when a piece comes late.
    if (!this.begun || Math.abs(this.begun + this.pieces * PIECE_MS - (now - PIECE_MS)) > 1500) this.begun = now - PIECE_MS - this.pieces * PIECE_MS;
    this.voiced.add(pcm, this.begun + this.pieces++ * PIECE_MS);
    void this.asr?.write(new Uint8Array(pcm)).catch(() => undefined);
  }
  private event(e: { ev: string; ms?: number; at?: string; name?: string; text?: string; audioMs?: number; pauseMs?: number; asrMs?: number; heard?: string; fixed?: unknown }) {
    if (e.ev === "gone") return this.ended === null ? this.fail("failed") : undefined;
    if (e.ev === "where") { this.place = e.at === "here" && !e.name ? null : e as unknown as Place; this.on.changed(); return; }
    if (e.ev === "preparing" || e.ev === "prepared") { this.preparing = e.ev === "prepared" ? null : Number(e.ms) || null; this.on.changed(); return; }
    if (e.ev === "silent") { this.silent = e.text as unknown as Both; this.on.changed(); return; }
    this.silent = null; this.preparing = null;
    if (e.ev === "partial") { this.words = String(e.text ?? ""); this.on.changed(); return; }
    if (e.ev !== "final") return;
    this.words = "";
    const line = (t: unknown) => String(t ?? "").replace(/\s+/g, " ").trim(), text = line(e.text), long = Math.max(300, Number(e.audioMs) || 1500);
    // By when it was understood; what the loudness says counts more, because the model needs its time, the first time some seconds.
    let to = Date.now() - (Number(e.asrMs) || 0) - (Number(e.pauseMs) || 0), from = Math.max(this.lastTo, to - long);
    const spoke = this.voiced.next(this.lastTo);
    if (spoke && spoke.from <= from + 1500 && from - spoke.from < WARM_MS + 4000) { from = spoke.from; to = Math.min(to, Math.max(from + 300, from + long)); }
    if (this.ended !== null) { to = Math.min(to, this.ended - 1); from = Math.min(from, to - 1); }
    this.lastTo = to;
    if (text) this.on.heard({ from: Math.round(from), to: Math.round(Math.max(from, to)), text, ...(e.fixed ? { heard: line(e.heard), fixed: e.fixed } : {}) });
    this.on.changed();
  }

  /** The microphone is off at once; what was said before is still written down (`done`). */
  off(at = Date.now()): void {
    if (this.ended !== null) return;
    this.ended = at;
    this.state = "over";
    this.words = "";
    this.closed = this.microphone.close().catch(() => undefined);
    this.done = (async () => {
      await this.closed;
      this.asr?.end();
      await Promise.race([this.reading, new Promise(r => setTimeout(r, LAST_MS).unref?.())]);
      (this.asr?.output as { cancel?: () => void } | undefined)?.cancel?.();
    })();
    this.on.changed();
  }
}

/** Said alone, these are his buttons, not something to write down. */
export function command(text: string): "pause" | "undo" | "drop" | "stop" | null {
  const t = text.toLowerCase().replace(/[\s.,!?。，！？、]+/g, " ").trim();
  if (/^(pkm )?(pause|pause recording)$|^(pkm ?)?(暂停|暂停记录|先暂停)$/.test(t)) return "pause";
  if (/^(pkm )?(undo|undo that|take that back)$|^(pkm ?)?(撤销|撤回|撤销上一步)$/.test(t)) return "undo";
  if (/^(pkm )?(not this one|skip this one)$|^(pkm ?)?(这步不要|这一步不要|这个不要|不要这一步)$/.test(t)) return "drop";
  if (/^(pkm )?(stop recording|end recording)$|^(pkm ?)?(结束记录|停止记录|记录结束)$/.test(t)) return "stop";
  return null;
}
