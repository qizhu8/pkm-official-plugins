# SAG2 multi-hop retrieval (Preview) — `pkm.retrieval-sag2`

Runs **upstream SAG2** ([Zleap-AI/SAG-Benchmark](https://github.com/Zleap-AI/SAG-Benchmark) `sag2/`, MIT, pinned at
`bb7f827`; paper [arXiv:2610.22588](https://arxiv.org/abs/2610.22588)) on this computer with a **local** decision model
(Qwen3-Reranker 0.6B or 4B, Apache-2.0), as a `pkm.retrieval.backend` for the Router's `multi-hop` route.
SAG2: SQLite FTS5 + BM25 seeds → decision-model evidence scoring → term activation → (default) two expansion rounds →
local diversification. No text leaves the computer (the paper's hosted decision model is never used).

## How the Router uses it

The Router setting `multiHop` (Settings › Router, on the SAG2 card): `shadow` (default) · `parallel` · `stage` · `off`.

| Mode | When it runs | Effect on answers |
| --- | --- | --- |
| shadow | after the answer, with the Router's top 10 as seeds and what was served | none; the plugin logs what SAG2 would have returned (`shadow.jsonl`: query SHA-256 only unless `shadowText`, served ids, SAG2 ids, overlap / new@10, ms) and reports it in `status.performance.shadow` |
| parallel | next to the other routes, with the query | its hits join the RRF fusion |
| stage | after the other routes, seeded with their top 10 | its expansion joins the RRF fusion |

Hits carry `sources: ["multi-hop"]` (the "multi-hop" badge in Knowledge search) and PKM L1 / L2 ids
(`<skill_id>#<start>-<end>`, the same sections as pkm.retrieval-bm25 / -dense). Serving modes use `servingRounds`
(default 0 expansion rounds) to fit the Router's 5 s deadline; shadow uses `rounds` (default 2, upstream's default).

## Lifecycle (Router card / Retrieval worker)

`status` reports `level: "sag2"`, `routes: ["multi-hop"]` once an index generation exists, `state`
(no-model → Off; runtime-error with `needs` environment / packages / model → Needs setup; building / updating with the
operation on `retrieval.backend.operation`; ready → Ready · generation · documents, or Shadow when the Router does not
serve it; error → Problem), `upstream` (project, version, commit, licence, link — shown on the card) and `performance`.

Upstream indexes a whole corpus at once (its index has no per-document update), so a `knowledge.changed` /
`root.changed` burst (debounced 30 s) builds the **next generation** in the background while the previous one
answers; two generations are kept (`activate` rolls back). A build interrupted by a restart runs again at activation.

## Setup (Plugins › Set up; nothing is downloaded before a click)

1. **Python** — create `pkm-sag2` (Environments) and install `python/requirements.lock` with `pip --require-hashes`
   (PyTorch, transformers, jieba, … ≈ 2.6 GB), or pick an environment. Upstream compiles a small SQLite extension on
   first use: a C compiler is needed once.
2. **SAG2 + decision model** — the upstream archive (47 MB, SHA-256 pinned; only `LICENSE` and `sag2/scripts/` kept)
   and Qwen3-Reranker 0.6B (1.2 GB, recommended) or 4B (8 GB), every file checked; stopped downloads resume (`.part`).
   Network access is asked through PKM's approvals on that click.
3. **GPU** (optional) — PKM's global approval for the GPU; CPU only otherwise (minutes per search).
4. **Index** — the first generation (no model needed for indexing).

## Measured (frozen copy of the live Root, 1,042 documents / 12,293 sections, RTX A6000; bench/)

| System | gold-v3 nDCG@10 (n=18) | cross-lang R@10 (n=9) | usage-weak nDCG@10 / R@10 (n=52) | multi-evidence R@10 (n=14) | p50 / p95 |
| --- | --- | --- | --- | --- | --- |
| Router lexical (Exact+BM25) | 0.257 | 0.00 | 0.559 / 0.724 | 0.476 | 65 / 339 ms |
| Router hybrid (+ e5-small) | 0.389 | 0.00 | 0.545 / 0.641 | 0.452 | 81 / 367 ms |
| **E5-base control** | 0.341 | 0.00 | 0.511 / 0.734 | 0.655 | 14 / 25 ms |
| GTE L1 + cross-encoder L2 | **0.781** | **1.00** | 0.585 / 0.789 | 0.643 | 563 / 1,078 ms |
| SAG2 + Qwen3-Reranker 0.6B | 0.435 | 0.11 | 0.572 / **0.840** | **0.762** | 8.8 / 19.4 s |
| SAG2 + Qwen3-Reranker 4B (gold only) | 0.560 | 0.33 | – | – | 25.8 / 59.5 s |
| Router hybrid ∪ SAG2 (RRF) | 0.390 | 0.00 | **0.638** / 0.819 | 0.685 | 8.8 / 19.4 s |

Not promoted (predeclared rule): no significant gain on the human gold set, cross-language fails (lexical seeds),
p95 19 s and ~15 GB VRAM peak exceed the budget. It ships off / shadow to collect evidence on real searches.
Full report: the PKM research note "SAG2 local evaluation 2026-12" and `bench/`.

## Bench (`bench/`)

`export_corpus.ts` (PKM's own document feed + section slicer + Exact+BM25 engine on a Root copy), `datasets.py`
(gold-v3 remapped, usage-weak-v1 from `_feedback/skill-usage.jsonl`), `run_bench.py` (all systems), `evaluate.py`
(metrics, slices, paired bootstrap; run files `{qid: [ids]}`), `worksheet.py` (query drafts for a larger gold set,
local model only), `labeler.py` (candidate pooling + a 127.0.0.1 judging form + export).

See NOTICE for upstream versions, licences and the adapter's documented patches.
