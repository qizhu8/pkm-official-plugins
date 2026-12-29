/**
 * How the local model is asked and how it may answer: Qwen4's own signs (checked against its chat template, tests/think.test.mjs), and a grammar that
 * leaves it no other way than one of the given tools. Without that it said "I passed it on" and called nothing. What is only said is a tool too.
 */
import type { ChatMessage, ToolCall, ToolDefinition } from "@pkm/sdk/contracts/model";

/** A piece of the prompt. `sign`: it may have signs for the model in it; what others wrote never has. `mark`: what is before it comes again next time. */
export interface Part { text: string; sign?: true; mark?: true }
const ANSWER = "answer", MOST_CALLS = 4;
const SAY: ToolDefinition = { name: ANSWER, description: "Say something to the user, aloud. Only for a greeting, thanks, an answer from what you know here, or ONE short question back (then with the full names of all that fit, exactly as listed). Nothing is sent, started or looked up by it: it must never say that something was sent, and never read back what would be sent. To pass something on or to correct it, call the tool for that instead; PKM reads it back by itself.",
  parameters: { type: "object", properties: { text: { type: "string", description: "One or two short sentences in the user's language." } }, required: ["text"] } };
const withAnswer = (tools: readonly ToolDefinition[]) => [...tools, SAY];

