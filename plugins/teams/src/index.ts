/**
 * pkm.teams — answer PKM from Microsoft Teams. See README.md.
 *
 * - `requests.ts`, `answers.ts`: which requests are sent, what of them, and how an answer is applied (know nothing of Teams);
 * - `card.ts`: the Adaptive Card; `folder.ts`, `folder-helper.ts`: cards and answers as files in the user's OneDrive;
 * - `flow.ts`, `setup-task.ts`: the user's Power Automate flow, and how Desktop Control makes it;
 * - `service.ts`: state, set-up and the loop on one computer, and sending for the user's other computers.
 */
import { definePlugin, PkmCallError, type CallInfo, type PkmEvent, type PluginContext } from "@pkm/sdk";
import { FolderError } from "./folder.js";
import { Teams, TeamsError, TOOL, type Options } from "./service.js";

/** For tests: the parts. */
export * from "./core.js";
export { answerOf, chatOf, chatUrl, cloudPath } from "./folder.js";
export { flowPackage, packageFiles } from "./flow.js";
export { setUpTask } from "./setup-task.js";

const all = new Map<string, Teams>();
export function teamsOf(ctx: PluginContext): Teams {
  let t = all.get(ctx.dataDir);
  if (!t || t.ctx !== ctx) all.set(ctx.dataDir, t = new Teams(ctx, options));
  return t;
}
let options: Options = {};
/** Tests: a clock and a name for what is created from now on. */
export const useOptions = (o: Options) => { options = o; };

/** The user in PKM's own window on this computer; not an agent, a program, another plugin or a paired phone. */
function atComputer(call: CallInfo & { device?: unknown }) {
  if (call.caller !== null || call.device || (call.actor ?? "user:local") !== "user:local") throw new PkmCallError("rejected", "Teams is set up by you, in PKM's settings on this computer", "user-only");
}
const tell = (error: unknown): never => {
  if (error instanceof TeamsError || error instanceof FolderError) throw new PkmCallError("failed", error.message, error.reason);
  throw error;
};
const user = (work: (t: Teams, p: Record<string, any>) => Promise<unknown>) => async (p: unknown, ctx: PluginContext, call: CallInfo) => {
  atComputer(call);
  const t = teamsOf(ctx);
  try { const value = await work(t, (p ?? {}) as Record<string, any>); return { ...(value && typeof value === "object" ? value : {}), state: await t.state() }; } catch (error) { return tell(error); }
};
const text = (value: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) });
const changed = async (_event: PkmEvent, ctx: PluginContext) => { const t = teamsOf(ctx); if ((await t.config()).on) await t.soon(); };
const desktop = async (event: PkmEvent, ctx: PluginContext) => {
  if (event.kind !== "event") return;
  try { await teamsOf(ctx).desktopChanged((event.payload ?? {}) as Record<string, unknown>); } catch (error) { ctx.log.warn(`after setting up: ${(error as Error).message}`); }
};

export default definePlugin({
  async activate(ctx) { const t = teamsOf(ctx), c = await t.config(); if (c.on || c.test && !c.test.answeredAt) await t.soon(); },
  capabilities: {
    "pkm.teams": {
      state: async (_p, ctx) => teamsOf(ctx).state(),
      /** For Phone notifications: where a tap leads, and for which requests (README › The link in a notification). */
      shows: async (p, ctx, call) => {
        if (call.caller !== null && call.caller !== "pkm.phone-notify") throw new PkmCallError("rejected", "only for Phone notifications", "not-allowed");
        return teamsOf(ctx).shows((Array.isArray(p?.keys) ? p.keys : []).filter((k: unknown) => typeof k === "string").slice(0, 500));
      },
      computers: async (_p, ctx) => ({ computers: await teamsOf(ctx).computers() }),
      prepare: user((t, p) => t.prepare(p)),
      "desktop.start": user(t => t.startDesktop()),
      "desktop.stop": user(t => t.stopDesktop()),
      test: user(t => t.test()),
      confirm: user((t, p) => t.confirm(p.yes === true)),
      turn: user((t, p) => t.turn(p.on === true)),
      take: user(t => t.take()),
      use: user((t, p) => t.use({ hostId: String(p.hostId ?? ""), alias: String(p.alias ?? "") })),
    },
  },
  tools: {
    [TOOL]: async (args: any, ctx, call) => {
      const peer = args?.portalPeer;
      if (call.actor !== "plugin:pkm.portal-network" || peer?.ownership !== "mine" || typeof peer.hostId !== "string") return text({ error: `${TOOL} is only for PKM on your own computers` }, true);
      try { return text(await teamsOf(ctx).relay(peer.hostId, args)); } catch (error) { return text({ error: (error as Error).message.slice(0, 300) }, true); }
    },
  },
  events: { "pkm.approval.changed": changed, "attention.changed": changed, "desktop.task.changed": desktop, "desktop.task.ended": desktop },
  timers: { look: async (_t, ctx) => teamsOf(ctx).look() },
});
