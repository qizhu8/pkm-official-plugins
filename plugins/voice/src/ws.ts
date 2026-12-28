/**
 * Minimal WebSocket server (RFC 6455) over plain sockets, so the plugin bundles no third-party code: text and binary
 * messages, fragmentation, ping/pong, close codes and reasons, a payload limit. From PKM's plugins/chatroom, without the
 * client half (plugins never import each other).
 */
import { EventEmitter } from "node:events";
import crypto from "node:crypto";
import type http from "node:http";
import type net from "node:net";

const CONNECTING = 0, OPEN = 1, CLOSING = 2, CLOSED = 3;
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

const acceptKey = (key: string) => crypto.createHash("sha1").update(key + GUID).digest("base64");

/**
 * One WebSocket. Events: `open`, `message` (data: Buffer, isBinary), `ping`, `pong`, `close` (code, reason: Buffer),
 * `error` (only emitted when someone listens).
 */
export class WsConnection extends EventEmitter {
  readyState = CONNECTING;
  private socket?: net.Socket;
  private buffer: Buffer = Buffer.alloc(0);
  private fragments: Buffer[] = [];
  private fragmentOpcode = 0;
  private fragmentBytes = 0;
  private closeSent = false;
  private closeCode = 1006;
  private closeReason: Buffer = Buffer.alloc(0);
  private closeTimer?: NodeJS.Timeout;

  constructor(private readonly isClient: boolean, private readonly maxPayload = 100 * 1024 * 1024) { super(); }

  get bufferedAmount(): number { return this.socket?.writableLength ?? 0; }

  /** Takes over a socket whose HTTP upgrade is done; `head` holds bytes that arrived after the handshake. */
  attach(socket: net.Socket, head?: Buffer): void {
    if (this.readyState !== CONNECTING) { socket.destroy(); return; }
    this.socket = socket;
    this.readyState = OPEN;
    socket.setNoDelay?.(true);
    socket.on("data", (data: Buffer) => this.onData(data));
    socket.on("close", () => this.finish());
    socket.on("end", () => { if (this.readyState === OPEN) this.readyState = CLOSING; socket.end(); });
    socket.on("error", error => this.fail(error));
    this.emit("open");
    if (head?.length) this.onData(head);
    socket.resume();
  }

  /** Bytes read together with the HTTP upgrade. */
  feed(data: Buffer): void { if (this.readyState === OPEN) this.onData(data); }

  /** Emits `error` and `close` for a connection that never opened. */
  abort(error: Error): void {
    if (this.readyState === CLOSED) return;
    this.fail(error);
    this.readyState = CLOSED;
    this.emit("close", 1006, Buffer.alloc(0));
  }

  send(data: string | Buffer, callback?: (error?: Error) => void): void {
    if (this.readyState !== OPEN || !this.socket) { callback?.(new Error("WebSocket is not open")); return; }
    this.write(typeof data === "string" ? 0x1 : 0x2, typeof data === "string" ? Buffer.from(data, "utf8") : data, callback);
  }

  ping(data: Buffer = Buffer.alloc(0)): void { if (this.readyState === OPEN) this.write(0x9, data); }

  close(code = 1000, reason = ""): void {
    if (this.readyState === CLOSED) return;
    if (this.readyState === CONNECTING) { this.abort(new Error("WebSocket was closed before the connection was established")); return; }
    this.readyState = CLOSING;
    this.sendClose(code, Buffer.from(reason, "utf8"));
    this.armCloseTimer();
  }

  terminate(): void {
    if (this.readyState === CONNECTING) { this.abort(new Error("WebSocket was closed before the connection was established")); return; }
    this.socket?.destroy();
  }

  private armCloseTimer(): void {
    this.closeTimer ??= setTimeout(() => this.socket?.destroy(), 2000);
    this.closeTimer.unref?.();
  }

  private fail(error: Error): void { if (this.listenerCount("error")) this.emit("error", error); }

  private sendClose(code: number, reason: Buffer): void {
    if (this.closeSent || !this.socket) return;
    this.closeSent = true;
    const body = code === 1005 ? Buffer.alloc(0) : Buffer.concat([Buffer.from([code >> 8, code & 0xff]), reason.subarray(0, 123)]);
    this.write(0x8, body);
  }

  private protocolError(code: number, message: string): void {
    this.closeCode = code;
    this.closeReason = Buffer.from(message);
    this.sendClose(code, this.closeReason);
    this.readyState = CLOSING;
    this.socket?.end();
    this.armCloseTimer();
  }

  private write(opcode: number, payload: Buffer, callback?: (error?: Error) => void): void {
    const length = payload.length;
    const extra = length < 126 ? 0 : length < 65536 ? 2 : 8;
    const maskBytes = this.isClient ? 4 : 0;
    const frame = Buffer.allocUnsafe(2 + extra + maskBytes + length);
    frame[0] = 0x80 | opcode;
    frame[1] = (this.isClient ? 0x80 : 0) | (length < 126 ? length : length < 65536 ? 126 : 127);
    if (extra === 2) frame.writeUInt16BE(length, 2);
    else if (extra === 8) { frame.writeUInt32BE(Math.floor(length / 2 ** 32), 2); frame.writeUInt32BE(length >>> 0, 6); }
    const at = 2 + extra;
    if (this.isClient) {
      const mask = crypto.randomBytes(4);
      mask.copy(frame, at);
      for (let i = 0; i < length; i++) frame[at + 4 + i] = payload[i] ^ mask[i & 3];
    } else payload.copy(frame, at);
    this.socket!.write(frame, callback ? (error?: Error | null) => callback(error ?? undefined) : undefined);
  }

