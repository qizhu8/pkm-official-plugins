"""PKM adapter for upstream SAG2 (Zleap-AI/SAG-Benchmark `sag2/`, MIT; see ../NOTICE).

Thin by design: the index, BM25 retrieval, term activation, expansion rounds, the SAG2 state/criterion and the final
diversification are upstream code (`sag2.CorpusIndex`, `sag2.search_sag2`, `local_reranker.LocalReranker`), imported
from the pinned upstream checkout in ``SAG2_UPSTREAM`` (``<checkout>/sag2/scripts``). This module only

* maps PKM retrieval documents in (title, body, a ``.md`` path so upstream parses Markdown headings) and PKM ids out:
  upstream ``document_id`` → the L1 ``skill_id``; an upstream chunk → the PKM L2 section (pkm.retrieval-bm25's
  slicer ranges) it overlaps most;
* supplies the local decision model through upstream's ``LocalReranker`` with upstream's SAG2 state — the same request
  ``local_reranker.LocalScorer`` builds, minus its on-disk replay journal (it would keep private passages on disk);
* PATCH (optional, ``prefix_cache=True``): scores a candidate list with the shared SAG2 state as one cached prefix
  (key/value cache) instead of re-encoding it per candidate; P(yes) is the same computation (checked in tests).

Never opens a network connection: no Jev client is constructed; model files load with ``local_files_only``.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import sys
import time
from pathlib import Path
from typing import Any, Iterable

UPSTREAM = {
    "project": "SAG2 (Zleap-AI/SAG-Benchmark)",
    "url": "https://github.com/Zleap-AI/SAG-Benchmark",
    "commit": "bb7f82751ba1576219f9d9ebd021128603d130c3",
    "license": "MIT",
    "paper": "https://arxiv.org/abs/2610.22588",
}


def load_upstream(checkout: str | os.PathLike | None = None):
    """Import upstream modules from ``<checkout>/sag2/scripts`` (env ``SAG2_UPSTREAM``)."""
    root = Path(checkout or os.environ["SAG2_UPSTREAM"]).resolve()
    scripts = root / "sag2" / "scripts"
    if not (scripts / "sag2.py").exists():
        raise FileNotFoundError(f"upstream SAG2 not found at {scripts}")
    if str(scripts) not in sys.path:
        sys.path.insert(0, str(scripts))
    import local_reranker  # noqa: E402
    import sag2  # noqa: E402

    return sag2, local_reranker


def corpus_rows(documents: list[dict]) -> list[dict]:
    """PKM retrieval documents → upstream corpus rows (position = upstream document_id - 1)."""
    rows = []
    for position, d in enumerate(documents):
        title = (d.get("title") or d["skill_id"]).strip() or d["skill_id"]
        body = d.get("body") or ""
        head = d.get("description") or ""
        text = body if body.strip() else (head or title)
        suffix = ".md" if d.get("content_type") != "script" else Path(d.get("title", "x.txt")).suffix or ".txt"
        rows.append({"title": title, "text": text, "idx": str(position), "path": f"doc{suffix}"})
    return rows


def fingerprint(documents: list[dict]) -> str:
    h = hashlib.sha256()
    for d in documents:
        h.update(json.dumps([d["skill_id"], d.get("source_revision", ""), len(d.get("body", ""))]).encode())
    return h.hexdigest()


class PkmSag2:
    """One upstream CorpusIndex over a frozen PKM document list, answering with PKM L1 / L2 ids."""

    def __init__(self, documents: list[dict], index_path: str | os.PathLike, *, checkout=None, index_workers: int = 1):
        self.sag2, self.local_reranker = load_upstream(checkout)
        self.documents = documents
        rows = corpus_rows(documents)
        started = time.perf_counter()
        self.index = self.sag2.CorpusIndex(Path(index_path), rows, fingerprint(documents), index_workers=index_workers)
        self.build_seconds = time.perf_counter() - started
        self._section_cache: dict[tuple[int, str], str | None] = {}

    def section_of(self, document_id: int, spans_json: str) -> str | None:
        """The PKM L2 section an upstream chunk overlaps most (its own spans, overlap prefix ignored)."""
        key = (document_id, spans_json)
        if key not in self._section_cache:
            doc = self.documents[document_id - 1]
            spans = json.loads(spans_json)
            best, best_overlap = None, 0
            for s in doc.get("sections", []):
                overlap = sum(max(0, min(e, s["end"]) - max(b, s["start"])) for b, e in spans)
                if overlap > best_overlap:
                    best, best_overlap = s["id"], overlap
            self._section_cache[key] = best
        return self._section_cache[key]

    def search(self, scorer, query: str, seeds: list[str] | None = None, **options) -> dict:
        """Upstream ``search_sag2``. ``seeds`` (PKM L1 ids, the Router's stage mode): PATCH — the first BM25 round puts
        the seed documents' best-matching chunks (at most two each) ahead of the BM25 candidates, so the expansion
        rounds start from the Router's results; everything after that is upstream."""
        retrieve = self.index.retrieve
        if seeds:
            positions = {d["skill_id"]: i + 1 for i, d in enumerate(self.documents)}
            wanted = [positions[s] for s in seeds if s in positions]

            def seeded(expression, excluded, limit, term=None):
                if term is not None or not wanted:
                    return retrieve(expression, excluded, limit, term)
                pool = retrieve(expression, excluded, max(limit, 1000))
                picked, per = [], {}
                for row in pool:
                    if row["document_id"] in wanted and per.get(row["document_id"], 0) < 2:
                        per[row["document_id"]] = per.get(row["document_id"], 0) + 1
                        picked.append(row)
                for doc in wanted:
                    if doc not in per:
                        row = self.index.db.execute(
                            "SELECT * FROM chunks WHERE document_id=? AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY id LIMIT 1",
                            (doc, json.dumps(sorted(excluded)))).fetchone()
                        if row is not None:
                            picked.append({**dict(row), "score": 0.0})
                ids = {r["id"] for r in picked}
                return (picked + [r for r in pool if r["id"] not in ids])[:limit]

            self.index.retrieve = seeded
        try:
            result = asyncio.run(self.sag2.search_sag2(self.index, scorer, query, **options))
        finally:
            self.index.retrieve = retrieve
        sections, documents, by_doc = [], [], {}
        for c in result["candidates"]:
            doc_id = self.documents[c["document_id"] - 1]["skill_id"]
            section = self.section_of(c["document_id"], c["spans"])
            sections.append({"doc_id": doc_id, "section_id": section, "score": c["jev_score"], "hop": c["hop"]})
            if doc_id not in by_doc:
                by_doc[doc_id] = {"doc_id": doc_id, "score": c["jev_score"], "sections": []}
                documents.append(by_doc[doc_id])
            if section and section not in by_doc[doc_id]["sections"]:
                by_doc[doc_id]["sections"].append(section)
        return {"sections": sections, "documents": documents, "elapsed_ms": result["elapsed_ms"],
                "judgments": result["jev_usage"]["judgments"], "trace": [
                    {k: t.get(k) for k in ("stage", "hop", "count", "terms")} for t in result["trace"]]}


class LexicalScorer:
    """No model (tests, and a machine without the model yet): a candidate's share of the question's words."""

    def __init__(self, sag2_module):
        self.sag2 = sag2_module

    async def score(self, query: str, candidates: list[dict], evidence: list[dict], **_: Any):
        words = set(self.sag2.tokenize(query))
        scores = [len(words & set(self.sag2.tokenize(c["title"] + " " + c["content"]))) / max(1, len(words)) for c in candidates]
        return [dict(c, jev_score=s, jev_model="lexical") for c, s in zip(candidates, scores)], {
            "requests": 0, "judgments": len(candidates), "input_tokens": 0, "output_tokens": 0, "batches": []}


class LocalSag2Scorer:
    """Upstream's local SAG2 protocol (`local_reranker.LocalScorer`, protocol "sag2") without the replay journal."""

    def __init__(self, sag2_module, engine):
        self.sag2, self.engine = sag2_module, engine

    # PATCH: upstream refuses a prompt over the model context; PKM passages can be long, so the evidence passages in the
    # shared state are cut (2,000 then 600 characters) instead of failing the search. Counted in `state_cuts`.
    EVIDENCE_CUTS = (None, 2000, 600)

    async def score(self, query: str, candidates: list[dict], evidence: list[dict], **_: Any):
        for cut in self.EVIDENCE_CUTS:
            try:
                return await self._score(query, candidates, evidence, cut)
            except ValueError as error:
                if "exceeds the model context" not in str(error) or cut == self.EVIDENCE_CUTS[-1]:
                    raise
                self.state_cuts = getattr(self, "state_cuts", 0) + 1

    async def _score(self, query: str, candidates: list[dict], evidence: list[dict], cut: int | None):
        state: dict[str, Any] = {
            "original_question": query,
            "previously_retrieved_evidence": [
                {"title": c["title"], "passage": c["content"] if cut is None else c["content"][:cut],
                 **({"previous_jev_score": c["previous_jev_score"]} if "previous_jev_score" in c else {})}
                for c in evidence
            ],
        }
        if any("previous_jev_score" in c for c in evidence):
            state["evidence_score_note"] = self.sag2.EVIDENCE_SCORE_NOTE
        documents = [c["title"] + "\n" + c["content"] for c in candidates]
        response = await asyncio.to_thread(self.engine.rank, self.sag2.compact_json(state), documents, self.sag2.CRITERION)
        scores = {r["index"]: float(r["relevance_score"]) for r in response["results"]}
        if set(scores) != set(range(len(candidates))):
            raise ValueError("local reranker result indices do not match the candidates")
        usage = {"requests": 1, "judgments": len(candidates), **response["usage"]}
        return [dict(c, jev_score=scores[i], jev_model=response["model"]) for i, c in enumerate(candidates)], {
            **usage, "batches": [{"model": response["model"], "candidate_count": len(candidates), **response["usage"]}]}


def make_reranker(local_reranker, path: str, *, device: str = "cuda", batch_size: int = 8, prefix_cache: bool = True):
    """Upstream ``LocalReranker`` for Qwen3-Reranker; with ``prefix_cache`` its ``rank`` is the cached-prefix patch."""
    engine = local_reranker.LocalReranker(Path(path), "qwen", "torch", device, batch_size)
    if prefix_cache:
        engine.rank = _prefix_cached_rank.__get__(engine)
    return engine


MAX_CANDIDATE_TOKENS = 4096
BATCH_TOKENS = 24_576


def _prefix_cached_rank(self, query: str, documents: list[str], instruction: str) -> dict:
    """PATCH of upstream ``LocalReranker.rank`` (Qwen branch): identical prompt, the shared part encoded once.

    Upstream prompt per document: prefix + "<Instruct>: {instruction}\\n<Query>: {query}\\n<Document>: {doc}" + suffix.
    Everything before ``{doc}`` is the same for all documents, so it runs once and its key/value cache is reused.
    """
    import copy

    torch = self.torch
    tok = self.tokenizer
    shared = self.prefix + tok.encode(f"<Instruct>: {instruction}\n<Query>: {query}\n<Document>: ", add_special_tokens=False)
    limit = self.engine.config.max_position_embeddings
    if len(shared) + len(self.suffix) + 512 > limit:
        raise ValueError("Qwen prompt exceeds the model context; source was not truncated")
    # PATCH: a candidate longer than the context (PKM chunks of code or data without sentence breaks can be huge) is cut
    # to fit (at most MAX_CANDIDATE_TOKENS), where upstream would fail the whole search. Counted in `doc_cuts`.
    # Upstream chunks target 2,200 characters (well under 1,000 tokens); a chunk over MAX_CANDIDATE_TOKENS is code or data
    # without sentence breaks, and scoring it whole would need tens of GB of attention memory.
    room = min(limit - len(shared) - len(self.suffix), MAX_CANDIDATE_TOKENS)
    docs = []
    for d in documents:
        ids = tok.encode(d, add_special_tokens=False)
        if len(ids) > room:
            ids = ids[:room]
            self.doc_cuts = getattr(self, "doc_cuts", 0) + 1
        docs.append(ids + self.suffix)
    pad = tok.pad_token_id if tok.pad_token_id is not None else 0
    head = self.engine.lm_head.weight[[self.no_id, self.yes_id]]
    rows: list[dict] = []
    with torch.inference_mode():
        cache = self.engine.model(input_ids=torch.tensor([shared], device=self.device), use_cache=True).past_key_values
        order = sorted(range(len(docs)), key=lambda i: len(docs[i]))
        # Batches bounded by tokens as well as rows: each row attends over the shared prefix plus its own tokens.
        batches, current = [], []
        for i in order:
            count = len(current) + 1
            if current and (count > self.batch_size or count * (len(shared) + len(docs[i])) > BATCH_TOKENS):
                batches.append(current)
                current = []
            current.append(i)
        if current:
            batches.append(current)
        for idx in batches:
            batch = [docs[i] for i in idx]
            width = max(map(len, batch))
            ids = torch.full((len(batch), width), pad, dtype=torch.long, device=self.device)
            mask = torch.zeros((len(batch), len(shared) + width), dtype=torch.long, device=self.device)
            mask[:, : len(shared)] = 1
            for r, row in enumerate(batch):
                ids[r, : len(row)] = torch.tensor(row, device=self.device)
                mask[r, len(shared) : len(shared) + len(row)] = 1
            positions = torch.arange(len(shared), len(shared) + width, device=self.device).expand(len(batch), -1)
            c = copy.deepcopy(cache)
            c.batch_repeat_interleave(len(batch))
            hidden = self.engine.model(input_ids=ids, attention_mask=mask, position_ids=positions,
                                       past_key_values=c, use_cache=True).last_hidden_state
            last = torch.tensor([len(r) - 1 for r in batch], device=self.device)
            logits = (hidden[torch.arange(len(batch), device=self.device), last] @ head.T).float()
            for i, s in zip(idx, torch.softmax(logits, dim=-1)[:, 1].cpu().tolist()):
                rows.append({"index": i, "relevance_score": s})
    rows.sort(key=lambda r: r["index"])
    return {"model": f"local/{self.model}/{self.backend}+prefix-cache", "results": rows,
            "usage": {"input_tokens": len(shared) + sum(map(len, docs)), "output_tokens": 0}}
