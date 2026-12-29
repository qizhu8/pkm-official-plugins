/**
 * One voice call: the page (microphone and loudspeaker) on one side, a Chat or a room on the other, the conversation
 * (`core/conversation.ts`) between them. Sound is only passed on: from the page to the recognizer, from the voice to the
 * page. Nothing of it is kept.
 *
 * A meeting (step 4) needs another page and another ear only: `heard` takes words from anywhere.
 */
import { type Lang, NO_SPACES, voiceLanguage } from "./core/language.js";
import { Conversation, type ConversationEvent, type ConversationOptions, type Mouth } from "./core/conversation.js";
import type { Ear, EarEvent } from "./engine/client.js";
import type { Callee, Usage } from "./minds.js";
import { NoVoice } from "./voices.js";

export type Mode = "hold" | "free";
export interface CallPage { send(message: object, bytes?: Uint8Array): void }
/** How the call listens and speaks. `ear` gives the recognizer in use now, null when none is set up (then the user types). */
export interface CallTools {
  ear(): { start(): Promise<void>; listen(on: (event: EarEvent) => void, mode: Mode): Ear } | null;
  voice: { speak(text: string, lang: Lang, group: string, on: (pcm: Buffer, rate: number) => void): Promise<unknown>; hush(group: string): void; ready(): Promise<boolean>; /** The user begins to talk: a voice that sleeps wakes up now. */ warm?(): void };
}
/** One answer, in ms from the end of the user's speech. Parts: `pause` (until PKM is sure that it was the end), `read` (recognizer), `model` (Chat and model, first words), `sentence` (the first sentence is complete), `voice` (its sound is made), `play` (it is heard). */
export interface Timing { pause: number; read: number; model?: number; sentence?: number; voice?: number; play?: number; total?: number; /** The holding sentence was heard before. */ held?: boolean; typed?: boolean }
export type CallState = "listening" | "hearing" | "thinking" | "speaking";

/** Before something is posted to a room without a button: time to take it back. */
const TAKE_BACK_MS = 1500;
const RESTARTS = 2;

export class Call {
  readonly began = Date.now();
  readonly timings: Timing[] = [];
  readonly talk: Conversation;
  usage: Usage | null = null;
  ended = false;
  mode: Mode = "hold";
  muted = false;
  private page: CallPage | null = null;
  private ear: Ear | null = null;
  private earId = 0;
  private restarts = 0;
  private hearing = false;
  private busy = false;
  private tools: string[] = [];
  private shown = "";
  private epoch = 0;
  private making: Promise<unknown> = Promise.resolve();
  private aloud = false;
  private pending: { text: string; timer: NodeJS.Timeout } | null = null;
  private timing: (Timing & { from: number; said?: string }) | null = null;

  constructor(readonly callee: Callee, private readonly with_: CallTools, private readonly options: ConversationOptions & { takeBackMs?: number; onEnd?(): void; /** An answer is over: what it used and how full the model is changed. */ onAnswer?(): void; log?(line: string): void } = {}) {
    const mouth: Mouth = { say: (id, text, line, lang) => this.say(id, text, line, lang), quiet: () => this.quiet() };
    this.talk = new Conversation(callee, mouth, e => this.event(e), options);
    callee.heard?.((who, text, asked) => { this.talk.incoming(who, text, asked); if (asked) this.talk.answered(); this.state(); });
  }
  get listens() { return this.ear !== null; }
  get seconds() { return Math.round((Date.now() - this.began) / 1000); }

  /** The page is there (again): it gets everything that was said. */
  attach(page: CallPage) { this.page = page; page.send({ t: "call", lines: this.talk.lines, mode: this.mode, muted: this.muted, seconds: this.seconds, usage: this.usage, ear: !!this.ear, name: this.callee.name, link: this.callee.link, kind: this.callee.kind, waits: this.waits }); this.shown = ""; this.state(); }
  /** The page is gone: nobody can hear it. */
  detach(page: CallPage) { if (this.page !== page) return; this.page = null; this.talk.silence(); this.ear?.drop(); this.hearing = false; }

  async start(mode: Mode): Promise<void> {
    this.mode = mode;
    if (this.with_.ear()) try { await this.openEar(); } catch (error) { this.problem((error as Error).message, "ear"); }
  }
  private async openEar() {
    const id = ++this.earId, ear = this.with_.ear();
    if (!ear) return;
    await ear.start();
    if (this.ended || id !== this.earId) return;
    this.ear = ear.listen(e => { if (id === this.earId) this.hears(e); }, this.mode);
  }

