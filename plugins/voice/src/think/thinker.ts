/**
 * The manager's thinking on this computer: a language model on the graphics card as one of PKM's models (`pkm.model`). What he says in a call, and what the
 * manager reads for it, then never leaves the computer. No other model takes over when it cannot: that would be one in the cloud.
 */
import type { CallInfo, PluginContext } from "@pkm/sdk";
import { checkChatParams, modelError, type ChatChunk, type ChatParams, type ChatResult, type ModelInfo, type ProviderDescription } from "@pkm/sdk/contracts/model";
import { type Loading, NoCard, Program } from "../natural/program.js";
import type { Why } from "../natural/voice.js";
import type { Model } from "../parts.js";
import { grammar, prompt, Reader } from "./form.js";

const CONTEXT = 32_768, MOST = 1024;
const SAMPLE: ChatParams = { model: "", messages: [{ role: "system", content: "You are PKM. Answer in one short sentence." }, { role: "user", content: "你好，今天做什么？" }], tools: [{ name: "look_at_chats", description: "What runs now.", parameters: { type: "object", properties: {} } }] };

export class Thinker {
  readonly engine: Program;
  private calls = 0;
  constructor(readonly model: Model, private readonly ctx: PluginContext, files: () => { program: string; model: string } | null, idle?: ConstructorParameters<typeof Program>[2]) {
    this.engine = new Program(ctx, (): Loading | null => { const f = files(); return f && { ...f, family: model.card!.family, needMb: model.card!.needMb, context: CONTEXT, warm: { ...this.request(SAMPLE), most: 24 } }; }, idle, "the local model");
  }
  readonly off = null;
  again() { /* nothing is remembered */ }
  private request(p: ChatParams) { const tools = p.toolChoice === "none" ? [] : p.tools ?? []; return { parts: prompt(p.messages, tools), grammar: grammar(tools), most: Math.min(MOST, p.maxOutputTokens ?? MOST) }; }
  /** A call begins: it takes some seconds to load. */
  start(): void { void this.engine.start().catch(error => this.ctx.log.warn(`${this.model.id}: ${(error as Error).message}`)); }

  info(): ModelInfo & { size: "large" } { return { id: this.model.id, label: "Qwen4 35B", family: "qwen", contextWindow: CONTEXT - MOST - 8, maxOutputTokens: MOST, status: "active", size: "large", capabilities: { tools: true, vision: false, reasoning: null }, pricing: { tier: "included" } }; }
  async chat(params: ChatParams, call: CallInfo): Promise<ChatResult> {
    const problems = checkChatParams(params);
    if (problems.length) throw modelError({ kind: "invalid-request", message: problems.join("; ") });
    const write = (c: ChatChunk) => { void Promise.resolve(call.stream?.write(`${JSON.stringify(c)}\n`)).catch(() => undefined); };
    const tools = params.toolChoice === "none" ? [] : params.tools ?? [], group = `think-${++this.calls}`, reader = new Reader(tools, text => write({ type: "text", text })), stop = () => this.engine.hush(group);
    if (this.engine.state !== "ready") write({ type: "status", stage: "loading" });
    try {
      await this.engine.start();
      call.signal?.throwIfAborted(); call.signal?.addEventListener("abort", stop, { once: true });
      const r = await this.engine.think(this.request(params), group, text => reader.push(text));
      this.ctx.log.info?.(`${this.model.id}: read ${r.read} (${r.kept} were in memory), wrote ${r.tokens}, ${r.first} + ${r.ms - r.first} ms`);
      call.signal?.throwIfAborted();
      const { text, calls } = reader.end(() => `local-${++this.calls}`), usage = { inputTokens: r.read, outputTokens: r.tokens, cachedInputTokens: r.kept };
      for (const c of calls) write({ type: "tool_call", call: c });
      write({ type: "usage", usage });
      return { model: this.model.id, text, toolCalls: calls, finishReason: calls.length ? "tool_calls" : r.whole ? "stop" : "length", usage, usageReport: "reported" };
    } catch (error) {
      if (call.signal?.aborted) throw error;
      const text = (error as Error).message, e = /too long/.test(text) ? { kind: "context-length" as const, message: "This conversation is too long for the model on this computer. Start a new one." }
        : { kind: "unavailable" as const, message: error instanceof NoCard ? "The graphics card has no room for the model on this computer now. Nothing was sent anywhere else." : "The model on this computer stopped. Try again." };
      this.ctx.log.warn(`${this.model.id}: ${text}`);
      write({ type: "error", error: e } as ChatChunk);
      throw modelError(e);
    } finally { call.signal?.removeEventListener("abort", stop); }
  }
  /** After the download: does it run here, and fast enough to talk with? */
  async trial(): Promise<Why | null> {
    try {
      await this.engine.start();
      const began = performance.now();
      await this.engine.think(this.request(SAMPLE), "trial", () => undefined);
      return performance.now() - began < 2500 ? null : "slow";
    } catch (error) { this.ctx.log.warn(`${this.model.id}: ${(error as Error).message}`); return error instanceof NoCard ? error.problem : "failed"; }
  }
  stop() { return this.engine.stop(); }
}
/** Without the model there is nothing to choose, and it is never taken by itself. */
export const description = (there: boolean): ProviderDescription & { setup: object } => ({ kind: "other", label: "This computer", configured: false, endpoint: there ? "http://127.0.0.1" : null, auth: there ? "ok" : "unknown", embeddings: false, defaultModel: null, 
  // `hide`: PKM after 5.1.51 does not list it then.
  setup: there ? { state: "ready", code: "ready", message: "Ready.", signIn: [], configure: false } : { state: "setup", code: "not-here", message: "No model is on this computer. With a big graphics card you can get one in Settings › Voice.", signIn: [], configure: false, hide: true } });
