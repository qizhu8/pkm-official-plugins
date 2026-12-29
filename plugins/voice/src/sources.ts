/** What happened in PKM, as things to say. Only names and results: no contents of approvals, no secrets, nothing stored. */
import type { PkmEvent, PluginContext } from "@pkm/sdk";
import { firstSentence, type Item } from "./core/brief.js";
import { codeOf, type Lang, languageOf } from "./core/language.js";

type Text = string | Record<string, string> | undefined;
const say = (t: Text, lang: Lang): string => !t ? "" : typeof t === "string" ? t : (lang === "zh" ? t["zh-hans"] ?? t.zh : Object.entries(t).find(([k]) => codeOf(k) === lang)?.[1]) ?? t.en ?? Object.values(t)[0] ?? "";
/** The language to say it in: PKM's own when it has a text in it, else that of the text. */
const inLang = (t: Text, ui: Lang | null): { text: string; lang: Lang } => { const text = say(t, ui ?? "en"); return { text, lang: languageOf(text, ui ?? "en") }; };

interface Entry { key: string; owner?: string; ref?: string; openedAt?: string; severity?: string; reason?: Text; requiresAction?: boolean; waiting?: boolean; seen?: boolean; visible?: boolean; muted?: boolean; approvalId?: string; ask?: { kind?: string; title?: Text; from?: { name?: Text } } }
/** A Chat's own long name is what the user calls it; without one: "A Chat". */
const LONG_MS = 60_000;

export class Sources {
  private readonly pending = new Map<string, { title: string; at: number }>();
  constructor(private readonly ctx: PluginContext, private readonly ui: () => Promise<Lang | null>, private readonly add: (item: Item) => string, private readonly drop: (key: string) => void) {}

  private list() { return this.ctx.call<{ items?: Entry[]; mutes?: Array<{ approvals?: string[] }> }>("pkm.attention", "list", { asks: true }, { deadlineMs: 10_000 }).catch(() => null); }
  private keeping: Promise<unknown> = Promise.resolve();
  /** Which of these were not told before; they count as told from now on. Only ids are kept. */
  private news(ids: string[]): Promise<Set<string>> {
    const work = this.keeping.then(async () => {
      const told = (await this.ctx.store.get<string[]>("told")).value ?? [], fresh = ids.filter(id => !told.includes(id));
      if (fresh.length) await this.ctx.store.commit({ changes: [{ key: "told", value: [...told, ...fresh].slice(-400) }] });
      return new Set(fresh);
    });
    this.keeping = work.catch(() => undefined);
    return work;
  }
  private waiting = new Set<string>();

  /** Needs You: what waits for the user and was not told yet; muted entries are not in the list. `quietly`: only remember what is there (when switched on). */
  async needs(quietly = false): Promise<void> {
    const list = await this.list();
    if (!list?.items) return;
    const open = list.items.filter(i => (i.requiresAction || i.waiting) && i.visible !== false && !i.muted), ui = await this.ui();
    const idOf = (i: Entry) => i.approvalId ? `approval:${i.approvalId}` : `need:${i.key}#${i.ref ?? i.openedAt ?? ""}`;
    const now = new Set(open.map(idOf)), fresh = await this.news([...now]);
    // Answered or muted before it was said.
    for (const id of this.waiting) if (!now.has(id)) this.drop(id);
    this.waiting = now;
    if (quietly) return;
    for (const i of open) {
      if (!fresh.has(idOf(i))) continue;
      const title = inLang(i.ask?.title ?? i.reason, ui), name = say(i.ask?.from?.name, title.lang);
      this.add({ kind: "needs", key: idOf(i), ...(name ? { name } : {}), text: title.text, lang: title.lang, at: Date.now() });
    }
  }

