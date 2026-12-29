/**
 * pkm.teams: Microsoft Teams for PKM, through a hidden browser of PKM's own. The user's Teams window is never touched.
 * The user chooses chats; PKM tells them what is new there, drafts an answer, answers by itself, or summarizes. In their own chat it answers `pkm`. DESIGN.md has the whole; README.md is for the user.
 *
 * - `service.ts`: the connection; `listen.ts`: the chosen chats; `draft.ts`, `rules.ts`: answers; `summary.ts`; `model.ts`, `notes.ts`; `own.ts`, `text.ts`, `status.ts`, `requests.ts`: the own chat;
 *   `write.ts`: sending; `read.ts`, `page.ts` and `check.ts`: what runs in the Teams page.
 */
import { definePlugin, isLocalUser, PkmCallError, runDetached, type CallInfo, type PkmEvent, type PluginContext } from "@pkm/sdk";
import { attentionOwner } from "@pkm/sdk/contracts/attention";
import { linkOf, TELLS, type Tell } from "./draft.js";
import { noteFolders } from "./notes.js";
import { ANSWER, TOOL } from "./status.js";
import { Connection, TeamsError, type Options } from "./service.js";

/** For tests. */
export { enough, Connection } from "./service.js";
export { inspect, leaks, WORDS } from "./check.js";
export { Listener } from "./listen.js";
export { Drafts, linkOf, tidy } from "./draft.js";
export { parseLink } from "./link.js";
export { routesOf } from "./write.js";
export { estimate, Model } from "./model.js";
export { Pictures } from "./pictures.js";
export * from "./rules.js";
export { Summaries } from "./summary.js";
export { OwnChat } from "./own.js";
export { counts, messages, parts } from "./page.js";
export { requestsOf } from "./requests.js";
export { answer, readPeer, waiting } from "./status.js";
export * from "./text.js";
export { Writer } from "./write.js";
export { chats, ready } from "./read.js";

let options: Options = {};
export const useOptions = (o: Options) => { options = o; };
const connections = new Map<string, Connection>();
export function connectionOf(ctx: PluginContext): Connection {
  let c = connections.get(ctx.dataDir);
  if (!c || c.ctx !== ctx) {
    c?.stop();
    connections.set(ctx.dataDir, c = new Connection(ctx, options));
  }
  return c;
}

/** The user in PKM's own window on this computer; not an agent, a program, another plugin or a paired phone. */
function atComputer(call: CallInfo & { device?: unknown }) {
  if (call.caller !== null || call.device || (call.actor ?? "user:local") !== "user:local") throw new PkmCallError("rejected", "This is only for you, in PKM's settings on this computer", "user-only");
}
type Work<T> = (c: Connection, p: Record<string, unknown>, ctx: PluginContext) => Promise<T>;
const text = (value: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) });
const user = <T>(work: Work<T>, allowed: (call: CallInfo) => void = atComputer) => async (p: unknown, ctx: PluginContext, call: CallInfo) => {
  allowed(call);
  try { return await work(connectionOf(ctx), (p ?? {}) as Record<string, unknown>, ctx); }
  catch (error) { throw error instanceof TeamsError ? new PkmCallError("failed", error.message, error.reason) : error; }
};

/** Drafts: also the user's own device with full access. */
const own = (call: CallInfo) => { if (!isLocalUser(call)) throw new PkmCallError("rejected", "This is only for you, at this computer", "user-only"); };
/** Only PKM's Portal, for a computer the user marked as their own. */
const mine = (work: (c: Connection, args: any, name: string) => Promise<unknown>) => async (args: any, ctx: PluginContext, call: CallInfo) => {
  const peer = args?.portalPeer;
  if (call.actor !== "plugin:pkm.portal-network" || peer?.ownership !== "mine" || typeof peer.hostId !== "string") return text({ error: "this is only for PKM on your own computers" }, true);
  return text(await work(connectionOf(ctx), args, String(peer.alias ?? "").slice(0, 40)));
};

