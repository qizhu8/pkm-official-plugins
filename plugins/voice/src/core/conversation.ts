/**
 * A spoken conversation, without sound: text that was heard comes in, sentences to say go out. It does not know where
 * the text is from (this page's microphone, the captions of a meeting) nor who makes the voice, so a Teams meeting can
 * use it as it is.
 *
 * What it never does: decide anything for the user, promise something (the few sentences of its own are fixed), or read
 * code, tables and addresses aloud.
 */
import { type Lang, languageOf, weigh } from "./language.js";
import { phrase } from "./phrases.js";
import { Sentences, type Spoken, withoutMachine } from "./text.js";

export type MindEvent =
  | { type: "text"; text: string }
  /** What came since the last `round` is replaced. */
  | { type: "again" }
  /** A part of the answer is complete; these tools run now. */
  | { type: "round"; tools: string[] }
  /** It waits for the user's click in PKM. */
  | { type: "waits" }
  | { type: "end"; outcome: "ok" | "stopped" | "failed" | "paused"; note?: string };
/** Who is called. */
export interface Mind {
  /** The user said this. The events of the answer; without any for a room, where others answer when they want (`incoming`). */
  ask(text: string, signal: AbortSignal): AsyncIterable<MindEvent>;
  /** The user talks over the answer. True: the rest of it is not needed and was stopped. */
  interrupted?(): void;
}
export interface Mouth {
  /** Say one sentence after the ones before; `line` is the text it belongs to. */
  say(id: string, text: string, line: string, lang: Lang): void;
  /** Stop at once and forget what was not said yet. */
  quiet(): void;
}
export interface Line { id: string; who: "you" | "pkm" | string; text: string; final: boolean; /** You spoke it (else you typed it). */ spoken?: boolean }
export type ConversationEvent =
  | { type: "line"; line: Line }
  | { type: "busy"; on: boolean; tools?: string[] }
  | { type: "needs-you" }
  | { type: "problem"; text: string; /** A word for it, when there is one. */ reason?: string };

const HOLD_MS = 2500, ENOUGH = 150, MOST = 6, WAIT_ROOM_MS = 180_000;
const FILLER = /^(?:嗯+|呃+|啊+|哦+|唔+|额+|诶+|えっと|えーと|あの|うーん|ええ|음+|어+|euh+|eh+|äh+|ähm+|э+|эм+|um+|uh+|hm+|mm+|mhm|uh-?huh|er+|ah+|oh+)$/i;
const STOP = /^(?:ストップ|止めて|やめて|止まって|그만|멈춰|중지|arrête|arrêtez|stoppe|para|pare|basta|alto|halt|stopp|aufhören|fermo|fermati|ferma|стоп|хватит|停|停下|停一下|别说了|不用说了|安静|好了好了|stop|stop it|be quiet|quiet|enough|shut up)$/i;
const bare = (text: string) => text.replace(/[\s。，！？、.!?,…]+/g, " ").trim();
/** Whether these words are (nearly) a piece of what PKM was saying: at least four of five letter pairs, and not only a word or two. */
export function echo(heard: string, saying: string): boolean {
  const letters = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""), a = letters(heard), b = letters(saying);
  if (a.length < (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(a) ? 5 : 12)) return false;
  let same = 0;
  for (let i = 0; i + 2 <= a.length; i++) if (b.includes(a.slice(i, i + 2))) same++;
  return same / (a.length - 1) >= 0.8 && b.includes(a.slice(0, 3));
}

interface Said { id: string; text: string; line: string; lang?: Lang; /** It was heard to its end. */ heard?: () => void }
export interface ConversationOptions { holdMs?: number; setTimer?: (work: () => void, ms: number) => { cancel(): void } }

export class Conversation {
  private turn = 0;
  private count = 0;
  private abort: AbortController | null = null;
  /** What the user speaks, for PKM's own sentences and as the context of short ones. */
  private lang: Lang = "en";
  /** Said or being said, in order, until the page says it was heard: what is left after a false alarm is said again. */
  private queue: Said[] = [];
  private cut: Said[] = [];
  private lastWho = "";
  private hold: { cancel(): void } | null = null;
  private ended = false;
  private readonly timer: NonNullable<ConversationOptions["setTimer"]>;
  readonly lines: Line[] = [];
  /** For the measurement: when things happened in the running turn. */
  readonly marks: { asked?: number; text?: number; sentence?: number } = {};

  constructor(private readonly mind: Mind, private readonly mouth: Mouth, private readonly emit: (event: ConversationEvent) => void, private readonly options: ConversationOptions = {}) {
    this.timer = options.setTimer ?? ((work, ms) => { const t = setTimeout(work, ms); return { cancel: () => clearTimeout(t) }; });
  }

