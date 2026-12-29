/**
 * A quiet microphone made louder for the recognizer. A browser does this itself; a microphone opened without one (VS Code)
 * does not, and below about -50 dBFS words are lost (DESIGN.md). Never quieter, at most 30 dB louder. It follows the
 * voice, not the room: only sound that stands out from the room can raise it; a loud voice lowers it at once.
 */
const TARGET = -22, MOST = 30, FIRST = -38;

export class Gain {
  /** The level of the voice as far as it is known, and of the room, in dBFS. */
  private voice = FIRST;
  private room: number | null = null;

  /** One piece of 16 bit sound (some 75 ms). */
  apply(pcm: Buffer): Buffer {
    const n = pcm.length >> 1;
    let sum = 0;
    for (let i = 0; i < n; i++) { const v = pcm.readInt16LE(i * 2); sum += v * v; }
    if (!n || !sum) return pcm;
    const db = 10 * Math.log10(sum / n / 32768 ** 2), seconds = n / 16_000;
    this.room = this.room === null || db < this.room ? db : Math.min(db, this.room + 3 * seconds);
    if (db > this.voice) this.voice = db;
    else if (db > this.room + 9) this.voice = Math.max(db, this.voice - 14 * seconds);
    const gain = 10 ** (Math.min(MOST, Math.max(0, TARGET - this.voice)) / 20);
    if (gain < 1.05) return pcm;
    const out = Buffer.allocUnsafe(n * 2);
    for (let i = 0; i < n; i++) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm.readInt16LE(i * 2) * gain))), i * 2);
    return out;
  }
}
