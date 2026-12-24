"""PKM adapter for Microsoft GraphRAG (pkm.retrieval-graphrag).

Runs the UPSTREAM package (``graphrag`` from PyPI, MIT, pinned in ``graphrag.lock``) and only maps PKM documents in
and PKM ids out. Nothing here re-implements GraphRAG; see NOTICE for the upstream project and the (small) deviations.

Two commands, both speaking JSON lines on stdout:

  build  --work <dir> --generation <n> --config <json>
         Index ``<work>/gen-<n>/input/docs.jsonl`` with the upstream pipeline (``graphrag.api.build_index``).
         Every LLM / embedding call goes through the upstream cache in ``<work>/cache`` (SQLite), shared by all
         generations: a build that was stopped (Pause, a restart, kill -9) and started again re-uses every answer it
         already has, and a rebuild after a few notes changed pays only for the changed chunks and communities.
         Events: {"event":"start"} {"event":"workflow","name"} {"event":"progress","workflow","done","total"}
                 {"event":"done","stats"} | {"event":"error","error"}
  serve  --work <dir> --config <json>
         Long-lived. Requests {"id", "op": "search"|"communities"|"community"|"entities"|"entity"|"reload", ...};
         replies {"id", ...} in order. First line {"ready": true, "versions": {...}}.

Documents: one JSON object per line ``{"id": "<pkm skill_id>@<revision8>", "title": same, "text"}``. The id carries the
revision so a changed note is a new document for upstream's title-based change detection; results strip it again.

``PKM_GRAPHRAG_FAKE=1`` swaps upstream for a tiny deterministic stand-in (no LLM, plain Python 3.8+) with the same
outputs, cache and progress events, so the plugin's lifecycle can be tested without a GPU or the package.
"""
import argparse
import hashlib
import json
import os
import re
import socket
import sys
import threading
import time

PROTOCOL = 1
FAKE = os.environ.get("PKM_GRAPHRAG_FAKE") == "1"
OUT_LOCK = threading.Lock()


def emit(obj):
    with OUT_LOCK:
        sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
        sys.stdout.flush()


def pkm_id(doc_id):
    """``note:Research/x@1a2b3c4d`` → ``note:Research/x``."""
    s = str(doc_id or "")
    at = s.rfind("@")
    return s[:at] if at > 0 and re.fullmatch(r"[0-9a-f]{8}", s[at + 1:]) else s


def dedupe(xs):
    seen, out = set(), []
    for x in xs:
        if x and x not in seen:
            seen.add(x)
            out.append(x)
    return out


# ---- network: the sandbox has none; the kernel's egress proxy reaches exactly what the user allowed -------------
def start_egress_relay():
    """bwrap: forward a loopback port to the plugin's egress proxy socket and point HTTP(S)_PROXY at it."""
    sock_path = os.environ.get("PKM_PROXY_SOCKET")
    if not sock_path:
        return None
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.bind(("127.0.0.1", 0))
    server.listen(64)
    port = server.getsockname()[1]

    def pipe(a, b):
        try:
            while True:
                data = a.recv(65536)
                if not data:
                    break
                b.sendall(data)
        except OSError:
            pass
        finally:
            for s in (a, b):
                try:
                    s.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass

    def accept():
        while True:
            client, _ = server.accept()
            upstream = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            try:
                upstream.connect(sock_path)
            except OSError:
                client.close()
                continue
            threading.Thread(target=pipe, args=(client, upstream), daemon=True).start()
            threading.Thread(target=pipe, args=(upstream, client), daemon=True).start()

    threading.Thread(target=accept, daemon=True).start()
    proxy = "http://127.0.0.1:%d" % port
    for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
        os.environ[k] = proxy
    # The model server is usually on this computer's loopback: that, too, must go through the proxy (the sandbox has
    # its own loopback), and the relay itself is the only direct connection.
    os.environ["NO_PROXY"] = os.environ["no_proxy"] = ""
    return port


