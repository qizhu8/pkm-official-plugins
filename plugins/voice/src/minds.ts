/** Who can be called: a PKM Chat, or a Chatroom room. Both only through what those plugins offer to others. */
import { type PkmEvent, type PluginContext } from "@pkm/sdk";
import type { Wanted } from "./brain.js";
import type { Mind, MindEvent } from "./core/conversation.js";

export type Target = /** The one Chat that is always there (`manager.ts`). */ { kind: "manager" } | { kind: "chat"; id?: string } | { kind: "room"; id: string; member?: string };
/** Tokens and Copilot credits as PKM Chat counts them. `about`: some of the tokens are PKM's estimate. Credits are null when nobody reported them. */
export interface Used { input: number; output: number; cached: number; credits: number | null; about: boolean }
export interface Usage { call: Used; chat: Used }
export interface Callee extends Mind {
  readonly name: string;
  readonly kind: "chat" | "room";
  /** `pkm://` link to it. */
  readonly link: string | null;
  /** Somebody else said something (a room). `asked`: the one who was asked. */
  heard?(on: (who: string, text: string, asked: boolean) => void): void;
  /** What this call used so far, and its whole Chat. Null: not known. */
  usage(): Promise<Usage | null>;
  close(): void;
}
export class CallError extends Error { constructor(message: string, readonly reason: string) { super(message); } }

/** The instruction for spoken answers. The Chat plugin has the same for `spoken` messages (PKM 5.1.43 and later); before that it goes with the first message. */
export const SPOKEN = "(I am talking to you in a voice call; your answer is read aloud. Answer in my language, in one to three short sentences, as people talk: no lists, headings, tables, code or links, numbers and names easy to say. Put longer material after that; it is shown, not read. "
  + "What I say is transcribed and may be wrong, or somebody else may be talking: a spoken yes never approves deleting, sending in my name, paying or signing in. Those need my click in PKM.)";

const ALLOW_ALL = "This Chat is set to Allow All, so what is heard could act without asking you. Change its permissions, or call a new Chat.";
const sleep = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => { const t = setTimeout(resolve, ms); signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true }); });

/** The Chat would act on what is heard without asking (Allow All), and this PKM cannot make spoken messages ask. */
export async function actsUnasked(ctx: PluginContext, id: string): Promise<boolean> {
  if ((await ctx.call<any>("pkm.chat", "get", { chatId: id, light: true })).chat.permissionMode !== "allow-all") return false;
  return (await ctx.call<any>("pkm.chat", "config.get", {}).catch(() => ({}))).spokenAsks !== true;
}

export class ChatCallee implements Callee {
  readonly kind = "chat" as const;
  private first = true;
  private running = false;
  private tools = false;
  private stopping: Promise<unknown> | null = null;
  private before: Used & { guessed: number } | null = null;
  private constructor(private readonly ctx: PluginContext, readonly id: string, readonly name: string, readonly link: string | null, private readonly native: boolean, private readonly asks: boolean, readonly joins: boolean) {}

  static async open(ctx: PluginContext, id: string | undefined, title: string, wanted?: () => Promise<Wanted>): Promise<ChatCallee> {
    const features: { spoken?: boolean; spokenAsks?: boolean; spokenJoins?: boolean } = await ctx.call<object>("pkm.chat", "config.get", {}).catch(() => ({}));
    let chat: any;
    if (id) {
      chat = (await ctx.call<any>("pkm.chat", "get", { chatId: id, light: true })).chat;
      // A recording or a guest must not run what this Chat runs without asking. From PKM 5.1.45 a spoken message always asks.
      if (chat.permissionMode === "allow-all" && !features.spokenAsks) throw new CallError(ALLOW_ALL, "allow-all");
    } else {
      const { model, context } = await wanted?.().catch(() => null) ?? { model: null, context: undefined };
      chat = (await ctx.call<any>("pkm.chat", "create", { title, permissionMode: "protective", ...(model ? { model } : {}) })).chat;
      if (context) await ctx.call("pkm.chat", "configure", { chatId: chat.id, contextWindow: context });
    }
    const callee = new ChatCallee(ctx, chat.id, String(chat.title ?? title), typeof chat.url === "string" ? chat.url : null, features.spoken === true, features.spokenAsks === true, features.spokenJoins === true);
    callee.before = await callee.total();
    return callee;
  }

  /** The user talks over it: a plain answer is stopped, work with tools goes on (what is said next joins it). */
  interrupted() { if (this.running && !this.tools) this.stopping = this.ctx.call("pkm.chat", "cancel", { chatId: this.id }).catch(() => undefined); }

