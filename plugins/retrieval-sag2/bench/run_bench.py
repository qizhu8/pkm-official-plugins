"""Runs every compared system over the frozen corpus and writes one run file per system (evaluate.py format).

  python run_bench.py --corpus corpus.json --sets gold-v3.json,usage-weak-v1.json --lexical lexical.json \
      --out runs/ --systems e5-small,router-hybrid,e5-base,gte-ce,sag2-0.6b,union-0.6b [--device cuda:0]

Systems (L1 = PKM document ids, L2 = PKM section ids):
  router-lexical  pkm.retrieval-bm25 Exact + BM25 engine (export_corpus.ts lexical), as served today without a dense backend
  e5-small        pkm.retrieval-dense: multilingual-e5-small over the document head + L2 sections, max-pooled
  router-hybrid   the Router's hybrid route: RRF(k 60) of gated lexical hits (hybridLexical auto, CONFIDENT 1.5) and e5-small
  e5-base         EMBEDDING_EXPERIMENTS.md frozen control: multilingual-e5-base, full-skill-v1, 512 tokens, documents
  gte-ce          GTE multilingual L1 (documents) + GTE multilingual cross-encoder L2 over the L1 top 20 (2026-09-18 best)
  sag2-<model>    upstream SAG2 (pkm_sag2 adapter) with a local Qwen3-Reranker decision model
  union-<model>   RRF(k 60) of router-hybrid and sag2-<model> (router ∪ SAG2)
"""

import argparse
import json
import os
import sys
import time
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "python"))
HUB = Path(os.environ.get("HF_HUB_CACHE", "/data/yuwang8/.cache/hub"))
MODELS = {
    "e5-small": "models--intfloat--multilingual-e5-small",
    "e5-base": "models--intfloat--multilingual-e5-base",
    "gte": "models--Alibaba-NLP--gte-multilingual-base",
    "gte-reranker": "models--Alibaba-NLP--gte-multilingual-reranker-base",
    "0.6b": "models--Qwen--Qwen3-Reranker-0.6B",
    "4b": "models--Qwen--Qwen3-Reranker-4B",
}


def snapshot(key):
    snaps = sorted((HUB / MODELS[key] / "snapshots").iterdir())
    return snaps[-1]


def write(out, system, meta, results):
    Path(out).mkdir(parents=True, exist_ok=True)
    json.dump({"meta": {"system": system, **meta}, "results": results}, open(Path(out) / f"{system}.json", "w"), ensure_ascii=False)
    print(f"wrote {system}: {len(results)} queries", flush=True)


def vram(torch):
    return round(torch.cuda.max_memory_allocated() / 2**30, 2) if torch.cuda.is_available() else 0.0


def rrf(lists, k=60, limit=100):
    scores = {}
    for ranked in lists:
        for i, d in enumerate(dict.fromkeys(ranked)):
            scores[d] = scores.get(d, 0.0) + 1 / (k + i + 1)
    return [d for d, _ in sorted(scores.items(), key=lambda x: (-x[1], x[0]))][:limit]


def gate_lexical(ids, scores, routes, confident=1.5):
    """plugins/retrieval/src/index.ts gateLexical (mode auto)."""
    if not ids:
        return []
    top, second = scores[0], scores[1] if len(scores) > 1 else None
    sure = second is None or top >= confident * second
    return [d for d, s, r in zip(ids, scores, routes) if any(x.startswith("exact") for x in r) or (sure and s * confident >= top)]


