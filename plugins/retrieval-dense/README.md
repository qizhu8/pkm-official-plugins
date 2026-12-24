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
`runtime-error`），路由器据此退回关键词检索。事件（`knowledge.changed` / `root.changed`）只把工作排队、立即返回：
1.2 在事件投递里等整个构建，投递超时后被重试、构建从头再来（PKM 5.1.22 实测：`failed event … 5 times`，
“Embedded 256 of 12944” 反复归零）；同样，设置向导的构建跑在用户那次调用的期限里，几分钟后被取消
（“the call was cancelled before it was sent”）。

## 断点续存（checkpoint / resume）

- 构建边做边存：已嵌入的向量每 15 秒（和停下时）追加到 `generations/staging/<身份>/NNNNNN.vec`（魔数、头部：单元键、
  SHA-256；float32 向量），先写临时文件、fsync、再改名；`generations/staging/build.json` 记录原因、计数、暂停 / 等待 /
  取消、有待同步的变化。
- 身份 = 模型 id + 包摘要 + 维度 + 文档提示词：换模型时其它身份的块被删除（失效）。单元键是文字内容的 SHA-256，所以
  同一段文字无论顺序、哪一代都能找回；同一构建里重复的文字只嵌入一次。
- 校验和不符的块（写到一半、损坏）在加载时丢弃，那些文字重新嵌入。
- 插件重启（PKM 无缝升级会重启插件）、`kill -9`、电脑重启、暂停、取消之后都从最后一个检查点继续（最多丢 15 秒）；
  完成的代记录 `resumed`（来自检查点）和 `embeddedNow`（这次嵌入）。完成后检查点删除（代里已有全部向量）。
- 控制：`pkm.retrieval.models build {action}`：`pause`（停下，保留，`resume` 继续；重启后也不自己继续）、`resume`、
  `cancel`（停下，保留给下次构建；不自己继续）、`discard`（删除保存的进度）、`start`。设置步骤的“停止”= 暂停。
- 失败（1.3.1）：助手被杀（SIGKILL，多半是内存不足）、退出或沉默超过 120 秒（它每处理完内部一批就报告进度，慢不算沉默）时，
  错误说明原因（`speed.helperProblem`），助手重启、这一批重试两次；仍失败的构建在 30 秒、2 分钟、10 分钟后自己再试，每次都从检查点
  继续。读取文档时 Knowledge 重启（“was stopped before replying”）会重新读取。内核对 `pkm.process` 子进程不限内存（本插件没有声明
  `resources.childrenMemoryMb`，也不传 `limits.memoryMb`），所以 SIGKILL 来自系统的 OOM killer。
- 内存：按文字的 token 数和可用内存分批（CPU：MemAvailable 的四分之一，激活最多 192 MB；GPU：空闲显存的一半），长文字小批量；
  `inference_mode`；每个请求后把内存还给系统。实测峰值（e5-small，32 段 512 token）：CPU 1,217 → 1,064 MB（其中 751 MB 是模型和
  PyTorch），GPU 1,297 MB（CUDA 上下文）。
- 条件：`configure {onlyOnAc, onlyWhenIdle}`：只在接通电源时（内核 `pkm.kernel power`）/ 只在电脑空闲时（`/proc/stat`：
  其它程序用掉超过四分之一的核心就等）构建；不满足时构建停下（状态 `waiting`），每 30 秒检查一次，满足后自己继续。

## 速度与时间

- 设备：`configure {device: "gpu"}`（或设置步骤“使用 GPU（快得多）”）——这次点击让内核授予 `device:gpu`，GPU 的设备文件
  被绑定进助手的沙箱（bwrap 默认的 `/dev` 里没有 `/dev/nvidia*`，所以 1.2 永远在 CPU 上）。助手用 CUDA / ROCm / Apple MPS，
  fp16，按显存不足时减半批量；找不到可用 GPU 时用 CPU 并说明原因（`speed.gpuProblem`，如“这个 PyTorch 是只支持 CPU 的版本”）。
