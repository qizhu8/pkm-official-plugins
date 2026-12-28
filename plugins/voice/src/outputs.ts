/**
 * Where the sound comes out. Three ways, all behind the same interface:
 *
 * - `here`: this computer itself, without any window. The main way when PKM runs on the user's own Windows or macOS.
 * - `machine`: PKM on this server hands the words to PKM on the user's computer (Portal, only machines marked Mine),
 *   which says them there. The main way for a server: no window is needed.
 * - `window`: a PKM tab in VS Code or the browser. It is on the user's computer also when PKM is not.
 *
 * Never twice: an output that answers anything but `not-here` ends the search (`announcer.ts`), and a window has to ask
 * for the words by an id that is given out once.
 */
import type { PluginContext } from "@pkm/sdk";
import type { Ended, Output, Speech } from "./core/announcer.js";
import type { Player } from "./voices.js";
import { langFor } from "./voices.js";
import { louder, msOf, type Pcm } from "./wav.js";

type Control = Parameters<Output["play"]>[1];
export interface Speaking { speak(text: string): Promise<Pcm>; volume(): number }

export class Here implements Output {
  readonly id = "here";
  constructor(private readonly player: Player, private readonly voice: Speaking, private readonly firstSound: (ms: number) => void = () => undefined) {}
  async play(speech: Speech, { signal, at, paused }: Control): Promise<Ended> {
    const began = performance.now(), sounds = new Map<number, Promise<Pcm>>();
    // The next sentence is made while this one is played.
    const make = (i: number) => { let p = sounds.get(i); if (!p && i < speech.sentences.length) { p = this.voice.speak(speech.sentences[i]); p.catch(() => undefined); sounds.set(i, p); } return p; };
    let heard = false;
    for (let i = 0; i < speech.sentences.length; i++) {
      let sound: Pcm;
      try { sound = (await make(i))!; } catch (error) { if (!heard) throw error; return "unknown"; }
      sounds.delete(i - 1);
      void make(i + 1);
      for (;;) {
        if (paused()) await paused();
        if (signal.aborted) return "stopped";
        at(i);
        // Pause stops the sentence; it starts again from its beginning.
        const part = new AbortController(), stop = () => part.abort(), poll = setInterval(() => { if (paused()) part.abort(); }, 100);
        signal.addEventListener("abort", stop, { once: true });
        try {
          const playing = this.player.play(louder(sound, this.voice.volume()), part.signal);
          if (!heard) { this.firstSound(performance.now() - began); }
          await playing;
          heard = true;
          break;
        } catch (error) {
          if (signal.aborted) return "stopped";
          if (part.signal.aborted) { heard = true; continue; }
          if (!heard) throw error;
          return "unknown";
        } finally { clearInterval(poll); signal.removeEventListener("abort", stop); }
      }
    }
    return "done";
  }
}

/** What a window can do: `audio`: play sound (the user has clicked in it once); `langs`: the languages of its computer's own voices. */
export interface WindowCan { audio: boolean; langs: string[] }
export interface Piece { index: number; text: string; lang: string; speed: number; volume: number; wav?: string; last: boolean }
interface Offer { speech: Speech; taken: string | null; can: WindowCan | null; refused: number; wake(): void; index: number; ended: Ended | null; heard: boolean; seen: number; paused: () => boolean; onAt(i: number): void }

export class Windows implements Output {
  readonly id = "window";
  private offer: Offer | null = null;
  /** The last time a window was there but could not speak: it needs one click. */
  needsClick = false;
  constructor(private readonly publish: (topic: string, payload: object) => void, private readonly voice: { local(): boolean; wav(text: string): Promise<string>; speed(): number; volume(): number }, private readonly times = { take: 1500, start: 12_000, silent: 60_000 }, private readonly firstSound: (ms: number) => void = () => undefined) {}

  async play(speech: Speech, { signal, at, paused }: Control): Promise<Ended> {
    const began = performance.now();
    let wake = () => {};
    const o: Offer = this.offer = { speech, taken: null, can: null, refused: 0, wake: () => wake(), index: -1, ended: null, heard: false, seen: performance.now(), paused: () => !!paused(), onAt: at };
    const until = (ms: number) => new Promise<void>(resolve => { const t = setTimeout(resolve, ms); wake = () => { clearTimeout(t); resolve(); }; });
    const stop = () => { this.publish("voice.window", { id: speech.id, op: "stop" }); o.ended ??= "stopped"; wake(); };
    signal.addEventListener("abort", stop, { once: true });
    try {
      this.publish("voice.window", { id: speech.id, op: "offer", ...(speech.window ? { window: speech.window } : {}) });
      for (const end = began + this.times.take; !o.taken && !o.ended && performance.now() < end;) await until(end - performance.now());
      if (o.ended) return o.ended;
      if (!o.taken) { this.needsClick = o.refused > 0; return "not-here"; }
      this.needsClick = false;
      let wasPaused = false, told = false;
      for (;;) {
        await until(400);
        if (o.ended) return o.ended;
        if (!!paused() !== wasPaused) { wasPaused = !wasPaused; this.publish("voice.window", { id: speech.id, op: wasPaused ? "pause" : "resume" }); }
        if (o.heard && !told) { told = true; this.firstSound(performance.now() - began); }
        if (wasPaused) { o.seen = performance.now(); continue; }
        const quiet = performance.now() - o.seen;
        // It took the words and made no sound: another way may try. Once something was heard, nobody repeats it.
        if (!o.heard && quiet > this.times.start) return "not-here";
        if (o.heard && quiet > this.times.silent) return "unknown";
      }
    } finally { signal.removeEventListener("abort", stop); if (this.offer === o) this.offer = null; if (!o.ended) this.publish("voice.window", { id: speech.id, op: "stop" }); }
  }

