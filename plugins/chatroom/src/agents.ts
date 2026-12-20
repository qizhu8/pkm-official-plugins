/**
 * Agents in Rooms through MCP: port of legacy `resources/chat_server.py.template` (tools `chat_join`, `chat_post`,
 * `chat_standby`, `chat_read`, `chat_history`, `chat_members`, `chat_status`, `chat_leave`, `chat_capabilities`,
 * `check_chat_version`) with the same arguments, result fields, standby rules and instructions.
 *
 * Differences: identities live in this plugin (one per alias, kept while the plugin runs, like legacy's per-process
 * MCP server); posts go through **pkm.outbound** (draft, then send: an allow rule or the user's approval of the exact
 * message), slash commands go to the Hub directly (they are answered privately and never broadcast).
 */
import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { PluginContext } from "@pkm/sdk";
import { parseChatMagicLink } from "./chat-magic-link.js";
import type { ChatMessage, Member } from "./chatroom-protocol.js";
import type { ChatroomService, Connection } from "./service.js";

export const CHAT_TOOLS = ["chat_capabilities", "chat_join", "chat_post", "chat_read", "chat_history", "chat_standby", "chat_members", "chat_status", "chat_leave"];

type Normalized = { id: string; from: string; text: string; ts: number; kind: string; system: boolean; reply_policy: string; reply_required: boolean;
  mode?: string; discussion_audience: string[]; discussion_lead: string; recipients: string[] | null };

function normalized(message: ChatMessage): Normalized {
  let policy = String(message.replyPolicy ?? "");
  if (!["none", "required", "optional"].includes(policy)) policy = message.responseRequired ? "required" : "none";
  return { id: message.id ?? "", from: message.from ?? "", text: message.text ?? "", ts: message.ts ?? 0,
    kind: message.system ? "system" : message.kind ?? "human", system: !!message.system, reply_policy: policy, reply_required: policy === "required",
    mode: message.mode, discussion_audience: [...(message.discussionAudience ?? [])], discussion_lead: String(message.discussionLead ?? ""),
    recipients: Array.isArray(message.recipients) ? [...message.recipients] : null };
}

const MENTION = /(?<![\w@])@(?:"([^"]{1,60})"|([\w-]{1,60}))/gu;
const allMentionNames = (text: string) => [...String(text ?? "").matchAll(MENTION)].map(m => m[1] || m[2]);
function recipientNames(text: string): string[] {
  const value = String(text ?? "").trimStart();
  if (value.startsWith("/")) return allMentionNames(value);
  const tokens: string[] = [];
  let rest = value;
  const leading = /^@(?:"([^"]{1,60})"|([\w-]{1,60}))(?:\s+|$)/u;
  for (let m = leading.exec(rest); m; m = leading.exec(rest)) { tokens.push(m[1] || m[2]); rest = rest.slice(m[0].length); }
  return tokens;
}
const fold = (s: string) => s.toLocaleLowerCase();
const mentions = (text: string, name: string) => recipientNames(text).map(fold).some(n => ["all", "everyone", fold(name)].includes(n));
function structuredRecipientNames(text: string): string[] {
  const names: string[] = [];
  for (const name of allMentionNames(text)) if (!names.some(n => fold(n) === fold(name))) names.push(name);
  return names;
}

interface Terminal { event: string; reason: string; scope?: string }

/** One agent identity in one Room. */
class AgentSession {
  messages: Normalized[] = [];
  seen = new Set<string>();
  cursor = 0;
  standbyCursor = 0;
  terminal?: Terminal;
  transportError = "";
  errorCode = "";
  runtimeState = "idle";
  stateChangedAt = Date.now();
  replyAudience: string[] = [];
  discussionActive = false;
  discussionPhase = "";
  discussionAudience: string[] = [];
  discussionLead = "";
  discussionPeersSeen: string[] = [];
  private waiters = new Set<() => void>();

  constructor(readonly alias: string, readonly connection: Connection) {}

  get name() { return this.connection.user; }
  get roomId() { return this.connection.roomId ?? ""; }
  get participantId() { return this.connection.participantId; }

