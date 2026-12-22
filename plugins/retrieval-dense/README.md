# 向量检索（本地模型）（`pkm.retrieval-dense`）

基于模型的检索：本地的 multilingual-e5（small / base）把每篇文档和它的 L2 Markdown 章节嵌入成向量，作为
`pkm.retrieval.backend` v1 的一个提供者（`level: "dense"`，路由 `semantic`）。`pkm.retrieval` 用它回答 `dense` 路由，并在
`hybrid` 路由里与 Exact + BM25 用 RRF 融合（见 `plugins/retrieval/README.md`）。对应研究仓库
`adaptive-skill-retrieval` 的 `l1_weighted` 方案（Exact + dense，L2 只在 L1 Top-K 内细化）。

可选插件（`framework/hosts/vscode/package.json` 的 `pkm.optionalPlugins`，不随 PKM 打包；归入官方插件仓库的
“Retrieval models” 套件）。没有它、或没有选用模型时，所有搜索照旧由关键词检索回答。

## 怎么检索

- **单元**：每篇文档一个“头”（标题 + 描述 + 正文开头 2000 字），文档有多于一个 L2 章节时再加每个章节（标题 + 章节路径 +
  章节正文；章节切分与 `pkm.retrieval-bm25` 完全相同，同一章节的 passage id 一样）。模型自己截断到 512 token。
- **E5 提示词**：查询 `query: `，文档 `passage: `；向量做 L2 归一化。
- **打分**：查询向量与所有单元做余弦（精确搜索，单元数在十万以内足够快，无 ANN）；文档分 = 最好单元的分（max-pool）。
  结果带 `dense: { cosine, head, section }`、按余弦排序的 `passages`（`level: "l2-section"`）和章节开头的片段。
- **隐藏文档**（`visibility` 不是 `available`）永不返回；`kinds`、`sourceIds` 照常过滤。

## 索引代（generations）

与 `pkm.retrieval-bm25` 相同的规则：不可变的代（`generations/NNNNNN.json` 文档 + 单元，`NNNNNN.f32` 向量），
`generations.json` 记录当前代；保留最近 3 代，`activate {generation}` 回滚，`rebuild` 重建。每一代属于一个模型
（id + 包摘要），只能回滚到同一模型建的代。增量：`knowledge.changed` / `root.changed` 只换变化的文档，**未变的单元直接复用
上一代的向量**（按单元文字的 SHA-256），所以改一篇笔记只嵌入这一篇；模型换了就全量嵌入。6 小时一次 `resync` 兜底。
`generations/` 登记为 pkm.gc 的固定缓存。

构建总在后台进行（不占调用方的期限）；构建、模型加载、出错期间搜索返回 `ok: false`（`building` / `loading` /
`runtime-error`），路由器据此退回关键词检索。

## 模型如何运行

- `pkm-hash`（测试用的小模型：词哈希 + 同义词表，无语义）在插件进程内运行。
- `sentence-transformers` 模型（E5）在一个长期运行的 Python 助手里运行（`python/embed.py`，构建时内联），通过内核的
  `pkm.process` 启动（特权 `process`），在插件的沙箱里运行；`HF_HUB_OFFLINE=1`、`TRANSFORMERS_OFFLINE=1`、
  `local_files_only`，**从不自己下载**。JSON 行协议：先回 `{ready, dimensions, versions}`，之后每个请求
  `{id, prompt, texts}` → `{id, count, b64}`（小端 float32）。空闲 15 分钟后停止，下次使用时重新加载（加载期间搜索退回关键词）。
- Python：设置里选的环境（`pkm.environments`，可选依赖），默认是 PKM 检索环境（`managedKind: "retrieval-runtime"`，
  即 `~/pkm-envs/pkm-retrieval`），否则默认环境；也可直接给 Python 程序路径。不在 `/usr` 下的环境要用户授权只读访问该文件夹
  （`pkm.permissions.request {filesystem}` → 批准卡片）。CPU 线程数默认 2。
- `check`：加载模型并嵌入两句测试文字（研究 `model_validation`：维度一致、有限、非零）。

## 模型包

`pkm.retrieval.models` v1（设置 › 检索模型 视图使用）：

