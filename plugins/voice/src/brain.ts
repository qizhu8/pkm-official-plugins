/**
 * The model behind a call: which one answers, how much of the conversation it sees, how full that is. Read from PKM Chat and
 * set there, so it is the Chat's own setting, also after the call. Only the user's page asks for a change (`calls.ts`).
 */
import type { PluginContext } from "@pkm/sdk";

/** `effort`: chosen for this model; without it the model works as it does by itself. */
export interface Key { provider: string; id: string; effort?: string }
/** What the user chose last, for the next new Chat. `context` is missing when it is all the model can. */
export interface Wanted { model: Key | null; context?: number }
export type Cost = { kind: "included" } | { kind: "times"; n: number } | { kind: "metered"; input: number; output: number; currency: string };
export interface Choice { /** It runs on the user's own computer: nothing leaves it. */ here?: boolean; /** Null: PKM's Auto. */ key: Key | null; label: string; source: string; context: number | null; cost?: Cost; /** Known to cost more than the one in use. */ more?: boolean; inUse: boolean }
export interface Setup {
  model: Key | null; /** Of Auto: the model it takes now. */ label: string;
  /** Who runs the model: that is where the text of a call goes. `here`: on the user's own computer. */ source?: string; here?: boolean;
  /** The one chosen, else the model's own. */
  effort?: string;
  /** What can be chosen, lowest first; only with a PKM Chat that has the setting, and not for Auto. */
  efforts?: Array<{ /** Empty: as the model does by itself (it does not say how much that is). */ id: string; more: boolean }>;
  context: number | null; most: number | null; /** What the last answer sent to the model; `about`: PKM's estimate. */ used: number | null; about?: boolean;
}
const SIZES = [32_000, 64_000, 128_000, 200_000, 400_000, 1_000_000];
const FRESH_MS = 60_000;
/** Smaller than this and PKM's own instructions hardly fit. */
const LEAST = 16_000;

interface Info { id: string; label?: string; contextWindow?: number; status?: string; capabilities?: { tools?: boolean; embeddings?: boolean; reasoning?: { default?: string | null } | null }; effort?: { levels: Array<{ id: string; moreCredits?: boolean }>; default?: string | null }; pricing?: { tier?: string; multiplier?: number; inputPerMillion?: number; outputPerMillion?: number; currency?: string } }
interface Source { provider: string; models: Info[]; error?: unknown; description?: { label?: string; endpoint?: string | null; auth?: string; setup?: { state?: string } } }
interface Known { list: Array<{ key: Key; source: string; here: boolean; info: Info }>; auto: Key | null; preferred: Key | null }
const same = (a: Key | null | undefined, b: Key | null | undefined) => !!a && !!b && a.provider === b.provider && a.id === b.id;
const positive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

/** Only this computer answers there. */
export function onThisComputer(endpoint: string | null | undefined): boolean {
  try { return /^(?:localhost|\[::1\]|127(?:\.\d{1,3}){3})$/.test(new URL(endpoint ?? "").hostname); } catch { return false; }
}

const offers = (info: Info | undefined, effort: string) => info?.effort?.levels.some(l => l.id === effort) === true;

function costOf(info: Info): Cost | undefined {
  const p = info.pricing;
  if (positive(p?.inputPerMillion)) return { kind: "metered", input: p.inputPerMillion, output: p.outputPerMillion ?? 0, currency: p.currency ?? "USD" };
  if (p?.tier === "included") return { kind: "included" };
  return positive(p?.multiplier) ? { kind: "times", n: p.multiplier } : undefined;
}
/** Only what can be compared: a multiplier with a multiplier, a price with a price. */
export function dearer(a: Cost | undefined, b: Cost | undefined): boolean {
  if (!a || !b || a.kind === "included") return false;
  if (b.kind === "included") return true;
  if (a.kind === "times") return b.kind === "times" && a.n > b.n;
  return b.kind === "metered" && a.currency === b.currency && a.input + a.output > b.input + b.output;
}

export class Brain {
  private known: { at: number; what: Promise<Known> } | null = null;
  constructor(private readonly ctx: PluginContext, private readonly chat: () => string | undefined | Promise<string | undefined>, private readonly wanted: { get(): Wanted | undefined; set(w: Wanted): Promise<void> }) {}