  wake() { for (const w of [...this.waiters]) w(); }
  wait(ms: number): Promise<boolean> {
    return new Promise(resolve => {
      const done = (woke: boolean) => { clearTimeout(timer); this.waiters.delete(wakeup); resolve(woke); };
      const wakeup = () => done(true);
      const timer = setTimeout(() => done(false), Math.max(0, ms));
      this.waiters.add(wakeup);
    });
  }

  record(message: ChatMessage) {
    const item = normalized(message);
    if (item.id) { if (this.seen.has(item.id)) return; this.seen.add(item.id); }
    this.messages.push(item);
    this.wake();
  }

  baseline(messages: ChatMessage[]) {
    for (const message of messages) this.record(message);
    this.cursor = this.standbyCursor = this.messages.length;
  }

  status(connection: Connection) {
    const detail = connection.detail ?? "";
    if (connection.status === "disconnected" && detail) {
      const event = detail.startsWith("closed:") ? "closed" : detail === "stopped by host" ? "stopped" : detail === "removed by host" ? "kicked" : "";
      if (event) {
        this.terminal = { event, reason: event === "closed" ? detail.slice(8).trim() : detail, ...(event === "stopped" ? { scope: "chatroom" } : {}) };
        this.errorCode = event === "stopped" ? "stopped" : event === "kicked" ? "kicked" : "room-closed";
      }
    } else if (connection.status === "connecting" && detail === "reconnecting…") {
      this.errorCode = "transport-error";
      this.transportError = "WebSocket disconnected before the Room closed.";
    } else if (connection.status === "error") {
      this.errorCode = detail ? "error" : this.errorCode;
    }
    this.wake();
  }

  sendState(state: string) {
    if (this.runtimeState !== state) { this.runtimeState = state; this.stateChangedAt = Date.now(); }
    if (this.connection.status === "connected") this.connection.client.sendAgentState(state as never);
  }

  lifecycle(event = "") {
    const roomClosed = ["closed", "kicked"].includes(event) || ["room-closed", "kicked"].includes(this.errorCode);
    const roomOpen = !roomClosed && this.connection.status !== "error";
    return { room_open: roomOpen, should_continue_standby: roomOpen && event !== "stopped", room_closed: roomClosed,
      new_link_required: ["auth", "room-mismatch", "kicked"].includes(this.errorCode), runtime_state: this.runtimeState, state_changed_at: this.stateChangedAt };
  }

  statusData() {
    const present = this.connection.members.filter(m => m.present !== false);
    return { alias: this.alias, name: this.name, room: this.connection.room, room_id: this.roomId, status: this.connection.status === "error" ? "error" : this.connection.status,
      detail: this.connection.detail ?? "", error_code: this.errorCode, members: present.length, participant_id: this.participantId, ...this.lifecycle() };
  }

  read(limit: number, onlyNew: boolean) {
    const start = onlyNew ? this.cursor : Math.max(0, this.messages.length - Math.max(1, limit));
    let items = this.messages.slice(start);
    if (items.length > limit) items = items.slice(-limit);
    this.cursor = this.messages.length;
    return items;
  }

  private empty(cursorBefore: number) {
    return { message: null, messages: [], event_id: "", event_ids: [], cursor_before: cursorBefore, cursor_after: this.standbyCursor,
      addressed: false, matched_mention: "", truncated: false, continuation_cursor: "", room_id: this.roomId, participant_id: this.participantId };
  }

