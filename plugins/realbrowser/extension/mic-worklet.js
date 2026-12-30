// 16 kHz, 16 bit, one channel, a tenth of a second at a time.
registerProcessor("pkm-mic", class extends AudioWorkletProcessor {
  constructor() { super(); this.piece = new Int16Array(1600); this.at = 0; }
  process([input]) {
    const sound = input[0];
    if (sound) for (const v of sound) { this.piece[this.at++] = Math.round(Math.max(-1, Math.min(1, v)) * 32767); if (this.at === 1600) { this.port.postMessage(this.piece.buffer.slice(0)); this.at = 0; } }
    return true;
  }
});
