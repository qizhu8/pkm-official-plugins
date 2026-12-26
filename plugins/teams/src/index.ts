/**
 * pkm.teams: the user's own Teams chat is PKM's control room. `pkm status` written there on the phone is answered there.
 * View only. DESIGN.md has the whole; README.md is for the user.
 *
 * - `text.ts`: commands and the texts of answers; `status.ts`: what the computers say; `service.ts`: the life of one question.
 * - Teams itself is touched only by Desktop Control (`pkm.desktop` `teams.*`), which knows one chat and one way.
 */
import { definePlugin, PkmCallError, type CallInfo, type PkmEvent, type PluginContext } from "@pkm/sdk";
import { ControlRoom, TeamsError, type Options } from "./service.js";
import { thisComputer, TOOL } from "./status.js";

/** For tests: the parts. */
export * from "./text.js";
export { numbersFor, otherComputers, readPeer, thisComputer } from "./status.js";
export { ControlRoom } from "./service.js";

let options: Options = {};
export const useOptions = (o: Options) => { options = o; };
const rooms = new Map<string, ControlRoom>();
export function roomOf(ctx: PluginContext): ControlRoom {
  let room = rooms.get(ctx.dataDir);
  if (!room || room.ctx !== ctx) {
    room?.stop();
    rooms.set(ctx.dataDir, room = new ControlRoom(ctx, options));
  }
  return room;
}

/** The user in PKM's own window on this computer; not an agent, a program, another plugin or a paired phone. */
function atComputer(call: CallInfo & { device?: unknown }) {
  if (call.caller !== null || call.device || (call.actor ?? "user:local") !== "user:local") throw new PkmCallError("rejected", "Teams is turned on by you, in PKM's settings on this computer", "user-only");
}
const user = (work: (room: ControlRoom, p: Record<string, unknown>) => Promise<unknown>) => async (p: unknown, ctx: PluginContext, call: CallInfo) => {
  atComputer(call);
  const room = roomOf(ctx);
  try { await work(room, (p ?? {}) as Record<string, unknown>); return await room.state(); }
  catch (error) { throw error instanceof TeamsError ? new PkmCallError("failed", error.message, error.reason) : error; }
};
const text = (value: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) });

export default definePlugin({
  async activate(ctx) {
    const room = roomOf(ctx);
    await room.migrate();
    const c = await room.config();
    if (c.on) room.start();
  },
  deactivate(ctx?: PluginContext) { if (ctx) { roomOf(ctx).stop(); rooms.delete(ctx.dataDir); } else for (const r of rooms.values()) r.stop(); },
  capabilities: {
    "pkm.teams": {
      state: async (_p, ctx) => roomOf(ctx).state(),
      turn: user((room, p) => room.turn(p.on === true)),
      "old.done": user(room => room.forgetOldFolder()),
    },
  },
  tools: {
    /** The user's other computers ask for this one's state, and say whether they answer in Teams. */
    [TOOL]: async (args: any, ctx, call) => {
      const peer = args?.portalPeer;
      if (call.actor !== "plugin:pkm.portal-network" || peer?.ownership !== "mine" || typeof peer.hostId !== "string") return text({ error: `${TOOL} is only for PKM on your own computers` }, true);
      const room = roomOf(ctx);
      await room.heard({ on: args.on === true, since: Number.isFinite(args.since) ? args.since : 0 }, String(peer.alias ?? "").slice(0, 40));
      return text({ v: 1, ...await room.turnOf(), here: await thisComputer(ctx, Date.now()) });
    },
  },
  events: {
    "pkm.approval.changed": async (event: PkmEvent, ctx) => { if (event.kind === "event") await roomOf(ctx).noteApproval((event.payload ?? {}) as Record<string, unknown>); },
  },
  timers: { look: async (_t, ctx) => roomOf(ctx).check() },
});
