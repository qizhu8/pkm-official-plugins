/**
 * Setup after install (SDK `setupProvider`, manifest `setup`): three steps, each started by the user's click.
 *
 *   python  a Python with upstream graphrag 3.3.0 (pinned; python/graphrag.lock lists every package with its hashes):
 *           an environment of the Environments plugin, or a new one PKM creates (pkm-graphrag)
 *   model   which model builds the graph. Local by default: a model server on this computer (Ollama, vLLM, LM Studio:
 *           any OpenAI-compatible address). Nothing goes to a provider unless the user picks one and agrees.
 *   index   the first graph: entity extraction for every chunk, communities, reports (progress, time left; Stop keeps
 *           what was computed in upstream's cache, Resume continues)
 */
import { type Localized, type PermissionRequest, type PluginContext, requestPermission, type SetupCheck, SetupError, type SetupFoundChoice, setupProvider } from "@pkm/sdk";
import type { BuildProgress } from "./lifecycle.js";
import { progressWords } from "./lifecycle.js";

export interface SetupDeps {
  /** Fetch upstream's tokenizer table into the plugin's folder (network: TOKENIZER_HOST, asked in the click). */
  provision(context: PluginContext, python: string): Promise<void>;
  config(context: PluginContext): Promise<any>;
  setConfig(context: PluginContext, change: Record<string, unknown>): Promise<unknown>;
  python(context: PluginContext, cfg: any): Promise<{ python: string; folder: string | null }>;
  pythonRequest(folder: string): PermissionRequest;
  networkRequest(hosts: string[]): PermissionRequest;
  endpointHosts(cfg: any): string[];
  status(context: PluginContext): Promise<any>;
  build(context: PluginContext): Promise<unknown>;
  pause(context: PluginContext): Promise<unknown>;
  building(): BuildProgress | null;
}

const ENV_NAME = "pkm-graphrag";
export const UPSTREAM_SPEC = "graphrag==3.3.0";
/** Where tiktoken downloads its tables from (upstream's chunker needs o200k_base once). */
export const TOKENIZER_HOST = "openaipublic.blob.core.windows.net";
const L = (en: string, zh: string): Localized => ({ en, "zh-hans": zh });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function environments(context: PluginContext): Promise<any[] | null> {
  try { return (await context.call<any>("pkm.environments", "list", {})).environments ?? []; } catch { return null; }
}
const envChoice = (e: { id: string }) => `env-${String(e.id).toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 30)}`;

async function waitJob(context: PluginContext, id: string, signal: AbortSignal, report: (d: number, t?: number, detail?: Localized) => void, detail: Localized) {
  for (;;) {
    const job = ((await context.call<any>("pkm.environments", "jobs.list", {})).jobs ?? []).find((j: any) => j.id === id);
    if (!job || job.state === "done") return job?.result;
    if (job.state === "failed") throw new SetupError(job.error ?? "failed", L("Check the network and that python3 (3.11–3.13) with venv is installed, then try again.",
      "检查网络，并确认已安装带 venv 的 python3（3.11–3.13），然后重试。"));
    if (signal.aborted) throw new Error("stopped");
    report(NaN, undefined, detail);
    await sleep(1000);
  }
}

/** The import check: upstream's version as installed in that Python. */
const PROBE = `import json, importlib.metadata as md
out = {}
for d in ("graphrag", "graphrag-llm", "litellm", "lancedb"):
    try: out[d] = md.version(d)
    except Exception: pass
print(json.dumps(out))`;
async function probe(context: PluginContext, python: string): Promise<{ versions: Record<string, string>; error?: string }> {
  try {
    const r = await context.call<any>("pkm.process", "run", { argv: [python, "-I", "-c", PROBE], limits: { timeoutMs: 30_000 } }, { deadlineMs: 35_000 });
    const line = String(r.stdout ?? "").trim().split("\n").pop() ?? "";
    return r.exitCode === 0 && line.startsWith("{") ? { versions: JSON.parse(line) } : { versions: {}, error: String(r.stderr ?? "").trim().split("\n").pop() ?? "Python did not run" };
  } catch (error) { return { versions: {}, error: (error as Error).message }; }
}

async function readable(context: PluginContext, folder: string | null): Promise<boolean> {
  if (!folder || folder === "/usr" || folder.startsWith("/usr/")) return true;
  try {
    const list = await context.call<any>("pkm.permissions", "list", {});
    return (list.filesystem ?? []).some((g: { path: string }) => folder === g.path || folder.startsWith(g.path.replace(/\/$/, "") + "/"));
  } catch { return false; }
}

