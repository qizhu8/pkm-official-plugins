/**
 * PKM behind VS Code's own Voice Mode and dictation (`agents.voice.backendUrl`): VS Code has the microphone, the loudspeaker
 * and the list of all agents; PKM hears, decides and speaks, on this computer. The messages are VS Code's internal ones,
 * read from its source at 1.151.1 (docs/VSCODE-VOICE.md); they can change with every version.
 *
 * - Only 127.0.0.1, only VS Code's own pages (`Origin`), only with the secret in the path.
 * - VS Code puts the user's GitHub token behind the address, also for a backend of one's own. It is cut off before anything
 *   else looks at the request: never read, never kept, never in the log.
 * - Nothing is passed on without his spoken yes to what was read back. Approvals and permissions are never answered here:
 *   `respond_to_session` and `auto_approve_session` are not used at all.
 */
import { WAIT_MS } from "../hearing.js";
import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import http from "node:http";
import type { CallTools } from "../call.js";
import { cut, firstSentence, toRead } from "../core/brief.js";
import { Conversation, echo } from "../core/conversation.js";
import { Gain } from "../core/gain.js";
import { join, voiceLanguage, weigh } from "../core/language.js";
import { phrase } from "../core/phrases.js";
import { ReadBack, saysDone, type Asked, type Asks, type Heard, type Verdict } from "../core/readback.js";
import type { Ear, EarEvent } from "../engine/client.js";
import type { Callee } from "../minds.js";
import { toWav } from "../wav.js";
import { acceptWebSockets, type WsConnection } from "../ws.js";
import { aboutThat, isZh, say, type Session, spokenAnswer, wish } from "./brain.js";

/** Always the same: it stands in his settings. */
export const VSCODE_PORT = 47_885;
const VOICE = "/realtime/voice", DICTATE = "/realtime/transcription", ORIGIN = "vscode-file://vscode-app";
const LOCAL = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;
/** After "yes" it may go on with "but …". */
const ANSWER_MS = 1000, SURE = 0.5, TOOL_MS = 20_000, WAIT_BYTES = 60 * 32_000, ENOUGH = 150, SILENCE_MS = 800;
export const newSecret = () => randomBytes(24).toString("base64url");
export const addressOf = (port: number, secret: string) => `ws://127.0.0.1:${port}/${secret}${VOICE}`;

type Tools = Pick<CallTools, "ear" | "voice">;
type Msg = Record<string, any>;
/** PKM itself (`ManagerCallee`), where this PKM has it. */
export type Pkm = Callee & Asks & { takeAsked(): Asked | null; onTell(on: (text: string, report: boolean) => void): void };
export interface VsCodeOptions { log?(line: string): void; answerMs?: number; /** Null: this PKM has none, the fixed rules do it alone. */ pkm?(): Promise<Pkm | null>; /** For tests and the page: what happens, without any words. */ on?(event: string): void }

export class VsCodeVoice {
  private voice: { ws: WsConnection; session: VoiceSession } | null = null;
  private readonly open = new Set<WsConnection>();
  constructor(private readonly tools: () => Tools, private readonly secret: () => string, private readonly options: VsCodeOptions = {}) {}

  get connected() { return this.voice !== null; }
  server(): http.Server {
    const server = http.createServer((_q, s) => { s.writeHead(404, { "Cache-Control": "no-store" }); s.end(); });
    acceptWebSockets(server, { maxPayload: 8 * 1024 * 1024, accept: request => {
      const url = request.url ?? "", end = url.indexOf("?");
      request.url = end < 0 ? url : url.slice(0, end);
      return LOCAL.test(request.headers.host ?? "") && request.headers.origin === ORIGIN && this.kind(request.url) ? undefined : 403;
    } }, (ws, request) => {
      this.open.add(ws);
      ws.on("error", () => undefined);
      ws.on("close", () => this.open.delete(ws));
      if (this.kind(request.url!) === "dictate") return void new DictationSession(ws, this.tools(), this.options);
      // One user, one voice: the window he clicked last has it.
      this.voice?.ws.close(4008, "moved to another window");
      const mine = { ws, session: new VoiceSession(ws, this.tools(), this.options) };
      this.voice = mine;
      ws.on("close", () => { if (this.voice === mine) this.voice = null; });
    });
    return server;
  }
  private kind(path: string): "voice" | "dictate" | null {
    const at = path.indexOf("/", 1), hash = (s: string) => createHash("sha256").update(s).digest(), rest = path.slice(at);
    if (at < 0 || !timingSafeEqual(hash(path.slice(1, at)), hash(this.secret()))) return null;
    return rest === VOICE ? "voice" : rest === DICTATE ? "dictate" : null;
  }
  /** `soon`: PKM starts again (an update): VS Code then comes back by itself, for a minute. Else it is over for it. */
  close(soon = false) { for (const ws of this.open) ws.close(soon ? 1013 : 1001, soon ? "PKM starts again" : "PKM ended it"); }
}

