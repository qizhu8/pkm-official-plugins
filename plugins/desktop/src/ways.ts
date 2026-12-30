/**
 * A task whose way is given: only with the mouse, with keys, by the names of buttons and fields, or by files, addresses and pages. Normally the shortest
 * way is right; for a test it is not. The helper refuses every other way and counts what was really sent (helper core/ways.rs); here the model is told, gets
 * only the tools that are left, and the end says which way it went. What cannot be done that way is not done, and it is said.
 */
import type { ToolDefinition } from "@pkm/sdk/contracts/model";
import { fill, number, words, type Lang } from "./text.js";

export const WAYS = ["mouse", "keys", "names", "api"] as const;
export type Way = typeof WAYS[number];
/** From the helper: what was sent, what was refused by its way, and how often a program was only started or brought to the front. */
export interface Told { only: Way[]; sent: Record<string, number>; refused: Record<Way, number>; fronts: number }
export interface Given { only: Way[]; told?: Told; /** Steps in a page of Real Browser. */ pages?: number; /** It cannot be done that way. */ cannot?: boolean }

const OF: Record<Way, string[]> = { mouse: ["clicks", "moves", "wheel"], keys: ["keys", "characters"], names: ["names"], api: ["opened"] };
const ACTIONS: Record<Way, string[]> = { mouse: ["click", "double_click", "triple_click", "move", "drag", "scroll"], keys: ["type", "keypress", "key_down", "key_up"], names: ["click", "type"], api: ["open"] };
const FREE = ["wait_for", "focus_app", "open", "annotate"];

export function readWays(v: unknown): Way[] | undefined {
  if (v === undefined || v === null) return undefined;
  const all = Array.isArray(v) ? [...new Set(v.map(String))] : [];
  const odd = all.find(w => !(WAYS as readonly string[]).includes(w));
  if (!all.length || odd !== undefined) throw new Error(`ways is a list of ${WAYS.join(", ")}${odd !== undefined ? `; “${odd.slice(0, 40)}” is none of them` : ""}`);
  return WAYS.filter(w => all.includes(w));
}

type Raw = Record<string, unknown>;
/** Without the pointer a button is pressed and a field filled by its name. As many actions as before: each result belongs to its action. */
export function byNames(actions: Raw[], only: Way[] | undefined): Raw[] {
  if (!only?.includes("names") || only.includes("mouse")) return actions;
  const named = (a: Raw | undefined) => a?.type === "click" && !!a.verify && (!a.button || a.button === "left") && !(a.hold as unknown[] | undefined)?.length;
  return actions.map((a, i) => {
    const { x, y, space, verify } = (a.type === "type" ? actions[i - 1] ?? {} : a);
    if (a.type === "type" && named(actions[i - 1])) return { type: "fill_name", text: a.text, x, y, space, verify };
    if (named(a)) return actions[i + 1]?.type === "type" ? { type: "wait", ms: 0, x, y, space, verify } : { type: "press_name", x, y, space, verify };
    return a;
  });
}

export function toolsFor(tools: ToolDefinition[], only: Way[] | undefined): ToolDefinition[] {
  if (!only) return tools;
  const kinds = new Set([...FREE, ...only.flatMap(w => ACTIONS[w])]), mouse = only.includes("mouse"), hand = mouse && only.includes("keys");
  return tools.filter(t => t.name === "draw" ? mouse : t.name === "survey" || t.name === "name_buttons" ? hand : t.name !== "web" || only.includes("api")).map(t => {
    const p = (t.parameters as { properties: Record<string, any> }).properties;
    if (t.name === "done") return { ...t, parameters: { ...t.parameters, properties: { ...p, cannot: { type: "boolean", description: "with failed: it cannot be done in the given way" } } } };
    const items = p?.actions?.items;
    return t.name !== "act" || !items ? t : { ...t, parameters: { ...t.parameters, properties: { ...p, actions: { ...p.actions, items: { ...items, properties: { ...items.properties, type: { ...items.properties.type, enum: items.properties.type.enum.filter((k: string) => kinds.has(k) || k === "submit") } } } } } } };
  }) as ToolDefinition[];
}

const HOW: Record<Way, string> = { mouse: "mouse (click, move, drag, scroll, on elements or at x,y of a picture)", keys: "keys (type, keypress; no click before it: go to a field with Tab or a shortcut)", names: "names (click and type with an element: PKM presses it and fills it in by its name, without pointer and keys)", api: "api (open with a file or an https address; a page with web)" };
export const help = (only: Way[]) => `
THE WAY IS GIVEN: this task may only be done by ${only.map(w => HOW[w]).join(" and ")}. PKM refuses every other way and counts the attempts. Only starting a program (open with app) and focus_app are free. It is a test of exactly this way: if it cannot be done so, call done with status failed and cannot: true and say what is missing. Never look for a way around it.`;

/** What was done in the given way, in one line for the user. */
export function wayLine(g: Given, lang: Lang): string {
  const w = words(lang).ways, ways = g.only.map(o => w.names[o]).join(w.and), sum = (o: Record<string, number>, keys: string[], say: Record<string, string>) => keys.filter(k => o[k] > 0).map(k => fill(say[k], { n: number(o[k], lang) }));
  if (!g.told) return fill(w.line, { ways, what: w.unknown });
  const what = [...sum(g.told.sent, g.only.flatMap(o => OF[o]), w.sent), ...(g.pages ? [fill(w.sent.pages, { n: number(g.pages, lang) })] : [])];
  const refused = sum(g.told.refused, [...WAYS], w.refusedBy);
  return [...(g.cannot ? [fill(w.cannot, { ways })] : []), fill(w.line, { ways, what: what.join(w.comma) || w.nothing }), refused.length ? fill(w.refused, { what: refused.join(w.comma) }) : w.noneRefused].join(lang === "en" ? " " : "");
}
/** Whether anything at all was sent in the given way. */
export const wentSo = (g: Given) => !g.told || !!g.pages || g.only.flatMap(o => OF[o]).some(k => g.told!.sent[k] > 0);
