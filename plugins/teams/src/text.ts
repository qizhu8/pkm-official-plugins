/**
 * What is written in the control room: the few commands, and the texts of the answers. Pure functions.
 *
 * An answer goes to Microsoft 365: names of computers and plugins, numbers, and of what waits what is needed to decide
 * (requests.ts takes secrets and contents of files out).
 */

export type Lang = "en" | "zh-hans";
/** A text in PKM's languages. */
export interface Words { en: string; zh: string }

export type Command = { kind: "status" | "help" | "sent" | "unknown"; lang?: Lang } | { kind: "computer"; name: string; lang?: Lang }
  /** `pkm 2`: show it. `pkm 2 yes`, `pkm 2 a`, `pkm 2 no because …`: answer it. */
  | { kind: "item"; n: number; word?: string; rest?: string; lang?: Lang };

const line1 = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim(), plain = (s: string) => line1(s).toLowerCase();
const YES = new Set(["yes", "y", "ok", "okay", "allow", "是", "好", "好的", "可以", "同意", "允许", "批准"]), NO = new Set(["no", "n", "deny", "不", "不要", "否", "不行", "不同意", "不允许", "拒绝"]);

/**
 * The command in a message, or null: everything that does not start with the word `pkm` is a note of the user. Answers
 * start with `PKM:` and are no command.
 */
export function commandOf(text: string, computers: string[]): Command | null {
  const m = /^pkm(?: (.+))?$/i.exec(line1(text));
  if (!m) return null;
  const said = m[1] ?? "", word = said.toLowerCase();
  if (!word) return { kind: "status" };
  if (word === "status") return { kind: "status", lang: "en" };
  if (word === "状态") return { kind: "status", lang: "zh-hans" };
  if (word === "help") return { kind: "help", lang: "en" };
  if (word === "帮助") return { kind: "help", lang: "zh-hans" };
  // "What did you answer for me?", also in one's own words.
  if (/^(sent|answers?|answered|replies)$|\b(what|who|which|did)\b.*\b(answer|repl|sen[dt]|writ)|\b(answered|replied|sent)\b.*\bfor me\b/.test(word)) return { kind: "sent", lang: "en" };
  if (/^(回复|已回复|回答|代回)$|[替帮代]我.*(回|答|发)|回(复)?了(什么|谁|哪)|回答了(什么|谁)/.test(word)) return { kind: "sent", lang: "zh-hans" };
  const name = computers.find(c => plain(c) === word);
  if (name) return { kind: "computer", name };
  const n = /^#?(\d{1,3})(?:[\s:.,：，。]+(.+))?$/.exec(said);
  if (!n) return { kind: "unknown" };
  const [first = "", ...others] = (n[2] ?? "").split(/[\s,，:：.。]+/), w = first.toLowerCase();
  if (!first) return { kind: "item", n: Number(n[1]) };
  const answer = YES.has(w) ? "yes" : NO.has(w) ? "no" : /^[a-h]$/.test(w) ? w : undefined;
  return { kind: "item", n: Number(n[1]), ...(/[\u4e00-\u9fff]/.test(w) ? { lang: "zh-hans" as const } : {}), ...(answer ? { word: answer } : {}), rest: answer ? n[2].slice(n[2].indexOf(first) + first.length).replace(/^[\s,，:：.。]+/, "").trim() || undefined : n[2].trim() };
}

/** One line, short, without anything that is a content rather than a name: links, paths, long codes. */
export function clean(value: unknown, max = 40): string {
  if (typeof value !== "string") return "";
  const s = value.slice(0, 2000).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ")
    .replace(/\S*:\/\/\S*/g, "…").replace(/(?<![\p{L}\p{N}])(?:[a-z]:[\\/]|~?\/|\\\\)[^\s,;]*/giu, "…")
    .replace(/(?=[\w+/=-]*\d)[\w+/=-]{24,}/g, "…").trim();
  const letters = [...s];
  return letters.length > max ? `${letters.slice(0, max - 1).join("").trimEnd()}…` : s;
}

/** Several lines, each cleaned. */
export const multi = (value: unknown, max: number): string => typeof value !== "string" ? "" : [...value.slice(0, 6000).split("\n").map(l => l.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim()).filter(Boolean).join("\n")].slice(0, max + 1).join("");

