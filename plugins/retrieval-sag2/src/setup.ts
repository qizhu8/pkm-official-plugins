/**
 * Setup after install (SDK `setupProvider`, manifest `setup`), each step started by the user's click in Plugins › Set up:
 *
 *   python  a Python environment with SAG2's packages: an environment of the Environments plugin, or a new one
 *           (pkm-sag2) PKM creates and fills from the hash-pinned lock (python/requirements.lock, `--require-hashes`)
 *   source  upstream SAG2 (Zleap-AI/SAG-Benchmark, MIT, pinned commit, archive checked by SHA-256) and the decision
 *           model (Qwen3-Reranker 0.6B 1.2 GB recommended, or 4B 8 GB): every file checked against its published checksum;
 *           stopped downloads continue where they stopped
 *   gpu     optional: let the decision model use the GPU (PKM's global approval); without it, it runs on the CPU (slow)
 *   index   the first index (the whole corpus; later changes build the next generation in the background)
 */
import { type Localized, type PluginContext, requestPermission, type SetupCheck, SetupError, type SetupFoundChoice, setupProvider } from "@pkm/sdk";
import fs from "node:fs";
import path from "node:path";
import { MODELS, modelBytes, UPSTREAM } from "./catalog.js";
import { askNetwork, extractTarGz, fetchFiles } from "./downloads.js";
import LOCK from "../python/requirements.lock";
import type { Config } from "./index.js";

export interface SetupDeps {
  config(c: PluginContext): Config;
  setConfig(c: PluginContext, change: Partial<Config>): Config;
  status(c: PluginContext): Promise<any>;
  build(c: PluginContext, reason: string): Promise<unknown>;
  stopEngine(): Promise<void>;
}

const ENV_NAME = "pkm-sag2";
const L = (en: string, zh: string): Localized => ({ en, "zh-hans": zh });
const mb = (n: number) => `${Math.round(n / 1e6).toLocaleString("en")} MB`;
const PROBE = `import json, importlib, importlib.metadata as md, shutil
out = {"missing": [], "versions": {}, "cc": bool(shutil.which("cc") or shutil.which("gcc") or shutil.which("clang"))}
for mod, dist in [("torch", "torch"), ("transformers", "transformers"), ("jieba", "jieba"), ("regex", "regex"), ("pyuca", "pyuca"), ("tiktoken", "tiktoken"), ("aiohttp", "aiohttp")]:
    try:
        importlib.import_module(mod); out["versions"][dist] = md.version(dist)
    except Exception:
        out["missing"].append(dist)
print(json.dumps(out))`;
const PYPI_HOSTS = ["pypi.org", "files.pythonhosted.org"];

async function probe(context: PluginContext, python: string) {
  const r = await context.call<any>("pkm.process", "run", { argv: [python, "-c", PROBE], limits: { timeoutMs: 60_000 } }, { deadlineMs: 65_000 });
  const line = String(r.stdout ?? "").trim().split("\n").pop() ?? "";
  if (r.exitCode !== 0 || !line.startsWith("{")) throw new Error(`${python} did not run: ${String(r.stderr ?? "").trim().split("\n").pop() ?? r.exitCode}`);
  return JSON.parse(line) as { missing: string[]; versions: Record<string, string>; cc: boolean };
}

async function environments(context: PluginContext): Promise<any[] | null> {
  try { return (await context.call<any>("pkm.environments", "list", {})).environments ?? []; } catch { return null; }
}

async function waitJob(context: PluginContext, id: string, signal: AbortSignal): Promise<any> {
  for (;;) {
    const job = ((await context.call<any>("pkm.environments", "jobs.list", {})).jobs ?? []).find((j: any) => j.id === id);
    if (!job || job.state === "done") return job?.result;
    if (job.state === "failed") throw new SetupError(job.error ?? "failed", L("Check that python3 with venv is installed, then try again; or choose an existing environment.", "确认已安装带 venv 的 python3 后重试；或选择一个已有的环境。"));
    await new Promise<void>((resolve, reject) => { const t = setTimeout(resolve, 1000); signal.addEventListener("abort", () => { clearTimeout(t); reject(new Error("stopped")); }, { once: true }); });
  }
}

