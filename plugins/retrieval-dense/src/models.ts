/**
 * Local model packages: install (download a pinned catalog model, or import a folder), verify (every file's size and
 * SHA-256), remove. Packages live in `<dataDir>/models/<id>/` with a `pkm-model.json` record; installs are staged in a
 * pkm.gc temp folder (collected if an install is abandoned) and the installed folder is registered with pkm.gc as a
 * pinned cache, released when the package is removed. Nothing is ever downloaded without an explicit `install`, and
 * the network and folder access each need the user's grant (pkm.permissions).
 */
import type { PluginContext, ProcessRun } from "@pkm/sdk";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CATALOG, type CatalogModel, catalogBytes, type FileEntry } from "./catalog.js";
import { detached } from "./embedder.js";

export const RECORD = "pkm-model.json";
export const MODEL_SCHEMA = "pkm.retrieval-dense.model/v1";
const MAX_IMPORT_BYTES = 8 * 1024 ** 3;
const DISK_HEADROOM = 256 * 1024 ** 2;

export interface Installed {
  schema: string; id: string; name: string; format: "sentence-transformers" | "pkm-hash"; repository: string | null; revision: string | null;
  licence: string; licenceUrl: string | null; dimensions: number; prompts: { query: string; document: string };
  files: Record<string, FileEntry>; bytes: number; digest: string;
  /** The files are exactly those of a catalog model (published checksums), not just the checksums taken at import. */
  pinned: boolean; catalog: string | null; source: { kind: "download" | "import"; from: string }; installedAt: number;
  verifiedAt: number | null; verified: boolean | null; problems?: string[];
}

export interface Job { id: string; kind: "download" | "import"; state: "running" | "failed" | "done"; done: number; total: number; error?: string; startedAt: number;
  /** Set to stop a download (Plugins › Set up › Stop); the staging folder is removed. */
  cancelled?: boolean }
export const jobs = new Map<string, Job>();

export const modelsDir = (context: PluginContext) => path.join(context.dataDir, "models");
export const modelDir = (context: PluginContext, id: string) => path.join(modelsDir(context), id);
const validId = (id: string) => /^[a-z0-9][a-z0-9._-]{0,63}$/.test(id);

export function installed(context: PluginContext): Installed[] {
  let names: string[] = [];
  try { names = fs.readdirSync(modelsDir(context)); } catch { return []; }
  return names.filter(validId).flatMap(name => {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(modelDir(context, name), RECORD), "utf8"));
      return r?.schema === MODEL_SCHEMA && r.id === name ? [r as Installed] : [];
    } catch { return []; }
  });
}
export const find = (context: PluginContext, id: string) => installed(context).find(m => m.id === id) ?? null;

/** The bundle digest (as the research `local_model_bundle_fingerprint`: relative path + bytes of every file, sorted). */
export function bundleDigest(files: Record<string, FileEntry>): string {
  const h = createHash("sha256");
  for (const name of Object.keys(files).sort()) h.update(name).update(files[name].sha256);
  return h.digest("hex");
}

async function sha256File(file: string): Promise<{ bytes: number; sha256: string }> {
  const h = createHash("sha256");
  let bytes = 0;
  for await (const chunk of fs.createReadStream(file)) { h.update(chunk as Buffer); bytes += (chunk as Buffer).length; }
  return { bytes, sha256: h.digest("hex") };
}

function walk(dir: string, rel = ""): string[] {
  return fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap(e => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.name === RECORD && !rel) return [];
    return e.isDirectory() ? walk(dir, r) : e.isFile() ? [r] : [];
  });
}

