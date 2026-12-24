/**
 * Freezes a Knowledge Root copy into the benchmark corpus: the exact retrieval documents PKM's knowledge plugin feeds
 * every `pkm.retrieval.backend` (`allDocuments`), the L2 Markdown sections pkm.retrieval-bm25 / -dense name
 * (`slice`), and the Exact + BM25 engine (`lexicalSearch`) rankings for the given queries.
 *
 * Build and run (PKM core checkout in PKM_REPO; reads only the corpus copy):
 *   esbuild bench/export_corpus.ts --bundle --platform=node --format=esm --outfile=bench/.out/export_corpus.mjs \
 *     --alias:@pkm-core=$PKM_REPO/plugins
 *   node bench/.out/export_corpus.mjs corpus <root-copy> <out.json>
 *   node bench/.out/export_corpus.mjs lexical <corpus.json> <queries.json> <out.json> [limit]
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { allDocuments } from "@pkm-core/knowledge/src/tools.js";
import type { Root } from "@pkm-core/knowledge/src/root.js";
import { buildCorpus, indexDocument, lexicalSearch, type Document } from "@pkm-core/retrieval-bm25/src/engine.js";
import { slice } from "@pkm-core/retrieval-bm25/src/passages.js";

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** A read-only `pkm.root` over a folder (what the kernel serves to the knowledge plugin). */
function fsRoot(base: string): Root {
  const abs = (p: string) => path.join(base, p);
  const readFile = async (p: string) => {
    try {
      const st = fs.statSync(abs(p));
      if (st.isDirectory()) return null;
      const bytes = fs.readFileSync(abs(p));
      const text = bytes.toString("utf8");
      return { text: Buffer.from(text, "utf8").equals(bytes) ? text : null, sha256: sha256(bytes), modified: st.mtimeMs, size: st.size };
    } catch { return null; }
  };
  const refuse = async () => { throw new Error("read-only benchmark root"); };
  return {
    read: async p => (await readFile(p))?.text ?? null,
    readFile,
    readRaw: async p => ({ text: fs.readFileSync(abs(p), "utf8") }),
    stat: async p => {
      try { const st = fs.statSync(abs(p)); return { exists: true, directory: st.isDirectory(), size: st.size, modified: st.mtimeMs }; }
      catch { return { exists: false }; }
    },
    list: async p => {
      try {
        return fs.readdirSync(abs(p), { withFileTypes: true }).map(e => {
          const st = fs.statSync(path.join(abs(p), e.name));
          return { name: e.name, directory: st.isDirectory(), size: st.size, modified: st.mtimeMs };
        });
      } catch { return []; }
    },
    listRecursive: async () => null,
    readFiles: async () => null,
    readBytes: async p => { const f = await readFile(p); return f ? { bytes: fs.readFileSync(abs(p)), sha256: f.sha256 } : null; },
    write: refuse, rename: refuse, remove: refuse, mkdir: refuse, writeBytes: refuse,
  };
}

async function corpus(rootDir: string, out: string) {
  const docs = await allDocuments(fsRoot(rootDir));
  const rows = docs.map(d => ({ ...d, sections: slice(d.body).map(s => ({ ...s, id: `${d.skill_id}#${s.start}-${s.end}` })) }));
  fs.writeFileSync(out, JSON.stringify({ root: rootDir, exported_at: new Date().toISOString(), documents: rows }));
  const by: Record<string, number> = {};
  for (const d of docs) by[d.content_type] = (by[d.content_type] ?? 0) + 1;
  console.log(JSON.stringify({ documents: docs.length, sections: rows.reduce((n, d) => n + d.sections.length, 0), by }));
}

function lexical(corpusFile: string, queriesFile: string, out: string, limit = 100) {
  const docs = JSON.parse(fs.readFileSync(corpusFile, "utf8")).documents as Document[];
  const t0 = performance.now();
  const c = buildCorpus(docs.map(indexDocument));
  const buildMs = performance.now() - t0;
  const queries = JSON.parse(fs.readFileSync(queriesFile, "utf8")) as Array<{ id: string; query: string }>;
  const results: Record<string, { ids: string[]; scores: number[]; routes: string[][]; ms: number }> = {};
  for (const q of queries) {
    const s = performance.now();
    const r = lexicalSearch(c, q.query, limit);
    results[q.id] = { ids: r.hits.map(h => h.doc.document.skill_id), scores: r.hits.map(h => h.score), routes: r.hits.map(h => h.routes), ms: performance.now() - s };
  }
  fs.writeFileSync(out, JSON.stringify({ build_ms: buildMs, results }));
}

const [mode, ...args] = process.argv.slice(2);
if (mode === "corpus") await corpus(args[0], args[1]);
else if (mode === "lexical") lexical(args[0], args[1], args[2], args[3] ? Number(args[3]) : 100);
else { console.error("usage: corpus <root> <out> | lexical <corpus> <queries> <out> [limit]"); process.exit(2); }
