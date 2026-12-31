/**
 * `pkm://desktop/<computer>/<kind>/<id>`: one attempt, or a program, an area or a function of the User manuals. It names the computer that has it (Portal's id
 * of it, `local` without Portal) and nothing else: of a manual only a digest, for its id is the program's name.
 */
import { createHash } from "node:crypto";
import type { PluginContext } from "@pkm/sdk";
import type { Known } from "./known.js";

export const AUTHORITY = "desktop", LOCAL = "local";
const RUN = /^(learn|task|rec|room|start):([\w.-]{1,80})$/, HOST = /^[\w-]{1,80}$/;
const digest = (id: string) => createHash("sha256").update(`pkm.desktop ${id}`).digest("hex").slice(0, 16);

export interface Target { host: string; /** An attempt, as the list has it. */ run?: string; /** The digest of a place in the tree of the User manuals. */ manual?: string }
export function linkOf(host: string, id: string): string {
  const run = RUN.exec(id);
  return `pkm://${AUTHORITY}/${host}/${run ? `${run[1]}/${run[2]}` : `manual/${digest(id)}`}`;
}
export function readLink(url: string): Target | null {
  const m = /^pkm:\/\/desktop\/([^/?#\s]+)\/([a-z]+)\/([^/?#\s]+)$/.exec(url.trim());
  if (!m || !HOST.test(m[1])) return null;
  if (m[2] === "manual") return /^[0-9a-f]{16}$/.test(m[3]) ? { host: m[1], manual: m[3] } : null;
  return RUN.test(`${m[2]}:${m[3]}`) ? { host: m[1], run: `${m[2]}:${m[3]}` } : null;
}
export function placeOf(trees: Known[], manual: string): Known | null {
  for (const n of trees) { if (digest(n.id) === manual) return n; const below = placeOf(n.children, manual); if (below) return below; }
  return null;
}

/** This computer, as the others know it. */
export async function here(ctx: PluginContext): Promise<string> {
  const s = await ctx.call<{ self?: { hostId?: string }; identity?: { hostId?: string } }>("pkm.portal", "nodes.list", {}, { deadlineMs: 5000 }).catch(() => null), id = s?.self?.hostId ?? s?.identity?.hostId;
  return id && HOST.test(id) ? id : LOCAL;
}
export async function nameOf(ctx: PluginContext, host: string): Promise<string> {
  const c = await ctx.call<{ identity?: { alias?: string; machine?: string } }>("pkm.portal", "nodes.card", { node: host }, { deadlineMs: 5000 }).catch(() => null);
  return (c?.identity?.alias || c?.identity?.machine || "").slice(0, 60);
}

/** Read on the computer that has it, by its own Desktop Control. Portal lets that happen only between computers that the user marked as his on both. */
export async function readThere(ctx: PluginContext, host: string, url: string): Promise<string> {
  const name = await nameOf(ctx, host);
  if (!name) throw new Error("the computer of this link is not in your PKM network (Portal Connections)");
  let r: { result?: unknown };
  try { r = await ctx.call<{ result?: unknown }>("pkm.portal", "plugin.call", { node: host, tool: "desktop_results", arguments: { id: url }, waitMs: 30_000 }, { deadlineMs: 40_000 }); } catch (error) {
    const why = (error as Error).message;
    if (/NOT_MINE|not marked as your own/.test(why)) throw new Error(`${name} may not be read from here: mark each of the two computers as yours on the other one, in Portal Connections`);
    if (/TOOL_NOT_FOUND|does not contribute tool/.test(why)) throw new Error(`Desktop Control on ${name} is older and cannot be read from here; update it there`);
    throw new Error(`${name}: ${why}`);
  }
  // A tool's answer may come as it is or as the text of an MCP answer.
  let v = r.result as { text?: unknown; content?: Array<{ text?: string }> } | undefined;
  if (Array.isArray(v?.content)) try { v = JSON.parse(v.content[0]?.text ?? "null"); } catch { v = undefined; }
  if (typeof v?.text !== "string") throw new Error(`${name} gave no text for it`);
  return v.text;
}
