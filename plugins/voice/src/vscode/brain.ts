/**
 * What PKM does with words that were said in VS Code's Voice Mode. Fixed rules, no model: they say how the agents stand,
 * find the one he names, and split "tell Upload to skip row 12" into who and what. Nothing here sends anything.
 *
 * `nameFits` and the lists of yes and no follow PKM Chat's (plugins/chat/src/words.ts); plugins never import each other.
 */
import { firstSentence } from "../core/brief.js";

/** A session as VS Code tells it. */
export interface Session { id: string; label?: string; is_active?: boolean; agent_state?: string; agent_state_detail?: string; last_response_summary?: string; pending?: { type?: string; message?: string } }

const EAST = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const UNIT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}])[\p{L}\p{N}\p{M}])+/gu;
interface Unit { text: string; from: number; to: number }
const units = (text: string): Unit[] => [...text.matchAll(UNIT)].map(m => ({ text: m[0].normalize("NFKC").toLowerCase(), from: m.index, to: m.index + m[0].length }));
const squeezed = (text: string) => units(text).map(u => EAST.test(u.text) ? u.text : ` ${u.text} `).join("").replace(/\s+/g, " ").trim();

const YES = new Set(["yes", "yes please", "yes send it", /* how the recognizer writes it at times */ "yes sent it", "sent it", "yes do it", "yes go ahead", "yes send", "send it", "send", "please send it", "yeah", "yep", "sure", "ok", "okay", "go ahead", "please do", "do it", "correct", "that's right",
  "是", "是的", "对", "对的", "好", "好的", "好啊", "好的啦", "好啦", "可以", "行", "没问题", "确认", "发吧", "发送吧", "好的发吧", "对发吧", "可以发", "可以发送", "是的发送", "好的发送", "嗯好的", "嗯发吧", "要", "要的", "发送", "发", "发出去"].map(squeezed));
const NO = new Set(["no", "nope", "no thanks", "don't", "do not", "don't send it", "do not send it", "no don't", "stop", "stop it", "cancel", "never mind", "not now", "wait",
  "不", "不要", "不用", "不用了", "不发", "别发", "不要发", "不要发送", "先别发", "取消", "算了", "停", "停下", "等一下", "不是", "不对"].map(squeezed));
/** The whole answer: "yes, but …" is no yes. */
export function spokenAnswer(text: string): "yes" | "no" | "other" { const said = squeezed(text); return YES.has(said) ? "yes" : NO.has(said) ? "no" : "other"; }

/** "Yes, but only …", "no, tell him …": about what was asked, and no rule can tell what he wants instead. */
export const aboutThat = (text: string) => /^\s*(?:yes|yeah|yep|no|nope|ok|okay|sure)\b|^\s*(?:是|对|好|不|别|行)/iu.test(text);

const FILLER = new Set("the a an my our that this chat session agent copilot one".split(" "));
const alike = (a: string, b: string) => a === b || Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a));
function parts(name: string): string[] {
  const out: string[] = [];
  let run = "";
  const flush = () => { if (run.length === 1) out.push(run); for (let i = 0; i + 1 < run.length; i++) out.push(run.slice(i, i + 2)); run = ""; };
  for (const u of units(name)) if (EAST.test(u.text)) run += u.text; else { flush(); if (!FILLER.has(u.text)) out.push(u.text); }
  flush();
  return [...new Set(out)];
}
/** How much of what he called it is in the title: 0 to 1; 2 when it is the title. */
export function nameFits(called: string, title: string): number {
  if (squeezed(called) && squeezed(called) === squeezed(title)) return 2;
  const wanted = parts(called), has = parts(title);
  return wanted.length ? wanted.filter(w => has.some(h => alike(w, h))).length / wanted.length : 0;
}
/** The ones that fit best, when at least two thirds of the name fit. */
export function named(called: string, sessions: Session[]): Session[] {
  const all = sessions.filter(s => s.label).map(s => ({ s, fits: nameFits(called, s.label!) })), best = Math.max(0, ...all.map(x => x.fits));
  return best < 0.66 ? [] : all.filter(x => x.fits === best).map(x => x.s);
}

export type Wish =
  | { do: "standing" } | { do: "waiting" }
  | { do: "said"; who: Session[] } | { do: "open"; who: Session[]; called: string }
  /** Pass on: to one, to several that fit (he has to choose), or to nobody that is known. */
  | { do: "tell"; who: Session[]; called?: string; words: string };

