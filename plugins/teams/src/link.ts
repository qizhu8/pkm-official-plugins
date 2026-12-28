/**
 * A Teams link the user pasted ("Copy link" of a chat, channel or post). Only the ids in it are used; the address is never opened.
 * null: not a link, but words to search for.
 */
const HOSTS = ["teams.microsoft.com", "teams.cloud.microsoft"];
const CONVERSATION = /^(19:[\w.-]{1,200}@(thread\.(v2|tacv2|skype)|unq\.gbl\.spaces)|48:notes)$/i, MESSAGE = /^1\d{12}$/, TENANT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type Link = { id: string; tenant?: string } | { why: "not-teams" | "not-this-kind" };

export function parseLink(text: string): Link | null {
  const said = text.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(said)) return null;
  let u: URL;
  try { u = new URL(said); } catch { return { why: "not-teams" }; }
  if (u.protocol !== "https:" || !HOSTS.includes(u.hostname) || u.port || u.username || u.password || said.length > 2000) return { why: "not-teams" };
  // In the open app the same route stands behind a #.
  const inApp = /^#\/l\//.test(u.hash);
  try { if (inApp) u = new URL(u.hash.slice(1), u.origin); } catch { return { why: "not-this-kind" }; }
  let parts: string[];
  try { parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent); } catch { return { why: "not-this-kind" }; }
  const [l, kind, conversation = "", message = ""] = parts, tenants = [...new Set(u.searchParams.getAll("tenantId").map(t => t.toLowerCase()))];
  if (l !== "l" || !["message", "channel", "chat"].includes(kind) || !CONVERSATION.test(conversation) || tenants.length > 1 || tenants[0] && !TENANT.test(tenants[0])) return { why: "not-this-kind" };
  const more = tenants[0] ? { tenant: tenants[0] } : {};
  if (kind !== "message") return { id: conversation, ...more };
  const root = u.searchParams.get("parentMessageId") || message;
  return MESSAGE.test(message) && MESSAGE.test(root) ? { id: `${conversation};messageid=${root}`, ...more } : { why: "not-this-kind" };
}
