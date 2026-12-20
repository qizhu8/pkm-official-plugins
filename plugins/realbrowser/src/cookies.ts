/**
 * Cookie import/export formats. Internally cookies are CDP `Network.Cookie`-like objects; files are JSON (the CDP
 * shape, also reading the EditThisCookie / Cookie-Editor export shape) or Netscape `cookies.txt` (curl, wget, yt-dlp).
 */

export interface Cookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  /** Seconds since the epoch; -1 = session cookie. */
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite?: "Strict" | "Lax" | "None";
}

const SAME_SITE: Record<string, Cookie["sameSite"]> = { strict: "Strict", lax: "Lax", none: "None", no_restriction: "None" };
const MAX_COOKIES = 10_000;

function normalize(raw: any, index: number): Cookie {
  const where = `cookie ${index + 1}`;
  if (!raw || typeof raw !== "object") throw new Error(`${where} is not an object`);
  const name = raw.name, value = raw.value ?? "";
  if (typeof name !== "string" || !name || /[\s;=]/.test(name) || name.length > 4096) throw new Error(`${where}: bad name`);
  if (typeof value !== "string" || /[\r\n;]/.test(value) || value.length > 4096) throw new Error(`${where}: bad value`);
  let domain = String(raw.domain ?? "");
  if (!domain || !/^\.?[a-z0-9.-]+$/i.test(domain)) throw new Error(`${where}: bad domain`);
  // EditThisCookie: hostOnly false means a domain cookie, written with a leading dot.
  if (raw.hostOnly === false && !domain.startsWith(".")) domain = "." + domain;
  const path = typeof raw.path === "string" && raw.path.startsWith("/") ? raw.path : "/";
  const session = raw.session === true;
  const expires = session ? -1 : Number(raw.expires ?? raw.expirationDate ?? -1);
  const sameSite = typeof raw.sameSite === "string" ? SAME_SITE[raw.sameSite.toLowerCase()] : undefined;
  return { name, value, domain: domain.toLowerCase(), path, expires: Number.isFinite(expires) && expires > 0 ? Math.floor(expires) : -1,
    httpOnly: !!raw.httpOnly, secure: !!raw.secure, ...(sameSite ? { sameSite } : {}) };
}

export function parseJson(text: string): Cookie[] {
  let data: unknown;
  try { data = JSON.parse(text); } catch (error) { throw new Error(`not JSON: ${(error as Error).message}`); }
  const list = Array.isArray(data) ? data : Array.isArray((data as any)?.cookies) ? (data as any).cookies : null;
  if (!list) throw new Error("expected a list of cookies (or { cookies: [...] })");
  if (list.length > MAX_COOKIES) throw new Error(`at most ${MAX_COOKIES} cookies`);
  return list.map(normalize);
}

export function toJson(cookies: Cookie[]): string {
  return JSON.stringify(cookies.map(c => ({ name: c.name, value: c.value, domain: c.domain, path: c.path, expires: c.expires,
    httpOnly: c.httpOnly, secure: c.secure, ...(c.sameSite ? { sameSite: c.sameSite } : {}), session: c.expires < 0 })), null, 2) + "\n";
}

/** Netscape cookies.txt: `domain  includeSubdomains  path  secure  expiry  name  value`, `#HttpOnly_` prefix. */
export function parseNetscape(text: string): Cookie[] {
  const out: Cookie[] = [];
  for (const [n, raw] of text.split(/\r?\n/).entries()) {
    let line = raw;
    let httpOnly = false;
    if (line.startsWith("#HttpOnly_")) { httpOnly = true; line = line.slice(10); }
    if (!line.trim() || line.startsWith("#")) continue;
    const f = line.split("\t");
    if (f.length < 7) throw new Error(`line ${n + 1}: expected 7 tab-separated fields`);
    const [domain, sub, path, secure, expiry, name, ...value] = f;
    const host = sub.toUpperCase() === "TRUE" && !domain.startsWith(".") ? "." + domain : domain;
    out.push(normalize({ domain: host, path, secure: secure.toUpperCase() === "TRUE", expires: Number(expiry) || -1, name, value: value.join("\t"), httpOnly }, out.length));
    if (out.length > MAX_COOKIES) throw new Error(`at most ${MAX_COOKIES} cookies`);
  }
  return out;
}

export function toNetscape(cookies: Cookie[]): string {
  const lines = ["# Netscape HTTP Cookie File", "# Exported by PKM Browser (pkm.realbrowser). Keep it private: it signs you in.", ""];
  for (const c of cookies) {
    const sub = c.domain.startsWith(".") ? "TRUE" : "FALSE";
    lines.push(`${c.httpOnly ? "#HttpOnly_" : ""}${c.domain}\t${sub}\t${c.path}\t${c.secure ? "TRUE" : "FALSE"}\t${c.expires > 0 ? c.expires : 0}\t${c.name}\t${c.value}`);
  }
  return lines.join("\n") + "\n";
}

/** Detect the format: JSON starts with `[` or `{`. */
export function parseCookies(text: string, format?: "json" | "netscape"): Cookie[] {
  const f = format ?? (/^\s*[[{]/.test(text) ? "json" : "netscape");
  return f === "json" ? parseJson(text) : parseNetscape(text);
}

/** CDP `Network.setCookies` / `Storage.setCookies` parameters for a cookie. */
export function toCdp(c: Cookie): Record<string, unknown> {
  return { name: c.name, value: c.value, domain: c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly,
    ...(c.sameSite ? { sameSite: c.sameSite } : {}), ...(c.expires > 0 ? { expires: c.expires } : {}) };
}

export function fromCdp(c: any): Cookie {
  return { name: c.name, value: c.value, domain: c.domain, path: c.path, expires: c.session || !(c.expires > 0) ? -1 : Math.floor(c.expires),
    httpOnly: !!c.httpOnly, secure: !!c.secure, ...(c.sameSite ? { sameSite: c.sameSite } : {}) };
}

/** Cookies that apply to a URL's host (domain match per RFC 6265, without path checks). */
export function forHost(cookies: Cookie[], host: string): Cookie[] {
  const h = host.toLowerCase();
  return cookies.filter(c => c.domain.startsWith(".") ? h === c.domain.slice(1) || h.endsWith(c.domain) : h === c.domain);
}
