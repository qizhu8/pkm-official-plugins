/**
 * The agent microphone of a window opened with agent audio: a live, queued audio source instead of a sound file.
 *
 * Every page and frame of such a window gets `navigator.mediaDevices.getUserMedia` replaced (in the main world, before
 * the page runs) for audio: the page receives a track from a Web Audio graph that plays whatever the agent pushes —
 * at once while the microphone is open (a live voice, text-to-speech), or as soon as the page opens it. Nothing
 * pushed is silence. Video requests still go to the browser. Same-origin frames share the top frame's microphone.
 *
 * Deterministic by construction: pushed audio is scheduled back to back on the page's audio clock, so a loaded machine
 * can delay it but never cut, skip or reorder it.
 */
import { parseWav } from "./audio.js";

/** Runs in each frame: installs the microphone under `key` (non-enumerable). */
export function micShim(key: string) {
  const w = window as any;
  if (w[key]) return;
  let ctx: AudioContext | null = null;
  let dest: MediaStreamAudioDestinationNode | null = null;
  let next = 0, open = 0;
  const pending: Array<[Float32Array, number]> = [];
  const ensure = () => {
    if (!ctx) { ctx = new AudioContext(); dest = ctx.createMediaStreamDestination(); }
    return ctx;
  };
  const play = (samples: Float32Array, rate: number) => {
    const c = ensure();
    const buffer = c.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    const source = c.createBufferSource();
    source.buffer = buffer;
    source.connect(dest!);
    const at = Math.max(c.currentTime + 0.05, next);
    source.start(at);
    next = at + buffer.duration;
  };
  const api = {
    /** 16-bit mono PCM (base64) at `rate` Hz → the microphone (queued until a page opens it). */
    push(base64: string, rate: number) {
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
      const pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
      const samples = new Float32Array(pcm.length);
      for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / 32768;
      if (open > 0 && ctx?.state === "running") play(samples, rate); else pending.push([samples, rate]);
      return api.state();
    },
    state() {
      const queued = pending.reduce((s, [x, r]) => s + x.length / r, 0) + (ctx ? Math.max(0, next - ctx.currentTime) : 0);
      return { listening: open > 0, queuedSeconds: Math.round(queued * 100) / 100 };
    },
  };
  Object.defineProperty(w, key, { value: api, configurable: false, enumerable: false });
  const devices = navigator.mediaDevices;
  if (!devices?.getUserMedia) return;
  const original = devices.getUserMedia.bind(devices);
  devices.getUserMedia = async (constraints?: MediaStreamConstraints) => {
    if (!constraints?.audio) return original(constraints);
    // A same-origin frame uses the top frame's microphone, so one push reaches every frame of the tab.
    let top: any = null;
    try { top = window.top !== window ? (window.top as any)[key] : null; } catch { top = null; }
    if (top?.stream) return top.stream(constraints);
    return (api as any).stream(constraints);
  };
  (api as any).stream = async (constraints: MediaStreamConstraints) => {
    const c = ensure();
    await c.resume().catch(() => undefined);
    const video = constraints.video ? await original({ video: constraints.video }) : null;
    const track = dest!.stream.getAudioTracks()[0].clone();
    open++;
    track.addEventListener("ended", () => { open = Math.max(0, open - 1); });
    const stop = track.stop.bind(track);
    track.stop = () => { if (track.readyState !== "ended") open = Math.max(0, open - 1); stop(); };
    if (c.state === "running") for (const [samples, rate] of pending.splice(0)) play(samples, rate);
    return new MediaStream([track, ...(video?.getVideoTracks() ?? [])]);
  };
}

/** A WAV (8/16-bit PCM, any channels) as 16-bit mono PCM chunks of at most `maxBytes`, for `push`. */
export function micChunks(wav: Buffer, maxBytes = 512 * 1024): { rate: number; seconds: number; chunks: string[] } {
  const { sampleRate, channels, bits, data } = parseWav(wav);
  const width = bits / 8, frames = Math.floor(data.length / (width * channels));
  const mono = Buffer.alloc(frames * 2);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      const o = (f * channels + c) * width;
      sum += bits === 16 ? data.readInt16LE(o) : (data[o] - 128) << 8;
    }
    mono.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sum / channels))), f * 2);
  }
  const chunks: string[] = [];
  const step = Math.max(2, maxBytes - (maxBytes % 2));
  for (let o = 0; o < mono.length; o += step) chunks.push(mono.subarray(o, o + step).toString("base64"));
  return { rate: sampleRate, seconds: frames / sampleRate, chunks };
}
