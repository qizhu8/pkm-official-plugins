/**
 * Audio for agents (only with an `audio` grant; a red indicator shows in the window while recording).
 *
 * Output capture: the tab's own audio, taken with "share this tab" (`getDisplayMedia({ preferCurrentTab })`, accepted
 * automatically only in windows started with agent audio: `--auto-accept-this-tab-capture`). `wav` records PCM through Web Audio; `webm` records Opus with MediaRecorder. Chunks are pulled
 * every second into `recordings/<id>.*` in the plugin's data; a recording is listed for the user and deleted after
 * the retention period.
 *
 * Input injection: windows started with agent microphone use Chromium's fake capture device fed from a WAV file
 * (`--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<file>%noloop`). `inject` replaces that file;
 * the page hears it the next time it opens the microphone.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { asPkm } from "./acting.js";
import type { Cdp } from "./cdp.js";

export interface RecordingMeta { id: string; identityId: string; windowId: string; url: string; format: "wav" | "webm"; startedAt: number; stoppedAt?: number;
  bytes: number; sampleRate?: number; by: string }

/** WAV header for 16-bit PCM. */
export function wavHeader(dataBytes: number, sampleRate: number, channels = 1): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + dataBytes, 4); h.write("WAVE", 8);
  h.write("fmt ", 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24); h.writeUInt32LE(sampleRate * channels * 2, 28); h.writeUInt16LE(channels * 2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(dataBytes, 40);
  return h;
}

/** A sine tone as 16-bit mono WAV (tests and the "test microphone" button). */
export function toneWav(frequency: number, seconds: number, sampleRate = 48_000, amplitude = 0.5): Buffer {
  const n = Math.round(seconds * sampleRate);
  const pcm = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round(Math.sin(2 * Math.PI * frequency * i / sampleRate) * amplitude * 32767), i * 2);
  return Buffer.concat([wavHeader(pcm.length, sampleRate), pcm]);
}

/** Parse a PCM WAV; throws unless it is 8/16-bit integer PCM (what Chromium's fake capture device reads). */
export function parseWav(bytes: Buffer): { sampleRate: number; channels: number; bits: number; data: Buffer } {
  if (bytes.length < 44 || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE") throw new Error("not a WAV file (RIFF/WAVE)");
  let p = 12, fmt: { format: number; channels: number; sampleRate: number; bits: number } | null = null;
  while (p + 8 <= bytes.length) {
    const id = bytes.toString("ascii", p, p + 4), size = bytes.readUInt32LE(p + 4);
    if (id === "fmt ") fmt = { format: bytes.readUInt16LE(p + 8), channels: bytes.readUInt16LE(p + 10), sampleRate: bytes.readUInt32LE(p + 12), bits: bytes.readUInt16LE(p + 22) };
    if (id === "data") {
      if (!fmt) throw new Error("WAV data before its format");
      if (fmt.format !== 1 || ![8, 16].includes(fmt.bits)) throw new Error("only 8- or 16-bit integer PCM WAV can feed the microphone");
      return { sampleRate: fmt.sampleRate, channels: fmt.channels, bits: fmt.bits, data: bytes.subarray(p + 8, Math.min(bytes.length, p + 8 + size)) };
    }
    p += 8 + size + (size & 1);
  }
  throw new Error("WAV without data");
}

/** Strength of `frequency` in 16-bit mono PCM (Goertzel), normalized 0..1. */
export function toneStrength(pcm: Buffer, sampleRate: number, frequency: number): number {
  const n = Math.floor(pcm.length / 2);
  if (!n) return 0;
  const k = 2 * Math.cos(2 * Math.PI * frequency / sampleRate);
  let s1 = 0, s2 = 0, energy = 0;
  for (let i = 0; i < n; i++) {
    const x = pcm.readInt16LE(i * 2) / 32768;
    energy += x * x;
    const s = x + k * s1 - s2;
    s2 = s1; s1 = s;
  }
  const power = s1 * s1 + s2 * s2 - k * s1 * s2;
  return energy ? Math.min(1, 2 * power / (n * energy)) : 0;
}

/**
 * Runs in the page's main world (Chromium hands isolated worlds a silent tab-audio track): start capturing the tab's
 * audio. The recorder sits under a random, non-enumerable key; a page could still notice the capture.
 */
function startCapture(format: "wav" | "webm", key: string) {
  return (async () => {
    const w = window as any;
    if (w[key]) throw new Error("this tab is already being recorded");
    const stream = await (navigator.mediaDevices as any).getDisplayMedia({ video: true, audio: { suppressLocalAudioPlayback: false }, preferCurrentTab: true, selfBrowserSurface: "include" });
    for (const t of stream.getVideoTracks()) t.stop();
    const track = stream.getAudioTracks()[0];
    if (!track) throw new Error("the tab gave no audio track");
    const audio = new MediaStream([track]);
    const rec: any = { chunks: [], format, sampleRate: 0 };
    if (format === "wav") {
      // Insertable streams: the track's audio frames as they come (Web Audio's ScriptProcessor starves in headless).
      const reader = new (window as any).MediaStreamTrackProcessor({ track }).readable.getReader();
      let running = true;
      const pump = (async () => {
        while (running) {
          const { value, done } = await reader.read();
          if (done) break;
          rec.sampleRate = value.sampleRate;
          const f = new Float32Array(value.numberOfFrames);
          value.copyTo(f, { planeIndex: 0, format: "f32-planar" });
          value.close();
          const pcm = new Int16Array(f.length);
          for (let i = 0; i < f.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(f[i] * 32767)));
          rec.chunks.push(pcm);
        }
      })();
      rec.stop = async () => { running = false; track.stop(); await reader.cancel().catch(() => undefined); await pump.catch(() => undefined); };
    } else {
      const recorder = new MediaRecorder(audio, { mimeType: "audio/webm;codecs=opus" });
      recorder.ondataavailable = async (e: BlobEvent) => { if (e.data.size) rec.chunks.push(new Uint8Array(await e.data.arrayBuffer())); };
      recorder.start(1000);
      rec.stop = () => new Promise<void>(resolve => { recorder.onstop = () => setTimeout(resolve, 50); recorder.stop(); track.stop(); });
    }
    Object.defineProperty(w, key, { value: rec, configurable: true, enumerable: false });
    return { sampleRate: rec.sampleRate };
  })();
}