  async *ask(text: string, signal: AbortSignal): AsyncGenerator<MindEvent> {
    if (this.stopping) {
      await this.stopping; this.stopping = null;
      for (let i = 0; i < 20 && !signal.aborted && (await this.ctx.call<any>("pkm.chat", "state", { chatId: this.id })).session?.running; i++) await sleep(100, signal);
      if (signal.aborted) return;
      this.running = this.tools = false;
    }
    const over = new AbortController(), events: MindEvent[] = [];
    let wake = () => {};
    const stop = () => { over.abort(); wake(); };
    signal.addEventListener("abort", stop, { once: true });
    let done = false, streamed = false, waits = false, failure: Error | null = null;
    const put = (e: MindEvent) => { events.push(e); wake(); };
    const steer = this.running && this.tools;
    /** Until it is sent, what comes belongs to an earlier message; `ahead`: another reply, or a step of it, ends first. */
    let early: any[] | null = [], ahead = false;
    const record = (r: any) => {
      if (early) return void early.push(r);
      if (r.type === "delta") { if (!ahead) { streamed = true; waits = false; put({ type: "text", text: r.text }); } }
      else if (r.type === "reset") { if (!ahead) put({ type: "again" }); }
      else if (r.type === "round") {
        const tools: string[] = r.toolCalls ?? [];
        if (tools.length) this.tools = true;
        // What was said while it worked joins at the next step.
        if (!ahead) put({ type: "round", tools }); else if (steer && tools.length) ahead = false;
      } else if (r.type === "end") {
        this.tools = false;
        if (ahead) { ahead = false; return; }
        this.running = false; done = true;
        put({ type: "end", outcome: r.outcome === "cancelled" ? "stopped" : r.outcome === "paused" ? "paused" : ["succeeded", "completed", "blocked"].includes(r.outcome) ? "ok" : "failed" });
      }
    };
    const read = async () => {
      for (let first = true; !over.signal.aborted && !done; first = false) {
        const s = this.ctx.callStream("pkm.chat", "follow", { chatId: this.id }, { signal: over.signal, deadlineMs: 600_000, priority: "interactive" });
        // Between two replies some words may have come: they are in `live`.
        let had: { replyId?: string; seq: number } = { seq: 0 };
        if (!first) {
          const live = (await this.ctx.call<any>("pkm.chat", "live", { chatId: this.id }).catch(() => null))?.reply;
          if (live && !live.outcome) { had = live; const words = Object.values(live.rounds as Record<string, string>).join("\n\n"); if (words && !streamed) record({ type: "delta", text: words }); }
        }
        let rest = "";
        try {
          const decoder = new TextDecoder();
          for await (const bytes of s) {
            const lines = (rest + decoder.decode(bytes, { stream: true })).split("\n");
            rest = lines.pop()!;
            for (const l of lines) if (l) { const r = JSON.parse(l); if (r.replyId !== had.replyId || !(r.seq <= had.seq)) record(r); }
            if (done) return;
          }
          await s.result;
        } catch (error) {
          if (over.signal.aborted) return;
          // A long turn outlives one call: listen again. Anything else ends it.
          if (!/deadline|timeout/i.test((error as Error).message)) throw error;
        }
      }
    };
    /** Waiting for a click, and an end that was missed (the Chat plugin was started again). */
    const watch = async () => {
      while (!done && !over.signal.aborted) {
        await sleep(1200, over.signal);
        const s = done || over.signal.aborted ? null : await this.ctx.call<any>("pkm.chat", "state", { chatId: this.id }).catch(() => null);
        if (!s) continue;
        if (s.execution?.state === "waiting" && s.execution.waitReason === "approval") { if (!waits) { waits = true; put({ type: "waits" }); } } else waits = false;
        if (!s.session?.running) { await sleep(800, over.signal); if (!done && !over.signal.aborted) { this.running = this.tools = false; done = true; put({ type: "end", outcome: "ok" }); } }
      }
    };
    try {
      if (!this.asks && (await this.ctx.call<any>("pkm.chat", "get", { chatId: this.id, light: true })).chat.permissionMode === "allow-all") throw new CallError(ALLOW_ALL, "allow-all");
      // Listen first, then send: no word is missed.
      void read().catch(error => { failure = error as Error; done = true; wake(); });
      await this.ctx.call("pkm.chat", "live", { chatId: this.id });
      const words = this.native || !this.first ? text : `${text}\n\n${SPOKEN}`;
      const sent = await this.ctx.call<any>("pkm.chat", "send", { chatId: this.id, text: words, ...(steer ? { mode: "steer" } : {}), ...(this.native ? { spoken: true } : {}) });
      this.first = false; this.running = true; ahead = sent.queued === true;
      // What came before is another reply's, unless this one started at once.
      const before = early!; early = null;
      for (const r of before) if (!ahead || r.type !== "delta") record(r);
      void watch();
      for (;;) {
        while (events.length) {
          const e = events.shift()!;
          if (e.type !== "end") { yield e; continue; }
          const last = await this.last();
          if (e.outcome === "ok" && !streamed && last?.content) yield { type: "text", text: last.content };
          yield { ...e, ...(last?.error ? { note: String(last.error).slice(0, 300) } : {}) };
          return;
        }
        if (failure) throw failure;
        if (signal.aborted) return;
        await new Promise<void>(resolve => { wake = resolve; if (events.length || failure || signal.aborted) resolve(); });
      }
    } finally { signal.removeEventListener("abort", stop); over.abort(); }
  }
  private async last(): Promise<{ content: string; error?: string } | null> {
    try { return ((await this.ctx.call<any>("pkm.chat", "get", { chatId: this.id, light: true })).messages as any[]).filter(m => m.role === "assistant").at(-1) ?? null; } catch { return null; }
  }
  private async total(): Promise<(Used & { guessed: number; reported: boolean }) | null> {
    try {
      const { own, latest } = await this.ctx.call<any>("pkm.chat", "usage", { chatId: this.id }), n = (v: unknown) => Number(v) || 0, credits = own.credits ?? n(own.copilotNanoAiu) / 1e9, reported = latest?.creditsReported === true, guessed = n(own.estimatedInputTokens) + n(own.estimatedOutputTokens);
      return { input: n(own.inputTokens) + n(own.estimatedInputTokens), output: n(own.outputTokens) + n(own.estimatedOutputTokens), cached: n(own.cachedInputTokens), credits: credits > 0 || reported ? credits : null, about: guessed > 0, guessed, reported };
    } catch { return null; }
  }
  async usage() {
    const now = await this.total(), before = this.before;
    if (!now || !before) return null;
    const { guessed, reported, ...chat } = now, more = (k: "input" | "output" | "cached") => Math.max(0, chat[k] - before[k]), credits = Math.max(0, (chat.credits ?? 0) - (before.credits ?? 0));
    return { chat, call: { input: more("input"), output: more("output"), cached: more("cached"), credits: credits || reported ? credits : null, about: guessed > before.guessed } };
  }
  close() { /* the Chat stays, with everything that was said */ }
}

