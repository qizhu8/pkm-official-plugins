/**
 * The user's own chat in Microsoft Teams, for a plugin the user allows it (`pkm.desktop` `teams.*`, privilege
 * `desktop.teams`): read what they write there, write an answer there. Nothing else can be asked for: the chat, the way and
 * the address are fixed here and in the helper, which runs as its own process with this one ability (`--teams`).
 *
 * The user allows it once, on PKM's approval card, for one address. It ends when it is turned off, with `stop-all`, with the
 * emergency stop of a task, and when the address turns out not to be theirs.
 */
import type { PluginContext } from "@pkm/sdk";
import { refuse, shownName, type Asker } from "./asker.js";
import type { HelperLink } from "./link.js";

export const PRIVILEGE = "desktop.teams";
/** The chat of a person with themselves; Teams gives it the same id for everyone. */
export const OWN_CHAT = "48:notes";
/** Nobody touched the computer for so long. */
const IDLE_MS = 60_000;
const ASK_MS = 15 * 60_000;
const READ_MS = 20_000;
const MAX_WAIT_MS = 30_000;
/** Longer than the helper's own limits together. */
const SEND_MS = 90_000;
/** Without requests the helper ends. */
const REST_MS = 2 * 60_000;

/** `proven`: this address led to the own chat, so an answer may go there without opening the chat first. */
interface Access { address: string; approval?: string; allowedAt?: number; proven?: boolean }
export type AccessState = "off" | "asked" | "allowed" | "denied";
/** `left`: a text of PKM is in the editor, not sent. `times`: ms since it began. */
export interface SendResult { state: string; left: boolean; locked?: boolean; times?: Record<string, number> }
export interface ReadResult { state: string; messages: Array<{ id: number; text?: string }>; delivered?: boolean; readMs?: number }

export class TeamsAccess {
  private link: Promise<HelperLink> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private rest: NodeJS.Timeout | undefined;

  constructor(private readonly ctx: () => PluginContext, private readonly start: () => Promise<HelperLink>, private readonly busy: () => boolean) {}

  private key(plugin: string) { return `teams:${plugin}`; }
  private async get(plugin: string): Promise<Access | null> {
    return (await this.ctx().store.get<Access>(this.key(plugin)))?.value ?? null;
  }
  private async put(plugin: string, value: Access | null) {
    await this.ctx().store.commit({ changes: [{ key: this.key(plugin), value }] });
  }

  /** What is allowed now. The approval itself is asked, so a decision made while PKM restarted counts too. */
  async state(asker: Asker): Promise<{ access: AccessState; address?: string }> {
    const a = await this.get(asker.id);
    if (!a) return { access: "off" };
    if (a.allowedAt) return { access: "allowed", address: a.address };
    const { state } = await this.ctx().call<{ state: string }>("pkm.approvals", "get", { id: a.approval }, { deadlineMs: 10_000 }).catch(() => ({ state: "gone" }));
    if (state === "pending") return { access: "asked", address: a.address };
    if (state === "approved") {
      await this.put(asker.id, { address: a.address, allowedAt: Date.now() });
      return { access: "allowed", address: a.address };
    }
    await this.put(asker.id, null);
    return { access: "denied" };
  }

  /** Ask the user, for this address. */
  async ask(asker: Asker, to: unknown): Promise<{ access: AccessState; address?: string }> {
    const address = String(to ?? "").trim().toLowerCase();
    if (address.length > 200 || !/^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(address)) throw refuse("invalid", "address must be an e-mail address");
    const now = await this.state(asker);
    if ((now.access === "asked" || now.access === "allowed") && now.address === address) return now;
    await this.end(asker);
    const by = shownName(asker);
    const title = { en: `${by} wants to read and answer your own chat in Microsoft Teams`, "zh-hans": `${by} 想读取你在 Microsoft Teams 里与自己的聊天，并在那里回答` };
    const approval = await this.ctx().call<{ id: string }>("pkm.approvals", "request", {
      title: title.en, action: PRIVILEGE, resource: asker.id, arguments: { plugin: asker.id, address }, operationId: `teams:${asker.id}:${Date.now()}`, timeoutMs: ASK_MS,
      detail: {
        title, feature: { en: "Desktop Control", "zh-hans": "桌面操控" }, kind: "write", grant: "write",
        action: {
          en: `Reads what you write in your own chat (${address}) in the Teams window on this computer, and writes answers there. Only this chat. No mouse, no keyboard, no pictures of the screen. To answer, it brings Teams to the front, only while nobody uses the computer. Until you turn it off.`,
          "zh-hans": `读取你在这台电脑的 Teams 窗口里写给自己（${address}）的消息，并在那里写回答。只限这个聊天。不用鼠标和键盘，不截屏。回答时会把 Teams 放到最前面，且只在没有人用电脑时进行。直到你关闭为止。`,
        },
        target: { en: "Microsoft Teams on this computer: your own chat", "zh-hans": "这台电脑上的 Microsoft Teams：你与自己的聊天" },
        askedBy: { kind: "plugin", name: by, names: { en: by, "zh-hans": by } }, task: { kind: "adhoc" },
      } });
    await this.put(asker.id, { address, approval: approval.id });
    return { access: "asked", address };
  }

