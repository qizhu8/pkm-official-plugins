/**
 * Puts a heard sentence right with a small language model on this computer's graphics card: words that were misheard for one PKM
 * knows, fillers, punctuation. What it may change is decided in `core/cleanup.ts`. Never a model in the cloud. Late, gone or odd:
 * the sentence stays as it was heard.
 */
import type { PluginContext } from "@pkm/sdk";
import { EXAMPLES, instructions, LONGEST, merge } from "../core/cleanup.js";
import { weigh } from "../core/language.js";
import type { Terms } from "../core/terms.js";
import type { Model } from "../parts.js";
import { type Loading, NoCard, Program, type Writing } from "./program.js";
import type { Why } from "./voice.js";

/** One word, a yes, a no: nothing to put right, and nothing that may be changed. */
const LEAST = 5, REST_MS = 60_000;
/** Gemma's own signs around what each side says. */
const turn = (who: string, text: string) => `<|turn>${who}\n${text}<turn|>\n`;
export function prompt(terms: readonly string[], wishes: string): Pick<Writing, "before" | "after"> {
  return { before: turn("system", instructions(terms, wishes)) + EXAMPLES.map(([said, right]) => turn("user", `<said>${said}</said>`) + turn("model", right)).join("") + "<|turn>user\n<said>", after: "</said><turn|>\n<|turn>model\n" };
}

export class Tidy {
  readonly engine: Program;
  private resting = 0;
  private bad = 0;
  constructor(readonly model: Model, private readonly ctx: PluginContext, files: () => { program: string; model: string } | null, private readonly terms: () => Terms, private readonly wishes: () => string, idle?: ConstructorParameters<typeof Program>[2]) {
    this.engine = new Program(ctx, (): Loading | null => { const f = files(); return f && { ...f, family: model.card!.family, needMb: model.card!.needMb, warm: this.writing("好的，我看一下 log。") }; }, idle, "the clean-up");
  }
  private writing(text: string, terms = this.terms(), wishes = this.wishes()): Writing { return { ...prompt(terms.all.slice(0, 160), wishes), text, most: Math.min(500, 40 + text.length * 2) }; }
  get off() { return Date.now() < this.resting; }
  again() { this.resting = 0; this.bad = 0; }
  private failed(error: unknown): Why {
    const why: Why = error instanceof NoCard ? error.problem : /does not answer/.test((error as Error).message) ? "slow" : "failed";
    if (!(error instanceof NoCard)) this.ctx.log.warn(`${this.model.id}: ${(error as Error).message}`);
    if (++this.bad > 1 || why !== "slow") this.resting = Date.now() + REST_MS;
    return why;
  }
  start(): void { if (!this.off) void this.engine.start().catch(error => this.failed(error)); }
  /** The better text, or the same. At most `ms`. */
  async clean(text: string, ms: number, terms = this.terms(), wishes = this.wishes()): Promise<string> {
    if (this.off || ms < 100 || text.length > LONGEST || weigh(text) < LEAST) return text;
    if (this.engine.state !== "ready") { this.start(); return text; }
    try {
      const r = await this.engine.write(this.writing(text, terms, wishes), ms);
      this.bad = 0;
      return r.whole ? merge(text, r.text, terms) : text;
    } catch (error) { this.failed(error); return text; }
  }
  async trial(): Promise<Why | null> {
    this.again();
    try {
      await this.engine.start();
      const began = performance.now();
      await this.engine.write(this.writing("嗯，把 coppi 的 token 换掉，然后看一下端口 8123 是不是被占用了。"), 20_000);
      return performance.now() - began < 1200 ? null : "slow";
    } catch (error) { return this.failed(error); }
  }
  stop() { return this.engine.stop(); }
}
