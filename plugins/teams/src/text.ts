/**
 * What is written in the control room: the few commands, and the texts of the answers. Pure functions.
 *
 * An answer goes to Microsoft 365: names of computers and plugins, numbers, and of what waits a short title and who asks.
 * No paths, addresses, tokens, titles of chats or contents.
 */

export type Lang = "en" | "zh-hans";
/** A text in PKM's languages. */
export interface Words { en: string; zh: string }

export type Command = { kind: "status" | "help" | "unknown"; lang?: Lang } | { kind: "computer"; name: string; lang?: Lang };

const plain = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The command in a message, or null: everything that does not start with the word `pkm` is a note of the user. Answers
 * start with `PKM:` and are no command.
 */
export function commandOf(text: string, computers: string[]): Command | null {
  const m = /^pkm(?: (.+))?$/.exec(plain(text));
  if (!m) return null;
  const word = m[1];
  if (!word) return { kind: "status" };
  if (word === "status") return { kind: "status", lang: "en" };
  if (word === "状态") return { kind: "status", lang: "zh-hans" };
  if (word === "help") return { kind: "help", lang: "en" };
  if (word === "帮助") return { kind: "help", lang: "zh-hans" };
  const name = computers.find(c => plain(c) === word);
  return name ? { kind: "computer", name } : { kind: "unknown" };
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

export interface Waiting { key: string; title: Words; from: string }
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
    help: "pkm status: all computers", computer: (n: string) => `pkm ${n}: one computer`, others: "Also: ", view: "It only shows, it changes nothing.", unknown: "Unknown. Write: pkm help", brackets: ["(", ")"], comma: ", ", colon: ": ",
  },
  "zh-hans": {
    nothing: "没有事项等你处理", waits: (n: number) => `${n} 项等你处理`, more: (n: number) => `PKM 里还有 ${n} 项`, moreComputers: (n: number) => `另有 ${n} 台电脑`,
    offline: "离线", since: (t: string) => `离线，自 ${t}`, noAnswer: "暂无回应", online: "在线", tasks: (n: number) => `${n} 个任务运行中`,
    disk: (p: number) => `磁盘已用 ${p}%`, plugin: (n: string) => `${n} 不工作`, crash: (n: string) => `${n} 崩溃过`, kernel: "PKM 有问题", sync: "同步失败", ok: "没有问题",
    help: "pkm 状态：所有电脑", computer: (n: string) => `pkm ${n}：一台电脑`, others: "还有：", view: "只显示，不改变任何东西。", unknown: "不认识。请写：pkm 帮助", brackets: ["（", "）"], comma: "，", colon: "：",
  },
} as const;

const MARK = "PKM: ";
/** The helper refuses longer ones: Windows takes links of about 2000 characters, and a Chinese letter needs nine. */
const MAX_CHARS = 1000, MAX_LINK = 1900;
const fits = (s: string) => [...s].length <= MAX_CHARS && encodeURIComponent(s).length + (s.match(/[!'()*]/g)?.length ?? 0) * 2 <= MAX_LINK;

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
const item = (x: Waiting, computer: string, n: Numbers, lang: Lang) => {
  const w = W[lang], from = [x.from, computer].filter(Boolean).join(w.comma);
  return `${n.get(x.key) ?? "?"} ${lang === "en" ? x.title.en : x.title.zh}${lang === "en" ? " " : ""}${w.brackets[0]}${from}${w.brackets[1]}`;
};

/** As many of `items` as fit between the lines before and after, and how many are left. */
function compose(head: string, items: string[], after: string[], more: (n: number) => string, most: number): string {
  for (let shown = Math.min(items.length, most); ; shown--) {
    const text = [head, ...items.slice(0, shown), ...(shown < items.length ? [more(items.length - shown)] : []), ...after].join("\n");
    if (fits(text)) return text;
    if (!shown) return cut(text);
  }
}

/** `names`: false for a phone notification, which goes through other servers: only how many wait. */
export function statusText(computers: Computer[], n: Numbers, lang: Lang, now: number, names = true): string {
  const w = W[lang], waiting = computers.flatMap(c => c.state === "online" ? c.here.waiting.map(x => item(x, c.here.name, n, lang)) : []);
  const head = MARK + (waiting.length ? w.waits(waiting.length) : w.nothing);
  const lines = computers.map(c => line(c, lang, now));
  for (let shown = Math.min(lines.length, 8); ; shown--) {
    const after = [...lines.slice(0, shown), ...(shown < lines.length ? [w.moreComputers(lines.length - shown)] : [])];
    const text = names ? compose(head, waiting, after, w.more, 6) : [head, ...after].join("\n");
    if (fits(text)) return text;
    if (shown <= 1) return cut(text);
  }
}
export function computerText(c: Computer, n: Numbers, lang: Lang, now: number, names = true): string {
  const w = W[lang];
  if (c.state !== "online") return MARK + line(c, lang, now);
  const quiet = !c.here.problems.length ? [w.ok] : [], waits = c.here.waiting;
  const head = MARK + line(c, lang, now), after = [...quiet];
  return names && waits.length ? compose(`${head}\n${w.waits(waits.length)}`, waits.map(x => item(x, "", n, lang)), after, w.more, 10) : [head, waits.length ? w.waits(waits.length) : w.nothing, ...after].join("\n");
}
export function helpText(computers: string[], lang: Lang): string {
  const w = W[lang], [first, ...others] = computers;
  const text = (n: number) => [MARK + w.help, ...(first ? [w.computer(first)] : []), ...(n ? [w.others + others.slice(0, n).join(w.comma) + (n < others.length ? "…" : "")] : []), w.view].join("\n");
  let n = others.length;
  while (n && !fits(text(n))) n--;
  return text(n);
}
export const unknownText = (lang: Lang) => MARK + W[lang].unknown;
