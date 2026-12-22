/**
 * Setup after install (SDK 1.70 `setupProvider`, manifest `setup`): the three things dense search needs before it
 * answers, each started by the user in Plugins › Set up, with its size, progress and what to do when it fails.
 *
 *   python  a Python with sentence-transformers: an environment of the Environments plugin, or a new one PKM creates
 *   model   a model package: download a pinned catalog model (size shown; asks for the network access in the click),
 *           or use one already installed or imported; every file is checked against its published checksum
 *   index   the first index: every document and L2 section embedded (progress and the time left)
 *
 * Nothing is downloaded or built before the user clicks.
 */
import { type Localized, type PluginContext, type SetupCheck, SetupError, type SetupFoundChoice, setupProvider } from "@pkm/sdk";
import fs from "node:fs";
import { CATALOG, catalogBytes } from "./catalog.js";
import { download, find, installed, jobs, mb, verify } from "./models.js";

export interface SetupDeps {
  config(context: PluginContext): Promise<{ model: string | null; environment: string | null; python: string | null; threads: number; baseUrl: string }>;
  setConfig(context: PluginContext, change: Record<string, unknown>): Promise<unknown>;
  python(context: PluginContext, cfg: any): Promise<{ python: string; folder: string | null }>;
  useModel(context: PluginContext, id: string | null): Promise<void>;
  rebuild(context: PluginContext): Promise<unknown>;
  status(context: PluginContext): Promise<any>;
  building(): { done: number; total: number; since: number } | null;
}

const ENV_NAME = "pkm-dense";
const L = (en: string, zh: string): Localized => ({ en, "zh-hans": zh });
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

