/**
 * Which of the requests in Needs You are shown in the own chat, and what of each. Pure functions; nothing here knows Teams.
 *
 * The kernel (`pkm.needs` `list`) says what may be answered away from the computer; this file only takes answers away:
 * an approval is never allowed when something of it could not be shown, or when what it allows would last.
 * What leaves the computer is what is needed to decide: no file contents, no secrets, no results of tools.
 */
import { attentionText, type AttentionText } from "@pkm/sdk/contracts/attention";

export type Lang = "en" | "zh-hans";
type Json = Record<string, any>;

type Block = { type: string; title?: AttentionText; text?: AttentionText; items?: Array<Json | AttentionText> };
interface AskAction { id: string; label: AttentionText; remote: string; effect?: string; link?: string; confirm?: AttentionText; recommended?: { reason: AttentionText }; input?: { label: AttentionText; required?: boolean } }
/** An item of `pkm.attention` as `pkm.needs` lists it: the fields used here (this repository's SDK is older than questions). */
export interface ListedItem {
  key: string; ref?: string; severity: string; reason: AttentionText; approvalId?: string; localOnly?: boolean; openedAt?: string; raisedAt: string;
  ask?: { version?: string; kind: string; title: AttentionText; essence?: AttentionText; essenceCut?: boolean; from: { name: AttentionText }; context?: Block[]; actions: AskAction[]; expiresAt?: string };
}
/** A pending approval as `pkm.needs` lists it. */
export interface ListedApproval {
  id: string; version: string; level: string; title: string; owner?: string; action?: string | null; resource?: string | null;
  detail?: unknown; detailOmitted?: boolean; createdAt: number; deadline?: number | null;
}
/** A request that is over: `approval` (its id) or `ref` (of an attention item). */
export interface Ended { approval?: string; ref?: string; reason: string; decision?: string; answeredFrom?: { place: string; name?: string } }
export interface Listed { approvals: ListedApproval[]; items: ListedItem[]; ended?: Ended[] }

export interface Choice { id: string; label: string; /** The answer takes a text. */ text?: { label: string; required: boolean }; /** Asked before it counts. */ confirm?: string; /** Why it is the better answer. */ reason?: string }
export interface Fact { label: string; value: string }
export interface Request {
  key: string;
  version: string;
  /** To ask later what became of it. */
  approval?: string;
  ref?: string;
  title: string;
  from: string;
  /** One line that says what is decided. */
  essence: string;
  /** What makes it serious, in words. */
  effect?: string;
  /** What makes it serious. */
  serious?: "delete" | "spend" | "lasting" | "send" | "unsure";
  /** Of a question: its kind. */
  kind?: string;
  facts: Fact[];
  choices: Choice[];
  /** Why some answers, or all, are only possible on the computer. */
  computer?: string;
  since: number;
  until?: number;
}

/** UTF-8 bytes of all texts of a request; Teams takes messages of about 28 KB, the rest is the card's own structure. */
export const TEXT_BYTES = 12_000;
const MAX_FACTS = 24, MAX_VALUE = 300, MAX_COMMAND = 1500, HIDDEN = "••••";
const both = (en: string, zh: string) => ({ en, "zh-hans": zh });

export const WORDS = {
  onlyComputer: both("Answer this one in PKM on your computer.", "请在电脑上的 PKM 里回答。"),
  doComputer: both("Do this at your computer:", "请在电脑上完成："),
  allowComputer: both("You can allow this only in PKM on your computer.", "只能在电脑上的 PKM 里允许。"),
  notShown: both("Not everything can be shown here, so you can allow this only in PKM on your computer.", "此处无法显示全部内容，因此只能在电脑上的 PKM 里允许。"),
  someComputer: both("Only on your computer:", "只能在电脑上："),
  shortened: both("Shortened. The full text is in PKM on your computer.", "内容已缩短，完整内容在电脑上的 PKM 里。"),
};
const EFFECT = {
  delete: both("Deletes something", "会删除内容"), spend: both("Costs money", "会产生费用"), send: both("Sends something out", "会向外发送内容"),
  lasting: both("Lasting permission", "长期权限"), unsure: both("PKM cannot tell what this changes", "PKM 无法判断它会改变什么"),
};