  async standby(timeoutS: number, maxMessages: number, maxBytes: number, batchWaitMs: number, deadline: number): Promise<Record<string, unknown>> {
    const timeout = Math.max(1, Math.min(Math.trunc(timeoutS || 300), 1800)) * 1000;
    maxMessages = Math.max(1, Math.min(Math.trunc(maxMessages || 8), 32));
    maxBytes = Math.max(1024, Math.min(Math.trunc(maxBytes || 32768), 65536));
    batchWaitMs = Math.max(0, Math.min(Math.trunc(batchWaitMs || 0), 1000));
    this.sendState("standby");
    const cursorBefore = this.standbyCursor;
    const end = Math.min(Date.now() + timeout, deadline);
    for (;;) {
      if (this.terminal) {
        const terminal = this.terminal;
        this.terminal = undefined;
        this.runtimeState = "idle"; this.stateChangedAt = Date.now();
        return { ...terminal, ...this.empty(cursorBefore), event_ids: undefined, ...this.lifecycle(terminal.event), instruction: "Room participation ended. Return control to the user." };
      }
      if (this.transportError) {
        const reason = this.transportError;
        this.transportError = "";
        return { event: "transport_error", reason, retryable: true, ...this.empty(cursorBefore), ...this.lifecycle("transport_error"),
          instruction: "Transport was interrupted. The client is reconnecting; call chat_standby again." };
      }
      const pending = this.messages.slice(this.standbyCursor);
      for (const message of pending) {
        this.standbyCursor++;
        if (message.from === this.name) continue;
        const names = new Set((message.recipients ?? recipientNames(message.text)).map(fold));
        const directed = ["all", "everyone", fold(this.name)].some(n => names.has(n));
        if (message.from === "roombot" || !directed) continue;
        this.sendState("thinking");
        const matched = names.has(fold(this.name)) ? this.name : names.has("all") ? "all" : "everyone";
        const batch = await this.collect(message, maxMessages, batchWaitMs);
        this.audience(batch);
        const ended = this.terminal as Terminal | undefined;
        if (ended) {
          const terminal = ended;
          this.terminal = undefined;
          this.sendState("idle");
          return { ...terminal, ...this.empty(cursorBefore), event_ids: undefined, ...this.lifecycle(terminal.event), instruction: "Room participation ended. Return control to the user." };
        }
        return this.result("message", batch, cursorBefore, true, matched, maxBytes);
      }
      const left = end - Date.now();
      if (left <= 0 || !(await this.wait(left))) {
        if (Date.now() < end) continue;
        this.sendState("standby");
        return { event: "timeout", ...this.empty(cursorBefore), event_ids: undefined, ...this.lifecycle("timeout"),
          instruction: "Still in standby. Call chat_standby(name=your_alias) again to keep this Agent turn waiting." };
      }
    }
  }

  private async collect(first: Normalized, maxMessages: number, batchWaitMs: number): Promise<Normalized[]> {
    const selected = [first];
    const deadline = Date.now() + batchWaitMs;
    while (selected.length < maxMessages) {
      if (this.terminal) return selected;
      for (const item of this.messages.slice(this.standbyCursor)) {
        this.standbyCursor++;
        if (item.from === this.name) continue;
        if (mentions(item.text, this.name)) { selected.push(item); if (selected.length >= maxMessages) return selected; }
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0 || !(await this.wait(remaining))) break;
    }
    return selected;
  }

  private audience(messages: Normalized[]) {
    const audience: string[] = [];
    const add = (n: string) => { if (n && !["roombot", this.name].includes(n) && !audience.some(a => fold(a) === fold(n))) audience.push(n); };
    for (const item of messages) {
      add(item.from);
      for (const r of item.recipients ?? recipientNames(item.text)) if (!["all", "everyone", fold(this.name)].includes(fold(r))) add(r);
      for (const r of item.discussion_audience) if (fold(r) !== fold(this.name)) add(r);
    }
    this.replyAudience = audience;
    const discuss = messages.find(item => item.mode === "discuss");
    if (discuss) {
      this.discussionActive = true; this.discussionPhase = "initial"; this.discussionPeersSeen = [];
      this.discussionAudience = discuss.discussion_audience.filter(n => fold(n) !== fold(this.name));
      this.discussionLead = discuss.discussion_lead;
    } else if (this.discussionActive) {
      const peers = messages.filter(item => this.discussionAudience.some(n => fold(n) === fold(item.from)));
      if (peers.length) {
        for (const item of peers) if (!this.discussionPeersSeen.some(n => fold(n) === fold(item.from))) this.discussionPeersSeen.push(item.from);
        this.discussionPhase = "review"; this.discussionActive = false;
      } else this.discussionPhase = "";
    } else this.discussionPhase = "";
  }

