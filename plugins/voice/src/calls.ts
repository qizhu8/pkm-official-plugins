/**
 * The call page and who may open it. The page is served by this plugin on this computer only (127.0.0.1), because a
 * browser gives the microphone to a page at localhost, but never to a view inside VS Code. Through Remote-SSH, VS Code
 * forwards the port to the user's computer.
 *
 * A call begins with the user's click in PKM: that makes an address with a secret that works once and for two minutes. No
 * agent, plugin or paired phone can make one. The browser then asks the user for the microphone itself.
 */
import type { Where } from "./index.js";
import { PkmCallError, type PluginContext } from "@pkm/sdk";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { Brain, type Wanted } from "./brain.js";
import { Call, delays, type CallPage, type CallTools, type Mode } from "./call.js";
import type { Ear } from "./engine/client.js";
import { encode } from "./engine/frames.js";
import { KeepAlive } from "./keepalive.js";
import { ManagerCallee } from "./manager.js";
import { CallError, ChatCallee, RoomCallee, type Callee, type Target, type Usage } from "./minds.js";
import { acceptWebSockets, serveIngress, type WsConnection } from "./ws.js";

/** Always the same port when it is free: a browser remembers the microphone's permission for one address. */
export const PORTS = [47_880, 47_881, 47_882, 47_883, 47_884];
/** A page that did not ask for anything by then is not coming on this port. */
const UNREACHED_MS = 4000;
const TICKET_MS = 2 * 60_000, AWAY_MS = 20_000, REST_MS = 60_000, LONGEST_MS = 2 * 3600_000, LONGEST_TRY = 15 * 32_000;
const FILES: Record<string, string> = { "/": "call.html", "/call.js": "call.js", "/call-mic.js": "call-mic.js", "/call-level.js": "call-level.js", "/call-ask.js": "call-ask.js", "/pkm-ui/pkm-ui.css": "pkm-ui/pkm-ui.css", "/pkm-ui/codicon.css": "pkm-ui/codicon.css", "/pkm-ui/codicon.ttf": "pkm-ui/codicon.ttf",
  "/pkm-ui/pkm-ui.js": "pkm-ui/pkm-ui.js", "/locales/en.js": "locales/en.js", "/locales/zh-hans.js": "locales/zh-hans.js" };
const TYPES: Record<string, string> = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", ttf: "font/ttf" };
const LOCAL = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;