- CPU 线程：默认一半核心、最多 8（`autoThreads`；1.2 固定 2），`configure {threads: n | "auto"}`；进程是后台优先级（nice）。
- 批量：CPU 每次请求 32 段、GPU 256 段（助手内部 16 / 64）；按长度把相近的文字放在一批（少填充），批次按固定的乱序处理，
  所以按条数算的进度也诚实；文字截到模型能读的长度（512 token，传输前截到 8,000 字）。
- 时间：按工作量（约等于 token：固定部分 + 最多 2,048 字）而不是条数计；节奏是 60 秒时间常数的指数移动平均，所以“剩余时间”
  稳定；同一个数（`building.etaMs`）同时给设置卡片、本视图、操作快照（SDK 1.92 `etaMs` / `rate`，Router 的 Retrieval worker
  优先用它）和 Status › Who is busy（心跳 `etaMs`）。开始之前的计划（`estimate`）：要嵌入的条数 × 本机实测节奏（上次构建，
  或用语料里 32 段文字的一次预热测量；不会为此请求权限），没有实测时用按设备的先验。
- 实测（PKM 5.1.22 这台机器，12,944 段、去重后约 11,500 段，multilingual-e5-small）：1.2 的 CPU 2 线程约 3.9 段/秒（约 56 分钟）；
  CPU 8 线程约 28 段/秒（约 6.5 分钟）；A6000 GPU fp16 约 700 段/秒（约 15 秒，含模型加载）。

## 模型如何运行

- `pkm-hash`（测试用的小模型：词哈希 + 同义词表，无语义）在插件进程内运行。
- `sentence-transformers` 模型（E5）在一个长期运行的 Python 助手里运行（`python/embed.py`，构建时内联），通过内核的
  `pkm.process` 启动（特权 `process`），在插件的沙箱里运行；`HF_HUB_OFFLINE=1`、`TRANSFORMERS_OFFLINE=1`、
  `local_files_only`，**从不自己下载**。JSON 行协议：先回 `{ready, dimensions, versions}`，之后每个请求
  `{id, prompt, texts}` → `{id, count, b64}`（小端 float32）。空闲 15 分钟后停止，下次使用时重新加载（加载期间搜索退回关键词）。
- Python：设置里选的环境（`pkm.environments`，可选依赖），默认是 PKM 检索环境（`managedKind: "retrieval-runtime"`，
  即 `~/pkm-envs/pkm-retrieval`），否则默认环境；也可直接给 Python 程序路径。不在 `/usr` 下的环境要用户授权只读访问该文件夹
  （`pkm.permissions.request {filesystem}` → 批准卡片）。CPU 线程数默认一半核心（最多 8），也可用 GPU（见“速度与时间”）。
- `check`：加载模型并嵌入两句测试文字（研究 `model_validation`：维度一致、有限、非零）。

## 模型包

`pkm.retrieval.models` v1（设置 › 检索模型 视图使用）：

