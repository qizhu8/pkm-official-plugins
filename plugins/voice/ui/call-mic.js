// The microphone's sound as 16 kHz, 16 bit, mono, in pieces of 32 ms. It leaves this file only while the page wants it;
// how loud it is, always: the page shows that PKM can hear.
class Mic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / 16000; this.at = 0; this.sum = 0; this.n = 0; this.last = 0; this.on = false; this.out = new Int16Array(512); this.size = 0; this.loud = 0; this.power = 0;
    // The last quarter second before the button went down: people begin to talk a little early.
    this.before = [];
    this.port.onmessage = e => { if (e.data.on && !this.on) for (const pcm of this.before) this.port.postMessage({ pcm }, [pcm]); if (e.data.on || !e.data.keep) this.before = []; this.on = e.data.on === true; this.keep = e.data.keep === true; };
  }
  put(v) {
    this.out[this.size++] = Math.max(-1, Math.min(1, v)) * 32767;
    this.loud = Math.max(this.loud, Math.abs(v)); this.power += v * v;
    if (this.size < 512) return;
    const pcm = this.out.slice(0).buffer;
    this.port.postMessage({ loud: this.loud, rms: Math.sqrt(this.power / 512) });
    if (this.on) this.port.postMessage({ pcm }, [pcm]);
    else if (this.keep) { this.before.push(pcm); if (this.before.length > 8) this.before.shift(); }
    this.size = 0; this.loud = 0; this.power = 0;
  }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input) return true;
    for (const v of input) {
      if (this.step <= 1) { // 8 or 16 kHz: between two samples
        for (this.at += 1; this.at >= this.step; this.at -= this.step) this.put(this.last + (v - this.last) * (1 - (this.at - this.step)));
        this.last = v; continue;
      }
      // The mean of what falls into one new sample also keeps high tones out.
      this.sum += v; this.n++; this.at += 1;
      if (this.at >= this.step) { this.put(this.sum / this.n); this.at -= this.step; this.sum = 0; this.n = 0; }
    }
    return true;
  }
}
registerProcessor("mic", Mic);
