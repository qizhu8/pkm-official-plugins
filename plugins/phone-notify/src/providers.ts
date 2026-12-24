/**
 * Push providers: how one push reaches one device. Bark (iOS) is the only provider today; the rest of the plugin only
 * sees this interface, so another (ntfy, Pushover, Gotify — README › Future providers) is one more entry here plus its
 * invite flow, without changing callers, rules, recipients or the `pkm.notify.phone` contract.
 */
import { buildRequest, type Encryption, parseResponse, type Push } from "./bark.js";

export const PROVIDER_IDS = ["bark"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];
export const isProvider = (v: unknown): v is ProviderId => typeof v === "string" && (PROVIDER_IDS as readonly string[]).includes(v);

/** What a provider needs for one device: its server, the secret (a Bark device key) and optional end-to-end encryption. */
export interface Destination { server: string; key: string; encryption: Encryption | null }

export type Outcome = { ok: true } | { ok: false; code: number; message: string; retryable?: boolean };

export interface Provider {
  id: ProviderId;
  /** Shown to the user. */
  label: string;
  deliver(dest: Destination, push: Push, fetcher: typeof fetch): Promise<Outcome>;
}

export const bark: Provider = {
  id: "bark",
  label: "Bark (iPhone, iPad)",
  async deliver(dest, push, fetcher) {
    const req = buildRequest(dest.server, dest.key, push, dest.encryption);
    const r = await fetcher(req.url, { method: req.method, headers: req.headers, body: req.body, signal: AbortSignal.timeout(15_000) });
    const d = parseResponse(r.status, await r.text());
    return d.ok ? { ok: true } : { ok: false, code: d.code, message: d.message, retryable: d.retryable };
  },
};

export const PROVIDERS: Record<ProviderId, Provider> = { bark };
