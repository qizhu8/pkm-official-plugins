/**
 * Projects › Overview data (port of the legacy Projects panel overview, legacy/src/webview/panel/15-projects.js): the
 * Projects and Threads of pkm.workflows (`projects.snapshot`), the Room of each Thread (linked by the Thread, or a Room
 * this PKM created for it, which records project and thread), the selected Project's cockpit counts
 * (`projects.cockpit`) and its development items on Todo Boards (pkm.board `projects`). Read-only: editing Projects,
 * Threads and Boards stays with their plugins. A plugin that is not installed is reported as unavailable.
 */
import type { PluginContext } from "@pkm/sdk";
import type { StoredChatRoom } from "./chat-room-lifecycle.js";

type Json = Record<string, any>;

export interface RoomsSnapshot {
  hosted: Array<{ roomId: string; room: string; members: number }>;
  stored: StoredChatRoom[];
  connections: Array<{ connection: string; roomId: string | null; room: string; kind: string; status: string; messages: number }>;
}

const PROJECT_FIELDS = ["projectId", "name", "systemKind", "status", "goal", "successCriteria", "currentMilestone", "owner", "deadline", "archivedAt", "deletedAt"] as const;
const NOW_GROUPS = ["running", "waiting", "review", "blocked"] as const;

async function optional<T>(context: PluginContext, capability: string, method: string, params: unknown): Promise<{ ok: true; value: T } | { ok: false; reason: string }> {
  try { return { ok: true, value: await context.call<T>(capability, method, params) }; }
  catch (error) { return { ok: false, reason: (error as Error).message ?? String(error) }; }
}

export async function projectsOverview(context: PluginContext, requested: string, rooms: RoomsSnapshot) {
  // The Board's development trees do not depend on the selection: read them alongside the Projects.
  const boardRead = optional<{ projects: Array<{ projectId: string; boards: string[]; items: Json[] }> }>(context, "pkm.board", "projects", {});
  const snapshot = await optional<Json>(context, "pkm.workflows", "projects.snapshot", {});
  const active = new Map(rooms.hosted.map(room => [room.roomId, room]));
  const stored = new Map(rooms.stored.map(room => [room.roomId, room]));
  const roomOf = (thread: Json) => {
    const owned = rooms.stored.find(room => room.threadId === thread.threadId && room.projectId === thread.projectId);
    const roomId: string | undefined = thread.chatroom?.roomId ?? owned?.roomId;
    if (!roomId) return null;
    const hosted = active.get(roomId), record = stored.get(roomId);
    const connection = rooms.connections.find(c => c.roomId === roomId);
    const state = hosted ? "active" : record?.activeElsewhere ? "elsewhere" : record ? "stored" : "missing";
    return { roomId, roomName: hosted?.room ?? record?.roomName ?? thread.chatroom?.roomName ?? "", state, members: hosted?.members ?? 0,
      messageCount: connection?.messages ?? record?.messageCount ?? 0, updatedAt: record?.updatedAt ?? null, canRehost: !!record?.canRehost };
  };
  if (!snapshot.ok) return { workflows: false, reason: snapshot.reason, board: false, projects: [], threads: [], selected: null, cockpit: null, development: null };
  const projects = (snapshot.value.projects ?? []).map((project: Json) => {
    const picked: Json = Object.fromEntries(PROJECT_FIELDS.filter(key => project[key] !== undefined).map(key => [key, project[key]]));
    picked.links = (project.links ?? []).length;
    return picked;
  });
  const threads = (snapshot.value.threads ?? []).map((thread: Json) => ({ threadId: thread.threadId, projectId: thread.projectId, name: thread.name,
    systemKind: thread.systemKind ?? null, archived: !!thread.archived, room: roomOf(thread) }));
  const selected = projects.find((project: Json) => project.projectId === requested)
    ?? projects.find((project: Json) => project.systemKind === "default-project") ?? projects[0] ?? null;
  let cockpit: Json | null = null;
  if (selected) {
    const loaded = await optional<{ cockpit: Json }>(context, "pkm.workflows", "projects.cockpit", { projectId: selected.projectId });
    if (loaded.ok) {
      const c = loaded.value.cockpit ?? {};
      cockpit = { items: (c.items ?? []).length, now: Object.fromEntries(NOW_GROUPS.map(group => [group, (c.now?.[group] ?? []).length])),
        reviewInbox: (c.reviewInbox ?? []).length, hasActiveRuns: !!c.hasActiveRuns };
    }
  }
  const board = await boardRead;
  const development = board.ok && selected
    ? board.value.projects.find(project => project.projectId === selected.projectId)
      ?? board.value.projects.find(project => project.projectId.toLocaleLowerCase() === String(selected.name ?? "").toLocaleLowerCase())
      ?? { projectId: selected.projectId, boards: [], items: [] }
    : null;
  return { workflows: true, board: board.ok, projects, threads, selected: selected?.projectId ?? null, cockpit, development };
}
