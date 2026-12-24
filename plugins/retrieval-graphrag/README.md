# GraphRAG（实验性）（`pkm.retrieval-graphrag`）

**Microsoft GraphRAG**（上游 [`graphrag` 3.3.0](https://github.com/microsoft/graphrag)，MIT，2026-10-08 发布）作为
`pkm.retrieval.backend` v1 的一个提供者（`level: "graphrag"`）。上游原样运行在 PKM 管理的 Python 环境里
（`pkm-graphrag`，`python/graphrag.lock` 用哈希固定每个包），本插件只把 PKM 文档映射进去、把 PKM id 映射出来，
并把上游的进度变成 Router 的 Retrieval worker 生命周期。与上游的差异见 `NOTICE`（只有配置和薄适配，不改上游代码）。

**默认关闭、实验性**：不属于任何套件；安装后在选择模型之前什么也不做（Router 卡片“关闭 · 选择模型”）；图谱建好后是
**影子模式**（Router 不用它回答，`routes: ["graph"]`），用户在 Graph 视图或设置 `serving` 里打开后才也回答 `semantic`
路由（与关键词检索 RRF 融合，和向量后端一样；不需要改动 PKM 框架或 Router）。它自己的工具 `graphrag_search` 和 Graph
视图在影子模式下照常可用。研究依据与决定见 `pkm://notes/Research/PKM/Retrieval/GraphRAG 本地评估 2026-12-24`。

## How it works / 怎么工作

```
pkm.knowledge documents ──▶ gen-N/input/docs.jsonl (id = <skill_id>@<rev8>) ──▶ python/pkm_graphrag.py build
   ──▶ graphrag.api.build_index (standard: LLM 实体/关系抽取 + 描述汇总 → Leiden 社区 → 社区报告 → 向量)
   ──▶ gen-N/output/*.parquet + lancedb          （LLM / 嵌入的每次回答在 graph/cache/cache.db：上游 SQLite 缓存）
search ──▶ pkm_graphrag.py serve（常驻）──▶ 上游 local search 的 context builder（不生成回答）──▶ 文本单元 → PKM id
graphrag_search / Graph 视图 ──▶ 上游 local / global / DRIFT / basic（生成回答）
```

- **模型**：默认本地。设置第 2 步填这台电脑上的 OpenAI 兼容服务（Ollama、vLLM、LM Studio）的对话模型和嵌入模型；
  PKM 通过全局审批请求访问该地址（`pkm.permissions` network，回环地址必须带端口），子进程经内核出口代理访问，别的网络
  都不通。“让 PKM 下载并运行本地模型”和“模型服务商账号”在此预览版里不可选（后者会把每篇笔记发给服务商，必须先征得
  明确同意）。GPU 由模型服务使用，插件自己不需要 GPU 授权。
- **文档**：默认 `note`、`research`、`skill`（`script` 默认不进图谱：代码和配置产生大量噪声实体，见研究笔记）；
  `visibility` 不是 `available` 的文档**根本不进图谱**（社区报告会总结读到的内容，事后过滤来不及）。
- **离线资源**：上游首次使用时会下载 tiktoken 分词表（`o200k_base`）、fast 方法还要 NLTK 数据，LiteLLM 会从 GitHub 取价格表。
  设置第 1 步在用户点击时（请求 `openaipublic.blob.core.windows.net` 的网络许可）把分词表下载到插件目录；之后
  `TIKTOKEN_CACHE_DIR` / `NLTK_DATA` 指向插件目录，`LITELLM_LOCAL_MODEL_COST_MAP=True`，构建与检索全程离线。

## Lifecycle / 生命周期（Router 的 Retrieval worker）

| 状态 | 何时 | 文字（例） |
|---|---|---|
| Off | 没有选择模型 | “GraphRAG is off: no model is chosen …” → 选择模型 |
| Needs setup | 缺 Python 环境 / 包 / 许可（Python 目录只读、模型服务地址） | 审批卡片就在警告上（`approval`） |
| Downloading | 设置第 1 步：创建 `pkm-graphrag` 并安装 `graphrag==3.3.0`（约 350 MB）和分词表 | 设置页进度 |
| Building | 构建：`read → extract → communities → reports → embed`（SDK 操作 `retrieval.backend.operation`） | “Building graph: extracting entities 120 / 579 chunks · about 40 min left”，汇总阶段 “summarizing x / y entity descriptions”，报告阶段 “writing community reports x / y” |
| Paused | 用户暂停 / 取消 | “Paused at 120 of 579 (extract) …” → 继续 |
| Ready / Shadow | 有一代图谱 | “Ready · generation 3 · 1,599 nodes / 1,274 edges · 104 communities · shadow: not used for answers” |
| Problem | 上次构建失败 / 模型服务不回答 | 重试 / 查看日志 |

剩余时间是本阶段进度的指数移动平均（60 s 时间常数）。`status` 里有 `building {phase, unit, done, total, etaMs, rate}`、
`graph {nodes, edges, communities, reports, chunks, seconds, llmCalls}`、`upstream {name, version, url, licence}`、`privacy`。

## Checkpoint / resume，增量更新

- **断点续存靠上游自己的 LLM 缓存**（SQLite，`graph/cache/cache.db`，所有代共用）：暂停 = 结束构建进程；继续、插件重启、
  PKM 升级、`kill -9`、电脑重启之后在同一代重新运行上游流水线，已经得到的每个模型回答都直接从缓存取（测试：暂停后继续，
  缓存命中 ≥ 已完成的分块）。`build.json` 状态在存储里（`build` 键：代、阶段、done / total、暂停 / 取消 / 错误）。
- **增量**：`knowledge.changed` / `root.changed` 只记下“有 n 处变化”，安静 `updateDelayMs`（默认 6 小时）后**一次**更新构建：
  在新的一代重新运行标准流水线，缓存回答未变的分块；实体抽取和描述汇总只为变化的部分调用模型。但 Leiden 会重新划分整个图
  （社区编号、成员和层级都会变），社区报告的提示词随之改变，**大部分社区报告要重写**：实测 350 篇里改 3 篇，1,350 份报告中
  绝大部分重新生成（约等于完整构建的报告那一半，一块 A6000 上约 1 小时）。所以更新按小时批量，而不是每次保存。
  不用上游的 `standard-update`：它按标题只追加新文档，**不删除也不更新**已改动或删除的文档（3.3.0 `get_delta_docs` 只
  比较标题，`deleted_inputs` 没有被任何工作流使用）。
- 保留当前代和上一代；缓存不随代删除。

## Capabilities / 接口

`pkm.retrieval.backend`：`status`、`search {query, limit?, kinds?, sourceIds?, route?: "graph" | "semantic"}`（影子模式下
`semantic` 返回 `code: "shadow"`）、`candidates`、`rebuild`。

`pkm.retrieval-graphrag` v1（Graph 视图）：`overview`、`configure {llm?, embedding?, serving?, method?, kinds?, environment?,
python?, concurrency?, maxTokens?, updateDelayMs?}`、`build {action: start | pause | resume | cancel | discard}`、
`search {query, mode, answer?, limit?}`、`communities {level?, limit?}`、`community {community}`、`entities {query?, limit?}`、
`entity {title}`。

工具 `graphrag_search {query, mode: local | global | drift | basic, answer? = true, limit?}`（`mcpDeferred`，超时 10 分钟：
global search 对每个社区报告调用一次模型）→ 模型写的回答 + 用到的 PKM 笔记（`pkm://` 链接）+ 社区。

视图 **Knowledge › Research › Graph**（`areaView`，预览）：状态横幅（含上游名称、版本、许可证和链接）、暂停 / 继续 / 重建、
影子 / 开启、向图谱提问（四种模式）、社区列表 → 报告 / 实体 / 笔记、实体浏览（关系、笔记）。en + zh-hans。

## Tests / 测试

```sh
npm run build -w @pkm/plugin-retrieval-graphrag
TMPDIR=… PKM_REPO=<built PKM checkout> node --test plugins/retrieval-graphrag/tests/   # 7 个测试；Router 测试需要 PKM_REPO
PKM_KERNEL=… PKM_PLUGIN_HOST=… npx pkm-plugin check plugins/retrieval-graphrag
```

单元测试用 `PKM_GRAPHRAG_FAKE=1` 的确定性替身（同一个 `pkm_graphrag.py`，纯 Python 3.8+，同样的事件、缓存和输出）测试
生命周期、PKM id 映射、隐藏文档、影子 / 开启、暂停 / 继续 / 重启续做、增量（抽取只为改动的分块调用“模型”、删除生效）、
网络审批，以及与真实 Router（`pkm.retrieval` + `pkm.settings`）的卡片状态（Off → shadow → ready → disabled）和 hybrid 融合。
真实上游（graphrag 3.3.0 + vLLM Qwen3-4B-Instruct-2507 / Qwen3-Embedding-0.6B，A6000）的测量在研究笔记和
`bench/README.md`。