/** The colors of PKM where the user clicked, for the page in the browser. */
export interface Look { kind: string; vars: Record<string, string> }
export function lookOf(raw: unknown): Look {
  const r = (raw ?? {}) as { kind?: unknown; vars?: Record<string, unknown> }, vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(r.vars ?? {}).slice(0, 400)) if (/^--(?:vscode|pkm)-[\w-]{1,80}$/.test(k) && typeof v === "string" && /^[#\w(),.%"' /-]{1,160}$/.test(v) && !/url\(/i.test(v)) vars[k] = v;
  return { kind: ["vscode-light", "vscode-dark", "vscode-high-contrast", "vscode-high-contrast-light"].includes(String(r.kind)) ? String(r.kind) : "vscode-dark", vars };
}
interface Ticket { code: string; session: string; /** Null: only the microphone is tried. */ target: Target | null; name: string; look: Look; locale: string; until: number; used: boolean; opened: number; /** A browser asked for the page. */ reached: boolean; /** The model behind it; a room has none of its own. */ brain?: Brain }
export interface CallsDeps { /** A call began or ended. */ changed?(active: boolean): void; /** Where he is heard, when he chose another computer of his for it. */ heard?(): Where | null; tools(): CallTools; voiceReady(): Promise<boolean>; warm(): void; /** The model the user chose last in a call, for new Chats. */ wanted: { get(): Wanted | undefined; set(w: Wanted): Promise<void> }; takeBackMs?: number; holdMs?: number; joinMs?: number }

/** One sentence to try the microphone with: its words go back to the page while it is spoken, as in a call, and nothing is kept. */
class Try {
  private ear: Ear | null = null;
  private waiting: Buffer[] = [];
  private left = LONGEST_TRY;
  private over: { keep: boolean } | null = null;
  private answer: object | null = null;
  constructor(tools: CallTools, private readonly page: CallPage, log: (line: string) => void, private readonly where: () => Where | null = () => null) {
    const ear = tools.ear();
    if (!ear) { this.tell({ reason: "no-ear" }); return; }
    ear.start().then(() => {
      if (this.over && !this.over.keep) return;
      this.ear = ear.listen(e => {
        if (e.ev === "partial" && !this.over) this.page.send({ t: "trying", text: e.text.slice(0, 1000) });
        else if (e.ev === "final" || e.ev === "gone") { this.tell(e.ev === "final" ? { text: e.text.slice(0, 1000) } : { reason: "ear" }); this.close(); }
      }, "hold");
      this.ear.hold(true);
      for (const sound of this.waiting) this.ear.push(sound);
      this.waiting = [];
      if (this.over) this.ear.hold(false);
    }).catch(error => { log(`trying the microphone: ${(error as Error).message}`); this.tell({ reason: "ear" }); });
  }
  push(sound: Buffer) { if (this.over || (this.left -= sound.length) < 0) return; if (this.ear) this.ear.push(sound); else this.waiting.push(Buffer.from(sound)); }
  end(keep: boolean) { if (this.over) return; this.over = { keep }; if (!keep) this.close(); else if (this.answer) this.tell(this.answer); else this.ear?.hold(false); }
  /** The page waits for an answer only when the sentence is over. */
  private tell(answer: object) { if (!this.over) this.answer = answer; else if (this.over.keep) { const w = this.where(); this.page.send({ t: "tried", ...answer, ...(w ? { at: w.at, name: w.name } : {}) }); } }
  private close() { this.ear?.close(); this.ear = null; this.waiting = []; }
}

export class Calls {
  active: Call | null = null;
  last: { name: string; seconds: number; usage: Usage | null; delays: ReturnType<typeof delays> } | null = null;
  private ticket: Ticket | null = null;
  /** Ports a page was opened on and never came: a forward of a remote window that is dead, or another program on the user's computer. */
  private readonly dead = new Set<number>();
  private server: { port: number; close(): Promise<void> } | null = null;
  private opening: Promise<{ port: number }> | null = null;
  private socket: WsConnection | null = null;
  /** The page that has the call now. */
  private page: CallPage | null = null;
  private away: NodeJS.Timeout | null = null;
  private rest: NodeJS.Timeout | null = null;
  private starting = false;
  /** Whose page the running call belongs to. */
  private session = "";
  private readonly keep: KeepAlive;
  constructor(private readonly ctx: PluginContext, private readonly deps: CallsDeps) { this.keep = new KeepAlive(ctx, "voice.call"); }

  /** The user's click: an address for one call. */
  async open(target: Target | null, name: string, look: Look, locale: string): Promise<{ url: string }> {
    const before = this.ticket;
    if (before && this.server && !before.reached && !this.active && Date.now() - before.opened > UNREACHED_MS) { this.dead.add(this.server.port); await this.close(); }
    const { port } = await this.listen();
    const code = randomBytes(24).toString("base64url");
    const t: Ticket = this.ticket = { code, session: randomBytes(24).toString("base64url"), target, name, look, locale, until: Date.now() + TICKET_MS, used: false, opened: Date.now(), reached: false };
    // The manager has its own model: what is chosen here is not for other new Chats.
    if (target?.kind === "manager") t.brain = new Brain(this.ctx, async () => { const c = this.active?.callee, id = c instanceof ManagerCallee ? c.id : (await this.ctx.call<{ chatId?: string | null }>("pkm.chat", "manager.get", {})).chatId; if (!id) throw new Error("the manager was not opened yet"); return id; }, { get: () => undefined, set: async () => undefined });
    if (target?.kind === "chat") t.brain = new Brain(this.ctx, () => t.target?.kind === "chat" ? t.target.id : undefined, this.deps.wanted);
    this.restSoon(TICKET_MS + REST_MS);
    return { url: `http://127.0.0.1:${port}/#c=${code}` };
  }
  state() {
    const c = this.active;
    return { active: c ? { name: c.callee.name, kind: c.callee.kind, link: c.callee.link, seconds: c.seconds, usage: c.usage, state: c.now, delays: delays(c.timings), turns: c.timings.length } : null, last: this.last, unreached: !!this.ticket && !this.ticket.reached };
  }
  async hangUp() { await this.active?.end(); }

  // ---- the page ---------------------------------------------------------------------------------------------------
  private listen() { return this.server ? Promise.resolve(this.server) : this.opening ??= this.boot().finally(() => { this.opening = null; }); }
  private async boot() {
    const server = http.createServer((q, s) => this.serve(q, s));
    server.keepAliveTimeout = 5000;
    acceptWebSockets(server, { maxPayload: 256 * 1024, accept: q => q.url === "/call" && LOCAL.test(q.headers.host ?? "") && q.headers.origin === `http://${q.headers.host}` ? undefined : 403 }, ws => this.connected(ws));
    let listener;
    for (const port of [...PORTS.filter(p => !this.dead.has(p)), 0]) try { listener = await this.ctx.network.listen({ port, bind: "loopback" }); break; } catch (error) { if (port === 0) throw error; }
    const served = serveIngress(server, listener!);
    await this.keep.hold();
    return this.server = { port: listener!.port, close: async () => { await served.close(); server.close(); await this.keep.release(); } };
  }
  private serve(q: http.IncomingMessage, s: http.ServerResponse) {
    const host = q.headers.host ?? "", file = FILES[(q.url ?? "/").split("?")[0]];
    const headers = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "same-origin", "X-Frame-Options": "DENY", "Permissions-Policy": "microphone=(self), camera=(), geolocation=()",
      "Content-Security-Policy": `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' ws://${LOCAL.test(host) ? host : "127.0.0.1"}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` };
    // Another name for this address is a trick of a page elsewhere (DNS rebinding).
    if (!LOCAL.test(host) || q.method !== "GET" || !file) { s.writeHead(LOCAL.test(host) ? 404 : 403, headers); return void s.end(); }
    if (this.ticket) this.ticket.reached = true;
    fs.readFile(path.join(this.ctx.pluginDir, "ui", file), (error, data) => {
      if (error) { s.writeHead(404, headers); return void s.end(); }
      s.writeHead(200, { ...headers, "Content-Type": TYPES[file.split(".").pop()!] }); s.end(data);
    });
  }

  private connected(ws: WsConnection) {
    let ticket: Ticket | null = null;
    const page: CallPage = { send: (message, bytes) => { if (ws.readyState === 1) ws.send(bytes ? encode(message, bytes) : JSON.stringify(message)); } };
    let trying: Try | null = null;
    const late = setTimeout(() => ws.close(4001, "no hello"), 10_000);
    ws.on("error", () => undefined);
    ws.on("message", (data: Buffer, binary: boolean) => {
      if (binary) { if (trying) trying.push(data); else if (ticket) this.active?.sound(data); return; }
      let m: Record<string, any>;
      try { m = JSON.parse(data.toString("utf8")); } catch { return; }
      if (!ticket) {
        const t = this.ticket, fits = t && (typeof m.code === "string" && m.code === t.code && !t.used && Date.now() < t.until || typeof m.session === "string" && m.session === t.session && t.used);
        if (m.t !== "hello" || !fits) { page.send({ t: "refused" }); return ws.close(4003, "refused"); }
        clearTimeout(late);
        t.used = true; ticket = t;
        // The same call in another tab: the newest one has it.
        const before = this.socket; this.socket = ws;
        if (before && before !== ws) before.close(4002, "moved");
        if (this.away) clearTimeout(this.away);
        if (this.rest) clearTimeout(this.rest);
        void this.hello(t, page);
        return;
      }
      // The sound from here to "tried" is one sentence to try the microphone with; without `keep` nobody waits for its text.
      if (m.t === "try") { trying?.end(false); trying = this.active ? null : new Try(this.deps.tools(), page, line => this.ctx.log.warn(line), () => this.deps.heard?.() ?? null); return; }
      if (m.t === "tried") { trying?.end(m.keep === true); trying = null; return; }
      if (this.socket === ws) void this.message(ticket, page, m).catch(error => { this.ctx.log.warn(`the call page: ${(error as Error).message}`); page.send({ t: "problem", reason: "other" }); });
    });
    ws.on("close", () => {
      clearTimeout(late);
      trying?.end(false);
      if (this.socket !== ws) return;
      this.socket = null;
      this.active?.detach(page);
      // A page that is loaded again comes back at once; one that is closed hangs up.
      this.away = setTimeout(() => { void this.hangUp(); this.ticket = null; this.restSoon(REST_MS); }, AWAY_MS);
      this.away.unref?.();
    });
  }
  private async hello(t: Ticket, page: CallPage) {
    // The user calls somebody else: the call before is over.
    if (this.active && this.session !== t.session) await this.hangUp();
    this.deps.warm();
    page.send({ t: "hello", session: t.session, name: t.name, kind: t.target?.kind ?? "test", free: t.target?.kind === "manager", on: !!this.active && !this.active.ended, look: t.look, locale: t.locale, ear: !!this.deps.tools().ear(), voice: await this.deps.voiceReady(), heard: this.deps.heard?.() ?? null });
    this.page = page;
    this.heard();
    void this.tellSetup(t);
    if (this.active && !this.active.ended) this.active.attach(page);
  }
  /** Another computer hears him now, or this one again: the page says so. */
  heard() { const w = this.deps.heard?.() ?? null; this.page?.send({ t: "heard", on: w?.at === "server" ? w.name : null, where: w }); }
  /** Which model is behind the call, or who in a room. A Chat plugin that cannot tell leaves the page without it. */
  private async tellSetup(t: Ticket) {
    const callee = this.active?.callee;
    if (t.target?.kind === "room") return this.page?.send({ t: "setup", member: callee instanceof RoomCallee ? callee.member : t.target.member ?? "" });
    try { if (t.brain) this.page?.send({ t: "setup", ...await t.brain.setup() }); } catch (error) { this.ctx.log.warn(`the model of a call: ${(error as Error).message}`); }
  }
  private async message(t: Ticket, page: CallPage, m: Record<string, any>) {
    const call = this.active;
    switch (m.t) {
      case "start": return this.begin(t, page, m.mode === "free" ? "free" : "hold");
      case "mode": return call?.setMode(m.mode === "free" ? "free" : "hold");
      case "mute": return call?.setMuted(m.on === true);
      case "hold": return call?.hold(m.down === true);
      case "text": return call?.typed(String(m.text ?? ""));
      case "playing": return call?.playing(String(m.id), Math.min(5000, Math.max(0, Number(m.inMs) || 0)));
      case "played": return call?.played(String(m.id));
      case "stop": return call?.hush();
      case "take-back": return call?.takeBack();
      case "done": return call?.done();
      case "decide": return call?.decide(m.send === true);
      case "choices": return void page.send({ t: "choices", ...(t.brain ? await t.brain.choices().catch(() => ({ models: [], sizes: [] })) : { models: [], sizes: [] }) });
      // Only this message changes the model: the page has the user's session, and no word that is heard comes here.
      case "choose":
        if (!t.brain) return;
        try { await t.brain.choose(m); } catch (error) { this.ctx.log.warn(`choosing a model: ${(error as Error).message}`); page.send({ t: "problem", reason: "model" }); }
        return this.tellSetup(t);
      case "end": return this.hangUp();
    }
  }
  private async begin(t: Ticket, page: CallPage, mode: Mode) {
    if (this.starting || !t.target) return;
    this.starting = true;
    try {
      await this.active?.end();
      const callee: Callee = t.target.kind === "manager" ? await ManagerCallee.open(this.ctx, t.name) : t.target.kind === "chat" ? await ChatCallee.open(this.ctx, t.target.id, t.name, () => t.brain!.forNew()) : await RoomCallee.open(this.ctx, t.target);
      const call: Call = this.active = new Call(callee, this.deps.tools(), { takeBackMs: this.deps.takeBackMs, joinMs: this.deps.joinMs, holdMs: this.deps.holdMs, log: line => this.ctx.log.warn(`a call: ${line}`), onAnswer: () => void this.tellSetup(t), onEnd: () => {
        clearTimeout(longest);
        if (this.active === call) this.active = null;
        this.last = { name: callee.name, seconds: call.seconds, usage: call.usage, delays: delays(call.timings) };
        this.changed(); this.restSoon(REST_MS);
      } });
      this.session = t.session;
      const longest = setTimeout(() => void call.end(), LONGEST_MS);
      longest.unref?.();
      // A new Chat stays the one of this page, also when the user calls again.
      if (callee instanceof ChatCallee) { t.target = { kind: "chat", id: callee.id }; t.name = callee.name; }
      await call.start(mode);
      if (!call.ended) call.attach(page);
      void this.tellSetup(t);
      this.changed();
    } catch (error) {
      this.ctx.log.warn(`a call could not begin: ${(error as Error).message}`);
      page.send({ t: "refused-call", reason: error instanceof CallError || error instanceof PkmCallError ? error.reason ?? "other" : "other" });
    } finally { this.starting = false; }
  }
  private changed() { this.deps.changed?.(!!this.active); void this.ctx.publish("voice.call", { active: !!this.active }, { durable: false }).catch(() => undefined); }
  /** Without a page nothing listens on the port. */
  private restSoon(ms: number) {
    if (this.rest) clearTimeout(this.rest);
    this.rest = setTimeout(() => { if (this.socket || this.active || this.ticket && !this.ticket.used && Date.now() < this.ticket.until) return this.restSoon(REST_MS); void this.close(); }, ms);
    this.rest.unref?.();
  }
  async close() {
    for (const t of [this.away, this.rest]) if (t) clearTimeout(t);
    await this.hangUp().catch(() => undefined);
    this.ticket = null;
    const server = this.server; this.server = null;
    this.socket?.close(1001, "closed"); this.socket = null;
    await server?.close().catch(() => undefined);
  }
}
