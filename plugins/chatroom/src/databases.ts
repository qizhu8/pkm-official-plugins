/**
 * Every Room's SQLite database (`<Root>/chatrooms/<roomId>/chatroom.db`, the legacy layout) is registered with
 * `pkm.data` as `room-<roomId>` (Settings › Data). Root files are registered read-only: pkm.data checks and backs them
 * up, never maintains them. Rooms that are gone are unregistered (the files are not touched). Best effort: pkm.data
 * is optional.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import type { PluginContext } from "@pkm/sdk";

const PREFIX = "room-";

export async function syncRoomDatabases(context: PluginContext, roomsDir: string, names: ReadonlyMap<string, string> = new Map()): Promise<{ registered: string[]; removed: string[] }> {
  const rooms = new Map<string, string>();
  try {
    for (const entry of fs.readdirSync(roomsDir, { withFileTypes: true })) {
      const file = path.join(roomsDir, entry.name, "chatroom.db");
      if (entry.isDirectory() && /^[A-Za-z0-9._-]{1,120}$/.test(entry.name) && fs.existsSync(file)) rooms.set(`${PREFIX}${entry.name}`, file);
    }
  } catch { /* no Rooms yet */ }
  const result = { registered: [] as string[], removed: [] as string[] };
  let entries: Array<{ name: string }>;
  try { entries = (await context.call<{ entries: Array<{ name: string }> }>("pkm.data", "catalog", {}, { deadlineMs: 10_000 })).entries; }
  catch (error) { context.log.info(`Room databases are not registered with pkm.data: ${(error as Error).message}`); return result; }
  const known = new Set(entries.map(e => e.name));
  for (const [name, file] of rooms) {
    if (known.has(name)) continue;
    const roomId = name.slice(PREFIX.length);
    try {
      await context.call("pkm.data", "register", { name, path: file, purpose: `Chatroom ${names.get(roomId) ?? roomId}` }, { deadlineMs: 10_000 });
      result.registered.push(name);
    } catch (error) { context.log.warn(`${name} is not registered with pkm.data: ${(error as Error).message}`); }
  }
  for (const name of known) {
    if (!name.startsWith(PREFIX) || rooms.has(name)) continue;
    try { await context.call("pkm.data", "unregister", { name }, { deadlineMs: 10_000 }); result.removed.push(name); }
    catch (error) { context.log.warn(`${name} is not unregistered from pkm.data: ${(error as Error).message}`); }
  }
  return result;
}
