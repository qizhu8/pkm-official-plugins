/**
 * The test of mouse and keyboard, started by the user's click on the plugin's page. It runs in a window of the helper's own (helper
 * core/hands.rs), without a model and without a picture. Its table is kept on this computer; how it types best is what tasks use from then on.
 */
import type { PluginContext } from "@pkm/sdk";
import type { HelperLink } from "./link.js";
import { overlayLabels, words, type Lang } from "./text.js";

const DRAWINGS = ["basic", "signature", "solids", "still"];
const KEY = "hands", LAST = "hands.last";
/** The program of the helper, which is also that of the test window. */
const APP = "pkm-desktop-helper.exe";
export interface Pace { pointUs?: number | null; characterUs?: number | null; /** Long texts at full speed. */ bursts?: boolean }
export interface Hands { at: number; helper: string; done: boolean; why?: string; /** `window`, `front`, `input` or `helper`: what went wrong. */ code?: string; pace?: Pace; [part: string]: unknown }

/** `limits`: look for the fastest paces anew. `everything`: also the large drawings. `seed`: only the drawings of that number again. */
export interface How { /** Not the test: a picture he takes himself, drawn beside it. */ picture?: boolean; limits?: boolean; everything?: boolean; seed?: number }

export class HandsTest {
  /** The window with the last result, which he has not closed yet. */
  private rests: HelperLink | null = null;
  private running: { text: string; link?: HelperLink } | null = null;
  private failed: string | null = null;
  /** The run that is going on, to its very end. */
  private whole: Promise<void> = Promise.resolve();
  constructor(private readonly ctx: () => PluginContext, private readonly start: () => Promise<{ link: HelperLink; version: string }>, private readonly lang: Lang, private readonly asks = 10_000) {}

  get now() { return !!this.running; }
  async table(): Promise<Hands | null> { return (await this.ctx().store.get<Hands>(KEY).catch(() => null))?.value ?? null; }
  /** How this computer is typed and drawn on. Null: never measured. One helper took the pace its own busy window needed for that of the computer: that
   *  one is forgotten. */
  async pace(): Promise<Pace | null> {
    const t = await this.table(), p = t?.pace;
    return typeof p?.pointUs === "number" ? { ...p, ...(t!.helper === "0.6.9" ? { pointUs: 0, bursts: true } : {}) } : null;
  }
  /** What was right within the last month: a shorter test confirms it. */
  private async known(): Promise<Record<string, unknown> | null> {
    const t = await this.table() as (Hands & { slow?: { gapUs?: unknown }; text?: { evenPerSecond?: unknown } }) | null, slow = t?.slow?.gapUs, character = t?.pace?.characterUs, even = t?.text?.evenPerSecond;
    if (!t || Date.now() - t.at > 30 * 86_400_000 || typeof slow !== "number" || typeof character !== "number") return null;
    // How long each part takes: not from a run that had to look for a pace.
    return { slow, character, ...(typeof even === "number" ? { even } : {}), ...(t.tests && t.helper !== "0.6.9" ? { seconds: t.tests } : {}) };
  }
  /** `last`: the newest one, when it came to nothing; the whole one before it stays. */
  async state() {
    const [table, last] = [await this.table(), (await this.ctx().store.get<Hands>(LAST).catch(() => null))?.value ?? null];
    return { running: this.running?.text ?? null, failed: this.failed ?? (last ? this.says(last) : null), table, last };
  }
  private says(h: Hands) {
    const w = words(this.lang).hands;
    return h.why === "stopped" ? w.stopped : w.failed[h.code as keyof typeof w.failed] ?? w.failed.input;
  }
  private async keep(h: Hands) {
    // One that came to nothing does not take the place of a whole one.
    await this.ctx().store.commit({ changes: h.done ? [{ key: KEY, value: h }, { key: LAST, value: null }] : [{ key: LAST, value: h }] });
    if (!h.done) this.ctx().log.warn(`the test of mouse and keyboard: ${JSON.stringify(h).slice(0, 2000)}`);
  }
  private tell() { void this.ctx().publish("desktop.hands.changed", {}, { durable: false }).catch(() => undefined); }

