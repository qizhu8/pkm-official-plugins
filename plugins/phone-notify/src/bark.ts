/**
 * The Bark protocol (https://github.com/Finb/Bark, bark-server API v2): one JSON POST to `<server>/push` per device,
 * optional end-to-end encryption (AES-128/192/256 in CBC, ECB or GCM, key and IV as UTF-8 text, the way the Bark app
 * takes them; a fresh IV per push travels as `iv`), and the server's answer (`{code, message}`; 200 = delivered to
 * APNs). Pure functions: no I/O, no secrets kept.
 */
import { createCipheriv, randomInt } from "node:crypto";

export const LEVELS = ["passive", "active", "timeSensitive", "critical"] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_RANK: Record<Level, number> = { passive: 0, active: 1, timeSensitive: 2, critical: 3 };
export const isLevel = (v: unknown): v is Level => typeof v === "string" && (LEVELS as readonly string[]).includes(v);

export const ALGORITHMS = ["aes128", "aes192", "aes256"] as const;
export const MODES = ["cbc", "ecb", "gcm"] as const;
export type Algorithm = (typeof ALGORITHMS)[number];
export type Mode = (typeof MODES)[number];
export interface Encryption { algorithm: Algorithm; mode: Mode; key: string; iv?: string }

export const PUBLIC_SERVER = "https://api.day.app";
/** The app in the App Store: several apps there are called Bark (most are about dogs), so PKM shows this one's link and QR code. */
export const BARK_APP = { name: "Bark - Custom Notifications", url: "https://apps.apple.com/app/bark-custom-notifications/id1403753865" } as const;
export const LIMITS = { title: 120, body: 1500, group: 64, sound: 64, url: 2000 } as const;

/** A push as PKM sends it (already decided: level, group, link). */
export interface Push {
  title: string;
  body: string;
  level: Level;
  group?: string;
  url?: string;
  sound?: string;
  badge?: number;
  icon?: string;
  /** Critical alerts only: 0-10. */
  volume?: number;
  /** Bark `id`: a later push with the same id replaces the notification. */
  id?: string;
}

export interface BarkRequest { url: string; method: "POST"; headers: Record<string, string>; body: string }

/** `https://api.day.app/` → `https://api.day.app`; refuses anything but http(s) without credentials, query or hash. */
export function normalizeServer(input: string): string {
  let u: URL;
  try { u = new URL(String(input).trim()); } catch { throw new Error("the server is not a URL (like https://api.day.app)"); }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("the server must start with https:// (or http:// for a server on your network)");
  if (u.username || u.password || u.search || u.hash) throw new Error("the server address has no user name, query or #fragment");
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
}

/** The egress entry for a server: `host` (443/80) or `host:port`. */
export function egressOf(server: string): string {
  const u = new URL(server);
  return u.port ? `${u.hostname}:${u.port}` : u.hostname;
}

const KEY = /^[A-Za-z0-9_-]{4,128}$/;
export const isDeviceKey = (v: unknown): v is string => typeof v === "string" && KEY.test(v);

const HOW_TO_COPY = "In Bark: Server List › api.day.app › Copy Address and Key.";

/**
 * What the user pastes: the test URL the Bark app shows (`https://api.day.app/<key>/…`), a bark-server URL, or the
 * bare key (with the default server). → `{server, key}`.
 */
export function parseBarkInput(input: string, defaultServer = PUBLIC_SERVER): { server: string; key: string } {
  const text = String(input ?? "").trim();
  if (isDeviceKey(text)) return { server: normalizeServer(defaultServer), key: text };
  // Bark's first page shows (and copies) whole curl commands: take the address out of them.
  const link = /https?:\/\/[^\s'"<>)\]]+/i.exec(text)?.[0] ?? text;
  let u: URL;
  try { u = new URL(link); } catch { throw new Error(`paste the address of your phone (https://api.day.app/<key>). ${HOW_TO_COPY}`); }
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts[0] === "i" && /^[A-Za-z0-9_-]{16,64}$/.test(parts[1] ?? ""))
    throw new Error(`this is a PKM computer's pairing address, not your phone's. ${HOW_TO_COPY}`);
  if (parts.includes("YOUR_KEY")) throw new Error(`Bark has no key for ${u.host} yet (it shows YOUR_KEY). Allow notifications in Bark, then: ${HOW_TO_COPY}`);
  const at = parts.findIndex(isDeviceKey);
  if (at < 0) throw new Error("no Bark key in that address");
  const base = parts.slice(0, at).join("/");
  return { server: normalizeServer(`${u.protocol}//${u.host}${base ? `/${base}` : ""}`), key: parts[at] };
}

const clip = (text: string, max: number) => [...text].length > max ? [...text].slice(0, max - 1).join("") + "…" : text;