def offline_resources(work):
    """Upstream fetches a tokenizer table (tiktoken) and NLTK data on first use; PKM provides them from its folder."""
    res = os.path.join(work, "resources")
    os.environ.setdefault("TIKTOKEN_CACHE_DIR", os.path.join(res, "tiktoken"))
    os.environ.setdefault("NLTK_DATA", os.path.join(res, "nltk"))
    # LiteLLM (used by graphrag-llm) downloads a model price list from GitHub at import time unless told not to.
    os.environ["LITELLM_LOCAL_MODEL_COST_MAP"] = "True"
    os.environ.setdefault("HF_HUB_OFFLINE", "1")


# ---- upstream ---------------------------------------------------------------------------------------------------
PHASE_OF = {
    "load_input_documents": "read", "create_base_text_units": "read", "create_final_documents": "read",
    "extract_graph": "extract", "extract_graph_nlp": "extract", "extract_covariates": "extract",
    "finalize_graph": "communities", "prune_graph": "communities", "create_communities": "communities",
    "create_final_text_units": "communities",
    "create_community_reports": "reports", "create_community_reports_text": "reports",
    "generate_text_embeddings": "embed",
}


def settings_overrides(work, gen_dir, cfg, dims):
    """The upstream settings PKM changes; everything else stays upstream's default (``graphrag init``)."""
    llm, emb = cfg["llm"], cfg["embedding"]
    model = {"model_provider": "openai", "model": llm["model"], "api_base": llm["baseUrl"], "auth_method": "api_key",
             "api_key": llm.get("apiKey") or "local-only", "retry": {"type": "exponential_backoff"},
             "call_args": {"max_tokens": int(cfg.get("maxTokens", 3000)), "temperature": 0}}
    embedding = {"model_provider": "openai", "model": emb["model"], "api_base": emb["baseUrl"], "auth_method": "api_key",
                 "api_key": emb.get("apiKey") or "local-only", "retry": {"type": "exponential_backoff"}}
    return {
        "completion_models": {"default_completion_model": model},
        "embedding_models": {"default_embedding_model": embedding},
        "input": {"type": "jsonl", "id_column": "id", "title_column": "title", "text_column": "text"},
        "input_storage": {"type": "file", "base_dir": os.path.join(gen_dir, "input")},
        "output_storage": {"type": "file", "base_dir": os.path.join(gen_dir, "output")},
        "update_output_storage": {"type": "file", "base_dir": os.path.join(gen_dir, "update_output")},
        "reporting": {"type": "file", "base_dir": os.path.join(gen_dir, "logs")},
        "cache": {"type": "sqlite", "database_name": "cache.db", "storage": {"type": "file", "base_dir": os.path.join(work, "cache")}},
        "vector_store": {"type": "lancedb", "db_uri": os.path.join(gen_dir, "output", "lancedb"), "vector_size": dims},
        "concurrent_requests": int(cfg.get("concurrency", 16)),
        "extract_graph": {"entity_types": cfg.get("entityTypes") or ["person", "organization", "project", "system", "method",
                                                                    "concept", "paper", "tool", "event"]},
    }


def embedding_dims(cfg):
    import urllib.request
    emb = cfg["embedding"]
    req = urllib.request.Request(emb["baseUrl"].rstrip("/") + "/embeddings", method="POST",
                                 data=json.dumps({"model": emb["model"], "input": ["dimension probe"]}).encode(),
                                 headers={"content-type": "application/json", "authorization": "Bearer " + (emb.get("apiKey") or "local-only")})
    with urllib.request.urlopen(req, timeout=60) as r:
        return len(json.load(r)["data"][0]["embedding"])


def upstream_config(work, gen_dir, cfg):
    from pathlib import Path
    from graphrag.cli.initialize import initialize_project_at
    from graphrag.config.load_config import load_config
    if not os.path.exists(os.path.join(gen_dir, "settings.yaml")):
        initialize_project_at(Path(gen_dir), force=True, model=cfg["llm"]["model"], embedding_model=cfg["embedding"]["model"])
    dims = int(cfg.get("dimensions") or 0) or embedding_dims(cfg)
    return load_config(root_dir=Path(gen_dir), cli_overrides=settings_overrides(work, gen_dir, cfg, dims))


