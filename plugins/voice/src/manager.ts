/**
 * The manager of PKM (PKM 5.1.46: the one Chat the user can always talk to) as somebody to call. It is a Chat, so the call
 * goes the same way (`minds.ts`); added is what only it does: a question read back before anything is sent for him, results
 * of his tasks that come in between, and a failure that is known later.
 */
import type { PkmEvent, PluginContext } from "@pkm/sdk";
import type { MindEvent } from "./core/conversation.js";
import type { Asked, Asks, Heard, Verdict } from "./core/readback.js";
import { ChatCallee, type Callee } from "./minds.js";

/** What the user calls it (texts of the pages: `tk.manager`, and `tk.me` inside a sentence). In code it is the manager. */
export const PKM_NAME = { en: "PKM", zh: "PKM 管家" };

/** Tools of the manager after which PKM may put a question under the answer. */
const HOLDS = /^(?:tell_chat|delegate_task)$/;

/** Whether this PKM has a manager. An older one has not: then everything is as before. */
export async function hasManager(ctx: PluginContext): Promise<boolean> {
  return ctx.call<{ rights?: unknown }>("pkm.chat", "manager.get", {}).then(r => !!r?.rights, () => false);
}

export class ManagerCallee implements Callee, Asks {
  readonly kind = "chat" as const;
  private static readonly here = new Set<ManagerCallee>();
  /** What the last answer asks him. */
  private asked: Asked | null = null;
  private tellHim: (text: string, report: boolean) => void = () => undefined;
  private constructor(private readonly ctx: PluginContext, private readonly chat: ChatCallee, readonly name: string) {}

  static async open(ctx: PluginContext, name: string): Promise<ManagerCallee> {
    const { chatId } = await ctx.call<{ chatId: string }>("pkm.chat", "manager.open", {});
    const callee = new ManagerCallee(ctx, await ChatCallee.open(ctx, chatId, name), name);
    ManagerCallee.here.add(callee);
    return callee;
  }
  get id() { return this.chat.id; }
  get link() { return this.chat.link; }
  /** PKM Chat puts what he adds together with what he said before, when that got no answer yet. */
  get joins() { return this.chat.joins; }
  interrupted() { this.chat.interrupted(); }
  usage() { return this.chat.usage(); }
  close() { ManagerCallee.here.delete(this); this.chat.close(); }

  /** The answer without PKM's question: that is said on its own, whole (`takeAsked`). */
  async *ask(text: string, signal: AbortSignal): AsyncGenerator<MindEvent> {
    this.asked = null;
    let kept: string | null = null;
    for await (const e of this.chat.ask(text, signal)) {
      // The last part has no tools: its text is still looked at.
      if (e.type === "round" && kept !== null && !e.tools.length) continue;
      if (e.type === "round") { if (kept) yield { type: "text", text: kept }; kept = null; yield e; if (e.tools.some(t => HOLDS.test(t))) kept = ""; }
      else if (e.type === "text" && kept !== null) kept += e.text;
      else if (e.type === "again" && kept !== null) kept = "";
      else if (e.type === "end") {
        if (kept !== null) {
          const { ask } = await this.ctx.call<{ ask: Asked | null }>("pkm.chat", "manager.asking", {}).catch(() => ({ ask: null }));
          const at = ask ? kept.lastIndexOf(ask.say) : -1, words = at < 0 ? kept : kept.slice(0, at);
          // Not found in the answer: it is not read as part of it, and nobody is asked. The page of the Chat has it.
          if (ask && at >= 0 && !signal.aborted) this.asked = ask;
          if (words.trim()) yield { type: "text", text: words };
        }
        yield e;
      } else yield e;
    }
  }
  takeAsked(): Asked | null { const a = this.asked; this.asked = null; return a; }
  read(hash: string) { return this.ctx.call<{ listening: boolean }>("pkm.chat", "manager.read", { hash }); }
  answer(hash: string, heard: Heard) { return this.ctx.call<Verdict>("pkm.chat", "manager.answer", { hash, ...heard }, { deadlineMs: 90_000 }); }

  /** Something for him that no question of his brought: a result (`report`), or that something was not sent. */
  onTell(on: (text: string, report: boolean) => void) { this.tellHim = on; }
  static event(event: PkmEvent) {
    const p = event.payload as { chatId?: string; replyId?: string; outcome?: string; say?: string; report?: boolean } | undefined;
    for (const m of ManagerCallee.here) {
      if (event.topic === "chat.manager.say" && typeof p?.say === "string") m.tellHim(p.say, p.report === true);
      else if (event.topic === "pkm.chat.reply.end" && p?.chatId === m.id && p.replyId) void m.report(p.replyId).catch(() => undefined);
    }
  }
  private async report(replyId: string) {
    const { messages } = await this.ctx.call<{ messages: Array<{ id: string; role: string; content: string; inputId?: string; taskReport?: boolean }> }>("pkm.chat", "get", { chatId: this.id, light: true });
    const reply = messages.find(m => m.id === replyId), input = messages.find(m => m.id === reply?.inputId);
    if (input?.taskReport && reply!.content.trim()) this.tellHim(reply!.content, true);
  }
}
