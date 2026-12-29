/**
 * Pictures in messages, for the plugin that owns a hidden browser (apps.ts). The page loads no pictures (lean.ts). The plugin names one by the
 * app's own id of it; then the browser lets exactly this one in, once, and gives its bytes to the plugin instead of the page. Asked for with the
 * page's own request, so no key or cookie is touched. Never a picture of the page itself, and never one from another place: loading
 * that would tell its sender that somebody looked.
 */
export interface PictureSites { /** Hosts, with everything below them. */ hosts: string[]; /** The id is its first group. */ path: RegExp; patterns: string[] }
export interface Wanted { id: string; ref: string; until: number; state: "waiting" | "done" | "failed"; why?: string; bytes?: Buffer; mime?: "image/png" | "image/jpeg" }

export const MAX_PICTURE = 6_000_000, PICTURE_MS = 60_000, MOST_WANTED = 10;
/** The id of the picture an address leads to; null: none of the app's own. */
export function pictureOf(site: PictureSites, url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || u.port || !site.hosts.some(h => u.hostname === h || u.hostname.endsWith(`.${h}`))) return null;
  return site.path.exec(u.pathname)?.[1] ?? null;
}
/** By its first bytes, not by what the server says. */
export function kindOfPicture(b: Buffer): "image/png" | "image/jpeg" | null {
  return b.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) ? "image/png" : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "image/jpeg" : null;
}
