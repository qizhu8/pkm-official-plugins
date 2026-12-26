/**
 * The Adaptive Card of a request, and of its result. Texts of agents and tools go into text runs, which show them as they
 * are: a text block would turn `[Allow](https://…)` into a link.
 */
import { attentionText } from "@pkm/sdk/contracts/attention";
import type { Result } from "./answers.js";
import type { Choice, Lang, Request } from "./requests.js";

type Json = Record<string, any>;
const both = (en: string, zh: string) => ({ en, "zh-hans": zh });
const VERSION = "1.4", SCHEMA = "http://adaptivecards.io/schemas/adaptive-card.json";

const run = (text: string, more: Json = {}) => ({ type: "TextRun", text, ...more });
const line = (runs: Json[], more: Json = {}) => ({ type: "RichTextBlock", inlines: runs, ...more });
const card = (body: Json[], actions: Json[] = []) => ({ $schema: SCHEMA, type: "AdaptiveCard", version: VERSION, body, ...(actions.length ? { actions } : {}) });

/** What a tap sends back: the card and the choice, nothing about the request. */
const submit = (id: string, choice: Choice, title = choice.label) => ({ type: "Action.Submit", title, data: { pkmCard: id, pkmChoice: choice.id } });
const field = (choice: Choice, lang: Lang) => ({ type: "Input.Text", id: "pkmText", label: choice.text!.label, isMultiline: true, maxLength: 4000,
  ...(choice.text!.required ? { isRequired: true, errorMessage: attentionText(both("Please write an answer first.", "请先填写答复。"), lang) } : {}) });

function button(id: string, choice: Choice, lang: Lang): Json {
  if (!choice.text && !choice.confirm) return submit(id, choice);
  return { type: "Action.ShowCard", title: choice.label, card: { type: "AdaptiveCard", version: VERSION,
    body: [...(choice.confirm ? [line([run(choice.confirm)])] : []), ...(choice.text ? [field(choice, lang)] : [])], actions: [submit(id, choice)] } };
}

/** The card of a request. `id`: the card's one-use id (answers.ts). */
export function cardOf(id: string, r: Request, lang: Lang = "en"): Json {
  const w = (en: string, zh: string) => attentionText(both(en, zh), lang), only = r.choices.length === 1 && r.choices[0].text && !r.choices[0].confirm ? r.choices[0] : null;
  const at = (ms: number) => `{{DATE(${new Date(ms).toISOString().replace(/\.\d+Z$/, "Z")}, SHORT)}} {{TIME(${new Date(ms).toISOString().replace(/\.\d+Z$/, "Z")})}}`;
  return card([
    line([run(r.title, { weight: "Bolder", size: "Medium" })]),
    line([run(w("Asked by ", "请求者：") + r.from, { isSubtle: true })], { spacing: "None" }),
    ...(r.effect ? [line([run(r.effect, { weight: "Bolder", color: "Warning" })])] : []),
    ...(r.essence ? [line([run(r.essence)])] : []),
    ...r.facts.map(f => line([...(f.label ? [run(`${f.label}: `, { weight: "Bolder" })] : []), run(f.value)], { spacing: "Small" })),
    ...r.choices.filter(c => c.reason).map(c => line([run(`${c.label}: ${c.reason}`, { isSubtle: true })])),
    ...(r.computer ? [line([run(r.computer, { isSubtle: true })])] : []),
    // Our own text with a time in the reader's time zone, which only a text block can show.
    ...(r.until && r.choices.length ? [{ type: "TextBlock", wrap: true, isSubtle: true, size: "Small", text: `${w("Answer until", "请在此之前回答：")} ${at(r.until)}` }] : []),
    ...(only ? [field(only, lang)] : []),
  ], only ? [submit(id, only)] : r.choices.map(c => button(id, c, lang)));
}

/** What a card becomes when its request is over: no buttons. */
export function resultCard(title: string, result: Result): Json {
  const good = ["allowed", "answered"].includes(result.outcome);
  return card([line([run(title, { weight: "Bolder" })]), line([run(result.text, good ? { color: "Good" } : {})])]);
}

/** The card and choice in what a tap sent; null when it is not one of ours. */
export function tapOf(data: unknown): { card: string; choice: string; text?: string } | null {
  const d = data as Json | null;
  if (!d || typeof d !== "object" || typeof d.pkmCard !== "string" || typeof d.pkmChoice !== "string") return null;
  return { card: d.pkmCard, choice: d.pkmChoice, ...(typeof d.pkmText === "string" ? { text: d.pkmText } : {}) };
}
