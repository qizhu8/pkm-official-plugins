/**
 * What he says goes from one of his computers to another through Portal, and Portal's messages can pass a third computer. So the
 * sound and the text are sealed for the other one (X25519, HKDF-SHA256, AES-256-GCM): nobody in between can hear or read them.
 */
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, type KeyObject, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const INFO = "pkm.voice far v1", PUBLIC = Buffer.from("302a300506032b656e032100", "hex");
const raw = (k: KeyObject) => (k.export({ format: "der", type: "spki" }) as Buffer).subarray(-32).toString("base64");
const publicOf = (key: string) => { const b = Buffer.from(key, "base64"); if (b.length !== 32) throw new Error("not a key"); return createPublicKey({ key: Buffer.concat([PUBLIC, b]), format: "der", type: "spki" }); };
export interface Box { iv: string; box: string }
/** One side of a line. Both directions have a key of their own, so nothing can be sent back as an answer. */
export class Line {
  constructor(private readonly out: Buffer, private readonly into: Buffer) {}
  seal(data: Uint8Array): Box { const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", this.out, iv), body = Buffer.concat([c.update(data), c.final(), c.getAuthTag()]); return { iv: iv.toString("base64"), box: body.toString("base64") }; }
  open(b: Box): Buffer { const all = Buffer.from(b.box, "base64"), d = createDecipheriv("aes-256-gcm", this.into, Buffer.from(b.iv, "base64")); d.setAuthTag(all.subarray(-16)); return Buffer.concat([d.update(all.subarray(0, -16)), d.final()]); }
}
function line(secret: Buffer, asker: string, owner: string, mine: "asker" | "owner"): Line {
  const keys = Buffer.from(hkdfSync("sha256", secret, Buffer.from(`${asker}|${owner}`), INFO, 64)), there = keys.subarray(0, 32), back = keys.subarray(32);
  return mine === "asker" ? new Line(there, back) : new Line(back, there);
}
/** The side that asks: a new key each time it connects. `owner`: the other computer's lasting key, kept since his click. */
export function connect(owner: string): { asker: string; line: Line } {
  const { privateKey, publicKey } = generateKeyPairSync("x25519"), asker = raw(publicKey);
  return { asker, line: line(diffieHellman({ privateKey, publicKey: publicOf(owner) }), asker, owner, "asker") };
}
/** The side that lends its graphics card: one key for good, in a file only this user can read. */
export class Owner {
  private key: KeyObject | null = null;
  private readonly lines = new Map<string, Line>();
  constructor(private readonly dir: string) {}
  private private(): KeyObject {
    if (this.key) return this.key;
    const file = path.join(this.dir, "far.key");
    try { return this.key = createPrivateKey(fs.readFileSync(file, "utf8")); } catch { /* the first time */ }
    const { privateKey } = generateKeyPairSync("x25519");
    fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600 });
    return this.key = privateKey;
  }
  get public() { return raw(createPublicKey({ key: this.private().export({ format: "pem", type: "pkcs8" }) as string, format: "pem" })); }
  line(asker: string): Line {
    let l = this.lines.get(asker);
    if (!l) { if (this.lines.size > 50) this.lines.clear(); this.lines.set(asker, l = line(diffieHellman({ privateKey: this.private(), publicKey: publicOf(asker) }), asker, this.public, "owner")); }
    return l;
  }
}