/** Hand over what was recorded since the last call (base64), optionally stopping. */
function drainCapture(stop: boolean, key: string) {
  return (async () => {
    const w = window as any;
    const rec = w[key];
    if (!rec) return null;
    if (stop) { await rec.stop(); delete w[key]; }
    const parts: Uint8Array[] = rec.chunks.splice(0).map((c: Int16Array | Uint8Array) => new Uint8Array(c.buffer, c.byteOffset, c.byteLength));
    const total = parts.reduce((n, p) => n + p.length, 0);
    const all = new Uint8Array(total);
    let o = 0;
    for (const p of parts) { all.set(p, o); o += p.length; }
    let binary = "";
    for (let i = 0; i < all.length; i += 0x8000) binary += String.fromCharCode(...all.subarray(i, i + 0x8000));
    return { base64: btoa(binary), sampleRate: rec.sampleRate, stopped: stop };
  })();
}

export class Capture {
  readonly file: string;
  readonly meta: RecordingMeta;
  private timer: NodeJS.Timeout | null = null;
  private bytes = 0;
  private dropping = false;
  private draining: Promise<void> = Promise.resolve();
  /** Bytes not yet handed out by `read` (chunked streaming). */
  private unread: Buffer[] = [];

  private readonly key = `__pkm_${randomUUID().replace(/-/g, "")}`;
  private constructor(readonly cdp: Cdp, readonly sessionId: string, dir: string, meta: Omit<RecordingMeta, "id" | "bytes">, readonly id: string) {
    this.meta = { ...meta, id: this.id, bytes: 0 };
    this.file = path.join(dir, `${this.id}.${meta.format}${meta.format === "wav" ? ".part" : ""}`);
  }

