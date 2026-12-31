/**
 * This computer has the graphics card: it reads and speaks for PKM on his other computers. Only for machines marked Mine on both
 * sides (Portal checks that and says who asks), only what is set up here. Nothing is kept.
 */
import type { Lang } from "../core/language.js";
import { Terms } from "../core/terms.js";
import { encode } from "../engine/frames.js";
import type { Read } from "../engine/listen.js";
import { readAgain, readShort } from "../hearing.js";
import type { CardEar } from "../natural/ear.js";
import { type Coder, fromAdpcm, toAdpcm } from "../natural/shape.js";
import type { Tidy } from "../natural/tidy.js";
import type { Left } from "../natural/voice.js";
import { type Box, Owner } from "./seal.js";

/** What one message carries at most: Portal takes 256 KB, and sealed and written as text it grows by a third. */
export const PIECE = 120_000;
/** So long an answer waits for sound that is still being made. */
export const POLL_MS = 1500;
const MOST_PARTS = 12, KEPT_MS = 20_000, SPOKEN_MS = 60_000, MOST_SAYING = 8;
export interface Can { ear: boolean; tidy: boolean; voice: { name: string; languages: readonly string[] } | null; /** It has a card, whatever is set up. */ card: boolean }
export interface Lender {
  allowed(): boolean; can(): Promise<Can>; better(): CardEar | null; tidy(): Tidy | null; wakeVoice(): void; /** He talks there: the programs stay for a minute more. */ awake(): void; asleep(): void;
  /** A sentence with the natural voice; `null`: all of it was said. `patient`: nobody waits for its first sound. */
  speak(text: string, how: { lang: Lang; speed: number; patient: boolean }, group: string, on: (pcm: Buffer, rate: number) => void): Promise<Left | null>; hush(group: string): void;
}
interface Saying { pieces: Array<{ pcm: Buffer; rate: number }>; odd: Buffer; coder: Coder; over: boolean; left: Left | null; wake(): void; at: number }

export function parse(all: Buffer): { m: any; bytes: Buffer } { const json = all.readUInt32LE(4); return { m: JSON.parse(all.subarray(8, 8 + json).toString("utf8")), bytes: all.subarray(8 + json) }; }

export class Lend {
  private readonly owner: Owner;
  private readonly parts = new Map<string, { at: number; list: Buffer[] }>();
  private readonly said = new Map<string, Saying>();
  constructor(dir: string, private readonly with_: Lender) { this.owner = new Owner(dir); }

  async answer(peer: string, p: Record<string, unknown>): Promise<object> {
    if (!this.with_.allowed()) return { state: "off" };
    if (p.op === "look") return { state: "ok", key: this.owner.public, can: await this.with_.can() };
    if (p.op !== "do" || typeof p.asker !== "string" || typeof p.iv !== "string" || typeof p.box !== "string") return { state: "refused" };
    let line, m, bytes;
    try { line = this.owner.line(p.asker); ({ m, bytes } = parse(line.open({ iv: p.iv, box: p.box } satisfies Box))); } catch { return { state: "refused" }; }
    const { head, body } = await this.act(peer, m, bytes);
    return { state: "ok", ...line.seal(encode({ ...head, re: m.q }, body)) };
  }
  private async act(peer: string, m: any, bytes: Buffer): Promise<{ head: object; body?: Buffer }> {
    const id = `${peer}:${String(m.id ?? "").slice(0, 60)}`, now = Date.now(), w = this.with_;
    for (const [k, v] of this.parts) if (now - v.at > KEPT_MS) this.parts.delete(k);
    for (const [k, v] of this.said) if (now - v.at > SPOKEN_MS) { w.hush(k); this.said.delete(k); }
    switch (m.op) {
      case "over": w.asleep(); return { head: {} };
      case "wake": w.awake(); w.better()?.start(); w.tidy()?.start(); if (m.voice === true) w.wakeVoice(); return { head: { can: await w.can(), left: w.better()?.engine?.left } };
      case "hear": {
        const part = Number(m.part), of = Number(m.of);
        if (!(Number.isInteger(part) && of >= 1 && of <= MOST_PARTS && part >= 0 && part < of)) return { head: {} };
        const have = this.parts.get(id) ?? { at: now, list: [] };
        have.list[part] = Buffer.from(bytes); have.at = now; this.parts.set(id, have);
        if (Object.keys(have.list).length < of) return { head: {} };
        this.parts.delete(id);
        const f = m.first ?? {}, first: Read = { text: String(f.text ?? "").slice(0, 4000), ...(typeof f.lang === "string" ? { lang: f.lang } : {}), ...(typeof f.sure === "number" ? { sure: f.sure } : {}) };
        const names = Array.isArray(m.names) ? m.names.filter((n: unknown): n is string => typeof n === "string").slice(0, 200) : [];
        const pcm = fromAdpcm(Buffer.concat(have.list)), wait = Math.min(5000, Math.max(200, Number(m.wait) || 1500));
        return { head: { read: m.answer === true ? await readShort(w.better(), pcm, first, wait) : await readAgain(w.better(), w.tidy(), pcm, first, new Terms(names), String(m.wishes ?? "").slice(0, 1500), wait) } };
      }
      case "say": {
        const text = String(m.text ?? "").slice(0, 600), s: Saying = { pieces: [], odd: Buffer.alloc(0), coder: { value: 0, index: 0 }, over: false, left: null, wake: () => undefined, at: now };
        if (this.said.size >= MOST_SAYING || !text.trim()) return { head: { over: true, left: { text, why: "busy" } } };
        this.said.set(id, s);
        void w.speak(text, { lang: /^[a-z]{2,3}$/.test(m.lang) ? m.lang : "en", speed: Math.min(2, Math.max(0.6, Number(m.speed) || 1)), patient: m.patient === true }, id, (pcm, rate) => { s.pieces.push({ pcm, rate }); s.wake(); })
          .catch((): Left => ({ text, why: "failed" })).then(left => { s.left = left; s.over = true; s.wake(); });
        return this.more(id, s);
      }
      case "more": { const s = this.said.get(id); return s ? this.more(id, s) : { head: { over: true, left: null } }; }
      case "hush": w.hush(id); this.said.delete(id); return { head: {} };
    }
    return { head: {} };
  }
  /** The sound there is now; waits a little when there is none yet. */
  private async more(id: string, s: Saying): Promise<{ head: object; body?: Buffer }> {
    s.at = Date.now();
    if (!s.pieces.length && !s.over) await new Promise<void>(resolve => { const t = setTimeout(resolve, POLL_MS); s.wake = () => { clearTimeout(t); resolve(); }; });
    const rate = s.pieces[0]?.rate ?? 24_000, take = [s.odd];
    for (let size = 0; s.pieces.length && s.pieces[0].rate === rate && size + s.pieces[0].pcm.length <= PIECE * 4 || s.pieces.length && !size; size += take.at(-1)!.length) take.push(s.pieces.shift()!.pcm);
    const pcm = Buffer.concat(take), whole = pcm.length & ~3, over = s.over && !s.pieces.length;
    s.odd = pcm.subarray(whole);
    if (over) this.said.delete(id);
    return { head: { rate, over, left: over ? s.left : null }, body: toAdpcm(pcm.subarray(0, whole), s.coder) };
  }
}
