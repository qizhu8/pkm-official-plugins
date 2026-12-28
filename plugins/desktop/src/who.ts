/**
 * Who asked for a task, for the card ("Asked by Linux (A6000-CG2)") and to know whether the next task is from the same
 * one. Every way to start a task has exactly one question to the user, this card, so everything another question would
 * have said must be on it.
 *
 * Nothing a caller writes about itself counts. The kernel stamps which machine of the Portal network, which turn of a PKM
 * Chat or which agent session is behind the call; Portal and PKM Chat know the names. A plugin: asker.ts.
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

const SHORT = { en: { chat: "this Chat", agent: "this agent", chatNamed: (t: string) => `the Chat “${t}”`, plain: "PKM Chat", someAgent: "an agent on this computer", elsewhere: "an agent on another computer" },
  "zh-hans": { chat: "这个 Chat", agent: "这个智能体", chatNamed: (t: string) => `Chat“${t}”`, plain: "PKM Chat", someAgent: "这台电脑上的一个智能体", elsewhere: "另一台电脑上的一个智能体" } };

const PORTAL = "pkm.portal-network", CHAT = "pkm.chat";
/** `mcp:external/copilot:1a2b` → `copilot`. */
const agentName = (actor: string | null | undefined) => clean(/^mcp:(?:[^/]*\/)?([^:/]+)/.exec(actor ?? "")?.[1] ?? /^agent:(.+)$/.exec(actor ?? "")?.[1] ?? "", 40);
const from = (info: CallInfo, id: string) => info.caller === id || info.actor === `plugin:${id}`;
export const isPortal = (info: CallInfo) => from(info, PORTAL);
export const isChat = (info: CallInfo) => from(info, CHAT);

/** The kernel's stamp of the agent behind a call (`AgentClient` of SDK 1.106). */
interface Client { id?: string; session?: string; peer?: string; execution?: { id: string; owner: string } }

export async function whoAsks(ctx: PluginContext, info: CallInfo, lang: Lang): Promise<Who> {
  const w = SHORT[lang], client = (info as { client?: Client | null }).client ?? {};
  if (isPortal(info)) {
    // An older kernel does not say which machine.
    const known = client.peer ? await ctx.call<{ identity?: { alias?: string; machine?: string } }>("pkm.portal", "nodes.card", { node: client.peer }, { deadlineMs: 5000 }).catch(() => null) : null;
    const alias = clean(known?.identity?.alias, 40), machine = clean(known?.identity?.machine, 40);
    if (!client.peer || !alias && !machine) return { ...(client.peer ? { key: `machine:${client.peer}` } : {}), name: w.elsewhere, short: w.agent, kind: "machine" };
    const name = !alias ? machine : machine && machine.toLowerCase() !== alias.toLowerCase() ? `${alias} (${machine})` : alias;
    return { key: `machine:${client.peer}`, name, short: name, kind: "machine" };
  }
  if (isChat(info)) {
    const turn = client.execution?.owner === CHAT ? client.execution.id : undefined;
    const r = turn ? await ctx.call<{ chat?: { id: string; title?: string } | null }>("pkm.chat", "desktop.asker", { executionId: turn }, { deadlineMs: 5000 }).catch(() => null) : null;
    const title = clean(r?.chat?.title, 60);
    return { ...(r?.chat?.id ? { key: `chat:${r.chat.id}` } : {}), name: title ? w.chatNamed(title) : w.plain, short: w.chat, kind: "chat" };
  }
  const agent = agentName(info.origin ?? info.actor), session = client.session ?? client.id;
  return { ...(session ? { key: `session:${session}` } : {}), name: agent || w.someAgent, short: w.agent, kind: "agent" };
}

const REFUSED_MS = 10 * 60_000;
/**
 * After the user said no to another machine it cannot ask again for a while. The card is the only question for those, so
 * Portal's own rest after a no does not count here.
 */
export class Refused {
  private readonly until = new Map<string, number>();
  say(who: Who | undefined, now = Date.now()) { if (who?.kind === "machine") this.until.set(who.key ?? "machine", now + REFUSED_MS); }
  /** Minutes left, 0: it may ask. */
  minutes(who: Who | undefined, now = Date.now()): number {
    return who?.kind === "machine" ? Math.max(0, Math.ceil(((this.until.get(who.key ?? "machine") ?? 0) - now) / 60_000)) : 0;
  }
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
