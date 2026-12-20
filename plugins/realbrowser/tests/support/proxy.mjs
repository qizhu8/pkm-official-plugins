// A local test proxy: HTTP (CONNECT and absolute-form requests) and SOCKS5 (optional user/password), on one port each.
// Host names are resolved by the proxy through `hosts` (e.g. "site.test" → 127.0.0.1:<port>), so a browser that can
// reach "site.test" at all proves both routing and DNS went through the proxy. Every target is recorded.
import net from "node:net";

export async function startProxy({ hosts = {}, user, password } = {}) {
  const seen = [];
  const resolve = (host, port) => {
    const mapped = hosts[`${host}:${port}`] ?? hosts[host];
    if (mapped) return mapped;
    return { host, port };
  };
  const pipeTo = (client, host, port, head, onReady) => {
    seen.push(`${host}:${port}`);
    const target = resolve(host, port);
    // Only mapped names and IP literals: anything else fails at once (a browser's HTTPS upgrade attempt, say).
    if (!net.isIP(target.host)) { client.destroy(); return; }
    const upstream = net.connect(target.port, target.host, () => { onReady(); if (head?.length) upstream.write(head); client.pipe(upstream).pipe(client); });
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy()).on("close", () => upstream.destroy());
  };
  const http = net.createServer(client => {
    let buffer = Buffer.alloc(0);
    const onData = chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf("\r\n\r\n");
      if (end < 0) return;
      client.off("data", onData);
      client.pause();
      const head = buffer.subarray(0, end).toString("latin1");
      const rest = buffer.subarray(end + 4);
      const [method, target] = head.split("\r\n")[0].split(" ");
      if (user) {
        const auth = /proxy-authorization: basic (\S+)/i.exec(head)?.[1];
        if (Buffer.from(auth ?? "", "base64").toString() !== `${user}:${password}`) { client.end("HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic\r\n\r\n"); return; }
      }
      if (method === "CONNECT") {
        const [host, port] = target.split(":");
        pipeTo(client, host, Number(port), rest, () => client.write("HTTP/1.1 200 Connection Established\r\n\r\n"));
      } else {
        const u = new URL(target);
        const lines = head.split("\r\n");
        lines[0] = `${method} ${u.pathname}${u.search} HTTP/1.1`;
        pipeTo(client, u.hostname, Number(u.port || 80), Buffer.concat([Buffer.from(lines.join("\r\n") + "\r\n\r\n", "latin1"), rest]), () => {});
      }
    };
    client.on("data", onData).on("error", () => {});
  });
  const socks = net.createServer(client => {
    let buffer = Buffer.alloc(0), stage = "hello";
    const take = n => { const b = buffer.subarray(0, n); buffer = buffer.subarray(n); return b; };
    const onData = chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (stage === "hello") {
          if (buffer.length < 2 || buffer.length < 2 + buffer[1]) return;
          const methods = [...take(2 + buffer[1]).subarray(2)];
          if (user) { if (!methods.includes(2)) return client.end(Buffer.from([5, 0xff])); client.write(Buffer.from([5, 2])); stage = "auth"; }
          else { client.write(Buffer.from([5, 0])); stage = "connect"; }
        } else if (stage === "auth") {
          if (buffer.length < 2) return;
          const ul = buffer[1];
          if (buffer.length < 3 + ul || buffer.length < 3 + ul + buffer[2 + ul]) return;
          const b = take(3 + ul + buffer[2 + ul]);
          const u = b.subarray(2, 2 + ul).toString(), p = b.subarray(3 + ul).toString();
          if (u !== user || p !== password) return client.end(Buffer.from([1, 1]));
          client.write(Buffer.from([1, 0]));
          stage = "connect";
        } else if (stage === "connect") {
          if (buffer.length < 5) return;
          const atyp = buffer[3];
          const len = atyp === 1 ? 4 : atyp === 3 ? 1 + buffer[4] : 16;
          if (buffer.length < 4 + len + 2) return;
          const b = take(4 + len + 2);
          const host = atyp === 1 ? [...b.subarray(4, 8)].join(".") : atyp === 3 ? b.subarray(5, 5 + b[4]).toString() : "::1";
          const port = b.readUInt16BE(4 + len);
          client.off("data", onData);
          client.pause();
          stage = "done";
          pipeTo(client, host, port, buffer, () => client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])));
          return;
        } else return;
      }
    };
    client.on("data", onData).on("error", () => {});
  });
  const open = new Set();
  for (const server of [http, socks]) server.on("connection", s => { open.add(s); s.on("close", () => open.delete(s)); });
  const listen = server => new Promise(r => server.listen(0, "127.0.0.1", () => r(server.address().port)));
  const [httpPort, socksPort] = [await listen(http), await listen(socks)];
  return {
    httpPort, socksPort, seen,
    close: () => { for (const s of open) s.destroy(); return Promise.all([http, socks].map(s => new Promise(r => { s.close(() => r()); s.unref(); }))); },
  };
}
