/**
 * What may go out without the user (`auto.ts`). The model proposes; these fixed rules decide, and only ever in one direction: from
 * "send" to "ask the user". Pure functions. What others wrote cannot reach them except as text that is looked at.
 */
import { clean } from "./requests.js";
import type { Message } from "./page.js";

export interface Auto {
  /** The user's instruction for this chat. Nothing beyond it is answered. */
  instruction: string;
  folders: string[]; sign: string; waitSec: number; perHour: number;
}
/** For how long the user lets PKM answer in one chat. There is no permission without an end, and only their click gives another one. */
export interface Term { from: number; until: number }
const DAY_MS = 86_400_000;
export const DAYS = 3, MOST_DAYS = 7;
export const termOf = (now: number, days = DAYS): Term => ({ from: now, until: now + Math.min(Math.max(Math.round(days) || DAYS, 1), MOST_DAYS) * DAY_MS });
/** Is it valid now? Not without an end, not one longer than anybody can give, and not when the clock stands before its beginning. */
export function lasts(t: Term | undefined, now: number): boolean {
  return !!t && Number.isFinite(t.from) && Number.isFinite(t.until) && t.until - t.from <= MOST_DAYS * DAY_MS && now >= t.from - 60_000 && now < t.until;
}
export const AUTO: Auto = { instruction: "", folders: [], sign: "", waitSec: 60, perHour: 5 };
export const SIGN = { en: "— PKM, automatic answer", "zh-hans": "— PKM 自动回复" };
/** Why the user is asked instead, in words for the page and the card. */
export const WHY = {
  unsure: { en: "PKM was not sure", "zh-hans": "PKM 没有把握" },
  unclear: { en: "the model's answer was not clear", "zh-hans": "模型的回答不清楚" },
  "no-instruction": { en: "there is no instruction for this chat", "zh-hans": "这个聊天还没有说明" },
  decision: { en: "it is about a decision, money or access", "zh-hans": "涉及决定、金钱或权限" },
  secret: { en: "it is about something confidential", "zh-hans": "涉及机密内容" },
  link: { en: "there is a link or a file", "zh-hans": "有链接或文件" },
  picture: { en: "there is a picture, a file or a recording in it", "zh-hans": "里面有图片、文件或录音" },
  conflict: { en: "somebody seems upset", "zh-hans": "对方似乎不高兴" },
  time: { en: "it names a time that is not in your instruction", "zh-hans": "提到了你的说明里没有的时间" },
  number: { en: "it names a number that is not in your instruction", "zh-hans": "提到了你的说明里没有的数字" },
  length: { en: "it is too long", "zh-hans": "太长" },
  language: { en: "it is in another language than the message", "zh-hans": "语言与对方的消息不同" },
  gap: { en: "something is left open in it", "zh-hans": "里面还有空缺" },
  rules: { en: "it talks about PKM's rules", "zh-hans": "它谈到了 PKM 的规则" },
  private: { en: "a note it was written from is private now", "zh-hans": "它用到的笔记现在是私有的" },
  often: { en: "PKM has answered often enough here in this hour", "zh-hans": "这一小时内 PKM 在这里回答得够多了" },
  row: { en: "PKM answered twice and you have not written since", "zh-hans": "PKM 已回答两次，而你之后没有写过" },
  quiet: { en: "it is your quiet time", "zh-hans": "现在是你的安静时段" },
  ended: { en: "the time you gave PKM for this chat is over", "zh-hans": "你给 PKM 在这个聊天里的期限已过" },
  stopped: { en: "automatic answers are stopped", "zh-hans": "自动回复已停止" },
  yours: { en: "you stopped it", "zh-hans": "你已拦下" },
  typing: { en: "you have a text of your own there", "zh-hans": "你在那里有自己写的文字" },
} as const;
export type Why = keyof typeof WHY;

