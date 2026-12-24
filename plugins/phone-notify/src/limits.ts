/**
 * Limits for pushes: token buckets per caller, per recipient and per rule (in memory; a restart starts them full, which
 * is fine: they exist to stop a runaway agent or a storm of events, not to count exactly), and time windows.
 */

export interface BucketSpec { perMinute: number; burst: number }

export const CALLER_LIMIT: BucketSpec = { perMinute: 10, burst: 5 };
export const RECIPIENT_LIMIT: BucketSpec = { perMinute: 20, burst: 10 };
export const RULE_LIMIT: BucketSpec = { perMinute: 6, burst: 3 };

export class Buckets {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();
  constructor(private readonly now: () => number = Date.now) {}

  /** Takes one token for `key`; `{ok: false, retryAfterMs}` when empty. */
  take(key: string, spec: BucketSpec): { ok: true } | { ok: false; retryAfterMs: number } {
    const now = this.now(), rate = spec.perMinute / 60_000;
    const b = this.buckets.get(key) ?? { tokens: spec.burst, at: now };
    b.tokens = Math.min(spec.burst, b.tokens + (now - b.at) * rate);
    b.at = now;
    this.buckets.set(key, b);
    if (b.tokens >= 1) { b.tokens -= 1; return { ok: true }; }
    return { ok: false, retryAfterMs: Math.ceil((1 - b.tokens) / rate) };
  }

  /** Gives back a token taken for a push that was refused later for another reason. */
  refund(key: string, spec: BucketSpec): void {
    const b = this.buckets.get(key);
    if (b) b.tokens = Math.min(spec.burst, b.tokens + 1);
  }

  /** Several buckets at once: all or none. */
  takeAll(entries: Array<[string, BucketSpec]>): { ok: true } | { ok: false; retryAfterMs: number; key: string } {
    const taken: Array<[string, BucketSpec]> = [];
    for (const [key, spec] of entries) {
      const r = this.take(key, spec);
      if (!r.ok) { for (const [k, s] of taken) this.refund(k, s); return { ok: false, retryAfterMs: r.retryAfterMs, key }; }
      taken.push([key, spec]);
    }
    return { ok: true };
  }
}

/** "HH:MM" → minutes after midnight, or null. */
export function minutesOf(text: unknown): number | null {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(text ?? ""));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export interface Window { from: string; to: string }

/** The local time of day (minutes) at `at` in `timeZone` (the user's, reported by the view; else this process's). */
export function localMinutes(at: number, timeZone?: string): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", ...(timeZone ? { timeZone } : {}) }).formatToParts(new Date(at));
    const h = Number(parts.find(p => p.type === "hour")?.value), m = Number(parts.find(p => p.type === "minute")?.value);
    if (Number.isFinite(h) && Number.isFinite(m)) return h * 60 + m;
  } catch { /* unknown time zone: fall through */ }
  const d = new Date(at);
  return d.getHours() * 60 + d.getMinutes();
}

/** Whether `at` falls in the window (which may pass midnight, e.g. 22:00-07:00). An empty window never matches. */
export function inWindow(window: Window | null | undefined, at: number, timeZone?: string): boolean {
  if (!window) return false;
  const from = minutesOf(window.from), to = minutesOf(window.to);
  if (from === null || to === null || from === to) return false;
  const now = localMinutes(at, timeZone);
  return from < to ? now >= from && now < to : now >= from || now < to;
}

export const validWindow = (w: unknown): w is Window =>
  !!w && typeof w === "object" && minutesOf((w as Window).from) !== null && minutesOf((w as Window).to) !== null && (w as Window).from !== (w as Window).to;

/** Replaces every secret (≥ 4 characters) in `text` by "[redacted]". */
export function redact(text: string, secrets: Iterable<string>): string {
  let out = String(text ?? "");
  for (const s of secrets) if (typeof s === "string" && s.length >= 4) out = out.split(s).join("[redacted]");
  return out;
}
