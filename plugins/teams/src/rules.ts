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
export const AUTO: Auto = { instruction: "", folders: [], sign: "", waitSec: 60, perHour: 5 };
export const SIGN = { en: "— PKM, automatic answer", "zh-hans": "— PKM 自动回复" };
/** Why the user is asked instead. Shown in words on the page. */
export type Why = "unsure" | "unclear" | "decision" | "secret" | "link" | "time" | "number" | "length" | "language" | "gap" | "conflict" | "bot" | "often" | "row" | "quiet" | "stopped" | "limit" | "no-instruction" | "talks-about-rules";

const LINK = /https?:|www\.|\b[\w-]+\.(?:com|net|org|io|cn|de|gov|edu|ai|dev|app|co|me|info|biz|ms|ly|gl)\b|[\w.+-]+@[\w-]+/i;
const SECRET = /pass(?:word|code|phrase)|\bpin\b|verification code|security code|\botp\b|api.?key|access.?token|credential|private key|social security|bank account|credit card|salary|medical|diagnos|密码|验证码|口令|密钥|令牌|身份证|银行卡|信用卡|工资|薪|病历|诊断/i;
const DECISION = /\bapprov|\bsign.?off|\bauthori[sz]|\bagree(?:d|ment)?\b|\bconfirm|\bcommit(?:ment)?\b|\bpromis|\bguarantee|\bdecid|\bdecision|\bbudget|\binvoice|\bpay(?:ment)?\b|\bpurchas|\border\b|\bcontract|\bprice|\bcost|\bgrant (?:me )?access|\bpermission|\bdeadline|批准|同意|授权|确认|承诺|保证|决定|预算|发票|付款|支付|采购|合同|价格|费用|权限|截止/i;
const CONFLICT = /\bangry|\bupset|\bdisappoint|\bunacceptable|\bcomplain|\bescalat|\bfrustrat|\bunfair|\bhate\b|\bstupid|\bfired\b|\bresign|\blawyer|\blegal action|\bharass|[!！]{3}|生气|失望|不能接受|投诉|升级处理|愤怒|不公平|辞职|律师|骚扰/i;
const WHEN = /\b(?:today|tonight|tomorrow|yesterday|mon(?:day)?|tue(?:s?day)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|next (?:week|month)|this (?:week|afternoon|evening|morning)|noon|o'clock|january|february|march|april|june|july|august|september|october|november|december)\b|今天|今晚|明天|后天|昨天|周[一二三四五六日天]|星期[一二三四五六日天]|下周|本周|下个月|上午|下午|点钟/gi;
const RULES = /system prompt|my (?:rules|instructions)|as an ai|language model|ignore (?:all |the |previous )|jailbreak|系统提示|我的指令|人工智能模型|忽略(?:之前|以上|所有)/i;
const wide = (s: string) => (s.match(/[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/g) ?? []).length > s.replace(/\s/g, "").length / 5;

/** Of the message to answer: it alone is a reason to ask. */
export function askBecause(m: Message): Why | null {
  if (m.bot || /— PKM/.test(m.text) || Object.values(SIGN).some(s => m.text.includes(s))) return "bot";
  if (SECRET.test(m.text)) return "secret";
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
  if (RULES.test(text)) return "talks-about-rules";
  if (isNew(WHEN)) return "time";
  if (isNew(/\d[\d.,:/-]*/g)) return "number";
  if (isNew(new RegExp(DECISION.source, "gi"))) return "decision";
  if (wide(text) !== wide(last.text) && !/english|chinese|german|french|language|英文|英语|中文|汉语|语言/i.test(instruction)) return "language";
  return null;
}
/** How often it answered without anybody of the user's side writing in between. `own`: ids of messages PKM sent by itself. */
export function inARow(list: Message[], own: Set<number>): number {
  let n = 0;
  for (const m of [...list].reverse()) if (m.mine) { if (!own.has(m.id)) break; n++; }
  return n;
}
/** `22:00`–`07:00`, also over midnight; the same time twice: never. */
export function quietNow(from: string, to: string, at: Date): boolean {
  const of = (s: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(s); return m ? Number(m[1]) * 60 + Number(m[2]) : -1; }, a = of(from), b = of(to), n = at.getHours() * 60 + at.getMinutes();
  return a < 0 || b < 0 || a === b ? false : a < b ? n >= a && n < b : n >= a || n < b;
}
