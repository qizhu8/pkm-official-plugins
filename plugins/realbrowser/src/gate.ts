/**
 * What a plugin's hidden browser lets out (apps.ts). The app sends a message with one kind of request; here that request
 * is stopped, always, unless a write is under way that the user's permission covers. Then exactly one message passes:
 * to that chat, with exactly that text and nothing attached. So a plugin that may only read cannot write, whatever its
 * code does in the page, and an app that puts something else into the message does not get it out.
 *
 * Teams: `POST …/users/ME/conversations/<chat>/messages` with `{content, messagetype, clientmessageid}`, as two open-source
 * clients use it. The same address takes "is typing" (`Control/…`) and the synced drafts (`48:drafts`): answered here, not sent.
 */
export interface Write {
  id: string; to: string; text: string; until: number;
  /** The app's own id of the message that passed: a repeat of the same one is the same message. */
  key?: string;
  passed: number; stopped: number; why?: string;
  /** What the app's server said, and the id it gave the message. 0: the connection broke. */
  status?: number; message?: number;
}
export type Verdict = { do: "read" | "quiet" } | { do: "stop"; why: string } | { do: "pass"; key: string };

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** The words of a message, one space between them. */
export function plainOf(html: string): string {
  return html.replace(/<img\b[^>]*?\balt="([^"]*)"[^>]*>/gi, "$1").replace(/<(?:br|\/p|\/div|\/li)\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, "")
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, n, x, name) => n || x ? String.fromCodePoint(Math.min(parseInt(n ?? x, n ? 10 : 16), 0x10ffff)) : ENTITY[String(name).toLowerCase()] ?? all)
    .replace(/[\u200b\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim();
}
const filled = (v: unknown): boolean => {
  if (typeof v === "string") { try { v = JSON.parse(v || "[]"); } catch { return true; } }
  return Array.isArray(v) ? v.length > 0 : !!v && typeof v === "object" && Object.keys(v).length > 0;
};

export function judge(w: Write | null, method: string, url: string, body: string | null, now: number): Verdict {
  if (/^(GET|HEAD|OPTIONS)$/i.test(method)) return { do: "read" };
  let chat = "", rest = "";
  try { const m = /\/conversations\/([^/?]+)\/messages([^?]*)/i.exec(url); chat = decodeURIComponent(m?.[1] ?? ""); rest = m?.[2] ?? ""; } catch { /* stopped below */ }
  let b: Record<string, any> | null = null;
  try { b = JSON.parse(body ?? ""); } catch { /* stopped below */ }
  if (/^48:(?!notes$)/.test(chat) || /^(Control|Event)\//i.test(String(b?.messagetype ?? ""))) return { do: "quiet" };
  if (!w || now > w.until) return { do: "stop", why: "no write under way" };
  if (!/^POST$/i.test(method) || rest.replace(/\/$/, "")) return { do: "stop", why: "not a new message" };
  // A thread of a channel is a chat of its own (`<channel>;messageid=<first post>`), or named in the message.
  const [base, root] = w.to.split(";messageid=");
  if (chat !== w.to && !(root && chat === base && String(b?.rootMessageId ?? b?.parentMessageId ?? b?.properties?.rootMessageId ?? "") === root)) return { do: "stop", why: root && chat === base ? "not in the thread" : "another chat" };
  if (typeof b?.content !== "string") return { do: "stop", why: "the message has another form" };
  if (plainOf(b.content) !== plainOf(w.text.replace(/&/g, "&amp;").replace(/</g, "&lt;"))) return { do: "stop", why: "another text" };
  if (filled(b.amsreferences) || ["files", "mentions", "cards", "links"].some(k => filled(b.properties?.[k]))) return { do: "stop", why: "something is attached" };
  const key = String(b.clientmessageid ?? "");
  if (w.passed && (!key || key !== w.key)) return { do: "stop", why: "a second message" };
  return { do: "pass", key };
}
