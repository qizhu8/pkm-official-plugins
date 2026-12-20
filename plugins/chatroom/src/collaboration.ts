/**
 * Agents and Meetings in hosted Rooms (port of legacy extension.ts ChatRoomManager parts, chat-managed-agent-routing.ts,
 * chat-meeting-lifecycle.ts and meeting-state.ts):
 *
 * - **Managed agents**: a Room participant (kind agent, Room-scoped temporary identity) whose replies come from a PKM
 *   Chat agent session. Directed messages (`@name`, `@all`) are delivered to that session through `pkm.chat.inbox`
 *   (idempotent per message; `busy` keeps them queued until `chat.session.idle`); the turn's result
 *   (`chat.turn.completed`) is posted back as the agent through pkm.outbound.
 * - **Meetings**: a Host `Discuss` message starts the Room's Meeting (lead = the Discussion Lead), the following
 *   messages are recorded as opinions (the lead's final topic summary as the conclusion), the Meeting adjourns when the
 *   Room closes; the canonical state and Meeting Note keep the legacy layout and every change is published to the Room
 *   as `meeting.snapshot`.
 */
import type { PluginContext } from "@pkm/sdk";
import type { ChatTurnCompletedEvent } from "@pkm/sdk/contracts/chat-inbox";
import { messageAddressesManagedAgent } from "./chat-managed-agent-routing.js";
import { ChatMeetingLifecycle, isFinalLeadSummary } from "./chat-meeting-lifecycle.js";
import { BOT_NAME } from "./chat-commands.js";
import type { ChatMessage } from "./chatroom-protocol.js";
import { MeetingStateStore, type MeetingRoomSnapshot } from "./meeting-state.js";
import type { ChatroomService, Connection } from "./service.js";

interface ManagedAgent {
  id: string;
  name: string;
  role: string;
  sessionId: string;
  roomId: string;
  hostConnection: string;
  connection?: Connection;
  messages: ChatMessage[];
  pending: ChatMessage[];
  current?: { workItemId: string; message: ChatMessage };
  status: string;
}

const promptOf = (name: string, role: string) =>
  `You are ${name}, a participant in a PKM Chatroom${role ? ` with the role: ${role}` : ""}. Keep replies concise and address the people you answer with @name.`;

export class RoomCollaboration {
  private readonly agents = new Map<string, ManagedAgent>();
  readonly meetings: MeetingStateStore;
  private readonly lifecycle: ChatMeetingLifecycle;
  private readonly synced = new Set<string>();

  constructor(private readonly context: PluginContext, private readonly service: () => Promise<ChatroomService>, roomsDir: string) {
    const notes = {
      // Meeting Notes are Root notes: written through pkm.root in order, best effort (the canonical state is the record).
      queue: Promise.resolve() as Promise<unknown>,
      write(relative: string, body: string) { this.queue = this.queue.then(() => context.call("pkm.root", "write", { path: `notes/${relative}`, text: body })).catch(error => context.log.warn(`Meeting Note: ${String(error)}`)); },
      remove(relative: string) { this.queue = this.queue.then(() => context.call("pkm.root", "delete", { path: `notes/${relative}` })).catch(() => undefined); },
    };
    this.meetings = new MeetingStateStore(roomsDir, "", undefined, notes);
    this.lifecycle = new ChatMeetingLifecycle(this.meetings);
  }

  // ---- managed agents ----

