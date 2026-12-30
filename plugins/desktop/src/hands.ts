/**
 * The test of mouse and keyboard, started by the user's click on the plugin's page. It runs in a window of the helper's own (helper
 * core/hands.rs), without a model and without a picture. Its table is kept on this computer; the pace in it is what tasks use from then on.
 */
import type { PluginContext } from "@pkm/sdk";
import type { HelperLink } from "./link.js";
import { overlayLabels, words, type Lang } from "./text.js";

const KEY = "hands";
/** The program of the helper, which is also that of the test window. */
const APP = "pkm-desktop-helper.exe";
export interface Pace { pointUs?: number | null; characterUs?: number | null }
export interface Hands { at: number; helper: string; done: boolean; why?: string; pace?: Pace; [part: string]: unknown }

export class HandsTest {
  private running: { text: string; link?: HelperLink } | null = null;
  private failed: string | null = null;
  constructor(private readonly ctx: () => PluginContext, private readonly start: () => Promise<{ link: HelperLink; version: string }>, private readonly lang: Lang, private readonly asks = 10_000) {}

  get now() { return !!this.running; }
  async table(): Promise<Hands | null> { return (await this.ctx().store.get<Hands>(KEY).catch(() => null))?.value ?? null; }
  /** Null: never measured, or something was lost at every pace. */
  async pace(): Promise<Pace | null> {
    const p = (await this.table())?.pace;
    return typeof p?.pointUs === "number" ? p : null;
  }
  async state() { return { running: this.running?.text ?? null, failed: this.failed, table: await this.table() }; }
  private tell() { void this.ctx().publish("desktop.hands.changed", {}, { durable: false }).catch(() => undefined); }

  /** Returns at once; the page hears of the rest. */
  begin(): void {
    if (this.running) return;
    const w = words(this.lang).hands;
    [this.running, this.failed] = [{ text: w.begins }, null];
    this.tell();
    void this.run().catch(error => { this.failed = (error as Error).message; this.ctx().log.warn(`the test of mouse and keyboard: ${this.failed}`); }).finally(() => { this.running = null; this.tell(); });
  }

  private async run() {
    const { link, version } = await this.start(), w = words(this.lang).hands, running = this.running!;
    running.link = link;
    const off = link.onEvent(e => { if (e.event === "hands" && typeof e.text === "string") { running.text = e.text; this.tell(); } });
    try {
      await link.request("session.begin", { blocked: [], allowed: [], only: [APP], title: w.title, continues: false, labels: overlayLabels(this.lang) });
      const r = await link.request<Omit<Hands, "helper">>("hands.test", { words: w.window, asks: this.asks }, 10 * 60_000);
      // One that was stopped in the middle does not take the place of a whole one.
      if (r.done || !(await this.table())?.done) await this.ctx().store.commit({ changes: [{ key: KEY, value: { ...r, helper: version } }] });
      if (!r.done) this.failed = r.why === "stopped" ? w.stopped : String(r.why ?? "");
    } finally {
      off();
      await link.request("session.end", {}, 3000).catch(() => undefined);
      await link.close().catch(() => undefined);
    }
  }

  async stop() { await this.running?.link?.request("control", { action: "stop" }, 3000).catch(() => undefined); }
}
