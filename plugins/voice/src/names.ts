/** The names PKM knows and the user says: his Chats, their folders, rooms and who is in them. Asked for when he begins to talk; only kept in memory. */
import type { PluginContext } from "@pkm/sdk";
import path from "node:path";
import { Terms } from "./core/terms.js";

const FRESH_MS = 5 * 60_000;
export class Names {
  terms = new Terms();
  private at = 0;
  private asking: Promise<void> | null = null;
  constructor(private readonly ctx: PluginContext) {}
  /** Without waiting: the words of the trade are always there, the names a moment later. */
  refresh(): Promise<void> {
    if (Date.now() - this.at < FRESH_MS) return Promise.resolve();
    return this.asking ??= this.ask().finally(() => { this.asking = null; });
  }
  private async ask() {
    const get = (capability: string, method: string) => this.ctx.call<any>(capability, method, {}, { deadlineMs: 5000 }).catch(() => null);
    const [chats, rooms] = await Promise.all([get("pkm.chat", "list"), get("pkm.chatroom", "rooms.overview")]);
    const list = ((chats?.chats ?? []) as any[]).filter(c => !c.trashedAt).sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? ""))).slice(0, 60);
    const names = [...list.map(c => c.title), ...list.map(c => typeof c.workspace === "string" ? path.basename(c.workspace) : typeof c.workspace?.path === "string" ? path.basename(c.workspace.path) : ""), ...((rooms?.connections ?? []) as any[]).map(r => r.room)];
    this.terms = new Terms(names.filter((n): n is string => typeof n === "string" && !!n));
    this.at = Date.now();
  }
}
