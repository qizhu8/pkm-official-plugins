/**
 * What only the user can do or answer, as one request: "Do this yourself" (`do`), "Answer this" (`answer`) or "Not finished
 * yet, keep going?" (`more`). It is shown as a card on the screen and as a question in PKM's Needs You; the first answer
 * closes both. Every card says in one plain sentence what to do, and what happens then.
 *
 * What the model wrote is plain text here: one line each, bounded, without control characters, and without what looks like
 * a password or code. A question that asks for one is refused. Whether an agent may answer a question is decided here too,
 * and doubt means no.
 */
import { clock, fill, number, words, type Lang } from "./text.js";

export const DO_KINDS = ["sign-in", "password", "code", "captcha", "admin", "consent", "blocked-app", "other"] as const;
/** The last two are only made by PKM itself. */
export type DoKind = (typeof DO_KINDS)[number] | "secure-screen" | "app-limit";
export const ABOUT = ["account", "person", "permission", "other"] as const;

export interface DoSpec {
  type: "do";
  kind: DoKind;
  app?: string;
  /** What the model wrote; the card has a fixed sentence for `kind` above it. */
  steps?: string[];
  /** Where it was found: the window in front. Its title stays on this screen. */
  window?: { app: string; title: string };
}
export interface AnswerSpec {
  type: "answer";
  question: string;
  /** The value on the screen the question is about. */
  seen?: string;
  choices: string[];
  /** About an account, a person or a permission, or not clearly something else: no agent may answer it. */
  userOnly: boolean;
  /** What is asked is a permission: only at the computer, with the screen in view. */
  permission?: boolean;
  /** PKM's own question, not one a model wrote. */
  own?: boolean;
  /** What it is about, line by line; only in PKM's own questions. */
  lines?: string[];
}
/** The working time, the tokens or the steps the task may use are used up. */
export interface MoreSpec {
  type: "more";
  why: "time" | "tokens" | "steps" | "credits" | "pictures";
  n: number;
  /** The caller's own limit: nobody is asked, it ends. */
  hard?: boolean;
  /** What a last call said about what was found. */
  said?: string;
  /** What was done, in the agent's words. */
  done: string[];
  left?: string;
}
/** Why a step was not done yet; words: `ask.left`. */
export type Left = "password" | "secure" | "admin" | "front" | "again";
export type UserRequest = (DoSpec | AnswerSpec | MoreSpec) & {
  id: string;
  /** 1, then once more each time it turned out not to be done. */
  attempt: number;
  /** What was not done yet when the user said so. */
  missing?: Left;
  askedAt: number;
  /** The task ends then. */
  until: number;
  reminded?: boolean;
};

const LIMITS = { app: 60, step: 140, question: 200, seen: 120, choice: 60 };
export const cut = (text: string, max: number) => { const all = [...text]; return all.length > max ? `${all.slice(0, max - 1).join("")}…` : text; };