def versions():
    out = {"python": sys.version.split()[0], "protocol": str(PROTOCOL)}
    if FAKE:
        out["graphrag"] = "fake"
        return out
    try:
        from importlib import metadata
        for dist in ("graphrag", "graphrag-llm", "litellm", "pandas", "lancedb"):
            try:
                out[dist] = metadata.version(dist)
            except Exception:  # noqa: BLE001 - a missing optional distribution is reported as absent
                pass
    except Exception:  # noqa: BLE001
        pass
    return out


def build_upstream(work, gen_dir, cfg, method):
    import asyncio
    import graphrag.api as api
    from graphrag.callbacks.noop_workflow_callbacks import NoopWorkflowCallbacks

    config = upstream_config(work, gen_dir, cfg)

    class Events(NoopWorkflowCallbacks):
        current = None
        last = 0.0

        def workflow_start(self, name, instance):
            Events.current = name
            emit({"event": "workflow", "name": name, "phase": PHASE_OF.get(name, "other")})

        def progress(self, progress):
            now = time.time()
            done, total = progress.completed_items, progress.total_items
            if total and (now - Events.last > 0.5 or done == total):
                Events.last = now
                emit({"event": "progress", "workflow": Events.current, "phase": PHASE_OF.get(Events.current, "other"),
                      "done": done, "total": total})

    started = time.time()
    results = asyncio.run(api.build_index(config=config, method=method, callbacks=[Events()]))
    errors = [str(r.error) for r in results if r.error is not None]
    if errors:
        raise RuntimeError("; ".join(errors)[:2000])
    return {"seconds": round(time.time() - started, 1), **graph_counts(gen_dir)}


def graph_counts(gen_dir):
    import pandas as pd
    out = {}
    for name in ("documents", "text_units", "entities", "relationships", "communities", "community_reports"):
        p = os.path.join(gen_dir, "output", name + ".parquet")
        if os.path.exists(p):
            out[name] = int(len(pd.read_parquet(p, columns=["id"])))
    return out


def basic_ranked(eng, query, k, tu_doc):
    """Upstream basic search ranks text units by similarity but its context keeps corpus order (fine for the LLM's
    answer, not for a ranking): rank by the vector store's own order instead."""
    cb = eng.context_builder
    hits = cb.text_unit_embeddings.similarity_search_by_text(
        text=query, text_embedder=lambda t: cb.text_embedder.embedding(input=[t]).first_embedding, k=k)
    return [tu_doc.get(h.document.id) for h in hits]


