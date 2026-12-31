/**
 * Does he get through? The microphone, this computer, the computer that listens, the text: which of the four is broken, in one sentence. For the test of a
 * microphone, and for a recording in which nothing is heard. Whoever has the microphone sends its sound; only how loud it is and whether words came is looked at.
 */
import type { Localized } from "@pkm/sdk";
import type { Where } from "./index.js";

export type Trouble = "no-sound" | "silent" | "quiet" | "no-words" | "away" | "no-model";
export interface Verdict { ok: boolean; trouble?: Trouble; /** Where the way is broken. */ broken?: "microphone" | "computer" | "server" | "text"; text: Localized; /** What he said, as it was understood. */ heard?: string }
/** What he is asked to say. */
export const SAY: Localized = { en: "I click Pencil and draw a line", "zh-hans": "我点铅笔，然后画一条线" };
/** Of 32,768. A microphone that is switched off gives zeros or its own hiss; talking at an arm's length is above 1,000. */
const NOTHING = 40, FAINT = 700;
const BROKEN: Record<Trouble, NonNullable<Verdict["broken"]>> = { "no-sound": "microphone", silent: "microphone", quiet: "microphone", "no-words": "text", away: "server", "no-model": "computer" };
const words = (trouble: Trouble, name: string): Localized => {
  const [en, zh] = { "no-sound": ["No sound comes from the microphone. Is it plugged in, and may this computer use it?", "麦克风没有声音传来。它插好了吗？这台电脑允许使用它吗？"],
    silent: ["The microphone is on, but silent. It is muted, or it is not the one you talk into.", "麦克风已打开，但没有声音。可能被静音了，或者你用的不是这一个。"],
    quiet: ["You are too quiet. Come closer to the microphone, or turn it up.", "声音太小。请靠近麦克风，或把它的音量调高。"],
    "no-words": ["There is sound, but no words were understood. Is it the right microphone?", "有声音，但没有听出话来。是这个麦克风吗？"],
    away: [`${name} cannot be reached. Your microphone works.`, `连不上 ${name}。你的麦克风没有问题。`],
    "no-model": ["Nothing listens yet: Settings › Voice. Your microphone works.", "还没有可以听的模型：设置 › 语音。你的麦克风没有问题。"] }[trouble];
  return { en, "zh-hans": zh };
};

export class Trial {
  private bytes = 0;
  private peak = 0;
  /** The loudest tenth of a second, without single knocks. */
  private loud = 0;
  private sum = 0;
  private count = 0;
  private heard = "";
  private tookMs = 0;
  add(pcm: Buffer): number {
    let sum = 0;
    for (let i = 0; i + 1 < pcm.length; i += 2) { const v = pcm.readInt16LE(i); sum += v * v; this.peak = Math.max(this.peak, Math.abs(v)); this.sum += v * v; if (++this.count === 1600) { this.loud = Math.max(this.loud, Math.sqrt(this.sum / 1600)); this.sum = this.count = 0; } }
    this.bytes += pcm.length;
    return pcm.length > 1 ? Math.min(1, Math.sqrt(sum / (pcm.length >> 1)) / 6000) : 0;
  }
  understood(text: string, tookMs: number) { if (!text.trim()) return; this.heard = `${this.heard} ${text}`.trim(); this.tookMs = tookMs; }
  get size() { return this.bytes; }
  /** The sound alone, while nobody understood anything: null when it is loud enough for a voice. */
  get mute(): "no-sound" | "silent" | null { return !this.bytes ? "no-sound" : this.peak < NOTHING ? "silent" : null; }
  verdict(where: Where | null, ears: "ready" | "away" | "none"): Verdict {
    const name = where?.name ?? "", trouble: Trouble | null = this.mute ?? (ears === "none" ? "no-model" : ears === "away" ? "away" : this.heard ? null : this.loud < FAINT ? "quiet" : "no-words");
    if (trouble) return { ok: false, trouble, broken: BROKEN[trouble], text: words(trouble, name) };
    const took = Math.max(0.1, this.tookMs / 1000).toFixed(1), at = where?.at === "server" ? name : null;
    return { ok: true, heard: this.heard, text: { en: `Heard you well · ${at ?? "this computer"} · ${took} s`, "zh-hans": `听得很清楚 · ${at ?? "这台电脑"} · ${took} 秒` } };
  }
}