/** Check every file of an installed package against its record. */
export async function verify(context: PluginContext, id: string): Promise<Installed> {
  const m = find(context, id);
  if (!m) throw new Error(`model ${id} is not installed`);
  const dir = modelDir(context, id), problems: string[] = [];
  for (const [name, want] of Object.entries(m.files)) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) { problems.push(`${name}: missing`); continue; }
    const got = await sha256File(file);
    if (got.bytes !== want.bytes) problems.push(`${name}: ${got.bytes} bytes, expected ${want.bytes}`);
    else if (got.sha256 !== want.sha256) problems.push(`${name}: checksum differs`);
  }
  const record: Installed = { ...m, verifiedAt: Date.now(), verified: problems.length === 0, ...(problems.length ? { problems } : {}) };
  if (!problems.length) delete record.problems;
  writeRecord(dir, record);
  return record;
}

function writeRecord(dir: string, record: Installed) {
  fs.writeFileSync(path.join(dir, `${RECORD}.tmp`), JSON.stringify(record, null, 2));
  fs.renameSync(path.join(dir, `${RECORD}.tmp`), path.join(dir, RECORD));
}

function freeBytes(dir: string): number {
  try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch { return Number.MAX_SAFE_INTEGER; }
}
function ensureSpace(context: PluginContext, bytes: number) {
  fs.mkdirSync(modelsDir(context), { recursive: true });
  const free = freeBytes(modelsDir(context));
  if (free < bytes + DISK_HEADROOM) throw new Error(`not enough disk space: the model needs ${mb(bytes)} and ${mb(free)} are free`);
}
export const mb = (bytes: number) => `${(bytes / 1024 ** 2).toFixed(bytes < 10 * 1024 ** 2 ? 1 : 0)} MB`;

async function staging(context: PluginContext, prefix: string): Promise<{ rel: string; abs: string }> {
  const t = await context.call<{ path: string }>("pkm.gc", "temp", { prefix, ttl: "1d" });
  const abs = path.join(context.dataDir, t.path);
  fs.mkdirSync(abs, { recursive: true });
  return { rel: t.path, abs };
}

/** Move a verified staging folder into place, write its record and register it with pkm.gc. */
async function finish(context: PluginContext, stage: { rel: string; abs: string }, record: Installed): Promise<Installed> {
  writeRecord(stage.abs, record);
  const target = modelDir(context, record.id);
  fs.rmSync(target, { recursive: true, force: true });
  fs.renameSync(stage.abs, target);
  await context.call("pkm.gc", "release", { path: stage.rel }).catch(() => undefined);
  await context.call("pkm.gc", "register", { path: `models/${record.id}`, kind: "cache", pinned: true, group: "models" }).catch(() => undefined);
  return record;
}

export async function removeModel(context: PluginContext, id: string): Promise<{ removed: boolean; freedBytes: number }> {
  const m = find(context, id);
  if (!m) return { removed: false, freedBytes: 0 };
  fs.rmSync(modelDir(context, id), { recursive: true, force: true });
  await context.call("pkm.gc", "release", { path: `models/${id}` }).catch(() => undefined);
  return { removed: true, freedBytes: m.bytes };
}

function fromCatalog(c: CatalogModel, source: Installed["source"]): Installed {
  return { schema: MODEL_SCHEMA, id: c.id, name: c.name, format: c.format, repository: c.repository, revision: c.revision, licence: c.licence,
    licenceUrl: c.licenceUrl, dimensions: c.dimensions, prompts: c.prompts, files: c.files, bytes: catalogBytes(c), digest: bundleDigest(c.files),
    pinned: true, catalog: c.id, source, installedAt: Date.now(), verifiedAt: Date.now(), verified: true };
}

export interface Approval { id: string; state: string; title?: string }
export type NeedsApproval = { state: "needs-approval"; approval: Approval; reason: string };

async function permission(context: PluginContext, request: object, reason: string): Promise<NeedsApproval | null> {
  const r = await context.call<{ granted: boolean; approval?: Approval }>("pkm.permissions", "request", { ...request, reason });
  return r.granted ? null : { state: "needs-approval", approval: r.approval!, reason };
}

