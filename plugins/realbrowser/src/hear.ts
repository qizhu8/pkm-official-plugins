/**
 * What the user says while he records his steps (record.ts), written down on his own computers: the sound of the microphone of the browser he works in goes to
 * PKM's plugin Voice (`pkm.speech` › `transcribe`), sentences come back. Only from his click on the microphone to the next one, or to a pause; off until then.
 * The sound is in memory only, on its way; no file, no event and no log has it, nor the words.
 */
import type { PluginContext } from "@pkm/sdk";
import { AsyncResource } from "node:async_hooks";

/** Why it does not listen. `none`: Voice is not installed; `setup`: it has no model that listens; `old`: this version of Voice does not do it for a recording. */
export type Deaf = "none" | "setup" | "old" | "denied" | "no-microphone" | "window" | "failed" | "gone";
/** His words of both languages, as Voice says them. */
export interface Both { en: string; "zh-hans": string }
/** Another computer of his could listen, after his yes. */
export interface Offer { id: string; name: string; text: Both; lines: Both[] }
/** Where he is heard, when he chose another computer of his. */
export interface Place { at: "here" | "server" | "nowhere"; name: string; lines: Both[]; ms?: number }
export interface Heard { from: number; to: number; text: string; /** The words before Voice put names of the page right, and which. */ heard?: string; fixed?: unknown }
export interface Microphone { /** Sound in pieces of a tenth of a second; "on", or why not. `name`: the one he chose. */ open(sound: (pcm: Buffer) => void, name?: string): Promise<string>; /** While it is on. */ all?(): Promise<{ names: string[]; now: string }>; close(): Promise<void> }

const PIECE_MS = 100, WARM_MS = 6000, LAST_MS = 9000;
/** The sound is not of a call that began it: it goes on until he ends it. */
const apart = new AsyncResource("pkm.realbrowser.hear");

/** Whether Voice is there and can listen. */
export async function whyDeaf(ctx: PluginContext): Promise<{ why: Deaf; offer?: Offer } | null> {
  try { const s = await ctx.call<{ transcribe?: boolean; offer?: Offer; listensOn?: { at: string } }>("pkm.speech", "status", {}, { deadlineMs: 8000 }); return s.transcribe ? null : s.listensOn?.at === "server" ? { why: "gone" } : { why: "setup", ...(s.offer?.id && s.offer.text ? { offer: s.offer } : {}) }; }
  catch (error) { const why = (text: string): Deaf => /no enabled plugin provides|not enabled|unavailable/i.test(text) ? "none" : "failed"; return { why: why((error as Error).message) }; }
}
/** His yes to an offer: from now on that computer listens. */
export const listenAt = (ctx: PluginContext, o: Offer) => apart.runInAsyncScope(() => ctx.call("pkm.speech", "listenAt", { at: "server", id: o.id }, { deadlineMs: 20_000 }));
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
  /** What was heard from `from` on was at another time. */
  move(from: number, by: number) { for (const p of this.parts) if (p.from >= from) { p.from += by; p.to += by; } }
  /** The first part after `at` that is no single knock. */
  next(at: number) { return this.parts.find(p => p.from >= at - 50 && p.to - p.from >= 2 * PIECE_MS) ?? null; }
}

/**
 * When each piece of sound was made: by the sound's own count, not by when it came. A piece may come late (the computer stood still for a while, then
 * all of them come together), never early, so the earliest one says how the count lies in time. Only when they stay late were some lost on the way.
 * `moved`: the pieces from `piece` on were made that much later (or earlier) than it was said.
 */
export class SoundClock {
  private begun: number | null = null;
  private n = 0;
  private late: { piece: number; least: number } | null = null;
  constructor(private readonly moved: (from: number, by: number) => void) {}
  /** The time of the next piece, which came `now`. */
  next(now: number): number {
    const behind = now - PIECE_MS - (this.begun ??= now - PIECE_MS) - this.n * PIECE_MS;
    if (behind < 0) { this.set(0, behind); this.late = null; }
    else if (behind <= 1500) this.late = null;
    else {
      this.late ??= { piece: this.n, least: behind };
      this.late.least = Math.min(this.late.least, behind);
      if (this.n - this.late.piece >= 30) { this.set(this.late.piece, this.late.least); this.late = null; }
    }
    return this.begun! + this.n++ * PIECE_MS;
  }
  /** Of all pieces since the last loss, or from `piece` on. */
  private from = 0;
  private set(piece: number, by: number) {
    const first = Math.max(this.from, piece);
    this.moved(this.begun! + first * PIECE_MS, by);
    this.begun! += by;
    if (by > 0) this.from = piece;
  }
}

const notOn = (said: string): Deaf => /NotAllowed|Security/.test(said) ? "denied" : /NotFound|NotReadable|Overconstrained/.test(said) ? "no-microphone" : said === "window" ? "window" : "failed";