export function denseSetup(deps: SetupDeps) {
  // The download this setup started (Settings › Retrieval models shows every download; setup reports its own).
  let started: string | null = null;
  const remedyPython = L("Choose a Python environment that has sentence-transformers in step 1, or let PKM create one.",
    "在第 1 步选择装有 sentence-transformers 的 Python 环境，或让 PKM 创建一个。");
  return setupProvider({
    python: {
      // Creating an environment is a job of the Environments plugin: it runs to the end.
      stoppable: false,
      async check(context): Promise<SetupCheck> {
        const cfg = await deps.config(context);
        const listed = await environments(context);
        const envs = listed ?? [];
        const choices: SetupFoundChoice[] = envs.filter(e => e.runtime === "python" || e.python).filter(e => !e.missing).map(e => ({
          id: `env-${String(e.id).toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 30)}`, title: L(`Use ${e.name}`, `使用 ${e.name}`), description: e.python,
          recommended: e.managedKind === "retrieval-runtime" || e.name === ENV_NAME, env: e.id,
        } as SetupFoundChoice & { env: string }));
        if (!listed) choices.push({ id: "create", title: L("Create a Python environment", "创建 Python 环境"), unavailable: L("Needs the Environments plugin (Tools › Environments).", "需要“环境”插件（工具 › 环境）。") });
        try {
          const py = await deps.python(context, cfg);
          const chosen = envs.find(e => e.id === cfg.environment) ?? envs.find(e => e.python === py.python);
          return { done: true, choice: chosen ? choices.find(c => (c as any).env === chosen.id)?.id ?? null : null, choices, detail: L(`Python: ${py.python}`, `Python：${py.python}`) };
        } catch { return { done: false, choices }; }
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
          return;
        }
        const env = (await this.check(context)).choices?.find(c => c.id === choice) as (SetupFoundChoice & { env?: string }) | undefined;
        if (!env?.env) throw new SetupError(`unknown choice ${choice}`);
        await deps.setConfig(context, { environment: env.env, python: null });
      },
    },
    model: {
      async check(context): Promise<SetupCheck> {
        const cfg = await deps.config(context);
        const list = installed(context);
        const running = [...jobs.values()].find(j => j.state === "running" && (j.id === started || !started));
        const choices: SetupFoundChoice[] = list.filter(m => !m.catalog).map(m => ({ id: m.id.replace(/[^a-z0-9-]+/g, "-").slice(0, 40), title: L(`Use ${m.name} (installed)`, `使用 ${m.name}（已安装）`),
          description: `${mb(m.bytes)} · ${m.dimensions}d`, model: m.id } as SetupFoundChoice & { model: string }));
        for (const c of CATALOG) {
          const have = list.find(m => m.catalog === c.id);
          choices.push({ id: c.id, title: L(have ? `${c.name} (installed)` : c.name, have ? `${c.names["zh-hans"] ?? c.name}（已安装）` : c.names["zh-hans"] ?? c.name),
            description: L(`${c.dimensions} dimensions · ${c.languages} · licence ${c.licence}`, `${c.dimensions} 维 · ${c.languages} · 许可证 ${c.licence}`),
            ...(have ? {} : { downloadBytes: catalogBytes(c), diskBytes: catalogBytes(c) }), recommended: c.id === "multilingual-e5-small" });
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
        const job = await download(context, c.id, cfg.baseUrl);
        if ("state" in job && job.state === "needs-approval")
          throw new SetupError(`PKM needs your permission to download from ${new URL(cfg.baseUrl).host}`, L("Approve it in Agentify › Activity, then click Try again.", "在 Agentify › 活动 里批准后，点击“重试”。"), "needs-approval");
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
      stoppable: false,
      async check(context): Promise<SetupCheck> {
        const s = await deps.status(context);
        const b = deps.building();
        if (s.state === "ready" || s.state === "loading") return { done: true, detail: L(`${s.documents} documents and ${s.sections} sections indexed`, `已索引 ${s.documents} 篇文档、${s.sections} 个章节`) };
        if (b && s.model) {
          const rate = b.done && Date.now() > b.since ? b.done / ((Date.now() - b.since) / 1000) : 0;
          const left = rate && b.total ? Math.round((b.total - b.done) / rate) : null;
          const minutes = left === null ? null : Math.max(1, Math.round(left / 60));
          return { done: false, running: { progress: b.total ? b.done / b.total : null, detail: b.total
            ? L(`Embedded ${b.done} of ${b.total} texts${minutes ? ` · about ${minutes} min left` : ""}`, `已嵌入 ${b.done} / ${b.total} 段文字${minutes ? ` · 约剩 ${minutes} 分钟` : ""}`)
            : L("Reading the documents…", "正在读取文档…") } };
        }
        if (s.model && (s.state === "runtime-error" || s.state === "error" || s.state === "needs-permission"))
          return { done: false, problem: { message: s.message, remedy: s.state === "needs-permission" ? L("Approve it in Agentify › Activity, then click Try again.", "在 Agentify › 活动 里批准后，点击“重试”。") : remedyPython } };
        return { done: false };
      },
      async run({ context, signal, report }) {
        const cfg = await deps.config(context) as any;
        const id = cfg.model ?? cfg.chosen ?? installed(context).find(m => m.verified !== false)?.id;
        if (!id) throw new SetupError("no model is installed", L("Set up the model first.", "先完成模型这一步。"));
        if (cfg.model !== id) await deps.useModel(context, id);
        const build = deps.rebuild(context);
        let failure: unknown = null;
        build.catch(error => { failure = error; });
        for (;;) {
          if (signal.aborted) throw new Error("stopped");
          const b = deps.building();
          if (b?.total) report(b.done, b.total, L(`Embedded ${b.done} of ${b.total} texts`, `已嵌入 ${b.done} / ${b.total} 段文字`));
          if (failure) throw new SetupError((failure as Error).message, remedyPython);
          const s = await deps.status(context);
          if (!b && (s.state === "ready" || s.state === "loading")) return;
          if (!b && (s.state === "runtime-error" || s.state === "error")) throw new SetupError(s.message, remedyPython);
          await sleep(500).catch(() => undefined);
        }
      },
    },
  });
}