  static async start(cdp: Cdp, sessionId: string, dir: string, meta: Omit<RecordingMeta, "id" | "bytes">, id: string = randomUUID()): Promise<Capture> {
    fs.mkdirSync(dir, { recursive: true });
    const c = new Capture(cdp, sessionId, dir, meta, id);
    const r = await cdp.send("Runtime.evaluate", { expression: `(${startCapture.toString()})(${JSON.stringify(meta.format)}, ${JSON.stringify(c.key)})`,
      awaitPromise: true, returnByValue: true, userGesture: true }, sessionId, 15_000);
    if (r.exceptionDetails) throw new Error(`tab audio capture failed: ${r.exceptionDetails.exception?.description?.split("\n")[0] ?? r.exceptionDetails.text}`);
    c.meta.sampleRate = r.result?.value?.sampleRate || undefined;
    fs.writeFileSync(c.file, "");
    // It goes on after the call that began it (control.ts knows of it).
    c.timer = asPkm(() => setInterval(() => { c.draining = c.draining.then(() => c.drain(false)).catch(() => undefined); }, 1000));
    c.timer.unref?.();
    return c;
  }

  private async drain(stop: boolean) {
    const r = await this.cdp.send("Runtime.evaluate", { expression: `(${drainCapture.toString()})(${stop}, ${JSON.stringify(this.key)})`, awaitPromise: true, returnByValue: true }, this.sessionId, 15_000);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? "drain failed");
    const v = r.result?.value;
    if (!v) return;
    if (v.sampleRate) this.meta.sampleRate = v.sampleRate;
    const bytes = Buffer.from(v.base64, "base64");
    if (bytes.length && !this.dropping) { fs.appendFileSync(this.file, bytes); this.bytes += bytes.length; this.unread.push(bytes); }
  }

  /** What was recorded since the last read: WAV (with its own header) or raw WebM bytes. */
  async read(): Promise<Buffer> {
    await (this.draining = this.draining.then(() => this.drain(false)).catch(() => undefined));
    const chunk = Buffer.concat(this.unread.splice(0));
    return this.meta.format === "wav" ? Buffer.concat([wavHeader(chunk.length, this.meta.sampleRate ?? 48_000), chunk]) : chunk;
  }

  /** Stop; the finished file (WAV with header, or WebM) and its metadata are kept as a recording. */
  async stop(drop = false): Promise<{ file: string; meta: RecordingMeta }> {
    if (this.timer) clearInterval(this.timer);
    // `drop`: the user hid the tab. What came since the last look is not kept.
    this.dropping = drop;
    await this.draining;
    await this.drain(true).catch(() => undefined);
    let file = this.file;
    if (this.meta.format === "wav") {
      file = this.file.replace(/\.part$/, "");
      const pcm = fs.readFileSync(this.file);
      fs.writeFileSync(file, Buffer.concat([wavHeader(pcm.length, this.meta.sampleRate ?? 48_000), pcm]));
      fs.rmSync(this.file, { force: true });
    }
    this.meta.stoppedAt = Date.now();
    this.meta.bytes = fs.statSync(file).size;
    fs.writeFileSync(file.replace(/\.(wav|webm)$/, ".json"), JSON.stringify(this.meta, null, 2));
    return { file, meta: this.meta };
  }
}

/** Recordings kept in `dir`; those older than `retentionDays` are deleted on the way. */
export function listRecordings(dir: string, retentionDays: number): RecordingMeta[] {
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const cutoff = Date.now() - retentionDays * 86_400_000;
  const out: RecordingMeta[] = [];
  for (const name of names.filter(n => n.endsWith(".json"))) {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as RecordingMeta;
      if ((meta.stoppedAt ?? meta.startedAt) < cutoff) { deleteRecording(dir, meta.id); continue; }
      out.push(meta);
    } catch { /* not ours */ }
  }
  return out.sort((a, b) => b.startedAt - a.startedAt);
}

export function recordingFile(dir: string, id: string): string | null {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  for (const ext of ["wav", "webm"]) { const f = path.join(dir, `${id}.${ext}`); if (fs.existsSync(f)) return f; }
  return null;
}

export function deleteRecording(dir: string, id: string): boolean {
  if (!/^[0-9a-f-]{36}$/.test(id)) return false;
  let found = false;
  for (const ext of ["wav", "webm", "json", "wav.part"]) { const f = path.join(dir, `${id}.${ext}`); if (fs.existsSync(f)) { fs.rmSync(f, { force: true }); found = true; } }
  return found;
}
