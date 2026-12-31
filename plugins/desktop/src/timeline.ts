// Where the time of a learning run goes: every moment is one kind (what is done) and one purpose (what for); together they are the whole run.
export type Kind = "hands" | "elements" | "pictures" | "waits";
export type Purpose = "look" | "open" | "close" | "ready" | "do" | "judge" | "back";
type Cell = { ms: number; n: number };

export class Timeline {
  private readonly cells = new Map<string, Cell>();
  private at: Purpose[] = [];
  /** The innermost purpose counts: a menu opened while something is put back is an opening. */
  async during<T>(purpose: Purpose, act: () => Promise<T>): Promise<T> { this.at.push(purpose); try { return await act(); } finally { this.at.pop(); } }
  count(kind: Kind, ms: number) { const key = `${this.at.at(-1) ?? "look"}|${kind}`, c = this.cells.get(key) ?? { ms: 0, n: 0 }; c.ms += ms; c.n++; this.cells.set(key, c); }
  private sum(of: (purpose: string, kind: string) => boolean) { let ms = 0; for (const [k, c] of this.cells) if (of(...k.split("|") as [string, string])) ms += c.ms; return ms; }
  kind(kind: Kind) { return this.sum((_p, k) => k === kind); }
  purpose(...purposes: Purpose[]) { return this.sum(p => (purposes as string[]).includes(p)); }
  /** Seconds, and how many: `{ open: { hands: [12.1, 80], waits: [28, 80] } }`. */
  table() {
    const out: Record<string, Record<string, [number, number]>> = {};
    for (const [k, c] of [...this.cells].sort((a, b) => b[1].ms - a[1].ms)) { const [p, kind] = k.split("|") as [string, string]; (out[p] ??= {})[kind] = [secs(c.ms), c.n]; }
    return out;
  }
  /** `all` is the length of the run, `model` the time in which nothing but the model worked. */
  told(all: number, model: number) {
    const [hands, elements, pictures, waits] = (["hands", "elements", "pictures", "waits"] as const).map(k => this.kind(k)) as [number, number, number, number];
    return { all: secs(all), model: secs(model), waits: secs(waits), elements: secs(elements), pictures: secs(pictures), hands: secs(hands), idle: secs(Math.max(0, all - model - hands - elements - pictures - waits)),
      judging: secs(this.purpose("judge")), cleaning: secs(this.purpose("ready", "back", "close")), opening: secs(this.purpose("open")), by: this.table() };
  }
}
const secs = (ms: number) => Math.round(ms / 100) / 10;
/** One line for Copy result. */
export const timeLine = (t: ReturnType<Timeline["told"]>) => `Time ${t.all} s: model alone ${t.model}, waiting for the program ${t.waits}, elements ${t.elements}, pictures ${t.pictures}, hand ${t.hands}, idle ${t.idle}; of this judging ${t.judging}, opening ${t.opening}, putting back ${t.cleaning}`;
