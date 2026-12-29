/**
 * Pictures that stand in messages, for the model that drafts, answers or summarizes. Only when the user switched it on, only of messages the
 * model gets anyway, the newest first and few of them. They come through Real Browser, by Teams' own id (`picture.*`): never a picture of the
 * page, nothing from other addresses, nothing on disk. What could not be looked at is counted, and said.
 */
import type { BlobRef } from "@pkm/sdk";
import { pace } from "./pace.js";
import type { Message } from "./page.js";

export const MOST_DRAFT = 3, MOST_SUMMARY = 6;
const POLL_MS = pace(400, 100), DIRECT_MS = pace(8000, 4000), OPENED_MS = pace(15_000, 4000);
/** Why not: switched off, the model has no eyes, Real Browser is older, or Teams did not give it. */
export type Blind = "off" | "model" | "browser" | "failed";
export interface Picture { /** Its message in the list that was given. */ n: number; image: BlobRef; mime: "image/png" | "image/jpeg" }
export interface Shown { list: Picture[]; /** Not looked at. */ left: number; why?: Blind }

export interface PictureTools {
  now(): number;
  sleep(ms: number): Promise<void>;
  browser<T>(method: string, params?: Record<string, unknown>, deadlineMs?: number): Promise<T>;
  on(): Promise<boolean>;
  /** Can the model see that would be asked? */
  sees(): Promise<boolean>;
  /** Teams is there; is Real Browser new enough? */
  ready(): Promise<boolean>;
  /** With the chat open in the hidden page: Teams then asks for its pictures itself. */
  open(chat: string, work: () => Promise<void>): Promise<void>;
}
interface State { state: "waiting" | "done" | "failed"; why: string | null; picture: { image: BlobRef; mime: Picture["mime"] } | null }

export class Pictures {
  constructor(private readonly t: PictureTools) {}
  async of(chat: string, list: Message[], most: number): Promise<Shown> {
    const all = list.flatMap((m, n) => (m.parts ?? []).filter(p => p.kind === "picture").map(p => ({ n, p }))).reverse();
    if (!all.length || most < 1) return { list: [], left: all.length };
    const none = (why: Blind): Shown => ({ list: [], left: all.length, why });
    if (!await this.t.on()) return none("off");
    if (!await this.t.sees().catch(() => false)) return none("model");
    const got: Picture[] = [], asked: Array<{ n: number; id: string; url: boolean }> = [];
    try {
      if (!await this.t.ready()) return none("browser");
      for (const { n, p } of all.filter(x => x.p.ref).slice(0, most)) {
        const start = (url?: string) => this.t.browser<{ id: string }>("picture.start", { ref: p.ref, ...(url ? { url } : {}) });
        const r = p.src ? await start(p.src).catch(() => start()) : await start();
        asked.push({ n, id: r.id, url: !!p.src });
      }
      const states = () => Promise.all(asked.map(a => this.t.browser<State>("picture.state", { id: a.id }))), missing = (l: State[]) => l.some(s => s.state === "waiting");
      const wait = async (ms: number, given: (s: State) => boolean) => { for (const end = this.t.now() + ms; ;) { const now = await states(); if (now.every(s => s.state !== "waiting" || given(s)) || this.t.now() >= end) return now; await this.t.sleep(POLL_MS); } };
      // A first "no" from its address is final for that way; the same picture may still come when Teams itself asks.
      const first = asked.some(a => a.url) ? await wait(DIRECT_MS, s => !!s.why) : await states();
      if (missing(first)) await this.t.open(chat, async () => { await wait(OPENED_MS, () => false); }).catch(() => undefined);
    } catch { /* what is there is used */ }
    for (const a of asked) { const s = await this.t.browser<State>("picture.state", { id: a.id, end: true }).catch(() => null); if (s?.picture) got.push({ n: a.n, image: s.picture.image, mime: s.picture.mime }); }
    got.reverse();
    return { list: got, left: all.length - got.length, ...(got.length < Math.min(all.length, most) ? { why: "failed" as const } : {}) };
  }
}
