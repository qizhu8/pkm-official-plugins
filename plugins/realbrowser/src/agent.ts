/**
 * What agents may do, and the record of what they did.
 *
 * Agents (MCP clients, other plugins) get nothing by default. The user grants access per identity (every window of
 * it) or per window, for a limited time, with kinds: `control` (read and drive pages), `audio` (capture tab audio,
 * feed the microphone) and `cookies` (read cookie values, set cookies). Grants live in memory: a restart of PKM
 * ends them all. Every agent call is audited (append-only JSONL in the plugin's data, rotated at 5 MB).
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type GrantKind = "control" | "audio" | "cookies";
export const GRANT_KINDS: GrantKind[] = ["control", "audio", "cookies"];

export interface Grant {
  id: string;
  identityId: string;
  /** null = every window of the identity (also ones the agent opens). */
  windowId: string | null;
  kinds: GrantKind[];
  /** `ask`: opening a site the window does not show and the user has not approved needs approval; `any`: no asking. */
  sites: "ask" | "any";
  grantedAt: number;
  expiresAt: number;
  grantedBy: string;
}

export class Grants {
  private grants = new Map<string, Grant>();
  constructor(private readonly now: () => number = Date.now) {}

  grant(spec: { identityId: string; windowId?: string | null; kinds?: GrantKind[]; minutes: number; sites?: "ask" | "any" }, by: string, maxMinutes = 480): Grant {
    const kinds: GrantKind[] = [...new Set<GrantKind>(spec.kinds ?? ["control"])];
    if (!kinds.length || kinds.some(k => !GRANT_KINDS.includes(k))) throw new Error(`kinds are ${GRANT_KINDS.join(", ")}`);
    if (!kinds.includes("control")) kinds.unshift("control");
    if (!Number.isInteger(spec.minutes) || spec.minutes < 1 || spec.minutes > maxMinutes) throw new Error(`minutes must be 1-${maxMinutes}`);
    if (spec.sites !== undefined && spec.sites !== "ask" && spec.sites !== "any") throw new Error("sites is ask or any");
    const at = this.now();
    // One grant per scope: granting again replaces (extends or narrows) the previous one.
    for (const [id, g] of this.grants) if (g.identityId === spec.identityId && g.windowId === (spec.windowId ?? null)) this.grants.delete(id);
    const g: Grant = { id: randomUUID(), identityId: spec.identityId, windowId: spec.windowId ?? null, kinds, sites: spec.sites ?? "ask", grantedAt: at, expiresAt: at + spec.minutes * 60_000, grantedBy: by };
    this.grants.set(g.id, g);
    return g;
  }

  /** Revoke one grant, or every grant of an identity / window. Returns how many ended. */
  revoke(sel: { id?: string; identityId?: string; windowId?: string }): number {
    let n = 0;
    for (const [id, g] of this.grants) {
      if ((sel.id && id === sel.id) || (sel.identityId && g.identityId === sel.identityId) || (sel.windowId && g.windowId === sel.windowId)) { this.grants.delete(id); n++; }
    }
    return n;
  }

  /** Live grants (expired ones are dropped). */
  active(): Grant[] {
    const now = this.now();
    for (const [id, g] of this.grants) if (g.expiresAt <= now) this.grants.delete(id);
    return [...this.grants.values()];
  }

  /** The grant that lets an agent do `kind` in a window of an identity (or open one: windowId null). */
  find(identityId: string, windowId: string | null, kind: GrantKind): Grant | null {
    return this.active().find(g => g.identityId === identityId && (g.windowId === null || g.windowId === windowId) && g.kinds.includes(kind)) ?? null;
  }

  /** Whether a live grant covering this window lets agents open any site without asking. */
  anySite(identityId: string, windowId: string | null): boolean {
    return this.active().some(g => g.identityId === identityId && (g.windowId === null || g.windowId === windowId) && g.sites === "any");
  }

  /** Whether any grant covers this window (for its indicator). */
  covers(identityId: string, windowId: string): { agent: boolean; kinds: GrantKind[]; expiresAt: number | null } {
    const list = this.active().filter(g => g.identityId === identityId && (g.windowId === null || g.windowId === windowId));
    return { agent: list.length > 0, kinds: [...new Set(list.flatMap(g => g.kinds))], expiresAt: list.length ? Math.max(...list.map(g => g.expiresAt)) : null };
  }
}

export class AccessError extends Error {
  readonly code = "ACCESS_REQUIRED";
  constructor(message: string, /** `line`: what to ask for in a permission of PKM's for the whole task. */ readonly needs: { identityId: string; windowId: string | null; kind: GrantKind; line?: { action: string; resource: string; with: Record<string, unknown> } }) { super(message); }
}

export interface AuditEntry { at: number; actor: string; op: string; identity?: string; window?: string; tab?: string; outcome: string; detail?: unknown }

const ROTATE_BYTES = 5 * 1024 * 1024;

export class Audit {
  readonly file: string;
  constructor(dataDir: string) { this.file = path.join(dataDir, "audit.jsonl"); }

  append(entry: Omit<AuditEntry, "at">) {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      try { if (fs.statSync(this.file).size > ROTATE_BYTES) fs.renameSync(this.file, this.file + ".1"); } catch { /* none yet */ }
      fs.appendFileSync(this.file, JSON.stringify({ at: Date.now(), ...entry }) + "\n", { mode: 0o600 });
    } catch { /* auditing never breaks the call; the kernel's own audit still has the call */ }
  }

  list(limit = 200): AuditEntry[] {
    let text = "";
    try { text = fs.readFileSync(this.file, "utf8"); } catch { return []; }
    return text.trim().split("\n").filter(Boolean).slice(-Math.min(Math.max(limit, 1), 2000)).map(l => { try { return JSON.parse(l); } catch { return null; } })
      .filter(Boolean).reverse();
  }
}

/** Arguments as they may be written to the audit: typed text and cookie values are summarized, never stored. */
export function redact(args: any): unknown {
  if (!args || typeof args !== "object") return args;
  const out: any = Array.isArray(args) ? [] : {};
  for (const [k, v] of Object.entries(args)) {
    if (k === "text" && typeof v === "string") out[k] = `<${v.length} characters>`;
    else if ((k === "value" || k === "password" || k === "base64" || k === "data") && typeof v === "string") out[k] = `<${v.length} characters>`;
    else if (v && typeof v === "object") out[k] = redact(v);
    else out[k] = v;
  }
  return out;
}
