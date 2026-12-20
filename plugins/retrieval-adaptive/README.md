# 自适应检索（`pkm.retrieval-adaptive`，预览，可选插件）

在本机学习你实际用了哪些检索结果，并用一个小的残差模型对 L1 结果（Exact + BM25、grep，有 `pkm.retrieval-dense` 时
加上 dense）重新排序。移植自研究项目 adaptive-skill-retrieval 的在线循环
（outcome attribution → residual training → candidate → shadow evaluation → promotion）和 legacy 的
`retrieval-learning`（有界哈希特征、只回放保留的判断、不保留旧梯度）。纯 TypeScript，无 Python、无模型文件、无网络。

```
pkm.retrieval search ─▶ L1（bm25 / grep / dense）─▶ pkm.retrieval.reranker rerank ─▶ 返回的顺序
                                                    │ 记录：查询特征 + 候选 + 实际返回的顺序；shadow 顺序在回复之后计算
content.used（open / read / cite）、vote（👍👎）、retrieval_feedback ─▶ 归因 ─▶ 每次搜索的标签
pkm.scheduler 任务 "train"（每小时；有 10 次新的带反馈搜索时立即排队；CPU 预算）─▶ 新版本 → shadow
shadow：从不参与返回；在同一批真实搜索上与实际返回的顺序比较 ─▶ 提升（设置页或 auto 模式）/ 回滚
```

## 模式（设置 `learningMode`，默认 `off`）

| 模式 | 行为 |
|---|---|
| `off` | 什么都不记录，`rerank` 直接返回“不改” |
| `shadow` | 收集、训练、后台测试；只有用户在设置页“提升”某个版本后结果才变化 |
| `auto` | 同上；shadow 版本在 ≥ 10 次带反馈的搜索上 MRR 比当前返回的顺序高 ≥ 0.02（且离线测试不比 L1 差）时自动提升 |

`cpuBudgetMs`（默认 2000，100–60000）：每次训练最多用这么多计算时间，按 20 ms 切片、每片后休息同样时长（≤ 半个核）。
预算用完时保留最后一个完整 epoch 的权重；一个 epoch 都没完成则本次不产生版本。

## 模型

`score(c) = −ln(L1 名次) + 2 · tanh(w · x(c))`。w = 0 时顺序与 L1 完全相同，所以未训练或回滚后不会改变结果；tanh 限制修正
幅度。训练每次从零回放保留的全部带反馈搜索：多正例 listwise softmax（用过的文档排在其余之前，但不把其余当成无关——
研究项目的设计规则 2）+ 显式负例（👎、完整判断里未列出的）的 pairwise 项，L2 正则，权重夹在 ±4。

特征（`src/features.ts`，`FEATURE_SPEC = f1`，名字 → 值的稀疏向量）：

- 每条路径（`lexical`、`dense`，或后端报告的其他层级）：是否找到、1/名次、表内归一化分数、与查询意图的交叉；
  路径一致度；L1 证据（matched_field、match）、L1 引擎路由（exact / bm25）、内容类型、来源优先级、查询长度桶；
- 记忆：文档本身、文档 × 查询词（加盐哈希，4096 桶）。

候选来自 `pkm.retrieval.reranker` v1 的 `candidates[].levels`（`{ lexical: {rank, score}, dense: {rank, score} }`），也接受
路由器的 `features` 对象（`{ lexical: {rank, score, backend} | null, dense: {…} | null }`）。dense 只是多一组特征：
没有 dense 时这些特征为 0，有了之后旧模型照常工作，新模型学会它的权重。

评估：每 5 次搜索留 1 次（按 retrieval_id 哈希）做离线测试，报告 L1 / 当前返回模型 / 新模型的 MRR 与 Hits@1；
留出 < 5 次时标为“太少”。离线测试明确比 L1 差的版本记为 `rejected`，不进入 shadow。

## 归因

| 信号 | 来源 | 标签 |
|---|---|---|
| `cite` / `open` / `read` | 事件 `content.used {action, source_id, retrieval_id?, at?}`，或 `pkm.retrieval used` | 增益 1 / 0.7 / 0.6（取最大） |
| 👍 / 👎 / 取消 | `pkm.retrieval vote` → `pkm.retrieval.reranker vote` | 用户显式：正 / 负 / 清除 |
| 判断 | `retrieval_feedback`（转发 `feedback`）或事件 `retrieval.feedback` | 用户 1、模型 0.8；`complete` 时其余返回项为负 |

