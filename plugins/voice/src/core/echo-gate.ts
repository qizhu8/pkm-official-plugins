/**
 * PKM's own voice from the loudspeaker, where nothing cancels it: it is much quieter in the microphone than the user, who is
 * near. So while PKM speaks, and shortly after, only a sound about as loud as he usually is counts as his voice.
 * Until he has said something nothing is known, and everything counts.
 */
const AFTER_MS = 500, BELOW = 10 ** (-12 / 10), KEEP = 0.8;

export class EchoGate {
  private his = 0;
  private now = 0;
  private quietFor = Infinity;
  private powers: number[] = [];
  private clean = false;

  /** One piece of sound that has a voice in it: may it be his? */
  passes(w: Float32Array, ms: number, speaking: boolean): boolean {
    this.quietFor = speaking ? 0 : this.quietFor + ms;
    this.now = Math.max(power(w), this.now * KEEP);
    return this.quietFor >= AFTER_MS || this.now >= this.his * BELOW;
  }
  /** He begins. Only what he says while PKM is silent tells how loud he is. */
  begins() { this.powers = []; this.clean = this.quietFor >= AFTER_MS; }
  talks(w: Float32Array, speaking: boolean) { if (speaking) this.clean = false; this.powers.push(power(w)); }
  ends() {
    if (!this.clean || this.powers.length < 10) return;
    const loud = this.powers.sort((a, b) => a - b)[Math.floor(this.powers.length * 0.8)];
    this.his = this.his ? (this.his + loud) / 2 : loud;
  }
}
const power = (w: Float32Array) => { let sum = 0; for (const v of w) sum += v * v; return sum / w.length; };
