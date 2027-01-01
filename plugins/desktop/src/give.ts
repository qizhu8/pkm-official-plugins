/**
 * How he gives a picture that is to be drawn: PKM looks it up by its name, or he takes it from the clipboard or from a file. Looked up means: the words
 * for the picture (nothing else of the task) go to Wikipedia after his click, and only pictures in the public domain (or CC0) are offered, with title,
 * maker and source. He says "This one" before anything is drawn.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PluginContext } from "@pkm/sdk";
import type { DesktopTask } from "./desktop.js";
import { clean } from "./request.js";
import { fill, type Lang, words } from "./text.js";

export interface Found { title: string; by?: string; licence: string; /** Its page, for him. */ page: string; /** The picture itself, not larger than a paper needs. */ file: string; width: number; height: number }
/** `path`: a file on this computer. `kept`: a picture the helper of this task holds in its memory. */
export interface Given { picture: string | { kept: number }; title?: string; source?: string }
type Get = typeof fetch;

const AGENT = "PKM-Desktop-Control (personal use)", LARGE = 1280, MOST = 25e6, KEEP = 20;
const FREE = /^(public domain|pd\b|cc0|cc-zero|no restrictions)/i, OURS = /^https:\/\/(upload|thumb)\.wikimedia\.org\//;
const text = (v: unknown) => clean(String(v ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'"), 120);
async function ask(get: Get, host: string, params: Record<string, string>): Promise<any> {
  const r = await get(`https://${host}/w/api.php?${new URLSearchParams({ action: "query", format: "json", formatversion: "2", ...params })}`, { headers: { "user-agent": AGENT }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`Wikipedia answers ${r.status}`);
  return r.json();
}
const HAN = /[\u3400-\u9fff]/, KANA = /[\u3040-\u30ff]/, HANGUL = /[\uac00-\ud7af]/, CYRILLIC = /[\u0400-\u04ff]/, ARABIC = /[\u0600-\u06ff]/;
/** The Wikipedia of the script the words are in, else the one of his language, then the English one: he may write a title as he remembers it. */
export const wikis = (what: string, lang: string): string[] => {
  const own = KANA.test(what) ? "ja" : HANGUL.test(what) ? "ko" : HAN.test(what) ? "zh" : CYRILLIC.test(what) ? "ru" : ARABIC.test(what) ? "ar" : lang.slice(0, 2).toLowerCase();
  // Latin letters in a Chinese PKM are most likely an English title.
  return [...new Set([/^[\x00-\x7f]*$/.test(what) && /^(zh|ja|ko|ru|ar)$/.test(own) ? "en" : /^(en|zh|de|fr|es|it|pt|ru|ja|ko|ar)$/.test(own) ? own : "en", "en"])];
};
export async function findPictures(what: string, lang = "en", get: Get = fetch): Promise<Found[]> {
  const q = clean(what, 120);
  if (!q) return [];
  for (const wiki of wikis(q, lang)) {
    const { query } = await ask(get, `${wiki}.wikipedia.org`, { generator: "search", gsrsearch: q, gsrlimit: "8", prop: "pageimages", piprop: "name" });
    const pages = ((query?.pages ?? []) as Array<{ title: string; index: number; pageimage?: string }>).filter(p => p.pageimage && /\.(jpe?g|png)$/i.test(p.pageimage)).sort((a, b) => a.index - b.index);
    if (!pages.length) continue;
    const { query: files } = await ask(get, "commons.wikimedia.org", { titles: pages.map(p => `File:${p.pageimage}`).join("|"), prop: "imageinfo", iiprop: "url|size|mime|extmetadata", iiurlwidth: String(LARGE), iiextmetadatafilter: "LicenseShortName|Artist" });
    const same = (s: string) => s.replace(/_/g, " ").toLowerCase(), found: Found[] = [];
    for (const p of pages) {
      const i = (files?.pages as any[] | undefined)?.find(f => same(f.title) === same(`File:${p.pageimage}`))?.imageinfo?.[0], licence = text(i?.extmetadata?.LicenseShortName?.value), file = String(i?.thumburl ?? i?.url ?? "").replace(/\?.*$/, "");
      if (!i || !FREE.test(licence) || !/^image\/(jpeg|png)$/.test(i.mime) || !OURS.test(file) || Math.min(i.width, i.height) < 200) continue;
      // Commons often says the name twice, once for programs.
      const by = text(i.extmetadata?.Artist?.value).replace(/^(.+?)\s+\1$/, "$1");
      if (!found.some(f => f.file === file)) found.push({ title: text(p.title), ...(by ? { by } : {}), licence, page: String(i.descriptionurl ?? `https://${wiki}.wikipedia.org/wiki/${encodeURIComponent(p.title)}`), file, width: i.thumbwidth ?? i.width, height: i.thumbheight ?? i.height });
    }
    if (found.length) return found;
  }
  return [];
}
/** Into the plugin's own folder; the last twenty stay. */
export async function fetchPicture(ctx: PluginContext, f: Found, get: Get = fetch): Promise<string> {
  if (!OURS.test(f.file)) throw new Error("not a picture of Wikimedia");
  const r = await get(f.file, { headers: { "user-agent": AGENT }, signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`the picture could not be fetched: ${r.status}`);
  const bytes = Buffer.from(await r.arrayBuffer()), kind = bytes[0] === 0xff && bytes[1] === 0xd8 ? "jpg" : bytes.subarray(1, 4).toString() === "PNG" ? "png" : null;
  if (!kind || bytes.length > MOST) throw new Error("what came is no picture");
  const dir = path.join(ctx.dataDir, "given"), file = path.join(dir, `${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}.${kind}`);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(file, bytes, { mode: 0o600 });
  await tidy(dir);
  return file;
}
/** The newest stay. */
export async function tidy(dir: string): Promise<void> {
  const old = (await Promise.all((await readdir(dir)).map(async n => ({ n, at: (await stat(path.join(dir, n))).mtimeMs })))).sort((a, b) => b.at - a.at).slice(KEEP);
  await Promise.all(old.map(o => rm(path.join(dir, o.n), { force: true })));
}

export interface Button { id: string; label: string; main?: boolean }
/** The ways to give it, for a question that has others beside them. `what`: the picture in his words. */
export function waysToGive(what: string, lang: Lang): Button[] {
  const w = words(lang).give;
  return [...(what.trim() ? [{ id: "give:find", label: fill(w.find, { what: clean(what, 40) }), main: true }] : []), { id: "give:clip", label: w.clip }, { id: "give:file", label: w.file }];
}
/** What he clicked is done. Null: he wants none of them; a reason is told to him with the ways once more. */
export async function given(ctx: PluginContext, task: DesktopTask, button: string, what: string, lang: Lang, o: { get?: Get; more?: Button[] } = {}): Promise<Given | { button: string } | null> {
  const w = words(lang).give, again = async (why: string): Promise<Given | { button: string } | null> => {
    const next = await task.trail.ask(why, [...waysToGive(what, lang).map(({ main: _, ...b }) => b), ...(o.more ?? [{ id: "give:no", label: w.none }])]);
    return next?.startsWith("give:") ? given(ctx, task, next, what, lang, o) : next ? { button: next } : null;
  };
  if (button === "give:clip") {
    try { const { picture } = await task.link.request<{ picture: number }>("paint.read", { clipboard: true }, 15_000); return { picture: { kept: picture } }; } catch { return again(w.noClip); }
  }
  if (button === "give:file") {
    const r = await task.link.request<{ path?: string }>("picture.pick", {}, 600_000).catch(() => null);
    return r?.path ? { picture: r.path } : again(w.noFile);
  }
  if (button !== "give:find") return null;
  let all: Found[];
  const looks = async <T>(does: Promise<T>) => { task.doing?.({ kind: "find", what: clean(what, 60) }); try { return await does; } finally { task.doing?.(null); } };
  try { all = await looks(findPictures(what, lang, o.get)); } catch (error) { ctx.log.warn(`looking for a picture: ${(error as Error).message}`); return again(w.offline); }
  for (const [n, f] of all.entries()) {
    const yes = await task.trail.ask(fill(w.is, { title: f.title, by: f.by ? `, ${f.by}` : "" }), [{ id: "yes", label: w.yes, main: true }, ...(n + 1 < all.length ? [{ id: "next", label: w.next }] : []), { id: "other", label: w.other }]);
    if (yes === "yes") try { return { picture: await looks(fetchPicture(ctx, f, o.get)), title: f.title, source: f.page }; } catch (error) { ctx.log.warn((error as Error).message); return again(w.offline); }
    if (yes === null) return null;
    if (yes === "other") break;
  }
  return again(all.length ? w.which : fill(w.nothing, { what: clean(what, 60) }));
}