  /** Another model was chosen, or the one in use was removed: the call goes on with what is there now. */
  async renew(): Promise<void> {
    if (this.ended) return;
    const old = this.ear;
    this.ear = null; this.earId++; this.restarts = 0;
    if (this.hearing) { this.hearing = false; this.talk.heard(""); }
    old?.close();
    try { await this.openEar(); } catch (error) { this.problem((error as Error).message, "ear"); }
    if (this.ended) return;
    this.send({ t: "ear", on: !!this.ear }); this.send({ t: "voice", on: await this.with_.voice.ready() });
    this.state();
  }

  // ---- from the page ----------------------------------------------------------------------------------------------
  sound(pcm: Uint8Array) { if (!this.muted && !this.ended) this.ear?.push(pcm); }
  setMode(mode: Mode) { if (mode === this.mode) return; this.takeBack(); this.mode = mode; this.hearing = false; this.ear?.mode(mode); this.state(); }
  setMuted(on: boolean) { this.muted = on; if (on) { this.ear?.drop(); if (this.hearing) { this.hearing = false; this.talk.heard(""); } } this.state(); }
  hold(down: boolean) { if (!this.muted) this.ear?.hold(down); }
  typed(text: string) { const words = text.trim().slice(0, 8000); if (!words) return; this.takeBack(); this.with_.voice.warm?.(); this.timing = { from: performance.now(), pause: 0, read: 0, typed: true }; this.talk.listenUp(); this.talk.heard(words, false); this.state(); }
  /** The first sound of this sentence is heard in `inMs`. */
  playing(id: string, inMs: number) {
    const t = this.timing;
    if (!t || t.play !== undefined || t.total !== undefined) return;
    if (id !== t.said) { if (t.said === undefined) t.held = true; return; }
    t.total = Math.round(performance.now() - t.from + inMs);
    t.play = t.total - t.pause - t.read - (t.model ?? 0) - (t.sentence ?? 0) - (t.voice ?? 0);
    const { from: _from, said: _said, ...timing } = t;
    this.timings.push(timing);
    if (this.timings.length > 200) this.timings.shift();
    this.timing = null;
    this.send({ t: "timing", timing });
  }
  played(id: string) { this.talk.played(id); this.listenLoudly(); this.state(); }
  /** Stop speaking; the rest of the answer stays on the screen. */
  hush() { this.talk.listenUp(); this.talk.heard("stop"); this.state(); }
  takeBack() { if (!this.pending) return; clearTimeout(this.pending.timer); this.pending = null; this.send({ t: "pending", text: null }); }

  // ---- what is heard ------------------------------------------------------------------------------------------------
  private hears(e: EarEvent) {
    if (this.ended) return;
    if (e.ev === "gone") return void this.again();
    if (e.ev === "start") {
      this.hearing = true;
      this.with_.voice.warm?.();
      if (this.pending) clearTimeout(this.pending.timer);
      this.talk.listenUp(); this.state();
    } else if (e.ev === "partial") { this.with_.voice.warm?.(); this.send({ t: "partial", text: join(this.pending?.text, e.text) }); }
    else {
      this.hearing = false;
      this.with_.voice.warm?.();
      this.send({ t: "partial", text: "" });
      const from = performance.now() - e.asrMs - e.pauseMs;
      if (e.text.trim() || !this.pending) this.timing = { from, pause: e.pauseMs, read: e.asrMs };
      // Without a button anybody in the room may have said it: what is posted for the user is shown first, and can be taken back.
      if (this.callee.kind === "room" && this.mode === "free" && (e.text.trim() || this.pending)) {
        const text = join(this.pending?.text, e.text), ms = this.options.takeBackMs ?? TAKE_BACK_MS;
        this.pending = { text, timer: setTimeout(() => { this.pending = null; this.send({ t: "pending", text: null }); this.heard(text); }, ms) };
        this.send({ t: "pending", text, ms });
      } else this.heard(e.text, e.lang);
      this.state();
    }
  }
  /** Words from anywhere. */
  heard(text: string, lang?: Lang) { if (!this.ended) { this.talk.heard(text, true, lang); this.state(); } }
  private async again() {
    this.ear = null; this.hearing = false;
    if (this.restarts++ < RESTARTS) try { await this.openEar(); return this.state(); } catch { /* told below */ }
    this.problem("Listening stopped.", "ear");
    this.send({ t: "ear", on: false });
    this.state();
  }