class UpstreamIndex:
    """One generation's output with upstream's query engines; ``docs`` maps PKM ids."""

    LEVEL = 2

    def __init__(self, work, gen_dir, cfg):
        import pandas as pd
        from graphrag.config.embeddings import entity_description_embedding, text_unit_text_embedding
        from graphrag.query.factory import get_basic_search_engine, get_local_search_engine
        from graphrag.query.indexer_adapters import (read_indexer_entities, read_indexer_relationships,
                                                     read_indexer_reports, read_indexer_text_units)
        from graphrag.utils.api import get_embedding_store
        self.config = upstream_config(work, gen_dir, cfg)
        out = os.path.join(gen_dir, "output")
        self.d = {n: pd.read_parquet(os.path.join(out, n + ".parquet")) for n in
                  ("entities", "communities", "community_reports", "text_units", "relationships", "documents")}
        tu = self.d["text_units"]
        self.tu_doc = dict(zip(tu["id"], tu["document_id"]))
        self.tu_hr = dict(zip(tu["human_readable_id"].astype(str), tu["document_id"]))
        self.tu_text = dict(zip(tu["id"], tu["text"]))
        self.tu_text_hr = dict(zip(tu["human_readable_id"].astype(str), tu["text"]))
        e = self.d["entities"]
        self.ent_tus = dict(zip(e["human_readable_id"].astype(str), e["text_unit_ids"]))
        level = min(self.LEVEL, int(self.d["communities"]["level"].max()) if len(self.d["communities"]) else 0)
        ents = read_indexer_entities(e, self.d["communities"], level)
        self.local = get_local_search_engine(
            config=self.config, reports=read_indexer_reports(self.d["community_reports"], self.d["communities"], level),
            text_units=read_indexer_text_units(tu), entities=ents,
            relationships=read_indexer_relationships(self.d["relationships"]), covariates={"claims": []},
            description_embedding_store=get_embedding_store(config=self.config.vector_store, embedding_name=entity_description_embedding),
            response_type="multiple paragraphs")
        self.basic = get_basic_search_engine(
            config=self.config, text_units=read_indexer_text_units(tu),
            text_unit_embeddings=get_embedding_store(config=self.config.vector_store, embedding_name=text_unit_text_embedding),
            response_type="multiple paragraphs")
        self.level = level

    def docs_from_context(self, records):
        ranked, passages = [], {}
        src = records.get("sources") if isinstance(records, dict) else None
        if src is not None and len(src):
            for i in src["id"].astype(str):
                doc = self.tu_hr.get(i) or self.tu_doc.get(i)
                ranked.append(doc)
                passages.setdefault(pkm_id(doc), (self.tu_text_hr.get(i) or self.tu_text.get(i) or "")[:400])
        ents = records.get("entities") if isinstance(records, dict) else None
        if ents is not None and len(ents):
            for i in ents["id"].astype(str):
                for t in (self.ent_tus.get(i) if self.ent_tus.get(i) is not None else []):
                    ranked.append(self.tu_doc.get(t))
        return dedupe(pkm_id(x) for x in ranked if x), passages

    def search(self, mode, query, limit, answer):
        import asyncio
        import graphrag.api as api
        started = time.time()
        text, reports = None, []
        if not answer and mode == "basic":
            ranked = dedupe(pkm_id(x) for x in basic_ranked(self.basic, query, max(10, limit * 3), self.tu_doc) if x)
            return {"mode": mode, "ms": round((time.time() - started) * 1000, 1), "answer": None, "reports": [],
                    "documents": [{"id": d, "rank": i + 1, "passage": ""} for i, d in enumerate(ranked[:limit])]}
        if not answer and mode == "local":
            eng = self.local
            ctx = eng.context_builder.build_context(query=query, **eng.context_builder_params).context_records
        else:
            kw = dict(config=self.config, entities=self.d["entities"], communities=self.d["communities"],
                      community_reports=self.d["community_reports"], response_type="multiple paragraphs", query=query)
            if mode == "global":
                coro = api.global_search(community_level=self.level, dynamic_community_selection=False, **kw)
            elif mode == "drift":
                coro = api.drift_search(text_units=self.d["text_units"], relationships=self.d["relationships"], community_level=self.level, **kw)
            elif mode == "basic":
                coro = api.basic_search(config=self.config, text_units=self.d["text_units"], response_type="multiple paragraphs", query=query)
            else:
                coro = api.local_search(text_units=self.d["text_units"], relationships=self.d["relationships"], covariates=None,
                                        community_level=self.level, **kw)
            text, ctx = asyncio.run(coro)
            text = text if isinstance(text, str) else json.dumps(text, ensure_ascii=False)
        docs, passages = self.docs_from_context(ctx if isinstance(ctx, dict) else {})
        if isinstance(ctx, dict) and ctx.get("reports") is not None and len(ctx["reports"]):
            r = ctx["reports"]
            reports = [{"id": str(i), "title": str(t)} for i, t in zip(r["id"], r["title"])][:10]
        return {"mode": mode, "ms": round((time.time() - started) * 1000, 1), "answer": text, "reports": reports,
                "documents": [{"id": d, "rank": i + 1, "passage": passages.get(d, "")} for i, d in enumerate(docs[:limit])]}

    def communities(self, level, limit):
        r = self.d["community_reports"]
        if level is not None:
            r = r[r["level"] == int(level)]
        r = r.sort_values(["rank", "size"], ascending=False).head(limit)
        return [{"id": str(c), "level": int(lv), "title": str(t), "summary": str(s)[:600], "size": int(n), "rank": float(rk)}
                for c, lv, t, s, n, rk in zip(r["community"], r["level"], r["title"], r["summary"], r["size"], r["rank"])]

    def community(self, cid):
        r = self.d["community_reports"]
        row = r[r["community"].astype(str) == str(cid)]
        if not len(row):
            return None
        row = row.iloc[0]
        c = self.d["communities"]
        crow = c[c["community"].astype(str) == str(cid)]
        ents, docs = [], []
        if len(crow):
            ids = set(crow.iloc[0]["entity_ids"])
            e = self.d["entities"]
            e = e[e["id"].isin(ids)].sort_values("degree", ascending=False).head(40)
            ents = [{"title": str(t), "type": str(ty), "degree": int(dg)} for t, ty, dg in zip(e["title"], e["type"], e["degree"])]
            docs = dedupe(pkm_id(self.tu_doc.get(t)) for t in crow.iloc[0]["text_unit_ids"])[:40]
        return {"id": str(cid), "level": int(row["level"]), "title": str(row["title"]), "summary": str(row["summary"]),
                "report": str(row["full_content"])[:12000], "rank": float(row["rank"]), "entities": ents, "documents": docs}

    def entities(self, query, limit):
        e = self.d["entities"]
        if query:
            e = e[e["title"].str.contains(re.escape(query), case=False, na=False)]
        e = e.sort_values("degree", ascending=False).head(limit)
        return [{"title": str(t), "type": str(ty), "degree": int(dg), "description": str(ds)[:300]}
                for t, ty, dg, ds in zip(e["title"], e["type"], e["degree"], e["description"])]

    def entity(self, title):
        e = self.d["entities"]
        row = e[e["title"] == title]
        if not len(row):
            return None
        row = row.iloc[0]
        rel = self.d["relationships"]
        rel = rel[(rel["source"] == title) | (rel["target"] == title)].sort_values("weight", ascending=False).head(40)
        return {"title": title, "type": str(row["type"]), "description": str(row["description"]),
                "relationships": [{"source": str(s), "target": str(t), "description": str(d)[:300], "weight": float(w)}
                                  for s, t, d, w in zip(rel["source"], rel["target"], rel["description"], rel["weight"])],
                "documents": dedupe(pkm_id(self.tu_doc.get(t)) for t in row["text_unit_ids"])[:40]}