const STANDING = /^(?:what(?:'s| is| are)? (?:running|going on|happening|everybody doing|my agents doing)|(?:give me )?(?:a |the )?status|how (?:do things stand|are things)|how is it going|who is (?:working|running))\b|(?:都在(?:做|干)什么|进展(?:如何|怎么样)|现在(?:怎么样|什么情况)|有(?:哪些|什么)在(?:跑|运行))/iu;
const WAITING = /\b(?:who|what|anything|anybody|which one)\b.*\b(?:waits?|waiting|needs? me|needs my)\b|(?:谁|什么|哪个|有没有).*(?:等我|需要我)/iu;
const SAID = /^(?:what did|what does|what has) (.+?) (?:say|said|answer(?:ed)?|do|done|find|found)\b|^(.{1,30}?)(?:刚才)?(?:说了什么|怎么说|的结果|回答了什么)/iu;
const OPEN = /^(?:please )?(?:open|show(?: me)?|switch to|go to|focus)\s+(.+)$|^(?:请)?(?:打开|切换到|切到|转到|显示)\s*(.+)$/iu;
const TELL = /^(?:please |can you |could you )?(?:tell|ask|let)\s+/iu, TELL_EAST = /^(?:请|麻烦|帮我)?(?:告诉|通知|转告|跟|对|让|叫|问)\s*/u;
const LINK = /^[\s,:，：]*(?:(?:to|that)\b|说|一下)?[\s,:，：]*/iu;
const clean = (s: string) => s.replace(/^[\s,.:;!?，。：；！？“”"']+|[\s,:;，：；“”"']+$/gu, "");

/**
 * What he wants. Everything that is none of the rest is for the agent in front of him, and is read back like all of it; `called` is
 * missing then: he named nobody, and PKM itself answers where there is one.
 */
export function wish(text: string, sessions: Session[]): Wish {
  const said = text.trim();
  if (WAITING.test(said)) return { do: "waiting" };
  if (STANDING.test(said)) return { do: "standing" };
  const about = SAID.exec(said), asked = about && named(clean(about[1] ?? about[2] ?? ""), sessions);
  if (asked?.length) return { do: "said", who: asked };
  const open = OPEN.exec(said), called = clean(open?.[1] ?? open?.[2] ?? "");
  if (open && called) { const who = named(called, sessions); if (who.length) return { do: "open", who, called }; }
  const lead = TELL.exec(said) ?? TELL_EAST.exec(said);
  if (!lead) {
    // "Upload job, skip …", and "Hell Upload job to skip …" when the first word was not understood: only with the whole name.
    const all = units(said);
    for (const from of [0, 1]) for (const s of sessions) {
      const name = s.label ? units(s.label) : [], end = all[from + name.length - 1];
      if (!name.length || !end || !name.every((u, i) => all[from + i]?.text === u.text) || sessions.some(o => o !== s && o.label && squeezed(o.label) === squeezed(s.label!))) continue;
      const m = /^\s*(?:[,:，：]|to\b|that\b|说)[\s,:，：]*(.+)$/isu.exec(said.slice(end.to));
      if (m) return { do: "tell", who: [s], called: s.label, words: m[1].trim() };
    }
  }
  if (lead) {
    const front = sessions.filter(s => s.is_active), here = /^((?:this(?: chat| one| agent| session)?|here|the (?:chat|one) in front)|(?:这个|当前)(?:对话|聊天|会话))[\s,:，：]*(?:(?:to|that)\b|说)?[\s,:，：]*(.+)$/isu.exec(said.slice(lead[0].length));
    if (here && front.length) return { do: "tell", who: front, called: here[1], words: here[2].trim() };
    // Where the name ends is known by the names there are: the longest beginning that fits best.
    const rest = said.slice(lead[0].length), ends = units(rest).slice(0, 12);
    let best: { fits: number; at: number; who: Session[] } | null = null;
    for (const u of ends) {
      const name = rest.slice(0, u.to), who = named(name, sessions), fits = who.length ? nameFits(name, who[0].label!) : 0;
      const exact = who.length && parts(who[0].label!).every(p => parts(name).some(n => alike(n, p))) ? 1 : 0;
      if (who.length && (!best || fits + exact > best.fits)) best = { fits: fits + exact, at: u.to, who };
    }
    if (best) { const words = rest.slice(best.at).replace(LINK, "").trim(); if (words) return { do: "tell", who: best.who, called: clean(rest.slice(0, best.at)), words }; }
    // "Tell Billing that …", and there is none: he hears that instead of it going to the one in front.
    const other = /^(.{1,40}?)(?:\s+(?:to|that)\s+|\s*(?:说|：|:)\s*)(.+)$/iu.exec(rest);
    if (other) return { do: "tell", who: [], called: clean(other[1]), words: other[2].trim() };
  }
  return { do: "tell", who: sessions.filter(s => s.is_active), words: said };
}

const nameOf = (s: Session, zh: boolean) => `“${s.label?.trim() || (zh ? "没有名字的对话" : "the chat without a name")}”`;
const list = (s: Session[], zh: boolean) => s.slice(0, 4).map(x => nameOf(x, zh)).join(zh ? "、" : ", ") + (s.length > 4 ? (zh ? "等" : " and others") : "");
const works = (s: Session) => s.agent_state === "thinking" || s.agent_state === "working", waits = (s: Session) => !!s.pending || /^waiting/.test(s.agent_state ?? "");
/** PKM's own sentences. */
export const say = {
  standing(all: Session[], zh: boolean): string {
    const busy = all.filter(s => works(s) && !waits(s)), wait = all.filter(waits), rest = all.length - busy.length - wait.length;
    if (!all.length) return zh ? "现在没有打开的对话。" : "There are no chats now.";
    return [busy.length ? zh ? `${list(busy, zh)}正在工作。` : `${list(busy, zh)} ${busy.length > 1 ? "are" : "is"} working.` : zh ? "现在没有在工作的。" : "Nobody is working.",
      wait.length ? say.waiting(all, zh) : "", rest ? zh ? `另有 ${rest} 个空闲。` : `${rest} ${rest > 1 ? "are" : "is"} at rest.` : ""].filter(Boolean).join(zh ? "" : " ");
  },
  waiting(all: Session[], zh: boolean): string { const w = all.filter(waits); return !w.length ? zh ? "没有在等你的。" : "Nothing waits for you." : zh ? `${list(w, zh)}在等你，需要你在屏幕上点一下。` : `${list(w, zh)} ${w.length > 1 ? "wait" : "waits"} for you. That needs your click.`; },
  which: (s: Session[], zh: boolean) => zh ? `有几个都像：${list(s, zh)}。请说完整的名字。` : `More than one fits: ${list(s, zh)}. Please say it again with the whole name.`,
  unknown: (called: string, zh: boolean) => zh ? `没有找到“${called}”。什么都没有发送。` : `I found no chat called “${called}”. Nothing was sent.`,
  nobody: (zh: boolean) => zh ? "现在没有打开的对话。什么都没有发送。" : "No chat is open. Nothing was sent.",
  ask(to: Session, words: string, zh: boolean): string { const w = words.length > 240 ? zh ? `${words.length} 个字，开头是“${words.slice(0, 60)}”，全文在屏幕上` : `${words.split(/\s+/).length} words that begin “${words.slice(0, 120)}”, all of it is on the screen` : `“${words.replace(/[\s.。]+$/u, "")}”`; return zh ? `给${nameOf(to, zh)}：${w}。发送吗？` : `To ${nameOf(to, zh)}: ${w}. Send it?`; },
  sent: (to: Session, zh: boolean) => zh ? `已发给${nameOf(to, zh)}。` : `Sent to ${nameOf(to, zh)}.`,
  notSent: (zh: boolean) => zh ? "没有发送。" : "Not sent.",
  anew: (zh: boolean) => zh ? "没有发送。请把整句话重新说一遍。" : "Not sent. Please say the whole instruction again.",
  refused: (to: Session, zh: boolean) => zh ? `没有发出去：VS Code 没有接受给${nameOf(to, zh)}的消息。` : `Not sent: VS Code did not take it for ${nameOf(to, zh)}.`,
  gone: (to: Session, zh: boolean) => zh ? `没有发出去：${nameOf(to, zh)}已经不在了。` : `Not sent: ${nameOf(to, zh)} is not there any more.`,
  unclear: (zh: boolean) => zh ? "没有听清，所以没有发送。" : "I did not hear that clearly, so nothing was sent.",
  opened: (to: Session, zh: boolean) => zh ? `${nameOf(to, zh)}打开了。` : `${nameOf(to, zh)} is open.`,
  notOpened: (zh: boolean) => zh ? "没能打开。" : "It could not be opened.",
  said: (s: Session, zh: boolean) => { const t = firstSentence(s.last_response_summary ?? "", 60); return t ? `${nameOf(s, zh)}${zh ? "：" : ": "}${t}` : zh ? `${nameOf(s, zh)}还没有回答。` : `${nameOf(s, zh)} has not answered yet.`; },
  click: (zh: boolean) => zh ? "这一步需要你在屏幕上点一下。" : "This needs your click on the screen.",
};
export const isZh = (text: string) => /\p{Script=Han}/u.test(text);
