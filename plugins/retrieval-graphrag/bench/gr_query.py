"""Query a GraphRAG index with the upstream engines and map results to PKM document ids.

usage:
  gr_query.py retrieve <root> <queries.json> <out-run.json> [--mode local|basic] [--system name]
      Context-only retrieval (no answer generation): the upstream context builder ranks text units / entities;
      we map them to PKM L1 ids. Output = sag2-5126 evaluate.py run format.
  gr_query.py answer <root> <questions.json> <out.json> [--modes local,global,drift,basic]
      Full upstream answers (LLM) for the sanity / global-question set; records answer, latency, cited docs.
"""
import asyncio, json, sys, time
from pathlib import Path

import pandas as pd
import graphrag.api as api
from graphrag.cli.query import _resolve_output_files
from graphrag.config.load_config import load_config
from graphrag.config.embeddings import entity_description_embedding, text_unit_text_embedding
from graphrag.query.factory import get_local_search_engine, get_basic_search_engine
from graphrag.query.indexer_adapters import (read_indexer_entities, read_indexer_relationships,
                                             read_indexer_reports, read_indexer_text_units)
from graphrag.utils.api import get_embedding_store

LEVEL = 2


def load(root):
    config = load_config(root_dir=Path(root))
    d = _resolve_output_files(config=config, output_list=["entities", "communities", "community_reports",
                                                          "text_units", "relationships"], optional_list=[])
    return config, d


def tu_maps(d):
    tu = d["text_units"]
    by_id = dict(zip(tu["id"], tu["document_id"]))
    by_hr = dict(zip(tu["human_readable_id"].astype(str), tu["document_id"]))
    return by_id, by_hr


def dedupe(xs):
    seen, out = set(), []
    for x in xs:
        if x and x not in seen:
            seen.add(x); out.append(x)
    return out


def docs_from_context(records, d, by_id, by_hr):
    """Ranked PKM ids: cited sources first (upstream order), then text units of the selected entities."""
    ranked = []
    src = records.get("sources")
    if src is not None and len(src):
        for i in src["id"].astype(str):
            ranked.append(by_hr.get(i) or by_id.get(i))
    ents = records.get("entities")
    if ents is not None and len(ents):
        e = d["entities"]
        e_by_hr = dict(zip(e["human_readable_id"].astype(str), e["text_unit_ids"]))
        for i in ents["id"].astype(str):
            for t in (e_by_hr.get(i) if e_by_hr.get(i) is not None else []):
                ranked.append(by_id.get(t))
    return dedupe(ranked)


def basic_ranked(eng, query, k, tu_doc):
    """Upstream basic search ranks text units by similarity but its context keeps corpus order (fine for the LLM's
    answer, not for a ranking): rank by the vector store's own order instead."""
    cb = eng.context_builder
    hits = cb.text_unit_embeddings.similarity_search_by_text(
        text=query, text_embedder=lambda t: cb.text_embedder.embedding(input=[t]).first_embedding, k=k)
    return [tu_doc.get(h.document.id) for h in hits]


def engines(config, d):
    ents = read_indexer_entities(d["entities"], d["communities"], LEVEL)
    local = get_local_search_engine(
        config=config, reports=read_indexer_reports(d["community_reports"], d["communities"], LEVEL),
        text_units=read_indexer_text_units(d["text_units"]), entities=ents,
        relationships=read_indexer_relationships(d["relationships"]), covariates={"claims": []},
        description_embedding_store=get_embedding_store(config=config.vector_store, embedding_name=entity_description_embedding),
        response_type="multiple paragraphs")
    basic = get_basic_search_engine(
        config=config, text_units=read_indexer_text_units(d["text_units"]),
        text_unit_embeddings=get_embedding_store(config=config.vector_store, embedding_name=text_unit_text_embedding),
        response_type="multiple paragraphs")
    return local, basic


def retrieve(root, qfile, out, mode="local", system=None):
    config, d = load(root)
    by_id, by_hr = tu_maps(d)
    local, basic = engines(config, d)
    eng = local if mode == "local" else basic
    results = {}
    for q in json.load(open(qfile)):
        t = time.perf_counter()
        if mode == "basic":
            l1 = dedupe(basic_ranked(eng, q["query"], 50, by_id))
        else:
            ctx = eng.context_builder.build_context(query=q["query"], **eng.context_builder_params)
            l1 = docs_from_context(ctx.context_records, d, by_id, by_hr)
        ms = (time.perf_counter() - t) * 1000
        results[q["id"]] = {"l1": l1[:50], "ms": ms}
    meta = {"system": system or f"graphrag-{mode}", "root": str(root), "mode": mode, "community_level": LEVEL}
    json.dump({"meta": meta, "results": results}, open(out, "w"), ensure_ascii=False, indent=1)
    ms = sorted(r["ms"] for r in results.values())
    print(json.dumps({"queries": len(ms), "p50_ms": ms[len(ms) // 2], "p95_ms": ms[int(len(ms) * 0.95) - 1]}))


async def answer_one(config, d, mode, query):
    kw = dict(config=config, entities=d["entities"], communities=d["communities"],
              community_reports=d["community_reports"], response_type="multiple paragraphs", query=query)
    if mode == "global":
        return await api.global_search(community_level=LEVEL, dynamic_community_selection=False, **kw)
    if mode == "local":
        return await api.local_search(text_units=d["text_units"], relationships=d["relationships"], covariates=None,
                                      community_level=LEVEL, **kw)
    if mode == "drift":
        return await api.drift_search(text_units=d["text_units"], relationships=d["relationships"],
                                      community_level=LEVEL, **kw)
    return await api.basic_search(config=config, text_units=d["text_units"], response_type="multiple paragraphs",
                                  query=query)


def answer(root, qfile, out, modes):
    config, d = load(root)
    by_id, by_hr = tu_maps(d)
    rows = []
    for q in json.load(open(qfile)):
        for mode in modes:
            t = time.perf_counter()
            try:
                resp, ctx = asyncio.run(answer_one(config, d, mode, q["query"]))
                err = None
            except Exception as e:  # record and continue: one failing mode must not hide the others
                resp, ctx, err = "", {}, f"{type(e).__name__}: {e}"
            ms = (time.perf_counter() - t) * 1000
            docs = docs_from_context(ctx, d, by_id, by_hr) if isinstance(ctx, dict) else []
            reports = []
            if isinstance(ctx, dict) and ctx.get("reports") is not None and len(ctx["reports"]):
                reports = ctx["reports"]["title"].astype(str).tolist()[:10]
            rows.append({"id": q["id"], "mode": mode, "query": q["query"], "ms": ms, "error": err,
                         "answer": resp if isinstance(resp, str) else json.dumps(resp, ensure_ascii=False),
                         "docs": docs[:15], "reports": reports})
            print(q["id"], mode, round(ms), "ms", err or "", flush=True)
            json.dump(rows, open(out, "w"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    a = sys.argv[1:]
    opt = lambda k, dv=None: a[a.index(k) + 1] if k in a else dv
    if a[0] == "retrieve":
        retrieve(a[1], a[2], a[3], opt("--mode", "local"), opt("--system"))
    else:
        answer(a[1], a[2], a[3], opt("--modes", "local,global,drift,basic").split(","))
