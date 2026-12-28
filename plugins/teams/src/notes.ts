/** Notes of the folders the user chose for one chat, to answer from. Read only; folders marked private are never used. */
import type { PluginContext } from "@pkm/sdk";

const MOST = 3, LENGTH = 2500;
export interface Note { path: string; text: string }
const inside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);
const secret = async (ctx: PluginContext) => ((await ctx.call<{ private?: { notes?: string[] } }>("pkm.knowledge", "privacy.get", {}, { deadlineMs: 10_000 })).private?.notes ?? []).map(String);

export async function noteFolders(ctx: PluginContext): Promise<string[]> {
  try {
    const [{ folders }, hidden] = await Promise.all([ctx.call<{ folders: unknown[] }>("pkm.knowledge", "folders.list", { area: "notes" }, { deadlineMs: 15_000 }), secret(ctx)]);
    return folders.map(f => String(typeof f === "string" ? f : (f as { path?: string })?.path ?? "").replace(/^notes\//, "")).filter(f => f && !hidden.some(h => inside(f, h))).sort().slice(0, 500);
  } catch { return []; }
}
const words = (s: string) => new Set((s.toLowerCase().match(/[a-z0-9]{3,}|[\u4e00-\u9fff]{2}/g) ?? []));

/** The ones that share most words with `about`; none when none shares any. */
export async function notesFor(ctx: PluginContext, folders: string[], about: string): Promise<Note[]> {
  if (!folders.length) return [];
  const hidden = await secret(ctx), wanted = words(about), found: Array<Note & { score: number }> = [];
  for (const folder of folders.slice(0, 5)) {
    if (hidden.some(h => inside(folder, h))) continue;
    let cursor: string | null = null;
    for (let page = 0; page < 5; page++) {
      const r: { documents: Array<{ title: string; body: string; content_type?: string; metadata?: Record<string, string>; source_id?: string }>; next: string | null } = await ctx.call("pkm.knowledge", "documents", cursor ? { cursor } : { kinds: ["note"], under: `notes/${folder}`, limit: 200 }, { deadlineMs: 20_000 });
      for (const d of r.documents) {
        const have = words(`${d.title} ${d.body}`), score = [...wanted].filter(w => have.has(w)).length;
        if (score) found.push({ path: `${folder} › ${d.title}`, text: d.body.slice(0, LENGTH), score: score + ([...wanted].some(w => d.title.toLowerCase().includes(w)) ? 3 : 0) });
      }
      if (!(cursor = r.next)) break;
    }
  }
  return found.sort((a, b) => b.score - a.score).slice(0, MOST).map(({ score: _, ...n }) => n);
}
