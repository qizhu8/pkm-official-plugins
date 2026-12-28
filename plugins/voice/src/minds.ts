/** Who can be called: a PKM Chat, or a Chatroom room. Both only through what those plugins offer to others. */
import { PkmCallError, type PkmEvent, type PluginContext } from "@pkm/sdk";
import type { Mind, MindEvent } from "./core/conversation.js";

export type Target = { kind: "chat"; id?: string } | { kind: "room"; id: string; member?: string };
export interface Callee extends Mind {
  readonly name: string;
  readonly kind: "chat" | "room";
  /** `pkm://` link to it. */
  readonly link: string | null;
  usage(): Promise<{ input: number; output: number } | null>;
  close(): void;
}
export class CallError extends Error { constructor(message: string, readonly reason: string) { super(message); } }

/** The instruction for spoken answers. The Chat plugin has the same for `spoken` messages (PKM 5.1.44 and later); before that it goes with the first message. */
export const SPOKEN = "(I am talking to you in a voice call; your answer is read aloud. Answer in my language, in one to three short sentences, as people talk: no lists, headings, tables, code or links, numbers and names easy to say. Put longer material after that; it is shown, not read. "
  + "What I say is transcribed and may be wrong, or somebody else may be talking: a spoken yes never approves deleting, sending in my name, paying or signing in. Those need my click in PKM.)";

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => { const t = setTimeout(resolve, ms); signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true }); });

export class ChatCallee implements Callee {
  readonly kind = "chat" as const;
  private first = true;
  private running = false;
  private tools = false;
  private stopping: Promise<unknown> | null = null;
  private before: { input: number; output: number } | null = null;
  private constructor(private readonly ctx: PluginContext, readonly id: string, readonly name: string, readonly link: string | null, private readonly native: boolean) {}

