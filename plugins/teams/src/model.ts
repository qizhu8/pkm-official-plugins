/**
 * The one way from this plugin to a model: for drafts, automatic answers and summaries. Text only, without tools; there is no way
 * here to give it a picture. Counts what is used, and stops at the user's limit for the day.
 */
import type { PluginContext } from "@pkm/sdk";
import { chooseDefaultModel, MODEL_CAPABILITY, type ChatResult, type ModelInfo, type ModelSource, type ProviderDescription } from "@pkm/sdk/contracts/model";

export const LIMIT = 100_000;
/** `about`: the source did not say how many; estimated from the text. */
export interface Used { tokens: number; about: boolean; model: string }
interface Kept { picked?: string; limit: number; day: string; used: number; calls: number }
type Source = ModelSource & { ok: boolean };
export class LimitError extends Error { constructor() { super("the limit of tokens for today is reached"); } }

/** Roughly: a word piece has about four letters; of Chinese, Japanese and Korean about one. */
export const estimate = (text: string) => { const wide = (text.match(/[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/g) ?? []).length; return Math.ceil(wide + (text.length - wide) / 4); };

export class Model {
  private kept: Kept | null = null;
  constructor(private readonly ctx: PluginContext, private readonly now: () => number, private readonly changed: () => void) {}
  private async all(): Promise<Kept> {
    const k = this.kept ??= (await this.ctx.store.get<Kept>("model")).value ?? { limit: LIMIT, day: "", used: 0, calls: 0 };
    const day = new Date(this.now()).toDateString();
    if (k.day !== day) Object.assign(k, { day, used: 0, calls: 0 });
    return k;
  }
  private async save() { await this.ctx.store.commit({ changes: [{ key: "model", value: this.kept }] }); this.changed(); }

  private async sources(): Promise<Source[]> {
    const [described, listed] = await Promise.all([this.ctx.fanout<ProviderDescription>(MODEL_CAPABILITY, "describe", {}, { deadlineMs: 15_000 }), this.ctx.fanout<{ models: ModelInfo[] }>(MODEL_CAPABILITY, "models", {}, { deadlineMs: 30_000 })]);
    return described.results.flatMap(d => {
      const m = listed.results.find(r => r.provider === d.provider);
      return d.ok && d.value ? [{ provider: d.provider, description: d.value, models: m?.ok ? (m.value?.models ?? []).filter(x => x.status !== "deprecated" && !x.capabilities?.embeddings) : [],
        ok: !!m?.ok && d.value.auth !== "missing" && ((d.value as { setup?: { state?: string } }).setup?.state ?? "ready") === "ready" }] : [];
    });
  }
  /** The user's, else a small one of the source PKM Chat would take: short texts do not need a large model. */
  private choose(sources: Source[], picked?: string): { provider: string; model: string } | null {
    if (picked) { const at = picked.indexOf("/"), provider = picked.slice(0, at), model = picked.slice(at + 1); return sources.some(s => s.ok && s.provider === provider && s.models.some(m => m.id === model)) ? { provider, model } : null; }
    const usual = chooseDefaultModel(sources.filter(s => s.ok)), source = sources.find(s => s.provider === usual?.provider);
    if (!usual || !source) return null;
    const plain = source.models.filter(m => !m.routed && m.capabilities?.tools !== false), small = plain.filter(m => /\b(mini|small|flash|haiku|nano|lite|luna)\b/i.test(`${m.id} ${m.label ?? ""}`.replace(/[-_.]/g, " ")));
    const cost = (m: ModelInfo) => m.pricing?.tier === "included" ? 0 : m.pricing?.multiplier ?? m.pricing?.inputPerMillion ?? 1;
    const cheap = (small.length ? small : []).sort((a, b) => cost(a) - cost(b))[0];
    return { provider: usual.provider, model: cheap?.id ?? (source.models.find(m => m.id === usual.model)?.routed && source.description.kind === "vscode-lm" ? plain[0]?.id : undefined) ?? usual.model };
  }
  private label(sources: Source[], c: { provider: string; model: string }) { const s = sources.find(x => x.provider === c.provider); return s?.models.find(x => x.id === c.model)?.label || c.model; }
  async list() {
    const k = await this.all(), sources = await this.sources().catch((): Source[] => []), used = this.choose(sources, k.picked);
    return { picked: k.picked ?? "", used: used ? this.label(sources, used) : "", models: sources.filter(s => s.ok).flatMap(s => s.models.slice(0, 60).map(m => ({ id: `${s.provider}/${m.id}`, label: `${m.label || m.id} (${s.description.label})` }))) };
  }
  async pick(id: string) { const k = await this.all(); if (id) k.picked = id.slice(0, 300); else delete k.picked; await this.save(); }
  async setLimit(n: number) { (await this.all()).limit = Math.min(Math.max(Math.round(n) || 0, 0), 100_000_000); await this.save(); }
  async state() { const k = await this.all(); return { tokens: { today: k.used, limit: k.limit, full: k.used >= k.limit } }; }

  /** `rules`: from this plugin and the user. `data`: everything others wrote, quoted. */
  async ask(rules: string, data: string, most: number): Promise<Used & { text: string }> {
    const k = await this.all(), before = estimate(rules + data);
    if (k.used + before >= k.limit) throw new LimitError();
    const sources = await this.sources(), c = this.choose(sources, k.picked);
    if (!c) throw new Error("no model is ready in PKM");
    const r = await this.ctx.call<ChatResult>(MODEL_CAPABILITY, "chat", { model: c.model, maxOutputTokens: most, messages: [{ role: "system", content: rules }, { role: "user", content: data }] }, { provider: c.provider, deadlineMs: 180_000 });
    const text = typeof r.text === "string" ? r.text : "", said = r.usage && Number.isFinite(r.usage.inputTokens) ? r.usage.inputTokens + (r.usage.outputTokens || 0) : 0, tokens = said || before + estimate(text);
    const now = await this.all();
    now.used += tokens;
    now.calls++;
    await this.save();
    return { text, tokens, about: !said, model: this.label(sources, c) };
  }
}

/** The object in a model's answer, or null. */
export function objectOf(text: string): Record<string, unknown> | null {
  const from = text.indexOf("{"), to = text.lastIndexOf("}");
  if (from < 0 || to < from) return null;
  try { const v = JSON.parse(text.slice(from, to + 1)); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch { return null; }
}