/** JSON as Python writes it, with a space after each comma and colon: so the model has always seen it. */
export function spaced(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(spaced).join(", ")}]`;
  if (v && typeof v === "object") return `{${Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${JSON.stringify(k)}: ${spaced(x)}`).join(", ")}}`;
  return JSON.stringify(v) ?? "null";
}
const textOf = (c: ChatMessage["content"]) => typeof c === "string" ? c : c.map(p => p.type === "text" ? p.text : "").join("");

export function prompt(messages: readonly ChatMessage[], tools: readonly ToolDefinition[]): Part[] {
  const out: Part[] = [], sign = (text: string, mark?: true) => { const last = out.at(-1); if (last?.sign && !last.mark) { last.text += text; if (mark) last.mark = mark; } else out.push({ text, sign: true, ...(mark ? { mark } : {}) }); }, data = (text: string) => { if (text) out.push({ text }); };
  const has = tools.length > 0, lastUser = messages.findLastIndex(m => m.role === "user");
  sign("<|im_start|>system\nReasoning effort is set to off.");
  if (has) {
    sign("\n\n# Tools\n\nYou may call one or more functions to assist with the user query.\n\nYou are provided with function signatures within <tools></tools> XML tags:\n<tools>\n");
    for (const { name, description, parameters } of withAnswer(tools)) { data(spaced({ type: "function", function: { name, description, parameters } })); sign("\n"); }
    sign("</tools>\n\nIf you choose to call a function, use exactly this format:\n<tool_call>\n<function={function-name}>\n<parameter={parameter-name}>\n{parameter-value}\n</parameter>\n</function>\n</tool_call>");
  }
  sign("<|im_end|>\n", true);
  const call = (name: string, args: Record<string, unknown>) => { sign(`<tool_call>\n<function=${name.replace(/[^\w.-]/g, "")}>\n`); for (const [k, v] of Object.entries(args)) { sign(`<parameter=${k.replace(/[^\w.-]/g, "")}>\n`); data(typeof v === "string" ? v : spaced(v)); sign("\n</parameter>\n"); } sign("</function>\n</tool_call>"); };
  messages.forEach((m, i) => {
    // What changes from one turn to the next stands behind this.
    if (i === lastUser && i > 0) { const last = out.at(-1)!; last.mark = true; }
    if (m.role === "tool") { sign("<|im_start|>tool\n"); data(textOf(m.content)); sign("\n<|im_end|>\n"); return; }
    if (m.role !== "assistant") { sign(`<|im_start|>${m.role}\n`); data(textOf(m.content)); sign("<|im_end|>\n"); return; }
    sign("<|im_start|>assistant\n<think></think>");
    const said = textOf(m.content).trim();
    // Its own earlier answers in the form it has to use now: else it goes on without a tool.
    if (said && has && !m.toolCalls?.length) call(ANSWER, { text: said }); else data(said);
    for (const c of m.toolCalls ?? []) { let args: Record<string, unknown> = {}; try { args = JSON.parse(c.arguments); } catch { /* it was cut off */ } call(c.name, args && typeof args === "object" ? args : {}); }
    sign("<|im_end|>\n");
  });
  sign("<|im_start|>assistant\n<think></think>");
  return out;
}

const quoted = (text: string) => JSON.stringify(text).replace(/[\u0080-\uffff]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const JSON_RULES = `json ::= "{" ws (str ":" ws json ("," ws str ":" ws json)*)? "}" ws | "[" ws (json ("," ws json)*)? "]" ws | str | num ws | ("true" | "false" | "null") ws
str ::= "\\"" ([^"\\\\\\x00-\\x1F] | "\\\\" ["\\\\/bfnrtu])* "\\"" ws
ws ::= [ \\n]{0,2}
num ::= "-"? [0-9]{1,15} ("." [0-9]{1,15})?
text ::= ([^<] | "<"+ [^<\/])+`;
const kindOf = (s: any): string => Array.isArray(s?.type) ? s.type.find((t: string) => t !== "null") : s?.type;
/** One rule for each tool: its parameters in their order, those it needs always. */
export function grammar(tools: readonly ToolDefinition[]): string {
  // Without a tool it still knows how a call looks, and wrote one as its answer.
  if (!tools.length) return `root ::= ([^<] | "<"+ [^<a-zA-Z/|])+`;
  const rules: string[] = [], names: string[] = [];
  withAnswer(tools).forEach((t, i) => {
    const schema = t.parameters as { properties?: Record<string, any>; required?: string[] }, need = new Set(schema.required ?? []);
    const params = Object.entries(schema.properties ?? {}).map(([k, s]) => {
      const kind = kindOf(s), value = Array.isArray(s?.enum) ? `(${s.enum.map((e: unknown) => quoted(typeof e === "string" ? e : JSON.stringify(e))).join(" | ")})` : kind === "boolean" ? `("true" | "false")` : kind === "integer" || kind === "number" ? "num" : kind === "object" || kind === "array" ? "json" : "text";
      const one = `${quoted(`<parameter=${k}>\n`)} ${value} ${quoted("\n</parameter>\n")}`;
      return need.has(k) ? one : `(${one})?`;
    });
    rules.push(`t${i} ::= ${[quoted(`<tool_call>\n<function=${t.name}>\n`), ...params, quoted("</function>\n</tool_call>")].join(" ")}`);
    if (t.name !== ANSWER) names.push(`t${i}`);
  });
  return `root ::= t${tools.length} | call ("\\n" call){0,${MOST_CALLS - 1}}\ncall ::= ${names.join(" | ")}\n${rules.join("\n")}\n${JSON_RULES}`;
}

const BEGIN = `<tool_call>\n<function=${ANSWER}>\n<parameter=text>\n`, END = "\n</parameter>";
/** Reads what it writes: what is said goes on at once, a call when it is complete. */
export class Reader {
  private all = "";
  private told = 0;
  constructor(private readonly tools: readonly ToolDefinition[], private readonly say: (text: string) => void) {}
  push(more: string) {
    this.all += more;
    if (!this.tools.length) { this.say(more); this.told += more.length; return; }
    if (!this.all.startsWith(BEGIN)) return;
    const end = this.all.indexOf(END, BEGIN.length), body = this.all.slice(BEGIN.length, end < 0 ? undefined : end);
    // The beginning of the end sign is no text.
    let safe = body.length;
    if (end < 0) for (let n = Math.min(END.length - 1, body.length); n > 0; n--) if (END.startsWith(body.slice(-n))) { safe = body.length - n; break; }
    if (safe > this.told) { this.say(body.slice(this.told, safe)); this.told = safe; }
  }
  /** What was said, and the calls that are whole. */
  end(id: () => string): { text: string; calls: ToolCall[] } {
    if (!this.tools.length) return { text: this.all, calls: [] };
    if (this.all.startsWith(BEGIN)) return { text: this.all.slice(BEGIN.length, BEGIN.length + this.told), calls: [] };
    const calls = [...this.all.matchAll(/<tool_call>\n<function=([^>\n]+)>\n([\s\S]*?)<\/function>\n<\/tool_call>/g)].map(([, name, body]) => {
      const props = (this.tools.find(t => t.name === name)?.parameters as { properties?: Record<string, any> } | undefined)?.properties ?? {}, args: Record<string, unknown> = {};
      for (const [, k, v] of body.matchAll(/<parameter=([^>\n]+)>\n([\s\S]*?)\n<\/parameter>\n/g)) { const kind = kindOf(props[k]); if (kind && kind !== "string") try { args[k] = JSON.parse(v); continue; } catch { /* as text */ } args[k] = v; }
      return { id: id(), name, arguments: JSON.stringify(args) };
    });
    return { text: "", calls };
  }
}