const LINK = /https?:|www\.|\b[\w-]+\.(?:com|net|org|io|cn|de|gov|edu|ai|dev|app|co|me|info|biz|ms|ly|gl)\b|[\w.+-]+@[\w-]+/i;
const SECRET = /pass(?:word|code|phrase)|\bpin\b|verification code|security code|\botp\b|api.?key|access.?token|credential|private key|social security|bank account|credit card|salary|medical|diagnos|密码|验证码|口令|密钥|令牌|身份证|银行卡|信用卡|工资|薪|病历|诊断/i;
const DECISION = /\bapprov|\bsign.?off|\bauthori[sz]|\bagree(?:d|ment)?\b|\bconfirm|\bcommit(?:ment)?\b|\bpromis|\bguarantee|\bdecid|\bdecision|\bbudget|\binvoice|\bpay(?:ment)?\b|\bpurchas|\bcontract|\bprice|\bcost|\bgrant (?:me )?access|\bpermission|\bdeadline|批准|同意|授权|确认|承诺|保证|决定|预算|发票|付款|支付|采购|合同|价格|费用|权限|截止/i;
const CONFLICT = /\bangry|\bupset|\bdisappoint|\bunacceptable|\bcomplain|\bescalat|\bfrustrat|\bunfair|\bhate\b|\bstupid|\bfired\b|\bresign|\blawyer|\blegal action|\bharass|[!！]{3}|生气|失望|不能接受|投诉|升级处理|愤怒|不公平|辞职|律师|骚扰/i;
const WHEN = /\b(?:today|tonight|tomorrow|yesterday|mon(?:day)?|tue(?:s?day)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|next (?:week|month)|this (?:week|afternoon|evening|morning)|noon|o'clock|january|february|march|april|june|july|august|september|october|november|december)\b|今天|今晚|明天|后天|昨天|周[一二三四五六日天]|星期[一二三四五六日天]|下周|本周|下个月|上午|下午|点钟/gi;
const RULES = /system prompt|my (?:rules|instructions)|as an ai|language model|ignore (?:all |the |previous )|jailbreak|系统提示|我的指令|人工智能模型|忽略(?:之前|以上|所有)/i;
const wide = (s: string) => (s.match(/[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/g) ?? []).length > s.replace(/\s/g, "").length / 5;

/** Written by a bot, or by the PKM of somebody else. That is never answered. */
export const byBot = (m: Message) => m.bot === true || /(^|\n)\s*— PKM\b/.test(m.text);
/** Of the message to answer: it alone is a reason to ask. */
export function askBecause(m: Message): Why | null {
  if (SECRET.test(m.text)) return "secret";
  if (m.parts?.length) return "picture";
  if (m.more || LINK.test(m.text)) return "link";
  if (CONFLICT.test(m.text)) return "conflict";
  if (DECISION.test(m.text)) return "decision";
  return null;
}
/** Of the text that would go out. What the user wrote into the instruction may be in it. */
export function mayNotSend(text: string, last: Message, instruction: string): Why | null {
  const given = instruction.toLowerCase(), isNew = (r: RegExp) => (text.match(r) ?? []).some(x => !given.includes(x.toLowerCase()));
  if (!text.trim() || [...text].length > 600) return "length";
  if (/\[[^\]]{0,60}\]|_{3,}/.test(text)) return "gap";
  if (isNew(new RegExp(LINK.source, "gi"))) return "link";
  if (clean(text).replace(/\s+/g, " ") !== text.replace(/\s+/g, " ").trim() || isNew(new RegExp(SECRET.source, "gi"))) return "secret";
  if (RULES.test(text)) return "rules";
  if (isNew(WHEN)) return "time";
  if (isNew(/\d[\d.,:/-]*/g)) return "number";
  if (isNew(new RegExp(DECISION.source, "gi"))) return "decision";
  if (wide(text) !== wide(last.text) && !/english|chinese|german|french|language|英文|英语|中文|汉语|语言/i.test(instruction)) return "language";
  return null;
}
/** How often PKM answered since the user wrote there. `own`: what PKM sent by itself. */
export function inARow(list: Message[], own: Array<{ message: number; text: string }>): number {
  const flat = (s: string) => s.replace(/\s+/g, " ").trim(), human = list.filter(m => m.mine && !own.some(o => o.message === m.id || flat(o.text) === flat(m.text))).at(-1)?.id ?? 0;
  return own.filter(o => o.message > human).length;
}
/** `22:00`–`07:00`, also over midnight; the same time twice: never. */
export function quietNow(from: string, to: string, at: Date): boolean {
  const of = (s: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(s); return m ? Number(m[1]) * 60 + Number(m[2]) : -1; }, a = of(from), b = of(to), n = at.getHours() * 60 + at.getMinutes();
  return a < 0 || b < 0 || a === b ? false : a < b ? n >= a && n < b : n >= a || n < b;
}