| 方法 | 说明 |
|---|---|
| `list` | 状态（白话 `message` 和 `state`: no-model / building / preparing / loading / ready / needs-permission / runtime-error / error；`needs`: model / environment / packages / permission；`operation`、`downloads`、`downloaded`（`inUse`））、配置、可选的 Python 环境、存放位置、目录里的模型、已装的模型、下载任务 |
| `install {model}` | 下载目录里的模型（固定版本，每个文件的大小和 SHA-256 都要对上）。先请求访问下载站点的网络权限（`huggingface.co` 时还有 `*.huggingface.co`、`*.hf.co`，用于 CDN 跳转），未批准时返回 `{state: "needs-approval", approval}`。后台下载，`list.jobs` 报进度；不一致即失败，暂存目录删除 |
| `import {path, id?, name?, prompts?}` | 导入本地文件夹（Hugging Face 缓存快照、复制的模型文件夹、pkm-hash 测试模型）。先请求只读访问该文件夹（HF 缓存快照授权其 `models--…` 仓库文件夹，因为快照是指向 blobs 的符号链接），再由沙箱里的子进程（`find`、`cp -L`）复制。文件与目录模型一致时只复制目录里的文件并核对公布的校验和（`pinned: true`）；否则复制全部并记录导入时的校验和 |
| `verify {id}` | 重算每个文件的大小和 SHA-256；损坏的模型不能启用 |
| `remove {id}` | 删除文件和它的索引代，释放空间；正在使用则先关闭向量检索 |
| `use {id \| null}` | 启用模型（后台建索引）或关闭向量检索 |
| `configure {environment?, python?, threads?, baseUrl?}` | Python 环境 / 程序、线程数、下载来源（https 镜像，或本机地址用于测试） |
| `check` | 见上 |

目录（`src/catalog.ts`）依据用户的检索研究，不临时挑选：**推荐** `intfloat/multilingual-e5-small@614241f6`（已交付引擎 v0.3.0
同时用于 L1 文档与 L2 章节，`PCA Retrieval Engine Source Handoff 2026-10-13`）；**研究对照** `intfloat/multilingual-e5-base@d1287505`
（`EMBEDDING_EXPERIMENTS.md` 的固定对照）；**实验性**（“更多模型”，折叠）`BAAI/bge-m3@5617a9f6`（计划中的长上下文挑战者，未测量）和
`Alibaba-NLP/gte-multilingual-base@9bbca17d` + reranker `@8215cf04`（2026-09-18 基准最佳，只有 8 条验证样本；PKM 暂不能运行）；
以及**自定义模型**（Hugging Face 上任何 sentence-transformers 模型，必须固定到提交 ID，`inspect` 读取文件和大小，标为“未经测量”）。
每项带“为什么选这个模型？”（研究笔记链接或文件路径）。一次只用一个模型；一次只下载一个（另一个需用户确认“改用这个”，原下载停止），
下载可取消；切换后提供移除不再使用的模型（显示大小）。

存放：`<dataDir>/models/<id>/`（模型文件 + `pkm-model.json` 记录：来源、许可证、维度、提示词、每个文件的大小和 SHA-256、
包摘要、校验时间）。安装先进 pkm.gc 临时目录（1 天，放弃的安装会被回收），完成后原子改名，并登记为 pkm.gc 的固定缓存
（`group: models`）；删除时释放登记。磁盘空间不足（模型大小 + 256 MB）时拒绝安装。

## 在线学习钩子

`pkm.retrieval.backend` 的 `candidates {query, limit?, kinds?, sourceIds?}` → `{ schema: "pkm.retrieval-dense.candidates/v1",
ok, generation, model: {id, revision, digest, dimensions}, candidates: [{ skill_id, source_id, content_type, rank, score,
head_score, section_score, best_section }] }`。路由器的 `features` 和 `retrieval.searched` / `retrieval.feedback` 事件见
`plugins/retrieval/README.md`。本插件不做在线训练。

## 基准（`bench/recall.mjs`）

合成数据（`bench/data.mjs`，手写）：40 篇目标文档 + 200 篇干扰文档，每篇目标 4 种查询：`keyword`（文档自己的词）、
`paraphrase`（英文改写，几乎不共享词）、`zh`（中文，跨语言）、`identifier`（只有该文档提到的工单号）。经真实插件
（`pkm.retrieval` + `pkm.retrieval-bm25` + `pkm.retrieval-dense`）在 SDK 测试宿主中运行；multilingual-e5-small，
CPU 4 线程，索引 320 个单元用时约 7.5 s。结果（`bench/results-e5-small.json`，`hybridLexical: auto`）：

| 查询集 | 路由 | recall@1 | recall@5 | recall@10 | MRR | p50 ms |
|---|---|---|---|---|---|---|
| keyword | lexical / dense / hybrid | 1.00 / 1.00 / 1.00 | 1.00 / 1.00 / 1.00 | 1.00 / 1.00 / 1.00 | 1.00 / 1.00 / 1.00 | 2 / 16 / 19 |
| paraphrase | lexical / dense / hybrid | 0.05 / 0.65 / 0.63 | 0.23 / 0.90 / 0.90 | 0.30 / 0.90 / 0.90 | 0.13 / 0.76 / 0.75 | 1 / 15 / 20 |
| zh | lexical / dense / hybrid | 0.03 / 0.83 / 0.83 | 0.03 / 0.95 / 0.95 | 0.03 / 0.98 / 0.98 | 0.03 / 0.89 / 0.89 | 1 / 15 / 18 |
| identifier | lexical / dense / hybrid | 1.00 / 0.43 / 0.95 | 1.00 / 0.70 / 1.00 | 1.00 / 0.70 / 1.00 | 1.00 / 0.53 / 0.98 | 1 / 14 / 18 |

