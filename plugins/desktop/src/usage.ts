/**
 * What a task costs: the tokens of every model call, as the model's provider reports them. Where a provider reports
 * nothing, they are estimated by the rule PKM Chat uses too (bytes / 4), and the sum is called "about".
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
  /** Copilot credits (nano AIU), when the provider says them. */
  copilotNanoAiu?: number;
}
export const NOTHING: Usage = { calls: 0, pictures: 0, input: 0, cached: 0, output: 0, about: false };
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
    about: !reported(u?.inputTokens) || !reported(u?.outputTokens), ...(reported(u?.copilotNanoAiu) ? { copilotNanoAiu: u!.copilotNanoAiu } : {}) };
}

export const add = (a: Usage, b: Usage): Usage => ({ calls: a.calls + b.calls, pictures: a.pictures + b.pictures, input: a.input + b.input, cached: a.cached + b.cached, output: a.output + b.output, about: a.about || b.about,
  ...(a.copilotNanoAiu || b.copilotNanoAiu ? { copilotNanoAiu: (a.copilotNanoAiu ?? 0) + (b.copilotNanoAiu ?? 0) } : {}) });

/** "9 steps, 4 with a picture, about 38,000 tokens · GPT-5 mini"; `steps`: steps with a picture count, not calls. */
export function costLine(u: Usage, steps: Array<{ usage?: { picture?: boolean } }>, model: string, lang: Lang): string {
  const w = words(lang), tokens = total(u);
  return fill(steps.length === 1 ? w.costOne : w.cost, { steps: steps.length, pictures: steps.filter(s => s.usage?.picture).length, about: u.about ? w.about : "", tokens: number(u.about ? Math.round(tokens / 100) * 100 : tokens, lang), model });
}
