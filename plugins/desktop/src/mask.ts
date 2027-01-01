/** What a program shows of the user himself and of his files: it goes neither to a model nor into Copy result. Only what the words say, no list of his. */
import { userInfo } from "node:os";

const MAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu, PATH = /(?:[A-Za-z]:\\|\\\\|\/(?:home|Users)\/)[^"“”<>|*?\n]+/g;
const FILE = /(^|[“"'(：:]\s*|\s-\s|,\s)[^“”"'\\/|:*?<>\n,]{1,90}?\.(png|jpe?g|gif|bmp|webp|tiff?|heic|ico|svg|paint|psd|docx?|xlsx?|pptx?|pdf|txt|md|rtf|csv|tsv|json|xml|html?|zip|7z|mp[34]|wav|mov|one|vsdx?|py|js|ts|cs)\b/giu;
const WHO = /((?:signed in|logged in|sign(?:ed)?-in) (?:as|with)|account(?: manager)?(?: for|:)|profile(?: of|:)|已登录|登录为|当前帐户|当前账户|帐户[:：]|账户[:：])\s*\S.*$/iu;
const me = (() => { try { const n = userInfo().username; return n.length > 2 ? new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu") : null; } catch { return null; } })();

/** Names that are his: a program file that is called like one of his drawings. What to say instead of each. In memory only. */
const HIS = new Map<string, string>();
let his: RegExp | null = null;
/** From now on this name goes to no model, to no search and into no Copy result; `as`: what it is called there. */
export function hide(name: string, as: string): void {
  const n = name.trim().toLowerCase();
  if (n.length < 2 || HIS.get(n) === as) return;
  HIS.set(n, as);
  sums();
}
function sums(): void {
  if (!HIS.size) { his = null; return; }
  // With other signs between its words, too: a title writes "a b", a file "a_b".
  his = new RegExp([...HIS.keys()].sort((a, b) => b.length - a.length).map(k => `(?<![\\p{L}\\p{N}])${k.split(/[\s_.-]+/).filter(Boolean).map(w => w.replace(/[*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s_.-]*")}(?:\\.exe)?(?![\\p{L}\\p{N}])`).join("|"), "giu");
}
const plain = (t: string) => t.toLowerCase().replace(/\.exe$/, "").replace(/[\s_.-]+/g, "");
const veil = (t: string) => his ? t.replace(his, m => [...HIS].find(([k]) => plain(k) === plain(m))?.[1] ?? "‹name›") : t;
/** Names of his documents that a window shows while PKM learns a program: for this task only, the next one may be about them. */
const OPEN = new Set<string>();
/** `buttons`: what can be pressed there; a document called like one of them stays, or the button would have no name. */
export function hideOpen(names: string[], buttons: string[] = []): void {
  const taken = new Set(buttons.map(b => b.trim().toLowerCase()));
  for (const n of names.map(x => x.trim().replace(/^[*•●]\s*/, ""))) {
    const stem = n.split(/[\\/]/).at(-1)!.replace(/\.[\p{L}\p{N}]{1,6}$/u, ""), key = stem.toLowerCase();
    // A short word is on too many buttons.
    if (OPEN.size > 200 || HIS.has(key) || taken.has(key) || (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(stem) ? stem.length < 3 : stem.length < 5)) continue;
    OPEN.add(key); hide(stem, "‹document›");
  }
}
/** One of his own things in the window of a program that is being learned. A name that is a word on one of its buttons stays, or that would lose its name. */
export function hideTheirs(name: string, as: string, buttons: string[] = []): void {
  const key = name.trim().toLowerCase();
  if (key.length < 2 || OPEN.size > 600 || HIS.has(key) || buttons.some(b => ` ${b.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `.includes(` ${key} `))) return;
  OPEN.add(key); hide(name, as);
}
/** What the helper has to cover in pictures, too, whatever the task says. */
export const hiddenNames = (): string[] => [...HIS.keys()].filter(k => !OPEN.has(k));
export function forgetOpen(): void { for (const k of OPEN) HIS.delete(k); OPEN.clear(); sums(); }
export const isHis = (name: string) => HIS.has(name.trim().toLowerCase().replace(/\.exe$/, ""));
/** What leaves PKM, without these names. Pictures are left alone, and so is everything as long as there are none. */
export function veiled<T>(v: T): T {
  if (!his) return v;
  if (typeof v === "string") return (v.length > 400_000 || /^data:|^[A-Za-z0-9+/=]{2000,}$/.test(v) ? v : veil(v)) as T;
  if (Array.isArray(v)) return v.map(veiled) as T;
  return v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, veiled(x)])) as T : v;
}
/** The way out of this plugin: a model and Real Browser's web get everything veiled, whoever asks. */
export function veiling<C extends { call: any; callStream: any }>(ctx: C): C {
  const out = (cap: string) => /^pkm\.(model|realbrowser)\b/.test(cap);
  return new Proxy(ctx, { get(o, k) {
    const f = (o as any)[k];
    if (k === "call" || k === "callStream") return (cap: string, method: string, params: unknown, ...more: unknown[]) => f.call(o, cap, method, out(cap) ? veiled(params) : params, ...more);
    return typeof f === "function" ? f.bind(o) : f;
  } });
}

/** A question for the web without a name of a file, a person or a document, and without what stands in quotes. Null: it does not say any more which program. */
export function askable(q: string): string | null {
  const t = veil(q.replace(/[“"「『«][^”"」』»]*[”"」』»]/g, " ").replace(MAIL, " ").replace(PATH, " ")).replace(me ?? /$^/, " ").replace(/(?<=\s|^)[^\s.]\S*\.(png|jpe?g|gif|bmp|webp|tiff?|heic|svg|paint|psd|docx?|xlsx?|pptx?|pdf|txt|md|rtf|csv|tsv|json|xml|html?|zip|7z|mp[34]|wav|mov|one|vsdx?|dwg|dxf|stl|step|stp|sldprt|sldasm|easm|eprt|edrw|fcstd)\b/giu, " ").replace(/‹[^›]*›/gu, " ").replace(/\s+/g, " ").trim();
  return !t || /\bthis program\b/.test(t) ? null : t.split(" ").slice(0, 16).join(" ");
}

export function mask(text: string): string {
  let t = veil(text).replace(MAIL, "‹mail›").replace(PATH, "‹path›").replace(WHO, "$1 ‹name›").replace(FILE, "$1‹file›.$2");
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
