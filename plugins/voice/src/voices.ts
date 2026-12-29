/**
 * The voices. The system's own (Windows, macOS) needs no download and speaks the languages installed there; the local ones
 * are downloaded. All give plain sound; where it is played is another question (`outputs.ts`).
 *
 * One sentence has one voice, chosen by its language (`core/language.ts`). A sentence with any Chinese gets the Chinese
 * voice, which reads English words well enough; an English voice cannot read Chinese at all, and changing the voice inside
 * a sentence sounds like two people.
 */
import { runProcess, spawnProcess } from "@pkm/sdk/process";
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { codeOf, type Lang, languageName, speaksLanguage } from "./core/language.js";
import type { Engine } from "./engine/client.js";
import type { Model } from "./parts.js";
import { Leveler } from "./level.js";
import { idOf, type Speaker, speakerOf, speakersOf } from "./speakers.js";
import { fromWav, msOf, toWav, type Pcm } from "./wav.js";

export interface VoiceInfo { id: string; name: string; langs: string[]; kind: "system" | "local"; /** What it sounds like, in a few words; not known for every voice of a computer. */ sounds?: { en: string; "zh-hans": string } }
export interface Voice { readonly kind: "system" | "local"; voices(): Promise<VoiceInfo[]>; speak(text: string, options: { speed: number; lang: Lang; voice?: string }): Promise<Pcm>; stop(): void | Promise<void> }
/** Plays sound on this computer, without any window. */
export interface Player { play(sound: Pcm, signal: AbortSignal): Promise<void>; /** Is a microphone in use? null: the system does not tell. */ micInUse(): Promise<boolean | null> }

/** What each voice gives is brought to the same loudness here, so everything behind it (loudspeaker, PKM window, call page, other plugins) has it. */
export const leveler = new Leveler();
/** Which of these voices reads a sentence in this language. */
export function pick(voices: VoiceInfo[], lang: Lang, wanted?: string): VoiceInfo | null {
  const named = wanted ? voices.find(v => v.id === wanted) : undefined;
  if (named && speaksLanguage(named.langs, lang)) return named;
  const fit = (n: number) => voices.filter(v => speaksLanguage(v.langs, lang) === n), best = fit(2).length ? fit(2) : fit(1);
  return best.find(v => v.langs.some(l => /^(?:zh[-_]CN|zh[-_]Hans.*|en[-_]US|fr[-_]FR|es[-_]ES|de[-_]DE|pt[-_]BR)$/i.test(l))) ?? best[0] ?? null;
}
export class NoVoice extends Error { constructor(readonly lang: Lang) { super(`There is no voice for ${languageName(lang)} here.`); } }

/** Windows: one PowerShell for the voice, the player and the question about the microphone; it ends after a minute without use. */
export class WindowsHost implements Voice, Player {
  readonly kind = "system" as const;
  private child: ChildProcess | null = null;
  private next = 1;
  private readonly waiting = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
  private idle: NodeJS.Timeout | null = null;
  private list: VoiceInfo[] | null = null;
  constructor(private readonly script: string, private readonly command?: [string, string[]]) {}
  private start(): ChildProcess {
    if (this.child) return this.child;
    const [exe, args] = this.command ?? [`${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
      // Read and run, instead of -File: this also works where scripts from files are switched off. `-InputFormat None`: else PowerShell itself eats what is written to it.
      ["-NoProfile", "-NonInteractive", "-InputFormat", "None", "-Command", `& ([scriptblock]::Create([IO.File]::ReadAllText('${this.script.replace(/'/g, "''")}')))`]];
    const child = this.child = spawnProcess(exe, args, { stdio: ["pipe", "pipe", "pipe"] });
    let rest = "", errors = "";
    child.stdout!.setEncoding("utf8").on("data", (d: string) => {
      const lines = (rest + d).split("\n");
      rest = lines.pop()!;
      for (const line of lines) { let m: any; try { m = JSON.parse(line); } catch { continue; } const w = this.waiting.get(m.n); if (!w) continue; this.waiting.delete(m.n); m.error ? w.reject(new Error(m.error)) : w.resolve(m); }
    });
    child.stderr!.on("data", (d: Buffer) => { errors = (errors + d).slice(-400); });
    child.stdin!.on("error", () => undefined);
    const gone = (why: string) => { if (this.child !== child) return; this.child = null; for (const w of this.waiting.values()) w.reject(new Error(`The Windows voice stopped: ${why}`)); this.waiting.clear(); };
    child.on("error", e => gone(e.message));
    child.on("exit", code => gone(errors.trim().split("\n").pop() || `code ${code}`));
    return child;
  }
  private ask(op: string, more: object = {}, ms = 20_000): Promise<any> {
    const n = this.next++, child = this.start();
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), 60_000);
    this.idle.unref?.();
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.waiting.delete(n); reject(new Error("The Windows voice does not answer.")); }, ms);
      const end = <T>(f: (v: T) => void) => (v: T) => { clearTimeout(t); f(v); };
      this.waiting.set(n, { resolve: end(resolve), reject: end(reject) });
      // ASCII only: the console's code page never touches the text.
      child.stdin!.write(`${JSON.stringify({ n, op, ...more }).replace(/[\u007f-\uffff]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`);
    });
  }
  async voices() { return this.list ??= ((await this.ask("voices")).voices as Array<{ id: string; name: string; lang: string; gender?: string }>).map((v): VoiceInfo => ({ id: v.id, name: v.name, langs: [v.lang], kind: "system", ...(/^male$/i.test(v.gender ?? "") ? { sounds: { en: "male", "zh-hans": "男声" } } : /^female$/i.test(v.gender ?? "") ? { sounds: { en: "female", "zh-hans": "女声" } } : {}) })); }
  async speak(text: string, { speed, lang, voice }: { speed: number; lang: Lang; voice?: string }) {
    const v = pick(await this.voices(), lang, voice);
    if (!v) throw new NoVoice(lang);
    return { ...leveler.level(v.id, fromWav(Buffer.from((await this.ask("speak", { text, voice: v.id, rate: speed })).wav, "base64"))), voice: v.id };
  }
  async play(sound: Pcm, signal: AbortSignal) {
    signal.throwIfAborted();
    await this.ask("play", { wav: toWav(sound).toString("base64") });
    await wait(msOf(sound) + 60, signal, () => { this.ask("hush").catch(() => undefined); });
  }
  async micInUse() { try { return (await this.ask("mic", {}, 6000)).used ?? null; } catch { return null; } }
  stop() { if (this.idle) clearTimeout(this.idle); const c = this.child; this.child = null; for (const w of this.waiting.values()) w.reject(new Error("stopped")); this.waiting.clear(); c?.stdin?.end(); const t = setTimeout(() => c?.kill(), 1500); t.unref?.(); }
}
function wait(ms: number, signal: AbortSignal, stopped: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const no = () => { clearTimeout(t); stopped(); reject(signal.reason ?? new Error("stopped")); };
    const t = setTimeout(() => { signal.removeEventListener("abort", no); resolve(); }, ms);
    signal.addEventListener("abort", no, { once: true });
  });
}

