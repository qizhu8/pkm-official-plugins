/**
 * How fast the index builds and how long is left, in one place, so the setup card, Settings › Retrieval models, the
 * Router's Retrieval worker and Status › Who is busy say the same time.
 *
 * Work is counted in weight (about the tokens a text costs the model: a fixed part plus its characters up to what the
 * model reads), not in texts: sections differ a lot in length. The pace is an exponential moving average over time
 * (τ = 60 s), so the time left settles instead of jumping with each batch; before the first batch it comes from the
 * pace measured on this computer last time (same model and device) or from a device-aware prior.
 */
import os from "node:os";

/** Characters the model reads at most (512 tokens of E5, a few characters each); longer texts cost no more. */
export const READ_CHARS = 2_048;
/** What a text sent to the model is cut to (the model truncates to its tokens anyway; this keeps the pipe small). */
export const SEND_CHARS = 8_000;
export const weight = (text: string) => 64 + Math.min(text.length, READ_CHARS);

export type DeviceKind = "cpu" | "cuda" | "rocm" | "mps";
export interface Device { kind: DeviceKind; name?: string | null; index?: number | null; threads?: number | null; fp16?: boolean; inProcess?: boolean }

/** CPU threads by default: half the cores, at least 1 and at most 8 (more threads barely help one model). */
export function autoThreads(cores = (os.availableParallelism?.() ?? os.cpus().length) || 1): number {
  return Math.max(1, Math.min(8, Math.floor(cores / 2)));
}

/**
 * A prior pace (weight per second) before anything was measured. Measured with multilingual-e5-small (PKM 5.1.22,
 * a 48-core Xeon, A6000): about 4,700 weight/s on 2 threads, 3,400 per thread on 8; about 1.5 M on an A6000 in fp16.
 * Larger models are slower in proportion to their size (`scale`: 1 for small, about 0.3 for base).
 */
export function priorRate(device: Device, scale = 1): number {
  if (device.kind === "cpu") return 5_000 * Math.pow(Math.max(1, device.threads ?? 1), 0.8) * scale;
  if (device.kind === "mps") return 60_000 * scale;
  return 1_500_000 * scale;
}
/** About how much slower a model is than E5 small, from its size on disk (E5 small ≈ 470 MB, base ≈ 1.1 GB). */
export const modelScale = (bytes: number | null | undefined) => !bytes ? 1 : Math.max(0.1, Math.min(1, 480e6 / bytes)) ** 1.3;

export class Pace {
  private ema: number | null;
  private measured = false;
  constructor(prior: number | null, private tauMs = 60_000) { this.ema = prior && prior > 0 ? prior : null; }
  /** One batch: `work` weight in `ms`. The first measurement replaces the prior. */
  add(work: number, ms: number) {
    if (!(work > 0) || !(ms > 0)) return;
    const rate = work / (ms / 1000);
    if (this.ema === null || !this.measured) this.ema = rate;
    else this.ema += (1 - Math.exp(-ms / this.tauMs)) * (rate - this.ema);
    this.measured = true;
  }
  get rate() { return this.ema; }
  get isMeasured() { return this.measured; }
  etaMs(remaining: number): number | null { return this.ema && remaining >= 0 ? Math.round(remaining / this.ema * 1000) : null; }
}

/**
 * The order to embed in: texts of similar length together (little padding in a batch), the batches themselves in a
 * fixed shuffled order so progress by count tracks progress by work (an ETA from counts stays honest too).
 */
export function plan(items: number[], weightOf: (i: number) => number, batch: number): number[][] {
  const sorted = [...items].sort((a, b) => weightOf(a) - weightOf(b) || a - b);
  const batches: number[][] = [];
  for (let i = 0; i < sorted.length; i += batch) batches.push(sorted.slice(i, i + batch));
  let seed = 0x9e3779b9 ^ items.length;
  const random = () => { seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) >>> 0; seed ^= seed + Math.imul(seed ^ (seed >>> 7), 61); return (seed >>> 0) / 4294967296; };
  for (let i = batches.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [batches[i], batches[j]] = [batches[j], batches[i]]; }
  return batches;
}

/** "on GPU 0 (NVIDIA RTX A6000)", "on CPU, 8 threads". */
export function deviceWords(d: Device | null | undefined): { en: string; "zh-hans": string } | null {
  if (!d) return null;
  if (d.kind === "cpu") return d.inProcess ? { en: "in PKM (test model)", "zh-hans": "在 PKM 内（测试模型）" }
    : { en: `on CPU, ${d.threads ?? 1} thread${d.threads === 1 ? "" : "s"}`, "zh-hans": `CPU，${d.threads ?? 1} 个线程` };
  const label = d.kind === "mps" ? "Apple GPU" : `GPU ${d.index ?? 0}`;
  return { en: `on ${label}${d.name ? ` (${d.name})` : ""}`, "zh-hans": `${d.kind === "mps" ? "Apple GPU" : `GPU ${d.index ?? 0}`}${d.name ? `（${d.name}）` : ""}` };
}