# ---- the deterministic stand-in (tests) --------------------------------------------------------------------------
WORD = re.compile(r"[A-Z][A-Za-z0-9_-]{2,}|[\u4e00-\u9fff]{2,4}")


def fake_chunks(text, size=400):
    return [text[i:i + size] for i in range(0, max(1, len(text)), size)] or [""]


def build_fake(work, gen_dir, cfg, method):
    """Same events and cache behaviour as upstream: one 'LLM call' per chunk, remembered in <work>/cache/fake.json."""
    started = time.time()
    delay = float(os.environ.get("PKM_GRAPHRAG_FAKE_DELAY_MS", "0")) / 1000
    fail_at = int(os.environ.get("PKM_GRAPHRAG_FAKE_FAIL_AT", "-1"))
    cache_file = os.path.join(work, "cache", "fake.json")
    os.makedirs(os.path.dirname(cache_file), exist_ok=True)
    cache = json.load(open(cache_file)) if os.path.exists(cache_file) else {}
    docs = [json.loads(line) for line in open(os.path.join(gen_dir, "input", "docs.jsonl"), encoding="utf-8") if line.strip()]
    emit({"event": "workflow", "name": "load_input_documents", "phase": "read"})
    units = [(d["id"], c) for d in docs for c in fake_chunks(d["text"])]
    emit({"event": "workflow", "name": "extract_graph", "phase": "extract"})
    entities, unit_entities, calls, cached = {}, [], 0, 0
    for i, (doc, chunk) in enumerate(units):
        key = hashlib.sha256(chunk.encode()).hexdigest()
        if key in cache:
            cached += 1
        else:
            if i == fail_at:
                raise RuntimeError("fake failure at chunk %d" % i)
            time.sleep(delay)
            cache[key] = sorted(set(WORD.findall(chunk)))[:20]
            calls += 1
            if calls % 5 == 0:
                json.dump(cache, open(cache_file + ".tmp", "w"))
                os.replace(cache_file + ".tmp", cache_file)
        names = cache[key]
        unit_entities.append(names)
        for n in names:
            entities.setdefault(n, {"title": n, "type": "CONCEPT", "docs": [], "degree": 0})
            entities[n]["docs"].append(doc)
        emit({"event": "progress", "workflow": "extract_graph", "phase": "extract", "done": i + 1, "total": len(units)})
    json.dump(cache, open(cache_file + ".tmp", "w"))
    os.replace(cache_file + ".tmp", cache_file)
    emit({"event": "workflow", "name": "create_communities", "phase": "communities"})
    edges = {}
    for names in unit_entities:
        for a in names:
            for b in names:
                if a < b:
                    edges[(a, b)] = edges.get((a, b), 0) + 1
    parent = {n: n for n in entities}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    for (a, b) in edges:
        parent[find(a)] = find(b)
        entities[a]["degree"] += 1
        entities[b]["degree"] += 1
    groups = {}
    for n in entities:
        groups.setdefault(find(n), []).append(n)
    communities = []
    emit({"event": "workflow", "name": "create_community_reports", "phase": "reports"})
    for i, (_, names) in enumerate(sorted(groups.items(), key=lambda g: -len(g[1]))):
        names.sort(key=lambda n: -entities[n]["degree"])
        docs_of = dedupe(pkm_id(d) for n in names for d in entities[n]["docs"])
        communities.append({"id": str(i), "level": 0, "title": " · ".join(names[:3]), "summary": "Community of " + ", ".join(names[:8]),
                            "size": len(names), "rank": float(len(names)), "entities": names, "documents": docs_of})
        emit({"event": "progress", "workflow": "create_community_reports", "phase": "reports", "done": i + 1, "total": len(groups)})
    emit({"event": "workflow", "name": "generate_text_embeddings", "phase": "embed"})
    index = {"documents": [{"id": d["id"], "text": d["text"]} for d in docs], "entities": entities,
             "relationships": [{"source": a, "target": b, "weight": w} for (a, b), w in edges.items()], "communities": communities}
    os.makedirs(os.path.join(gen_dir, "output"), exist_ok=True)
    json.dump(index, open(os.path.join(gen_dir, "output", "fake.json"), "w"), ensure_ascii=False)
    return {"seconds": round(time.time() - started, 1), "documents": len(docs), "text_units": len(units), "entities": len(entities),
            "relationships": len(edges), "communities": len(communities), "community_reports": len(communities),
            "llmCalls": calls, "cachedCalls": cached}


