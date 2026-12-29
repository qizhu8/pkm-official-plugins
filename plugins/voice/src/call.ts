/**
 * One voice call: the page (microphone and loudspeaker) on one side, a Chat or a room on the other, the conversation
 * (`core/conversation.ts`) between them. Sound is only passed on: from the page to the recognizer, from the voice to the
 * page. Nothing of it is kept.
 *
 * A meeting (step 4) needs another page and another ear only: `heard` takes words from anywhere.
 */
import { join, type Lang, voiceLanguage } from "./core/language.js";
import { Conversation, type ConversationEvent, type ConversationOptions, type Mouth } from "./core/conversation.js";
import { goesAfter } from "./core/turns.js";
import type { Ear, EarEvent } from "./engine/client.js";
import { ReadBack, saysDone } from "./core/readback.js";
import { ManagerCallee } from "./manager.js";
import type { Callee, Usage } from "./minds.js";
import { NoVoice } from "./voices.js";

export type Mode = "hold" | "free";
export interface CallPage { send(message: object, bytes?: Uint8Array): void }
/** How the call listens and speaks. `ear` gives the recognizer in use now, null when none is set up (then the user types). */
export interface CallTools {
  ear(): { start(): Promise<void>; listen(on: (event: EarEvent) => void, mode: Mode, options?: object, /** The longest wait for a better text. */ wait?: number, /** PKM waits for a yes or a no. */ answering?: () => boolean): Ear } | null;
  voice: { speak(text: string, lang: Lang, group: string, on: (pcm: Buffer, rate: number) => void): Promise<unknown>; hush(group: string): void; ready(): Promise<boolean>; /** The user begins to talk: a voice that sleeps wakes up now. */ warm?(): void };
}
/** One answer, in ms from the end of the user's speech. Parts: `pause` (until PKM is sure that it was the end), `read` (recognizer), `model` (Chat and model, first words), `sentence` (the first sentence is complete), `voice` (its sound is made), `play` (it is heard). */
export interface Timing { pause: number; read: number; model?: number; sentence?: number; voice?: number; play?: number; total?: number; /** The holding sentence was heard before. */ held?: boolean; typed?: boolean }
export type CallState = "listening" | "hearing" | "thinking" | "speaking";

