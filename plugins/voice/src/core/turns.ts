/**
 * When somebody starts and stops talking, from a yes/no per audio frame. No audio and no clock in here: the caller says
 * how long each frame is, so tests are exact.
 *
 * A pause ends the sentence after 700 ms when the words so far are a finished sentence, later when they may go on, and
 * later still when they stop in the middle ("and", a comma). Measured (bench/pauses.mjs): of 120 recorded sentences this cuts
 * 3; with 500 ms it would cut 12. While PKM itself speaks, a voice must last longer before it counts as talking
 * over it: what the echo cancellation leaves of PKM's own voice must not stop it.
 */
export interface TurnOptions { startMs: number; bargeMs: number; shortMs: number; endMs: number; longMs: number; /** A first look at the words this long into a pause. */ peekMs: number }
export const TURN: TurnOptions = { startMs: 90, bargeMs: 220, shortMs: 700, endMs: 1100, longMs: 1400, peekMs: 220 };
export type TurnEvent = "start" | "peek" | "end";

const OPEN_ZH = /(?:[，、：；]|和|跟|与|以及|还有|然后|因为|所以|但是|不过|如果|而且|或者|就是|那个|这个|的|呃|嗯)$/;
const OPEN_EN = /(?:[,:;]|\b(?:and|or|but|so|because|if|then|the|a|an|to|of|for|with|that|which|is|are|in|on|at|um|uh))$/i;
/** How long the pause must be after these words. */
export function pauseFor(words: string, o: TurnOptions = TURN): number {
  const text = words.trim();
  if (!text) return o.endMs;
  const bare = text.replace(/[。.！!？?…\s]+$/, "");
  if (OPEN_ZH.test(text) || OPEN_EN.test(text) || OPEN_ZH.test(bare) || OPEN_EN.test(bare)) return o.longMs;
  // Short ones are often a beginning ("Well.", "那个。"); the recognizer ends everything with a full stop.
  const size = (bare.match(/[\u4e00-\u9fff]|[A-Za-z']+/g) ?? []).length;
  return /[。.！!？?]$/.test(text) && size >= 5 ? o.shortMs : o.endMs;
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