  /** Approvals that are not (yet) in Needs You's list: the title, never what is in it. Many are decided by a rule at once. */
  approval(event: PkmEvent): void {
    const a = event.payload as { id?: string; state?: string; title?: string; owner?: string } | undefined;
    if (event.kind !== "event" || !a?.id) return;
    const key = `approval:${a.id}`;
    if (a.state !== "pending") { this.pending.delete(a.id); this.drop(key); return; }
    if (a.owner === this.ctx.id) return;
    this.pending.set(a.id, { title: String(a.title ?? ""), at: Date.now() });
    const t = setTimeout(async () => {
      const p = this.pending.get(a.id!), muted = p && (await this.list())?.mutes?.some(m => m.approvals?.includes(a.id!));
      if (!this.pending.delete(a.id!) || !p || muted || !(await this.news([key])).size) return;
      this.add({ kind: "needs", key, text: p.title, lang: languageOf(p.title), at: Date.now() });
    }, 2500);
    t.unref?.();
  }

  private async lastReply(chatId: string): Promise<{ title: string; reply: any; chat: any } | null> {
    try { const r = await this.ctx.call<any>("pkm.chat", "get", { chatId, light: true }); return { title: String(r.chat.title ?? ""), chat: r.chat, reply: r.messages.filter((m: any) => m.role === "assistant").at(-1) ?? null }; } catch { return null; }
  }
  /** A Chat has nothing more to do. Told when it took longer than a minute, or failed: for a quick answer the user is there. */
  async chat(event: PkmEvent, options: { done: boolean; replies: Set<string>; readReply(title: string, text: string, key: string): void }): Promise<void> {
    const p = (event.payload ?? {}) as { sessionId?: unknown; outcome?: unknown };
    if (event.kind !== "event" || typeof p.sessionId !== "string") return;
    const watched = options.replies.has(p.sessionId);
    if (!options.done && !watched) return;
    const last = await this.lastReply(p.sessionId);
    if (!last?.reply || last.chat.worker || last.chat.lifetime?.kind === "temporary" && !watched) return;
    const { reply, title } = last, key = `chat:${p.sessionId}:${reply.id}`, text = String(reply.content ?? "");
    if (watched && reply.status === "complete" && text.trim()) return options.readReply(title, text, key);
    if (!options.done || reply.status === "cancelled" || reply.status === "streaming") return;
    const failed = reply.status === "failed", ms = Number(reply.elapsedMs ?? 0);
    if (!failed && ms < LONG_MS) return;
    const result = failed ? "" : firstSentence(text), lang = languageOf(result || title);
    this.add({ kind: failed ? "failed" : "done", key, name: title || (lang === "zh" ? "一个对话" : "A Chat"), ...(result ? { text: result } : {}), lang, at: Date.now() });
  }
  async action(event: PkmEvent): Promise<void> {
    const p = (event.payload ?? {}) as { runId?: unknown; actionId?: unknown; state?: unknown };
    if (event.kind !== "event" || p.state !== "succeeded" && p.state !== "failed") return;
    const name = String(p.actionId ?? "").split("/").pop()!.replace(/[-_.]+/g, " "), lang = await this.ui() ?? languageOf(name);
    this.add({ kind: p.state === "failed" ? "failed" : "done", key: `action:${String(p.runId)}`, name, lang, at: Date.now() });
  }
  async job(event: PkmEvent): Promise<void> {
    const p = (event.payload ?? {}) as { kind?: string; status?: unknown; requestId?: unknown; correlation?: { system?: string; job_id?: string } };
    if (event.kind !== "event" || p.kind !== "job-status") return;
    const status = String(p.status ?? ""), failed = /\b(fail\w*|error|crash\w*|abort\w*|oom|killed)\b/i.test(status);
    if (!failed && !/\b(complet\w*|finish\w*|succe\w*|done|pass\w*)\b/i.test(status)) return;
    const id = String(p.correlation?.job_id ?? ""), lang = await this.ui() ?? "en";
    // A job's id is a number nobody wants to hear: the system it runs on, and the id only when it is a word.
    const name = [p.correlation?.system, /^[A-Za-z][A-Za-z _-]{1,30}$/.test(id) ? id : ""].filter(Boolean).join(" ") || (lang === "zh" ? "作业" : "The job");
    this.add({ kind: failed ? "failed" : "done", key: `job:${id || String(p.requestId)}:${failed ? "failed" : "done"}`, name, lang, at: Date.now() });
  }
}