  static async open(ctx: PluginContext, id: string | undefined, title: string): Promise<ChatCallee> {
    const features = await ctx.call<{ spoken?: boolean }>("pkm.chat", "config.get", {}).catch(() => ({ spoken: false }));
    let chat: any;
    if (id) {
      chat = (await ctx.call<any>("pkm.chat", "get", { chatId: id, light: true })).chat;
      // A recording or a guest must not run what this Chat runs without asking.
      if (chat.permissionMode === "allow-all") throw new CallError("This Chat is set to Allow All, so what is heard could act without asking you. Change its permissions, or call a new Chat.", "allow-all");
    } else {
      const { preferred } = await ctx.call<any>("pkm.chat", "models", {}, { deadlineMs: 20_000 }).catch(() => ({ preferred: null }));
      chat = (await ctx.call<any>("pkm.chat", "create", { title, ...(preferred ? { model: preferred } : {}) })).chat;
    }
    const callee = new ChatCallee(ctx, chat.id, String(chat.title ?? title), typeof chat.url === "string" ? chat.url : null, features.spoken === true);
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
    }
    // Listen first, then send: no word is missed.
    const stream = new AbortController(), stop = () => stream.abort();
    signal.addEventListener("abort", stop, { once: true });
    const events: MindEvent[] = [];
    let wake = () => {}, done = false, streamed = false, replyId = "", waiting = false;
    const put = (e: MindEvent) => { events.push(e); wake(); };
    try {
      const steer = this.running && this.tools;
      let skip = steer, mine = "", queued = false;
      const read = async () => {
        while (!stream.signal.aborted && !done) {
          const s = this.ctx.callStream("pkm.chat", "follow", { chatId: this.id }, { signal: stream.signal, deadlineMs: 600_000, priority: "interactive" });
          let rest = "";
          try {
            const decoder = new TextDecoder();
            for await (const bytes of s) {
              const lines = (rest + decoder.decode(bytes, { stream: true })).split("\n");
              rest = lines.pop()!;
              for (const l of lines) if (l) record(JSON.parse(l));
              if (done) return;
            }
            await s.result;
          } catch (error) {
            if (stream.signal.aborted) return;
            // A long turn outlives one call: listen again. Anything else ends it.
            if (!/deadline|timeout/i.test((error as Error).message)) throw error;
          }
        }
      };
      const record = (r: any) => {
        if (r.type === "delta") { replyId = r.replyId; if (!skip) { streamed = true; waiting = false; put({ type: "text", text: r.text }); } }
        else if (r.type === "reset") put({ type: "again" });
        else if (r.type === "round") { if (r.toolCalls?.length) this.tools = true; if (!skip) put({ type: "round", tools: r.toolCalls ?? [] }); skip = false; }
        else if (r.type === "end") {
          skip = false;
          // It joined a reply that ended before reading it: its own reply comes next.
          if (queued) { queued = false; this.tools = false; return; }
          this.running = false; done = true;
          put({ type: "end", outcome: r.outcome === "succeeded" || r.outcome === "completed" || r.outcome === "blocked" ? "ok" : r.outcome === "cancelled" ? "stopped" : r.outcome === "paused" ? "paused" : "failed" });
        }
      };
      let failure: Error | null = null;
      const reading = read().catch(error => { failure = error as Error; done = true; wake(); });
      await this.ctx.call("pkm.chat", "live", { chatId: this.id });
      if (!steer) this.tools = false;
      const words = this.native || !this.first ? text : `${text}\n\n${SPOKEN}`;
      const sent = await this.ctx.call<any>("pkm.chat", "send", { chatId: this.id, text: words, ...(steer ? { mode: "steer" } : {}), ...(this.native ? { spoken: true } : {}) });
      this.first = false; this.running = true; mine = sent.inputId ?? ""; queued = sent.queued === true;
      void mine;
      const watch = (async () => {
        while (!done && !stream.signal.aborted) {
          await sleep(1200, stream.signal);
          if (done || stream.signal.aborted) return;
          const s = await this.ctx.call<any>("pkm.chat", "state", { chatId: this.id }).catch(() => null);
          if (s?.execution?.state === "waiting" && s.execution.waitReason === "approval") { if (!waiting) { waiting = true; put({ type: "waits" }); } }
          else if (s) waiting = false;
          // The end was missed (the Chat plugin was started again): take it from the record.
          if (s && !s.session?.running && !done) { await sleep(600, stream.signal); if (!done) { this.running = false; done = true; put({ type: "end", outcome: "ok" }); } }
        }
      })();
      for (;;) {
        while (events.length) {
          const e = events.shift()!;
          if (e.type === "end") {
            const last = await this.last();
            if (e.outcome === "ok" && !streamed && last?.content) yield { type: "text", text: last.content };
            yield { ...e, ...(last?.error ? { note: String(last.error).slice(0, 300) } : {}) };
            return;
          }
          yield e;
        }
        if (failure) throw failure;
        if (signal.aborted) return;
        await new Promise<void>(resolve => { wake = resolve; if (events.length || failure || signal.aborted) resolve(); signal.addEventListener("abort", () => resolve(), { once: true }); });
      }
      void reading; void watch; void replyId;
    } finally { signal.removeEventListener("abort", stop); stream.abort(); }
  }
  private async last(): Promise<{ content: string; error?: string } | null> {
    try { return ((await this.ctx.call<any>("pkm.chat", "get", { chatId: this.id, light: true })).messages as any[]).filter(m => m.role === "assistant").at(-1) ?? null; } catch { return null; }
  }
  private async total() {
    try { const { own } = await this.ctx.call<any>("pkm.chat", "usage", { chatId: this.id }); return { input: (own.inputTokens ?? 0) + (own.estimatedInputTokens ?? 0), output: (own.outputTokens ?? 0) + (own.estimatedOutputTokens ?? 0) }; } catch { return null; }
  }
  async usage() { const now = await this.total(); return now && { input: Math.max(0, now.input - (this.before?.input ?? 0)), output: Math.max(0, now.output - (this.before?.output ?? 0)) }; }
  close() { /* the Chat stays, with everything that was said */ }
}

interface RoomMessage { connection: string; id: string; from: string; mine?: boolean; mentionsMe?: boolean; text: string }
export interface Member { alias?: string; name?: string; kind?: string; participantId?: string; present?: boolean }
export const nameOf = (m: Member) => String(m.alias ?? m.name ?? "");

export class RoomCallee implements Callee {
  readonly kind = "room" as const;
  private static readonly open_ = new Set<RoomCallee>();
  private asked = "";
  private readonly seen = new Set<string>();
  onAnswer: (who: string, text: string, asked: boolean) => void = () => undefined;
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
      await this.ctx.call("pkm.chatroom", "messages.send", { connection: this.connection, text, ...(this.asked ? { recipients: [this.asked] } : {}), spoken: true });
    } catch (error) {
      if (error instanceof PkmCallError && /for the user only/.test(error.message)) throw new CallError("This version of PKM cannot take spoken messages in a room yet. Update PKM.", "old-pkm");
      throw error;
    }
  }
  async usage() { return null; }
  close() { RoomCallee.open_.delete(this); }
}
