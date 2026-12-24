# GraphRAG predeclared evaluation plan (written 2026-12-24T12:16:19Z, before any GraphRAG run was scored)

Same footing as sag2-5126 (its PREDECLARED.md, gold sets, scorer and frozen corpus export are reused unchanged):
- Corpus: sag2-5126 data/corpus.json (sha256 caacbb0a…, rsync 2026-12-24 10:40 UTC). GraphRAG indexes the "eval" subset
  (all 214 Skills, all 105 paper records, 32 non-PKM research notes = 351 documents, 1.79 M chars) because a full LLM
  extraction of 8.3 M chars is projected at many GPU hours; every other system's ranking is restricted to the same 351
  documents (bin/subset_runs.py) so all systems compete on one corpus. All 70 gold queries' relevant documents are inside.
- Sets: gold-v3 (18 human) = primary; usage-weak-v1 (52 weak) = secondary. Upstream defaults, no tuning on either set.
- GraphRAG runs: graphrag-local (upstream local-search context builder, retrieval only: cited text units, then the text
  units of the selected entities, mapped to PKM ids) and graphrag-basic (upstream basic search = vector top-k over chunks).
- Control: e5-base (sag2-5126 runs/e5-base.json, subset). Also reported: router-lexical, router-hybrid, e5-small,
  sag2-0.6b, union-0.6b (all subset).
- Primary metric: L1 nDCG@10 on gold-v3, paired bootstrap (10k, seed 0) vs control.
- Promotion (user's rule, EMBEDDING_EXPERIMENTS.md, as in sag2-5126): only if gold-v3 nDCG@10 diff > 0 with 95% CI lower
  bound > 0, usage-weak not clearly worse, no slice R@10 regression > 5 pp, acceptable resources (query p95 <= 2 s for
  retrieval; index update of one changed note <= 5 s — GraphRAG cannot meet this one by design: it calls an LLM), and
  no private text leaving the machine. Otherwise: keep as a disabled-by-default / shadow experimental plugin.
- Global questions (synthetic sanity set runs/sanity-v1.json, 5 global + 3 multi-hop, clearly marked synthetic): answer-level
  usefulness graded 0-2 per answer (0 = wrong/empty/generic, 1 = partly grounded, 2 = specific and grounded in the user's
  notes) by the evaluator reading the answers next to the cited notes; compared with GraphRAG basic search (= vector RAG
  baseline with the same local LLM). Not a promotion metric; reported as evidence for the "global questions" use case.
- Also reported: hybrid+graphrag = RRF (k=60) of router-hybrid and graphrag-local (what serving "on" does in the Router).