// ---- texts -----------------------------------------------------------------------------------------------------------

/** Control, direction and zero-width characters could make a text look like something else. */
const NOT_SHOWN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g;
const SECRETS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, HIDDEN],
  [/\b((?:proxy-)?authorization|(?:set-)?cookie)(["']?\s*[:=]\s*)[^\r\n"']*/gi, `$1$2${HIDDEN}`],
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${HIDDEN}`],
  [/([?&](?:sig|signature|x-amz-signature|code|key|token|access_token)=)[^&\s"']+/gi, `$1${HIDDEN}`],
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@"'<>]+@/gi, `$1${HIDDEN}@`],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|xox[abprs]-[A-Za-z0-9-]{10,}|sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})/g, HIDDEN],
  [/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}(?:\.[A-Za-z0-9_-]*)?/g, HIDDEN],
  [/((?:password|passwd|pwd|passphrase|secret|token|api[_-]?key|access[_-]?key)["']?\s*[:=]\s*["']?)[^\s"',;&}\]]+/gi, `$1${HIDDEN}`],
  // Without a sign between them: an option, or a value that is not a word ("a password or code" stays).
  [/(--?[\w-]*(?:password|passwd|pwd|passphrase|secret|token|key)\s+["']?)[^\s"',;&}\]]+/gi, `$1${HIDDEN}`],
  [/(\b(?:password|passwd|pwd|passphrase|secret|token|api[_-]?key|access[_-]?key)\s+(?:is\s+)?["']?)(?=[^\s"',;&}\]]*[^\sA-Za-z"',;.&}\]])[^\s"',;&}\]]+/gi, `$1${HIDDEN}`],
];
/** `text` as it may leave the computer. */
export const clean = (text: string) => SECRETS.reduce((out, [pattern, by]) => out.replace(pattern, by), text.replace(/\r\n?/g, "\n").replace(NOT_SHOWN, " ")).trim();
const oneLine = (text: string) => clean(text).replace(/\s+/g, " ");
const cut = (text: string, max: number) => { const all = [...text]; return all.length > max ? `${all.slice(0, max - 1).join("")}…` : text; };
const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
/** A text in both languages or a plain one; undefined when it is neither. */
const said = (v: unknown, lang: Lang) => typeof v === "string" || isObject(v) && typeof v.en === "string" ? clean(attentionText(v as AttentionText, lang)) || undefined : undefined;

/** The texts of one request, up to `TEXT_BYTES`; `short` says that something was left out. */
class Budget {
  private left = TEXT_BYTES;
  short = false;
  /** Texts that are shown whole (on the answers) come first. */
  reserve(texts: string[]) { for (const t of texts) this.left -= Buffer.byteLength(t); }
  take(text: string, max: number): string {
    if (this.left < 40) { this.short ||= !!text; return ""; }
    let out = cut(text, max);
    for (let n = [...out].length; Buffer.byteLength(out) > this.left;) out = cut(text, n = Math.floor(n * 0.8));
    this.left -= Buffer.byteLength(out);
    if (out !== text) this.short = true;
    return out;
  }
}

// ---- approvals -------------------------------------------------------------------------------------------------------

const word = (v: string) => /[\s"'\\]/.test(v) || !v ? JSON.stringify(v) : v;
/** The command line an approval would run, if it is one. */
function commandOf(v: unknown): string {
  if (typeof v === "string") return v.trim();
  if (Array.isArray(v)) return v.length && v.every(x => typeof x === "string") ? v.map(word).join(" ") : "";
  if (!isObject(v)) return "";
  const program = v.program ?? v.executable, args = v.arguments ?? v.args;
  if (typeof program === "string") return [program, ...(Array.isArray(args) ? args : []).map(a => typeof a === "string" ? a : JSON.stringify(a))].map(word).join(" ");
  return commandOf(v.command ?? v.argv ?? v.cmd);
}

/** Arguments that hold what a file has or gets: never sent. */
const CONTENT = /^(?:contents?|data|blob|bytes|base64|patch|diff|file_?text|new_?(?:str|string|text)|old_?(?:str|string|text)|markdown|html|script|code|stdin|files|attachments?)$/i;
const SECRET_NAME = /pass(?:word|wd|phrase|code)?$|pwd$|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|authori[sz]ation|cookie|^(?:pin|otp|auth)$/i;

/** Fields of an approval's detail that say who asks, why and how, not what is done. */
const ABOUT = new Set(["kind", "title", "action", "purpose", "reason", "askedBy", "thread", "question", "task", "permission", "plugin", "fallback", "readOnly", "description", "origin", "choices", "scope", "summary", "effect", "spend", "cost"]);
/** What an approval's call would do, line by line. `complete`: nothing the user would need was left out. */
function argumentsOf(detail: Json, lang: Lang, budget: Budget): { facts: Fact[]; complete: boolean } {
  const command = commandOf(detail.arguments) || commandOf({ command: detail.command, argv: detail.argv, program: detail.program, args: detail.args });
  if (command) {
    const all = clean(command), shown = budget.take(all, MAX_COMMAND);
    return { facts: [{ label: attentionText(both("Exactly", "具体内容"), lang), value: shown }], complete: shown === all };
  }
  const facts: Fact[] = [];
  let complete = true;
  const walk = (value: unknown, name: string, key: string, depth: number) => {
    if (value === null || value === undefined || value === "") return;
    if (facts.length >= 12) { complete = false; return; }
    const label = cut(oneLine(name), 60);
    if (CONTENT.test(key)) {
      const size = (typeof value === "string" ? value : JSON.stringify(value)).length;
      facts.push({ label, value: attentionText(both(`${size} characters, not shown here`, `${size} 个字符，此处不显示`), lang) });
      complete = false;
    } else if (SECRET_NAME.test(key)) facts.push({ label, value: HIDDEN });
    else if (isObject(value) && depth < 3) for (const [k, v] of Object.entries(value)) walk(v, `${name} › ${k}`, k, depth + 1);
    else {
      const all = oneLine(typeof value === "string" ? value : JSON.stringify(value)), shown = budget.take(all, MAX_VALUE);
      facts.push({ label, value: shown });
      if (shown !== all) complete = false;
    }
  };
  // A request without arguments may say what it does in fields of its own.
  const given = isObject(detail.arguments) ? detail.arguments : Object.fromEntries(Object.entries(detail).filter(([k]) => !ABOUT.has(k)));
  for (const [k, v] of Object.entries(given)) walk(v, k, k, 0);
  return { facts, complete };
}

const DESTROYS = /(^|[\s;&|/\\"'(])(rm|rmdir|del|erase|unlink|shred|mkfs|dd|drop|truncate|delete|remove|purge|destroy|uninstall|format)(?=$|[\s;&|"').:_-])|--force\b|--hard\b|\bremove-item\b|\bpush\s+.*(-f\b|\+)/i;
/** What makes an approval serious, as Needs You says it; null when it is plain. */
export function effectOf(a: ListedApproval): keyof typeof EFFECT | null {
  const d = isObject(a.detail) ? a.detail : {}, action = String(a.action ?? "");
  if (/^permissions\./.test(action) || /(^|\.)(install|update|grant|trust|pair)(\.|$)/.test(action) || d.kind === "config") return "lasting";
  if (d.kind === "delete" || /delete|remove|purge/i.test(action) || DESTROYS.test(commandOf(d.arguments) || commandOf(d))) return "delete";
  if (d.spend || d.cost || d.effect === "spend") return "spend";
  if (d.kind === "send") return "send";
  return ["read", "write", "command", "agent-task"].includes(d.kind) && !d.fallback ? null : "unsure";
}

function approvalRequest(a: ListedApproval, item: ListedItem | undefined, lang: Lang): Request {
  const w = (v: AttentionText) => attentionText(v, lang), budget = new Budget();
  const d = isObject(a.detail) ? a.detail : {}, effect = effectOf(a), asked = isObject(d.askedBy) ? d.askedBy : {};
  // PKM Chat's item of the same approval says "<Chat>: <what waits>"; the approval itself names only the plugin.
  const chat = item?.key.startsWith("pkm.chat/") ? /^(.*): [^:]*$/s.exec(attentionText(item.reason, "en"))?.[1] : undefined;
  const from = budget.take(oneLine(chat ?? said(asked.names, lang) ?? said(asked.name, lang) ?? a.owner ?? "PKM"), 100);
  const full = oneLine(said(d.title, lang) ?? a.title), title = cut(full, 200);
  const essence = budget.take(oneLine(said(d.action, lang) ?? ""), 500), why = budget.take(oneLine(said(d.purpose, lang) ?? said(d.reason, lang) ?? ""), 500);
  const here = a.level === "tap";
  // What cannot be answered there does not need its details there.
  const what = here ? argumentsOf(d, lang, budget) : { facts: [], complete: false }, resource = oneLine(a.resource ?? "");
  const facts: Fact[] = [...what.facts, ...(why ? [{ label: w(both("Why", "原因")), value: why }] : []),
    ...(resource && here && !what.facts.length ? [{ label: w(both("What it uses", "使用的内容")), value: budget.take(resource, 200) }] : [])];
  const complete = what.complete && !budget.short && a.detailOmitted !== true && (title === full || what.facts.length > 0);
  const allow = here && complete && effect !== "lasting";
  if (here) facts.push({ label: w(both("If you allow it", "允许之后")), value: w(both("Only this one time.", "仅这一次。")) });
  return {
    key: `approval:${a.id}`, version: a.version, approval: a.id, title, from, essence: essence === title ? "" : essence, ...(effect ? { effect: w(EFFECT[effect]), serious: effect } : {}), facts,
    choices: here ? [...(allow ? [{ id: "approve", label: w(both("Allow once", "允许这次")) }] : []),
      { id: "deny", label: w(both("Don't allow", "不允许")) },
      { id: "deny:why", label: w(both("Don't allow, and say why", "不允许，并说明原因")), text: { label: w(both("What should it do instead?", "应该怎么做？")), required: true } }] : [],
    ...(!here ? { computer: w(WORDS.onlyComputer) } : !allow ? { computer: w(complete ? WORDS.allowComputer : WORDS.notShown) } : {}),
    since: a.createdAt, ...(a.deadline ? { until: a.deadline } : {}),
  };
}

// ---- questions -------------------------------------------------------------------------------------------------------

function questionRequest(i: ListedItem, lang: Lang): Request | null {
  const ask = i.ask;
  if (!ask?.version) return null;
  const w = (v: AttentionText) => clean(attentionText(v, lang)), budget = new Budget();
  const answers = ask.actions.filter(a => !a.link);
  const choices = new Map(answers.map((a): [AskAction, Choice] => [a, { id: a.id, label: cut(oneLine(w(a.label)), 80), ...(a.input ? { text: { label: cut(oneLine(w(a.input.label)), 200), required: a.input.required === true } } : {}),
    ...(a.confirm ? { confirm: cut(w(a.confirm), 500) } : {}), ...(a.recommended && !a.effect && ask.kind !== "approval" ? { reason: cut(oneLine(w(a.recommended.reason)), 120) } : {}) }]));
  budget.reserve([...choices.values()].flatMap(c => [c.label, c.label, c.text?.label ?? "", c.confirm ?? "", c.reason ?? ""]));
  const title = budget.take(oneLine(w(ask.title)), 200), from = budget.take(oneLine(w(ask.from.name)), 100), essence = budget.take(ask.essence ? oneLine(w(ask.essence)) : "", 500);
  const facts: Fact[] = [];
  const add = (label: string, value: string) => {
    if (!value || value === title || !label && value === essence && !ask.essenceCut) return;
    if (facts.length >= MAX_FACTS) { budget.short = true; return; }
    const shown = budget.take(value, 4000);
    if (shown) facts.push({ label: budget.take(label, 80), value: shown });
  };
  for (const b of ask.context ?? []) {
    const label = b.title ? w(b.title) : "";
    const items = (b.items ?? []) as any[];
    if (b.type === "facts") for (const f of items) add(w(f.label), w(f.value));
    else if (b.type === "list") add(label, items.map(x => `• ${w(x)}`).join("\n"));
    else if (b.type === "checklist") add(label, items.map(x => `${x.done ? "☑" : "☐"} ${w(x.text)}`).join("\n"));
    else if (b.text) add(label, w(b.text));
  }
  const effects = ask.actions.map(a => a.effect), effect = (["delete", "spend", "lasting", "send"] as const).find(e => effects.includes(e));
  // An answer that does more than answer, or that allows something, needs all of the question on the card.
  let here = answers.filter(a => a.remote === "tap" && a.effect !== "delete" && a.effect !== "lasting"
    && !(budget.short && (a.effect || ask.kind === "approval" && !/^(deny|decline|refuse|no)$/.test(a.id))));
  // A step only the user can do at the computer (Desktop Control's "Do this yourself": a sign-in, a code, a consent prompt) has
  // no buttons: "Stop" would be the only one, and look like the answer.
  if (here.every(a => a.id === "stop") && here.length < answers.length) here = [];
  if (!here.length) facts.length = 0;
  const there = answers.filter(a => !here.includes(a)).map(a => choices.get(a)!.label);
  return {
    key: i.key, version: ask.version, ...(i.ref ? { ref: i.ref } : {}), title, from, essence: essence === title ? "" : essence, ...(effect ? { effect: attentionText(EFFECT[effect], lang), serious: effect } : {}), kind: ask.kind, facts,
    choices: here.map(a => choices.get(a)!),
    ...(!here.length ? { computer: `${attentionText(WORDS.doComputer, lang)} ${title}` }
      : there.length || budget.short ? { computer: [there.length ? `${attentionText(WORDS.someComputer, lang)} ${there.join(", ")}` : "", budget.short ? attentionText(WORDS.shortened, lang) : ""].filter(Boolean).join("\n") } : {}),
    since: Date.parse(i.openedAt ?? i.raisedAt) || 0, ...(ask.expiresAt ? { until: Date.parse(ask.expiresAt) } : {}),
  };
}

/**
 * The requests to send, longest waiting first. Not sent: what only informs (no question), what the user stopped
 * themselves (`info`), what must not leave this computer. What waits for a manager agent is not in the list at all: its
 * Chat raises it for the user only when the manager hands it on.
 */
export function requestsOf(listed: Listed, lang: Lang = "en"): Request[] {
  const byApproval = new Map(listed.items.filter(i => i.approvalId).map(i => [i.approvalId, i]));
  const approvals = listed.approvals.filter(a => !byApproval.get(a.id)?.localOnly).map(a => approvalRequest(a, byApproval.get(a.id), lang));
  const questions = listed.items.filter(i => !i.approvalId && !i.localOnly && i.severity !== "info").map(i => questionRequest(i, lang)).filter(r => r !== null);
  return [...approvals, ...questions].sort((a, b) => a.since - b.since || (a.key < b.key ? -1 : 1));
}
