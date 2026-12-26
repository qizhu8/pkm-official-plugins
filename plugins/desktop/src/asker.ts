/**
 * A task another plugin asks for (`pkm.desktop` `tasks.start`). It needs that plugin's privilege `desktop.tasks`, which the
 * user gives when they install it, and nothing else; the user still allows every task on the card, which names the plugin.
 *
 * Everything such a plugin sends is its words, not the user's: bounded, plain text, shown as from it, and the model is told so.
 */
import type { CallInfo, PluginContext } from "@pkm/sdk";
import { clean } from "./request.js";

export const PRIVILEGE = "desktop.tasks";
const MAX = { goal: 2000, context: 8000 };
/** `name` is what the plugin calls itself; the id is what PKM knows it by. Both are shown. */
export interface Asker { id: string; name: string }
export const shownName = (a: Asker) => `${a.name} (${a.id})`;

export const refuse = (reason: string, message: string) => Object.assign(new Error(message), { name: "PkmCallError", outcome: "rejected", reason });

/** The calling plugin, if the user gave it `privilege`. PKM's own record decides; an older PKM has none and nobody may. */
export async function askerOf(ctx: PluginContext, info: CallInfo, privilege = PRIVILEGE): Promise<Asker> {
  if (!info.caller) throw refuse("plugins-only", privilege === PRIVILEGE ? "tasks.start is for plugins; agents use the tool desktop_task" : "this is for plugins");
  const { plugins } = await ctx.call<{ plugins: Array<{ id: string; name?: string; enabled?: boolean; grantedPrivileges?: string[] }> }>("pkm.kernel", "plugins", {}, { deadlineMs: 10_000 });
  const p = plugins.find(x => x.id === info.caller);
  if (!p?.grantedPrivileges?.includes(privilege)) throw refuse("privilege-required", `${info.caller} may not ask Desktop Control for this: it needs the permission ${privilege}`);
  return { id: p.id, name: clean(p.name, 30) || p.id };
}

/** Lines stay (steps); other control and direction characters could make a text look like something else. */
const text = (value: unknown, max: number, what: string): string => {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw refuse("invalid", `${what} must be a text`);
  const out = value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, " ").trim();
  if ([...out].length > max) throw refuse("invalid", `${what} can have at most ${max} characters`);
  return out;
};
export function readTask(args: any): { goal: string; context?: string; apps?: unknown } {
  const goal = text(args?.goal, MAX.goal, "goal").replace(/\s+/g, " "), context = text(args?.context, MAX.context, "context");
  if (!goal) throw refuse("invalid", "goal is required");
  return { goal, ...(context ? { context } : {}), apps: args?.apps };
}
/**
 * What the plugin that asked for a task may know of it: how it is, never what was seen or done on the screen (a question
 * the agent asked may name an account it saw).
 */
export const stateFor = (r: { id: string; state: string; reason?: string; step: number; createdAt: number; endedAt?: number }) =>
  ({ id: r.id, state: r.state, ...(r.reason && r.endedAt ? { reason: r.reason.replace(/(not done):.*$/s, "$1") } : {}), step: r.step, createdAt: r.createdAt, ...(r.endedAt ? { endedAt: r.endedAt } : {}) });
export const notYours = (id: unknown) => refuse("not-yours", `no desktop task ${String(id).slice(0, 64)} of this plugin`);