  /** No more access; what runs is stopped at once. */
  async end(asker: { id: string }) {
    const a = await this.get(asker.id);
    if (!a) return;
    await this.put(asker.id, null);
    if (a.approval) await this.ctx().call("pkm.approvals", "cancel", { id: a.approval }, { deadlineMs: 5000 }).catch(() => undefined);
    await this.stop();
  }
  /** The same for every plugin. */
  async endAll(): Promise<number> {
    const { entries } = await this.ctx().store.list({ prefix: "teams:", limit: 100 });
    for (const e of entries) await this.end({ id: e.key.slice("teams:".length) });
    return entries.length;
  }
  /** Ends the helper, also in the middle of an answer. */
  async stop() {
    clearTimeout(this.rest);
    const link = this.link;
    this.link = null;
    if (link) await link.then(l => l.kill(), () => undefined);
  }

  /** The user's Windows sign-in name, when it is an address: to be confirmed by them. */
  async suggest(): Promise<string | null> {
    return (await this.request<{ address: string | null }>("address", {}, READ_MS)).address;
  }

  private async allowed(asker: Asker) {
    const now = await this.state(asker);
    if (now.access !== "allowed") throw refuse("not-allowed", "the user did not allow this, or turned it off");
    return now.address!;
  }

  /**
   * Messages newer than `after` (ms since 1970, which is also their id); long ones without their text. Waits up to `waitMs`
   * for one, or until the state is no longer `known`.
   */
  async read(asker: Asker, p: { after?: unknown; known?: unknown; waitMs?: unknown }): Promise<ReadResult> {
    await this.allowed(asker);
    if (!Number.isSafeInteger(p.after) || (p.after as number) < 0) throw refuse("invalid", "after must be a time in ms");
    const waitMs = Math.min(Math.max(Number(p.waitMs) || 0, 0), MAX_WAIT_MS);
    const out = await this.request<ReadResult>("wait", { after: p.after, known: String(p.known ?? ""), waitMs }, waitMs + READ_MS);
    await this.allowed(asker);
    return out;
  }

  async send(asker: Asker, text: unknown): Promise<SendResult> {
    const to = await this.allowed(asker);
    if (typeof text !== "string" || !text) throw refuse("invalid", "text is required");
    // A task may wait for the user with its windows open.
    if (this.busy()) return { state: "in-use", left: false };
    const out = await this.request<SendResult>("send", { to, text, idleMs: IDLE_MS, known: (await this.get(asker.id))?.proven === true }, SEND_MS);
    if (out.state === "wrong-address") await this.end(asker);
    else if (["sent", "pending"].includes(out.state)) {
      const a = await this.get(asker.id);
      if (a?.address === to && !a.proven) await this.put(asker.id, { ...a, proven: true });
    }
    return out;
  }

  private request<T>(op: string, params: Record<string, unknown>, ms: number): Promise<T> {
    const run = async () => {
      clearTimeout(this.rest);
      const starting = this.link ??= this.start();
      try {
        const link = await starting;
        return await link.request<T>(op, params, ms);
      } catch (error) {
        // A helper that hangs (Teams does not answer) or ended: the next request gets a new one.
        const link = await starting.catch(() => null);
        if (this.link === starting && (!link || !link.alive || /did not answer/.test((error as Error).message))) await this.stop();
        throw error;
      } finally {
        if (this.link !== null) { this.rest = setTimeout(() => void this.stop(), REST_MS); this.rest.unref?.(); }
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
