/**
 * The Research papers of the Knowledge Root (`<Root>/papers/**.md`), read through the kernel's `pkm.root` and parsed the
 * way pkm.knowledge parses them (legacy frontmatter: title, authors, year, topic, tags, conclusions, cites, kind).
 */
import { parseFrontmatter } from "./frontmatter.js";

export interface PaperRow {
  slug: string; title: string; kind: string; authors: unknown[]; year: number | null; topic: any; publisher: any; tags: unknown[];
  url: any; conclusions: unknown[]; cites: Array<{ paper: string; note: string }>; content: string; description?: string;
}
export interface PaperFile { rel: string; size: number; modified: number }
type Call = (capability: string, method: string, params?: unknown) => Promise<any>;

const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : x ? [x] : []);
const year = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isInteger(v)) return v;
  const s = String(v ?? "").trim();
  return /^[+-]?\d+$/.test(s) ? Number.parseInt(s, 10) : null;
};
const nameOf = (key: string) => key.slice(key.lastIndexOf("/") + 1);
/** Asset folders next to a paper (`<name>.assets/`, `_assets/`) hold no papers. */
const isAssetDirectory = (name: string) => name === "_assets" || name.toLowerCase().endsWith(".assets");
const AREA = "papers";
const CONCURRENCY = 16;

export function normCites(v: unknown): Array<{ paper: string; note: string }> {
  const out: Array<{ paper: string; note: string }> = [];
  if (!Array.isArray(v)) return out;
  for (const e of v) {
    if (typeof e === "string") { if (e.trim()) out.push({ paper: e.trim(), note: "" }); }
    else if (e && typeof e === "object") {
      const c = e as Record<string, unknown>;
      const paper = String(c.paper || c.key || "").trim();
      if (paper) out.push({ paper, note: String(c.note || c.comment || "") });
    }
  }
  return out;
}

export function paperRow(key: string, raw: string): PaperRow {
  const { fm, body } = parseFrontmatter(raw);
  return { slug: key, title: fm.title || nameOf(key), kind: fm.kind === "idea" ? "idea" : "paper",
    authors: arr(fm.authors), year: year(fm.year), topic: fm.topic || "", publisher: fm.publisher || "", tags: arr(fm.tags),
    url: fm.url || "", conclusions: arr(fm.conclusions), cites: normCites(fm.cites), content: body,
    description: String(fm.description ?? "") };
}

export function paperResolver(papers: Array<{ slug: string; title: string }>) {
  const byKey = new Map<string, string>(), byTitle = new Map<string, string>();
  for (const p of papers) { byKey.set(p.slug.toLowerCase(), p.slug); byTitle.set(String(p.title).toLowerCase(), p.slug); }
  return (ref: unknown) => {
    let k = String(ref || "").toLowerCase();
    if (k.endsWith(".md")) k = k.slice(0, -3);
    return byKey.get(k) ?? byTitle.get(k);
  };
}

export function citationCounts(papers: PaperRow[]): Map<string, number> {
  const resolve = paperResolver(papers);
  const counts = new Map<string, number>();
  for (const p of papers) for (const c of p.cites) {
    const t = resolve(c.paper);
    if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return counts;
}

const hidden = (rel: string) => rel.split("/").some(part => part.startsWith("."));
const inAssets = (rel: string) => rel.split("/").slice(0, -1).some(isAssetDirectory);

/** Every `.md` under papers/ (not in hidden or asset folders) with size and modification time: one listing, no reads. */
export async function listPapers(call: Call): Promise<PaperFile[]> {
  const stat = await call("pkm.root", "stat", { path: AREA });
  if (!stat?.exists || !stat.directory) return [];
  const accept = (e: { name: string; directory: boolean }) => !e.directory && e.name.toLowerCase().endsWith(".md") && !hidden(e.name) && !inAssets(e.name);
  const whole = await call("pkm.root", "list", { path: AREA, recursive: true });
  if (!whole.truncated) return (whole.entries as Array<{ name: string; directory: boolean; size: number; modified?: number }>)
    .filter(accept).map(e => ({ rel: e.name, size: e.size, modified: e.modified ?? 0 }));
  // A very large papers/ is listed folder by folder.
  const files: PaperFile[] = [];
  const visit = async (rel: string): Promise<void> => {
    const { entries } = await call("pkm.root", "list", { path: rel ? `${AREA}/${rel}` : AREA });
    const folders: Promise<void>[] = [];
    for (const e of entries as Array<{ name: string; directory: boolean; size: number; modified?: number }>) {
      if (e.name.startsWith(".")) continue;
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.directory) { if (!isAssetDirectory(e.name)) folders.push(visit(child)); }
      else if (e.name.toLowerCase().endsWith(".md")) files.push({ rel: child, size: e.size, modified: e.modified ?? 0 });
    }
    await Promise.all(folders);
  };
  await visit("");
  return files;
}

/** Reads and parses the listed papers (unreadable or binary files are left out). */
export async function readPapers(call: Call, files: PaperFile[]): Promise<PaperRow[]> {
  const out: Array<PaperRow | null> = new Array(files.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const i = next++;
      out[i] = await readPaper(call, files[i].rel.slice(0, -3));
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length) }, worker));
  return out.filter((p): p is PaperRow => p !== null);
}

/** Slugs are papers/-relative: no traversal, absolute paths or hidden folders. */
export const safeSlug = (slug: unknown): slug is string => typeof slug === "string" && slug.length > 0 && slug.length <= 1024
  && !slug.startsWith("/") && !slug.includes("\\") && !slug.split("/").some(part => part === "" || part === "." || part === ".." || part.startsWith("."));

export async function readPaper(call: Call, slug: string): Promise<PaperRow | null> {
  if (!safeSlug(slug)) return null;
  let value: { text?: string };
  try { value = await call("pkm.root", "read", { path: `${AREA}/${slug}.md` }); }
  catch (error) {
    if (/does not exist|Is a directory|os error 21|not found/i.test(String((error as Error)?.message))) return null;
    throw error;
  }
  return typeof value?.text === "string" ? paperRow(slug, value.text) : null;
}