| 方法 | 说明 |
|---|---|
| `list` | 状态（白话 `message` 和 `state`: no-model / building / paused / waiting / stopped / not-built / preparing / loading / ready / needs-permission / runtime-error / error；`paused`（停下的构建：done / total / held）、`checkpoint`（字节）、`speed`（设备、线程、条件）；`needs`: model / environment / packages / permission；`operation`、`downloads`、`downloaded`（`inUse`））、配置、可选的 Python 环境、存放位置、目录里的模型、已装的模型、下载任务 |
| `install {model}` | 下载目录里的模型（固定版本，每个文件的大小和 SHA-256 都要对上）。先请求访问下载站点的网络权限（`huggingface.co` 时还有 `*.huggingface.co`、`*.hf.co`，用于 CDN 跳转），未批准时返回 `{state: "needs-approval", approval}`。后台下载，`list.jobs` 报进度；不一致即失败，暂存目录删除 |
| `import {path, id?, name?, prompts?}` | 导入本地文件夹（Hugging Face 缓存快照、复制的模型文件夹、pkm-hash 测试模型）。先请求只读访问该文件夹（HF 缓存快照授权其 `models--…` 仓库文件夹，因为快照是指向 blobs 的符号链接），再由沙箱里的子进程（`find`、`cp -L`）复制。文件与目录模型一致时只复制目录里的文件并核对公布的校验和（`pinned: true`）；否则复制全部并记录导入时的校验和 |
| `verify {id}` | 重算每个文件的大小和 SHA-256；损坏的模型不能启用 |
| `remove {id}` | 删除文件和它的索引代，释放空间；正在使用则先关闭向量检索 |
| `use {id \| null}` | 启用模型（后台建索引）或关闭向量检索 |
| `configure {environment?, python?, threads?, device?, onlyOnAc?, onlyWhenIdle?, baseUrl?}` | Python 环境 / 程序、线程数（`"auto"`）、CPU / GPU、构建条件、下载来源（https 镜像，或本机地址用于测试）；改设备或线程时正在进行的构建停下并用新设置继续 |
| `build {action}` | 索引构建：pause / resume / cancel / discard / start（见“断点续存”） |
| `estimate` | 计划：条数、CPU / GPU 各要多久（实测或先验） |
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
构建卡片（步骤图、进度、已嵌入 / 续上的条数、速度、剩余时间、运行设备；暂停 / 继续 / 取消 / 丢弃保存的进度；没建时显示 CPU 与
GPU 各要多久；“它在后台运行……重启后从停下的地方继续”）；模型表（名称、维度、来源、大小、许可证、状态：使用中 / 已安装 / 已损坏 /
未安装 / 下载进度，存放位置；操作：使用 / 停止使用、检查每个文件、移除、下载）；导入文件夹；模型如何运行（Python 环境、运行在
CPU / GPU、线程数（自动）、只在接通电源 / 空闲时构建、下载来源、检查模型）；向量索引的代（新嵌入 / 复用、
大小、原因、回滚、重建）。en + zh-hans。

## 测试

```sh
npm test -w @pkm/plugin-retrieval-dense    # 构建 + 单元测试（测试模型、假下载服务器、python3 助手）+ pkm-plugin check
node --test tests/stack.e2e.test.mjs       # 真实内核 + 默认沙箱
PKM_DENSE_REAL=1 node --test tests/stack.e2e.test.mjs      # 另外导入并运行真实的 e5-small（需要 HF 缓存和 pkm-retrieval 环境）
PKM_DENSE_DOWNLOAD=1 node --test tests/stack.e2e.test.mjs  # 另外经内核出口代理从 huggingface.co 下载 e5-small（约 470 MB）
PKM_DENSE_REAL=1 PKM_DENSE_GPU=1 PKM_DENSE_PYTHON=~/pkm-envs/pkm-dense/bin/python node --test tests/stack.e2e.test.mjs  # 真实模型在沙箱里用 GPU
```

## 实时状态

索引构建或更新（`build` / `update`：read → prepare → load → embed，embed 带已嵌入 / 总数）、模型启动（`start`：prepare 检查
Python 和包、load 加载模型）和模型下载（`download`，字节）都作为 SDK 操作发布在 `retrieval.backend.operation`；PKM 的
`pkm.retrieval` 把它们变成 Router 的工作状态（“正在构建索引 1,234/10,512 篇 · 剩余 3 分钟”），Status › Who is busy 通过
`pkm.monitor heartbeat`（`phase`、`done` / `total`）显示同一步骤。设置 › 检索模型里模型显示“使用中”或“已下载，未使用”；已下载
但没有启用任何模型时，横幅说明并给出一个按钮“使用 E5 Small”。
