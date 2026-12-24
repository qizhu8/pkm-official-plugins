/**
 * Invites: someone (or your own iPhone) installs the Bark app, scans a QR code or opens a link, and is registered here
 * without deploying anything. The link is `bark://addServer?address=<this PKM's invite address>`; the Bark app then
 * calls `<address>/register?devicetoken=…` (as it does with any Bark server), PKM passes that registration on to the
 * real Bark server (the public api.day.app or yours), keeps the device key it gets back (in the credential broker) and
 * answers the app with it. The invite address works on your local network while the invite is open (30 minutes).
 */
import http from "node:http";
import { BARK_APP } from "./bark.js";
import type { PluginContext, NetworkListener } from "@pkm/sdk";

export interface RelayHandlers {
  /** The invite behind a token, or null (unknown, used up for new devices, expired). */
  lookup(token: string): Promise<{ server: string; knownKey?: string } | null>;
  /** The Bark server registered the device: keep it (first time) or note a fresh registration of the same key. */
  registered(token: string, deviceKey: string): Promise<void>;
  log(line: string): void;
}

const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
const json = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

async function readBody(req: http.IncomingMessage, max = 16_384): Promise<string> {
  let size = 0; const chunks: Buffer[] = [];
  for await (const chunk of req) { size += (chunk as Buffer).length; if (size > max) throw new Error("too large"); chunks.push(chunk as Buffer); }
  return Buffer.concat(chunks).toString("utf8");
}

/** Parameters of a Bark `register` call: query, form or JSON body. */
async function params(req: http.IncomingMessage, url: URL): Promise<Record<string, string>> {
  const out: Record<string, string> = Object.fromEntries(url.searchParams);
  if (req.method === "POST") {
    const text = await readBody(req);
    const type = String(req.headers["content-type"] ?? "");
    if (type.includes("json")) { try { for (const [k, v] of Object.entries(JSON.parse(text) ?? {})) if (typeof v === "string") out[k] = v; } catch { /* ignore */ } }
    else for (const [k, v] of new URLSearchParams(text)) out[k] = v;
  }
  return out;
}

export class Relay {
  private listener: NetworkListener | null = null;
  private server: http.Server | null = null;
  private opening: Promise<NetworkListener> | null = null;
  private closeTimer: NodeJS.Timeout | null = null;

  constructor(private readonly ctx: PluginContext, private readonly handlers: RelayHandlers, private readonly fetcher: typeof fetch = fetch) {}

  get open(): boolean { return !!this.listener; }

  /** Listens (on the local network when allowed, else on this computer only) and returns where phones reach it. */
  async start(lan: boolean): Promise<NetworkListener> {
    if (this.closeTimer) { clearTimeout(this.closeTimer); this.closeTimer = null; }
    if (this.listener && (this.listener.bind === "lan" || !lan)) return this.listener;
    if (this.listener) await this.stop();
    this.opening ??= (async () => {
      const server = http.createServer((req, res) => { void this.handle(req, res).catch(error => { this.handlers.log(`invite request: ${(error as Error).message}`); if (!res.headersSent) json(res, 500, { code: 500, message: "error" }); }); });
      let listener: NetworkListener;
      try { listener = await this.ctx.network.listen({ port: 0, bind: lan ? "lan" : "loopback" }); }
      catch (error) {
        if (!lan) throw error;
        this.handlers.log(`invites: no local-network listening (${(error as Error).message}); this computer only`);
        listener = await this.ctx.network.listen({ port: 0, bind: "loopback" });
      }
      listener.on("connection", socket => server.emit("connection", socket));
      this.server = server; this.listener = listener;
      return listener;
    })().finally(() => { this.opening = null; });
    return this.opening;
  }

  /** Stops listening `afterMs` from now (when no invite is open any more). */
  stopLater(afterMs: number): void {
    if (this.closeTimer) clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => { void this.stop(); }, afterMs);
    this.closeTimer.unref?.();
  }

  async stop(): Promise<void> {
    const l = this.listener; this.listener = null;
    this.server?.close(); this.server = null;
    await l?.close().catch(() => undefined);
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? "/", "http://invite");
    const [kind, token, action] = url.pathname.split("/").filter(Boolean);
    if (kind !== "i" || !token || !TOKEN.test(token)) return json(res, 404, { code: 404, message: "not found" });
    const invite = await this.handlers.lookup(token);
    if (!invite) return json(res, 404, { code: 404, message: "this invite is used up or expired; ask for a new one" });
    if (action === "ping") return json(res, 200, { code: 200, message: "pong", timestamp: Math.floor(Date.now() / 1000) });
    if (action === "info") return json(res, 200, { version: "pkm.phone-notify", build: "relay", arch: "-", commit: "-", devices: 0 });
    if (action === "register") {
      const p = await params(req, url);
      const deviceToken = p.devicetoken ?? p.device_token ?? "";
      if (!/^[0-9A-Fa-f]{8,200}$/.test(deviceToken)) return json(res, 400, { code: 400, message: "device token is empty" });
      // A known device registers again (a new device token): only with its own key.
      const key = invite.knownKey ?? "";
      if (invite.knownKey && p.key && p.key !== invite.knownKey) return json(res, 403, { code: 403, message: "this invite belongs to another device" });
      const upstream = new URL(`${invite.server}/register`);
      upstream.searchParams.set("devicetoken", deviceToken);
      upstream.searchParams.set("key", key);
      if (p.device_type) upstream.searchParams.set("device_type", p.device_type);
      let status = 0, text = "";
      try {
        const r = await this.fetcher(upstream, { method: "GET", signal: AbortSignal.timeout(15_000) });
        status = r.status; text = await r.text();
      } catch (error) {
        this.handlers.log(`invite: the Bark server did not answer (${(error as Error).name})`);
        return json(res, 502, { code: 502, message: "the Bark server did not answer; try again" });
      }
      let body: { code?: number; data?: { key?: string; device_key?: string } } | null = null;
      try { body = JSON.parse(text); } catch { /* not JSON */ }
      const got = body?.data?.key ?? body?.data?.device_key;
      if (status !== 200 || body?.code !== 200 || typeof got !== "string") return json(res, status || 502, body ?? { code: status || 502, message: "registration failed" });
      await this.handlers.registered(token, got);
      return json(res, 200, body);
    }
    // Opened in a browser instead of Bark: say how to use it (plain text, no script).
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    const link = `bark://addServer?address=${encodeURIComponent(`${url.protocol}//${req.headers.host ?? ""}/i/${token}`)}`;
    res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>PKM phone notifications</title>`
      + `<p>Install <a href="${BARK_APP.url}">${BARK_APP.name}</a> from the App Store, then <a href="${link}">open this invite in Bark</a>.</p>`
      + `<p>先从 App Store 安装 <a href="${BARK_APP.url}">${BARK_APP.name}</a>，然后<a href="${link}">在 Bark 中打开这个邀请</a>。</p>`);
  }
}
