/** Notes of the folders the user chose for one chat, to answer from. Read only; folders marked private are never used. */
import type { PluginContext } from "@pkm/sdk";

const MOST = 3, LENGTH = 2500;
export interface Note { path: string; text: string }
/** PKM's memory of the user stands here: never for others, also when nobody marked it. */
const ALWAYS = ["system"];
const flat = (p: string) => p.normalize("NFC").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").toLowerCase();
const inside = (path: string, folder: string) => flat(path) === flat(folder) || flat(path).startsWith(`${flat(folder)}/`);
/**
 * What is private right now, asked anew each time. The one gate for everything of PKM that may go into an answer: an answer gets notes and nothing
 * else (no Skill, tool, script or server), and when PKM cannot say what is private, everything is.
 */
async function secret(ctx: PluginContext): Promise<(path: string) => boolean> {
  const marks = (await ctx.call<{ private?: { notes?: unknown } }>("pkm.knowledge", "privacy.get", {}, { deadlineMs: 10_000 }))?.private;
  if (!marks || typeof marks !== "object" || marks.notes !== undefined && !Array.isArray(marks.notes)) throw new Error("PKM does not say which notes are private");
  const hidden = [...ALWAYS, ...(marks.notes as unknown[] ?? []).map(String).filter(h => flat(h))];
  return path => !flat(path) || path.split(/[\\/]/).includes("..") || hidden.some(h => inside(path, h));
}
/** Whether an answer that was written from these notes (`folder › title`) may still go out by itself. */
export async function stillPublic(ctx: PluginContext, notes: string[] = []): Promise<boolean> {
  if (!notes.length) return true;
  try { const isPrivate = await secret(ctx); return !notes.some(n => isPrivate(n.split(" › ")[0])); } catch { return false; }
}

export async function noteFolders(ctx: PluginContext): Promise<string[]> {
  try {
    const [{ folders }, isPrivate] = await Promise.all([ctx.call<{ folders: unknown[] }>("pkm.knowledge", "folders.list", { area: "notes" }, { deadlineMs: 15_000 }), secret(ctx)]);
    return folders.map(f => String(typeof f === "string" ? f : (f as { path?: string })?.path ?? "").replace(/^notes\//, "")).filter(f => f && !isPrivate(f)).sort().slice(0, 500);
  } catch { return []; }
}
/** Where a document stands among the notes; "" when it is no note. */
function placeOf(d: { content_type?: string; metadata?: Record<string, string> }): string {
  const at = d.content_type === "note" && /^pkm:\/\/notes\/(.+)$/.exec(d.metadata?.legacy_uri ?? "")?.[1];
  try { return at ? at.split("/").map(decodeURIComponent).join("/") : ""; } catch { return ""; }
}
const words = (s: string) => new Set((s.toLowerCase().match(/[a-z0-9]{3,}|[\u4e00-\u9fff]{2}/g) ?? []));

/** The ones that share most words with `about`; none when none shares any. */
export async function notesFor(ctx: PluginContext, folders: string[], about: string): Promise<Note[]> {
  if (!folders.length) return [];
  const before = await secret(ctx), wanted = words(about), found: Array<Note & { score: number; at: string }> = [];
  for (const folder of folders.slice(0, 5)) {
    if (before(folder)) continue;
    let cursor: string | null = null;
    for (let page = 0; page < 5; page++) {
      const r: { documents: Array<{ title: string; body: string; content_type?: string; metadata?: Record<string, string>; source_id?: string }>; next: string | null } = await ctx.call("pkm.knowledge", "documents", cursor ? { cursor } : { kinds: ["note"], under: `notes/${folder}`, limit: 200 }, { deadlineMs: 20_000 });
      for (const d of r.documents) {
        const at = placeOf(d);
        if (!at || !inside(at, folder)) continue;
        const have = words(`${d.title} ${d.body}`), score = [...wanted].filter(w => have.has(w)).length;
        if (score) found.push({ at, path: `${folder} › ${d.title}`, text: d.body.slice(0, LENGTH), score: score + ([...wanted].some(w => d.title.toLowerCase().includes(w)) ? 3 : 0) });
      }
      if (!(cursor = r.next)) break;
    }
  }
  // Reading takes a while: what became private meanwhile does not go to the model.
  const isPrivate = await secret(ctx);
  return found.filter(n => !isPrivate(n.at)).sort((a, b) => b.score - a.score).slice(0, MOST).map(({ path, text }) => ({ path, text }));
}