interface RoomMessage { connection: string; id: string; from: string; mine?: boolean; mentionsMe?: boolean; text: string }
export interface Member { user?: string; kind?: string; participantId?: string; present?: boolean }
export const nameOf = (m: Member) => String(m.user ?? "");

export class RoomCallee implements Callee {
  readonly kind = "room" as const;
  private static readonly open_ = new Set<RoomCallee>();
  private asked = "";
  private readonly seen = new Set<string>();
  private onAnswer: (who: string, text: string, asked: boolean) => void = () => undefined;
  heard(on: (who: string, text: string, asked: boolean) => void) { this.onAnswer = on; }
  private constructor(private readonly ctx: PluginContext, readonly connection: string, readonly name: string, readonly link: string | null, public member: string, private readonly members: string[]) {}

  static async open(ctx: PluginContext, target: { id: string; member?: string }): Promise<RoomCallee> {
    const overview = await ctx.call<any>("pkm.chatroom", "rooms.overview", {});
    const c = overview.connections.find((x: any) => x.connection === target.id || x.roomId === target.id);
    if (!c) throw new CallError("You are not in this room any more. Join it in Chatroom first.", "no-room");
    const { members } = await ctx.call<{ members: Member[] }>("pkm.chatroom", "members.list", { connection: c.connection });
    const others = members.filter(m => m.participantId !== c.participantId && nameOf(m) !== c.user);
    const agent = others.find(m => m.present !== false && m.kind === "agent");
    const member = target.member && others.some(m => nameOf(m) === target.member) ? target.member : nameOf(agent ?? others[0] ?? {});
    const room = new RoomCallee(ctx, c.connection, String(c.room), `pkm://chatroom/rooms/${encodeURIComponent(c.roomId ?? c.room)}`, member, others.map(nameOf).filter(Boolean));
    RoomCallee.open_.add(room);
    return room;
  }
  /** `pkm.chatroom.message` events of all rooms. */
  static event(event: PkmEvent) {
    const m = event.payload as RoomMessage | undefined;
    if (event.kind !== "event" || !m) return;
    for (const room of RoomCallee.open_) if (room.connection === m.connection) room.message(m);
  }
  private message(m: RoomMessage) {
    if (m.mine || this.seen.has(m.id)) return;
    this.seen.add(m.id);
    this.onAnswer(m.from, m.text, m.from === this.asked);
  }

  async *ask(text: string): AsyncGenerator<MindEvent> {
    // "Alice, …" is for Alice.
    const start = text.toLowerCase().replace(/^[@\s]+/, ""), called = this.members.find(n => n.length > 1 && start.startsWith(n.toLowerCase()));
    this.asked = called ?? this.member;
    try {
      await this.ctx.call("pkm.chatroom", "messages.send", { connection: this.connection, text, recipients: [this.asked || "all"], spoken: true });
    } catch (error) {
      if (/for the user only/.test((error as Error).message)) throw new CallError("This version of PKM cannot take spoken messages in a room yet. Update PKM.", "old-pkm");
      throw error;
    }
  }
  async usage() { return null; }
  close() { RoomCallee.open_.delete(this); }
}