没有 `retrieval_id` 的隐式信号归给 30 分钟内最近一次给出过该文档的搜索。用户判断不会被模型判断覆盖；显式优先于隐式。
没有路由器 `rerank` 调用时（例如超时），事件 `retrieval.searched`（`candidates` 带 `features`）也会被记录（同一
`retrieval_id` 只记一次）。

## 隐私

- 数据只在本插件的数据目录（`log/interactions.jsonl`、`models/*.json`）和本插件的 store（盐、版本登记、最近一次训练）里；
  插件没有任何网络权限，也不导出任何东西。
- 不存查询文本、片段或正文：查询词和文档身份都是加盐哈希（盐在首次启动时随机生成，只在本机）。
- 内容隐私标记：`pkm.knowledge privacy.get` 中标为私有的顶层文件夹（notes / skills / papers / scripts）以及
  `private: true` 的候选既不记录、不参与训练，也不会被移动（保持 L1 位置，其余候选在剩下的位置里重排）。
- 设置页“清除收集的数据”删除日志、全部模型和登记。保留最近 2000 次搜索。

## 杀进程安全

- 日志每条记录一次 `appendFileSync`；加载时截掉被杀进程写了一半的最后一行，下一条从干净的行开始；压缩写临时文件后 rename。
- 训练期间不写任何东西；结束时先原子写模型文件（临时文件 + fsync + rename），再提交登记。两步之间被杀时，下次启动删掉
  登记里没有的模型文件。所有写操作在插件内串行。
- 调度：`pkm.scheduler` 实例 `train`（`job-queue`，`maxConcurrent: 1`），租约到期的任务按模板重试；没有新反馈的计划任务
  直接结束（`no-new-feedback`），手动训练总会训练，二者互斥。

## Capability

`pkm.retrieval.reranker` v1（多提供者，路由器可选依赖）：

| 方法 | 参数 → 结果 |
|---|---|
| `rerank` | `{ retrievalId, query, route, limit?, intent?, candidates: [{ skill_id, source_id, content_type, rank, score?, levels? \| features?, evidence?, routes?, priority?, category?, private? }] }` → `{ ok, apply, order: [skill_id…], model: { version, state }, reason, private }`；`apply` 只在有正在使用的版本时为真，`order` 是候选的一个排列 |
| `feedback` | `{ retrievalId, relevant, complete, provenance, returned }`（与 `pkm.retrieval.backend feedback` 相同）→ `{ applied }` |
| `vote` | `{ retrievalId, sourceId, vote: "up" \| "down" \| "none" }` → `{ applied }` |
| `used` | `{ action, source_id, retrieval_id?, at? }` → `{ applied }` |
| `status` | 同下 |

`pkm.retrieval-adaptive` v1（设置页）：`status`（`summary`: off / collecting / learning / shadow / serving / idle，收集数量、
版本表含离线和在线 MRR、最近一次训练、门槛）、`setMode {mode}`、`train`、`promote {version}`、`rollback`（回到上一个版本，
再回到 L1）、`forget`。

## UI（预览）

`ui/index.html`（视图 `learning`，设置里 Router 之后的“检索学习”页；i18n 扫描的取帧问题修好后应并入 Settings › Retrieval 分区）：一句话状态、模式（关闭 / 后台测试 / 自动）、
收集与训练事实、版本表（状态、训练数据、离线测试 L1 → 模型、在你的搜索上的对比，提升按钮）、回滚、立即训练、清除数据（确认）、
隐私说明。en + zh-hans。

## 测试

```sh
npm test -w @pkm/plugin-retrieval-adaptive
node --test framework/tests/ui.retrieval-learning.e2e.test.mjs     # 真实内核 + Chromium；PKM_UI_SHOTS=<dir> 保存截图
```

`tests/adaptive.test.mjs`：确定性的合成日志（20 个反复出现的信息需求，用到的文档在 L1 第 2–6 名）→ 离线 MRR 比 L1 高
0.3 以上；shadow 从不改变返回顺序且在同一批搜索上被比较；提升 / 两级回滚；auto 提升门槛；归因（无 retrieval_id、👍👎、
完整判断、off 时不记录）；隐私（私有文件夹和私有候选不记录、不移动，日志里没有查询文本和来源 ID）；杀进程安全（训练中断不改
任何东西、孤儿模型文件被清理、半行日志被截断）；`pkm.scheduler` 任务；经 `pkm.retrieval` 的端到端（shadow 不变、提升后
用过的文档排第一、回滚恢复）。
