/**
 * Where a push about something that waits can lead: the user's chat in Microsoft Teams, when the Teams plugin (pkm.teams,
 * optional) shows it there with buttons. Asked at each push and never stored: Teams turned off, or its computer away, is
 * no link at once. Without Teams there is no link: PKM's own pages do not open on a phone.
 */
import type { PluginContext } from "@pkm/sdk";

/** `teams`: how many of the asked requests can be answered there; the others only at the computer. */
export interface Way { url: string; teams: number; computer: number }

/** `keys`: `approval:<id>` or the key of a Needs You item. Null: Teams is off, not there, not reachable, or too old. */
export async function wayTo(ctx: PluginContext, keys: string[]): Promise<Way | null> {
  const r = await ctx.call<{ on?: boolean; url?: unknown; answerable?: unknown[] }>("pkm.teams", "shows", { keys }, { deadlineMs: 45_000 }).catch(() => null);
  if (r?.on !== true || typeof r.url !== "string" || !Array.isArray(r.answerable) || !/^(?:https:\/\/teams\.microsoft\.com\/l\/|msteams:\/\/)/.test(r.url)) return null;
  const teams = keys.filter(k => r.answerable!.includes(k)).length;
  return { url: r.url, teams, computer: keys.length - teams };
}