  private onData(data: Buffer): void {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, data]) : data;
    while (this.readyState === OPEN || this.readyState === CLOSING) {
      const buf = this.buffer;
      if (buf.length < 2) return;
      const fin = (buf[0] & 0x80) !== 0, opcode = buf[0] & 0x0f, masked = (buf[1] & 0x80) !== 0;
      if (buf[0] & 0x70) return this.protocolError(1002, "RSV bits set");
      if (masked === this.isClient) return this.protocolError(1002, masked ? "masked server frame" : "unmasked client frame");
      let length = buf[1] & 0x7f, offset = 2;
      if (length === 126) { if (buf.length < 4) return; length = buf.readUInt16BE(2); offset = 4; }
      else if (length === 127) {
        if (buf.length < 10) return;
        const high = buf.readUInt32BE(2);
        if (high > 0x1fffff) return this.protocolError(1009, "frame too large");
        length = high * 2 ** 32 + buf.readUInt32BE(6); offset = 10;
      }
      if (opcode >= 0x8) { if (!fin || length > 125) return this.protocolError(1002, "invalid control frame"); }
      else if (length + this.fragmentBytes > this.maxPayload) return this.protocolError(1009, "Max payload size exceeded");
      const total = offset + (masked ? 4 : 0) + length;
      if (buf.length < total) return;
      let payload = Buffer.from(buf.subarray(offset + (masked ? 4 : 0), total));
      if (masked) { const mask = buf.subarray(offset, offset + 4); for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3]; }
      this.buffer = buf.subarray(total);
      if (opcode === 0x0) {
        if (!this.fragmentOpcode) return this.protocolError(1002, "unexpected continuation");
        this.fragments.push(payload); this.fragmentBytes += payload.length;
        if (fin) {
          payload = Buffer.concat(this.fragments);
          const kind = this.fragmentOpcode;
          this.fragments = []; this.fragmentBytes = 0; this.fragmentOpcode = 0;
          this.deliver(kind, payload);
        }
      } else if (opcode === 0x1 || opcode === 0x2) {
        if (this.fragmentOpcode) return this.protocolError(1002, "expected continuation");
        if (fin) this.deliver(opcode, payload);
        else { this.fragmentOpcode = opcode; this.fragments = [payload]; this.fragmentBytes = payload.length; }
      } else if (opcode === 0x8) {
        this.closeCode = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
        this.closeReason = payload.subarray(2);
        this.sendClose(this.closeCode === 1005 ? 1000 : this.closeCode, Buffer.alloc(0));
        this.readyState = CLOSING;
        this.socket?.end();
        this.armCloseTimer();
        return;
      } else if (opcode === 0x9) { this.write(0xa, payload); this.emit("ping", payload); }
      else if (opcode === 0xa) this.emit("pong", payload);
      else return this.protocolError(1002, "unknown opcode");
    }
  }

  private deliver(opcode: number, payload: Buffer): void { if (this.readyState === OPEN) this.emit("message", payload, opcode === 0x2); }

  private finish(): void {
    if (this.closeTimer) clearTimeout(this.closeTimer);
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSED;
    this.emit("close", this.closeCode, this.closeReason);
  }
}

/**
 * Accepts WebSocket upgrades on an HTTP server. `accept(request)` may refuse with an HTTP status. `onConnection` runs
 * before any frame is read (socket data arrives on later ticks), so its listeners see every message.
 */
export function acceptWebSockets(server: http.Server, options: { maxPayload?: number; accept?: (request: http.IncomingMessage) => number | undefined;
  /** Extra headers of the 101 response (e.g. which PKM network and broker answered). */
  headers?: (request: http.IncomingMessage) => Record<string, string> },
  onConnection: (ws: WsConnection, request: http.IncomingMessage) => void): void {
  server.on("upgrade", (request: http.IncomingMessage, socket: net.Socket, head: Buffer) => {
    socket.on("error", () => socket.destroy());
    const key = request.headers["sec-websocket-key"];
    const refuse = (status: number, text: string) => { socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); };
    if (request.method !== "GET" || String(request.headers.upgrade ?? "").toLowerCase() !== "websocket" || typeof key !== "string"
      || !/^[+/0-9A-Za-z]{22}==$/.test(key) || request.headers["sec-websocket-version"] !== "13") return refuse(400, "Bad Request");
    const status = options.accept?.(request);
    if (status) return refuse(status, "Forbidden");
    const extra = Object.entries(options.headers?.(request) ?? {}).filter(([k, v]) => /^[A-Za-z0-9-]{1,64}$/.test(k) && /^[\x20-\x7e]{0,200}$/.test(v)).map(([k, v]) => `${k}: ${v}\r\n`).join("");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptKey(key)}\r\n${extra}\r\n`);
    const ws = new WsConnection(false, options.maxPayload);
    ws.attach(socket);
    onConnection(ws, request);
    if (head.length) ws.feed(head);
  });
}

/** A port the kernel listens on for the plugin (`context.network.listen`, SDK 1.18). */
export interface IngressListener {
  readonly port: number;
  readonly address: string;
  on(event: "connection", listener: (socket: net.Socket) => void): unknown;
  close(): Promise<void>;
}

/** Feeds the connections of an ingress listener to an HTTP server; `close` ends the listener and its connections. */
export function serveIngress(server: http.Server, listener: IngressListener): { close(): Promise<void> } {
  const sockets = new Set<net.Socket>();
  listener.on("connection", socket => {
    (socket as net.Socket & { pkmListenerPort?: number }).pkmListenerPort = listener.port;
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    server.emit("connection", socket);
  });
  // Connections end with the listener (the kernel only stops accepting): destroy them first, then close.
  return { close: async () => { for (const socket of sockets) socket.destroy(); await listener.close().catch(() => undefined); } };
}
