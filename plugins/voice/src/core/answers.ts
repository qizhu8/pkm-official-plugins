/**
 * A short answer while PKM waits for a yes or a no. One syllable is little to go by: "发吧" was heard as "爸爸", a yes as "Psome.". So the recognizer on the
 * graphics card is told which answers there are, and what it reads is compared with the light one's reading. Two that agree are sure. When they
 * do not, PKM gets the two best readings and `sure: 0`, never a yes. Whether it is a yes is still decided by PKM Chat.
 */
import type { Read } from "../engine/listen.js";

const WORDS = "发送、发吧、都发、可以发、是、是的、对、没错、好、好的、行、可以、确认、要、开始、不、不要、不用、不发、别发、先别发、取消、算了、停、停下、等一下、等等、不对、yes、no、send it、okay、stop、cancel、don't、wait";
export const ANSWER_CONTEXT = `可能出现的词：${WORDS}。`;
/** Longer is no short answer. */
export const ANSWER_S = 2.5;

const any = (list: string) => list.split(" ").sort((a, b) => b.length - a.length).map(w => w.replace(/_/g, " ")).join("|");
const FILL = "嗯 啊 呃 哦 那 就 请 吧 呀 啦 了 的 它 都 再 先 儿 um uh oh well please it that this them just now all";
const YES = "是 是的 对 对的 没错 不错 正确 好 好的 好啊 行 可以 没问题 确认 确定 同意 要 要的 发 发吧 发送 发出去 开始 yes yeah yep yup yah sure ok okay right correct go_ahead do_it do send send_it start start_it";
const NO = "不 不要 不用 不行 不可以 不对 不是 不发 不发送 别 别发 别发送 别说 发 发送 要 取消 算了 停 停下 停一下 停止 等 等等 等一下 等一会儿 no nope nah not don_t dont do_not never cancel stop never_mind wait hold_on send do thanks";
const only = (list: string) => new RegExp(`^(?:(?:${any(list)})\\s*)+$`, "u");
const AGREES = only(`${FILL} ${YES}`), AGREE = new RegExp(any(YES), "u"), REFUSES = only(`${FILL} ${NO}`), REFUSE = /不|别|取消|算了|停|等|\b(?:no|nope|nah|not|don t|dont|never|cancel|stop|wait|hold on)\b/u;
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").replace(/(?<=\p{Script=Han}) (?=\p{Script=Han})/gu, "").trim();
export function answerIn(text: string): "yes" | "no" | null {
  const t = plain(text), [, zh = ""] = /^([\p{Script=Han}]*)/u.exec(t) ?? [];
  if (!t || t.length > 24) return null;
  if (REFUSES.test(t) && REFUSE.test(t)) return "no";
  return AGREES.test(t) && AGREE.test(t) && !REFUSE.test(zh) ? "yes" : null;
}
/** What short answers were heard as. Never taken for one: only told to PKM as what it may have been. */
const MISHEARD: ReadonlyArray<[RegExp, string]> = [[/^(?:嗯|好的?|对|行|可以)?(?:爸爸|方法|芳芳|八八|发芭|花吧|发把)$/u, "发吧"], [/^(?:大宋|大众|花东|华东|发松|放松|大东)$/u, "发送"], [/^(?:豆发|抖发|斗发|豆花|都花)$/u, "都发"], [/^(?:听|厅|挺)$/u, "停"], [/^(?:有|药|腰)$/u, "要"], [/^(?:真的)$/u, "等等"]];
const likely = (text: string) => { const t = plain(text); return MISHEARD.find(([r]) => r.test(t))?.[1] ?? null; };
/** The list itself, instead of what was said. */
const echoed = (text: string) => /可能出现的词/.test(text) || text.split("、").length > 4;

/**
 * `first`: the light recognizer. `ask`: the better one, told the answers (`true`) or in the usual way (`false`); null: it cannot now.
 * null: nothing better is known than what was read first.
 */
export async function readAnswer(first: Read, ask: ((told: boolean) => Promise<string | null>) | null): Promise<Read | null> {
  const clean = (t: string | null) => t && !echoed(t) ? t.trim() : "", a = answerIn(first.text), heard = ask ? await ask(true) : null, told = clean(heard), b = told ? answerIn(told) : null;
  const lang = first.lang ? { lang: first.lang } : {}, readings = (...list: Array<string | null>) => [...new Map(list.flatMap(t => t?.trim() ? [likely(t), t.trim()] : []).filter((t): t is string => !!t).map(t => [plain(t), t])).values()].sort((x, y) => Number(!!answerIn(y)) - Number(!!answerIn(x))).slice(0, 2);
  const unsure = (...list: Array<string | null>): Read => { const r = readings(...list); return { text: r[0] ?? first.text, ...lang, sure: 0, ...(r.length > 1 ? { readings: r } : {}) }; };
  // The better one heard nothing where the other one heard a yes: that was a noise as likely as not.
  if (!told) return a === "no" || a && heard === null ? null : unsure(first.text);
  if (a && a === b) return { text: told, ...lang, sure: Math.max(1, first.sure ?? 0) };
  // A no stops, so one of them is enough; but not against a yes of the other.
  if (b === "no" && a !== "yes") return { text: told, ...lang, sure: first.sure ?? 0 };
  if (a === "no" && b !== "yes") return first;
  if (a || b) {
    const third = clean(await ask!(false));
    if (a !== "no" && b !== "no" && answerIn(third) === "yes") return { text: b ? told : third, ...lang, sure: 1 };
    return unsure(told, first.text);
  }
  // No answer at all. A few words are something else he said, and then the usual words are the likelier ones; one or two that differ are a guess.
  if (plain(told).length > 3 && !likely(told)) { const usual = clean(await ask!(false)) || told; return { text: usual, ...lang, ...(first.sure !== undefined ? { sure: first.sure } : {}) }; }
  return plain(told) === plain(first.text) ? { text: told, ...lang, ...(first.sure !== undefined ? { sure: first.sure } : {}) } : unsure(told, first.text);
}