/** What both kinds of connection share: JSON in and out, ping, and the sound that comes before the model is there. */
abstract class Line {
  protected ear: Ear | null = null;
  protected early: Buffer[] = [];
  protected readonly gain = new Gain();
  protected over = false;
  constructor(protected readonly ws: WsConnection, protected readonly tools: Tools, protected readonly options: VsCodeOptions) {
    ws.on("message", (data: Buffer, binary: boolean) => {
      if (binary || this.over) return;
      let m: Msg;
      try { m = JSON.parse(data.toString("utf8")); } catch { return; }
      if (!m || typeof m !== "object") return;
      if (m.type === "ping") return this.send({ type: "pong" });
      try { this.message(m); } catch (error) { this.options.log?.(`VS Code's voice: ${(error as Error).message}`); }
    });
    ws.on("close", () => { this.over = true; this.early = []; this.ear?.close(); this.ear = null; this.ended(); });
  }
  protected abstract message(m: Msg): void;
  protected abstract hears(e: EarEvent): void;
  protected abstract failed(): void;
  protected ended(): void { /* nothing to stop */ }
  protected send(m: Msg) { if (!this.over && this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
  protected async listen(mode: "free" | "hold", then?: () => void, wait?: number) {
    const tool = this.tools.ear();
    if (!tool) { this.options.log?.("VS Code's voice: listening is not set up"); return this.failed(); }
    try {
      await tool.start();
      if (this.over) return;
      this.ear = tool.listen(e => { if (!this.over) this.hears(e); }, mode, undefined, wait, () => this.answering());
      then?.();
      for (const pcm of this.early.splice(0)) this.ear.push(pcm);
    } catch (error) { this.options.log?.(`VS Code's voice: ${(error as Error).message}`); this.failed(); }
  }
  /** PKM waits for a yes or a no. */
  protected answering(): boolean { return false; }
  protected sound(base64: unknown) {
    if (typeof base64 !== "string") return;
    const raw = Buffer.from(base64, "base64"), pcm = this.gain.apply(raw.subarray(0, raw.length & ~1));
    if (this.ear) return this.ear.push(pcm);
    this.early.push(pcm);
    while (this.early.reduce((n, b) => n + b.length, 0) > WAIT_BYTES) this.early.shift();
  }
}

/** Dictation into any chat input of VS Code (`dictation.model`: `mai`): sound in, words out, nothing else. */
class DictationSession extends Line {
  private turn = "";
  private revision = 0;
  private done = "";
  private closing = false;
  private flushing = false;
  protected message(m: Msg) {
    if (m.type === "start_session") { this.send({ type: "session_init", session_id: randomBytes(12).toString("hex") }); void this.listen("free", () => this.flush(), WAIT_MS.dictation); }
    else if (m.type === "ptt_start") { this.turn = String(m.turn_id ?? ""); this.revision = 0; this.done = ""; this.closing = this.flushing = false; this.ear?.drop(); }
    else if (m.type === "ptt_audio_chunk" && m.turn_id === this.turn) this.sound(m.audio);
    else if (m.type === "ptt_end" && m.turn_id === this.turn) { this.closing = true; this.flush(); }
  }
  /** The sound that waited for the model goes first. */
  private flush() { if (this.closing && this.ear && !this.flushing) { this.flushing = true; setImmediate(() => this.ear?.flush()); } }
  protected hears(e: EarEvent) {
    if (e.ev === "partial") this.tell(join(this.done, e.text), "partial");
    else if (e.ev === "final") { this.done = join(this.done, e.text); this.tell(this.done, "partial"); }
    else if (e.ev === "flushed") { if (this.closing) { this.closing = false; this.tell(this.done, "final"); this.options.on?.("dictated"); } }
    else if (e.ev === "gone") this.failed();
  }
  private tell(text: string, status: "partial" | "final") { if (this.turn) this.send({ type: "transcription", turn_id: this.turn, revision: ++this.revision, status, text, committed: this.done }); }
  protected failed() { this.send({ type: "error", detail: "PKM cannot listen now. Look at Settings › Voice in PKM.", terminal: true, ...(this.turn ? { turn_id: this.turn } : {}) }); }
}

interface Say { text: string; /** What the transcript shows. */ show: string; narration?: { id: string; session: string; kind: string }; /** His yes counts only when this was heard to its end: VS Code has to report that. */ heard?(): void; again?: number; /** It was said, as far as is known. */ played?(): void }

class VoiceSession extends Line {
  private readonly context = new Map<string, Session>();
  private turn = "";
  private revision = 0;
  private inTurn = false;
  private free = true;
  private silenceMs = SILENCE_MS;
  private phrases: string[] = [];
  private hearing = false;
  private closing = false;
  private lastSound = 0;
  /** Phrases of this turn, and how sure the least certain one is. */
  private words = "";
  private sure = 1;
  private pause: NodeJS.Timeout | null = null;
  // speaking
  private queue: Promise<void> = Promise.resolve();
  private epoch = 0;
  private count = 0;
  private saying: Say | null = null;
  private cutOff: Say | null = null;
  private sayingId = "";
  private release: ((heard: boolean) => void) | null = null;
  private quietAt = 0;
  private readonly blocked = new Map<string, string>();
  // tools
  private readonly waiting = new Map<string, { done(result: unknown): void; fail(error: Error): void }>();
  private readonly back: ReadBack;
  private readonly own: Asks;
  private asker: Asks;
  /** What the screen shows for the question. */
  private question = "";
  private mind: Promise<{ pkm: Pkm; talk: Conversation } | null> | null = null;
  private readonly later: string[] = [];
  private asked: { to: Session; words: string; hash: string; zh: boolean; readAt: number } | null = null;

  constructor(ws: WsConnection, tools: Tools, options: VsCodeOptions) {
    super(ws, tools, options);
    const own: Asks = this.asker = { read: async hash => { if (this.asked?.hash === hash) this.asked.readAt = Date.now(); return { listening: this.asked?.hash === hash }; }, answer: (hash, heard) => this.answer(hash, heard) };
    this.own = own;
    this.back = new ReadBack({
      asks: { read: hash => this.asker.read(hash), answer: (hash, heard) => this.asker.answer(hash, heard) },
      tell: (text, _lang, heard) => this.say({ text, show: heard ? this.question || text : text, heard }),
      show: () => undefined, goOn: () => { const c = this.cutOff; this.cutOff = null; if (c && this.back.open) this.say(c); }, passOn: text => void this.act(text),
      talking: () => this.hearing || this.pause !== null, failed: error => this.options.log?.(`VS Code's voice, passing on: ${error.message}`), answerMs: options.answerMs });
  }

  // ---- messages of VS Code -----------------------------------------------------------------------------------------
  protected message(m: Msg) {
    switch (m.type) {
      case "start_session": case "resume_session": {
        this.context.clear();
        for (const s of m.session_context?.sessions ?? []) if (typeof s?.id === "string") this.context.set(s.id, s);
        this.config(m.turn_config);
        this.send(m.type === "resume_session" ? { type: "session_resumed", session_id: String(m.session_id) } : { type: "session_init", session_id: randomBytes(12).toString("hex") });
        this.options.on?.("connected");
        this.tools.voice.warm?.();
        void this.pkm();
        return void this.listen(this.free ? "free" : "hold", () => { if (!this.free && this.inTurn) this.ear?.hold(true); });
      }
      case "session_context":
        for (const id of m.removes ?? []) this.context.delete(id);
        for (const patch of m.upserts ?? []) this.patch(patch);
        return;
      case "session_state_change": return this.patch({ id: m.session_id, agent_state: m.new_state, ...(m.detail ? { agent_state_detail: m.detail } : {}), ...(m.last_response_summary ? { last_response_summary: m.last_response_summary } : {}) });
      case "set_turn_config": return this.config(m.turn_config);
      case "ptt_start": return this.begins(String(m.turn_id ?? ""), m.passive === true);
      case "ptt_audio_chunk": this.lastSound = Date.now(); if (this.inTurn) this.sound(m.audio); return;
      case "ptt_end":
        if (!this.inTurn || this.closing) return;
        this.closing = true;
        if (!this.ear) return void this.ends(null);
        return this.free ? this.ear.flush() : this.ear.hold(false);
      case "tool_result": { const w = this.waiting.get(String(m.call_id)); this.waiting.delete(String(m.call_id)); return w?.done(m.result); }
      case "narration_playback_complete": if (m.playback_id === this.sayingId) this.release?.(true); return;
      case "request_narration": return this.narrate(m);
      // set_voice, set_language, ptt_diagnostic: PKM has its own voices and finds the language out itself.
    }
  }
  private patch(p: Msg) {
    if (typeof p?.id !== "string") return;
    const s: Msg = { ...(this.context.get(p.id) ?? { id: p.id }) };
    for (const [k, v] of Object.entries(p)) if (v === null) delete s[k]; else s[k] = v;
    this.context.set(p.id, s as Session);
  }
  private config(c: Msg | undefined) {
    if (!c) return;
    const free = c.auto_end_mode === "vad" || c.auto_end_mode === "both";
    this.silenceMs = Math.min(5000, Math.max(200, Number(c.silence_ms) || SILENCE_MS));
    this.phrases = Array.isArray(c.stop_phrases) ? c.stop_phrases.map(String).filter(p => p.trim()).slice(0, 20) : [];
    if (free !== this.free) { this.free = free; this.ear?.mode(free ? "free" : "hold"); }
  }

  // ---- hearing -----------------------------------------------------------------------------------------------------
  private begins(turn: string, passive: boolean) {
    this.stopPause();
    this.turn = turn; this.revision = 0; this.inTurn = true; this.closing = false; this.words = ""; this.sure = 1; this.hearing = false;
    this.ear?.drop();
    if (!passive) this.quiet();
    if (!this.free) this.ear?.hold(true);
    this.options.on?.(passive ? "listens" : "pressed");
  }
  protected hears(e: EarEvent) {
    if (e.ev === "gone") return this.failed();
    if (e.ev === "flushed") { if (this.closing) this.ends(null); return; }
    if (!this.inTurn) return;
    if (e.ev === "start") {
      this.stopPause(); this.hearing = true;
      this.tools.voice.warm?.();
      if (!this.words) this.back.started(this.saying ? 0 : Date.now() - this.quietAt);
      if (this.free && !this.saying) this.send({ type: "speech_started", turn_id: this.turn });
      return;
    }
    const all = join(this.words, e.text);
    if (e.ev === "partial") {
      // Not at the first sound: a cough or PKM's own voice must not stop it.
      if (this.saying && e.text.trim()) { if (echo(e.text, this.saying.text)) return; this.quiet(true); }
      if (all) this.tell(all);
      if (!this.back.open && !this.closing && this.phrases.length && this.withoutPhrase(all) !== null) { this.closing = true; this.ending = "stop_phrase"; if (this.free) this.ear?.flush(); else this.ear?.hold(false); }
      return;
    }
    this.hearing = false;
    if (this.saying) { if (echo(e.text, this.saying.text) || !e.text.trim()) return; this.quiet(true); }
    if (e.text.trim()) { this.readings = this.words ? undefined : e.readings; this.words = all; this.sure = Math.min(this.sure, e.sure ?? 1); }
    if (!this.free) return this.ends(this.ending);
    if (this.closing) return; // "flushed" follows
    if (!this.words) { this.back.heard("", false); return; }
    const done = !this.back.open && saysDone(this.words);
    if (done) { this.words = done; return this.ends("vad_silence"); }
    const ms = this.back.open ? ANSWER_MS : Math.max(0, this.silenceMs - e.pauseMs);
    this.pause = setTimeout(() => {
      this.pause = null;
      // VS Code gave the turn up without a word (another input, muted): what was said in it is forgotten.
      if (Date.now() - this.lastSound > 1500) { this.words = ""; this.inTurn = false; return; }
      this.ends("vad_silence");
    }, ms);
  }
  protected answering() { return this.back.open; }
  private readings: string[] | undefined;
  private ending: "vad_silence" | "stop_phrase" | null = null;
  private stopPause() { if (this.pause) clearTimeout(this.pause); this.pause = null; }
  private withoutPhrase(text: string): string | null {
    const t = text.replace(/[\s.,!?;:。，！？；：]+$/u, ""), low = t.toLowerCase();
    for (const p of this.phrases) { const w = p.trim().toLowerCase(); if (low.endsWith(w) && (low.length === w.length || /[\s,，。.!?！？]/u.test(low[low.length - w.length - 1]) || isZh(w))) return t.slice(0, t.length - w.length).replace(/[\s,;:，；：]+$/u, ""); }
    return null;
  }
  /** The turn is over; `by`: PKM ended it (VS Code then stops the microphone), null: he did. */
  private ends(by: "vad_silence" | "stop_phrase" | null) {
    this.stopPause();
    const text = (!this.back.open && this.withoutPhrase(this.words) || this.words).trim(), sure = this.sure;
    this.inTurn = false; this.closing = false; this.ending = null; this.hearing = false; this.words = ""; this.sure = 1;
    if (by) this.send({ type: "turn_auto_ended", reason: by, turn_id: this.turn });
    this.tell(text, true);
    this.options.on?.("heard");
    if (this.back.open) return this.back.heard(text, sure >= SURE, this.readings);
    if (!text) return this.nothing();
    void this.act(text);
  }
  /** Never as `final`: VS Code would write the words into a file of its own that it never empties. On the screen it is the same. */
  private tell(text: string, over = false) { this.send({ type: "transcription", turn_id: this.turn, revision: ++this.revision, status: "partial", text, committed: over ? text : this.words }); }
  protected failed() { this.ear = null; this.send({ type: "error", detail: "PKM cannot listen now. Look at Settings › Voice in PKM." }); }

  // ---- deciding ----------------------------------------------------------------------------------------------------
  /** Everybody VS Code knows, also who rests for longer than an hour. */
  private async roster(): Promise<Session[]> {
    try {
      const info = JSON.parse(String(await this.tool("get_session_info", {}, 4000))) as { sessions?: Array<Session & { state?: string }> };
      if (info.sessions) return info.sessions.map(({ state, ...s }) => ({ ...s, agent_state: state, ...(this.context.get(s.id)?.pending ? { pending: this.context.get(s.id)!.pending } : {}) }));
    } catch (error) { this.options.log?.(`VS Code's voice, the list of chats: ${(error as Error).message}`); }
    return [...this.context.values()];
  }
  private async act(text: string) {
    const zh = isZh(text), tell = (words: string) => this.say({ text: words, show: words });
    const plainAnswer = spokenAnswer(text);
    if (plainAnswer !== "other") return plainAnswer === "yes" ? tell(zh ? "现在没有要发送的。" : "Nothing waits to be sent.") : this.nothing();
    const all = await this.roster();
    if (this.over) return;
    const w = wish(text, all);
    if (w.do === "standing") return tell(say.standing(all, zh));
    if (w.do === "waiting") return tell(say.waiting(all, zh));
    // Nobody of VS Code's was named, or nobody known: PKM itself understands more than the rules, and knows its own Chats.
    if (w.do === "tell" && (w.called === undefined || !w.who.length)) { const m = await this.pkm(); if (this.over) return; if (m) return m.talk.heard(text, true); }
    if (w.who.length > 1) return tell(say.which(w.who, zh));
    const one = w.who[0];
    if (w.do === "said") return tell(say.said(one, zh));
    if (w.do === "open") {
      return tell(await this.show(one) ? say.opened(one, zh) : say.notOpened(zh));
    }
    if (!one) return tell(w.called ? say.unknown(w.called, zh) : say.nobody(zh));
    const hash = randomBytes(8).toString("hex");
    this.asked = { to: one, words: w.words, hash, zh, readAt: 0 };
    this.asker = this.own;
    this.question = `${say.ask(one, w.words, zh)}${w.words.length > 240 ? `\n${w.words}` : ""}`;
    this.back.begin({ hash, say: say.ask(one, w.words, zh), zh, items: [{ to: one.label ?? "", words: w.words }] } satisfies Asked);
    this.options.on?.("asked");
  }
  /** PKM itself, once for this connection: its answers are said as in a call with it, and its questions are read back the same way. */
  private pkm(): Promise<{ pkm: Pkm; talk: Conversation } | null> {
    return this.mind ??= (async () => {
      const pkm = await this.options.pkm?.() ?? null;
      if (!pkm) return null;
      if (this.over) { pkm.close(); return null; }
      const shown = new Map<string, string>();
      const talk: Conversation = new Conversation(pkm, { say: (id, text, line) => this.say({ text, show: shown.get(line) || text, played: () => talk.played(id) }), quiet: () => this.quiet() }, e => {
        if (e.type === "line") shown.set(e.line.id, e.line.text);
        else if (e.type === "problem") this.options.log?.(`VS Code's voice, PKM: ${e.reason ?? ""} ${e.text}`);
        else if (e.type === "busy" && !e.on) {
          const asked = pkm.takeAsked();
          if (!asked) { if (!this.saying) this.nothing(); return; }
          this.asker = pkm;
          this.question = [asked.say, ...asked.items.map(i => i.words).filter(w => !asked.say.includes(w))].join("\n");
          this.back.begin(asked);
          this.options.on?.("asked");
        }
      });
      // Results of its tasks, and what was not sent: between two sentences.
      pkm.onTell(text => { this.later.push(text); this.unblock(); });
      return { pkm, talk };
    })().catch(error => { this.options.log?.(`VS Code's voice: PKM itself does not answer, the rules do: ${(error as Error).message}`); return null; });
  }
  /** His answer to what was read back. Only a clear yes to exactly that, begun after it was heard to its end. */
  private async answer(hash: string, heard: Heard): Promise<Verdict> {
    const a = this.asked;
    if (!a || a.hash !== hash) return { sent: false };
    const drop = (say?: string, passOn = false): Verdict => { this.asked = null; return { sent: false, passOn, say }; };
    if (heard.silence) return drop(say.notSent(a.zh));
    if (!a.readAt || (heard.startedAt ?? 0) < a.readAt) return { sent: false, ignored: true };
    const text = heard.text ?? "", said = spokenAnswer(text), zh = isZh(text);
    if (said === "no") return drop(say.notSent(zh));
    if (!heard.sure) return drop(say.unclear(a.zh));
    if (said === "other") return aboutThat(text) ? drop(say.anew(zh)) : drop(say.notSent(a.zh), true);
    this.asked = null;
    if (!(await this.roster()).some(s => s.id === a.to.id)) return { sent: false, say: say.gone(a.to, zh) };
    // First in front of him: he sees where it goes. And VS Code (1.151.1) hands words for a chat that is not in front to its
    // own default agent instead of the agent of that chat, and still says "ok".
    if (!await this.show(a.to)) return { sent: false, say: say.refused(a.to, zh) };
    const result = await this.tool("send_to_chat", { text: a.words, coding_session_id: a.to.id });
    this.options.on?.(result === "ok" ? "sent" : "refused");
    return { sent: result === "ok", say: result === "ok" ? say.sent(a.to, zh) : say.refused(a.to, zh) };
  }
  private show(s: Session): Promise<boolean> { return this.tool("focus_session", { coding_session_id: s.id, session_label: s.label ?? "" }).then(x => (JSON.parse(String(x)) as { ok?: boolean }).ok === true).catch(() => false); }
  private tool(name: string, args: Msg, ms = TOOL_MS): Promise<unknown> {
    const id = `pkm-tool-${++this.count}`;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.waiting.delete(id); reject(new Error(`VS Code did not answer ${name}`)); }, ms);
      this.waiting.set(id, { done: r => { clearTimeout(t); resolve(r); }, fail: e => { clearTimeout(t); reject(e); } });
      this.send({ type: "tool_call", call_id: id, name, args, turn_id: this.turn });
    });
  }

  // ---- speaking ----------------------------------------------------------------------------------------------------
  /** VS Code asks to have something read: an agent's answer, or that it waits. */
  private narrate(m: Msg) {
    const id = String(m.narration_id ?? ""), session = String(m.coding_session_id ?? ""), ack = (disposition: string) => this.send({ type: "narration_ack", narration_id: id, coding_session_id: session, disposition });
    const text = String(m.text ?? "");
    if (m.kind === "checkpoint") return ack("suppressed");
    if (!text.trim()) return ack("invalid");
    if (this.hearing || this.pause || this.back.open) { this.blocked.set(id, session); return ack("busy"); }
    ack("accepted");
    const zh = isZh(text), read = toRead(text, 12).sentences;
    let spoken = "";
    if (m.kind === "confirmation") spoken = firstSentence(text, 40);
    else for (const s of read) { if (spoken && weigh(spoken + s) > ENOUGH) { spoken += ` ${phrase("rest", zh ? "zh" : "en")}`; break; } spoken = join(spoken, cut(s, ENOUGH)); }
    if (m.kind === "confirmation" || m.kind === "question") spoken = join(spoken, say.click(zh));
    this.say({ text: spoken || phrase("rest", zh ? "zh" : "en"), show: text, narration: { id, session, kind: m.kind } });
  }
  private unblock() { if (this.hearing || this.pause || this.back.open || this.saying) return; for (const text of this.later.splice(0)) this.say({ text, show: text }); for (const [id, session] of this.blocked) this.send({ type: "narration_unblocked", narration_id: id, coding_session_id: session }); this.blocked.clear(); }
  private say(item: Say) { const epoch = this.epoch; this.queue = this.queue.then(() => epoch === this.epoch && !this.over ? this.play(item, epoch) : undefined).catch(error => this.options.log?.(`VS Code's voice, speaking: ${(error as Error).message}`)).then(() => this.unblock()); }
  private async play(item: Say, epoch: number) {
    const id = item.narration?.id ?? `pkm-say-${++this.count}`, group = `vscode-${id}`, here = () => epoch === this.epoch && !this.over;
    const about = item.narration ? { narration_id: id, coding_session_id: item.narration.session, narration_kind: item.narration.kind === "question" ? undefined : item.narration.kind }
      : { turn_id: id, ...(item.heard ? { narration_kind: "checkpoint", playback_id: id } : {}) };
    let ms = 0, began = 0;
    this.saying = item; this.sayingId = id; this.cutOff = null; this.group = group;
    try {
      for (const sentence of toRead(item.text, 20).sentences) {
        if (!here()) return;
        await this.tools.voice.speak(sentence, voiceLanguage(sentence, isZh(item.text) ? "zh" : "en"), group, (pcm, rate) => {
          if (!here()) return;
          if (!began) { began = Date.now(); this.ear?.speaking(true); this.options.on?.("speaks"); }
          this.send({ type: "audio_response", ...about, audio: toWav({ pcm, rate }).toString("base64"), is_first_chunk: ms === 0, is_final: false, transcript: item.show });
          ms += pcm.length / 2 / rate * 1000;
        });
      }
      if (!here()) return;
      this.send({ type: "audio_response", ...about, audio: "", is_first_chunk: ms === 0, is_final: true }); // without the words: with them VS Code writes them into its file
      const left = Math.max(0, began + ms - Date.now()), heard = await new Promise<boolean>(resolve => {
        const t = setTimeout(() => resolve(!item.heard), left + (item.heard ? 4000 : 300));
        this.release = r => { clearTimeout(t); resolve(r); };
      });
      this.release = null;
      if (!here()) return;
      this.done();
      item.played?.();
      if (heard) item.heard?.();
      // It was not heard to its end (he stopped it with the button): once more, then nothing is sent.
      else if ((item.again ?? 0) < 1) this.say({ ...item, again: 1 });
      else { this.back.close(); this.asked = null; }
    } catch (error) { if (here()) this.done(); throw error; }
  }
  private group = "";
  private done() { this.saying = null; this.sayingId = ""; this.quietAt = Date.now(); this.ear?.speaking(false); }
  /** PKM is silent at once. `heardHim`: he talks over it, VS Code has to stop the sound. */
  private quiet(heardHim = false) {
    const item = this.saying, id = this.sayingId;
    this.epoch++; this.queue = Promise.resolve();
    if (!item) return;
    this.tools.voice.hush(this.group);
    if (heardHim) this.send({ type: "barge_in", turn_id: this.turn, interrupted_turn_id: id });
    if (item.narration) this.send({ type: "narration_interrupted", narration_id: id, coding_session_id: item.narration.session, retryable: false });
    this.done(); this.cutOff = item;
    if (heardHim) void this.mind?.then(m => m?.talk.silence());
    this.release?.(false); this.release = null;
  }
  /** Nothing to say: a moment of silence, or VS Code goes on showing "Processing". */
  private nothing() { this.send({ type: "audio_response", turn_id: `pkm-say-${++this.count}`, audio: toWav({ pcm: Buffer.alloc(3200), rate: 16_000 }).toString("base64"), is_first_chunk: true, is_final: true }); }
  protected override ended() { this.stopPause(); this.epoch++; this.back.close(); this.asked = null; this.tools.voice.hush(this.group); this.release?.(false); for (const w of this.waiting.values()) w.fail(new Error("VS Code is gone")); this.waiting.clear(); void this.mind?.then(m => { m?.talk.end(); m?.pkm.close(); }); }
}
