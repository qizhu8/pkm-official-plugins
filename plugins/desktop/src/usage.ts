/**
 * What a task costs: the Copilot credits and the tokens of every model call, as the model's provider reports them. Tokens a
 * provider does not report are estimated by the rule PKM Chat uses too (bytes / 4), and the sum is called "about". Credits
 * are never estimated: each model has its own rates, and PKM has no table of them.
 */
import type { ChatMessage, ChatResult, ToolDefinition } from "@pkm/sdk/contracts/model";
import { fill, number, words, type Lang } from "./text.js";

export interface Usage {
  /** Model calls, and how many of them had a picture. */
  calls: number;
  pictures: number;
  /** All input, also what the provider had in its cache. */
  input: number;
  cached: number;
  output: number;
  /** At least one call was estimated. */
  about: boolean;
  /** Copilot credits (nano AIU; 1e9 = 1 credit) of the calls whose provider said them, and how many calls those are. */
  copilotNanoAiu?: number;
  creditCalls?: number;
}
/** The model as the user knows it. `copilot`: billed through GitHub Copilot. `routed`: the service picks one for each call. */
export interface Source { copilot: boolean; name: string; model: string; routed: boolean }
export interface Spent { model: number; look: number; act: number }
/** Where the looks at the screen went, ms in all: `hidden` asks what the user hid, `still` waits until nothing moves, `pipe` is the way to
 *  the helper and back, `store` hands the picture on. `second`: looks that only added a picture, and what those took. */
export interface Looks { n: number; hidden: number; still: number; capture: number; compare: number; elements: number; encode: number; pipe: number; store: number; second: number; secondMs: number; /** After what changed nothing: said in words, without a picture. */ quiet?: number }
export const NO_LOOKS: Looks = { n: 0, hidden: 0, still: 0, capture: 0, compare: 0, elements: 0, encode: 0, pipe: 0, store: 0, second: 0, secondMs: 0 };
export interface Used { line: string; details: string[] }
export const NOTHING: Usage = { calls: 0, pictures: 0, input: 0, cached: 0, output: 0, about: false };
/** What counts against the limit of a task: what the provider read from its cache costs a tenth, and every call sends all that was said before once more. */
export const weighed = (u: Pick<Usage, "input" | "output" | "cached">) => Math.round(u.input - .9 * u.cached + u.output);
export const total = (u: Pick<Usage, "input" | "output">) => u.input + u.output;

const bytes = (v: unknown) => Buffer.byteLength(typeof v === "string" ? v : JSON.stringify(v ?? ""), "utf8");
/** A picture of width × height pixels: about 750 pixels a token, as vision models count. */
export const pictureTokens = (width: number, height: number) => Math.ceil(width * height / 750);

export function estimateInput(messages: ChatMessage[], tools: ToolDefinition[], picture?: { width: number; height: number }): number {
  const text = messages.reduce((n, m) => n + 16 + (typeof m.content === "string" ? bytes(m.content) : m.content.reduce((k, p) => k + (p.type === "text" ? bytes(p.text) : 0), 0)) + (m.toolCalls ? bytes(m.toolCalls) : 0), 0);
  return Math.ceil((text + bytes(tools)) / 4) + (picture ? pictureTokens(picture.width, picture.height) : 0);
}

const reported = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

export function callUsage(result: Pick<ChatResult, "usage" | "text" | "toolCalls">, estimate: number, picture: boolean): Usage {
  const u = result.usage;
  const input = reported(u?.inputTokens) ? u!.inputTokens : estimate;
  const output = reported(u?.outputTokens) ? u!.outputTokens : Math.ceil((bytes(result.text ?? "") + bytes(result.toolCalls ?? [])) / 4);
  return { calls: 1, pictures: picture ? 1 : 0, input, cached: Math.min(input, reported(u?.cachedInputTokens) ? u!.cachedInputTokens! : 0), output,
    about: !reported(u?.inputTokens) || !reported(u?.outputTokens), ...(Number.isFinite(u?.copilotNanoAiu) && u!.copilotNanoAiu! >= 0 ? { copilotNanoAiu: u!.copilotNanoAiu, creditCalls: 1 } : {}) };
}