class Dense:
    """Unit vectors over head + sections (retrieval-dense) or whole documents (control)."""

    def __init__(self, model, docs, mode, qp="", dp="", max_len=512):
        self.model, self.qp, self.docs = model, qp, docs
        model.max_seq_length = max_len
        units, owner, uid = [], [], []
        for i, d in enumerate(docs):
            if mode == "full":
                units.append(f'{d["title"]}\n{d["description"]}\n{d["body"]}'); owner.append(i); uid.append(None)
            else:
                units.append(f'{d["title"]}\n{d["description"]}\n{d["body"][:2000]}'); owner.append(i); uid.append(None)
                for s in d["sections"]:
                    units.append(f'{d["title"]}\n{s["scope"]}\n{d["body"][s["start"]:s["end"]]}'); owner.append(i); uid.append(s["id"])
        t = time.perf_counter()
        self.U = model.encode([dp + u for u in units], normalize_embeddings=True, convert_to_numpy=True, batch_size=64)
        self.build_s = time.perf_counter() - t
        self.owner, self.uid = np.array(owner), uid

    def search(self, q, limit=100):
        v = self.model.encode([self.qp + q], normalize_embeddings=True, convert_to_numpy=True)[0]
        s = self.U @ v
        best = np.full(len(self.docs), -9.0)
        np.maximum.at(best, self.owner, s)
        l1 = [self.docs[i]["skill_id"] for i in np.argsort(-best)[:limit]]
        l2 = [self.uid[i] for i in np.argsort(-s)[:200] if self.uid[i]][:limit]
        return l1, l2, s


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--corpus", required=True)
    p.add_argument("--sets", required=True)
    p.add_argument("--lexical", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--systems", default="router-lexical,e5-small,router-hybrid,e5-base,gte-ce,sag2-0.6b,union-0.6b")
    p.add_argument("--device", default="cuda:0")
    p.add_argument("--upstream", default=os.environ.get("SAG2_UPSTREAM"))
    p.add_argument("--index-dir", default=None)
    a = p.parse_args()
    import torch
    from sentence_transformers import SentenceTransformer

    torch.set_num_threads(8)
    docs = json.load(open(a.corpus))["documents"]
    queries = {}
    for f in a.sets.split(","):
        for g in json.load(open(f)):
            queries[g["id"]] = g["query"]
    systems = a.systems.split(",")
    lexical = json.load(open(a.lexical))
    runs = {}

    def load_run(name):
        if name not in runs:
            runs[name] = json.load(open(Path(a.out) / f"{name}.json"))["results"]
        return runs[name]

    if "router-lexical" in systems:
        res = {q: {"l1": r["ids"], "ms": r["ms"]} for q, r in lexical["results"].items() if q in queries}
        write(a.out, "router-lexical", {"build_ms": lexical["build_ms"], "engine": "pkm.retrieval-bm25 1.0.0 lexicalSearch"}, res)
        runs["router-lexical"] = res

    for name, key, mode, qp, dp in (("e5-small", "e5-small", "sections", "query: ", "passage: "),
                                     ("e5-base", "e5-base", "full", "query: ", "passage: ")):
        if name not in systems and not (name == "e5-small" and "router-hybrid" in systems):
            continue
        torch.cuda.reset_peak_memory_stats()
        model = SentenceTransformer(str(snapshot(key)), local_files_only=True, device=a.device)
        dense = Dense(model, docs, mode, qp, dp)
        res = {}
        for q, text in queries.items():
            t = time.perf_counter(); l1, l2, _ = dense.search(text); ms = (time.perf_counter() - t) * 1000
            res[q] = {"l1": l1, "l2": l2, "ms": ms}
        write(a.out, name, {"model": str(snapshot(key)), "mode": mode, "index_build_s": round(dense.build_s, 1), "vram_gib": vram(torch)}, res)
        runs[name] = res
        if name == "e5-small" and "router-hybrid" in systems:
            hyb = {}
            for q, text in queries.items():
                lx = lexical["results"][q]
                t = time.perf_counter()
                gated = gate_lexical(lx["ids"], lx["scores"], lx["routes"])
                l1 = rrf([gated, res[q]["l1"]])
                hyb[q] = {"l1": l1, "l2": res[q]["l2"], "ms": lx["ms"] + res[q]["ms"] + (time.perf_counter() - t) * 1000}
            write(a.out, "router-hybrid", {"fusion": "RRF k60, hybridLexical auto"}, hyb)
            runs["router-hybrid"] = hyb
        del model, dense
        torch.cuda.empty_cache()

    if "gte-ce" in systems:
        sys.path[:0] = ["/data/yuwang8/SelfLearning/Research/adaptive-skill-retrieval/scripts",
                        "/data/yuwang8/SelfLearning/Research/adaptive-skill-retrieval/src"]
        from run_all_logical_paths import _load_reranker, _restore_legacy_attention_mask

        torch.cuda.reset_peak_memory_stats()
        gte = SentenceTransformer(str(snapshot("gte")), local_files_only=True, trust_remote_code=True, device=a.device)
        _restore_legacy_attention_mask(gte)
        dense = Dense(gte, docs, "full")
        tok, ce = _load_reranker(snapshot("gte-reranker"), a.device)
        index = {d["skill_id"]: d for d in docs}
        res = {}
        for q, text in queries.items():
            t = time.perf_counter()
            l1, _, _ = dense.search(text, 20)
            pairs, owner = [], []
            for sid in l1:
                d = index[sid]
                secs = d["sections"] or [{"id": f"{sid}#0-{len(d['body'])}", "scope": "", "start": 0, "end": len(d["body"])}]
                for s in secs:
                    pairs.append([text, f'{d["title"]}\n{d["description"]}\n{d["body"][s["start"]:s["end"]]}']); owner.append((sid, s["id"]))
            scores = []
            for i in range(0, len(pairs), 32):
                x = tok(pairs[i:i + 32], padding=True, truncation=True, max_length=512, return_tensors="pt")
                x.pop("token_type_ids", None)
                with torch.inference_mode():
                    scores += ce(**x.to(a.device), return_dict=True).logits.view(-1).float().cpu().tolist()
            order = sorted(range(len(scores)), key=lambda i: -scores[i])
            l1r = list(dict.fromkeys(owner[i][0] for i in order))
            res[q] = {"l1": l1r, "l2": [owner[i][1] for i in order][:100], "ms": (time.perf_counter() - t) * 1000}
        write(a.out, "gte-ce", {"l1_model": str(snapshot("gte")), "l2_model": str(snapshot("gte-reranker")),
                                 "index_build_s": round(dense.build_s, 1), "vram_gib": vram(torch)}, res)
        del gte, ce, dense
        torch.cuda.empty_cache()

    for name in systems:
        if not name.startswith("sag2-"):
            continue
        import pkm_sag2

        size = name.split("-", 1)[1]
        torch.cuda.reset_peak_memory_stats()
        index_dir = Path(a.index_dir or a.out)
        sag = pkm_sag2.PkmSag2(docs, index_dir / "sag2-upstream.db", checkout=a.upstream, index_workers=8)
        engine = pkm_sag2.make_reranker(sag.local_reranker, str(snapshot(size)), device=a.device, batch_size=8 if size == "0.6b" else 4)
        scorer = pkm_sag2.LocalSag2Scorer(sag.sag2, engine)
        res, done = {}, Path(a.out) / f"{name}.partial.jsonl"
        if done.exists():
            for line in open(done):
                r = json.loads(line); res[r["q"]] = r["r"]
        with open(done, "a") as log:
            for q, text in queries.items():
                if q in res:
                    continue
                t = time.perf_counter()
                r = sag.search(scorer, text)
                row = {"l1": [d["doc_id"] for d in r["documents"]], "l2": [s["section_id"] for s in r["sections"] if s["section_id"]],
                       "ms": (time.perf_counter() - t) * 1000, "judgments": r["judgments"],
                       "terms": [t_["terms"] for t_ in r["trace"] if t_.get("terms")]}
                res[q] = row
                log.write(json.dumps({"q": q, "r": row}, ensure_ascii=False) + "\n"); log.flush()
                print(f"{name} {q} {row['ms']:.0f}ms", flush=True)
        write(a.out, name, {"upstream": pkm_sag2.UPSTREAM, "decision_model": str(snapshot(size)), "patch": "prefix-cache",
                            "index_build_s": round(sag.build_seconds, 1), "vram_gib": vram(torch)}, res)
        runs[name] = res
        del engine, scorer, sag
        torch.cuda.empty_cache()

    for name in systems:
        if name.startswith("union-"):
            base, sag = load_run("router-hybrid"), load_run("sag2-" + name.split("-", 1)[1])
            res = {q: {"l1": rrf([base[q]["l1"], sag[q]["l1"]]), "l2": sag[q].get("l2", []),
                       "ms": max(base[q]["ms"], sag[q]["ms"])} for q in queries if q in base and q in sag}
            write(a.out, name, {"fusion": "RRF k60 of router-hybrid and " + "sag2-" + name.split("-", 1)[1]}, res)


if __name__ == "__main__":
    main()
