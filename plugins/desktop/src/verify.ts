/**
 * At the end of a table job: whether the tool's own list has every row, once. The page may have said "sent" too early, or lost one. The
 * list is the one on the page the job began at, compared with how it was before the first row. Without a list that is said, too.
 */
import type { DesktopTask } from "./desktop.js";
import type { Item } from "./job.js";
import { listedIn, readList, type Listed } from "./list.js";
import { fill, words, type Lang } from "./text.js";
import type { Web } from "./web.js";

const WAIT_S = 20, PAUSE_MS = 1500;
/** What a row can be found by: its number, its name, and what was sent; only what no other row has. */
function keysOf(item: Item, items: Item[]): Record<string, string> {
  const all = (i: Item): Record<string, string> => ({ ...Object.fromEntries((i.sent ?? []).map(l => [`sent:${l.label}`, l.value])), name: i.name, ...(i.got ? { got: i.got } : {}) });
  return Object.fromEntries(Object.entries(all(item)).filter(([k, v]) => v.length > 1 && items.every(i => i === item || all(i)[k] !== v)));
}

export class Verify {
  private before: Listed | null = null;
  constructor(private readonly task: DesktopTask, private readonly web: Web, private readonly lang: Lang, private readonly url: string | null) {
    task.verify = () => this.after();
  }
  /** Before the first row; the page is loaded anew after it, so a dialog another job left open is gone. */
  async begin(): Promise<void> { if (this.url) this.before = await readList(this.task, this.web, this.url, words(this.lang).web.listBefore); }

  private async after(): Promise<void> {
    const { task } = this, job = task.record.job!, w = words(this.lang).web, rows = job.items.filter(i => !i.earlier && i.pressed);
    if (!rows.length || task.final) return;
    job.checked = { how: "none" };
    /** Nowhere to look. Where at least as many went wrong as right, what the page says of the others is not believed either. */
    const blind = () => { const done = rows.filter(i => i.state === "done"); if (rows.length - done.length >= done.length) for (const i of done) Object.assign(i, { state: "check", note: w.noList }); };
    if (!this.url || !this.before) return blind();
    const times = (l: Listed, key: string) => l.lines.filter(x => listedIn(x, key)).length;
    let now: Listed | null = null, best: { key: string; n: Map<Item, number> } | null = null;
    // A tool may need a moment until its list has the last ones.
    for (let n = 1, end = Date.now() + (task.timing.listS ?? WAIT_S) * 1000; ; n++, await new Promise(r => setTimeout(r, PAUSE_MS))) {
      now = await readList(task, this.web, this.url, w.listAfter).catch(() => null);
      if (task.final) return;
      if (!now) break;
      best = null;
      for (const key of new Set(rows.flatMap(i => Object.keys(keysOf(i, job.items))))) {
        const n = new Map(rows.map(i => { const k = keysOf(i, job.items)[key]; return [i, k ? times(now!, k) - times(this.before!, k) : 0]; }));
        const found = (m: Map<Item, number>) => [...m.values()].filter(x => x > 0).length;
        if (found(n) && (!best || found(n) > found(best.n) || found(n) === found(best.n) && key === "got")) best = { key, n };
      }
      if (best && rows.every(i => best!.n.get(i)! > 0) || Date.now() > end || !best && n > 1) break;
    }
    if (!now || !best) return blind();
    // How often one entry shows on the page: the same for nearly all.
    const shows = [...best.n.values()].filter(n => n > 0).sort((a, b) => a - b), usual = shows[Math.floor((shows.length - 1) / 2)];
    const missing = rows.filter(i => best!.n.get(i)! <= 0), twice = rows.filter(i => best!.n.get(i)! > usual);
    if (missing.length && !now.whole) return;
    for (const i of rows) {
      if (missing.includes(i)) Object.assign(i, { state: "check", note: w.notInList });
      else if (twice.includes(i)) Object.assign(i, { state: "check", note: fill(w.twiceInList, { n: Math.round(best.n.get(i)! / usual) }) });
      // Nobody saw it on the page, and here it is.
      else if (i.state === "check") Object.assign(i, { state: "done", note: w.inList });
    }
    job.checked = { how: "list", n: rows.length - missing.length, missing: missing.map(i => i.name), twice: twice.map(i => i.name) };
  }
}