  async add(input: { connection: string; name: string; role?: string; sessionId: string }) {
    const service = await this.service();
    const host = service.connection(input.connection);
    if (host.kind !== "hosted" || !host.roomId) throw new Error("Managed agents join Rooms this PKM hosts.");
    const name = String(input.name ?? "").trim().slice(0, 60);
    if (!name || !input.sessionId) throw new Error("name and sessionId (a PKM Chat agent session) are required");
    const secret = await this.context.call<{ value: string | null }>("pkm.secrets", "get", { key: `personalKnowledge.chatroom.${host.roomId}.join` });
    if (!secret.value) throw new Error("The Room secret is unavailable.");
    const id = `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const agent: ManagedAgent = { id, name, role: String(input.role ?? "").slice(0, 120), sessionId: input.sessionId, roomId: host.roomId,
      hostConnection: host.id, messages: [], pending: [], status: "connecting" };
    this.agents.set(id, agent);
    try {
      agent.connection = await service.connectAgent({ id: `managed-${id}`, kind: "managed", url: host.url, room: host.room, roomId: host.roomId, user: name,
        memberKind: "agent", cid: `managed-${id}`, temporary: true }, secret.value);
    } catch (error) { this.agents.delete(id); throw error; }
    agent.status = "standby";
    agent.connection.client.sendAgentState("standby");
    return this.view(agent);
  }

  async remove(id: string) {
    const agent = this.agents.get(id);
    if (!agent) return { removed: false };
    this.agents.delete(id);
    const service = await this.service();
    const host = service.connections.get(agent.hostConnection);
    if (host && agent.connection?.participantId) host.client.sendAdmin("kick", `participant:${agent.connection.participantId}`);
    if (agent.connection) service.disconnect(agent.connection.id);
    return { removed: true };
  }

  list() { return [...this.agents.values()].map(a => this.view(a)); }

  private view(a: ManagedAgent) {
    return { id: a.id, name: a.name, role: a.role, sessionId: a.sessionId, roomId: a.roomId, connection: a.connection?.id ?? null, status: a.status,
      pending: a.pending.length, current: a.current?.workItemId ?? null };
  }

  /** A message seen by a managed agent's connection. */
  onAgentMessage(connection: Connection, message: ChatMessage) {
    const agent = [...this.agents.values()].find(a => a.connection === connection);
    if (!agent) return;
    if (message.id && agent.messages.some(m => m.id === message.id)) return;
    agent.messages.push(message);
    if (agent.messages.length > 80) agent.messages.splice(0, agent.messages.length - 80);
    if (message.system || message.from.toLowerCase() === agent.name.toLowerCase() || !messageAddressesManagedAgent(message, agent.name)) return;
    if (!agent.pending.some(m => m.id === message.id)) agent.pending.push(message);
    if (agent.pending.length > 32) agent.pending.splice(0, agent.pending.length - 32);
    void this.drain(agent);
  }

  private async drain(agent: ManagedAgent) {
    if (agent.current || !agent.connection) return;
    const message = agent.pending[0];
    if (!message) { agent.status = "standby"; return; }
    const at = agent.messages.findIndex(m => m.id === message.id);
    const transcript = agent.messages.slice(Math.max(0, (at >= 0 ? at + 1 : agent.messages.length) - 30), at >= 0 ? at + 1 : agent.messages.length)
      .filter(m => !m.system).map(m => `${m.from || "system"}: ${m.text}`).join("\n");
    const workItemId = `chatroom:${agent.roomId}:${message.id}`;
    const text = `${promptOf(agent.name, agent.role)}\n\nChatroom transcript:\n${transcript}\n\nReply as ${agent.name} to the latest turn. Return only the message to post.`;
    try {
      const receipt = await this.context.call<{ accepted: boolean; reason?: string }>("pkm.chat.inbox", "deliver", { sessionId: agent.sessionId,
        idempotencyKey: `${agent.id}:${message.id}`, message: { kind: "work", workItemId, attempt: 1, text,
          context: { room: agent.connection.room, roomId: agent.roomId, messageId: message.id, from: message.from, agent: agent.name } } });
      if (!receipt.accepted) { agent.status = `queued: ${agent.pending.length} (${receipt.reason})`; return; }
      agent.pending.shift();
      agent.current = { workItemId, message };
      agent.status = agent.pending.length ? `working; ${agent.pending.length} queued` : "working";
      agent.connection.client.sendAgentState("thinking");
    } catch (error) {
      // A rejected call delivered nothing; anything else is reconciled by the next idle/turn event, never redelivered blindly.
      agent.status = `error: ${(error as Error).message}`;
      this.context.log.warn(`managed agent ${agent.name}: ${String(error)}`);
    }
  }

  async onTurnCompleted(event: ChatTurnCompletedEvent) {
    const agent = [...this.agents.values()].find(a => a.sessionId === event.sessionId && a.current?.workItemId === event.workItemId);
    if (!agent || !agent.current) return;
    const { message } = agent.current;
    agent.current = undefined;
    // pkm.chat reports the turn's answer as `summary` (its report, else the reply text); `text` / `answer` from other inboxes.
    const result = event.result as { text?: string; answer?: string; summary?: string } | string | undefined;
    let reply = (typeof result === "string" ? result : result?.text ?? result?.answer ?? result?.summary ?? "").trim();
    if (event.outcome !== "succeeded") reply = `I could not respond (${event.outcome}${event.error ? `: ${typeof event.error === "string" ? event.error : JSON.stringify(event.error)}` : ""}).`;
    if (reply && agent.connection) {
      const target = message.from === BOT_NAME
        ? [...agent.messages].reverse().find(m => m.from && m.from !== BOT_NAME && m.from.toLowerCase() !== agent.name.toLowerCase())?.from || "Host"
        : message.from || "Host";
      await this.postAs(agent, ensureDirectedReply(reply, target), target).catch(error => { agent.status = `error: ${(error as Error).message}`; });
    }
    agent.connection?.client.sendAgentState(agent.pending.length ? "thinking" : "standby");
    await this.drain(agent);
  }

  async onSessionIdle(sessionId: string) {
    for (const agent of this.agents.values()) if (agent.sessionId === sessionId && !agent.current) await this.drain(agent);
  }

  /** The agent speaks through pkm.outbound (channel = its connection). */
  private async postAs(agent: ManagedAgent, text: string, target: string) {
    const draft = await this.context.call<{ message: { id: string } }>("pkm.outbound", "draft", { provider: "pkm.chatroom", channel: agent.connection!.id, to: [target], content: text });
    const sent = await this.context.call<{ message: { state: string } }>("pkm.outbound", "send", { id: draft.message.id });
    agent.status = sent.message.state === "sent" ? "standby" : `reply ${sent.message.state}`;
  }

  // ---- meetings ----

  /** A message seen by the host's own connection to a hosted Room. */
  async onHostMessage(room: Connection, message: ChatMessage) {
    if (room.kind !== "hosted" || !room.roomId || message.system || !message.id || !message.text.trim()) return;
    try {
      const current = this.meetings.snapshot(room.roomId).current;
      if (!current) {
        if (message.mode !== "discuss") return;
        await this.start(room, message, `auto-start:${message.id}`, 0);
      } else {
        await this.meetings.recordDiscussionMessage({ roomId: room.roomId, participant: message.from, text: message.text, sourceMessageId: message.id,
          finalLeadSummary: isFinalLeadSummary(message, current.lead), recordedAt: message.ts ? new Date(message.ts).toISOString() : undefined });
      }
      this.publish(room);
    } catch (error) { this.context.log.warn(`couldn't update the live Meeting Summary: ${String(error)}`); }
  }

