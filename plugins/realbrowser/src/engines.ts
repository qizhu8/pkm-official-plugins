/**
 * Search engines for `web_search`: where they are asked and how their links lead to the real pages. What their pages look like is
 * read by structure (resultspage.ts), not by the names an engine gives its boxes this month.
 */
export type EngineId = "bing" | "duckduckgo" | "google" | "own";
export type NewerThan = "day" | "week" | "month" | "year";
export interface Options { region?: string; language?: string; newerThan?: NewerThan }
export interface Engine { name: string; home: string | null; address(query: string, o: Options): string }

const q = encodeURIComponent;
const add = (base: string, parts: Array<[string, string | undefined]>) => base + parts.filter(([, v]) => v).map(([k, v]) => `&${k}=${q(v!)}`).join("");
const market = (o: Options) => o.region || o.language ? `${o.language ?? (o.region === "us" || o.region === "gb" ? "en" : o.region)}-${(o.region ?? (o.language === "en" ? "us" : o.language))!.toUpperCase()}` : undefined;

export const ENGINES: Record<Exclude<EngineId, "own">, Engine> = {
  bing: { name: "Bing", home: "https://www.bing.com/", address: (s, o) => add(`https://www.bing.com/search?q=${q(s)}`, [["cc", o.region?.toUpperCase()], ["setlang", o.language], ["mkt", market(o)],
    ["filters", o.newerThan && (o.newerThan === "year" ? `ex1:"ez5_${days(-365)}_${days(0)}"` : `ex1:"ez${{ day: 1, week: 2, month: 3 }[o.newerThan]}"`)]]) },
  duckduckgo: { name: "DuckDuckGo", home: "https://duckduckgo.com/", address: (s, o) => add(`https://duckduckgo.com/?q=${q(s)}`, [["kl", o.region || o.language ? `${o.region ?? (o.language === "en" ? "us" : o.language)}-${o.language ?? (o.region === "us" || o.region === "gb" ? "en" : o.region)}` : undefined], ["df", o.newerThan?.[0]]]) },
  google: { name: "Google", home: "https://www.google.com/", address: (s, o) => add(`https://www.google.com/search?q=${q(s)}`, [["gl", o.region], ["hl", o.language], ["tbs", o.newerThan && `qdr:${o.newerThan[0]}`]]) },
};
const days = (n: number) => Math.floor(Date.now() / 86_400_000) + n;

/** The user's own address, with {query}. Null: it is none. */
export function ownEngine(address: string): Engine | null {
  if (!/^https?:\/\/[^\s]+$/i.test(address) || !address.includes("{query}")) return null;
  try { return { name: new URL(address.replace("{query}", "x")).hostname.replace(/^www\./, ""), home: null, address: s => address.replaceAll("{query}", q(s)) }; } catch { return null; }
}

/** A day, a week, … or a date: the shortest of the engine's times that has all of it. */
export function newerThan(v: unknown, now = Date.now()): NewerThan | null | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const s = String(v).toLowerCase().trim();
  if (["day", "week", "month", "year"].includes(s)) return s as NewerThan;
  const at = /^\d{4}-\d\d(-\d\d)?$/.test(s) ? Date.parse(s) : NaN, age = (now - at) / 86_400_000;
  return Number.isNaN(at) || age < 0 ? null : age <= 1 ? "day" : age <= 7 ? "week" : age <= 31 ? "month" : age <= 366 ? "year" : undefined;
}