模型对比（2026-12-22，同一份合成数据，CPU 4 线程；recall@1 / MRR）：

| 模型 | 测量方式 | 改写 | 中文 | 标识符 | 每次查询 |
|---|---|---|---|---|---|
| E5 small（推荐，已交付引擎） | 本插件（dense 路由） | 0.65 / 0.76 | 0.83 / 0.89 | 0.43 / 0.53 | 15 ms |
| E5 base（研究对照） | 本插件（dense 路由） | 0.80 / 0.88 | 0.93 / 0.96 | 0.03 / 0.14 | 32 ms |
| E5 small | 研究加载方式（`bench/research_bench.py`） | 0.65 / 0.78 | 0.85 / 0.89 | 0.55 / 0.63 | 12 ms |
| GTE multilingual base | 研究加载方式 | 0.88 / 0.92 | 0.95 / 0.97 | 0.38 / 0.47 | 32 ms |
| GTE + GTE reranker（L1 前 20） | 研究加载方式 | 0.85 / 0.91 | 0.95 / 0.98 | 0.65 / 0.76 | 1.5 s |

结论：数据是合成的小集合，不代替研究里的验证集（`All Logical Paths Measured Benchmark 2026-09-18` 只有 8 条验证样本）。
E5 base 与 GTE 在改写和跨语言上更好，但更大更慢；GTE 需要模型自带的 Python 代码（trust_remote_code），PKM 暂不运行；
reranker 在 CPU 上每次查询约 1.5 s，只改善标识符查询——L2 重排序作为后续事项，不阻塞发布。结果：`bench/results-*.json`。

`hybridLexical` 的取舍（同一数据，hybrid 的 recall@1）：`all`（全部 BM25 结果参与 RRF）改写 0.45、标识符 0.90；`exact`（只要
Exact 路由）改写 0.65、标识符 0.43；`auto` 改写 0.63、标识符 0.95。注意：数据是合成的、规模小，`auto` 的门槛（1.5 倍）是在这份
数据上选的，需要在真实 PKM 上用 Router 的“实测表现”复核。

```sh
TMPDIR=… node bench/recall.mjs [--model <文件夹>] [--python <python>] [--hybrid-lexical auto|exact|all] [--json out.json]
```

默认模型是 HF 缓存里的 e5-small 快照，默认 Python 是 `~/pkm-envs/pkm-retrieval/bin/python`；都没有时用 pkm-hash 测试模型并注明。

## 视图

设置 › 检索模型（`ui/index.html` + `ui/models.js`，预览）：白话状态横幅；权限请求卡片（允许 / 拒绝，由外壳确认）；
模型表（名称、维度、来源、大小、许可证、状态：使用中 / 已安装 / 已损坏 / 未安装 / 下载进度，存放位置；操作：使用 / 停止使用、
检查每个文件、移除、下载）；导入文件夹；模型如何运行（Python 环境、线程数、下载来源、检查模型）；向量索引的代（新嵌入 / 复用、
大小、原因、回滚、重建）。en + zh-hans。

## 测试

```sh
npm test -w @pkm/plugin-retrieval-dense    # 构建 + 单元测试（测试模型、假下载服务器、python3 助手）+ pkm-plugin check
node --test tests/stack.e2e.test.mjs       # 真实内核 + 默认沙箱
PKM_DENSE_REAL=1 node --test tests/stack.e2e.test.mjs      # 另外导入并运行真实的 e5-small（需要 HF 缓存和 pkm-retrieval 环境）
PKM_DENSE_DOWNLOAD=1 node --test tests/stack.e2e.test.mjs  # 另外经内核出口代理从 huggingface.co 下载 e5-small（约 470 MB）
```

## 实时状态

索引构建或更新（`build` / `update`：read → prepare → load → embed，embed 带已嵌入 / 总数）、模型启动（`start`：prepare 检查
Python 和包、load 加载模型）和模型下载（`download`，字节）都作为 SDK 操作发布在 `retrieval.backend.operation`；PKM 的
`pkm.retrieval` 把它们变成 Router 的工作状态（“正在构建索引 1,234/10,512 篇 · 剩余 3 分钟”），Status › Who is busy 通过
`pkm.monitor heartbeat`（`phase`、`done` / `total`）显示同一步骤。设置 › 检索模型里模型显示“使用中”或“已下载，未使用”；已下载
但没有启用任何模型时，横幅说明并给出一个按钮“使用 E5 Small”。
