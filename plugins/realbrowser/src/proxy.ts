/**
 * Proxies of identities: validation, a dialer that tunnels through an upstream HTTP/HTTPS/SOCKS5 proxy (with
 * credentials), the loopback "bridge" Chromium talks to, and the exit check (IP and country seen through the proxy).
 *
 * Why a bridge: Chromium cannot take proxy credentials on its command line and does not support SOCKS5
 * authentication at all. Every proxied window therefore points `--proxy-server` at a loopback HTTP proxy owned by
 * this plugin, which opens each connection through the identity's real proxy. Host names always travel to the
 * upstream proxy (CONNECT host:port / SOCKS5 domain addresses), so DNS is resolved at the exit, never locally.
 */
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import type { ProxyConfig } from "./model.js";

const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;

export function validateProxy(p: unknown): string[] {
  const x = p as Partial<ProxyConfig> | null;
  if (!x || typeof x !== "object") return ["proxy must be an object"];
  const problems: string[] = [];
  if (!["http", "https", "socks5"].includes(x.scheme as string)) problems.push("scheme must be http, https or socks5");
  if (typeof x.host !== "string" || !(HOST.test(x.host) || net.isIP(x.host.replace(/^\[|\]$/g, "")))) problems.push("host must be a host name or an IP address");
  if (!Number.isInteger(x.port) || (x.port as number) < 1 || (x.port as number) > 65535) problems.push("port must be 1-65535");
  if (x.username !== undefined && (typeof x.username !== "string" || x.username.length > 255 || /[\r\n:]/.test(x.username))) problems.push("username must be at most 255 characters without ':' or line breaks");
  return problems;
}

/** `socks5://user@host:1080` → config (a password in the URL is returned separately, for pkm.secrets). */
export function parseProxyUrl(text: string): { proxy: ProxyConfig; password?: string } {
  let u: URL;
  try { u = new URL(text.trim()); } catch { throw new Error("not a proxy URL (scheme://[user[:password]@]host:port)"); }
  const scheme = u.protocol.replace(/:$/, "").replace(/^socks5h$/, "socks5") as ProxyConfig["scheme"];
  const proxy: ProxyConfig = { scheme, host: u.hostname.replace(/^\[|\]$/g, ""), port: Number(u.port || (scheme === "https" ? 443 : scheme === "socks5" ? 1080 : 8080)) };
  if (u.username) proxy.username = decodeURIComponent(u.username);
  const password = u.password ? decodeURIComponent(u.password) : undefined;
  if (password) proxy.hasPassword = true;
  const problems = validateProxy(proxy);
  if (problems.length) throw new Error(problems.join("; "));
  return { proxy, password };
}

export const proxyLabel = (p: ProxyConfig) => `${p.scheme}://${p.username ? `${p.username}@` : ""}${p.host.includes(":") ? `[${p.host}]` : p.host}:${p.port}`;

/**
 * Reads a handshake from a socket without ever losing bytes: data is collected while we wait, and `detach` pauses
 * the socket and puts back whatever came after the handshake (a paused stream keeps it until someone pipes it).
 */
class Reader {
  private buffer = Buffer.alloc(0);
  private wake: (() => void) | null = null;
  private failure: Error | null = null;
  private readonly onData = (chunk: Buffer) => { this.buffer = Buffer.concat([this.buffer, chunk]); this.wake?.(); };
  private readonly onEnd = () => { this.failure ??= new Error("the connection closed during the handshake"); this.wake?.(); };
  private readonly onError = (e: Error) => { this.failure ??= e; this.wake?.(); };
  constructor(private readonly socket: net.Socket) {
    socket.on("data", this.onData).on("end", this.onEnd).on("error", this.onError);
  }
  private async until(ready: () => number): Promise<Buffer> {
    for (;;) {
      const n = ready();
      if (n >= 0) { const out = this.buffer.subarray(0, n); this.buffer = this.buffer.subarray(n); return out; }
      if (this.failure) throw this.failure;
      await new Promise<void>(resolve => { this.wake = resolve; });
      this.wake = null;
    }
  }
  exactly(n: number): Promise<Buffer> { return this.until(() => this.buffer.length >= n ? n : -1); }
  async head(limit = 64 * 1024): Promise<string> {
    const raw = await this.until(() => {
      const end = this.buffer.indexOf("\r\n\r\n");
      if (end < 0 && this.buffer.length > limit) { this.failure = new Error("header too large"); return -1; }
      return end < 0 ? -1 : end + 4;
    });
    return raw.subarray(0, raw.length - 4).toString("latin1");
  }
  /** Stop reading; returns what is left after the handshake. */
  detach(): Buffer {
    this.socket.pause();
    this.socket.off("data", this.onData).off("end", this.onEnd).off("error", this.onError);
    const rest = this.buffer;
    this.buffer = Buffer.alloc(0);
    return rest;
  }
}

