/**
 * Setup after install (SDK 1.74 `setupProvider`, manifest `setup`): the three things dense search needs before it
 * answers, each started by the user in Plugins › Set up, with its size, progress and what to do when it fails.
 *
 *   python  a Python with sentence-transformers: an environment of the Environments plugin, or a new one PKM creates
 *   model   a model package: download a pinned catalog model (size shown; asks for the network access in the click),
 *           or use one already installed or imported; every file is checked against its published checksum
 *   index   the first index: every document and L2 section embedded (progress and the time left)
 *
 * Nothing is downloaded or built before the user clicks.
 */
import { type Localized, type PermissionNeed, type PermissionRequest, type PluginContext, requestPermission, type SetupCheck, SetupError, type SetupFoundChoice, setupProvider, type SetupRunInput } from "@pkm/sdk";
import { detached } from "./embedder.js";
import fs from "node:fs";
import { CATALOG, catalogBytes } from "./catalog.js";
import { download, find, installed, jobs, mb, verify } from "./models.js";
import { type Device, deviceWords } from "./pace.js";

export interface SetupDeps {
  config(context: PluginContext): Promise<{ model: string | null; environment: string | null; python: string | null; threads: number; baseUrl: string }>;
  setConfig(context: PluginContext, change: Record<string, unknown>): Promise<unknown>;
  python(context: PluginContext, cfg: any): Promise<{ python: string; folder: string | null }>;
  /** The read access the model's Python needs (asked through PKM's approvals). */
  pythonRequest(folder: string): PermissionRequest;
  /** The Python permission the model waits for, if it asked (pending or refused). */
  permissionNeed(): PermissionNeed | null;
  useModel(context: PluginContext, id: string | null): Promise<void>;
  rebuild(context: PluginContext): Promise<unknown>;
  /** Stop the build, keeping what it embedded (the setup's Stop; Resume continues). */
  pause(context: PluginContext): void;
  status(context: PluginContext): Promise<any>;
  building(): { done: number; total: number; since: number; resumed?: number; etaMs?: number | null; rate?: number | null; device?: Device | null } | null;
  /** The plan: texts to embed, the time on the CPU and the GPU (index.ts `estimate`). */
  estimate(context: PluginContext): Promise<any>;
  gpu(context: PluginContext): Promise<{ available: boolean; kinds: string[]; granted: boolean }>;
  askGpu(context: PluginContext): Promise<{ granted: boolean; code?: string; message: string }>;
}

const ENV_NAME = "pkm-dense";
const L = (en: string, zh: string): Localized => ({ en, "zh-hans": zh });
/** Both texts, for composing. */
const T = (en: string, zh: string) => ({ en, "zh-hans": zh });
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("stopped")); }, { once: true });
});

/** Registered environments, or null without the Environments plugin. */
async function environments(context: PluginContext): Promise<any[] | null> {
  try { return (await context.call<any>("pkm.environments", "list", {})).environments ?? []; } catch { return null; }
}

/** Wait for an Environments job (create, package install) and pass its progress on. */
async function waitJob(context: PluginContext, id: string, signal: AbortSignal, report: (d: number, t?: number, detail?: Localized) => void, detail: Localized): Promise<any> {
  for (;;) {
    const job = ((await context.call<any>("pkm.environments", "jobs.list", {})).jobs ?? []).find((j: any) => j.id === id);
    if (!job || job.state === "done") return job?.result;
    if (job.state === "failed") throw new SetupError(job.error ?? "failed", L("Check the network and that python3 with venv is installed, then try again; or choose an existing environment.",
      "检查网络，并确认已安装带 venv 的 python3，然后重试；或选择一个已有的环境。"));
    report(NaN, undefined, detail);
    await sleep(1000, signal);
  }
}