export function sag2Setup(deps: SetupDeps) {
  return setupProvider({
    python: {
      async check(context): Promise<SetupCheck> {
        const cfg = deps.config(context);
        const envs = await environments(context) ?? [];
        const choices: SetupFoundChoice[] = [
          { id: "create", title: L(`Create a Python environment (${ENV_NAME}) from the pinned, hash-checked package list`, `从固定版本、带哈希校验的包清单创建 Python 环境（${ENV_NAME}）`),
            recommended: true, downloadBytes: 2_600_000_000, diskBytes: 5_500_000_000, seconds: 600, cpu: "medium" },
          ...envs.filter(e => (e.runtime === "python" || e.python) && !e.missing).map(e => ({ id: `env:${e.id}`, title: L(`Use ${e.name ?? e.id}`, `使用 ${e.name ?? e.id}`) })),
        ];
        if (!cfg.python) return { done: false, choices };
        try {
          const r = await probe(context, cfg.python);
          if (r.missing.length) return { done: false, choices, problem: { message: `missing packages: ${r.missing.join(", ")}`, remedy: L("Create the pkm-sag2 environment, or install the packages listed in SAG2's NOTICE.", "创建 pkm-sag2 环境，或安装 SAG2 NOTICE 中列出的包。") } };
          if (!r.cc) return { done: false, choices, problem: { message: "no C compiler (cc / gcc / clang): upstream SAG2 compiles its small SQLite ranking extension on first use", remedy: L("Install a C compiler (e.g. build-essential), then check again.", "安装 C 编译器（例如 build-essential）后再检查。") } };
          return { done: true, choices, detail: L(`Python: ${cfg.python} · ${Object.entries(r.versions).map(([k, v]) => `${k} ${v}`).join(", ")}`, `Python：${cfg.python} · ${Object.entries(r.versions).map(([k, v]) => `${k} ${v}`).join("，")}`) };
        } catch (error) { return { done: false, choices, problem: { message: (error as Error).message } }; }
      },
      async prepare({ choice, context }) {
        if (choice === "create") {
          const pending = await askNetwork(context, PYPI_HOSTS, "Install SAG2's Python packages (pinned versions, checked by hash) from PyPI", "install SAG2's Python packages from PyPI");
          if (pending) throw new SetupError(pending.message, L("Allow the network access in PKM's approvals, then try again.", "在 PKM 的审批中允许网络访问后重试。"), "needs-approval");
        }
        return null;
      },
      async run({ choice, context, signal, report }) {
        if (choice?.startsWith("env:")) {
          const env = (await environments(context) ?? []).find(e => `env:${e.id}` === choice);
          if (!env?.python) throw new SetupError("that environment has no Python");
          deps.setConfig(context, { python: env.python, environment: env.id });
          return;
        }
        report(NaN, undefined, L("Creating the environment…", "正在创建环境…"));
        let env = (await environments(context) ?? []).find(e => e.name === ENV_NAME);
        if (!env) {
          const job = await context.call<any>("pkm.environments", "create", { runtime: "python", manager: "venv", name: ENV_NAME, description: "Python for SAG2 multi-hop retrieval (pkm.retrieval-sag2)" });
          env = await waitJob(context, job.id, signal);
        }
        if (!env?.python) throw new SetupError("the environment was not registered");
        const lock = path.join(context.dataDir, "requirements.lock");
        fs.mkdirSync(context.dataDir, { recursive: true });
        fs.writeFileSync(lock, LOCK);
        report(NaN, undefined, L("Installing PyTorch, transformers and SAG2's packages (pinned, hash-checked; a few minutes)…", "正在安装 PyTorch、transformers 和 SAG2 的包（固定版本、哈希校验；需要几分钟）…"));
        const r = await context.call<any>("pkm.process", "run", { argv: [env.python, "-m", "pip", "install", "--require-hashes", "--no-deps", "-r", lock], limits: { timeoutMs: 3_600_000 } }, { deadlineMs: 3_610_000 });
        if (r.exitCode !== 0) throw new SetupError(`pip failed: ${String(r.stderr ?? "").trim().split("\n").slice(-2).join(" ")}`, L("Check the network access, then try again.", "检查网络访问后重试。"));
        deps.setConfig(context, { python: env.python, environment: env.id });
      },
    },
    source: {
      async check(context): Promise<SetupCheck> {
        const cfg = deps.config(context);
        const choices: SetupFoundChoice[] = MODELS.map(m => ({ id: m.id, title: L(`SAG2 + ${m.name} (${m.licence})`, `SAG2 + ${m.name}（${m.licence}）`), description: m.note,
          recommended: !!m.recommended, downloadBytes: modelBytes(m) + UPSTREAM.archiveBytes, diskBytes: modelBytes(m) + 2_000_000, more: !m.recommended }));
        const have = (id: string) => fs.existsSync(path.join(context.dataDir, "models", id, ".verified"));
        const upstream = fs.existsSync(path.join(context.dataDir, "upstream", UPSTREAM.commit, "sag2", "scripts", "sag2.py"));
        if (cfg.model && have(cfg.model) && upstream)
          return { done: true, choices, choice: cfg.model, detail: L(`${UPSTREAM.project} ${UPSTREAM.version} · ${MODELS.find(m => m.id === cfg.model)?.name ?? cfg.model}, verified`, `${UPSTREAM.project} ${UPSTREAM.version} · ${MODELS.find(m => m.id === cfg.model)?.name ?? cfg.model}，已校验`) };
        return { done: false, choices, choice: cfg.model };
      },
      async prepare({ choice, context }) {
        const m = MODELS.find(x => x.id === choice);
        if (!m) throw new SetupError(`unknown model ${choice}`);
        const pending = await askNetwork(context, ["codeload.github.com", "huggingface.co", "cas-bridge.xethub.hf.co", "cdn-lfs.huggingface.co", "cdn-lfs-us-1.hf.co"],
          `Download SAG2 (${mb(UPSTREAM.archiveBytes)}, MIT) from GitHub and ${m.name} (${mb(modelBytes(m))}, ${m.licence}) from Hugging Face`,
          `download SAG2 and ${m.name} (${mb(UPSTREAM.archiveBytes + modelBytes(m))})`);
        if (pending) throw new SetupError(pending.message, L("Allow the downloads in PKM's approvals, then try again.", "在 PKM 的审批中允许下载后重试。"), "needs-approval");
        return m.id;
      },
      async run({ prepared, context, signal, report }) {
        const m = MODELS.find(x => x.id === prepared)!;
        const total = UPSTREAM.archiveBytes + modelBytes(m);
        const up = path.join(context.dataDir, "upstream");
        await fetchFiles(up, { [`${UPSTREAM.commit}.tar.gz`]: { bytes: UPSTREAM.archiveBytes, sha256: UPSTREAM.archiveSha256 } }, () => UPSTREAM.archive, signal,
          p => report(p.done, total, L(`Downloading SAG2 source (${mb(p.done)} of ${mb(UPSTREAM.archiveBytes)})`, `正在下载 SAG2 源代码（${mb(p.done)} / ${mb(UPSTREAM.archiveBytes)}）`)));
        const dest = path.join(up, UPSTREAM.commit);
        if (!fs.existsSync(path.join(dest, "sag2", "scripts", "sag2.py"))) {
          extractTarGz(path.join(up, `${UPSTREAM.commit}.tar.gz`), dest, UPSTREAM.keep);
          fs.rmSync(path.join(up, `${UPSTREAM.commit}.tar.gz`), { force: true });
        }
        const dir = path.join(context.dataDir, "models", m.id);
        await fetchFiles(dir, m.files, name => `https://huggingface.co/${m.repository}/resolve/${m.revision}/${name}`, signal,
          p => report(UPSTREAM.archiveBytes + p.done, total, L(`Downloading ${m.name}: ${p.file} (${mb(p.done)} of ${mb(modelBytes(m))})`, `正在下载 ${m.name}：${p.file}（${mb(p.done)} / ${mb(modelBytes(m))}）`)));
        fs.writeFileSync(path.join(dir, ".verified"), JSON.stringify({ repository: m.repository, revision: m.revision, at: Date.now() }));
        deps.setConfig(context, { model: m.id });
      },
    },
    gpu: {
      async check(context): Promise<SetupCheck> {
        let gpu: any = null;
        try { gpu = (await context.call<any>("pkm.permissions", "list", {}, { deadlineMs: 5_000 })).devices?.gpu; } catch { /* older PKM */ }
        const cfg = deps.config(context);
        if (gpu?.granted && cfg.device === "gpu") return { done: true, detail: L("The decision model may use the GPU.", "判分模型可以使用 GPU。") };
        if (cfg.device === "cpu") return { done: true, detail: L("CPU only (each multi-hop search takes much longer).", "只用 CPU（每次多跳检索会慢很多）。") };
        return { done: false, choices: [
          { id: "gpu", title: L("Use the GPU (recommended: seconds per search)", "使用 GPU（推荐：每次检索数秒）"), recommended: true, cpu: "low" },
          { id: "cpu", title: L("CPU only", "只用 CPU"), cpu: "high" }], ...(gpu && !gpu.available ? { detail: L("No usable GPU was found.", "没有找到可用的 GPU。") } : {}) };
      },
      async prepare({ choice, context }) {
        if (choice !== "gpu") return null;
        const r = await requestPermission(context, { devices: ["gpu"], reason: "Run SAG2's decision model on the GPU", want: "use the GPU for SAG2" } as any).catch(e => ({ granted: false, message: (e as Error).message }));
        if (!(r as any).granted) throw new SetupError(String((r as any).message ?? "not allowed"), L("Allow the GPU in PKM's approvals, or choose CPU only.", "在 PKM 的审批中允许 GPU，或选择只用 CPU。"), "needs-approval");
        return null;
      },
      async run({ choice, context }) { deps.setConfig(context, { device: choice === "cpu" ? "cpu" : "gpu" }); },
    },
    index: {
      async check(context): Promise<SetupCheck> {
        const s = await deps.status(context);
        if (s.ready) return { done: true, detail: L(`${s.documents} documents, ${s.sections} passages indexed`, `已索引 ${s.documents} 篇文档、${s.sections} 段`) };
        if (s.building) return { done: false, running: { progress: null, detail: L(s.message, s.message) } };
        if (s.error) return { done: false, problem: { message: s.error } };
        return { done: false };
      },
      async run({ context }) { await deps.build(context, "setup"); const s = await deps.status(context); if (!s.ready) throw new SetupError(s.error ?? s.message); },
    },
  });
}