export const add = (a: Usage, b: Usage): Usage => ({ calls: a.calls + b.calls, pictures: a.pictures + b.pictures, input: a.input + b.input, cached: a.cached + b.cached, output: a.output + b.output, about: a.about || b.about,
  ...(a.creditCalls || b.creditCalls ? { copilotNanoAiu: (a.copilotNanoAiu ?? 0) + (b.copilotNanoAiu ?? 0), creditCalls: (a.creditCalls ?? 0) + (b.creditCalls ?? 0) } : {}) });

/** As PKM Chat writes them: small amounts with three digits. */
export const credits = (nano: number, lang: Lang) => new Intl.NumberFormat(lang === "en" ? "en-US" : "zh-CN", nano < 1e9 ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: 2 }).format(nano / 1e9);

/** What stands at the top of the task list at all times: "8.9 of 20 credits · Model · 19 of 40 pictures · 2:41". */
export function head(r: { usage: Usage; source?: Source; answered?: string[]; model?: string; limits?: { tokens: number; credits?: number; pictures?: number } }, ms: number, lang: Lang): string {
  const w = words(lang).used, u = r.usage, told = u.creditCalls ?? 0, n = (v: number) => number(v, lang), s = Math.floor(ms / 1000);
  const cost = told || !u.calls && r.source?.copilot ? fill(told >= u.calls ? w.headCredits : w.headAtLeast, { n: told ? credits(u.copilotNanoAiu ?? 0, lang) : "0", of: n(r.limits?.credits ?? 0) })
    : r.source?.copilot ? w.notTold : fill(w.headTokens, { n: `${u.about ? words(lang).about : ""}${n(total(u))}`, of: n(r.limits?.tokens ?? 0) });
  // Auto is no answer: which model it was, or that nobody says it.
  const model = r.answered?.at(-1) ?? (r.source?.routed ? w.headUnknown : r.source?.model ?? r.model ?? "");
  return [cost, model, fill(w.headPictures, { n: u.pictures, of: r.limits?.pictures ?? 0 }), `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`].filter(Boolean).join(" · ");
}

/**
 * "1.24 credits · GitHub Copilot, Auto" for the user, and everything behind it. `answered`: the models that really answered,
 * as far as the source says them; `limit`: the tokens one task may use.
 */
export function used(r: { usage: Usage; steps: Array<{ usage?: { picture?: boolean } }>; source?: Source; answered?: string[]; model?: string; limits?: { tokens: number }; time?: Spent }, lang: Lang): Used {
  const w = words(lang).used, u = r.usage, tokens = total(u), n = (v: number) => number(v, lang), answered = r.answered?.join(", ") ?? "";
  const source = r.source ?? { copilot: false, name: "", model: r.model ?? "", routed: false };
  const known = source.routed ? answered : answered || source.model;
  const who = [source.name, known ? (source.routed ? fill(w.byAuto, { model: known }) : known) : source.model].filter(Boolean).join(w.comma);
  const told = u.creditCalls ?? 0, amount = credits(u.copilotNanoAiu ?? 0, lang), one = u.copilotNanoAiu === 1e9;
  const about = u.about ? words(lang).about : "", shown = n(u.about ? Math.round(tokens / 100) * 100 : tokens);
  const cost = told >= u.calls ? fill(one ? w.credit : w.credits, { n: amount }) : told ? fill(one ? w.atLeastOne : w.atLeast, { n: amount }) : source.copilot ? w.notTold : fill(w.tokens, { about, n: shown });
  const share = r.limits?.tokens && told < u.calls ? Math.round(weighed(u) / r.limits.tokens * 100) : 0;
  return { line: `${cost[0].toUpperCase()}${cost.slice(1)} · ${who}`, details: [
    ...(source.routed && !answered ? [w.autoUnknown] : []),
    ...(told ? [fill(told >= u.calls ? w.toldAll : w.toldSome, { n: told, calls: u.calls })] : source.copilot ? [w.toldNone] : []),
    fill(w.calls, { steps: r.steps.length, calls: u.calls, pictures: u.pictures }),
    fill(w.counts, { about, input: n(u.input), cached: n(u.cached), output: n(u.output) }),
    ...(r.time ? [fill(w.time, { model: n(Math.round(r.time.model / 1000)), look: n(Math.round(r.time.look / 1000)), act: n(Math.round(r.time.act / 1000)) })] : []),
    ...(share && share <= 100 ? [fill(w.share, { share, limit: n(r.limits!.tokens) })] : []),
  ] };
}