class FakeIndex:
    def __init__(self, work, gen_dir, cfg):
        self.d = json.load(open(os.path.join(gen_dir, "output", "fake.json"), encoding="utf-8"))

    def search(self, mode, query, limit, answer):
        started = time.time()
        terms = set(t.lower() for t in re.findall(r"[\w\u4e00-\u9fff]+", query))
        scored = []
        for doc in self.d["documents"]:
            words = set(w.lower() for w in re.findall(r"[\w\u4e00-\u9fff]+", doc["text"]))
            s = len(terms & words)
            if s:
                scored.append((s, doc["id"]))
        scored.sort(key=lambda x: (-x[0], x[1]))
        docs = dedupe(pkm_id(d) for _, d in scored)
        reports = [{"id": c["id"], "title": c["title"]} for c in self.d["communities"][:5]] if mode in ("global", "drift") else []
        text = ("Themes: " + "; ".join(r["title"] for r in reports)) if answer and reports else ("Answer from %d documents" % len(docs) if answer else None)
        return {"mode": mode, "ms": round((time.time() - started) * 1000, 1), "answer": text, "reports": reports,
                "documents": [{"id": d, "rank": i + 1, "passage": ""} for i, d in enumerate(docs[:limit])]}

    def communities(self, level, limit):
        return [{k: c[k] for k in ("id", "level", "title", "summary", "size", "rank")} for c in self.d["communities"][:limit]]

    def community(self, cid):
        c = next((c for c in self.d["communities"] if c["id"] == str(cid)), None)
        if not c:
            return None
        ents = [{"title": n, "type": self.d["entities"][n]["type"], "degree": self.d["entities"][n]["degree"]} for n in c["entities"][:40]]
        return {**{k: c[k] for k in ("id", "level", "title", "summary", "rank")}, "report": c["summary"], "entities": ents, "documents": c["documents"][:40]}

    def entities(self, query, limit):
        es = sorted(self.d["entities"].values(), key=lambda e: -e["degree"])
        if query:
            es = [e for e in es if query.lower() in e["title"].lower()]
        return [{"title": e["title"], "type": e["type"], "degree": e["degree"], "description": ""} for e in es[:limit]]

    def entity(self, title):
        e = self.d["entities"].get(title)
        if not e:
            return None
        rel = [r for r in self.d["relationships"] if title in (r["source"], r["target"])][:40]
        return {"title": title, "type": e["type"], "description": "", "relationships": rel, "documents": dedupe(pkm_id(d) for d in e["docs"])[:40]}