  get busy(): boolean { return this.abort !== null; }
  get speaking(): boolean { return this.queue.length > 0; }

  /** Somebody began to talk: silence now. Whether it was words is known later (`heard`). */
  listenUp(): void {
    if (this.queue.length) { this.cut = this.queue; this.queue = []; }
    this.mouth.quiet();
  }
  /** These words were heard (or typed). Empty: it was only a noise. `heardIn`: the language, when the recognizer tells it. */
  heard(raw: string, spoken = true, heardIn?: Lang): void {
    const text = raw.trim(), words = bare(text);
    if (this.ended) return;
    if (spoken && (!words || FILLER.test(words))) return this.goOn();
    // PKM's own voice, heard through the microphone: it did not interrupt itself.
    if (spoken && this.cut.length && echo(words, this.cut.slice(0, 2).map(s => s.text).join(" "))) return this.goOn();
    const cut = this.cut.length > 0 || this.queue.length > 0;
    if (spoken && STOP.test(words) && (cut || this.busy)) { this.cut = []; this.silence(); this.mind.interrupted?.(); return; }
    this.cut = [];
    // Also when it only thinks: what is said now belongs to it ("… and tomorrow?").
    if (cut || this.busy) this.mind.interrupted?.();
    this.silence();
    this.lang = languageOf(text, heardIn ?? this.lang);
    this.show({ id: this.id("you"), who: "you", text, final: true, ...(spoken ? { spoken: true } : {}) });
    void this.answer(text);
  }
  /** A noise only: say the rest of what was interrupted. */
  private goOn() { const left = this.cut; this.cut = []; for (const s of left) this.speak(s.text, s.line, s.lang, s.heard); }
  /** What was heard is no message (`readback.ts`): the rest of what it cut off. */
  resume(): void { if (!this.ended) this.goOn(); }
  /** PKM itself says this, whole: not an answer, so nothing of it is left out. */
  tell(text: string, lang: Lang, heard?: () => void): void {
    if (this.ended || !text.trim()) return;
    this.cut = [];
    const line = this.id("told"), parts = text.match(/[^。！？.!?]+[。！？.!?]*[”"’)）]*\s*/g) ?? [text];
    this.show({ id: line, who: "pkm", text, final: true });
    parts.forEach((part, i) => this.speak(part.trim(), line, lang, i === parts.length - 1 ? heard : undefined));
  }
  /** Not a word more of the running answer; its text still arrives on the screen. */
  silence(): void { this.muted = this.turn; this.hold?.cancel(); this.hold = null; this.queue = []; this.mouth.quiet(); }
  private muted = -1;

  /** The page played this sentence to its end. */
  played(id: string): void { const at = this.queue.findIndex(s => s.id === id); if (at >= 0) for (const s of this.queue.splice(0, at + 1)) s.heard?.(); }

  /** Somebody else says something (a member of a room). */
  incoming(who: string, text: string, aloud = true): void {
    if (this.ended) return;
    const line = this.id("them");
    this.show({ id: line, who, text, final: true });
    if (!aloud) return;
    const sentences = new Sentences(), all = [...sentences.push(text.replace(/^(?:@\S+[\s,，:：]+)+/, "")), ...sentences.end()], lang = languageOf(text, this.lang);
    const budget = { said: 0, count: 0, rest: false };
    if (who !== this.lastWho && who !== "pkm") { const name = who.replace(/[^\p{L}\p{N} .'-]/gu, " ").trim(); if (name) this.speak(lang === "zh" ? `${name}说，` : lang === "en" ? `${name} says:` : `${name}.`, line); this.lastWho = who; }
    for (const s of all) this.say(s, line, budget);
    this.close(budget, line, lang);
  }

  end(): void { this.ended = true; this.turn++; this.abort?.abort(); this.abort = null; this.hold?.cancel(); this.queue = []; this.cut = []; this.mouth.quiet(); }

  private id(kind: string) { return `${kind}-${++this.count}`; }
  private show(line: Line) {
    if (line.who !== "you") line = { ...line, text: withoutMachine(line.text) };
    const at = this.lines.findIndex(l => l.id === line.id);
    if (at >= 0) this.lines[at] = line; else this.lines.push(line);
    if (this.lines.length > 400) this.lines.shift();
    this.emit({ type: "line", line });
  }
  private speak(text: string, line: string, lang?: Lang, heard?: () => void) { const id = this.id("s"); this.queue.push({ id, text, line, ...(lang ? { lang } : {}), ...(heard ? { heard } : {}) }); this.mouth.say(id, text, line, lang ?? this.lang); }

  /** Two or three sentences are said; the rest is for the eyes. */
  private say(s: Spoken, line: string, budget: { said: number; count: number; rest: boolean }): boolean {
    if (s.skipped) budget.rest = true;
    if (!s.text) return false;
    if (budget.said >= ENOUGH || budget.count >= MOST) { budget.rest = true; return false; }
    budget.said += weigh(s.text); budget.count++;
    this.speak(s.text, line);
    return true;
  }
  private close(budget: { count: number; rest: boolean }, line: string, lang: Lang) { if (budget.rest) this.speak(phrase("rest", lang), line); budget.rest = false; }

  private async answer(text: string): Promise<void> {
    this.abort?.abort();
    const turn = ++this.turn, abort = this.abort = new AbortController(), lang = this.lang, now = () => performance.now();
    const line: Line = { id: this.id("pkm"), who: "pkm", text: "", final: false };
    const quiet = () => this.muted === turn || turn !== this.turn;
    let sentences = new Sentences(), from = 0, spokeAny = false, told = false;
    let budget = { said: 0, count: 0, rest: false };
    const said = new Set<string>();
    this.marks.asked = now(); this.marks.text = this.marks.sentence = undefined;
    this.emit({ type: "busy", on: true });
    this.lastWho = "";
    // One short sentence, once, when it takes long. It says nothing about the answer.
    this.hold = this.timer(() => { this.hold = null; if (!quiet() && !spokeAny) this.speak(phrase("hold", lang), line.id); }, this.options.holdMs ?? HOLD_MS);
    const speak = (list: Spoken[]) => {
      for (const s of list) {
        if (quiet() || said.has(s.text) && s.text) continue;
        if (this.say(s, line.id, budget)) { said.add(s.text); spokeAny = true; this.marks.sentence ??= now(); this.hold?.cancel(); this.hold = null; }
      }
    };
    let outcome = "ok", note = "", reason: string | undefined, answered = false;
    try {
      for await (const e of this.mind.ask(text, abort.signal)) {
        if (turn !== this.turn) return;
        answered = true;
        if (e.type === "text") { this.marks.text ??= now(); line.text += e.text; this.show({ ...line }); speak(sentences.push(e.text)); }
        else if (e.type === "again") { line.text = line.text.slice(0, from); sentences = new Sentences(); this.show({ ...line }); }
        else if (e.type === "round") {
          speak(sentences.end());
          sentences = new Sentences();
          if (line.text && !line.text.endsWith("\n")) line.text += "\n\n";
          from = line.text.length;
          // What was said before the tools is not the answer: the answer has its own two or three sentences.
          if (e.tools.length) budget = { said: 0, count: 0, rest: false };
          this.emit({ type: "busy", on: true, tools: e.tools });
        } else if (e.type === "waits") { if (!told) { told = true; this.hold?.cancel(); this.hold = null; this.emit({ type: "needs-you" }); if (!quiet()) this.speak(phrase("waits", lang), line.id); } }
        else { outcome = e.outcome; note = e.note ?? ""; }
      }
    } catch (error) { if (turn !== this.turn || abort.signal.aborted) return; outcome = "failed"; note = (error as Error).message; reason = (error as { reason?: string }).reason; answered = true; }
    if (turn !== this.turn) return;
    this.hold?.cancel(); this.hold = null;
    if (answered) {
      speak(sentences.end());
      if (outcome === "failed" || outcome === "paused") { this.emit({ type: "problem", text: note, ...(reason ? { reason } : {}) }); if (!quiet()) this.speak(phrase("failed", lang), line.id); }
      else if (!quiet()) this.close(budget, line.id, lang);
      line.text = line.text.trim(); line.final = true;
      if (line.text) this.show(line);
      this.abort = null;
      this.emit({ type: "busy", on: false });
      return;
    }
    // A room: the others answer when they are ready; until the first does, this is "thinking".
    this.abort = null;
    const wait = this.timer(() => { if (turn === this.turn) this.emit({ type: "busy", on: false }); }, WAIT_ROOM_MS);
    this.roomWait?.cancel(); this.roomWait = wait;
  }
  private roomWait: { cancel(): void } | null = null;
  /** What was asked for waits for the user's click, somewhere else than in the answer (a room member's message). */
  needsClick(): void { if (this.ended || !this.roomWait) return; this.emit({ type: "needs-you" }); if (this.muted !== this.turn) this.speak(phrase("waits", this.lang), "waits"); }
  /** The one who was asked has answered. */
  answered(): void { this.roomWait?.cancel(); this.roomWait = null; if (!this.busy) this.emit({ type: "busy", on: false }); }
}
