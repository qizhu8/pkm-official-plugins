/** What a site asks of programs in its robots.txt (RFC 9309): the group for PKM by name, else the one for everybody. Pure. */
export interface Robots { allows(url: string): boolean; /** Seconds between two pages, when the site says so. */ delay: number | null }
export const EVERYTHING: Robots = { allows: () => true, delay: null }, NOTHING: Robots = { allows: () => false, delay: null };

const plain = (path: string) => path.replace(/%[0-9a-f]{2}/gi, x => { try { const c = decodeURIComponent(x); return /[/?#%*$]/.test(c) ? x.toUpperCase() : c; } catch { return x.toUpperCase(); } });
const rule = (text: string) => { const end = text.endsWith("$"), p = plain(end ? text.slice(0, -1) : text); return { length: p.length, re: new RegExp(`^${p.split("*").map(x => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}${end ? "$" : ""}`) }; };

export function robotsOf(text: string): Robots {
  const groups: Array<{ names: string[]; rules: Array<{ allow: boolean; length: number; re: RegExp }>; delay: number | null }> = [];
  let open = false;
  for (const line of text.slice(0, 500_000).split(/\r\n|\r|\n/)) {
    const [, key, value] = /^\s*([a-z-]+)\s*:\s*([^#]*)/i.exec(line) ?? [];
    if (!key) continue;
    const k = key.toLowerCase(), v = value.trim(), g = groups[groups.length - 1];
    if (k === "user-agent") { if (open) g.names.push(v.toLowerCase()); else groups.push({ names: [v.toLowerCase()], rules: [], delay: null }); open = true; continue; }
    if (!g) continue;
    if (k === "allow" || k === "disallow") { open = false; if (v) g.rules.push({ allow: k === "allow", ...rule(v) }); }
    else if (k === "crawl-delay") { open = false; const n = Number(v); if (n > 0) g.delay = n; }
  }
  const named = groups.filter(g => g.names.includes("pkm")), mine = named.length ? named : groups.filter(g => g.names.includes("*"));
  const rules = mine.flatMap(g => g.rules), delay = mine.map(g => g.delay).find(d => d !== null) ?? null;
  return { delay, allows(url) {
    const u = new URL(url), path = plain(u.pathname + u.search), hit = rules.filter(r => r.re.test(path)).sort((a, b) => b.length - a.length || Number(b.allow) - Number(a.allow))[0];
    return hit?.allow ?? true;
  } };
}