/** Links of an engine that count the click first: where they really lead. Null: they do not say. */
export function realAddress(href: string): { url: string | null; ad: boolean } {
  let u: URL;
  try { u = new URL(href); } catch { return { url: null, ad: false }; }
  const host = u.hostname.replace(/^www\./, ""), http = (s: string | null | undefined) => { try { return s && /^https?:$/.test(new URL(s).protocol) ? new URL(s).href : null; } catch { return null; } };
  const coded = (s: string | null) => { if (!s) return null; try { const t = Buffer.from(s.replace(/^a1/, "").replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"); return http(/^\/\w/.test(t) ? new URL(t, u).href : t) ?? http(decodeURIComponent(t)); } catch { return null; } };
  const ad = /(^|\.)(googleadservices|doubleclick)\./.test(host) || /^\/(aclk|aclick)\b/.test(u.pathname) || u.pathname === "/y.js" || u.searchParams.has("ad_domain");
  const engine = /(^|\.)(bing|duckduckgo|google)\.[a-z.]+$/.test(host) || ad;
  if (engine) {
    const inner = http(u.searchParams.get("uddg")) ?? http(u.searchParams.get("adurl")) ?? (/^\/(url|alink\/link)$/.test(u.pathname) ? http(u.searchParams.get("q")) ?? http(u.searchParams.get("url")) : null) ?? (/^\/(ck\/a|aclk|aclick)/.test(u.pathname) ? http(u.searchParams.get("u")) ?? coded(u.searchParams.get("u")) : null);
    if (inner) { const deeper = realAddress(inner); return { url: deeper.url, ad: ad || deeper.ad }; }
    if (ad || /^\/(url|alink|ck\/a|l\/)/.test(u.pathname)) return { url: null, ad };
  }
  return { url: http(href), ad: false };
}

/** A page of the engine itself (its goods, pictures, maps, another search): no result of its own. */
export function enginePage(url: string): boolean {
  try { const u = new URL(url); return /(^|\.)(bing|duckduckgo|google)\.[a-z.]+$/.test(u.hostname) && /^\/(shop|shopping|search|images|videos|maps|news|travel)\b/.test(u.pathname); } catch { return false; }
}

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
/** The same in other languages, by how they begin. */
const MONTH = [/^(jan|ene|gen)/, /^(feb|fév|fev)/, /^(mar|mär|mrz|maa)/, /^(apr|avr|abr)/, /^(may|mai|maj|mei|mag)/, /^(jun|juin|giu)/, /^(jul|juil|lug)/, /^(aug|aoû|aou|ago)/, /^(sep|set)/, /^(oct|okt|ott|out)/, /^nov/, /^(dec|dez|déc|dic)/];
/** The date a result begins with ("Mar 3, 2026 — …", "3 days ago · …"), and the rest. */
export function dateOf(text: string, now = Date.now()): { date?: string; rest: string } {
  const day = (t: number) => new Date(t).toISOString().slice(0, 10), rest = (n: number) => text.slice(n).replace(/^\s*[·•—–|:\-—…]+\s*/, "").trim();
  let m = /^\s*(\d{1,2})\s+(minute|min|hour|day|week|month|year)s?\s+ago\b/i.exec(text) ?? /^\s*vor\s+(\d{1,2})\s+(Minute|Stunde|Tag|Woche|Monat|Jahr)(?:e?n|e)?\b/i.exec(text);
  if (m) {
    const unit = { m: 60_000, h: 3.6e6, s: 3.6e6, d: 864e5, t: 864e5, w: 6048e5, y: 31_536e6, j: 31_536e6 }[m[2][0].toLowerCase()]!, ms = /^mon/i.test(m[2]) ? 2592e6 : unit;
    return { date: day(now - Number(m[1]) * ms), rest: rest(m[0].length) };
  }
  m = /^\s*([A-Z][a-z]{2})[a-z]*\.?\s+(\d{1,2}),\s+(\d{4})\b/.exec(text);
  if (m && MONTHS.includes(m[1].toLowerCase())) return { date: `${m[3]}-${String(MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`, rest: rest(m[0].length) };
  m = /^\s*(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})日?/.exec(text);
  if (m) return { date: `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`, rest: rest(m[0].length) };
  m = /^\s*(\d{1,2})\.?\s+(?:de\s+)?(\p{L}{3,})\.?\s+(?:de\s+)?(\d{4})(?!\d)/u.exec(text);
  const month = m ? MONTH.findIndex(x => x.test(m![2].toLowerCase())) + 1 : 0;
  if (m && month) return { date: `${m[3]}-${String(month).padStart(2, "0")}-${m[1].padStart(2, "0")}`, rest: rest(m[0].length) };
  m = /^\s*(\d{1,2})\.(\d{1,2})\.(\d{4})\b/.exec(text);
  if (m) return { date: `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`, rest: rest(m[0].length) };
  return { rest: text };
}

/** Addresses of this computer or its network: a page out there never sends an agent there. */
export function privateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (h.includes(":")) return h === "::1" || h === "::" || /^(fc|fd|fe[89ab])/.test(h) || /^::ffff:/.test(h) && privateHost(mapped(h.slice(7)));
  if (/^\d+(\.\d+){3}$/.test(h)) { const [a, b] = h.split(".").map(Number); return a === 0 || a === 10 || a === 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127 || a >= 224; }
  return !h.includes(".") || /\.(local|localhost|internal|intranet|lan|home|corp|home\.arpa)$/.test(h);
}
/** `7f00:1` is 127.0.0.1. */
const mapped = (s: string) => { const m = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s); if (!m) return s; const n = parseInt(m[1], 16) * 65536 + parseInt(m[2], 16); return [24, 16, 8, 0].map(x => n >>> x & 255).join("."); };
