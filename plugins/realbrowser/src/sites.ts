/**
 * New sites need the user: an agent driving a window may stay on the sites the window already shows and on sites the
 * user approved for that identity; opening any other site (typing a URL, a link, a redirect, a form posting elsewhere)
 * asks first, through the kernel decision point (`pkm.authorize`, action `realbrowser.navigate`, resource the site).
 * A grant can say `sites: "any"` (no asking) or list sites approved up front.
 */
import net from "node:net";

/**
 * The site of a URL: its registrable domain, approximated without a public-suffix list (the last two labels, three
 * for `xx.co.uk`-style country domains), the host itself for IP addresses and single-label hosts. null when the URL
 * is not http(s) (about:blank needs no approval).
 */
export function siteOf(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (net.isIP(host.replace(/^\[|\]$/g, "")) || !host.includes(".")) return host;
  const labels = host.split(".");
  const n = labels.length >= 3 && labels[labels.length - 1].length === 2 && labels[labels.length - 2].length <= 3 ? 3 : 2;
  return labels.slice(-n).join(".");
}

/** A site as the user may type it in a grant (`example.com`, `https://www.example.com/x`) → its site, or an error. */
export function parseSite(input: unknown): string {
  const text = String(input ?? "").trim();
  const site = siteOf(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  if (!site || !text || /\s/.test(text)) throw new Error(`${JSON.stringify(text)} is not a site (example.com)`);
  return site;
}

/** Sites the user approved per identity (in memory, like grants: a restart of PKM asks again). */
export class SiteApprovals {
  private approved = new Map<string, Set<string>>();
  approve(identityId: string, site: string) {
    const set = this.approved.get(identityId) ?? new Set<string>();
    set.add(site);
    this.approved.set(identityId, set);
  }
  has(identityId: string, site: string) { return this.approved.get(identityId)?.has(site) ?? false; }
  list(identityId: string): string[] { return [...(this.approved.get(identityId) ?? [])].sort(); }
  remove(identityId: string, site?: string) {
    if (site === undefined) this.approved.delete(identityId);
    else this.approved.get(identityId)?.delete(site);
  }
}
