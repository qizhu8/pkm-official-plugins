/**
 * pkm.research-map — Research Map (Knowledge › Research Map, preview): every Research paper / idea of the Knowledge
 * Root as a point in 3D, near the papers it shares words with, colored by topic, citations as lines. Optional: it ships
 * in the PKM Official Plugins "Research" suite, not inside PKM. It only reads `<Root>/papers/` (through `pkm.root`) and
 * keeps one cache file, `<dataDir>/papers-map.json`.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { definePlugin, type PluginContext } from "@pkm/sdk";
import { buildMap, MAP_VERSION, mapRevision, type PaperMap } from "./papers-map.js";
import { listPapers, readPaper, readPapers, safeSlug } from "./papers.js";

const MAP_FILE = "papers-map.json";
/** Replies stay well under the kernel's reply limit; callers page with `offset: next`. */
const PAGE_BYTES = 512 * 1024;
const mapCache = new Map<string, PaperMap>(); // by data folder: one per installed plugin (tests run several in one process)
const mapBuilds = new Map<string, Promise<PaperMap>>();

const caller = (context: PluginContext) => (capability: string, method: string, params?: unknown) => context.call(capability, method, params);

async function gcRegister(context: PluginContext, relative: string, policy: Record<string, unknown>) {
  try { await context.call("pkm.gc", "register", { path: relative, ...policy }, { deadlineMs: 5_000 }); }
  catch (error) { context.log.warn(`pkm.gc register ${relative}: ${(error as Error)?.message ?? error}`); }
}

/** The newest map in memory and in `<dataDir>/papers-map.json`; rebuilt only when the papers/ listing changes. */
async function paperMap(context: PluginContext): Promise<PaperMap> {
  const call = caller(context);
  const files = await listPapers(call);
  const revision = mapRevision(files), key = `${context.dataDir}\0${revision}`;
  const cached = mapCache.get(context.dataDir);
  if (cached?.revision === revision) return cached;
  let build = mapBuilds.get(key);
  if (!build) {
    build = (async () => {
      const file = path.join(context.dataDir, MAP_FILE);
      try {
        const saved = JSON.parse(await fs.readFile(file, "utf8")) as PaperMap;
        if (saved?.revision === revision && saved.version === MAP_VERSION) return saved;
      } catch { /* no cache yet, or unreadable: rebuild */ }
      const map = buildMap(await readPapers(call, files), revision);
      try {
        await fs.mkdir(context.dataDir, { recursive: true });
        await fs.writeFile(`${file}.tmp`, JSON.stringify(map));
        await fs.rename(`${file}.tmp`, file);
        await gcRegister(context, MAP_FILE, { kind: "cache", ttl: "30d" });
      } catch (error) { context.log.warn(`research map cache: ${(error as Error)?.message ?? error}`); }
      return map;
    })();
    mapBuilds.set(key, build);
  }
  try {
    const map = await build;
    mapCache.set(context.dataDir, map);
    return map;
  } finally { mapBuilds.delete(key); }
}

/** `{ topics?: string[], offset? }` → one page of points (under the reply limit) with the full topic list. */
async function mapPage(context: PluginContext, params: any) {
  const map = await paperMap(context);
  const wanted = Array.isArray(params?.topics) ? new Set(params.topics.map((t: unknown) => String(t ?? ""))) : null;
  const points = wanted ? map.points.filter(p => wanted.has(p.topic)) : map.points;
  let offset = Math.max(0, Math.trunc(Number(params?.offset) || 0)), bytes = 0;
  const page: object[] = [];
  while (offset < points.length) {
    const size = Buffer.byteLength(JSON.stringify(points[offset]));
    if (page.length && bytes + size > PAGE_BYTES) break;
    page.push(points[offset++]);
    bytes += size;
  }
  return { revision: map.revision, projection: map.projection, total: points.length, topics: map.topics, points: page, next: offset < points.length ? offset : null };
}

/** `{ id }` (the paper's slug under papers/) → the paper for the detail pane, or `{ paper: null }` when it is gone. */
async function paper(context: PluginContext, params: any) {
  const slug = params?.id;
  if (!safeSlug(slug)) throw new Error("paper needs { id }: a paper slug under papers/");
  const call = caller(context);
  const row = await readPaper(call, slug);
  if (!row) return { paper: null };
  const map = mapCache.get(context.dataDir);
  const citedBy = map ? map.points.filter(p => p.cites.includes(slug)).map(p => ({ id: p.id, title: p.title })) : [];
  const cites = map?.points.find(p => p.id === slug)?.cites ?? [];
  const titleOf = (id: string) => map?.points.find(p => p.id === id)?.title ?? id;
  return { paper: { id: slug, path: `papers/${slug}.md`, title: String(row.title), kind: row.kind, authors: row.authors.map(String), year: row.year,
    topic: String(row.topic || ""), publisher: String(row.publisher || ""), tags: row.tags.map(String), url: String(row.url || ""),
    conclusions: row.conclusions.map(String), description: row.description ?? "", content: row.content.slice(0, 64 * 1024),
    truncated: row.content.length > 64 * 1024, cites: cites.map(id => ({ id, title: titleOf(id) })), citedBy } };
}

export default definePlugin({
  capabilities: {
    "pkm.research-map": {
      /**
       * Every paper / idea as a point `{ id, title, authors, year, topic, tags, kind, weight, cites, x, y, z }` (positions
       * in [-1, 1]³ from a deterministic text projection, cached by corpus revision) and the topics with counts.
       * `{ topics?: string[], offset? }`; repeat with `offset: next` until `next` is null.
       */
      map: (params, context) => mapPage(context, params),
      /** One paper for the detail pane: `{ id }` → `{ paper }` (null when gone). */
      paper: (params, context) => paper(context, params),
    },
  },
});
