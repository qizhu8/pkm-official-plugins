/**
 * What the model is told, as short as possible and in an order its provider can cache: first what never changes (system,
 * tools, the goal), then what happened so far, then what is new. Messages are only added, never changed, until they have
 * grown too long; then they start again from the goal, everything the user said, and what was done.
 *
 * So the goal and the user's answers are in every call. Until 0.5.0 the goal was only in the first look, and gone after
 * four more.
 */
import type { ChatMessage, ContentPart, ToolCall } from "@pkm/sdk/contracts/model";
import type { Line } from "./tree.js";

// Starting again costs more than going on: what was sent before is read from the provider's cache for a tenth, and that is gone then.
const LIMIT = { turns: 30, bytes: 48_000 };
const size = (m: ChatMessage) => (typeof m.content === "string" ? m.content.length : m.content.reduce((n, p) => n + (p.type === "text" ? p.text.length : 0), 0)) + (m.toolCalls ? JSON.stringify(m.toolCalls).length : 0);

export interface Look {
  /** The window in front, in words; the same words mean the same window. `app`: its program. */
  window: string;
  app?: string;
  /** Said once when it changes: the screens. */
  screens?: string;
  /** All elements, and what changed since the lines given. */
  full(): string;
  since(before: Line[]): string | null;
  lines: Line[];
  notes: string[];
  picture?: ContentPart;
  /** What the picture shows, in words. */
  shows?: string;
}

export class Talk {
  private messages: ChatMessage[] = [];
  private before: { window: string; app?: string; screens?: string; lines: Line[] } | null = null;
  private turns = 0;
  private last = "";

  constructor(private readonly system: string, private readonly goal: string, private readonly sofar: () => string) {}

  /** The messages for the next call. The picture is only in this one: later calls have its place in words. */
  look(l: Look): ChatMessage[] {
    if (this.turns >= LIMIT.turns || this.messages.reduce((n, m) => n + size(m), 0) > LIMIT.bytes) this.restart();
    const fresh = !this.before, same = this.before?.window === l.window;
    // A page changes its title as it goes: what is new in it is still less than all of it.
    const elements = same || this.before && l.app && this.before.app === l.app ? l.since(this.before!.lines) : null;
    const text = [
      ...(fresh ? [this.goal, this.sofar(), this.last ? `Last step: ${this.last}` : ""] : []),
      ...l.notes,
      l.screens && l.screens !== this.before?.screens ? l.screens : "",
      same ? "" : `Active window: ${l.window}`,
      elements !== null ? `Changes:\n${elements}` : `Elements:\n${l.full()}`,
      l.shows ?? "",
    ].filter(Boolean).join("\n\n");
    this.before = { window: l.window, app: l.app, screens: l.screens, lines: l.lines };
    this.turns++;
    const message: ChatMessage = { role: "user", content: text };
    this.messages.push(message);
    const now: ChatMessage = l.picture ? { role: "user", content: [{ type: "text", text }, l.picture] } : message;
    return [{ role: "system", content: this.system }, ...this.messages.slice(0, -1), now];
  }

  /** The last look is not sent after all: the next one says everything again. */
  unsaid() { this.restart(); }

  /** The model's answer without a tool. */
  said(text: string, reply: string) { this.messages.push({ role: "assistant", content: text }, { role: "user", content: reply }); }
  /** What the model did, and what came of it. */
  did(call: ToolCall, text: string, outcome: string, last: string) {
    this.messages.push({ role: "assistant", content: text, toolCalls: [call] }, { role: "tool", toolCallId: call.id, content: outcome });
    this.last = last;
  }

  private restart() { this.messages = []; this.before = null; this.turns = 0; }
}
