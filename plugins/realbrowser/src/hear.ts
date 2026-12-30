/**
 * What the user says while he records his steps (record.ts), written down on his own computers: the sound of the microphone of the browser he works in goes to
 * PKM's plugin Voice (`pkm.speech` › `transcribe`), sentences come back. Only from his click on the microphone to the next one, or to a pause; off until then.
 * The sound is in memory only, on its way; no file, no event and no log has it, nor the words.
 */
import type { PluginContext } from "@pkm/sdk";
import { AsyncResource } from "node:async_hooks";

/** Why it does not listen. `none`: Voice is not installed; `setup`: it has no model that listens; `old`: this version of Voice does not do it for a recording. */
export type Deaf = "none" | "setup" | "old" | "denied" | "no-microphone" | "window" | "failed";
export interface Heard { from: number; to: number; text: string; /** The words before Voice put names of the page right, and which. */ heard?: string; fixed?: unknown }
export interface Microphone { /** Sound in pieces of a tenth of a second; "on", or why not. */ open(sound: (pcm: Buffer) => void): Promise<string>; close(): Promise<void> }

const PIECE_MS = 100, WARM_MS = 6000, LAST_MS = 9000;
/** The sound is not of a call that began it: it goes on until he ends it. */
const apart = new AsyncResource("pkm.realbrowser.hear");

/** Whether Voice is there and can listen. */
export async function whyDeaf(ctx: PluginContext): Promise<Deaf | null> {
  try { return (await ctx.call<{ transcribe?: boolean }>("pkm.speech", "status", {}, { deadlineMs: 8000 })).transcribe ? null : "setup"; }
  catch (error) { return /no enabled plugin provides|not enabled|unavailable/i.test((error as Error).message) ? "none" : "failed"; }
}
/** Names of what he did beside a sentence, heard as something that sounds like them, put right by Voice. null: this Voice does not do it, or there is none. */
export const putRight = (ctx: PluginContext, text: string, done: string[], known: string[]) => apart.runInAsyncScope(() => ctx.call<{ text: string; fixed: unknown }>("pkm.speech", "put", { text, done, known }, { deadlineMs: 4000 })).catch(() => null);
const deafOf = (error: unknown): Deaf => { const e = error as { reason?: string; code?: string; message?: string }, text = `${e.reason ?? ""} ${e.code ?? ""} ${e.message ?? ""}`; return /not-asked|only when the user asked/i.test(text) ? "old" : /needs-setup|not set up/i.test(text) ? "setup" : /no enabled plugin provides/i.test(text) ? "none" : "failed"; };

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
  readonly voiced = new Voiced();
  private begun = 0;
  private pieces = 0;
  private lastTo = 0;
  private ended: number | null = null;
  private asr: ReturnType<PluginContext["callDuplex"]> | null = null;
  private reading: Promise<void> = Promise.resolve();
  /** All is understood that was said. */
  done: Promise<void> = Promise.resolve();
  constructor(private readonly ctx: PluginContext, private readonly microphone: Microphone, private readonly on: { heard(h: Heard): void; changed(): void; deaf(why: Deaf): void }) {}

  async start(): Promise<void> {
    const no = await whyDeaf(this.ctx);
    if (no) return this.fail(no);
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
    if (said !== "on") return this.fail(/NotAllowed|Security/.test(said) ? "denied" : /NotFound|NotReadable|Overconstrained/.test(said) ? "no-microphone" : said === "window" ? "window" : "failed");
    if (this.ended !== null) return void this.microphone.close().catch(() => undefined);
    this.state = "on";
    this.on.changed();
  }
  private fail(why: Deaf) { if (this.state === "over") return; this.off(); this.on.deaf(why); }

  private sound(pcm: Buffer) {
    if (this.ended !== null) return;
    const now = Date.now();
    // By the sound's own clock, which does not jump when a piece comes late.
    if (!this.begun || Math.abs(this.begun + this.pieces * PIECE_MS - (now - PIECE_MS)) > 1500) this.begun = now - PIECE_MS - this.pieces * PIECE_MS;
    this.voiced.add(pcm, this.begun + this.pieces++ * PIECE_MS);
    void this.asr?.write(new Uint8Array(pcm)).catch(() => undefined);
  }
  private event(e: { ev: string; text?: string; audioMs?: number; pauseMs?: number; asrMs?: number; heard?: string; fixed?: unknown }) {
    if (e.ev === "gone") return this.ended === null ? this.fail("failed") : undefined;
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
    this.done = (async () => {
      await this.microphone.close().catch(() => undefined);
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