/** macOS: `say` and `afplay`. The player needs a file: private, and gone right after. */
export class MacHost implements Voice, Player {
  readonly kind = "system" as const;
  private list: VoiceInfo[] | null = null;
  constructor(private readonly folder: string) { try { fs.rmSync(folder, { recursive: true, force: true }); } catch { /* next time */ } }
  async voices() {
    if (this.list) return this.list;
    const r = await runProcess("/usr/bin/say", ["-v", "?"], { timeoutMs: 10_000 });
    return this.list = r.stdout.toString("utf8").split("\n").flatMap(line => { const m = /^(.+?)\s+([a-z]{2,3}[_-][A-Za-z0-9]+)\s+#/.exec(line); return m ? [{ id: m[1], name: m[1], langs: [m[2].replace("_", "-")], kind: "system" as const }] : []; });
  }
  private async file<T>(work: (file: string) => Promise<T>): Promise<T> {
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    const file = path.join(this.folder, `${randomUUID()}.wav`);
    try { return await work(file); } finally { fs.rmSync(file, { force: true }); }
  }
  async speak(text: string, { speed, lang, voice }: { speed: number; lang: Lang; voice?: string }) {
    const v = pick(await this.voices(), lang, voice);
    if (!v) throw new NoVoice(lang);
    return this.file(async file => {
      const r = await runProcess("/usr/bin/say", ["-v", v.id, "-r", String(Math.round(180 * speed)), "-o", file, "--file-format=WAVE", "--data-format=LEI16@22050", "--", text], { timeoutMs: 30_000 });
      if (r.code !== 0) throw new Error(`say: ${r.stderr.trim().slice(0, 200)}`);
      return { ...leveler.level(v.id, fromWav(fs.readFileSync(file))), voice: v.id };
    });
  }
  async play(sound: Pcm, signal: AbortSignal) {
    await this.file(async file => { fs.writeFileSync(file, toWav(sound), { mode: 0o600 }); await runProcess("/usr/bin/afplay", [file], { timeoutMs: msOf(sound) + 10_000, signal }); });
    signal.throwIfAborted();
  }
  async micInUse() { return null; }
  stop() { /* no process stays */ }
}

/** A downloaded voice in a process of its own. */
export class LocalVoice implements Voice {
  readonly kind = "local" as const;
  readonly speakers: readonly Speaker[];
  constructor(readonly model: Model, readonly engine: Engine, private readonly speaker: () => string | undefined = () => undefined) { this.speakers = speakersOf(model.id); }
  /** The named one, else the one the user chose. */
  chosen(id?: string): Speaker { return this.speakers.find(s => s.id === id) ?? this.speakers.find(s => s.id === this.speaker()) ?? this.speakers[0]; }
  async voices() { return this.speakers.map((s): VoiceInfo => ({ id: idOf(s), name: s.name, langs: this.model.languages, kind: "local", sounds: s.sounds })); }
  /** The language it is told to read: a near one when it does not know this one. */
  private lang(lang: Lang) { return this.model.languages.find(l => l === lang) ?? this.model.languages.find(l => speaksLanguage([l], lang)) ?? lang; }
  /** In parts, as they are made: the first is heard while the next is made. `hush(group)` stops it. */
  stream(text: string, group: string, { speed, lang, voice }: { speed: number; lang: Lang; voice?: string }, on: (pcm: Buffer, rate: number) => void) { const who = this.chosen(speakerOf(voice)?.id); return this.engine.say(text, { group, speed, lang: this.lang(lang), who, on: s => on(this.level(s, lang, who).pcm, s.rate) }); }
  private level(sound: Pcm, lang: Lang, who: Speaker) { return leveler.level(`${idOf(who)} ${this.lang(lang)}`, sound); }
  async speak(text: string, { speed, lang, voice }: { speed: number; lang: Lang; voice?: string }) {
    const who = this.chosen(speakerOf(voice)?.id), parts: Buffer[] = [];
    let rate = 16_000;
    await this.engine.say(text, { speed, lang: this.lang(lang), who, on: s => { parts.push(this.level(s, lang, who).pcm); rate = s.rate; } });
    return { pcm: Buffer.concat(parts), rate, voice: idOf(who) };
  }
  stop() { return this.engine.stop(); }
}
export { codeOf };
