// Test support: a fake Bark server (push + register, records what it got) and a minimal plugin context for the
// service (in-memory store, stubbed capabilities, real loopback listening). Scratch folders go under tests/.scratch.
import http from "node:http";
import net from "node:net";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { createDecipheriv } from "node:crypto";

const scratchRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "../.scratch");

/** A bark-server stand-in. `fail` maps a device key to an error answer. */
export async function fakeBark({ fail = {} } = {}) {
  const pushes = [], registers = [];
  let next = 0;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const text = Buffer.concat(chunks).toString("utf8");
    const url = new URL(req.url, "http://x");
    const reply = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (url.pathname === "/push" && req.method === "POST") {
      const body = JSON.parse(text);
      pushes.push(body);
      const f = fail[body.device_key];
      if (f) return reply(f.status, { code: f.status, message: f.message.replace("{key}", body.device_key) });
      return reply(200, { code: 200, message: "success", timestamp: 1 });
    }
    if (url.pathname === "/register") {
      const token = url.searchParams.get("devicetoken");
      registers.push({ token, key: url.searchParams.get("key") });
      if (!token) return reply(400, { code: 400, message: "device token is empty" });
      const key = url.searchParams.get("key") || `Key${String(++next).padStart(4, "0")}abcdEFGH`;
      return reply(200, { code: 200, message: "success", data: { key, device_key: key, device_token: token, device_type: "ios" } });
    }
    reply(404, { code: 404, message: "not found" });
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, port: server.address().port, pushes, registers, close: () => new Promise(r => { server.closeAllConnections?.(); server.close(() => r()); }) };
}

/** Bark's decryption, as the app does it (for checking what PKM sent). */
export function decrypt(ciphertext, { algorithm, mode, key }, iv) {
  const name = `aes-${algorithm.slice(3)}-${mode}`;
  const data = Buffer.from(ciphertext, "base64");
  if (mode === "gcm") {
    const d = createDecipheriv(name, Buffer.from(key), Buffer.from(iv));
    d.setAuthTag(data.subarray(-16));
    return Buffer.concat([d.update(data.subarray(0, -16)), d.final()]).toString("utf8");
  }
  const d = createDecipheriv(name, Buffer.from(key), mode === "ecb" ? null : Buffer.from(iv));
  return Buffer.concat([d.update(data), d.final()]).toString("utf8");
}

/** An in-memory pkm.credentials: `approve: false` answers approval-required until `consent()` is called. */
export function fakeCredentials({ approve = true } = {}) {
  const creds = new Map();
  const state = { consented: approve, approvals: 0 };
  return {
    creds, state, consent: () => { state.consented = true; },
    methods: {
      create: p => { const id = `c${creds.size + 1}-${Date.now()}`; creds.set(id, structuredClone({ ...p, id })); return { credential: { id } }; },
      rotate: p => { creds.get(p.id).secret = structuredClone(p.secret); return { credential: { id: p.id } }; },
      delete: p => { creds.delete(p.id); return { deleted: true }; },
      inject: p => {
        const c = creds.get(p.credential);
        if (!c) throw new Error(`no credential ${p.credential}`);
        if (!c.scope.domains.includes(p.domain)) throw new Error("credential-scope");
        if (!state.consented) { state.approvals++; return { state: "approval-required", approval: { id: "ap-keys" } }; }
        return { state: "done", value: c.secret.token };
      },
    },
  };
}

/** A plugin context for `new Phone(ctx, fetch, now)`. `stubs`: capability → method → fn(params). */
export function fakeContext(stubs = {}) {
  const data = new Map();
  const events = [];
  fs.mkdirSync(scratchRoot, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(scratchRoot, "ctx-"));
  const store = {
    get: async key => ({ value: data.has(key) ? structuredClone(data.get(key)) : null, version: 0 }),
    list: async ({ prefix = "", limit = 100, after } = {}) => {
      const keys = [...data.keys()].filter(k => k.startsWith(prefix) && (!after || k > after)).sort();
      const page = keys.slice(0, limit);
      return { entries: page.map(key => ({ key, value: structuredClone(data.get(key)) })), next: keys.length > limit ? page.at(-1) : null };
    },
    commit: async ({ changes = [], events: ev = [] }) => {
      for (const { key, value } of changes) value === null ? data.delete(key) : data.set(key, structuredClone(value));
      events.push(...ev);
      return { version: 1 };
    },
  };
  const listeners = [];
  return {
    id: "pkm.phone-notify", dataDir, manifest: { id: "pkm.phone-notify" }, store, events, data,
    log: { info() {}, warn() {}, error() {} },
    timers: { set: async () => ({}) },
    publish: async () => {},
    links: { open: async () => ({}) },
    call: async (cap, method, params) => {
      const fn = stubs[cap]?.[method];
      if (!fn) throw Object.assign(new Error(`no provider for ${cap}.${method}`), { reason: "unavailable" });
      return fn(params);
    },
    network: {
      listen: async () => {
        const handlers = [];
        const server = net.createServer(socket => handlers.forEach(h => h(socket)));
        await new Promise(r => server.listen(0, "127.0.0.1", r));
        const l = { id: "l1", address: "127.0.0.1", port: server.address().port, bind: "loopback", hosts: ["127.0.0.1"],
          on: (_e, h) => { handlers.push(h); return l; }, off: () => l, close: () => new Promise(r => server.close(() => r())) };
        listeners.push(l);
        return l;
      },
    },
    cleanup: async () => { for (const l of listeners) await l.close().catch(() => {}); fs.rmSync(dataDir, { recursive: true, force: true }); },
  };
}