  /** After a (re)host: a Discuss without a Meeting starts it, and messages since its trigger are recorded. */
  async onHostHistory(room: Connection) {
    if (room.kind !== "hosted" || !room.roomId || this.synced.has(room.roomId)) return;
    this.synced.add(room.roomId);
    try {
      let current = this.meetings.snapshot(room.roomId).current;
      if (!current) {
        const trigger = this.lifecycle.latestDiscussAfterLastMeeting(room.roomId, room.messages);
        if (!trigger?.id || !trigger.text.trim()) { this.synced.delete(room.roomId); return; }
        current = await this.start(room, trigger, `history-start:${trigger.id}`, 0);
      }
      const at = room.messages.findIndex(m => m.id === current!.triggerMessageId);
      for (const message of room.messages.slice(Math.max(0, at + 1))) {
        if (message.system || !message.id || !message.text.trim()) continue;
        await this.meetings.recordDiscussionMessage({ roomId: room.roomId, participant: message.from, text: message.text, sourceMessageId: message.id,
          finalLeadSummary: isFinalLeadSummary(message, current.lead), recordedAt: message.ts ? new Date(message.ts).toISOString() : undefined });
      }
      this.publish(room);
    } catch (error) {
      this.synced.delete(room.roomId);
      this.context.log.warn(`couldn't reconcile the Meeting Summary from history: ${String(error)}`);
    }
  }