/** An answer: `word` is what the user writes for it. */
export interface Choice { id: string; word: string; label: Words; /** Takes a text. */ text?: boolean; needsText?: boolean }
/** `choices` empty: only at the computer. */
export interface Waiting { key: string; title: Words; from: string; body: Words; choices: Choice[] }
export type Problem = { kind: "disk"; percent: number } | { kind: "plugin" | "crash"; name: string } | { kind: "kernel" | "sync" };
/** What a computer says of itself. */
export interface Here { name: string; version: string; tasks: number | null; problems: Problem[]; waiting: Waiting[] }
export type Computer =
  | { state: "online"; here: Here }
  /** Online, but it did not say more: its Teams plugin is missing or too old. */
  | { state: "only-online"; name: string; version: string }
  | { state: "no-answer"; name: string }
  | { state: "offline"; name: string; since: number | null };
export const nameOf = (c: Computer) => c.state === "online" ? c.here.name : c.name;

/** Numbers of what waits, by `Waiting.key`. */
export type Numbers = Map<string, number>;

const W = {
  en: {
    nothing: "nothing waits for you", waits: (n: number) => n === 1 ? "1 waits for you" : `${n} wait for you`, more: (n: number) => `+${n} more in PKM`, moreComputers: (n: number) => `+${n} more computers`,
    offline: "offline", since: (t: string) => `offline since ${t}`, noAnswer: "no answer yet", online: "online", tasks: (n: number) => n === 1 ? "1 task running" : `${n} tasks running`,
    disk: (p: number) => `disk ${p}% full`, plugin: (n: string) => `${n} does not work`, crash: (n: string) => `${n} crashed`, kernel: "PKM has a problem", sync: "sync fails", ok: "no problems",
    help: ["pkm: all computers and what waits", "pkm 2: show number 2", "pkm 2 yes: answer it", "pkm sent: what I answered for you"], computer: (n: string) => `pkm ${n}: one computer`, others: "Also: ", unknown: "Unknown. Write: pkm help", brackets: ["(", ")"], comma: ", ", colon: ": ",
    here: "at the computer", look: (n: number) => `pkm ${n} shows it`, or: " / ", again: (n: number, w: string) => `If this is right, write again: pkm ${n} ${w}`, write: (n: number, w: string) => `Write: pkm ${n} ${w}`, words: "your text",
    none: (n: number) => `There is no number ${n}. Write: pkm`, done: (n: number, w: string) => `${n} answered: ${w}`, gone: (n: number) => `${n} does not wait any more`, changed: (n: number) => `${n} has changed. Write: pkm`,
    atComputer: (n: number) => `${n} is only possible at the computer`, failed: (n: number) => `${n}: not certain. Look in PKM`, long: "Too long for here. Answer it at the computer.", yes: "yes", no: "no",
  },
  "zh-hans": {
    nothing: "没有事项等你处理", waits: (n: number) => `${n} 项等你处理`, more: (n: number) => `PKM 里还有 ${n} 项`, moreComputers: (n: number) => `另有 ${n} 台电脑`,
    offline: "离线", since: (t: string) => `离线，自 ${t}`, noAnswer: "暂无回应", online: "在线", tasks: (n: number) => `${n} 个任务运行中`,
    disk: (p: number) => `磁盘已用 ${p}%`, plugin: (n: string) => `${n} 不工作`, crash: (n: string) => `${n} 崩溃过`, kernel: "PKM 有问题", sync: "同步失败", ok: "没有问题",
    help: ["pkm：所有电脑和待处理事项", "pkm 2：查看第 2 项", "pkm 2 是：回答它", "pkm 回复：我替你回复了什么"], computer: (n: string) => `pkm ${n}：一台电脑`, others: "还有：", unknown: "不认识。请写：pkm 帮助", brackets: ["（", "）"], comma: "，", colon: "：",
    here: "请在电脑上处理", look: (n: number) => `pkm ${n} 查看`, or: " / ", again: (n: number, w: string) => `确认的话，请再写一次：pkm ${n} ${w}`, write: (n: number, w: string) => `请写：pkm ${n} ${w}`, words: "你的文字",
    none: (n: number) => `没有第 ${n} 项。请写：pkm`, done: (n: number, w: string) => `第 ${n} 项已回答：${w}`, gone: (n: number) => `第 ${n} 项已不再等待`, changed: (n: number) => `第 ${n} 项已改变。请写：pkm`,
    atComputer: (n: number) => `第 ${n} 项只能在电脑上处理`, failed: (n: number) => `第 ${n} 项：不确定，请在 PKM 里查看`, long: "内容太长，请在电脑上回答。", yes: "是", no: "否",
  },
} as const;

/** Every text PKM writes there begins with it, so that it is never taken for a command. */
export const MARK = "PKM: ";
const MAX_CHARS = 1500;
const fits = (s: string) => [...s].length <= MAX_CHARS;