# ---- commands -----------------------------------------------------------------------------------------------------
def cmd_provision():
    """Fetch the tokenizer table upstream's chunker needs (tiktoken o200k_base, about 3.6 MB) into the plugin's folder,
    once, through the network access the user allowed; later runs are offline."""
    try:
        import tiktoken
        tiktoken.get_encoding("o200k_base")
        emit({"provisioned": ["tiktoken:o200k_base"], "folder": os.environ["TIKTOKEN_CACHE_DIR"]})
    except BaseException as e:  # noqa: BLE001
        emit({"error": "%s: %s" % (type(e).__name__, e)})
        sys.exit(1)


def cmd_build(args):
    cfg = json.loads(args.config)
    gen_dir = os.path.join(args.work, "gen-%06d" % args.generation)
    emit({"event": "start", "versions": versions(), "generation": args.generation})
    try:
        stats = (build_fake if FAKE else build_upstream)(args.work, gen_dir, cfg, args.method)
        emit({"event": "done", "stats": stats})
    except BaseException as e:  # noqa: BLE001 - reported to the plugin, which shows it as the build's problem
        emit({"event": "error", "error": "%s: %s" % (type(e).__name__, e)})
        sys.exit(1)


def cmd_serve(args):
    cfg = json.loads(args.config)
    index, gen = None, None

    def load(generation):
        nonlocal index, gen
        gen_dir = os.path.join(args.work, "gen-%06d" % generation)
        index = (FakeIndex if FAKE else UpstreamIndex)(args.work, gen_dir, cfg)
        gen = generation

    if args.generation:
        try:
            load(args.generation)
        except Exception as e:  # noqa: BLE001
            emit({"ready": False, "error": "%s: %s" % (type(e).__name__, e), "versions": versions()})
            return
    emit({"ready": True, "versions": versions(), "generation": gen})
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            req = json.loads(line)
        except ValueError:
            emit({"id": None, "error": "malformed request"})
            continue
        rid, op = req.get("id"), req.get("op")
        try:
            if op == "reload":
                load(int(req["generation"]))
                emit({"id": rid, "generation": gen})
                continue
            if index is None:
                raise RuntimeError("no generation is loaded")
            if op == "search":
                out = index.search(req.get("mode", "local"), str(req.get("query", "")), int(req.get("limit", 10)), bool(req.get("answer")))
            elif op == "communities":
                out = {"communities": index.communities(req.get("level"), int(req.get("limit", 50)))}
            elif op == "community":
                out = {"community": index.community(req.get("community"))}
            elif op == "entities":
                out = {"entities": index.entities(req.get("query"), int(req.get("limit", 50)))}
            elif op == "entity":
                out = {"entity": index.entity(req.get("title"))}
            else:
                raise ValueError("unknown op %r" % op)
            emit({"id": rid, "generation": gen, **out})
        except Exception as e:  # noqa: BLE001 - one failed request must not end the server
            emit({"id": rid, "error": "%s: %s" % (type(e).__name__, e)})


def main(argv=None):
    p = argparse.ArgumentParser(prog="pkm_graphrag")
    p.add_argument("command", choices=["build", "serve", "version", "provision"])
    p.add_argument("--work", default=".")
    p.add_argument("--generation", type=int, default=0)
    p.add_argument("--method", default="standard")
    p.add_argument("--config", default="{}")
    args = p.parse_args(argv)
    args.work = os.path.abspath(args.work)
    offline_resources(args.work)
    start_egress_relay()
    if args.command == "version":
        emit({"versions": versions()})
    elif args.command == "provision":
        cmd_provision()
    elif args.command == "build":
        cmd_build(args)
    else:
        cmd_serve(args)


if __name__ == "__main__":
    main()