/** Before something is posted to a room without a button: time to take it back. */
const TAKE_BACK_MS = 1500;
const RESTARTS = 2;
/** Hands-free with the manager: what he says in one go is one message. It goes after at most this much silence, counted from his last word. */
const JOIN_MS = 3000;
/** "Yes" and then "but …" is no yes: so long after the pause it can still go on. */
const ANSWER_MS = 1000;
/** The recognizer's least certain word of an answer that sends something (measured, DESIGN.md). */
const SURE = 0.5;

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
  private pending: { text: string; timer: NodeJS.Timeout; go(): void; quietly?: boolean } | null = null;
  /** Only with the manager. */
  private readonly back: ReadBack | null = null;
  /** As the page shows it. */
  private asks: object | null = null;
  /** Results that came while he talked or an answer was running: said between two sentences. */
  private later: string[] = [];
  private timing: (Timing & { from: number; said?: string }) | null = null;

  constructor(readonly callee: Callee, private readonly with_: CallTools, private readonly options: ConversationOptions & { takeBackMs?: number; joinMs?: number; answerMs?: number; answerWithinMs?: number; onEnd?(): void; /** An answer is over: what it used and how full the model is changed. */ onAnswer?(): void; log?(line: string): void } = {}) {
    const mouth: Mouth = { say: (id, text, line, lang) => this.say(id, text, line, lang), quiet: () => this.quiet() };
    this.talk = new Conversation(callee, mouth, e => this.event(e), options);
    if (callee instanceof ManagerCallee) {
      this.back = new ReadBack({ asks: callee, tell: (text, lang, heard) => { this.talk.tell(text, lang, heard); this.state(); }, goOn: () => this.talk.resume(), passOn: text => this.heard(text),
        show: (a, forMs) => { this.asks = a && { items: a.items, ...(forMs ? { forMs } : {}) }; this.send({ t: "ask", ask: this.asks }); }, talking: () => this.hearing || this.pending !== null, failed: error => this.problem(error.message, "not-known"), answerMs: options.answerWithinMs });
      callee.onTell((text, report) => { if (report) this.later.push(text); else this.later.unshift(text); this.state(); });
    }
    callee.heard?.((who, text, asked) => { this.talk.incoming(who, text, asked); if (asked) this.talk.answered(); this.state(); });
  }
  get listens() { return this.ear !== null; }
  get seconds() { return Math.round((Date.now() - this.began) / 1000); }

  /** The page is there (again): it gets everything that was said. */
  attach(page: CallPage) { if (this.page && this.page !== page) this.detach(this.page); this.page = page; page.send({ t: "call", lines: this.talk.lines, mode: this.mode, muted: this.muted, seconds: this.seconds, usage: this.usage, ear: !!this.ear, name: this.callee.name, link: this.callee.link, kind: this.callee.kind, waits: this.waits, joins: !!this.back, ask: this.asks }); this.shown = ""; this.state(); }
  /** The page is gone: nobody can hear it. */
  detach(page: CallPage) { if (this.page !== page) return; this.page = null; this.back?.close(); this.talk.silence(); this.ear?.drop(); this.hearing = false; }

  async start(mode: Mode): Promise<void> {
    this.mode = mode;
    if (this.with_.ear()) try { await this.openEar(); } catch (error) { this.problem((error as Error).message, "ear"); }
  }
  private async openEar() {
    const id = ++this.earId, ear = this.with_.ear();
    if (!ear) return;
    await ear.start();
    if (this.ended || id !== this.earId) return;
    this.ear = ear.listen(e => { if (id === this.earId) this.hears(e); }, this.mode, undefined, undefined, () => !!this.back?.open);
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
  typed(text: string) { const words = text.trim().slice(0, 8000); if (!words) return; this.takeBack(); this.back?.close(); this.with_.voice.warm?.(); this.timing = { from: performance.now(), pause: 0, read: 0, typed: true }; this.talk.listenUp(); this.talk.heard(words, false); this.state(); }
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
  hush() { this.back?.close(); this.talk.listenUp(); this.talk.heard("stop"); this.state(); }
  /** His click on "Send" or "Do not send" for what was read back. */
  decide(send: boolean) { this.back?.click(send); }
  /** He clicked that he is done: no more waiting. */
  done() { this.pending?.go(); }
  takeBack() { if (!this.pending) return; clearTimeout(this.pending.timer); this.pending = null; this.send({ t: "pending", text: null }); }

  // ---- what is heard ------------------------------------------------------------------------------------------------
  private hears(e: EarEvent) {
    if (this.ended) return;
    if (e.ev === "gone") return void this.again();
    if (e.ev === "start") {
      this.hearing = true;
      this.with_.voice.warm?.();
      if (!this.pending) this.back?.started(this.talk.speaking ? 0 : Date.now() - this.quietAt);
      if (this.pending) { clearTimeout(this.pending.timer); if (!this.pending.quietly) this.send({ t: "pending", text: this.pending.text }); }
      this.talk.listenUp(); this.state();
    } else if (e.ev === "flushed") return;
    else if (e.ev === "partial") { this.with_.voice.warm?.(); this.send({ t: "partial", text: join(this.pending?.text, e.text) }); }
    else {
      this.hearing = false;
      this.with_.voice.warm?.();
      this.send({ t: "partial", text: "" });
      const from = performance.now() - e.asrMs - e.pauseMs;
      if (e.text.trim() || !this.pending) this.timing = { from, pause: e.pauseMs, read: e.asrMs };
      // Without a button anybody in the room may have said it: what is posted for the user is shown first, and can be taken back.
      if (this.callee.kind === "room" && this.mode === "free" && (e.text.trim() || this.pending)) {
        this.gather(e.text, this.options.takeBackMs ?? TAKE_BACK_MS, text => this.heard(text));
      } else if (this.back?.open) {
        this.sure = Math.min(this.pending ? this.sure : 1, e.text.trim() ? e.sure ?? 0 : 1);
        const alone = !this.pending;
        if (!e.text.trim() && !this.pending) this.back.heard("", false);
        else this.gather(e.text, this.mode === "free" ? this.options.answerMs ?? ANSWER_MS : 0, text => this.back!.heard(text, this.sure >= SURE, alone ? e.readings : undefined), true);
      } else if (this.back && this.mode === "free" && (e.text.trim() || this.pending)) {
        const done = saysDone(join(this.pending?.text, e.text));
        if (done) { this.takeBack(); this.heard(done, e.lang); }
        // "That is all" with nothing before it: there is nothing to send.
        else if (done === "") { this.takeBack(); this.talk.heard(""); }
        else {
          const most = this.options.joinMs ?? JOIN_MS, left = (this.callee instanceof ManagerCallee && this.callee.joins ? goesAfter(join(this.pending?.text, e.text), most) : most) - e.pauseMs;
          this.gather(e.text, left > 0 ? Math.max(300, left) : 0, text => this.heard(text, e.lang));
        }
      } else this.heard(e.text, e.lang);
      this.state();
    }
  }
  /** Phrases with pauses between them are one text: it goes on after `ms` without another word. */
  private gather(more: string, ms: number, then: (text: string) => void, quietly = false) {
    const text = join(this.pending?.text, more), go = () => { if (this.pending) clearTimeout(this.pending.timer); this.pending = null; if (!quietly) this.send({ t: "pending", text: null }); then(text); this.state(); };
    if (!ms) return go();
    this.pending = { text, go, quietly, timer: setTimeout(go, ms) };
    if (!quietly) this.send({ t: "pending", text, ms });
  }
  private sure = 1;
  /** Results and failures: only when nobody talks and nothing is asked. */
  private between() {
    if (this.ended || this.hearing || this.busy || this.pending || this.back?.open) return;
    for (const text of this.later.splice(0)) this.talk.incoming("pkm", text);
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
      // While the page is loaded again nobody hears it, and nobody would tell that it was played.
      if (!this.page) return this.played(id);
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
  /** Since when PKM is silent. */
  private quietAt = 0;
  /** While PKM speaks, a voice must last a little longer to count as talking over it. */
  private listenLoudly(now = false) { if (this.aloud && (now || !this.talk.speaking)) { this.aloud = false; this.quietAt = Date.now(); this.ear?.speaking(false); } }

  // ---- to the page --------------------------------------------------------------------------------------------------
  private waits = false;
  private event(e: ConversationEvent) {
    if (e.type === "line") this.send({ t: "line", line: e.line });
    else if (e.type === "needs-you") { this.waits = true; this.send({ t: "needs-you", on: true }); }
    else if (e.type === "problem") this.problem(e.text, e.reason ?? "chat");
    else {
      this.busy = e.on; this.tools = e.tools ?? [];
      const asked = !e.on && this.callee instanceof ManagerCallee ? this.callee.takeAsked() : null;
      if (asked) this.back!.begin(asked);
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
  private soon: NodeJS.Immediate | null = null;
  private state() {
    // Not in the middle of what is being said now.
    if (this.later.length) this.soon ??= setImmediate(() => { this.soon = null; this.between(); });
    const next = JSON.stringify({ t: "state", state: this.now, ...(this.now === "thinking" && this.tools.length ? { tools: this.tools.slice(0, 4) } : {}) });
    if (next !== this.shown) { this.shown = next; this.send(JSON.parse(next)); }
  }
  private send(message: object, bytes?: Uint8Array) { this.page?.send(message, bytes); }

  async end(): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    this.takeBack(); this.back?.close();
    this.talk.end(); this.ear?.close(); this.ear = null; this.earId++;
    this.usage = await this.callee.usage().catch(() => null) ?? this.usage;
    this.callee.close();
    this.send({ t: "ended", seconds: this.seconds, usage: this.usage });
    this.options.onEnd?.();
  }
}

/** p50 and p90 of each part, for the page and the measurement. */
export function delays(timings: Timing[]): Record<string, { p50: number; p90: number }> {
  const out: Record<string, { p50: number; p90: number }> = {}, spoken = timings.filter(t => !t.typed);
  for (const key of ["pause", "read", "model", "sentence", "voice", "play", "total"] as const) {
    const v = spoken.map(t => t[key]).filter((x): x is number => typeof x === "number").sort((a, b) => a - b);
    if (v.length) out[key] = { p50: v[Math.floor((v.length - 1) * 0.5)], p90: v[Math.ceil((v.length - 1) * 0.9)] };
  }
  return out;
}