export default definePlugin({
  async activate(ctx) {
    const c = connectionOf(ctx);
    await c.migrate();
    await c.start();
  },
  deactivate(ctx?: PluginContext) { if (ctx) { connectionOf(ctx).stop(); connections.delete(ctx.dataDir); } else for (const c of connections.values()) c.stop(); },
  capabilities: {
    "pkm.teams": {
      state: user(c => c.state()),
      connect: user(async (c, p) => { await c.connect(typeof p.browser === "string" ? p.browser : undefined); return c.state(); }),
      disconnect: user(async c => { await c.disconnect(); return c.state(); }),
      show: user(async (c, p) => { await c.show(p.account === true); return c.state(); }),
      reopen: user(async c => { await c.reopen(); return c.state(); }),
      /** Names of all chats: only for the user's own page, on this computer. */
      chats: user(c => c.chats()),
      threads: user((c, p) => c.threads(String(p.id ?? "").slice(0, 300))),
      listen: user(async (c, p) => { await c.listen(String(p.id ?? "").slice(0, 300), p); return c.state(); }),
      /** For all automatic answers: stopped or not, quiet hours, the list of what was sent. */
      auto: user(async (c, p) => {
        // When the user is told of an answer is theirs to choose; that they are told is not, whoever asks.
        if (p.tell !== undefined && !TELLS.includes(p.tell as Tell)) throw new TeamsError("always-told", "PKM always tells you when it answered for you");
        if (typeof p.stop === "boolean") await c.drafts.stop(p.stop); if (typeof p.from === "string") await c.drafts.quiet(p.from, String(p.to)); if (p.forget === true) await c.drafts.forget(); if (p.tell !== undefined) await c.drafts.tellBy(p.tell as Tell); return c.state();
      }),
      /** More time for "Answer by PKM" in one chat, from now. */
      extend: user(async (c, p) => { await c.extend(String(p.id ?? "").slice(0, 300), p.days); return c.state(); }),
      /** The user has read what the update changed. */
      noted: user(async c => { await c.noted(); return c.state(); }),
      section: user(async (c, p) => { await c.section(String(p.id ?? "").slice(0, 300), p.mode); return c.state(); }),
      /** The search for something to add: words of a thread, or a pasted link. `load`: opens it in the hidden page when Teams has not stored it. */
      find: user((c, p) => c.find(String(p.text ?? "").slice(0, 2000), p.load === true)),
      try: user((c, p) => c.tryIt(String(p.id ?? "").slice(0, 300), String(p.text ?? ""), p.me === true)),
      looked: user(async c => { await c.drafts.looked(); return {}; }),
      /**
       * For other parts of PKM, such as a spoken report: what was written in the user's name since a time, and what was not although it was
       * switched on. Counts, names of chats, times, links. Never a text: that is for the user's own page and own chat.
       */
      answers: async (p: unknown, ctx: PluginContext, call: CallInfo) => {
        if (call.caller ? !/^pkm\.[a-z0-9-]+$/.test(call.caller) : !isLocalUser(call)) throw new PkmCallError("rejected", "This is for the user and PKM's own plugins", "user-only");
        const since = Number((p as { since?: unknown } | null)?.since) || new Date().setHours(0, 0, 0, 0), a = await connectionOf(ctx).drafts.answers(since);
        return { since, sent: a.sent.map(s => ({ chat: s.name, at: s.at, by: s.by ?? "auto", link: linkOf(s.chat, s.message) })), notAnswered: a.missed.map(m => ({ chat: m.name, at: m.at, state: m.state, link: linkOf(m.chat, m.basis) })) };
      },
      /** Stays open (0), or opens every so many minutes. */
      runs: user(async (c, p) => { if (typeof p.rare === "boolean") await c.lookLess(p.rare); if (typeof p.every === "number") await c.runs(p.every); return c.state(); }),
      measure: user(async c => { await c.measureMemory(); return c.state(); }),
      /** A chat set to "Answer by PKM" with a version that could not send. */
      begin: user(async (c, p) => { await c.begin(String(p.id ?? "").slice(0, 300), p.yes === true); return c.state(); }),
      folders: user(async (_c, _p, ctx) => ({ folders: await noteFolders(ctx) })),
      summarize: user(async (c, p) => { await c.summarize(String(p.id ?? "").slice(0, 300), typeof p.span === "number" ? p.span : p.span === "today" || p.span === "week" || p.span === "new" ? p.span : "read", p.older === true); return c.state(); }),
      summaries: user(async (c, p) => { if (typeof p.daily === "string") await c.summaries.setDaily(p.daily); if (typeof p.drop === "string") await c.summaries.drop(p.drop); return c.state(); }),
      /** The own chat; `there`: other computers of the user may pass on answers for this one. */
      own: user(async (c, p) => { if (typeof p.there === "boolean") await c.own.allowThere(p.there); else await c.switchOwn(p.on === true); return c.state(); }),
      drafts: user(c => c.drafts.state(), own),
      "draft.send": user(async (c, p) => ({ result: await c.drafts.send(String(p.id ?? ""), String(p.text ?? "")), ...await c.drafts.state() }), own),
      "draft.drop": user(async (c, p) => { await c.drafts.drop(String(p.id ?? "")); return c.drafts.state(); }, own),
      "draft.renew": user(async (c, p) => { await c.drafts.renew(String(p.id ?? "")); return c.drafts.state(); }, own),
      models: user(c => c.model.list()),
      model: user(async (c, p) => { if (typeof p.tokens === "number" || typeof p.credits === "number") await c.model.setLimit({ ...(typeof p.tokens === "number" ? { tokens: p.tokens } : {}), ...(typeof p.credits === "number" ? { credits: p.credits } : {}) }); if (typeof p.model === "string") await c.model.pick(p.model); if (typeof p.pictures === "boolean") await c.model.look(p.pictures); return c.model.list(); }),
      "draft.hold": user(async (c, p) => { await c.drafts.hold(String(p.id ?? "")); return c.drafts.state(); }, own),
      test: user(async c => { await c.sendTest(); return c.state(); }),
      /** As read or unread, because the user pressed it: one chat, or those of a summary. */
      mark: user(async (c, p) => ({ marks: await c.mark(p.as === "unread" ? "unread" : "read", { ...(typeof p.summary === "string" ? { summary: p.summary, ...(typeof p.chat === "string" ? { chat: p.chat } : {}) } : { id: String(p.id ?? "").slice(0, 300) }) }), ...await c.state() })),
      forget: user(async c => { await c.listener.forget(); return c.state(); }),
      seen: user(async c => { await c.listener.seen(); await c.summaries.seen(); return {}; }),
      check: user(c => c.check()),
    },
    "pkm.attention.owner": attentionOwner<PluginContext>((a, ctx) => connectionOf(ctx).drafts.respond(a)),
  },
  tools: {
    /** The user's other computers ask how this one is, and say whether they answer in Teams. */
    [TOOL]: mine(async (c, args, name) => { await c.own.heard({ on: args.on === true, since: Number.isFinite(args.since) ? args.since : 0 }, name); return c.own.here(); }),
    /** They pass on the user's answer. PKM's own rules for answers from elsewhere decide here again. */
    [ANSWER]: mine((c, args) => runDetached(async () => ({ outcome: await c.own.answerHere(args) }))),
  },
  events: {
    "realbrowser.app.changed": async (event: PkmEvent, ctx) => { if (event.kind === "event" && (event.payload as { plugin?: string } | undefined)?.plugin === ctx.id) void connectionOf(ctx).poke(); },
  },
  timers: { look: async (_t, ctx) => connectionOf(ctx).step() },
});
