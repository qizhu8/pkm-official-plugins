/**
 * Outbound TCP for a sandboxed plugin. The kernel gives a confined plugin no network of its own; hosts listed in the
 * manifest's `permissions.network.allow` are reached through the kernel egress proxy (one `CONNECT` tunnel per
 * connection, allowlisted and logged by the kernel):
 *
 * - bubblewrap: `HTTP_PROXY` names the proxy on the plugin's loopback;
 * - landlock: the plugin host's default `http` agent opens tunnels over connections the kernel pushes in;
 * - unconfined (tests, `--sandbox off`, exempt first-party): a direct connection.
 *
 * The same file is shipped by plugins/portal-network and plugins/chatroom.
 */
import http from "node:http";
import net from "node:net";

const MAX_HEAD = 16 * 1024;

export function egressConnect(host: string, port: number, timeoutMs = 10_000): Promise<net.Socket> {
  if (process.env.PKM_PROXY_FD) {
    const agent = http.globalAgent as unknown as { createConnection(options: object, callback: (error: Error | null, socket?: net.Socket) => void): unknown };
    return new Promise((resolve, reject) => {
      agent.createConnection({ host, port }, (error, socket) => error || !socket ? reject(error ?? new Error("no egress socket")) : resolve(socket));
    });
  }
  const proxy = process.env.HTTP_PROXY || process.env.http_proxy;
  if (proxy) return tunnel(new URL(proxy), host, port, timeoutMs);
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const timer = setTimeout(() => socket.destroy(Object.assign(new Error(`connect ETIMEDOUT ${host}:${port}`), { code: "ETIMEDOUT" })), timeoutMs);
    socket.once("connect", () => { clearTimeout(timer); socket.off("error", reject); resolve(socket); });
    socket.once("error", error => { clearTimeout(timer); reject(error); });
  });
}

function tunnel(proxy: URL, host: string, port: number, timeoutMs: number): Promise<net.Socket> {
  const target = host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: proxy.hostname, port: Number(proxy.port) || 80 });
    let head = Buffer.alloc(0);
    const timer = setTimeout(() => fail(Object.assign(new Error(`egress: no answer for ${target}`), { code: "ETIMEDOUT" })), timeoutMs);
    const fail = (error: Error) => { clearTimeout(timer); socket.destroy(); reject(error); };
    const onData = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) { if (head.length > MAX_HEAD) fail(new Error("egress: proxy response head too large")); return; }
      clearTimeout(timer);
      socket.off("data", onData).off("error", fail).off("end", onEnd);
      socket.pause();
      const status = Number(head.subarray(0, end).toString("latin1").split(" ")[1]);
      if (status !== 200) {
        const body = head.subarray(end + 4).toString("utf8").trim();
        return fail(Object.assign(new Error(body || `egress: proxy answered ${status} for ${target}`), { code: status === 403 ? "EACCES" : "ECONNREFUSED" }));
      }
      if (head.length > end + 4) socket.unshift(head.subarray(end + 4));
      resolve(socket);
    };
    const onEnd = () => fail(Object.assign(new Error(`egress: proxy closed the tunnel to ${target}`), { code: "ECONNRESET" }));
    socket.on("data", onData).once("end", onEnd).once("error", fail);
    socket.once("connect", () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
  });
}

/** True when the plugin runs inside the OS sandbox, where nothing outside it can connect to a port it listens on. */
export const sandboxed = () => !!process.env.PKM_SANDBOX && process.env.PKM_SANDBOX !== "off";

/** The allowlist entry (`host:port`) a `ws:`/`wss:` URL needs. */
export function egressEntry(url: string): string {
  const target = new URL(url);
  const port = Number(target.port) || (target.protocol === "wss:" ? 443 : 80);
  const host = target.hostname.replace(/^\[|\]$/g, "");
  return host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
}
