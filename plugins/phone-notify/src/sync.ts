/**
 * "My devices" on all of the user's own machines (Portal ownership Mine on both sides): bind a phone once on any
 * machine and every Mine machine can push to it; unbinding removes it everywhere.
 *
 * - Transport: `pkm.portal` `plugin.call` → this plugin's internal tool `phone_sync` on the other machine, which trusts
 *   the calling machine only when Portal stamped it (actor `plugin:pkm.portal-network`, `portalPeer.ownership: mine`).
 * - Keys are sealed end to end for the receiving machine (X25519 + HKDF-SHA256 + AES-256-GCM to its sync key, whose
 *   private half stays in that machine's keychain), so Portal (and its broker) only ever carries ciphertext. Never via
 *   GitHub Sync or the Root.
 * - Records merge last-writer-wins by `rev` (time, then the writer's Host ID); a removal is a tombstone that wins over
 *   older changes, so a device removed on one machine is removed on all.
 * - Claims: before a rule push, a machine asks its online Mine machines whether one of them already pushed the same
 *   event (`key`); on a tie the lower Host ID wins. Offline machines are not waited for.
 */
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, type KeyObject } from "node:crypto";

const INFO = Buffer.from("pkm.phone-notify sync v1");

export interface Sealed { epk: string; iv: string; ct: string; tag: string }

export function newSyncKey(): { privatePem: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync("x25519");
  return { privatePem: privateKey.export({ format: "pem", type: "pkcs8" }).toString(), publicKey: rawPublic(publicKey) };
}

const rawPublic = (k: KeyObject) => (k.export({ format: "der", type: "spki" }) as Buffer).subarray(-32).toString("base64");
const publicFromRaw = (raw: string) => {
  const bytes = Buffer.from(raw, "base64");
  if (bytes.length !== 32) throw new Error("not an X25519 public key");
  return createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b656e032100", "hex"), bytes]), format: "der", type: "spki" });
};
export const publicOf = (privatePem: string) => rawPublic(createPublicKey(privatePem));

function derive(secret: Buffer, epk: string, to: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, Buffer.from(`${epk}|${to}`), INFO, 32));
}

/** Seal `plaintext` for the holder of `toPublic`. */
export function seal(plaintext: string, toPublic: string): Sealed {
  const eph = generateKeyPairSync("x25519");
  const epk = rawPublic(eph.publicKey);
  const key = derive(diffieHellman({ privateKey: eph.privateKey, publicKey: publicFromRaw(toPublic) }), epk, toPublic);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return { epk, iv: iv.toString("base64"), ct: ct.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}

/** Open what was sealed for this machine's sync key. Throws on tampering or the wrong key. */
export function open(sealed: Sealed, privatePem: string): string {
  const priv = createPrivateKey(privatePem);
  const me = rawPublic(createPublicKey(privatePem));
  const key = derive(diffieHellman({ privateKey: priv, publicKey: publicFromRaw(sealed.epk) }), sealed.epk, me);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64"));
  decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(sealed.ct, "base64")), decipher.final()]).toString("utf8");
}

/** Last-writer-wins order of two revisions: time first, then the writer. */
export function newer(a: { rev: number; revBy: string }, b: { rev: number; revBy: string } | undefined | null): boolean {
  if (!b) return true;
  return a.rev !== b.rev ? a.rev > b.rev : a.revBy > b.revBy;
}

/** Claims of rule pushes by machine (in memory, an hour): who pushes an event that several machines see. */
export class Claims {
  private readonly map = new Map<string, { by: string; at: number }>();
  constructor(private readonly now: () => number = Date.now) {}

  private prune() {
    const cutoff = this.now() - 3_600_000;
    for (const [k, v] of this.map) if (v.at < cutoff) this.map.delete(k);
  }

  /** This machine claims `key` (before asking the others). */
  mine(key: string, self: string): void { this.prune(); if (!this.map.has(key)) this.map.set(key, { by: self, at: this.now() }); }

  /** Another machine asks for `key`: granted unless a machine with a lower Host ID (here or seen before) claimed it. */
  ask(key: string, from: string): { granted: boolean; by?: string } {
    this.prune();
    const held = this.map.get(key);
    if (held && held.by !== from && held.by < from) return { granted: false, by: held.by };
    this.map.set(key, { by: from, at: this.now() });
    return { granted: true };
  }

  /** Whether `self` still holds `key` after asking the others. */
  holds(key: string, self: string): boolean { return this.map.get(key)?.by === self; }
}