  /** A window asks for the words. The first one that can say them gets them; no other ever does. */
  take(id: string, window: string, can: WindowCan): { taken: boolean; why?: "gone" | "click" | "no-voice" } {
    const o = this.offer;
    if (!o || o.speech.id !== id || o.ended || o.taken) return { taken: false, why: "gone" };
    const lang = langFor(o.speech.sentences.join(" ")), own = can.langs.some(l => l.toLowerCase().startsWith(lang));
    if (!(this.voice.local() && can.audio) && !own) {
      if (this.voice.local() && !can.audio) { o.refused++; return { taken: false, why: "click" }; }
      return { taken: false, why: "no-voice" };
    }
    o.taken = window; o.can = can; o.seen = performance.now(); o.wake();
    return { taken: true };
  }
  async piece(id: string, window: string, index: number): Promise<Piece | null> {
    const o = this.offer;
    if (!o || o.speech.id !== id || o.taken !== window || o.ended || !(index >= 0 && index < o.speech.sentences.length)) return null;
    const text = o.speech.sentences[index], sound = this.voice.local() && o.can!.audio;
    const wav = sound ? await this.voice.wav(text) : undefined;
    return { index, text, lang: langFor(text), speed: this.voice.speed(), volume: this.voice.volume(), ...(wav ? { wav } : {}), last: index === o.speech.sentences.length - 1 };
  }
  report(id: string, window: string, state: "started" | "done" | "failed", index: number): void {
    const o = this.offer;
    if (!o || o.speech.id !== id || o.taken !== window || o.ended) return;
    o.seen = performance.now();
    if (state === "started") { o.heard = true; o.index = index; o.onAt(index); }
    else if (state === "failed") o.ended = o.heard ? "unknown" : "not-here";
    else if (index >= o.speech.sentences.length - 1) o.ended = "done";
    o.wake();
  }
}

export interface Machine { hostId: string; alias: string; os?: string; online: boolean }
export async function machines(ctx: PluginContext): Promise<Machine[]> {
  try {
    const [{ self, nodes }, trust] = await Promise.all([
      ctx.call<{ self?: { hostId?: string }; nodes: Array<{ hostId?: string; identity?: { hostId: string; alias: string; os?: string }; alias?: string; os?: string; presence?: string }> }>("pkm.portal", "nodes.list", {}, { deadlineMs: 5000 }),
      ctx.call<{ peerTrust: Record<string, { ownership: string }> }>("pkm.portal", "trust.list", {}, { deadlineMs: 5000 })]);
    return nodes.flatMap(n => { const hostId = n.identity?.hostId ?? n.hostId; return hostId && hostId !== self?.hostId && trust.peerTrust[hostId]?.ownership === "mine" ? [{ hostId, alias: n.identity?.alias ?? n.alias ?? hostId, os: n.identity?.os ?? n.os, online: n.presence === "online" }] : []; });
  } catch { return []; }
}
export type PeerAnswer = { state: "taken" | "off" | "silent" | "quiet" | "no-voice" | "known" };
export class OtherMachine implements Output {
  readonly id: string;
  constructor(private readonly ctx: PluginContext, private readonly machine: Machine) { this.id = `machine:${machine.alias}`; }
  private async call(args: Record<string, unknown>): Promise<PeerAnswer> {
    const r = await this.ctx.call<{ result: { content?: Array<{ text?: string }> } }>("pkm.portal", "plugin.call", { node: this.machine.hostId, tool: "voice_say", arguments: args, waitMs: 8000 }, { deadlineMs: 12_000 });
    return JSON.parse(r.result?.content?.[0]?.text ?? "{}");
  }
  async play(speech: Speech, { signal }: Control): Promise<Ended> {
    let answer: PeerAnswer;
    try { answer = await this.call({ op: "say", id: speech.id, sentences: speech.sentences, lang: speech.lang, kind: speech.kind, keys: speech.keys, ...(speech.title ? { title: speech.title } : {}) }); }
    // No answer in time: it may be speaking right now. Better silence than twice.
    catch (error) { return (error as { outcome?: string }).outcome === "dispatched-unresolved" ? "unknown" : "not-here"; }
    if (answer.state === "off" || answer.state === "no-voice") return "not-here";
    // Quiet hours and Silence of that computer count: the user is there.
    if (answer.state !== "taken") return "done";
    if (signal.aborted) { void this.call({ op: "stop", id: speech.id }).catch(() => undefined); return "stopped"; }
    // That machine has its own line; about as long as it speaks, Stop here reaches it.
    const ms = speech.sentences.reduce((n, s) => n + 600 + (langFor(s) === "zh" ? s.length * 230 : s.length * 70), 0);
    return new Promise(resolve => {
      const end = (e: Ended) => { clearTimeout(t); signal.removeEventListener("abort", stop); resolve(e); };
      const stop = () => { void this.call({ op: "stop", id: speech.id }).catch(() => undefined); end("stopped"); };
      const t = setTimeout(() => end("done"), Math.min(ms, 30 * 60_000));
      signal.addEventListener("abort", stop, { once: true });
    });
  }
}
export { msOf };