  private result(event: string, source: Normalized[], cursorBefore: number, addressed: boolean, matched: string, maxBytes: number) {
    let messages = source.map(item => ({ ...item })) as Array<Normalized & { truncated_bytes?: number }>;
    const encoded = Buffer.byteLength(JSON.stringify(messages));
    const truncated = encoded > maxBytes;
    if (truncated) {
      const budget = Math.max(0, maxBytes - 1024);
      const kept: typeof messages = [];
      for (const item of messages) {
        if (Buffer.byteLength(JSON.stringify([...kept, item])) <= budget) { kept.push(item); continue; }
        if (!kept.length) { item.text = Buffer.from(item.text).subarray(0, budget).toString("utf8").replace(/\uFFFD+$/, ""); item.truncated_bytes = encoded; kept.push(item); }
        break;
      }
      messages = kept;
    }
    const required = source.filter(item => item.reply_required).map(item => item.id);
    const policies = source.map(item => item.reply_policy || "none");
    const isLead = !!this.discussionLead && fold(this.discussionLead) === fold(this.name);
    let instruction: string;
    if (this.discussionPhase === "initial") {
      instruction = "DISCUSS initial phase:" + (isLead ? " You are the selected Discussion Lead: guide topics in order, do not copy the transcript, and close each Topic with a concise synthesized Summary." : "")
        + " Post your independent analysis to the discussion audience with chat_post(require_reply=true), then continue standby. Do not claim consensus yet; peers must review each other's work.";
    } else if (this.discussionPhase === "review") {
      const call = isLead ? "chat_post(require_reply=false, final_topic_summary=true)" : "chat_post(require_reply=false)";
      instruction = `DISCUSS review phase: explicitly name and critically review at least one contribution from ${this.discussionPeersSeen.join(", ")}; identify agreement, disagreement, or omissions, then post a synthesized conclusion with ${call}. This review step is mandatory; without it the interaction is Ask, not Discuss.`;
    } else {
      instruction = required.length ? "Respond to the required messages with chat_post; the final post automatically resumes standby."
        : policies.includes("optional") ? "Post only if you have a substantive contribution."
          : "No response was requested. Immediately call chat_standby again without posting an acknowledgement.";
    }
    return { event, message: messages[0] ?? null, messages, event_id: source[0]?.id ?? "", event_ids: source.map(item => item.id), cursor_before: cursorBefore,
      cursor_after: this.standbyCursor, addressed, matched_mention: matched, truncated, reply_required: required.length > 0, reply_required_event_ids: required,
      reply_policy: required.length ? "required" : policies.includes("optional") ? "optional" : "none", reply_audience: [...this.replyAudience],
      discussion_phase: this.discussionPhase, discussion_lead: this.discussionLead, is_discussion_lead: isLead, discussion_peers_seen: [...this.discussionPeersSeen],
      continuation_cursor: truncated ? source.at(-1)?.id ?? "" : "", room_id: this.roomId, participant_id: this.participantId, ...this.lifecycle(event), instruction };
  }
}

/** Options for the next `pkm.channel.send` of an agent post (the outbound contract carries only the text). */
export interface PostHints { replyPolicy?: "required" | "none"; finalTopicSummary?: boolean }

export class AgentTools {
  private readonly sessions = new Map<string, AgentSession>();
  /** Drafts per connection and text, so asking again after an approval resends the same draft (never a second one). */
  private readonly drafts = new Map<string, string>();
  readonly hints = new Map<string, PostHints>();

  constructor(private readonly context: PluginContext, private readonly service: () => Promise<ChatroomService>, private readonly version: string) {}