  /** Returns at once; the page hears of the rest. */
  begin(how: How = {}): void {
    if (this.running) return;
    const w = words(this.lang).hands;
    [this.running, this.failed] = [{ text: w.begins }, null];
    this.tell();
    let helper = "";
    const { rests } = this;
    this.rests = null;
    this.whole = Promise.resolve(rests?.close()).catch(() => undefined).then(() => this.run(v => { helper = v; }, how)).catch(async error => {
      const h: Hands = { at: Date.now(), helper, done: false, code: "helper", why: (error as Error).message };
      this.failed = this.says(h);
      await this.keep(h);
    }).catch(error => this.ctx().log.warn(`the test of mouse and keyboard: ${(error as Error).message}`)).finally(() => { this.running = null; this.tell(); });
  }

  private async run(started: (version: string) => void, how: How) {
    // Something runs that would be lost: an update waits for it.
    const { executions } = this.ctx(), made = await executions.create({ kind: "desktop-test", start: true, leaseMs: 60_000, title: { en: words("en").hands.title, "zh-hans": words("zh-hans").hands.title } } as never).catch(() => null);
    const beat = made && setInterval(() => void executions.heartbeat(made.execution.id, made.lease!.epoch, { leaseMs: 60_000 }).catch(() => undefined), 20_000);
    try { await this.measure(started, how); } finally {
      if (beat) clearInterval(beat);
      if (made) await executions.update(made.execution.id, made.lease!.epoch, { state: "succeeded", result: {} }).catch(() => undefined);
    }
  }

  private async measure(started: (version: string) => void, how: How) {
    const known = await this.known();
    const { link, version } = await this.start(), w = words(this.lang).hands, running = this.running!;
    running.link = link;
    started(version);
    const off = link.onEvent(e => { if (e.event === "hands" && typeof e.text === "string") { running.text = e.text; this.tell(); } });
    // The result stays on the white area until he closes it, or wants another run from there.
    let ended: (chosen: string) => void = () => undefined;
    const end = new Promise<string>(resolve => { ended = resolve; }), offEnd = link.onEvent(e => { if (e.event === "hands.end") ended(String(e.chosen ?? "close")); else if (e.event === "exit") ended("close"); });
    let stays = false;
    try {
      await link.request("session.begin", { blocked: [], allowed: [], only: [APP], title: w.title, continues: false, labels: overlayLabels(this.lang) });
      if (how.picture) {
        // The picture is only in the helper, and gone with its window; nothing of it is kept here. He decides how long that takes.
        const r = await link.request<{ done: boolean; why?: string; code?: string }>("hands.test", { picture: true, words: w.window }, 3 * 3_600_000);
        if (!r.done && r.why !== "stopped") {
          this.failed = this.says(r as Hands);
          this.ctx().log.warn(`drawing a picture: ${JSON.stringify(r).slice(0, 1000)}`);
        }
        return;
      }
      const r = await link.request<Omit<Hands, "helper">>("hands.test", { words: w.window, asks: this.asks, known: known ?? {}, ...(how.limits ? { limits: true } : {}), ...(how.everything ? { everything: true } : {}),
        ...(how.seed !== undefined ? { seed: how.seed, only: DRAWINGS.slice(0, how.everything ? 4 : 2) } : {}) }, 15 * 60_000);
      const old = how.seed !== undefined ? await this.table() : null;
      await this.keep({ ...(old && r.done ? { ...old, drawings: r.drawings, seed: r.seed } : r), helper: version } as Hands);
      stays = true;
    } finally {
      off();
      await link.request("session.end", {}, 3000).catch(() => undefined);
      const over = async () => { offEnd(); await link.close().catch(() => undefined); };
      if (!stays) await over();
      else {
        this.rests = link;
        const { whole } = this;
        void end.then(async chosen => {
          const mine = this.rests === link;
          if (mine) this.rests = null;
          await over();
          await whole;
          if (mine && !this.running && chosen === "own") this.begin({ picture: true });
          else if (mine && !this.running && (chosen === "again" || chosen === "same")) this.begin(chosen === "same" ? { ...how, seed: (await this.table())?.seed as number | undefined } : { ...how, seed: undefined, limits: undefined });
        });
      }
    }
  }

  /** Also the window with the last result. */
  async close() { await this.stop(); const { rests } = this; this.rests = null; await rests?.close().catch(() => undefined); }
  async stop() { await this.running?.link?.request("control", { action: "stop" }, 3000).catch(() => undefined); }
}