export function graphSetup(deps: SetupDeps) {
  return setupProvider({
    python: {
      stoppable: false,
      async check(context): Promise<SetupCheck> {
        const cfg = await deps.config(context);
        const envs = (await environments(context)) ?? [];
        const choices: SetupFoundChoice[] = envs.filter(e => e.python && !e.missing).map(e => ({ id: envChoice(e), title: L(`Use ${e.name}`, `使用 ${e.name}`),
          description: e.python, recommended: e.name === ENV_NAME }));
        let py: { python: string; folder: string | null };
        try { py = await deps.python(context, cfg); } catch { return { done: false, choices }; }
        const env = envs.find(e => e.id === cfg.environment) ?? envs.find(e => e.python === py.python);
        if (!await readable(context, py.folder)) return { done: false, choices, choice: env ? envChoice(env) : null,
          detail: L(`Start lets PKM read ${py.folder} and check that it has ${UPSTREAM_SPEC}.`, `点击“开始”后 PKM 读取 ${py.folder} 并检查其中是否有 ${UPSTREAM_SPEC}。`) };
        const r = await probe(context, py.python);
        if (r.error) return { done: false, choices, problem: { message: r.error } };
        if (r.versions.graphrag !== "3.3.0") return { done: false, choices, choice: env ? envChoice(env) : null,
          detail: L(`${py.python} has graphrag ${r.versions.graphrag ?? "(none)"}; PKM needs ${UPSTREAM_SPEC}.`, `${py.python} 里的 graphrag 是 ${r.versions.graphrag ?? "（无）"}；PKM 需要 ${UPSTREAM_SPEC}。`) };
        return { done: true, choices, choice: env ? envChoice(env) : null,
          detail: L(`Python: ${py.python} · ${Object.entries(r.versions).map(([k, v]) => `${k} ${v}`).join(", ")}`, `Python：${py.python} · ${Object.entries(r.versions).map(([k, v]) => `${k} ${v}`).join("、")}`) };
      },
      async prepare({ choice, context }) {
        const net = await requestPermission(context, { network: [TOKENIZER_HOST], again: true, reason: "Download the tokenizer table Microsoft GraphRAG splits notes with (tiktoken o200k_base, about 3.6 MB, once)",
          want: { en: `download the tokenizer table from ${TOKENIZER_HOST}`, "zh-hans": `从 ${TOKENIZER_HOST} 下载分词表` } });
        if (!net.granted) throw SetupError.approval(net.message.replace(/^It /, "GraphRAG "), net.approval);
        if (choice === "create") return null;
        const e = (await environments(context))?.find(x => envChoice(x) === choice);
        if (e?.path && !await readable(context, e.path)) {
          const r = await requestPermission(context, { ...deps.pythonRequest(e.path), again: true });
          if (!r.granted) throw SetupError.approval(r.message.replace(/^It /, "GraphRAG "), r.approval);
        }
        return null;
      },
      async run({ choice, context, signal, report }) {
        if (choice === "create") {
          let env = (await environments(context))?.find(e => e.name === ENV_NAME);
          if (!env) {
            const job = await context.call<any>("pkm.environments", "create", { runtime: "python", manager: "venv", name: ENV_NAME,
              description: "Python for PKM GraphRAG (Microsoft graphrag 3.3.0)" });
            env = await waitJob(context, job.id, signal, report, L("Creating the environment…", "正在创建环境…"));
          }
          if (!env?.id) throw new SetupError("the environment was not registered");
          const job = await context.call<any>("pkm.environments", "packages.install", { id: env.id, spec: UPSTREAM_SPEC });
          await waitJob(context, job.id, signal, report, L(`Downloading ${UPSTREAM_SPEC} and its packages (about 350 MB, 1.2 GB on disk)…`, `正在下载 ${UPSTREAM_SPEC} 及其依赖（约 350 MB，占用 1.2 GB）…`));
          await deps.setConfig(context, { environment: env.id, python: null });
          report(NaN, undefined, L("Downloading the tokenizer table…", "正在下载分词表…"));
          await deps.provision(context, env.python);
          return;
        }
        const e = (await environments(context))?.find(x => envChoice(x) === choice);
        if (!e) throw new SetupError(`no environment ${choice}`);
        await deps.setConfig(context, { environment: e.id, python: null });
        report(NaN, undefined, L("Downloading the tokenizer table…", "正在下载分词表…"));
        await deps.provision(context, e.python);
      },
    },
    model: {
      async check(context): Promise<SetupCheck> {
        const cfg = await deps.config(context);
        const choices: SetupFoundChoice[] = [
          { id: "local-server", recommended: true, title: L("A model server on this computer", "这台电脑上的模型服务"),
            description: L("Ollama, vLLM or LM Studio (OpenAI-compatible): a chat model (e.g. Qwen3-4B-Instruct) and an embedding model (e.g. Qwen3-Embedding-0.6B). Your notes stay on this computer.",
              "Ollama、vLLM 或 LM Studio（OpenAI 兼容）：一个对话模型（如 Qwen3-4B-Instruct）和一个嵌入模型（如 Qwen3-Embedding-0.6B）。笔记不离开这台电脑。") },
          { id: "managed", title: L("Let PKM download and run a local model", "让 PKM 下载并运行本地模型"), downloadBytes: 9_300_000_000,
            unavailable: L("Not yet: start a local model server and choose the first option.", "暂不支持：请先启动本地模型服务，选择第一项。") },
          { id: "account", more: true, title: L("A model provider account (sends your notes to the provider)", "模型服务商账号（会把笔记发送给服务商）"),
            unavailable: L("Not offered in this preview: it would send every note to the provider and needs your explicit agreement first.", "此预览版不提供：它会把每篇笔记发送给服务商，需要你先明确同意。") },
        ];
        if (!cfg.llm || !cfg.embedding) return { done: false, choices, choice: "local-server" };
        return { done: true, choices, choice: "local-server",
          detail: L(`Chat: ${cfg.llm.model} at ${cfg.llm.baseUrl} · embeddings: ${cfg.embedding.model} at ${cfg.embedding.baseUrl}`,
            `对话：${cfg.llm.model}（${cfg.llm.baseUrl}）· 嵌入：${cfg.embedding.model}（${cfg.embedding.baseUrl}）`) };
      },
      // Inside the click: the network access to the model server (PKM's approvals; loopback needs an explicit port).
      async prepare({ choice, options, context }) {
        if (choice !== "local-server") throw new SetupError("this choice is not available yet");
        const o = options as any;
        const llm = { baseUrl: String(o?.llm?.baseUrl ?? o?.baseUrl ?? ""), model: String(o?.llm?.model ?? o?.model ?? "") };
        const embedding = { baseUrl: String(o?.embedding?.baseUrl ?? o?.embeddingBaseUrl ?? llm.baseUrl), model: String(o?.embedding?.model ?? o?.embeddingModel ?? "") };
        for (const e of [llm, embedding]) {
          try { new URL(e.baseUrl); } catch { throw new SetupError("give the model server's address", L("For example http://127.0.0.1:11434/v1 (Ollama) or http://127.0.0.1:8000/v1 (vLLM).", "例如 http://127.0.0.1:11434/v1（Ollama）或 http://127.0.0.1:8000/v1（vLLM）。")); }
          if (!e.model) throw new SetupError("name the model", L("The model names as the server lists them (GET /v1/models).", "按服务列出的模型名填写（GET /v1/models）。"));
        }
        const hosts = deps.endpointHosts({ llm, embedding });
        const r = await requestPermission(context, { ...deps.networkRequest(hosts), again: true });
        if (!r.granted) throw SetupError.approval(r.message.replace(/^It /, "GraphRAG "), r.approval);
        return { llm, embedding };
      },
      async run({ context, prepared, report }) {
        const { llm, embedding } = prepared as any;
        report(0, 2, L("Asking the model server which models it has…", "正在询问模型服务有哪些模型…"));
        for (const [i, e] of [llm, embedding].entries()) {
          let ids: string[] = [];
          try {
            const res = await fetch(`${e.baseUrl.replace(/\/$/, "")}/models`, { signal: AbortSignal.timeout(10_000) });
            ids = ((await res.json()) as any)?.data?.map((m: any) => String(m.id)) ?? [];
          } catch (error) {
            throw new SetupError(`${e.baseUrl} does not answer: ${(error as Error).message}`, L("Start the model server, then try again.", "启动模型服务后重试。"));
          }
          if (ids.length && !ids.includes(e.model)) throw new SetupError(`${e.baseUrl} has no model ${e.model} (it has ${ids.slice(0, 5).join(", ")})`);
          report(i + 1, 2);
        }
        await deps.setConfig(context, { llm, embedding });
      },
    },
    index: {
      async check(context): Promise<SetupCheck> {
        const s = await deps.status(context);
        const b = deps.building();
        if (b) return { done: false, running: { progress: b.total ? b.done / b.total : null, detail: progressWords(b) } };
        if (s.state === "ready" || s.state === "loading") return { done: true, detail: s.words ?? undefined };
        if (s.state === "paused") return { done: false, detail: L(s.message, `已暂停：${s.paused?.done ?? 0} / ${s.paused?.total ?? 0}；“开始”从停下的地方继续。`) };
        if (s.state === "error") return { done: false, problem: { message: s.message, remedy: L("Check that the model server runs, then start again: what was computed is kept.", "确认模型服务在运行后再次开始：已算出的部分会保留。") } };
        return { done: false };
      },
      async run({ context, signal, report }) {
        await deps.build(context);
        signal.addEventListener("abort", () => void deps.pause(context), { once: true });
        for (;;) {
          if (signal.aborted) return;
          await sleep(500);
          const b = deps.building();
          if (b?.total) report(b.done, b.total, progressWords(b));
          if (b) continue;
          const s = await deps.status(context);
          if (s.state === "ready" || s.state === "loading" || s.state === "paused" || s.state === "stopped") return;
          if (s.state === "error" || s.state === "runtime-error") throw new SetupError(s.message);
          if (s.state === "needs-permission") throw SetupError.approval(s.message, s.approval);
        }
      },
      async stop(context) { await deps.pause(context); },
    },
  });
}
