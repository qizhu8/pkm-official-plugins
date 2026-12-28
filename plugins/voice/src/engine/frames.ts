/** Messages between the plugin and its engine process, over stdin/stdout: `[u32 total][u32 json length][json][bytes]`. */
export function encode(message: object, bytes?: Uint8Array): Buffer {
  const json = Buffer.from(JSON.stringify(message)), size = bytes?.byteLength ?? 0, out = Buffer.allocUnsafe(8 + json.length + size);
  out.writeUInt32LE(4 + json.length + size, 0);
  out.writeUInt32LE(json.length, 4);
  json.copy(out, 8);
  if (bytes) out.set(bytes, 8 + json.length);
  return out;
}
const MAX = 64 << 20;
export class Decoder {
  private parts: Buffer[] = [];
  private size = 0;
  constructor(private readonly on: (message: any, bytes: Buffer) => void) {}
  push(chunk: Buffer): void {
    this.parts.push(chunk); this.size += chunk.length;
    while (this.size >= 4) {
      if (this.parts[0].length < 4) this.parts = [Buffer.concat(this.parts)];
      const total = this.parts[0].readUInt32LE(0);
      if (total < 4 || total > MAX) throw new Error("the voice engine's messages are out of step");
      if (this.size < 4 + total) return;
      const all = this.parts.length > 1 ? Buffer.concat(this.parts) : this.parts[0], body = all.subarray(4, 4 + total), json = body.readUInt32LE(0);
      this.parts = all.length > 4 + total ? [all.subarray(4 + total)] : [];
      this.size -= 4 + total;
      this.on(JSON.parse(body.subarray(4, 4 + json).toString("utf8")), body.subarray(4 + json));
    }
  }
}
