/**
 * The better ear: a model on the graphics card reads the finished sentence again and is told the words PKM knows. A light
 * recognizer finds the pauses and shows the words at once; what the card cannot read in time stays as that one read it.
 */
import type { PluginContext } from "@pkm/sdk";
import { ANSWER_CONTEXT } from "../core/answers.js";
import type { Terms } from "../core/terms.js";
import { alike, contextFor, echoes, written } from "../core/vocabulary.js";
import type { Read } from "../engine/listen.js";
import type { Model } from "../parts.js";
import type { Why } from "./voice.js";
import { type Loading, NoCard, Program } from "./program.js";

export interface EarTimes { /** Never a longer wait for the card in one sentence. */ wait: number; rest: number }
const TIMES: EarTimes = { wait: 2000, rest: 60_000 };
const HAN = /\p{Script=Han}/gu;
/** Shorter is a click or a breath, and the model would make words of it. */
const LEAST_BYTES = 0.25 * 32_000, MOST_BYTES = 60 * 32_000;

export class CardEar {
  readonly engine: Program;
  private resting: { until: number; why: Why } | null = null;
  private bad = 0;
  private readonly times: EarTimes;
  constructor(readonly model: Model, private readonly ctx: PluginContext, files: () => { program: string; model: string } | null, /** A real sentence: with silence the driver of the card would translate only a part, and the first thing he says would wait four seconds. */ private readonly sample: () => Buffer, private readonly terms: () => Terms, times: Partial<EarTimes> = {}, idle?: ConstructorParameters<typeof Program>[2]) {
    this.times = { ...TIMES, ...times };
    this.engine = new Program(ctx, (): Loading | null => { const f = files(); return f && { ...f, family: model.card!.family, session: model.card!.session, needMb: model.card!.needMb, warm: { pcm: sample(), context: contextFor(terms().all), options: { language: "zh" } } }; }, idle, "the better ear");
  }
  /** Why the light one is alone at the moment. */
  get off(): Why | null { return this.resting && Date.now() < this.resting.until ? this.resting.why : null; }
  again() { this.resting = null; this.bad = 0; }
  private failed(why: Why): Why { if (++this.bad > 1 || why !== "slow") this.resting = { why, until: Date.now() + this.times.rest * (this.bad > 3 ? 10 : 1) }; return why; }
  private whyOf(error: unknown): Why { if (error instanceof NoCard) return error.problem; this.ctx.log.warn(`${this.model.id}: ${(error as Error).message}`); return /does not answer/.test((error as Error).message) ? "slow" : "failed"; }
  /** Somebody begins to talk. */
  start(): void { if (!this.off) void this.engine.start().catch(error => { this.failed(this.whyOf(error)); }); }

  /** `first`: how the light one read it. null: that one counts. */
  async read(pcm: Buffer, first: Read, wait = this.times.wait, /** Of the computer he talks at, when it is another one. */ terms = this.terms()): Promise<Read | null> {
    if (this.off || pcm.length < LEAST_BYTES || pcm.length > MOST_BYTES) return null;
    const until = Date.now() + Math.min(wait, this.times.wait), left = () => until - Date.now();
    try {
      if (this.engine.state !== "ready") {
        this.start();
        const up = await Promise.race([this.engine.start().then(() => true, () => false), new Promise<false>(r => setTimeout(() => r(false), left()).unref?.())]);
        if (!up || left() < 200) return null;
      }
      const has = first.text.match(HAN)?.length ?? 0;
      // Told that it is Chinese it does not translate a sentence with many English words. Another language it finds by itself.
      const options: Record<string, string> = has > 1 && (!first.lang || first.lang === "zh") ? { language: "zh" } : {};
      let { text } = await this.engine.hear(pcm, contextFor(terms.all), options, left());
      if (echoes(text, first.text, terms.all)) ({ text } = await this.engine.hear(pcm, "", options, Math.max(300, left())));
      this.bad = 0;
      // Nothing, or much more or much less than was said: the light one is right.
      if (!text.trim() || echoes(text, first.text, terms.all) || first.text.length > 24 && text.length < first.text.length * 0.35) return null;
      const now = written(text, terms), same = alike(now, written(first.text, terms));
      // Two that read the same are as sure as the first was; two that differ are not.
      return { text: now, ...(first.lang ? { lang: first.lang } : {}), ...(same ? first.sure !== undefined ? { sure: first.sure } : {} : { sure: 0 }) };
    } catch (error) { this.failed(this.whyOf(error)); return null; }
  }
  /** A short answer: told which answers there are, or read in the usual way. null: it cannot now. */
  async short(pcm: Buffer, told: boolean, ms: number): Promise<string | null> {
    if (this.off || ms < 150 || pcm.length < LEAST_BYTES) return null;
    if (this.engine.state !== "ready") { this.start(); return null; }
    try { const { text } = await this.engine.hear(pcm, told ? ANSWER_CONTEXT : contextFor(this.terms().all), { language: "zh" }, ms); this.bad = 0; return text; } catch (error) { this.failed(this.whyOf(error)); return null; }
  }
  /** After the download: does it run here, and fast enough? */
  async trial(): Promise<Why | null> {
    this.again();
    try {
      await this.engine.start();
      const began = performance.now();
      await this.engine.hear(this.sample(), contextFor(this.terms().all), {}, 20_000);
      return performance.now() - began < 1500 ? null : "slow";
    } catch (error) { return this.whyOf(error); }
  }
  stop() { return this.engine.stop(); }
}