const HIDDEN = "••••";
const SECRETS: Array<[RegExp, string]> = [
  [/(\b(?:password|passcode|passphrase|pwd|pin|otp|secret|token|api[_ -]?key)["']?\s*(?:[:=]|is\s(?=\s*(?:["'“]|\S*\d)))\s*["'“]?)[^\s"'”,;]+/gi, `$1${HIDDEN}`],
  [/((?:密码|口令|密钥)\s*(?:[:：=]|是|为)\s*["'“]?)[^\s"'”，。；,;]+/g, `$1${HIDDEN}`],
  [/((?:\bcodes?|\bpin|\botp|验证码|动态码|安全码|校验码)\D{0,16})\d[\d -]{2,10}\d/gi, `$1${HIDDEN}`],
  [/\d[\d -]{2,10}\d(?=\D{0,12}(?:\bcode|验证码|动态码|安全码))/gi, HIDDEN],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_\w{20,}|sk-[\w-]{16,}|AKIA[0-9A-Z]{16}|eyJ[\w-]{6,}\.[\w-]{6,}(?:\.[\w-]*)?)/g, HIDDEN],
];
/** One line of plain text, bounded; direction characters could make it look like something else. */
export function clean(value: unknown, max: number): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const line = String(value).replace(/[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, " ").trim();
  return cut(SECRETS.reduce((out, [form, instead]) => out.replace(form, instead), line), max);
}
/**
 * `text` (an intent, a next step) without what the batch types: a model may repeat it in its own words. Everyday words
 * stay ("Search for invoices"), and an address, which the user should see; long texts and what may be a password do not.
 */
export function withoutTyped(text: string, actions: Array<{ type: string; text?: string }>): string {
  return actions.reduce((out, a) => {
    const typed = a.type === "type" ? (a.text ?? "").trim() : "";
    const address = /^[\w.+-]+@[\w-]+(\.[\w-]+)+$|^https?:\/\/[^\s?#]+$/.test(typed);
    const secret = typed.length >= 4 && !/\s/.test(typed) && !address && /[^\p{L}]/u.test(typed);
    return typed.length > 24 && !address || secret ? out.split(typed).join("…") : out;
  }, text);
}
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];

/** Whether a card can say what to do: only a step that is the same everywhere, or one the agent described. */
export const canSay = (d: DoSpec) => !!d.steps?.length || d.kind !== "other" && d.kind !== "blocked-app";

/** The model's `handoff` call. */
export function readHandoff(args: any): DoSpec {
  const kind = DO_KINDS.includes(args?.kind) ? args.kind as DoKind : "other";
  const written = list(args?.steps).length ? list(args.steps) : list(args?.reason);
  const secret = kind === "password" || kind === "code" || kind === "sign-in";
  // A number in a step to sign in may be a code from the screen. Two digits are what an authenticator app asks to match.
  const steps = written.map(s => clean(s, LIMITS.step)).map(s => secret ? s.replace(/\d[\d -]{2,}\d/g, HIDDEN) : s).filter(Boolean).slice(0, 3);
  const app = clean(args?.app, LIMITS.app);
  return { type: "do", kind, ...(app ? { app } : {}), ...(steps.length ? { steps } : {}) };
}

const ASKS_SECRET = /\b(pass ?(word|code|phrase|key)s?|pin( code| number)?|otp|cvv|cvc|(one[- ]time|verification|security|sign[- ]?in|log[- ]?in|auth\w*|2fa|mfa|confirmation) (code|number)|secret key|api key|private key)\b|密码|口令|验证码|动态码|安全码|校验码|私钥/i;
const PERMISSION = /\b(allow(ed)?|permi(t|ssions?)|consent|grant|authori[sz]\w*|approv\w*|access|trust)\b|允许|许可|同意|授权|批准|权限|信任/i;
/** Words of questions about who the user is, who somebody is, and what is allowed. */
const PERSONAL = /@[\w-]+\.\w|\b(accounts?|user ?names?|user id|profile|identity|tenant|sign(ed|ing)?[- ]?(in|on)|log(ged|ging)?[- ]?(in|on)|recipients?|contacts?|persons?|people|who|whom|whose|(send|sent|reply|forward|write|share|deliver)\b.{0,40}\b(to|with)|invite)\b|账号|账户|帐号|帐户|用户名|身份|登录|登陆|收件人|联系人|谁|哪位|哪个人|这个人|此人|本人|发给|发送给|回复给|转发给|分享给|邀请/i;

/** The model's `ask_user` call, or why it may not be asked (for the model). */
export function readQuestion(args: any): AnswerSpec | { refused: string } {
  const question = clean(args?.question, LIMITS.question), seen = clean(args?.seen, LIMITS.seen);
  const choices = [...new Set(list(args?.choices).map(c => clean(c, LIMITS.choice)).filter(Boolean))].slice(0, 4);
  if (!question) return { refused: "the question is missing" };
  if (ASKS_SECRET.test(String(args?.question))) return { refused: "never ask the user to tell you a password or code; use handoff (kind password or code): they type it themselves" };
  const all = [args.question, args.seen, ...list(args.choices)].join(" "), permission = args.about === "permission" || PERMISSION.test(all);
  return { type: "answer", question, ...(seen ? { seen } : {}), choices, userOnly: args.about !== "other" || permission || PERSONAL.test(all), ...(permission ? { permission } : {}) };
}

const NAMES: Record<string, string> = { msedge: "Microsoft Edge", chrome: "Google Chrome", firefox: "Firefox", outlook: "Outlook", olk: "Outlook", winword: "Word", excel: "Excel",
  powerpnt: "PowerPoint", onenote: "OneNote", teams: "Teams", "ms-teams": "Teams", explorer: "File Explorer", notepad: "Notepad", credentialuibroker: "Windows Security", consent: "Windows" };
export function appName(exe: string | undefined): string {
  const name = (exe ?? "").replace(/\.exe$/i, "");
  return NAMES[name.toLowerCase()] ?? clean(name, LIMITS.app);
}

// ---- its words --------------------------------------------------------------------------------------------------------

/** `where`: how to name the place. The card may show the window's title; PKM's pages get only the app. */
function doWords(r: DoSpec, lang: Lang, where: "screen" | "pkm") {
  const w = words(lang).ask, kind = w.kinds[r.kind];
  const app = r.app || (r.kind === "secure-screen" ? "Windows" : appName(r.window?.app));
  const title = where === "screen" ? clean(r.window?.title, 70) : "";
  const names = { place: title && !r.app ? fill(w.window, { title }) : app || w.thisApp, app: app || w.thisApp };
  return { app, title: fill(kind.title, names), why: fill(kind.why, names), steps: r.steps ?? [] };
}

/** What waits, in a few words: the task list, reports. */
export const shortOf = (r: DoSpec | AnswerSpec | MoreSpec, lang: Lang): string => {
  const w = words(lang);
  return r.type === "answer" ? r.question : r.type === "more" ? w.more.short : fill(w.ask.kinds[r.kind].short, { app: r.app || appName(r.window?.app) || w.ask.thisApp });
};

/** What was done and what is left, in sentences. */
export function moreWords(r: MoreSpec, lang: Lang) {
  const w = words(lang).more, sep = lang === "en" ? "; " : "；";
  return { why: fill(w.why[r.why], { n: number(r.n, lang) }), done: r.done.length ? fill(w.done, { done: r.done.join(sep) }) : w.nothing, left: fill(w.left, { left: r.left || w.rest }) };
}

/** For places that show one line (PKM Chat's card and its item in Needs You). */
export function lineOf(r: UserRequest, lang: Lang): string {
  if (r.type === "answer") return r.question;
  if (r.type === "more") { const m = moreWords(r, lang); return [m.why, m.done, m.left].join(" "); }
  const d = doWords(r, lang, "pkm");
  return [d.title, ...(r.missing ? [words(lang).ask.left[r.missing]] : []), ...(d.steps.length > 1 ? [d.steps.map((s, i) => `${i + 1}. ${s}`).join(" ")] : d.steps)].join(" · ");
}

/** The card on the screen. */
export function requestCard(r: UserRequest, lang: Lang, inNeedsYou = true): Record<string, unknown> {
  const w = words(lang).ask, t = words(lang);
  const note = (text: string) => ({ style: "note", text });
  const until = note(fill(w.until, { time: clock(r.until, lang) }));
  const base = { card: r.id, copy: t.copy, copied: t.copied }, still = r.reminded ? `${w.still} · ` : "";
  if (r.type === "more") {
    const m = moreWords(r, lang);
    return { ...base, kind: "more", caption: `${still}${m.why}`, title: t.more.title, rows: [{ style: "text", text: m.done }, { style: "text", text: m.left }, note(t.more.again), until],
      buttons: [{ id: "keep", label: t.more.keep, primary: true }, { id: "stop", label: t.stop }] };
  }
  if (r.type === "answer") {
    const open = !r.choices.length;
    return { ...base, kind: "answer", caption: `${still}${r.own ? w.feature : w.fromAgent}`, title: r.question, rows: [
      ...(r.lines ?? []).map(text => ({ style: "text", text })),
      ...(r.seen ? [note(w.seen), { style: "value", text: r.seen }] : []),
      ...(open && !inNeedsYou ? [note(w.noPlace)] : [note(open ? w.answerInPkm : w.otherInPkm)]), until,
    ], buttons: [...r.choices.map((label, i) => ({ id: `choice-${i}`, label })), { id: "stop", label: t.stop }] };
  }
  const d = doWords(r, lang, "screen");
  return { ...base, kind: "do", caption: `${still}${[t.handoff, ...(d.app ? [d.app] : [])].join(" · ")}`, title: d.title, rows: [
    ...(r.missing ? [{ style: "warn", text: w.left[r.missing] }] : []),
    ...(d.steps.length ? [note(w.agentWrote)] : []), ...d.steps.map(text => ({ style: "step", text })),
    { style: "text", text: w.after }, note(`${d.why}${lang === "en" ? " " : ""}${w.notLooking}`), until,
  ], buttons: [{ id: "done", label: w.done, primary: true }, { id: "stop", label: t.stop }] };
}

// ---- Needs You (`pkm.attention` v1 with `ask`, PKM 5.1.28 and later) ------------------------------------------------------

export const NEEDS_PREFIX = "pkm.desktop/request:";
export const each = <T,>(make: (lang: Lang) => T) => ({ en: make("en"), "zh-hans": make("zh-hans") });
/** What an answer in Needs You was given to. */
export const stateOf = (r: UserRequest) => `${r.id}:${r.attempt}:${r.reminded ? 1 : 0}`;

/** `goal`: the task. Of the screen it says only the app and the value the question is about. */
export function needsItem(taskId: string, goal: string, r: UserRequest) {
  const w = (lang: Lang) => words(lang).ask;
  const task = { label: each(l => w(l).task), value: clean(goal, 500) || "…" };
  const stop = { id: "stop", label: each(l => w(l).stopTask), style: "plain", remote: "tap", detailsFirst: false };
  const from = { name: each(l => w(l).feature) };
  const base = { key: NEEDS_PREFIX + taskId, view: "pkm.desktop/task", severity: "warn", requiresAction: true, reason: each(l => cut(`${w(l).feature}: ${words(l).panelYourTurn}: ${shortOf(r, l)}`, 200)) };
  const expiresAt = new Date(r.until).toISOString();
  if (r.type === "answer") {
    // On another device nobody sees the screen: a permission is decided only here.
    const where = r.permission ? { remote: "computer", remoteReason: each(l => w(l).atComputer) } : { remote: "tap" };
    return { ...base, ask: { kind: "question", state: stateOf(r), title: each(l => r.own ? w(l).feature : w(l).fromAgent), essence: r.seen ? each(l => `${r.question} ${w(l).seen} ${r.seen}`) : r.question, from, expiresAt,
      context: [{ type: "text", text: r.question }, ...(r.lines ?? []).map(text => ({ type: "text", text })), { type: "facts", items: [...(r.seen ? [{ label: each(l => w(l).seenLabel), value: r.seen }] : []), task] }, { type: "text", text: each(l => w(l).noSecrets) }],
      actions: [...r.choices.map((label, i) => ({ id: `choice-${i}`, label, style: "plain", detailsFirst: false, ...where })),
        { id: "text", label: each(l => w(l).answer), style: "plain", detailsFirst: false, input: { kind: "text", label: each(l => w(l).yourAnswer), required: true }, ...where }, stop] } };
  }
  if (r.type === "more") {
    const m = { en: moreWords(r, "en"), "zh-hans": moreWords(r, "zh-hans") }, here = { remote: "computer", remoteReason: each(l => w(l).atComputer) };
    return { ...base, ask: { kind: "question", state: stateOf(r), title: each(l => words(l).more.title), from, expiresAt, essence: each(l => cut([m[l].why, m[l].done, m[l].left].join(l === "en" ? " " : ""), 500)),
      context: [{ type: "text", text: each(l => m[l].done) }, { type: "text", text: each(l => m[l].left) }, { type: "facts", items: [task] }, { type: "text", text: each(l => words(l).more.again) }],
      actions: [{ id: "keep", label: each(l => words(l).more.keep), style: "plain", detailsFirst: false, ...here }, stop] } };
  }
  const d = { en: doWords(r, "en", "pkm"), "zh-hans": doWords(r, "zh-hans", "pkm") };
  const steps = d.en.steps.length;
  return { ...base, ask: { kind: "continue", state: stateOf(r), title: each(l => cut(d[l].title, 200)), from, expiresAt,
    essence: each(l => [w(l).atComputer, ...(steps ? d[l].steps : [d[l].title])].join(l === "en" ? " " : "")),
    context: [...(r.missing ? [{ type: "text", text: each(l => w(l).left[r.missing!]) }] : []),
      { type: "list", title: each(l => steps ? w(l).agentWrote : w(l).whatToDo), items: steps ? d.en.steps.map((_, i) => each(l => d[l].steps[i])) : [each(l => d[l].title)] },
      { type: "text", text: each(l => `${w(l).after}${l === "en" ? " " : ""}${d[l].why}`) }, { type: "facts", items: [task] }],
    actions: [{ id: "done", label: each(l => w(l).done), style: "plain", detailsFirst: false, remote: "computer", remoteReason: each(l => w(l).atComputer) }, stop] } };
}

interface Caller { call<T = unknown>(capability: string, method: string, params?: unknown, options?: { deadlineMs?: number }): Promise<T> }
export type Place = { place: "computer" | "device"; name?: string };

/** The item in Needs You; false when this PKM does not take it (none, or older than 5.1.28). */
export async function raiseNeed(ctx: Caller, item: ReturnType<typeof needsItem>): Promise<boolean> {
  const send = (given: unknown) => ctx.call("pkm.attention", "raise", { item: given }, { deadlineMs: 5000 }).then(() => true);
  // PKM 5.1.28 and 5.1.29 know only yes and no for another device.
  const older = () => ({ ...item, ask: { ...item.ask, actions: item.ask.actions.map(a => ({ ...a, remote: a.remote === "tap" })) } });
  return send(item).catch(error => /remote must be a boolean/.test(String((error as Error)?.message)) ? send(older()) : Promise.reject(error)).catch(() => false);
}
/** `from`: it was answered somewhere else than in Needs You. */
export const clearNeed = (ctx: Caller, taskId: string, from?: Place) =>
  ctx.call("pkm.attention", "clear", { key: NEEDS_PREFIX + taskId, ...(from ? { answeredFrom: from } : {}) }, { deadlineMs: 5000 }).then(() => undefined, () => undefined);
/** Whether PKM Chat already asks for this task (it does for the steps of tasks it started). */
export const chatAsks = (ctx: Caller, taskId: string) =>
  ctx.call<{ items?: Array<{ key?: string }> }>("pkm.attention", "list", {}, { deadlineMs: 5000 }).then(r => (r.items ?? []).some(i => i.key?.startsWith("pkm.chat/") && i.key.includes(taskId)), () => false);

/** Who answers in Needs You: only the page's provider, serving a person. */
export function answeredBy(call: { caller: string | null; origin?: string | null }, from: any): Place {
  const place = call.origin === "user:local" || call.origin === "user:browser" ? "computer" : call.origin === "user:remote" ? "device" : null;
  if (call.caller !== "pkm.settings" || !place || from?.place !== place) throw new Error("only the user answers this, through PKM's own UI");
  return { place, ...(typeof from.name === "string" ? { name: from.name } : {}) };
}
