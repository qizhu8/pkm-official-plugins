/**
 * The tool's own list, read to its end: every page of it, as long as there is a next one. What is not read to its end says nothing
 * about what is missing in it. Nothing is changed; the only thing that is pressed is "next" of a list, never that of a form.
 */
import type { DesktopTask } from "./desktop.js";
import { flat, isElement, nameOf, type Element, type Page } from "./routine.js";
import type { Web } from "./web.js";

const PAGES = 40, STILL_MS = 400, COMES_MS = 10_000;
const NEXT = /^(next( page)?|older|load more|show more|下一页|下页|更多|加载更多|[›»>→])$/i;

/** The lines of a page: a row of a table is one line, however its cells are written. */
export function linesOf(page: Page): string[] {
  const rows = [...new Set(page.elements.flatMap(e => e.in ?? []).filter(a => ["row", "listitem"].includes(a.role) && a.name).map(a => a.name!.replace(/\s+/g, " ").trim()))];
  const text = page.text.split("\n").map(l => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  return [...rows, ...text.filter(l => !rows.some(r => r.includes(l) || l.includes(r)))];
}
export const nextOf = (page: Page): Element | undefined => page.elements.find(e => ["button", "link"].includes(e.role) && !e.disabled && NEXT.test(nameOf(e).trim()));
/** "Next" of a form with several steps, not of a list: there is something to type in, and no row. */
export const ofForm = (page: Page) => page.elements.some(e => ["textbox", "spinbutton"].includes(e.role) && !/search|filter|page|搜索|查找|筛选|页/i.test(nameOf(e))) && !page.elements.some(e => (e.in ?? []).some(a => ["row", "listitem"].includes(a.role)));
/** "1–50 of 213": there is more, also when no button is found for it. */
export const more = (text: string) => [...text.matchAll(/(\d[\d,.]*)\s*[-–—]\s*(\d[\d,.]*)\s*(?:of|\/|，?共)\s*(\d[\d,.]*)/gi)].some(m => { const [, to, all] = [m[1], m[2], m[3]].map(n => Number(n.replace(/[,.]/g, ""))); return to < all; });

/** `whole`: it was read to its end. */
export interface Listed { lines: string[]; whole: boolean }
/** `part` in `line` as a whole word: "north" is not in "north-2". */
export function listedIn(line: string, part: string): boolean {
  const [a, b] = [flat(line), flat(part)], joined = /[\p{L}\p{N}_-]/u;
  if (!b) return false;
  for (let i = a.indexOf(b); i >= 0; i = a.indexOf(b, i + 1)) if (!joined.test(a[i - 1] ?? "") && !joined.test(a[i + b.length] ?? "")) return true;
  return false;
}

export async function readList(task: DesktopTask, web: Web, url: string, says: string): Promise<Listed> {
  const lines: string[] = [], step = task.begins(says, "open");
  let r = await web.open(url);
  // A page that was open already was not loaded: what stands there is how the list was then, and what was done since would seem to be missing.
  if (r.status === "ok" && !web.loaded) r = await web.open(url);
  if (r.status === "site") throw new Error(`Real Browser does not let this task open ${r.site}`);
  /** As it is when nothing changes any more. */
  const still = async (): Promise<Page | null> => {
    for (let n = 0; n < 25 && !task.final; n++) { const w = await task.inPage(b => b.wait(STILL_MS)); if (w && "changed" in w && w.changed === false) break; }
    const p = await task.inPage(b => b.see());
    return p && "elements" in p ? p : null;
  };
  let page = await still(), whole = true;
  for (let n = 0; page && !task.final; n++) {
    lines.push(...linesOf(page));
    if (page.truncated) whole = false;
    const next = nextOf(page);
    if (!next) { if (more(page.text)) whole = false; break; }
    if (n >= PAGES || ofForm(page)) { whole = false; break; }
    const before = page.text, ref = isElement(next) ? next.ref : "";
    const did = await task.inPage(b => b.do([{ type: "click", ref }]));
    if (!did || did.status !== "ok") { whole = false; break; }
    let now: Page | null = null;
    for (const end = Date.now() + COMES_MS; Date.now() < end && !task.final; ) { now = await still(); if (now && now.text !== before) break; now = null; }
    // Nothing came: perhaps it was the last page, perhaps not.
    if (!now) whole = false;
    page = now;
  }
  if (!page && !task.final && !lines.length) whole = false;
  if (!task.final) task.stepEnds(step);
  return { lines, whole };
}
