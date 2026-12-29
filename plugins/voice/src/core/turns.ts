/**
 * When somebody starts and stops talking, from a yes/no per audio frame. No audio and no clock in here: the caller says
 * how long each frame is, so tests are exact.
 *
 * A pause ends the sentence after 700 ms when the words so far are a finished sentence, later when they may go on, and
 * later still when they stop in the middle ("and", a comma). Measured (bench/pauses.mjs): of 120 recorded sentences this cuts
 * 3; with 500 ms it would cut 12. While PKM itself speaks, a voice must last longer before it counts as talking
 * over it: what the echo cancellation leaves of PKM's own voice must not stop it.
 */
import { type Lang, languageOf } from "./language.js";

export interface TurnOptions { startMs: number; bargeMs: number; shortMs: number; endMs: number; longMs: number; /** A first look at the words this long into a pause. */ peekMs: number }
export const TURN: TurnOptions = { startMs: 90, bargeMs: 220, shortMs: 700, endMs: 1100, longMs: 1400, peekMs: 220 };
export type TurnEvent = "start" | "peek" | "end";

/** Words after which more must come, by language: "and", "because", an article. */
const OPEN: Record<Lang, RegExp> = {
  zh: /(?:[，、：；]|和|跟|与|以及|还有|然后|因为|所以|但是|不过|如果|而且|或者|就是|那个|这个|的|呃|嗯)$/,
  ja: /(?:[、：]|けど|けれど|から|ので|のに|たら|なら|って|とか|そして|それで|でも|しかし|えっと|あの|は|が|を|に|で|と|の|も|て)$/,
  ko: /(?:,|그리고|그래서|그런데|하지만|그러나|왜냐하면|또는|는데|지만|니까|하고|이고|음|어)$/,
  en: words("and|or|but|so|because|if|then|the|a|an|to|of|for|with|that|which|is|are|in|on|at|um|uh"),
  fr: words("et|ou|mais|donc|car|parce|que|qui|si|le|la|les|un|une|des|de|du|à|au|aux|pour|avec|dans|sur|est|sont|euh"),
  es: words("y|e|o|pero|porque|que|si|el|la|los|las|un|una|de|del|al|para|con|en|por|es|son|eh"),
  de: words("und|oder|aber|weil|dass|wenn|der|die|das|den|dem|ein|eine|einen|mit|für|von|im|zum|zur|ist|sind|äh|ähm"),
  it: words("e|o|ma|perché|che|se|il|lo|la|i|gli|le|un|una|di|del|della|per|con|in|su|è|sono|ehm"),
  pt: words("e|ou|mas|porque|que|se|o|os|as|um|uma|de|do|da|para|com|em|no|na|por|é|são"),
  ru: words("и|или|но|а|что|если|потому|чтобы|в|на|с|к|для|от|из|по|это|э"),
};
function words(list: string): RegExp { return new RegExp(`(?:[,:;]|(?<!\\p{L})(?:${list}))$`, "iu"); }
/** `open`: it stops in the middle. `short`: often only a beginning ("Well.", "那个。"); the recognizer ends everything with a full stop. */
function shape(words: string): "open" | "short" | "said" | "ended" {
  const text = words.trim();
  const bare = text.replace(/[。.！!？?…؟۔।\s]+$/, ""), lang = languageOf(text), open = OPEN[lang === "yue" ? "zh" : lang] ?? /[,;:]$/;
  if (open.test(text) || open.test(bare) || /^(?:zh|yue|ja|ko)$/.test(lang) && OPEN.en.test(bare)) return "open";
  const size = (bare.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{M}'’]+/gu) ?? []).length;
  return size < (lang === "ko" ? 3 : 5) ? "short" : /[。.！!？?؟۔।]$/.test(text) ? "ended" : "said";
}
/** How long the pause must be after these words. */
export function pauseFor(words: string, o: TurnOptions = TURN): number {
  if (!words.trim()) return o.endMs;
  const s = shape(words);
  return s === "open" ? o.longMs : s === "ended" ? o.shortMs : o.endMs;
}
/** Hands-free with PKM itself: how long after his last word the message goes. A plain sentence or a question goes at once; what he
 * adds to it is put together with it by PKM Chat. */
export function goesAfter(words: string, mostMs: number): number {
  const s = shape(words);
  return s === "open" ? mostMs : s === "short" && !/[?？]\s*$/.test(words) ? Math.min(mostMs, 1800) : 0;
}

export class TurnTaker {
  private voice = 0;
  private quiet = 0;
  private peeked = false;
  talking = false;
  /** The words heard so far in this turn (a first look during the pause): they decide how long to wait. */
  words = "";
  constructor(readonly options: TurnOptions = TURN) {}

  /** The pause so far, in ms. */
  get pause(): number { return this.quiet; }

  frame(speech: boolean, ms: number, speaking = false): TurnEvent | null {
    if (!this.talking) {
      this.voice = speech ? this.voice + ms : Math.max(0, this.voice - ms * 2);
      if (this.voice < (speaking ? this.options.bargeMs : this.options.startMs)) return null;
      this.talking = true; this.voice = this.quiet = 0; this.peeked = false; this.words = "";
      return "start";
    }
    if (speech) { this.quiet = 0; this.peeked = false; return null; }
    this.quiet += ms;
    if (!this.peeked && this.quiet >= this.options.peekMs) { this.peeked = true; return "peek"; }
    if (this.quiet < pauseFor(this.words, this.options)) return null;
    this.reset();
    return "end";
  }
  reset() { this.talking = false; this.voice = this.quiet = 0; this.peeked = false; this.words = ""; }
}
