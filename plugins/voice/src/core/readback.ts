/**
 * What PKM's manager would send for the user is read back to him, and only his own clear yes sends it. Whether it was a yes
 * is decided by PKM Chat, by a fixed list, never by a model and never here. This side knows when the question was read to
 * its end, when he began to talk, and how sure the recognizer is.
 *
 * No sound and no page in here, so tests are exact. `tell` says something of PKM's own and calls back when it was heard to its end.
 */
import type { Lang } from "./language.js";

export interface Asked { hash: string; say: string; zh: boolean; items: Array<{ to: string; words: string; task?: boolean; /** What was understood, when PKM put it right before sending. */ heard?: string }> }
export interface Heard { text?: string; startedAt?: number; /** How long PKM had been silent then: its own words from the loudspeaker are no answer. */ quietMs?: number; sure?: boolean; /** Not sure: what it may have been, the likeliest first. */ readings?: string[]; silence?: boolean; click?: "send" | "drop" }
export interface Verdict { sent: boolean; /** It does not count: keep listening. */ ignored?: boolean; /** Not an answer: his next message. */ passOn?: boolean; /** To be said at once. */ say?: string }
/** The manager in PKM Chat. */
export interface Asks { read(hash: string): Promise<{ listening: boolean }>; answer(hash: string, heard: Heard): Promise<Verdict> }
export interface ReadBackDeps {
  asks: Asks;
  tell(text: string, lang: Lang, heard?: () => void): void;
  /** For the page: what waits, and until when his answer counts. Null: nothing any more. */
  show(asked: Asked | null, forMs?: number): void;
  /** The rest of what was cut off by a sound that was no answer. */
  goOn(): void;
  /** Something else he said: his next message. */
  passOn(text: string): void;
  /** He talks now. */
  talking(): boolean;
  failed(error: Error): void;
  answerMs?: number;
}
export const ANSWER_MS = 20_000;
/** How often the question is asked once more when his words did not count. */
const AGAIN = 2;

export class ReadBack {
  private asked: Asked | null = null;
  private ready = false;
  private startedAt = 0;
  private quietMs = 0;
  private again = 0;
  private timer: NodeJS.Timeout | null = null;
  private busy: Promise<void> = Promise.resolve();
  constructor(private readonly deps: ReadBackDeps) {}

  get open(): boolean { return this.asked !== null; }

  begin(asked: Asked): void {
    this.close();
    this.asked = asked; this.again = 0;
    this.deps.show(asked);
    this.speak(asked, asked.say);
  }
  private speak(asked: Asked, text: string) {
    this.deps.tell(text, asked.zh ? "zh" : "en", () => {
      if (this.asked !== asked || this.ready) return;
      void this.deps.asks.read(asked.hash).then(({ listening }) => {
        if (this.asked !== asked) return;
        if (!listening) return this.close();
        this.ready = true;
        const ms = this.deps.answerMs ?? ANSWER_MS;
        this.deps.show(asked, ms);
        this.timer = setTimeout(() => this.silent(asked), ms);
        this.timer.unref?.();
      }).catch(error => this.fail(error as Error));
    });
  }
  /** Nobody answered in time. While he talks, what he says is waited for. */
  private silent(asked: Asked) { this.timer = null; if (this.asked === asked && !this.deps.talking()) void this.settle(asked, { silence: true }); }

  /** He begins to talk now. */
  started(quietMs = 0): void { this.startedAt = Date.now(); this.quietMs = quietMs; }
  /** What he said, whole; empty: it was only a noise. */
  heard(text: string, sure: boolean, readings?: string[]): void {
    const asked = this.asked;
    if (!asked) return;
    if (!text.trim()) { this.deps.goOn(); if (this.ready && !this.timer) this.silent(asked); return; }
    void this.settle(asked, { text, startedAt: this.startedAt, quietMs: this.quietMs, sure, ...(!sure && readings?.length ? { readings } : {}) });
  }
  click(send: boolean): void { if (this.asked) void this.settle(this.asked, { click: send ? "send" : "drop" }); }
  /** He writes or does something else: PKM Chat hears of it with that message. */
  close(): void { if (this.timer) clearTimeout(this.timer); this.timer = null; this.ready = false; if (this.asked) { this.asked = null; this.deps.show(null); } }

  private settle(asked: Asked, heard: Heard): Promise<void> {
    return this.busy = this.busy.then(async () => {
      if (this.asked !== asked) return;
      const v = await this.deps.asks.answer(asked.hash, heard);
      if (this.asked !== asked) return;
      if (v.ignored) {
        this.deps.goOn();
        // His yes came too early, or PKM heard itself: the question once more, so that he knows it still waits.
        if (this.ready && this.again++ < AGAIN) this.speak(asked, lastSentence(asked.say));
        else if (this.ready && !this.timer) this.silent(asked);
        return;
      }
      this.close();
      if (v.passOn) { if (v.say) this.deps.tell(v.say, asked.zh ? "zh" : "en"); this.deps.passOn(heard.text ?? ""); }
      else if (v.say) this.deps.tell(v.say, asked.zh ? "zh" : "en");
    }).catch(error => this.fail(error as Error));
  }
  /** It is not known what became of it: he is told, and it is not tried again. */
  private fail(error: Error) {
    const zh = this.asked?.zh === true;
    this.close();
    this.deps.tell(zh ? "不确定是否已经发送，请看一下屏幕。" : "I do not know whether that was sent. Please look at the screen.", zh ? "zh" : "en");
    this.deps.failed(error);
  }
}
export const lastSentence = (text: string): string => /[^。！？.!?”"]*[。！？.!?]*$/.exec(text.trim())![0].trim() || text;

/** "That is all": he is done, before the pause is over. Only as a sentence of its own, or at the end behind a comma. */
const DONE = /(?:^|[,，。.!！\s])\s*(?:就这些|就这样|说完了|我说完了|没有了|没了|完毕|that[’' ]?s all|that is all|that[’' ]?s it|i[’' ]?m done|i am done|over and out)[。.!！\s]*$/iu;
export function saysDone(text: string): string | null { const m = DONE.exec(text); return m ? text.slice(0, m.index).trim() : null; }