  // ---- what is said -------------------------------------------------------------------------------------------------
  private say(id: string, text: string, line: string, context: Lang) {
    const epoch = this.epoch, group = `call-${this.began}-${epoch}`, began = performance.now(), t = this.timing;
    // The first sentence of the answer itself, not the holding one.
    if (t && t.said === undefined && this.talk.marks.sentence === undefined && this.talk.marks.text !== undefined) {
      t.said = id;
      t.model = Math.round(this.talk.marks.text - t.from - t.pause - t.read);
      t.sentence = Math.round(began - this.talk.marks.text);
    }
    this.send({ t: "say", id, line, text });
    this.making = this.making.then(async () => {
      if (epoch !== this.epoch || this.ended) return;
      let first = true;
      const sound = (pcm: Buffer, rate: number) => {
        if (epoch !== this.epoch) return;
        if (first) { first = false; if (t && t.said === id) t.voice = Math.round(performance.now() - began); if (!this.aloud) { this.aloud = true; this.ear?.speaking(true); } }
        this.send({ t: "sound", id, rate }, pcm);
      };
      try { await this.with_.voice.speak(text, voiceLanguage(text, context), group, sound); } catch (error) { if (epoch === this.epoch) this.problem((error as Error).message, error instanceof NoVoice ? "no-voice" : "voice", error instanceof NoVoice ? error.lang : undefined); }
      if (epoch === this.epoch) this.send({ t: "said", id });
    });
    this.state();
  }
  private quiet() {
    this.with_.voice.hush(`call-${this.began}-${this.epoch}`);
    this.epoch++;
    this.listenLoudly(true);
    this.send({ t: "quiet" });
  }
  /** While PKM speaks, a voice must last a little longer to count as talking over it. */
  private listenLoudly(now = false) { if (this.aloud && (now || !this.talk.speaking)) { this.aloud = false; this.ear?.speaking(false); } }

  // ---- to the page --------------------------------------------------------------------------------------------------
  private waits = false;
  private event(e: ConversationEvent) {
    if (e.type === "line") this.send({ t: "line", line: e.line });
    else if (e.type === "needs-you") { this.waits = true; this.send({ t: "needs-you", on: true }); }
    else if (e.type === "problem") this.problem(e.text, e.reason ?? "chat");
    else {
      this.busy = e.on; this.tools = e.tools ?? [];
      if (this.waits) { this.waits = false; this.send({ t: "needs-you", on: false }); }
      if (!e.on) this.options.onAnswer?.();
      if (!e.on) void this.callee.usage().then(u => { if (u && !this.ended) { this.usage = u; this.send({ t: "usage", ...u }); } }, () => undefined);
      this.state();
    }
  }
  private toldVoice = false;
  /** The chosen voice cannot speak now and the other one does: said once in a call. */
  otherVoice() { if (this.toldVoice) return; this.toldVoice = true; this.send({ t: "problem", reason: "other-voice" }); }
  /** The page has a sentence for each `reason`; what exactly went wrong is for the log. */
  private problem(text: string, reason: string, lang?: Lang) { this.options.log?.(`${reason}: ${text.slice(0, 400)}`); this.send({ t: "problem", reason, ...(lang ? { lang } : {}) }); }
  get now(): CallState { return this.hearing ? "hearing" : this.talk.speaking ? "speaking" : this.busy ? "thinking" : "listening"; }
  private state() {
    const next = JSON.stringify({ t: "state", state: this.now, ...(this.now === "thinking" && this.tools.length ? { tools: this.tools.slice(0, 4) } : {}) });
    if (next !== this.shown) { this.shown = next; this.send(JSON.parse(next)); }
  }
  private send(message: object, bytes?: Uint8Array) { this.page?.send(message, bytes); }

  async end(): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    this.takeBack();
    this.talk.end(); this.ear?.close(); this.ear = null; this.earId++;
    this.usage = await this.callee.usage().catch(() => null) ?? this.usage;
    this.callee.close();
    this.send({ t: "ended", seconds: this.seconds, usage: this.usage });
    this.options.onEnd?.();
  }
}
const join = (a: string | undefined, b: string) => !a ? b : !b.trim() ? a : NO_SPACES.test(a.slice(-1)) ? a + b.trim() : `${a} ${b.trim()}`;

/** p50 and p90 of each part, for the page and the measurement. */
export function delays(timings: Timing[]): Record<string, { p50: number; p90: number }> {
  const out: Record<string, { p50: number; p90: number }> = {}, spoken = timings.filter(t => !t.typed);
  for (const key of ["pause", "read", "model", "sentence", "voice", "play", "total"] as const) {
    const v = spoken.map(t => t[key]).filter((x): x is number => typeof x === "number").sort((a, b) => a - b);
    if (v.length) out[key] = { p50: v[Math.floor((v.length - 1) * 0.5)], p90: v[Math.ceil((v.length - 1) * 0.9)] };
  }
  return out;
}