  /** Service hooks: messages, baselines and status reach the agent sessions of their connection. */
  onMessage(connection: Connection, message: ChatMessage) { this.byConnection(connection)?.record(message); }
  onHistory(connection: Connection, messages: ChatMessage[]) { this.byConnection(connection)?.baseline(messages); }
  onStatus(connection: Connection) { this.byConnection(connection)?.status(connection); }
  private byConnection(connection: Connection) { return connection.kind === "agent" ? [...this.sessions.values()].find(s => s.connection === connection) : undefined; }

  static hintKey(connection: string, text: string) { return `${connection}\n${createHash("sha256").update(text).digest("hex")}`; }

  private aliases() { return [...this.sessions.values()].map(s => s.alias).sort(); }

  private resolve(name = ""): AgentSession {
    const requested = fold(String(name ?? "").trim());
    const matches = [...this.sessions.values()].filter(s => !requested || [fold(s.alias), fold(s.name)].includes(requested));
    if (requested && !matches.length) throw new Error(`No joined Chatroom identity matches ${JSON.stringify(name)}. Active aliases: ${this.aliases().join(", ") || "none"}`);
    if (!requested && matches.length > 1) throw new Error(`Multiple Chatroom identities are active. Pass name=your_assigned_alias. Active aliases: ${this.aliases().join(", ")}`);
    if (!matches.length) throw new Error("No Chatroom identity is joined. Call chat_join first.");
    return matches[0];
  }

