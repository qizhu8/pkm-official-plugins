/**
 * The GraphRAG worker's lifecycle in plain words (pure: no I/O, `now` is given), for the Router's Retrieval worker,
 * this plugin's view and its setup page:
 *
 *   off           no model chosen                                   → Choose model
 *   needs-setup   a Python environment / its packages / a permission → Set up
 *   downloading   the environment's packages or upstream's offline resources
 *   building      extracting entities x/y chunks · summarizing · building communities · writing reports x/y · embedding
 *   paused        a build the user stopped, its progress kept (upstream's LLM cache)  → Resume
 *   ready         generation, nodes / edges / communities; shadow unless the user turned it on for answers
 *   problem       the last build failed / the model server does not answer          → Retry / View log
 */

/** Upstream workflows → the steps a person reads (the adapter sends them with each event). */
export const PHASES = ["read", "extract", "communities", "reports", "embed"] as const;
export type Phase = typeof PHASES[number];

export interface BuildProgress {
  generation: number;
  reason: string;
  since: number;
  phase: Phase;
  /** Upstream's own counter in this phase (chunks while extracting, descriptions while summarizing, communities…). */
  done: number;
  total: number;
  /** Extracting: chunks; summarize: descriptions (upstream's second loop inside extract_graph); reports: communities. */
  unit: "chunks" | "descriptions" | "communities" | null;
  /** Chunks of the extraction step (fixed once known), for the overall estimate. */
  chunks: number | null;
  etaMs: number | null;
  /** Items per second in this phase (moving average). */
  rate: number | null;
  /** What changed, for an update. */
  cause?: { count: number; where: string } | null;
}

/** Exponential moving average of the pace (items / s) with a 60 s time constant, so the time left is steady. */
export class Pace {
  private rate: number | null = null;
  private last: { at: number; done: number } | null = null;
  constructor(private readonly tauMs = 60_000) {}
  reset() { this.rate = null; this.last = null; }
  observe(done: number, at: number): number | null {
    if (!this.last || done < this.last.done) { this.last = { at, done }; return this.rate; }
    const dt = at - this.last.at;
    if (dt < 1_000) return this.rate;
    const r = (done - this.last.done) / (dt / 1000);
    const a = 1 - Math.exp(-dt / this.tauMs);
    this.rate = this.rate === null ? r : this.rate + a * (r - this.rate);
    this.last = { at, done };
    return this.rate;
  }
  /** ms left for `remaining` items at the current pace (null until it is meaningful). */
  eta(remaining: number): number | null {
    return this.rate && this.rate > 0 ? Math.round(remaining / this.rate * 1000) : null;
  }
}

/** Which counter an upstream progress event is: the summarize loop reuses extract_graph's workflow. */
export function unitOf(phase: Phase, total: number, chunks: number | null): BuildProgress["unit"] {
  if (phase === "extract") return chunks !== null && total !== chunks ? "descriptions" : "chunks";
  if (phase === "reports") return "communities";
  return null;
}

const n = (x: number) => Math.round(x).toLocaleString("en");
export function span(ms: number, lang: "en" | "zh-hans" = "en"): string {
  const s = ms / 1000, m = Math.round(s / 60);
  if (lang === "en") return s < 60 ? `${Math.max(1, Math.round(s))} s` : m < 90 ? `${m} min` : `${(s / 3600).toFixed(1)} h`;
  return s < 60 ? `${Math.max(1, Math.round(s))} 秒` : m < 90 ? `${m} 分钟` : `${(s / 3600).toFixed(1)} 小时`;
}

/** "Building graph: extracting entities 120 / 579 chunks · about 40 min left" (and zh-hans). */
export function progressWords(b: BuildProgress): { en: string; "zh-hans": string } {
  const left = b.etaMs !== null && b.done < b.total ? b.etaMs : null;
  const step = {
    read: ["reading the notes", "读取笔记"],
    extract: b.unit === "descriptions" ? [`summarizing ${n(b.done)} / ${n(b.total)} entity descriptions`, `汇总实体描述 ${n(b.done)} / ${n(b.total)}`]
      : [`extracting entities ${n(b.done)} / ${n(b.total)} chunks`, `抽取实体 ${n(b.done)} / ${n(b.total)} 个分块`],
    communities: ["building communities", "构建社区"],
    reports: [`writing community reports ${n(b.done)} / ${n(b.total)}`, `撰写社区报告 ${n(b.done)} / ${n(b.total)}`],
    embed: ["embedding", "生成向量"],
  }[b.phase];
  const en = [`Building graph: ${step[0]}`, left !== null && `about ${span(left)} left`].filter(Boolean).join(" · ");
  const zh = [`正在构建图谱：${step[1]}`, left !== null && `约剩 ${span(left, "zh-hans")}`].filter(Boolean).join(" · ");
  return { en, "zh-hans": zh };
}

export interface Counts { documents?: number; text_units?: number; entities?: number; relationships?: number; communities?: number; community_reports?: number }

/** "Ready · generation 3 · 1,599 nodes / 1,274 edges · 104 communities". */
export function readyWords(generation: number, c: Counts, serving: "shadow" | "on"): { en: string; "zh-hans": string } {
  const tail = serving === "on" ? ["answers next to keyword search", "与关键词检索一起回答"] : ["shadow: not used for answers", "影子模式：不用于回答"];
  return {
    en: `Ready · generation ${generation} · ${n(c.entities ?? 0)} nodes / ${n(c.relationships ?? 0)} edges · ${n(c.communities ?? 0)} communities · ${tail[0]}`,
    "zh-hans": `就绪 · 第 ${generation} 代 · ${n(c.entities ?? 0)} 个节点 / ${n(c.relationships ?? 0)} 条边 · ${n(c.communities ?? 0)} 个社区 · ${tail[1]}`,
  };
}

/**
 * The projected cost of a full build from measured rates on this computer (or the A6000 prior measured for the
 * PKM research note: Qwen3-4B-Instruct-2507 on vLLM, 45 notes / 96 chunks in 17.6 min → about 11 s per chunk end to end).
 */
export const PRIOR_SECONDS_PER_CHUNK = 11;
export const CHARS_PER_CHUNK = 3_200;
export function plan(chars: number, secondsPerChunk = PRIOR_SECONDS_PER_CHUNK) {
  const chunks = Math.max(1, Math.ceil(chars / CHARS_PER_CHUNK));
  return { chunks, seconds: Math.round(chunks * secondsPerChunk) };
}
