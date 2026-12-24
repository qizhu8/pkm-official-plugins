# GraphRAG bench (graphrag-5126, 2026-12-24)

Scripts used for the Phase 1 evaluation (`report.md` and the research note *GraphRAG 本地评估 2026-12-24*). They run
upstream graphrag 3.3.0 directly (a venv with `graphrag==3.3.0`) against a local vLLM server, outside PKM.

| script | what |
|---|---|
| `make_input.py <out> <pilot\|eval\|strat\|full>` | upstream JSONL input from sag2-5126's frozen corpus export (id = PKM skill_id) |
| `index.sh <run> [standard\|fast]` | `graphrag index` with the template settings; wall time + vLLM token counters |
| `tokens.py <run>…` | calls / prompt / completion tokens / truncated answers per upstream workflow, from upstream's own cache |
| `gr_query.py retrieve <root> <queries> <out> --mode local\|basic` | retrieval only (context builder, no LLM answer) → PKM L1 run file |
| `gr_query.py answer <root> <questions> <out> --modes …` | upstream local / global / DRIFT / basic answers with latency and cited notes |
| `subset_runs.py <docs.jsonl> <out> <runs…>` | restrict other systems' runs to the indexed documents (same corpus for all) |
| `fuse.py a b out name` | RRF k=60 (what `serving: "on"` does in the Router) |
| `run_eval.sh` | the whole retrieval comparison with sag2-5126's `bench/evaluate.py` |

`results/`: the predeclared plan, the scorer output for gold-v3 and usage-weak-v1 (metrics only), token accounting and the
synthetic sanity questions. Run files, answers and the graph are not committed (they contain private note text).

Measured (one RTX A6000, vLLM 0.33, Qwen3-4B-Instruct-2507 + Qwen3-Embedding-0.6B): eval subset 350 docs / 579 chunks →
2.04 h, 4,068 LLM calls, 9.2 M prompt + 5.2 M completion tokens, 9,323 nodes / 8,647 edges / 1,350 communities.
Update after 3 changed documents (1 edited, 1 deleted, 1 added): PKM's cached re-run took 81 min: 4 extraction + 9 summary calls, but 1,268 of 1,337 community reports were
written again (Leiden re-partitions the graph), 7.3 M prompt + 2.2 M completion tokens.