/** The test of his microphone: the one that is used beside the recording, on the same way. Voice says which link is broken. */
export class Trying {
  state: "saying" | "over" = "saying";
  say: Both | null = null; words = ""; level = 0; soon = 0;
  place: Place | null = null;
  result: { ok: boolean; text?: Both; deaf?: Deaf; broken?: string } | null = null;
  offer: Offer | null = null;
  microphones = { names: [] as string[], now: "" };
  /** The page of the microphone is gone: the next one can open. */
  closed: Promise<unknown> = Promise.resolve();
  private stop: () => void = () => undefined;
  private ended = false;
  constructor(private readonly ctx: PluginContext, private readonly microphone: Microphone, private readonly name: string, private readonly changed: () => void) {}
  private over(result: Trying["result"]) { if (this.ended) return; this.ended = true; this.state = "over"; this.level = 0; this.result = result; this.stop(); this.closed = this.microphone.close().catch(() => undefined); void this.closed.then(this.changed); }
  async start(): Promise<void> {
    const no = await whyDeaf(this.ctx);
    if (this.ended) return;
    if (no) { this.offer = no.offer ?? null; return this.over({ ok: false, deaf: no.why }); }
    const d = apart.runInAsyncScope(() => this.ctx.callDuplex("pkm.speech", "try", {}, { priority: "interactive" } as never));
    this.stop = () => { d.end(); setTimeout(() => (d.output as { cancel?: () => void }).cancel?.(), 2000).unref?.(); };
    void (async () => {
      let rest = "";
      for await (const chunk of d.output as AsyncIterable<Uint8Array>) { rest += Buffer.from(chunk).toString("utf8"); const lines = rest.split("\n"); rest = lines.pop()!; for (const l of lines) if (l) this.event(JSON.parse(l)); }
      await (d.output as { result?: Promise<unknown> }).result;
      this.over({ ok: false, deaf: "failed" });
    })().catch(error => this.over({ ok: false, deaf: /no method|not (?:found|provided)|unknown method/i.test((error as Error).message) ? "old" : deafOf(error) }));
    const said = await this.microphone.open(pcm => { if (!this.ended) void d.write(new Uint8Array(pcm)).catch(() => undefined); }, this.name).catch(() => "failed");
    if (said !== "on") return this.over({ ok: false, deaf: notOn(said) });
    if (this.ended) return void this.microphone.close().catch(() => undefined);
    this.microphones = await this.microphone.all?.().catch(() => null) ?? this.microphones;
    this.changed();
  }
  private event(e: { ev: string; ms?: number; text?: unknown; level?: number; at?: string; name?: string; ok?: boolean; broken?: string }) {
    if (this.ended) return;
    if (e.ev === "say") this.say = e.text as Both; else if (e.ev === "preparing" || e.ev === "prepared") this.soon = e.ev === "prepared" ? 0 : Math.round(Number(e.ms) / 1000) || 0; else if (e.ev === "level") this.level = Number(e.level) || 0; else if (e.ev === "partial") this.words = String(e.text ?? "");
    else if (e.ev === "where") this.place = e.at === "here" && !e.name ? null : e as unknown as Place;
    else if (e.ev === "verdict") return this.over({ ok: e.ok === true, text: e.text as Both, ...(e.broken ? { broken: e.broken } : {}) });
    this.changed();
  }
  end() { this.over(null); }
}

/** One time of listening: from the microphone going on to its going off. */
export class Talk {
  state: "starting" | "on" | "over" = "starting";
  /** The sentence that is being said, as far as it is understood. */
  words = "";
  /** Nobody listens here, but another computer of his would. */
  offer: Offer | null = null;
  place: Place | null = null;
  /** No sound comes from the microphone: why, for the bar. */
  silent: Both | null = null;
  /** The other computer still loads its models: seconds. */
  soon = 0;
  readonly voiced = new Voiced();
  private readonly clock = new SoundClock((from, by) => this.voiced.move(from, by));
  private lastTo = 0;
  private ended: number | null = null;
  private asr: ReturnType<PluginContext["callDuplex"]> | null = null;
  private reading: Promise<void> = Promise.resolve();
  /** All is understood that was said. */
  done: Promise<void> = Promise.resolve();
  constructor(private readonly ctx: PluginContext, private readonly microphone: Microphone, private readonly on: { heard(h: Heard): void; changed(): void; deaf(why: Deaf): void }, private readonly name = "") {}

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
    const said = await this.microphone.open(pcm => this.sound(pcm), this.name).catch(() => "failed");
    if (said !== "on") return this.fail(notOn(said));
    if (this.ended !== null) return void this.microphone.close().catch(() => undefined);
    this.state = "on";
    this.on.changed();
  }
  private fail(why: Deaf) { if (this.state === "over") return; this.off(); this.on.deaf(why); }

  private sound(pcm: Buffer) {
    if (this.ended !== null) return;
    this.voiced.add(pcm, this.clock.next(Date.now()));
    void this.asr?.write(new Uint8Array(pcm)).catch(() => undefined);
  }
  private event(e: { ev: string; ms?: number; at?: string; name?: string; text?: string; audioMs?: number; pauseMs?: number; asrMs?: number; heard?: string; fixed?: unknown }) {
    if (e.ev === "gone") return this.ended === null ? this.fail("failed") : undefined;
    if (e.ev === "where") { this.place = e.at === "here" && !e.name ? null : e as unknown as Place; this.on.changed(); return; }
    if (e.ev === "preparing" || e.ev === "prepared") { this.soon = e.ev === "prepared" ? 0 : Math.round(Number(e.ms) / 1000) || 0; this.on.changed(); return; }
    if (e.ev === "silent") { this.silent = e.text as unknown as Both; this.on.changed(); return; }
    this.silent = null;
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