function connect(host: string, port: number, timeoutMs: number, secure: boolean): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket: net.Socket = secure ? tls.connect({ host, port, servername: net.isIP(host) ? undefined : host }) : net.connect({ host, port });
    const timer = setTimeout(() => { socket.destroy(); reject(new Error(`no connection to the proxy ${host}:${port} within ${timeoutMs} ms`)); }, timeoutMs);
    socket.once(secure ? "secureConnect" : "connect", () => { clearTimeout(timer); resolve(socket); });
    socket.once("error", error => { clearTimeout(timer); reject(error); });
  });
}

/** A socket connected to `host:port` through `proxy` (the proxy resolves the name). */
export async function dial(proxy: ProxyConfig, password: string | undefined, host: string, port: number, timeoutMs = 15_000): Promise<net.Socket> {
  const socket = await connect(proxy.host, proxy.port, timeoutMs, proxy.scheme === "https");
  const reader = new Reader(socket);
  try {
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error("proxy handshake timed out")));
    if (proxy.scheme === "socks5") {
      const auth = proxy.username !== undefined;
      socket.write(Buffer.from(auth ? [5, 2, 0, 2] : [5, 1, 0]));
      const [, method] = await reader.exactly(2);
      if (method === 2) {
        const u = Buffer.from(proxy.username ?? ""), p = Buffer.from(password ?? "");
        socket.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([p.length]), p]));
        const [, status] = await reader.exactly(2);
        if (status !== 0) throw new Error("the SOCKS5 proxy refused the user name or password");
      } else if (method !== 0) throw new Error("the SOCKS5 proxy accepts none of our authentication methods");
      const name = Buffer.from(host.replace(/^\[|\]$/g, ""));
      const portBytes = Buffer.from([port >> 8, port & 255]);
      const ip = net.isIP(name.toString());
      const address = ip === 4 ? Buffer.from([1, ...name.toString().split(".").map(Number)])
        : Buffer.concat([Buffer.from([3, name.length]), name]);
      socket.write(Buffer.concat([Buffer.from([5, 1, 0]), address, portBytes]));
      const head = await reader.exactly(4);
      if (head[1] !== 0) throw new Error(`the SOCKS5 proxy could not connect to ${host}:${port} (code ${head[1]})`);
      const rest = head[3] === 1 ? 4 + 2 : head[3] === 4 ? 16 + 2 : (await reader.exactly(1))[0] + 2;
      await reader.exactly(rest);
    } else {
      const authority = `${host.includes(":") && !host.startsWith("[") ? `[${host}]` : host}:${port}`;
      const credentials = proxy.username !== undefined ? `Proxy-Authorization: Basic ${Buffer.from(`${proxy.username}:${password ?? ""}`).toString("base64")}\r\n` : "";
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n${credentials}\r\n`);
      const head = await reader.head();
      const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(head)?.[1] ?? 0);
      if (status === 407) throw new Error("the proxy needs (other) credentials (407)");
      if (status !== 200) throw new Error(`the proxy refused CONNECT ${authority} (${status || head.split("\r\n")[0]})`);
    }
    socket.setTimeout(0);
    const rest = reader.detach();
    if (rest.length) socket.unshift(rest);
    return socket;
  } catch (error) {
    reader.detach();
    socket.destroy();
    throw error;
  }
}

/**
 * Linux: the uid owning the loopback TCP socket from `port` to `to` (the peer of a bridge connection). Both ports: the same one may still be
 * listed for an older connection to elsewhere, which belongs to nobody any more (TIME_WAIT, uid 0).
 */
export function loopbackPeerUid(port: number, to: number): number | null {
  for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let text: string;
    try { text = fs.readFileSync(file, "utf8"); } catch { continue; }
    for (const line of text.split("\n").slice(1)) {
      const f = line.trim().split(/\s+/);
      if (f.length < 8) continue;
      const [local, remote] = [f[1], f[2]].map(address => parseInt(address.split(":")[1], 16));
      if (local === port && remote === to && f[3] !== "06") return Number(f[7]);
    }
  }
  return null;
}

export interface Bridge { port: number; connections: number; close(): Promise<void> }

/**
 * The loopback HTTP proxy one window uses. It accepts only connections from this OS user (checked on Linux through
 * /proc/net/tcp; elsewhere loopback only) and only CONNECT or absolute-form requests.
 */
export async function startBridge(proxy: ProxyConfig, password: () => Promise<string | undefined>, log: (m: string) => void): Promise<Bridge> {
  const sockets = new Set<net.Socket>();
  const myUid = typeof process.getuid === "function" ? process.getuid() : null;
  const state = { connections: 0 };
  const server = net.createServer(async client => {
    sockets.add(client);
    client.on("close", () => sockets.delete(client)).on("error", () => undefined);
    if (myUid !== null && process.platform === "linux") {
      const uid = loopbackPeerUid(client.remotePort ?? 0, client.localPort ?? 0);
      if (uid !== null && uid !== myUid) { log(`bridge: refused a connection from uid ${uid}`); client.destroy(); return; }
    }
    const reader = new Reader(client);
    try {
      const head = await reader.head();
      const [requestLine, ...headers] = head.split("\r\n");
      const [method, target, version] = requestLine.split(" ");
      let host: string, port: number, initial: Buffer;
      if (method === "CONNECT") {
        const m = /^\[?([^\]]+?)\]?:(\d+)$/.exec(target ?? "");
        if (!m) throw new Error("bad CONNECT target");
        [host, port] = [m[1], Number(m[2])];
        initial = reader.detach();
      } else {
        const u = new URL(target);
        if (u.protocol !== "http:") throw new Error("only http:// in absolute form");
        [host, port] = [u.hostname.replace(/^\[|\]$/g, ""), Number(u.port || 80)];
        const kept = headers.filter(h => !/^(proxy-connection|proxy-authorization|connection|keep-alive):/i.test(h));
        initial = Buffer.concat([Buffer.from(`${method} ${u.pathname}${u.search} ${version}\r\n${[...kept, "Connection: close"].join("\r\n")}\r\n\r\n`, "latin1"), reader.detach()]);
      }
      const upstream = await dial(proxy, await password(), host, port);
      state.connections++;
      sockets.add(upstream);
      upstream.on("close", () => sockets.delete(upstream)).on("error", () => client.destroy());
      client.on("error", () => upstream.destroy());
      if (method === "CONNECT") client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (initial.length) upstream.write(initial);
      client.pipe(upstream).pipe(client);
    } catch (error) {
      reader.detach();
      if (!client.destroyed) client.end(`HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\npkm.realbrowser proxy: ${(error as Error).message}\n`);
    }
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as net.AddressInfo).port;
  return {
    port,
    get connections() { return state.connections; },
    close: () => new Promise<void>(resolve => { for (const s of sockets) s.destroy(); server.close(() => resolve()); }),
  };
}

export interface ExitCheck { ok: boolean; ip?: string; country?: string; latencyMs?: number; error?: string }

/**
 * GET `echoUrl` through the proxy and read the exit IP and country from its JSON (`ip` and `country` /
 * `country_code` / `countryCode`, as ipinfo.io, api.country.is and similar services answer).
 */
export async function checkExit(proxy: ProxyConfig, password: string | undefined, echoUrl: string, timeoutMs = 15_000): Promise<ExitCheck> {
  const started = Date.now();
  let socket: net.Socket | undefined;
  try {
    const u = new URL(echoUrl);
    if (!/^https?:$/.test(u.protocol)) throw new Error("the echo URL must be http(s)");
    const port = Number(u.port || (u.protocol === "https:" ? 443 : 80));
    socket = await dial(proxy, password, u.hostname, port, timeoutMs);
    if (u.protocol === "https:") {
      const plain = socket;
      socket = await new Promise<net.Socket>((resolve, reject) => {
        const s = tls.connect({ socket: plain, servername: net.isIP(u.hostname) ? undefined : u.hostname }, () => resolve(s));
        s.once("error", reject);
      });
    }
    const s = socket;
    s.write(`GET ${u.pathname}${u.search} HTTP/1.0\r\nHost: ${u.host}\r\nAccept: application/json\r\nUser-Agent: pkm.realbrowser\r\nConnection: close\r\n\r\n`);
    const body = await new Promise<string>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const timer = setTimeout(() => { s.destroy(); reject(new Error(`no answer from ${u.host} within ${timeoutMs} ms`)); }, timeoutMs);
      s.on("data", (c: Buffer) => { chunks.push(c); if (chunks.reduce((n, b) => n + b.length, 0) > 256 * 1024) s.destroy(); });
      s.on("end", () => { clearTimeout(timer); resolve(Buffer.concat(chunks).toString("utf8")); });
      s.on("close", () => { clearTimeout(timer); resolve(Buffer.concat(chunks).toString("utf8")); });
      s.on("error", e => { clearTimeout(timer); reject(e); });
      s.resume();
    });
    const split = body.indexOf("\r\n\r\n");
    const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(body)?.[1] ?? 0);
    if (status !== 200) throw new Error(`the echo service answered ${status || "nothing"}`);
    const json = JSON.parse(body.slice(split + 4));
    const ip = String(json.ip ?? json.query ?? "");
    const country = String(json.country ?? json.country_code ?? json.countryCode ?? "").toUpperCase();
    return { ok: !!ip, ip, ...(country.length === 2 ? { country } : {}), latencyMs: Date.now() - started };
  } catch (error) {
    return { ok: false, error: (error as Error).message, latencyMs: Date.now() - started };
  } finally {
    socket?.destroy();
  }
}