/** Download a catalog model from `baseUrl` (Hugging Face or a mirror), pinned revision, every file checked. */
export async function download(context: PluginContext, modelId: string, baseUrl: string): Promise<Job | NeedsApproval> {
  const c = CATALOG.find(m => m.id === modelId);
  if (!c) throw new Error(`${modelId} is not in the model catalog`);
  const running = jobs.get(c.id);
  if (running?.state === "running") return running;
  ensureSpace(context, catalogBytes(c));
  const base = new URL(baseUrl);
  const hosts = [`${base.hostname}:${base.port || (base.protocol === "http:" ? 80 : 443)}`,
    ...(base.hostname === "huggingface.co" ? ["*.huggingface.co:443", "*.hf.co:443"] : [])];
  const pending = await permission(context, { network: hosts },
    `Download ${c.name} (${mb(catalogBytes(c))}, licence ${c.licence}) from ${base.host}`);
  if (pending) return pending;
  const job: Job = { id: c.id, kind: "download", state: "running", done: 0, total: catalogBytes(c), startedAt: Date.now() };
  jobs.set(c.id, job);
  detached(() => void (async () => {
    const stage = await staging(context, `model-${c.id}-`);
    try {
      for (const [name, want] of Object.entries(c.files)) {
        const url = new URL(`${base.pathname.replace(/\/$/, "")}/${c.repository}/resolve/${c.revision}/${name}`, base);
        const response = await fetch(url, { redirect: "follow" });
        if (!response.ok || !response.body) throw new Error(`download failed (${response.status}): ${name}`);
        const file = path.join(stage.abs, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const out = fs.openSync(file, "w", 0o600), h = createHash("sha256");
        let size = 0;
        try {
          for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
            if (job.cancelled) throw new Error("the download was stopped");
            size += chunk.byteLength;
            if (size > want.bytes) throw new Error(`${name} is larger than the published file`);
            h.update(chunk);
            fs.writeSync(out, chunk);
            job.done += chunk.byteLength;
          }
        } finally { fs.closeSync(out); }
        if (size !== want.bytes || h.digest("hex") !== want.sha256) throw new Error(`${name}: size or checksum differs from the published file`);
      }
      await finish(context, stage, fromCatalog(c, { kind: "download", from: base.origin }));
      job.state = "done";
    } catch (error) {
      job.state = "failed";
      job.error = (error as Error).message;
      fs.rmSync(stage.abs, { recursive: true, force: true });
      await context.call("pkm.gc", "release", { path: stage.rel }).catch(() => undefined);
    }
  })());
  return job;
}

/** The folder to grant for `source`: a Hugging Face cache snapshot links into its repository's blobs. */
export function grantFolder(source: string): string {
  const m = /^(.*\/models--[^/]+--[^/]+)\/snapshots\/[^/]+\/?$/.exec(source);
  return m ? m[1] : source;
}

function readJson(file: string): any { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } }

/**
 * Import a local folder (a Hugging Face snapshot, a copied model folder or a pkm-hash test model). The copy is made by
 * a child process, which sees the folder once the user granted it; the plugin then checks every file it received.
 */
