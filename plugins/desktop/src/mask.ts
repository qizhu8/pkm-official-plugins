/** What a program shows of the user himself and of his files: it goes neither to a model nor into Copy result. Only what the words say, no list of his. */
import { userInfo } from "node:os";

const MAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu, PATH = /(?:[A-Za-z]:\\|\\\\|\/(?:home|Users)\/)[^"“”<>|*?\n]+/g;
const FILE = /(^|[“"'(：:]\s*|\s-\s|,\s)[^“”"'\\/|:*?<>\n,]{1,90}?\.(png|jpe?g|gif|bmp|webp|tiff?|heic|ico|svg|paint|psd|docx?|xlsx?|pptx?|pdf|txt|md|rtf|csv|tsv|json|xml|html?|zip|7z|mp[34]|wav|mov|one|vsdx?|py|js|ts|cs)\b/giu;
const WHO = /((?:signed in|logged in|sign(?:ed)?-in) (?:as|with)|account(?: manager)?(?: for|:)|profile(?: of|:)|已登录|登录为|当前帐户|当前账户|帐户[:：]|账户[:：])\s*\S.*$/iu;
const me = (() => { try { const n = userInfo().username; return n.length > 2 ? new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu") : null; } catch { return null; } })();

export function mask(text: string): string {
  let t = text.replace(MAIL, "‹mail›").replace(PATH, "‹path›").replace(WHO, "$1 ‹name›").replace(FILE, "$1‹file›.$2");
  if (me) t = t.replace(me, "‹name›");
  return t;
}
/** A window's title is often a file or a person: only what stands after the last dash, the program, is kept. */
export const title = (t: string) => { const i = Math.max(t.lastIndexOf(" - "), t.lastIndexOf(" – "), t.lastIndexOf(" — ")); return i < 0 ? mask(t) : `‹title›${mask(t.slice(i))}`; };
/** Everything in it, also inside; keys stay. */
export function masked<T>(v: T): T {
  if (typeof v === "string") return mask(v) as T;
  if (Array.isArray(v)) return v.map(masked) as T;
  if (!v || typeof v !== "object") return v;
  const o = v as Record<string, unknown>, out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) out[k] = k === "name" && typeof x === "string" && /^(window|title bar)$/.test(String(o.role)) ? title(x) : masked(x);
  return out as T;
}