/** What the deep check found: packages that do not import, their versions, or why Python itself failed. */
interface Probe { missing: string[]; versions: Record<string, string>; errors: Record<string, string>; error?: string }
const PROBE = `import json, importlib, importlib.metadata as md
out = {"missing": [], "versions": {}, "errors": {}}
for mod, dist in [("torch", "torch"), ("transformers", "transformers"), ("sentence_transformers", "sentence-transformers")]:
    try:
        importlib.import_module(mod)
        out["versions"][dist] = md.version(dist)
    except ModuleNotFoundError:
        out["missing"].append(dist)
    except Exception as e:
        out["errors"][dist] = str(e)[:300]
print(json.dumps(out))`;
const probes = new Map<string, { result: Probe | null; promise: Promise<Probe> }>();
async function runProbe(context: PluginContext, python: string): Promise<Probe> {
  let result: Probe;
  try {
    const r = await context.call<any>("pkm.process", "run", { argv: [python, "-c", PROBE], limits: { timeoutMs: 60_000 } }, { deadlineMs: 65_000 });
    const line = String(r.stdout ?? "").trim().split("\n").pop() ?? "";
    result = r.exitCode === 0 && line.startsWith("{") ? JSON.parse(line) : { missing: [], versions: {}, errors: {}, error: `${python} did not run: ${String(r.stderr ?? "").trim().split("\n").pop() ?? r.exitCode}` };
  } catch (error) { result = { missing: [], versions: {}, errors: {}, error: `${python} did not run: ${(error as Error).message}` }; }
  probes.set(python, { result, promise: Promise.resolve(result) });
  return result;
}
function startProbe(context: PluginContext, python: string) {
  const entry = { result: null as Probe | null, promise: Promise.resolve(null as unknown as Probe) };
  entry.promise = runProbe(context, python);
  probes.set(python, entry);
  entry.promise.catch(() => probes.delete(python));
}
/** Download estimate: PyTorch with its libraries is the big part. */
const missingBytes = (r: Probe) => r.missing.includes("torch") || r.errors.torch ? 2_500_000_000 : 150_000_000;
const envChoice = (e: { id: string }) => `env-${String(e.id).toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 30)}`;
/** Whether the sandboxed model process may read `folder` (system folders always). */
async function readable(context: PluginContext, folder: string | null): Promise<boolean> {
  if (!folder || folder === "/usr" || folder.startsWith("/usr/")) return true;
  try {
    const list = await context.call<any>("pkm.permissions", "list", {});
    return (list.filesystem ?? []).some((g: { path: string }) => folder === g.path || folder.startsWith(g.path.replace(/\/$/, "") + "/"));
  } catch { return false; }
}
/** The environment a choice names: its id, Python and folder. */
async function targetOf(context: PluginContext, choice: string | null): Promise<{ env: string; python: string; folder: string | null } | null> {
  const e = (await environments(context))?.find(x => envChoice(x) === choice);
  return e ? { env: e.id, python: e.python, folder: e.path || null } : null;
}

const n = (x: number) => Math.round(x).toLocaleString("en");
/** "about 12 min", "约 12 分钟". */
function span(seconds: number, lang: "en" | "zh-hans"): string {
  const m = Math.round(seconds / 60);
  if (lang === "en") return seconds < 60 ? `${Math.max(1, Math.round(seconds))} s` : m < 90 ? `${m} min` : `${(seconds / 3600).toFixed(1)} h`;
  return seconds < 60 ? `${Math.max(1, Math.round(seconds))} 秒` : m < 90 ? `${m} 分钟` : `${(seconds / 3600).toFixed(1)} 小时`;
}
/** "Embedded 4,200 of 12,944 texts (4,120 resumed) · 9.8 texts/s · about 15 min left · on CPU, 8 threads". */
function progressText(b: NonNullable<ReturnType<SetupDeps["building"]>>): Localized {
  const rate = b.rate ? (b.rate >= 10 ? n(b.rate) : b.rate.toFixed(1)) : null;
  const left = Number.isFinite(b.etaMs) && b.done < b.total ? (b.etaMs as number) / 1000 : null;
  const where = deviceWords(b.device);
  const en = [`Embedded ${n(b.done)} of ${n(b.total)} texts${b.resumed ? ` (${n(b.resumed)} resumed)` : ""}`, rate && `${rate} texts/s`,
    left !== null && `about ${span(left, "en")} left`, where?.en].filter(Boolean).join(" · ");
  const zh = [`已嵌入 ${n(b.done)} / ${n(b.total)} 段文字${b.resumed ? `（续上 ${n(b.resumed)}）` : ""}`, rate && `每秒 ${rate} 段`,
    left !== null && `约剩 ${span(left, "zh-hans")}`, where?.["zh-hans"]].filter(Boolean).join(" · ");
  return L(en, zh);
}

