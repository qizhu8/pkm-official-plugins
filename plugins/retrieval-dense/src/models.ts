/**
 * Local model packages: install (download a pinned catalog model, or import a folder), verify (every file's size and
 * SHA-256), remove. Packages live in `<dataDir>/models/<id>/` with a `pkm-model.json` record; installs are staged in a
 * pkm.gc temp folder (collected if an install is abandoned) and the installed folder is registered with pkm.gc as a
 * pinned cache, released when the package is removed. Nothing is ever downloaded without an explicit `install`, and
 * the network and folder access each need the user's grant (pkm.permissions).
 */
import { askFor, brought, thanks } from "./brought.js";
import { type PermissionRequest, type PluginContext, type ProcessRun, requestPermission } from "@pkm/sdk";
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
  /** False for a custom or imported model nobody evaluated yet (shown "Unmeasured"); catalog models are measured or the control. */
  measured?: boolean;
}

export interface Job { id: string; kind: "download" | "import"; state: "running" | "failed" | "done" | "cancelled"; done: number; total: number; error?: string; startedAt: number;
  /** Set to stop a download (Plugins › Set up › Stop); the staging folder is removed. */
  cancelled?: boolean }
export const jobs = new Map<string, Job>();
/** Told about every download as it starts, moves on and ends (the plugin publishes it as an operation). */
let listener: ((job: Job) => void) | null = null;
export const onJob = (fn: ((job: Job) => void) | null) => { listener = fn; };
const tell = (job: Job) => { try { listener?.(job); } catch { /* a listener never stops a download */ } };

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
export type NeedsApproval = { state: "needs-approval"; approval: Approval; reason: string; message?: string; denied?: boolean };

/** The user's click asks (again, after an earlier "no") through PKM's approvals; the view shows Allow / Deny for the approval. */
async function permission(context: PluginContext, request: PermissionRequest, reason: string, want: string): Promise<NeedsApproval | null> {
  const r = await requestPermission(context, { ...request, reason, want, again: true });
  return r.granted ? null : { state: "needs-approval", approval: r.approval ?? { id: "", state: r.blocked ? "denied" : "pending" }, reason, message: r.message,
    ...(r.denied || r.blocked ? { denied: true } : {}) };
}

/** Stop a running download; its staging folder is removed. */
export function cancelDownload(modelId: string): boolean {
  const job = jobs.get(modelId);
  if (job?.state !== "running") return false;
  job.cancelled = true;
  job.state = "cancelled";
  tell(job);
  return true;
}

export interface DownloadOptions {
  /** Stop another running download first (the user confirmed "use this instead"); without it a second download is refused. */
  replace?: boolean;
  /** After the files are in place and checked (e.g. use the model). */
  onDone?: (id: string) => Promise<void>;
}

/**
 * Download a catalog model from `baseUrl` (Hugging Face or a mirror), pinned revision, every file checked. One download at
 * a time: another one is refused unless `replace` (then it is stopped).
 */
export async function download(context: PluginContext, modelId: string, baseUrl: string, options: DownloadOptions = {}): Promise<Job | NeedsApproval> {
  const c = CATALOG.find(m => m.id === modelId);
  if (!c) throw new Error(`${modelId} is not in the model catalog`);
  if (c.unavailable) throw new Error(`${c.name} cannot run in PKM yet: ${typeof c.unavailable === "string" ? c.unavailable : c.unavailable.en}`);
  return fetchModel(context, { id: c.id, name: c.name, repository: c.repository, revision: c.revision, licence: c.licence, files: c.files },
    baseUrl, options, () => fromCatalog(c, { kind: "download", from: new URL(baseUrl).origin }));
}

/** A model to download: pinned revision; `sha256: null` for small files the hub publishes no SHA-256 for (taken at download). */
export interface RemoteModel { id: string; name: string; repository: string; revision: string; licence: string; files: Record<string, { bytes: number; sha256: string | null }> }

const hostsOf = (base: URL) => [`${base.hostname}:${base.port || (base.protocol === "http:" ? 80 : 443)}`,
  ...(base.hostname === "huggingface.co" ? ["*.huggingface.co:443", "*.hf.co:443"] : [])];