  private start(room: Connection, trigger: ChatMessage, requestId: string, expectedRevision: number) {
    const problem = trigger.text.trim();
    const title = problem.split(/\r?\n/)[0].replace(/^#+\s*/, "").slice(0, 100) || "Chatroom Meeting";
    return this.meetings.startMeeting({ roomId: room.roomId!, roomName: room.room, title, problemStatement: problem,
      owner: trigger.discussionLead || room.user, lead: trigger.discussionLead || room.user, recorder: room.user,
      participants: [...new Set([room.user, ...room.members.filter(m => m.present !== false).map(m => m.user)])],
      host: room.user, triggerMessageId: trigger.id, requestId, expectedRevision });
  }

  publish(room: Connection) {
    if (!room.roomId) return;
    room.client.sendMeetingSnapshot(this.meetings.snapshot(room.roomId) as unknown as Record<string, unknown>);
  }

  snapshot(roomId: string): MeetingRoomSnapshot { return this.meetings.snapshot(roomId); }

  async startNow(room: Connection, requestId: string, expectedRevision: number) {
    if (room.kind !== "hosted" || !room.roomId) throw new Error("Only the Room Host can start a Meeting.");
    const trigger = [...room.messages].reverse().find(m => !m.system && m.mode === "discuss");
    if (!trigger) throw new Error("Send a Discuss message before starting the Meeting.");
    const meeting = await this.start(room, trigger, requestId, expectedRevision);
    this.publish(room);
    return meeting;
  }

  async mutate(room: Connection, action: "adjourn" | "trash" | "restore" | "delete", meetingId: string, requestId: string, expectedRevision: number) {
    if (room.kind !== "hosted" || !room.roomId) throw new Error("Only the Room Host changes Meetings.");
    const input = { roomId: room.roomId, meetingId, actor: room.user, requestId, expectedRevision };
    const result = action === "adjourn" ? await this.meetings.adjournMeeting(input) : action === "trash" ? await this.meetings.moveToTrash(input)
      : action === "restore" ? await this.meetings.restoreFromTrash(input) : await this.meetings.permanentlyDelete(input);
    this.publish(room);
    return result;
  }

  /** The Room is closing: adjourn its Meeting, drop its managed agents (Room-scoped identities). */
  async roomClosing(roomId: string, actor?: string) {
    try { await this.lifecycle.adjournRoom(roomId, actor); } catch (error) { this.context.log.warn(`Meeting adjourn: ${String(error)}`); }
    for (const agent of [...this.agents.values()]) if (agent.roomId === roomId) await this.remove(agent.id);
    this.synced.delete(roomId);
  }
}

export function ensureDirectedReply(text: string, target: string): string {
  const value = text.trim();
  if (/@(?:"[^"\n]{1,60}"|[\p{L}\p{N}_][\p{L}\p{N}_-]{0,59})/u.test(value)) return value;
  const cleaned = target.replace(/"/g, "").trim() || "Host";
  const mention = /^[A-Za-z0-9_][\w-]{0,59}$/.test(cleaned) ? `@${cleaned}` : `@"${cleaned}"`;
  return `${mention} ${value}`;
}