export function denseSetup(deps: SetupDeps) {
  // The download this setup started (Settings › Retrieval models shows every download; setup reports its own).
  let started: string | null = null;
  const remedyPython = L("Choose a Python environment that has sentence-transformers in step 1, or let PKM create one.",
    "在第 1 步选择装有 sentence-transformers 的 Python 环境，或让 PKM 创建一个。");
  async function runIndex({ context, signal, report }: SetupRunInput) {
    const cfg = await deps.config(context) as any;
    const id = cfg.model ?? cfg.chosen ?? installed(context).find(m => m.verified !== false)?.id;
    if (!id) throw new SetupError("no model is installed", L("Set up the model first.", "先完成模型这一步。"));
    let failure: unknown = null;
    // Switching the model on starts its build; else build now (continuing a stopped build from its saved progress).
    if (cfg.model !== id) await deps.useModel(context, id);
    else deps.rebuild(context).catch(error => { failure = error; });
    // Stop: the build pauses with what it embedded saved; Resume continues from there.
    signal.addEventListener("abort", () => deps.pause(context), { once: true });
    for (;;) {
      if (signal.aborted) throw new Error("stopped");
      const b = deps.building();
      if (b?.total) report(b.done, b.total, progressText(b));
      if (failure && (failure as Error).name !== "BuildStopped") throw new SetupError((failure as Error).message, remedyPython);
      const s = await deps.status(context);
      if (!b && (s.state === "ready" || s.state === "loading")) return;
      if (!b && (s.state === "runtime-error" || s.state === "error")) throw new SetupError(s.message, remedyPython);
      // Paused or cancelled elsewhere (Settings › Retrieval models): this run ends; the step says where it stopped.
      if (!b && (s.state === "paused" || s.state === "stopped")) return;
      if (!b && s.state === "waiting") report(s.paused?.done ?? 0, s.paused?.total || 1, s.paused?.held === "battery"
        ? L("Waiting for mains power", "等待接通电源") : L("Waiting until the computer is idle", "等待电脑空闲"));
      await sleep(500).catch(() => undefined);
    }
  }

  return setupProvider({
    python: {
      // Creating an environment or installing packages is a job of the Environments plugin: it runs to the end.
      stoppable: false,
      async check(context): Promise<SetupCheck> {
        const cfg = await deps.config(context);
        const listed = await environments(context);
        const envs = listed ?? [];
        const choices: SetupFoundChoice[] = envs.filter(e => e.runtime === "python" || e.python).filter(e => !e.missing).map(e => ({
          id: envChoice(e), title: L(`Use ${e.name}`, `使用 ${e.name}`), description: e.python,
          recommended: e.managedKind === "retrieval-runtime" || e.name === ENV_NAME, env: e.id,
        } as SetupFoundChoice & { env: string }));
        if (!listed) choices.push({ id: "create", title: L("Create a Python environment", "创建 Python 环境"), unavailable: L("Needs the Environments plugin (Tools › Environments).", "需要“环境”插件（工具 › 环境）。") });
        let py: { python: string; folder: string | null };
        try { py = await deps.python(context, cfg); } catch { return { done: false, choices }; }
        const env = envs.find(e => e.id === cfg.environment) ?? envs.find(e => e.python === py.python);
        const choice = env ? envChoice(env) : null;
        // Deep check: the packages must import (in a few seconds; cached until a step changes the environment).
        if (!await readable(context, py.folder)) {
          // Asked already (a pending or refused approval): Allow / Deny right on the step. Else Start asks.
          const asked = deps.permissionNeed();
          if (asked?.approval) return { done: false, choices, choice, problem: { message: asked.message.replace(/^(It|You did not allow it)/, m => m === "It" ? "Dense retrieval" : "You did not allow Dense retrieval"),
            code: "needs-approval", approval: asked.approval } };
          return { done: false, choices, choice,
            detail: L(`Start lets PKM read ${py.folder} and check its packages.`, `点击“开始”后 PKM 读取 ${py.folder} 并检查其中的包。`) };
        }
        const probe = probes.get(py.python);
        if (!probe?.result) {
          if (!probe) startProbe(context, py.python);
          return { done: false, choices, choice, running: { progress: null, detail: L(`Checking the packages of ${py.python}…`, `正在检查 ${py.python} 的包…`) } };
        }
        const r = probe.result;
        if (r.error) return { done: false, choices, choice, problem: { message: r.error, remedy: remedyPython } };
        if (r.missing.length || Object.keys(r.errors).length) {
          const managed = !!env?.managedKind;
          choices.unshift({ id: "install-missing", title: L(`Install missing packages: ${r.missing.join(", ") || Object.keys(r.errors).join(", ")}`,
            `安装缺少的包：${r.missing.join(", ") || Object.keys(r.errors).join(", ")}`),
            description: L(`Into ${env?.name ?? py.python}, from PyPI.`, `装进 ${env?.name ?? py.python}，来自 PyPI。`), downloadBytes: missingBytes(r), seconds: r.missing.includes("torch") ? 600 : 120,
            recommended: true, ...(!env ? { unavailable: L("This Python is not an environment of Tools › Environments; choose or create one.", "这个 Python 不在 工具 › 环境 里；请选择或创建一个环境。") }
              : managed ? { unavailable: L("PKM manages this environment and keeps it unchanged; choose another or create pkm-dense.", "这个环境由 PKM 管理，保持不变；请选择其他环境或创建 pkm-dense。") } : {}) });
          const broken = Object.entries(r.errors).map(([k, v]) => `${k}: ${v}`);
          return { done: false, choices, choice: !env || managed ? choice : "install-missing",
            detail: L(`Missing in ${py.python}: ${[...r.missing, ...broken].join("; ")}`, `${py.python} 缺少：${[...r.missing, ...broken].join("；")}`) };
        }
        return { done: true, choices, choice, detail: L(`Python: ${py.python} · ${Object.entries(r.versions).map(([k, v]) => `${k} ${v}`).join(", ")}`,
          `Python：${py.python} · ${Object.entries(r.versions).map(([k, v]) => `${k} ${v}`).join("、")}`) };
      },
      // Inside the click: reading the environment's folder (a folder grant always asks the user once).
      async prepare({ choice, context }) {
        if (choice === "create") return null;
        const target = await targetOf(context, choice);
        if (target?.folder && !await readable(context, target.folder)) {
          // The user's click asks again after an earlier "no".
          const r = await requestPermission(context, { ...deps.pythonRequest(target.folder), again: true });
          if (!r.granted) throw SetupError.approval(r.message.replace(/^It /, "Dense retrieval "), r.approval);
        }
        return null;
      },
      async run({ choice, context, signal, report }) {
        if (choice === "create") {
          const base = ["/usr/bin/python3", "/usr/local/bin/python3", "/opt/homebrew/bin/python3"].find(p => fs.existsSync(p));
          if (!base) throw new SetupError("python3 was not found on this computer", L("Install Python 3 (with venv), then try again.", "安装 Python 3（含 venv）后重试。"));
          let env = (await environments(context))?.find(e => e.name === ENV_NAME);
          if (!env) {
            const job = await context.call<any>("pkm.environments", "create", { runtime: "python", manager: "venv", name: ENV_NAME, python: base,
              description: "Python for PKM dense retrieval (sentence-transformers)" });
            env = await waitJob(context, job.id, signal, report, L("Creating the environment…", "正在创建环境…"));
          }
          if (!env?.id) throw new SetupError("the environment was not registered", remedyPython);
          const job = await context.call<any>("pkm.environments", "packages.install", { id: env.id, spec: "sentence-transformers" });
          await waitJob(context, job.id, signal, report, L("Installing sentence-transformers and PyTorch (this takes a few minutes)…", "正在安装 sentence-transformers 和 PyTorch（需要几分钟）…"));
          await deps.setConfig(context, { environment: env.id, python: null });
          probes.clear();
          return;
        }
        if (choice === "install-missing") {
          const cfg = await deps.config(context);
          const py = await deps.python(context, cfg);
          const env = (await environments(context))?.find(e => e.id === cfg.environment) ?? (await environments(context))?.find(e => e.python === py.python);
          const r = probes.get(py.python)?.result ?? await runProbe(context, py.python);
          if (!env) throw new SetupError("this Python is not a registered environment", remedyPython);
          const specs = r.missing.includes("sentence-transformers") || Object.keys(r.errors).length ? ["sentence-transformers"] : r.missing;
          for (const spec of specs) {
            const job = await context.call<any>("pkm.environments", "packages.install", { id: env.id, spec });
            await waitJob(context, job.id, signal, report, L(`Installing ${spec} (with what it needs)…`, `正在安装 ${spec}（及其依赖）…`));
          }
          probes.delete(py.python);
          report(NaN, undefined, L("Checking the packages again…", "正在重新检查包…"));
          const again = await runProbe(context, py.python);
          if (again.missing.length || again.error) throw new SetupError(`still missing: ${again.missing.join(", ") || again.error}`, remedyPython);
          return;
        }
        const target = await targetOf(context, choice);
        if (!target) throw new SetupError(`unknown choice ${choice}`);
        await deps.setConfig(context, { environment: target.env, python: null });
        probes.delete(target.python);
        report(NaN, undefined, L("Checking the packages…", "正在检查包…"));
        await runProbe(context, target.python);
      },
    },
    model: {
      async check(context): Promise<SetupCheck> {
        const cfg = await deps.config(context);
        const list = installed(context);
        const running = [...jobs.values()].find(j => j.state === "running" && (j.id === started || !started));
        const choices: SetupFoundChoice[] = list.filter(m => !m.catalog).map(m => ({ id: m.id.replace(/[^a-z0-9-]+/g, "-").slice(0, 40), title: L(`Use ${m.name} (installed)`, `使用 ${m.name}（已安装）`),
          description: L(`${mb(m.bytes)} · ${m.dimensions}d · unmeasured: treat its results as a trial until evaluated`, `${mb(m.bytes)} · ${m.dimensions} 维 · 未经测量：评估之前请当作试用`), more: true, model: m.id } as SetupFoundChoice & { model: string }));
        // The catalog follows the research: recommended (the delivered engine), the control, and experimental ones (More choices).
        const both = (a: any, b: any): Localized => ({ en: `${typeof a === "string" ? a : a.en} ${typeof b === "string" ? b : b.en}`,
          "zh-hans": `${typeof a === "string" ? a : a["zh-hans"] ?? a.en} ${typeof b === "string" ? b : b["zh-hans"] ?? b.en}` });
        for (const c of CATALOG) {
          const have = list.find(m => m.catalog === c.id);
          choices.push({ id: c.id, title: L(have ? `${c.name} (installed)` : c.name, have ? `${c.names["zh-hans"] ?? c.name}（已安装）` : c.names["zh-hans"] ?? c.name),
            description: both(c.tradeoff, c.evidence), why: c.why, more: c.tier === "experimental",
            ...(have || c.unavailable ? {} : { downloadBytes: catalogBytes(c), diskBytes: catalogBytes(c) }), recommended: c.tier === "recommended",
            ...(c.unavailable ? { unavailable: c.unavailable as Localized } : {}) });
        }
        const use = (cfg.model ? find(context, cfg.model) : null) ?? list.find(m => m.verified !== false) ?? null;
        const idOf = (m: { id: string; catalog: string | null }) => m.catalog ?? m.id.replace(/[^a-z0-9-]+/g, "-").slice(0, 40);
        if (running) return { done: false, choices, choice: running.id, running: { progress: running.total ? running.done / running.total : null,
          detail: L(`Downloaded ${mb(running.done)} of ${mb(running.total)}`, `已下载 ${mb(running.done)} / ${mb(running.total)}`) } };
        const failed = started ? [...jobs.values()].find(j => j.id === started && j.state === "failed") : undefined;
        if (!use) return { done: false, choices, ...(failed ? { problem: { message: failed.error ?? "the download failed",
          remedy: L("Check the network (or the download address in Settings › Retrieval models), then try again.", "检查网络（或 设置 › 检索模型 里的下载地址）后重试。") } } : {}) };
        return { done: use.verified !== false, choices, choice: idOf(use),
          detail: L(`${use.name} · ${mb(use.bytes)} · ${use.verified ? "every file checked" : "not checked"}`, `${use.name} · ${mb(use.bytes)} · ${use.verified ? "所有文件已校验" : "未校验"}`),
          ...(use.verified === false ? { problem: { message: `${use.name} is damaged: ${(use.problems ?? []).join("; ")}`, remedy: L("Remove it in Settings › Retrieval models and download it again.", "在 设置 › 检索模型 里删除后重新下载。") } } : {}) };
      },
      async downloadBytes(choice, context) {
        const c = CATALOG.find(x => x.id === choice);
        return c && !installed(context).some(m => m.catalog === c.id) ? catalogBytes(c) : undefined;
      },
      // Inside the click: the network access for the download (the kernel grants it for the user's action).
      async prepare({ choice, context }) {
        const c = CATALOG.find(x => x.id === choice);
        if (!c || installed(context).some(m => m.catalog === c.id)) return null;
        const cfg = await deps.config(context);
        // The user chose this model in Set up: another running download is replaced, not run in parallel.
        const job = await download(context, c.id, cfg.baseUrl, { replace: true });
        if ("state" in job && job.state === "needs-approval")
          throw SetupError.approval(`Dense retrieval needs your permission to download from ${new URL(cfg.baseUrl).host}`, { ...job.approval, kind: "permission", title: job.approval.title ?? "" } as any);
        started = c.id;
        return c.id;
      },
      async run({ choice, prepared, context, signal, report }) {
        const c = CATALOG.find(x => x.id === choice);
        let id = c ? installed(context).find(m => m.catalog === c.id)?.id ?? null : null;
        if (prepared) {
          const job = jobs.get(String(prepared));
          for (;;) {
            if (signal.aborted) { if (job) job.cancelled = true; throw new Error("stopped"); }
            if (!job || job.state === "done") break;
            if (job.state === "failed") throw new SetupError(job.error ?? "the download failed", L("Check the network (or the download address in Settings › Retrieval models), then try again.", "检查网络（或 设置 › 检索模型 里的下载地址）后重试。"));
            report(job.done, job.total, L(`Downloaded ${mb(job.done)} of ${mb(job.total)}`, `已下载 ${mb(job.done)} / ${mb(job.total)}`));
            await sleep(500).catch(() => undefined);
          }
          id = String(prepared);
        }
        if (!id) id = installed(context).find(m => m.id === choice || m.id.replace(/[^a-z0-9-]+/g, "-").slice(0, 40) === choice)?.id ?? null;
        if (!id) throw new SetupError(`model ${choice} is not installed`);
        report(1, 1, L("Checking every file…", "正在校验每个文件…"));
        const m = await verify(context, id);
        if (!m.verified) throw new SetupError(`${m.name} is damaged: ${(m.problems ?? []).join("; ")}`, L("Remove it in Settings › Retrieval models and download it again.", "在 设置 › 检索模型 里删除后重新下载。"));
        const cfg = await deps.config(context);
        // Keep the model choice; the index step turns dense search on.
        if (cfg.model && cfg.model !== id) await deps.useModel(context, id);
        await deps.setConfig(context, { chosen: id });
      },
    },
    index: {
      // Stop keeps what was embedded: Resume (or Build) continues from there, also after a restart.
      stoppable: true,
      // Stop on a build that continued by itself (after a restart, without a setup job here): pause it too.
      stop(context) { deps.pause(context); },
      async check(context): Promise<SetupCheck> {
        const s = await deps.status(context);
        const b = deps.building();
        if (s.state === "ready" || s.state === "loading") return { done: true, detail: L(`${s.documents} documents and ${s.sections} sections indexed`, `已索引 ${s.documents} 篇文档、${s.sections} 个章节`) };
        if (b && s.model) {
          if (!b.total) return { done: false, running: { progress: null, detail: L("Reading the documents…", "正在读取文档…") } };
          return { done: false, running: { progress: b.done / b.total, detail: progressText(b) } };
        }
        if (s.state === "waiting" && s.paused) return { done: false, running: { progress: s.paused.total ? s.paused.done / s.paused.total : null,
          detail: s.paused.held === "battery" ? L(`Waiting for mains power · ${n(s.paused.done)} of ${n(s.paused.total)} texts done`, `等待接通电源 · 已完成 ${n(s.paused.done)} / ${n(s.paused.total)} 段文字`)
            : L(`Waiting until the computer is idle · ${n(s.paused.done)} of ${n(s.paused.total)} texts done`, `等待电脑空闲 · 已完成 ${n(s.paused.done)} / ${n(s.paused.total)} 段文字`) } };
        // Waits for the Python folder: Allow / Deny right on the step (the index build goes on once allowed).
        if (s.model && s.state === "needs-permission")
          return { done: false, problem: { message: String(s.runtime?.problem?.message ?? s.message), code: "needs-approval", approval: s.approval ?? null } };
        if (s.model && (s.state === "runtime-error" || s.state === "error"))
          return { done: false, problem: { message: s.message, remedy: remedyPython } };
        if ((s.state === "paused" || s.state === "stopped") && s.paused)
          return { done: false, detail: L(`${s.state === "paused" ? "Paused" : "Stopped"} at ${n(s.paused.done)} of ${n(s.paused.total)} texts: building again continues from there.`,
            `${s.state === "paused" ? "已暂停" : "已停止"}于 ${n(s.paused.done)} / ${n(s.paused.total)} 段文字：再次构建会从那里继续。`) };
        // Not built yet: the plan for this computer — the CPU, or the GPU when it has one (the user chooses).
        const plan = s.model || (await deps.config(context) as any).chosen ? await deps.estimate(context).catch(() => null) : null;
        const saved = s.paused?.done ? T(`${n(s.paused.done)} of ${n(s.paused.total)} texts are already done: it continues from there. `, `已完成 ${n(s.paused.done)} / ${n(s.paused.total)} 段文字：会从那里继续。`) : null;
        if (!plan) return { done: false, ...(saved ? { detail: saved } : {}) };
        const cfg = await deps.config(context) as any;
        const cpuWords = T(`On the CPU, ${plan.cpu.threads} threads at background priority`, `用 CPU，${plan.cpu.threads} 个线程，后台优先级`);
        const how = (measured: boolean) => measured ? T("measured on this computer", "按这台电脑实测") : T("estimate; measured once it starts", "估计值；开始后按实测");
        const texts = T(`${n(plan.left)} texts to embed`, `要嵌入 ${n(plan.left)} 段文字`);
        const detail = L(`${saved?.en ?? ""}${texts.en} · about ${span(plan.cpu.seconds, "en")} on the CPU${plan.gpu.available ? `, about ${span(plan.gpu.seconds, "en")} on the GPU` : ""}${plan.measuring ? " · measuring the speed here…" : ""}`,
          `${saved?.["zh-hans"] ?? ""}${texts["zh-hans"]} · CPU 约 ${span(plan.cpu.seconds, "zh-hans")}${plan.gpu.available ? `，GPU 约 ${span(plan.gpu.seconds, "zh-hans")}` : ""}${plan.measuring ? " · 正在测量这台电脑的速度…" : ""}`);
        if (!plan.gpu.available) return { done: false, detail };
        const choices: SetupFoundChoice[] = [
          { id: "gpu", title: L("Use the GPU (much faster)", "使用 GPU（快得多）"), recommended: true, seconds: plan.gpu.seconds, cpu: "low",
            description: L(`${plan.gpu.kinds.includes("nvidia") ? "NVIDIA GPU" : plan.gpu.kinds.includes("amd") ? "AMD GPU" : "GPU"} · ${plan.gpu.granted ? "allowed" : "your click lets the model's process use it"} · ${how(plan.gpu.measured).en}`,
              `${plan.gpu.kinds.includes("nvidia") ? "NVIDIA GPU" : plan.gpu.kinds.includes("amd") ? "AMD GPU" : "GPU"} · ${plan.gpu.granted ? "已允许" : "点击即允许模型进程使用它"} · ${how(plan.gpu.measured)["zh-hans"]}`) },
          { id: "cpu", title: L("Use the CPU", "使用 CPU"), seconds: plan.cpu.seconds, cpu: "high", description: L(`${cpuWords.en} · ${how(plan.cpu.measured).en}`, `${cpuWords["zh-hans"]} · ${how(plan.cpu.measured)["zh-hans"]}`) },
        ];
        return { done: false, detail, choices, choice: cfg.device === "gpu" ? "gpu" : cfg.device === "cpu" ? "cpu" : null };
      },
      // The click itself lets the model use the GPU (the kernel grants `device:gpu` on the user's action only).
      async prepare({ choice, context }) {
        if (choice !== "gpu") { if (choice === "cpu") await deps.setConfig(context, { device: "cpu" }); return; }
        if (!(await deps.gpu(context)).granted) {
          const r = await deps.askGpu(context);
          if (!r.granted) throw new SetupError(r.message, L("Choose “Use the CPU”, or update PKM.", "选择“使用 CPU”，或更新 PKM。"), r.code);
        }
        await deps.setConfig(context, { device: "gpu" });
      },
      // Outside the user's call (SDK < 1.91 ran it inside: its deadline cancelled the build's calls after a few seconds).
      run: input => detached(() => runIndex(input)),
    },
  });
}