export async function importFolder(context: PluginContext, params: { path: string; id?: string; name?: string; prompts?: { query: string; document: string } })
  : Promise<Installed | NeedsApproval> {
  const source = String(params.path ?? "");
  if (!path.isAbsolute(source)) throw new Error("choose the model folder by its full path");
  const pending = await permission(context, { filesystem: [{ path: grantFolder(source), access: "ro" }] },
    `Read the model folder ${source} to copy it into PKM`);
  if (pending) return pending;
  const run = (argv: string[], cwd?: string) => context.call<ProcessRun>("pkm.process", "run", { argv, ...(cwd ? { cwd } : {}), limits: { timeoutMs: 600_000 } }, { deadlineMs: 620_000 });
  const listing = await run(["find", "-L", source, "-type", "f", "-printf", "%P\\t%s\\n"]);
  if (listing.exitCode !== 0) throw new Error(`PKM cannot read ${source}: ${listing.stderr.trim().split("\n").at(-1) ?? "unknown error"}`);
  const found = new Map(listing.stdout.split("\n").filter(Boolean).map(line => { const [rel, size] = line.split("\t"); return [rel, Number(size)] as const; })
    .filter(([rel]) => !rel.split("/").some(p => p.startsWith(".")) && rel !== RECORD));
  if (!found.size) throw new Error(`${source} has no files`);
  const catalog = CATALOG.find(c => Object.entries(c.files).every(([n, f]) => found.get(n) === f.bytes));
  const wanted = catalog ? Object.keys(catalog.files) : [...found.keys()];
  const total = wanted.reduce((n, rel) => n + (found.get(rel) ?? 0), 0);
  if (total > MAX_IMPORT_BYTES) throw new Error(`the folder holds ${mb(total)}; PKM imports model folders up to ${mb(MAX_IMPORT_BYTES)}`);
  ensureSpace(context, total);
  const id = String(params.id ?? catalog?.id ?? path.basename(source.replace(/\/snapshots\/[^/]+\/?$/, "")).replace(/^models--/, "").toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-").replace(/^-+/, "").slice(0, 64));
  if (!validId(id)) throw new Error(`"${id}" cannot be a model id (letters, digits, . _ -)`);
  const stage = await staging(context, `model-${id}-`);
  try {
    const copy = await run(["cp", "-L", "--parents", "--no-preserve=mode,ownership", "-t", stage.abs, "--", ...wanted], source);
    if (copy.exitCode !== 0) throw new Error(`copying the model failed: ${copy.stderr.trim().split("\n").at(-1)}`);
    const files: Record<string, FileEntry> = {};
    for (const rel of walk(stage.abs)) files[rel] = await sha256File(path.join(stage.abs, rel));
    let record: Installed;
    if (catalog) {
      const bad = Object.entries(catalog.files).filter(([n, f]) => files[n]?.sha256 !== f.sha256).map(([n]) => n);
      if (bad.length) throw new Error(`these files differ from the published ${catalog.name}: ${bad.join(", ")}`);
      record = { ...fromCatalog(catalog, { kind: "import", from: source }), ...(params.id ? { id } : {}) };
    } else {
      const config = readJson(path.join(stage.abs, "config.json"));
      const hashModel = config?.format === "pkm-hash";
      if (!hashModel && !files["modules.json"]) throw new Error("this folder is not a sentence-transformers model (no modules.json) or a PKM test model");
      const pooling = readJson(path.join(stage.abs, "1_Pooling/config.json"));
      const dimensions = Number(hashModel ? config.dimensions : pooling?.word_embedding_dimension ?? config?.hidden_size);
      if (!Number.isInteger(dimensions) || dimensions < 2 || dimensions > 8192) throw new Error("the model does not say how many dimensions it has");
      let readme = "";
      try { readme = fs.readFileSync(path.join(stage.abs, "README.md"), "utf8").slice(0, 4096); } catch { /* none */ }
      const licence = config?.license ?? /^license:\s*(\S+)/m.exec(readme)?.[1] ?? "unknown";
      const e5 = /e5/i.test(id);
      record = { schema: MODEL_SCHEMA, id, name: String(params.name ?? config?.name ?? id), format: hashModel ? "pkm-hash" : "sentence-transformers",
        repository: null, revision: null, licence, licenceUrl: null, dimensions,
        prompts: params.prompts ?? (e5 ? { query: "query: ", document: "passage: " } : { query: "", document: "" }),
        files, bytes: Object.values(files).reduce((n, f) => n + f.bytes, 0), digest: bundleDigest(files), pinned: false, catalog: null,
        source: { kind: "import", from: source }, installedAt: Date.now(), verifiedAt: Date.now(), verified: true };
    }
    return await finish(context, stage, record);
  } catch (error) {
    fs.rmSync(stage.abs, { recursive: true, force: true });
    await context.call("pkm.gc", "release", { path: stage.rel }).catch(() => undefined);
    throw error;
  }
}