/** The last resort, for very long names. */
function cut(s: string): string {
  const letters = [...s];
  while (!fits(letters.join("") + "…")) letters.length = Math.floor(letters.length * 0.95);
  return letters.length < [...s].length ? `${letters.join("")}…` : s;
}

function time(at: number, now: number): string {
  const d = new Date(at), two = (n: number) => String(n).padStart(2, "0"), clock = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return new Date(now).toDateString() === d.toDateString() ? clock : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${clock}`;
}
const problem = (p: Problem, w: (typeof W)[Lang]) => p.kind === "disk" ? w.disk(p.percent) : p.kind === "plugin" ? w.plugin(p.name) : p.kind === "crash" ? w.crash(p.name) : w[p.kind];

function line(c: Computer, lang: Lang, now: number): string {
  const w = W[lang];
  const parts = c.state === "offline" ? [c.since ? w.since(time(c.since, now)) : w.offline]
    : c.state === "no-answer" ? [w.noAnswer]
    : c.state === "only-online" ? [w.online, ...(c.version ? [`PKM ${c.version}`] : [])]
    : [w.online, `PKM ${c.here.version}`, ...(c.here.tasks ? [w.tasks(c.here.tasks)] : []), ...c.here.problems.slice(0, 4).map(p => problem(p, w))];
  return `${nameOf(c)}${w.colon}${parts.join(w.comma)}`;
}
const of = (x: Words, lang: Lang) => lang === "en" ? x.en : x.zh || x.en;
const shownWord = (word: string, lang: Lang) => word === "yes" || word === "no" ? W[lang][word] : word;
/** What to write for it: "yes / no", "a Red / b Blue". */
const how = (x: Waiting, lang: Lang) => x.choices.map(c => c.word === "yes" || c.word === "no" ? `${shownWord(c.word, lang)}${c.needsText ? ` ${W[lang].words}` : ""}` : `${c.word} ${of(c.label, lang)}`).join(W[lang].or);
/** Does the line of the list say all of it? Then it may be answered at once; else the user sees all of it first. */
export const short = (x: Waiting) => x.choices.length > 0 && [...x.title.en, ...x.body.en].length <= 160 && [...x.title.en].length < 120;
const item = (x: Waiting, computer: string, n: Numbers, lang: Lang) => {
  const w = W[lang], from = [x.from, computer].filter(Boolean).join(w.comma), number = n.get(x.key) ?? 0, body = of(x.body, lang).replace(/\n/g, "; ");
  return `${number} ${of(x.title, lang)}${lang === "en" ? " " : ""}${w.brackets[0]}${from}${w.brackets[1]}${!x.choices.length ? ` · ${w.here}` : short(x) ? `${body ? `${w.colon}${body}` : ""} · ${how(x, lang)}` : ` · ${w.look(number)}`}`;
};
/** All of one request; `whole` false: it does not fit and cannot be answered here. */
export function itemText(x: Waiting, computer: string, n: number, lang: Lang, word?: string): { text: string; whole: boolean } {
  const w = W[lang], body = of(x.body, lang), from = [x.from, computer].filter(Boolean).join(w.comma);
  const head = `${MARK}${n} ${of(x.title, lang)}\n${from}`, end = !x.choices.length ? w.here : word ? w.again(n, word) : w.write(n, how(x, lang));
  const text = [head, body, end].filter(Boolean).join("\n"), whole = fits(text) && [...body].length <= 1200;
  return { text: whole ? text : [head, w.long].join("\n"), whole };
}
/** One line for what became of an answer. */
export function outcomeText(n: number, outcome: "done" | "gone" | "changed" | "computer" | "failed" | "none" | "how", lang: Lang, word = "", x?: Waiting): string {
  const w = W[lang];
  return outcome === "how" ? w.write(n, x ? how(x, lang) : "") : outcome === "done" ? w.done(n, shownWord(word, lang)) : outcome === "computer" ? w.atComputer(n) : w[outcome](n);
}

/** As many of `items` as fit between the lines before and after, and how many are left. */
function compose(head: string, items: string[], after: string[], more: (n: number) => string, most: number): string {
  for (let shown = Math.min(items.length, most); ; shown--) {
    const text = [head, ...items.slice(0, shown), ...(shown < items.length ? [more(items.length - shown)] : []), ...after].join("\n");
    if (fits(text)) return text;
    if (!shown) return cut(text);
  }
}

/** What was written in the user's name, and what was not. */
export interface Answered { sent: Array<{ name: string; who?: string; q?: string; text: string; at: number; by?: "auto" | "you" }>; missed: Array<{ name: string; who: string; q: string; at: number; state: "draft" | "failed" | "unknown"; why: Words }> }
const few = (s: string | undefined, max: number) => { const l = [...(s ?? "").replace(/\s+/g, " ").trim()]; return l.length > max ? `${l.slice(0, max - 1).join("").trimEnd()}…` : l.join(""); };
/** Short enough to be read aloud. The user's own chat may hold these words: they are from the user's chats. */
export function answeredText(a: Answered, since: number, lang: Lang, now: number): string {
  const zh = lang === "zh-hans", w = W[lang], from = time(since, now), auto = a.sent.filter(s => s.by !== "you").length;
  const head = MARK + (a.sent.length ? zh ? `自 ${from} 起，以你的名义回复了 ${a.sent.length} 次${auto < a.sent.length ? `（其中 ${a.sent.length - auto} 次由你发送）` : ""}` : `since ${from}, ${a.sent.length} answered in your name${auto < a.sent.length ? ` (${a.sent.length - auto} sent by you)` : ""}` : zh ? `自 ${from} 起，没有以你的名义回复` : `since ${from}, nothing was answered in your name`);
  const sent = a.sent.map(s => zh ? `${time(s.at, now)} ${s.name}${s.who && s.who !== s.name ? `，${s.who}` : ""}${s.q ? ` 问：${few(s.q, 60)}` : ""} 回答：${few(s.text.replace(/\n— PKM.*$/s, ""), 90)}${s.by === "you" ? "（你发送的）" : ""}` : `${time(s.at, now)} ${s.name}${s.who && s.who !== s.name ? `, ${s.who}` : ""}${s.q ? ` asked: ${few(s.q, 60)}` : ""} Answer: ${few(s.text.replace(/\n— PKM.*$/s, ""), 90)}${s.by === "you" ? " (you sent it)" : ""}`);
  const state = { draft: zh ? "没有回复，草稿等你处理" : "not answered, a draft waits", failed: zh ? "没有回复" : "not answered", unknown: zh ? "不确定是否已回复，请在 Teams 里查看" : "not certain whether it was answered, look in Teams" };
  const missed = a.missed.map(m => `${time(m.at, now)} ${m.name}${w.colon}${state[m.state]}${m.state === "unknown" ? "" : `${zh ? "" : " "}${w.brackets[0]}${of(m.why, lang)}${w.brackets[1]}`}`);
  return compose(head, [...missed, ...sent], [], w.more, 8);
}
/** One line for the list of computers. */
export const answeredLine = (sent: number, missed: number, lang: Lang) => !sent && !missed ? "" : lang === "zh-hans" ? `今天替你回复：${sent}${missed ? `，没有回复：${missed}` : ""}（pkm 回复）` : `answered for you today: ${sent}${missed ? `, not answered: ${missed}` : ""} (pkm sent)`;

export function statusText(computers: Computer[], n: Numbers, lang: Lang, now: number, also = ""): string {
  const w = W[lang], waiting = computers.flatMap(c => c.state === "online" ? c.here.waiting.map(x => item(x, c.here.name, n, lang)) : []);
  const head = MARK + (waiting.length ? w.waits(waiting.length) : w.nothing);
  const lines = computers.map(c => line(c, lang, now));
  for (let shown = Math.min(lines.length, 8); ; shown--) {
    const after = [...(also ? [also] : []), ...lines.slice(0, shown), ...(shown < lines.length ? [w.moreComputers(lines.length - shown)] : [])];
    const text = compose(head, waiting, after, w.more, 8);
    if (fits(text)) return text;
    if (shown <= 1) return cut(text);
  }
}
export function computerText(c: Computer, n: Numbers, lang: Lang, now: number): string {
  const w = W[lang];
  if (c.state !== "online") return MARK + line(c, lang, now);
  const quiet = !c.here.problems.length ? [w.ok] : [], waits = c.here.waiting;
  const head = MARK + line(c, lang, now), after = [...quiet];
  return waits.length ? compose(`${head}\n${w.waits(waits.length)}`, waits.map(x => item(x, "", n, lang)), after, w.more, 10) : [head, waits.length ? w.waits(waits.length) : w.nothing, ...after].join("\n");
}
export function helpText(computers: string[], lang: Lang): string {
  const w = W[lang], [first, ...others] = computers;
  const text = (n: number) => [MARK + w.help[0], ...w.help.slice(1), ...(first ? [w.computer(first)] : []), ...(n ? [w.others + others.slice(0, n).join(w.comma) + (n < others.length ? "…" : "")] : [])].join("\n");
  let n = others.length;
  while (n && !fits(text(n))) n--;
  return text(n);
}
export const unknownText = (lang: Lang) => MARK + W[lang].unknown;
