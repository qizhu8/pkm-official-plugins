/**
 * Who asked for a task, for the card ("Asked by Linux (A6000-CG2), agent copilot") and to know whether the next task is
 * from the same one. Every way to start a task has exactly one question to the user, this card, so everything another
 * question would have said must be on it.
 *
 * Nothing a caller writes about itself counts: a machine of the Portal network is named by pkm.portal-network, a Chat by
 * pkm.chat, an agent on this computer by the kernel's stamp, a plugin by the kernel's record (asker.ts).
 */
import type { CallInfo, PluginContext } from "@pkm/sdk";
import { clean } from "./request.js";
import type { Lang } from "./text.js";

export interface Who {
  /** The same one again has the same key; none: it is not known well enough to allow its next tasks too. */
  key?: string;
  name: string;
  /** How the next tasks' owner is called: "this Chat". */
  short: string;
  kind: "chat" | "machine" | "agent" | "plugin";
}

const SHORT = { en: { chat: "this Chat", agent: "this agent", chatNamed: (t: string) => `the Chat “${t}”`, plain: "PKM Chat", someAgent: "an agent on this computer", elsewhere: "an agent on another of your computers", agentAt: (a: string) => `, agent ${a}` },
  "zh-hans": { chat: "这个 Chat", agent: "这个智能体", chatNamed: (t: string) => `Chat“${t}”`, plain: "PKM Chat", someAgent: "这台电脑上的一个智能体", elsewhere: "你另一台电脑上的一个智能体", agentAt: (a: string) => `，智能体 ${a}` } };

const PORTAL = "pkm.portal-network", CHAT = "pkm.chat";
/** `mcp:external/copilot:1a2b` → `copilot`. */
const agentName = (actor: string | null | undefined) => clean(/^mcp:(?:[^/]*\/)?([^:/]+)/.exec(actor ?? "")?.[1] ?? /^agent:(.+)$/.exec(actor ?? "")?.[1] ?? "", 40);
const from = (info: CallInfo, id: string) => info.caller === id || info.actor === `plugin:${id}`;
export const isPortal = (info: CallInfo) => from(info, PORTAL);
export const isChat = (info: CallInfo) => from(info, CHAT);

export async function whoAsks(ctx: PluginContext, info: CallInfo, tool: string, args: unknown, lang: Lang): Promise<Who> {
  const w = SHORT[lang];
  if (isPortal(info)) {
    // Which machine this call is for: only Portal knows. An older PKM cannot say it.
    const r = await ctx.call<{ from?: { hostId: string; alias: string; machine: string; user?: string; actor?: string } | null }>("pkm.portal", "call.from", { tool, arguments: args ?? {} }, { deadlineMs: 5000 }).catch(() => null);
    const m = r?.from;
    if (!m) return { name: w.elsewhere, short: w.agent, kind: "machine" };
    const alias = clean(m.alias, 40), machine = clean(m.machine, 40), agent = agentName(m.actor);
    const name = `${alias}${machine && machine.toLowerCase() !== alias.toLowerCase() ? ` (${machine})` : ""}`;
    return { key: `machine:${m.hostId}:${m.actor ?? ""}`, name: `${name}${agent ? w.agentAt(agent) : ""}`, short: name, kind: "machine" };
  }
  if (isChat(info)) {
    const r = await ctx.call<{ chat?: { id: string; title?: string } | null }>("pkm.chat", "desktop.asker", { arguments: args ?? {} }, { deadlineMs: 5000 }).catch(() => null);
    const title = clean(r?.chat?.title, 60);
    return { ...(r?.chat?.id ? { key: `chat:${r.chat.id}` } : {}), name: title ? w.chatNamed(title) : w.plain, short: w.chat, kind: "chat" };
  }
  const actor = info.origin ?? info.actor, agent = agentName(actor), client = (info as { client?: { id?: string; session?: string } | null }).client, session = client?.session ?? client?.id;
  return { ...(session ? { key: `session:${session}` } : {}), name: agent || w.someAgent, short: w.agent, kind: "agent" };
}

/** The user allowed the next tasks of the same asker too, until then. In memory only: it ends with PKM. */
export class NextTasks {
  private given: { key: string; until: number; apps?: string[] } | null = null;
  allow(key: string | undefined, until: number, apps: string[] | undefined) { this.given = key ? { key, until, apps } : null; }
  /** Only the same one, in time, and no more apps than the user saw then. */
  covers(who: Who | undefined, apps: string[] | undefined, now = Date.now()): number | null {
    const g = this.given;
    if (!g || !who?.key || g.key !== who.key || now >= g.until) return null;
    if (g.apps && !(apps?.length && apps.every(a => g.apps!.includes(a)))) return null;
    return g.until;
  }
  /** The user stopped something or said no. */
  end() { this.given = null; }
}