/** Files of a sentence-transformers model worth downloading (no images, docs, ONNX/TF/Flax copies, other weights). */
function modelFiles(siblings: Array<{ rfilename: string; size?: number; lfs?: { sha256?: string; size?: number } }>): RemoteModel["files"] {
  const names = new Set(siblings.map(s => s.rfilename));
  const files: RemoteModel["files"] = {};
  for (const s of siblings) {
    const n = s.rfilename;
    if (n.includes("/") && !/^(1_Pooling|2_Normalize)\//.test(n)) continue;
    if (/\.(md|jpg|jpeg|png|webp|gif|pt|h5|msgpack|onnx|ot)$/i.test(n) || n.startsWith(".") || n === "pytorch_model.bin" && names.has("model.safetensors")) continue;
    const bytes = s.lfs?.size ?? s.size;
    if (!Number.isInteger(bytes)) throw new Error(`the hub does not say how large ${n} is`);
    files[n] = { bytes: bytes as number, sha256: s.lfs?.sha256 ?? null };
  }
  if (!files["modules.json"]) throw new Error("this is not a sentence-transformers model (no modules.json)");
  return files;
}

/**
 * A custom model (any sentence-transformers model on Hugging Face or a mirror) at a pinned revision: its files and sizes
 * from the hub's API. Asks for the network access first, like a download.
 */
export async function inspectRemote(context: PluginContext, baseUrl: string, repository: string, revision: string): Promise<RemoteModel | NeedsApproval> {
  if (!/^[A-Za-z0-9][\w.-]{0,95}\/[A-Za-z0-9][\w.-]{0,95}$/.test(repository)) throw new Error("the repository is owner/name, e.g. BAAI/bge-m3");
  if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error("pin the model: the revision is a 40-character commit id (Hugging Face › Files › history)");
  const base = new URL(baseUrl);
  const pending = await permission(context, { network: hostsOf(base) }, `Read the file list of ${repository} from ${base.host}`, `read the file list of ${repository} from ${base.host}`);
  if (pending) return pending;
  const response = await fetch(new URL(`${base.pathname.replace(/\/$/, "")}/api/models/${repository}/revision/${revision}?blobs=true`, base));
  if (!response.ok) throw new Error(`the hub answered ${response.status} for ${repository}@${revision.slice(0, 12)}`);
  const info = await response.json() as any;
  if (info.sha !== revision) throw new Error(`the hub returned revision ${String(info.sha).slice(0, 12)}, not ${revision.slice(0, 12)}`);
  const licence = String(info.cardData?.license ?? info.tags?.find((x: string) => x.startsWith("license:"))?.slice(8) ?? "unknown");
  const id = repository.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(0, 64);
  return { id, name: repository.split("/")[1], repository, revision, licence, files: modelFiles(info.siblings ?? []) };
}

/** Download a custom model the user pinned (`inspectRemote` first): unmeasured until evaluated. */
export async function downloadCustom(context: PluginContext, spec: RemoteModel, baseUrl: string, options: DownloadOptions = {}): Promise<Job | NeedsApproval> {
  if (CATALOG.some(c => c.id === spec.id)) throw new Error(`${spec.repository} is in the catalog: choose it there`);
  return fetchModel(context, spec, baseUrl, options, files => {
    const stage = files.dir;
    const pooling = readJson(path.join(stage, "1_Pooling/config.json")), config = readJson(path.join(stage, "config.json"));
    const dimensions = Number(pooling?.word_embedding_dimension ?? config?.hidden_size);
    if (!Number.isInteger(dimensions) || dimensions < 2 || dimensions > 8192) throw new Error("the model does not say how many dimensions it has");
    const e5 = /e5/i.test(spec.repository);
    return { schema: MODEL_SCHEMA, id: spec.id, name: spec.name, format: "sentence-transformers", repository: spec.repository, revision: spec.revision,
      licence: spec.licence, licenceUrl: `https://huggingface.co/${spec.repository}`, dimensions,
      prompts: e5 ? { query: "query: ", document: "passage: " } : { query: "", document: "" }, files: files.entries,
      bytes: Object.values(files.entries).reduce((n, f) => n + f.bytes, 0), digest: bundleDigest(files.entries), pinned: false, catalog: null,
      source: { kind: "download", from: new URL(baseUrl).origin }, installedAt: Date.now(), verifiedAt: Date.now(), verified: true, measured: false };
  });
}

async function fetchModel(context: PluginContext, spec: RemoteModel, baseUrl: string, options: DownloadOptions,
  record: (files: { dir: string; entries: Record<string, FileEntry> }) => Installed): Promise<Job | NeedsApproval> {
  const running = jobs.get(spec.id);
  if (running?.state === "running") return running;
  const other = [...jobs.values()].find(j => j.state === "running" && j.kind === "download" && j.id !== spec.id);
  if (other && !options.replace)
    throw Object.assign(new Error(`${other.id} is downloading; confirm using ${spec.id} instead (replace) to stop it`), { code: "DOWNLOAD_RUNNING", running: other.id });
  const total = Object.values(spec.files).reduce((n, f) => n + f.bytes, 0);
  ensureSpace(context, total);
  const base = new URL(baseUrl);
  const dir = path.join(context.dataDir, "import"), address = (name: string) => new URL(`${base.pathname.replace(/\/$/, "")}/${spec.repository}/resolve/${spec.revision}/${name}`, base);
  const wanted = Object.entries(spec.files).map(([name, f]) => ({ name, url: address(name).href, bytes: f.bytes, sha256: f.sha256 })), own = new Map<string, string>();
  for (const w of wanted) { const at = await brought(dir, w); if (at) own.set(w.name, at); }
  // With all of it there nothing goes over the network.
  const pending = own.size === wanted.length ? null : await permission(context, { network: hostsOf(base) }, `Download ${spec.name} (${mb(total)}, licence ${spec.licence}) from ${base.host}`,
    `download ${spec.name} (${mb(total)}) from ${base.host}`);
  if (pending) return pending;
  if (other) cancelDownload(other.id);
  const job: Job = { id: spec.id, kind: "download", state: "running", done: 0, total, startedAt: Date.now() };
  jobs.set(spec.id, job);
  tell(job);
  detached(() => void (async () => {
    const stage = await staging(context, `model-${spec.id}-`);
    try {
      const entries: Record<string, FileEntry> = {};
      for (const [name, want] of Object.entries(spec.files)) {
        const his = own.get(name), response = his ? null : await fetch(address(name), { redirect: "follow" });
        if (response && (!response.ok || !response.body)) throw new Error(`download failed (${response.status}): ${name}`);
        const body = his ? fs.createReadStream(his, { highWaterMark: 1 << 20 }) : response!.body;
        const file = path.join(stage.abs, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const out = fs.openSync(file, "w", 0o600), h = createHash("sha256");
        let size = 0;
        try {
          for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
            if (job.cancelled) throw new Error("the download was stopped");
            size += chunk.byteLength;
            if (size > want.bytes) throw new Error(`${name} is larger than the published file`);
            h.update(chunk);
            fs.writeSync(out, chunk);
            job.done += chunk.byteLength;
            tell(job);
          }
        } finally { fs.closeSync(out); }
        const digest = h.digest("hex");
        if (size !== want.bytes || (want.sha256 && digest !== want.sha256)) throw new Error(`${name}: size or checksum differs from the published file`);
        entries[name] = { bytes: size, sha256: digest };
      }
      await finish(context, stage, record({ dir: stage.abs, entries }));
      thanks([...own.values()]);
      job.state = "done";
      tell(job);
      await options.onDone?.(spec.id).catch(error => context.log.warn(`after downloading ${spec.id}: ${(error as Error).message}`));
    } catch (error) {
      job.state = job.cancelled ? "cancelled" : "failed";
      if (!job.cancelled) { const bring = askFor(dir, spec.name, wanted.filter(w => !own.has(w.name))); job.error = [(error as Error).message, ...bring ?? []].join("\n"); }
      if (!job.cancelled) tell(job);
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
    `Read the model folder ${source} to copy it into PKM`, `read the model folder ${source}`);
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
