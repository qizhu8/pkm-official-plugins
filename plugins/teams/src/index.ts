/**
 * pkm.teams: Microsoft Teams for PKM, through a hidden browser of PKM's own. The user's Teams window is never touched.
 * The user chooses chats; PKM tells them when something new is in one. DESIGN.md has the whole; README.md is for the user.
 *
 * - `service.ts`: the connection; `listen.ts`: the chosen chats; `read.ts` and `check.ts`: what runs in the Teams page.
 */
import { definePlugin, PkmCallError, type CallInfo, type PkmEvent, type PluginContext } from "@pkm/sdk";
import { Connection, TeamsError, type Options } from "./service.js";

/** For tests. */
export { Connection } from "./service.js";
export { inspect, leaks, WORDS } from "./check.js";
export { Listener } from "./listen.js";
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
const user = <T>(work: (c: Connection, p: Record<string, unknown>) => Promise<T>) => async (p: unknown, ctx: PluginContext, call: CallInfo) => {
  atComputer(call);
  try { return await work(connectionOf(ctx), (p ?? {}) as Record<string, unknown>); }
  catch (error) { throw error instanceof TeamsError ? new PkmCallError("failed", error.message, error.reason) : error; }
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
      listen: user(async (c, p) => { await c.listen(String(p.id ?? "").slice(0, 300), p.on === true); return c.state(); }),
      forget: user(async c => { await c.listener.forget(); return c.state(); }),
      seen: user(async c => { await c.listener.seen(); return {}; }),
      check: user(c => c.check()),
    },
  },
  events: {
    "realbrowser.app.changed": async (event: PkmEvent, ctx) => { if (event.kind === "event" && (event.payload as { plugin?: string } | undefined)?.plugin === ctx.id) void connectionOf(ctx).step(); },
  },
  timers: { look: async (_t, ctx) => connectionOf(ctx).step() },
});