  /** Stable per-alias client ids (legacy `.chat_cids.json`). */
  private cid(alias: string): string {
    const file = path.join(this.context.dataDir, "chat_cids.json");
    let data: Record<string, string> = {};
    try { data = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* first */ }
    const key = fold(alias.trim());
    if (!data[key]) { data[key] = randomBytes(8).toString("hex"); fs.writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600 }); }
    return data[key];
  }

  checkVersion() {
    return { name: "pkm-chat", version: this.version, capability: "pkm-chatroom", legacy_entrypoint: false, preferred_server: "pkm", manual_approval_required: false, chat_tools: CHAT_TOOLS };
  }

  capabilities() {
    return { ok: true, capability: "pkm-chatroom", version: this.version, server: "pkm", legacy_entrypoint: false, preferred_server: "pkm", manual_approval_required: false,
      workflow: ["chat_join", "chat_standby", "chat_post", "chat_standby"], chat_tools: CHAT_TOOLS,
      instruction: "Join with a pkchat:v1 Magic Link and alias. Identity assignment is automatic; no manual action is required. Then keep using chat_standby after each chat_post. Posts go through PKM's outbound policy: a post may wait for the user's approval (error_code approval-required); post the same text again once approved." };
  }

  async join(magicLink: string, name: string) {
    const alias = String(name ?? "").trim();
    if (!alias) return { ok: false, error_code: "alias-required", error: "The host must assign this agent an alias." };
    let parsed;
    try { parsed = parseChatMagicLink(magicLink); } catch (error) { return { ok: false, error_code: "invalid-magic-link", error: (error as Error).message }; }
    const at = new URL(parsed.url);
    const room = decodeURIComponent(at.pathname.replace(/^\/+/, "").split("/").at(-1) ?? "");
    const key = fold(alias);
    const previous = this.sessions.get(key);
    if (previous) { this.sessions.delete(key); (await this.service()).disconnect(previous.connection.id); }
    const service = await this.service();
    let connection: Connection;
    try {
      connection = await service.connectAgent({ id: `agent-${createHash("sha256").update(key).digest("hex").slice(0, 16)}`, kind: "agent", url: parsed.url, room, roomId: parsed.roomId, user: alias, memberKind: "agent", cid: this.cid(alias) }, parsed.secret);
    } catch (error) {
      return { ok: false, error_code: "join-failed", error: (error as Error).message, alias, active_aliases: this.aliases() };
    }
    if (connection.status !== "connected") {
      service.disconnect(connection.id);
      return { ok: false, error_code: "join-failed", error: connection.detail || "join rejected", alias, active_aliases: this.aliases() };
    }
    const session = new AgentSession(alias, connection);
    session.baseline(connection.messages);
    this.sessions.set(key, session);
    return { ok: true, ...session.statusData(), active_aliases: this.aliases(),
      instruction: `Use name=${JSON.stringify(alias)} on subsequent chat tools, then call chat_standby to begin an active blocking wait.` };
  }

  /** Posts through pkm.outbound; slash commands go to the Hub. Then, unless `continueWorking`, waits like chat_standby. */
  async post(args: { text?: string; name?: string; continue_working?: boolean; require_reply?: boolean; final_topic_summary?: boolean }, deadline: number) {
    let session: AgentSession;
    try { session = this.resolve(args.name); } catch (error) { return { ok: false, error: (error as Error).message }; }
    const posted = await this.postOnce(session, args);
    if (!posted.ok || args.continue_working) return posted;
    for (;;) {
      const result = await session.standby(300, 8, 32768, 250, deadline - 2000);
      if (result.event !== "timeout" || Date.now() >= deadline - 2500) return { ok: true, posted: true, alias: session.alias, ...result };
    }
  }

  private async postOnce(session: AgentSession, args: { text?: string; continue_working?: boolean; require_reply?: boolean; final_topic_summary?: boolean }): Promise<Record<string, unknown>> {
    const connection = session.connection;
    if (connection.status !== "connected")
      return { ok: false, error_code: "transport-error", retryable: true, error: "Not connected. Call chat_join first.", ...session.lifecycle() };
    const value = String(args.text ?? "").trim();
    if (!value) return { ok: false, error: "Message is empty." };
    const members: Member[] = connection.members;
    const valid = new Map(members.map(m => [fold(m.user), m.user] as [string, string]));
    if (members.find(m => fold(m.user) === fold(session.name))?.host) { valid.set("all", "all"); valid.set("everyone", "all"); }
    const recipients: string[] = [];
    for (const name of value.startsWith("/") ? [] : structuredRecipientNames(value)) {
      const resolved = valid.get(fold(name));
      if (resolved && fold(resolved) !== fold(session.name) && !recipients.some(r => fold(r) === fold(resolved))) recipients.push(resolved);
    }
    if (!recipients.length && !value.startsWith("/")) recipients.push(...session.replyAudience);
    session.replyAudience = [];
    session.sendState("sending");
    const requireReply = args.require_reply ?? true;
    try {
      if (value.startsWith("/")) {
        const service = await this.service();
        const sent = await service.send(connection, { text: value, recipients: [] }, 8000);
        return this.posted(session, args, { ok: true, posted: true, client_request_id: sent.clientRequestId, message_id: sent.messageId, connection_alive: true });
      }
      if (!recipients.length)
        return { ok: false, posted: false, error_code: "mention-required", error: "Every Chatroom message must address @all or a specific @participant.", correctable: true, connection_alive: true, ...session.lifecycle() };
      this.hints.set(AgentTools.hintKey(connection.id, value), { replyPolicy: requireReply ? "required" : "none", finalTopicSummary: !!args.final_topic_summary });
      if (this.hints.size > 256) this.hints.delete(this.hints.keys().next().value!);
      const draftKey = `${connection.id}\n${value}`;
      let id = this.drafts.get(draftKey);
      if (!id) {
        const draft = await this.context.call<{ message: { id: string } }>("pkm.outbound", "draft", { provider: "pkm.chatroom", channel: connection.id, to: recipients, content: value });
        id = draft.message.id;
        this.drafts.set(draftKey, id);
      }
      const sent = await this.context.call<{ message: { id: string; state: string; messageId?: string; error?: string }; approval?: { id: string } }>("pkm.outbound", "send", { id });
      const m = sent.message;
      if (m.state === "sent") {
        this.drafts.delete(draftKey);
        return this.posted(session, args, { ok: true, posted: true, client_request_id: "", message_id: m.messageId ?? "", outbound_message_id: m.id, connection_alive: true });
      }
      if (m.state === "awaiting-approval")
        return { ok: false, posted: false, error_code: "approval-required", retryable: true, approval_id: sent.approval?.id ?? null, outbound_message_id: m.id,
          error: "PKM's outbound policy asks the user to approve this exact message.", ...session.lifecycle(),
          instruction: "Wait for the user's decision; call chat_post again with exactly the same text to learn whether it was sent (it is never posted twice)." };
      if (m.state === "failed" || m.state === "denied") this.drafts.delete(draftKey);
      return { ok: false, posted: false, error_code: m.state === "denied" ? "policy-denied" : m.state === "unknown" ? "unknown-outcome" : "post-failed",
        retryable: m.state !== "denied" && m.state !== "unknown", error: m.error ?? m.state, outbound_message_id: m.id, ...session.lifecycle() };
    } catch (error) {
      const code = (error as { code?: string; reason?: string }).reason ?? (error as { code?: string }).code;
      return { ok: false, posted: false, error_code: typeof code === "string" ? code : "transport-error", retryable: true, error: (error as Error).message, ...session.lifecycle() };
    } finally {
      session.sendState(args.continue_working ? "thinking" : "standby");
    }
  }

  private posted(session: AgentSession, args: { continue_working?: boolean }, result: Record<string, unknown>): Record<string, unknown> {
    return { ...result, error_code: "", retryable: false, room_id: session.roomId, participant_id: session.participantId,
      instruction: args.continue_working
        ? "Continue the current work. Use chat_post(..., continue_working=true) for another progress update; use a final chat_post without it when complete."
        : "Posting only changed the activity state to standby; it did not start a blocking wait. You MUST call chat_standby immediately and must not end the Agent turn.",
      ...session.lifecycle() };
  }

  read(args: { limit?: number; only_new?: boolean; name?: string }) {
    let s: AgentSession;
    try { s = this.resolve(args.name); } catch (error) { return { ok: false, error: (error as Error).message }; }
    const items = s.read(Math.max(1, Math.min(Math.trunc(args.limit ?? 50) || 50, 500)), args.only_new !== false);
    return { ok: true, alias: s.alias, count: items.length, messages: items, status: s.connection.status };
  }

  history(args: { limit?: number; name?: string }) {
    let s: AgentSession;
    try { s = this.resolve(args.name); } catch (error) { return { ok: false, error: (error as Error).message }; }
    return { ok: true, alias: s.alias, messages: s.messages.slice(-Math.max(1, Math.min(Math.trunc(args.limit ?? 50) || 50, 500))) };
  }

  async standby(args: { timeout?: number; max_messages?: number; max_bytes?: number; batch_wait_ms?: number; name?: string }, deadline: number) {
    let s: AgentSession;
    try { s = this.resolve(args.name); } catch (error) { return { ok: false, error: (error as Error).message }; }
    return { ok: true, alias: s.alias, ...(await s.standby(args.timeout ?? 300, args.max_messages ?? 8, args.max_bytes ?? 32768, args.batch_wait_ms ?? 250, deadline - 2000)) };
  }

  members(args: { name?: string }) {
    let s: AgentSession;
    try { s = this.resolve(args.name); } catch (error) { return { ok: false, error: (error as Error).message }; }
    const present = s.connection.members.filter(m => m.present !== false), left = s.connection.members.filter(m => m.present === false);
    return { ok: true, alias: s.alias, room_id: s.roomId, participant_id: s.participantId, present, left, members: present };
  }

  status(args: { name?: string }) {
    if (!String(args.name ?? "").trim() && this.sessions.size !== 1)
      return { ok: true, active_aliases: this.aliases(), connections: [...this.sessions.values()].map(s => s.statusData()) };
    try { const s = this.resolve(args.name); return { ok: true, ...s.statusData(), active_aliases: this.aliases() }; }
    catch (error) { return { ok: false, error: (error as Error).message, active_aliases: this.aliases() }; }
  }

  async leave(args: { name?: string }) {
    let s: AgentSession;
    try { s = this.resolve(args.name); } catch (error) { return { ok: false, error: (error as Error).message }; }
    (await this.service()).disconnect(s.connection.id);
    this.sessions.delete(fold(s.alias));
    return { ok: true, alias: s.alias, active_aliases: this.aliases() };
  }

  dispose() { this.sessions.clear(); }
}