/** The Bark parameters of a push (plain), without the device key. */
export function barkFields(push: Push): Record<string, string | number> {
  const out: Record<string, string | number> = { title: clip(push.title, LIMITS.title), body: clip(push.body, LIMITS.body), level: push.level, isArchive: "1" };
  if (push.group) out.group = clip(push.group, LIMITS.group);
  if (push.url) out.url = push.url.slice(0, LIMITS.url);
  if (push.sound) out.sound = push.sound.slice(0, LIMITS.sound);
  if (push.badge !== undefined && Number.isInteger(push.badge) && push.badge >= 0) out.badge = push.badge;
  if (push.icon) out.icon = push.icon;
  if (push.id) out.id = push.id;
  if (push.level === "critical") out.volume = Math.min(10, Math.max(0, push.volume ?? 5));
  return out;
}

const IV_LENGTH: Record<Mode, number> = { cbc: 16, gcm: 12, ecb: 0 };
const KEY_LENGTH: Record<Algorithm, number> = { aes128: 16, aes192: 24, aes256: 32 };

/** What is wrong with an encryption setting, in words (null: fine). Key and IV are text, as in the Bark app. */
export function encryptionProblem(e: Partial<Encryption> | null | undefined): string | null {
  if (!e) return null;
  if (!(ALGORITHMS as readonly string[]).includes(e.algorithm ?? "")) return "algorithm: AES-128, AES-192 or AES-256";
  if (!(MODES as readonly string[]).includes(e.mode ?? "")) return "mode: CBC, ECB or GCM";
  const want = KEY_LENGTH[e.algorithm as Algorithm];
  if (typeof e.key !== "string" || Buffer.byteLength(e.key, "utf8") !== want) return `the key must be exactly ${want} characters for ${e.algorithm!.toUpperCase().replace("AES", "AES-")}`;
  if (e.iv !== undefined && e.iv !== "" && Buffer.byteLength(e.iv, "utf8") !== IV_LENGTH[e.mode as Mode]) return `the IV must be ${IV_LENGTH[e.mode as Mode]} characters for ${e.mode!.toUpperCase()}`;
  return null;
}

/** A random IV like the Bark app makes (hex digits, as text). */
export function randomIv(mode: Mode): string {
  return Array.from({ length: IV_LENGTH[mode] }, () => "0123456789abcdef"[randomInt(16)]).join("");
}

/** Bark's ciphertext of `plaintext` (base64): CBC/ECB with PKCS#7 padding; GCM with the 16-byte tag appended. */
export function encrypt(plaintext: string, e: Encryption, iv = e.iv ?? ""): string {
  const problem = encryptionProblem({ ...e, iv });
  if (problem) throw new Error(`encryption: ${problem}`);
  const name = `aes-${e.algorithm.slice(3)}-${e.mode}`;
  const key = Buffer.from(e.key, "utf8");
  if (e.mode === "gcm") {
    const cipher = createCipheriv(name as "aes-128-gcm", key, Buffer.from(iv, "utf8"));
    const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return Buffer.concat([data, cipher.getAuthTag()]).toString("base64");
  }
  const cipher = createCipheriv(name, key, e.mode === "ecb" ? null : Buffer.from(iv, "utf8"));
  return Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]).toString("base64");
}

/** Fields that stay outside the ciphertext: the server needs them to build the APNs request. */
const OUTER = new Set(["level", "volume", "call"]);

/** The HTTP request for one device (the key goes in the body, never in the URL, so proxies and logs never see it). */
export function buildRequest(server: string, deviceKey: string, push: Push, encryption?: Encryption | null, iv?: string): BarkRequest {
  if (!isDeviceKey(deviceKey)) throw new Error("not a Bark device key");
  const fields = barkFields(push);
  let body: Record<string, unknown> = { device_key: deviceKey, ...fields };
  if (encryption) {
    const inner: Record<string, unknown> = {}, outer: Record<string, unknown> = { device_key: deviceKey };
    for (const [k, v] of Object.entries(fields)) (OUTER.has(k) ? outer : inner)[k] = v;
    const useIv = encryption.mode === "ecb" ? "" : iv ?? randomIv(encryption.mode);
    outer.ciphertext = encrypt(JSON.stringify(inner), encryption, useIv);
    if (useIv) outer.iv = useIv;
    body = outer;
  }
  return { url: `${normalizeServer(server)}/push`, method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify(body) };
}

export type Delivery = { ok: true; code: 200; message: string } | { ok: false; code: number; message: string; retryable: boolean };

/** The server's answer: `{code: 200, message: "success"}` is delivered to Apple; anything else says why. */
export function parseResponse(status: number, text: string): Delivery {
  let json: { code?: unknown; message?: unknown } | null = null;
  try { json = JSON.parse(text); } catch { /* not JSON: a proxy or an HTML error page */ }
  const code = typeof json?.code === "number" ? json.code : status;
  const message = typeof json?.message === "string" && json.message ? json.message : status === 0 ? "no answer" : `HTTP ${status}`;
  if (status === 200 && code === 200) return { ok: true, code: 200, message };
  return { ok: false, code, message: message.slice(0, 300), retryable: status === 0 || status === 429 || status >= 500 };
}

/** The bark:// link that adds `address` as a server in the Bark app (it registers there at once). */
export const addServerLink = (address: string) => `bark://addServer?address=${encodeURIComponent(address)}`;