  private models(): Promise<Known> {
    if (this.known && Date.now() - this.known.at < FRESH_MS) return this.known.what;
    const what = this.ctx.call<any>("pkm.chat", "models", {}, { deadlineMs: 20_000 }).then((r): Known => ({
      list: (r.providers as Source[]).filter(p => !p.error && p.description?.auth !== "missing" && (!p.description?.setup || p.description.setup.state === "ready"))
        .flatMap(p => p.models.filter(m => m.capabilities?.tools !== false && !m.capabilities?.embeddings && (!m.status || m.status === "active" || m.status === "unknown")).map(info => ({ key: { provider: p.provider, id: info.id }, source: p.description?.label ?? p.provider, here: onThisComputer(p.description?.endpoint), info }))),
      auto: r.auto ?? null, preferred: r.preferred ?? null }));
    this.known = { at: Date.now(), what };
    what.catch(() => { this.known = null; });
    return what;
  }
  /** The Chat's own choice; before there is a Chat, what the new one will get. */
  private async now(): Promise<{ model: Key | null; /** What Auto is in this Chat, where PKM Chat says it: PKM itself takes a small, quick one. */ auto?: Key; context?: number; used: number | null; about?: boolean }> {
    const id = await this.chat();
    if (!id) return { ...await this.forNew(), used: null };
    const [{ chat }, spent] = await Promise.all([this.ctx.call<any>("pkm.chat", "get", { chatId: id, light: true }), this.ctx.call<any>("pkm.chat", "performance", { chatId: id }).catch(() => null)]);
    // An answer with tools asks the model several times: the last time says how full it is.
    const last = (spent?.replies as any[] | undefined)?.findLast(r => r.rounds?.length)?.rounds.at(-1), real = last?.inputTokens;
    if (chat.autoModel) chat.model = null;
    return { ...(chat.autoModel ? { auto: { provider: chat.autoModel.provider, id: chat.autoModel.id } } : {}), model: chat.model?.provider && chat.model.id ? { provider: chat.model.provider, id: chat.model.id, ...(chat.model.effort ? { effort: String(chat.model.effort) } : {}) } : null, ...(positive(chat.contextWindow) ? { context: chat.contextWindow } : {}),
      ...(positive(real) ? { used: real } : positive(last?.estimatedInputTokens) ? { used: last.estimatedInputTokens, about: true } : { used: null }) };
  }
  /** What a new Chat of a call begins with: the last choice here, else the last one in PKM Chat. */
  async forNew(): Promise<Wanted> {
    const w = this.wanted.get(), k = await this.models();
    const there = w?.model && k.list.find(m => same(m.key, w.model));
    if (w && (!w.model || there)) return { ...w, model: there ? { ...there.key, ...(w.model!.effort && offers(there.info, w.model!.effort) ? { effort: w.model!.effort } : {}) } : null };
    return { model: k.preferred && k.list.some(m => same(m.key, k.preferred)) ? k.preferred : null };
  }
  async setup(): Promise<Setup> {
    const [now, k] = await Promise.all([this.now(), this.models()]), key = now.model ?? now.auto ?? k.auto, found = k.list.find(m => same(m.key, key)), info = found?.info, most = positive(info?.contextWindow) ? info.contextWindow : null;
    const effort = now.model?.effort && offers(info, now.model.effort) ? now.model.effort : info?.effort?.default ?? info?.capabilities?.reasoning?.default;
    return { model: now.model, label: info?.label ?? key?.id ?? "", ...(found ? { source: found.source } : {}), ...(found?.here ? { here: true } : {}), ...(effort ? { effort } : {}), ...(now.model && info?.effort?.levels.length ? { efforts: [...(info.effort.default ? [] : [{ id: "", more: false }]), ...info.effort.levels.map(l => ({ id: l.id, more: l.moreCredits === true }))] } : {}),
      context: now.context ?? most, most, used: now.used, ...(now.about ? { about: true } : {}) };
  }
  async choices(): Promise<{ models: Choice[]; sizes: number[]; setup: Setup }> {
    const [setup, k, { auto: own }] = await Promise.all([this.setup(), this.models(), this.now()]), auto = k.list.find(m => same(m.key, own ?? k.auto)), costNow = setup.model ? k.list.find(m => same(m.key, setup.model)) : auto, before = costNow && costOf(costNow.info);
    const row = (key: Key | null, label: string, { source, info, here }: Known["list"][number]): Choice => { const cost = costOf(info); return { key, label, source, ...(here ? { here } : {}), context: info.contextWindow ?? null, ...(cost ? { cost } : {}), ...(dearer(cost, before) ? { more: true } : {}), inUse: key ? same(key, setup.model) : !setup.model }; };
    return { setup, models: [...(auto ? [row(null, auto.info.label ?? auto.key.id, auto)] : []), ...k.list.map(m => row(m.key, m.info.label ?? m.key.id, m))],
      sizes: setup.most ? [...SIZES.filter(n => n < setup.most! * 0.95), setup.most] : [] };
  }
  /** The user's click. It counts from the next answer. */
  async choose(p: { model?: unknown; effort?: unknown; context?: unknown }): Promise<void> {
    const k = await this.models(), now = await this.now(), windowOf = (key: Key | null) => k.list.find(m => same(m.key, key ?? now.auto ?? k.auto))?.info.contextWindow ?? null, before = windowOf(now.model), change: { model?: Key | null; contextWindow?: number } = {};
    if (p.model !== undefined) {
      const raw = p.model as Partial<Key> | null, model = raw === null ? null : k.list.find(m => m.key.provider === raw.provider && m.key.id === raw.id)?.key;
      if (model === undefined) throw new Error("This model is not there any more.");
      // The model in use picked again keeps its effort; another one begins with its own.
      change.model = same(model, now.model) ? now.model : model;
    } else if (p.effort !== undefined) {
      const info = k.list.find(m => same(m.key, now.model))?.info, effort = String(p.effort ?? "");
      if (!now.model || effort && !offers(info, effort)) throw new Error("This model does not offer that.");
      change.model = { provider: now.model.provider, id: now.model.id, ...(effort && effort !== info?.effort?.default ? { effort } : {}) };
    }
    const model = change.model === undefined ? now.model : change.model, most = windowOf(model);
    if (p.context !== undefined) {
      const n = Math.floor(Number(p.context));
      if (!(n >= LEAST) || most && n > most) throw new Error("This model cannot see that much.");
      change.contextWindow = n;
    // "All it can" stays all the next model can, and nothing is more than that.
    } else if (now.context && most && (now.context > most || now.context === before)) change.contextWindow = most;
    const context = change.contextWindow ?? now.context, id = await this.chat();
    if (id) await this.ctx.call("pkm.chat", "configure", { chatId: id, ...change });
    await this.wanted.set({ model, ...(context && context !== most ? { context } : {}) });
  }
}
