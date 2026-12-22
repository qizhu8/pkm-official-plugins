# Usage (offline; models from the research HF cache; never downloads):
#   node -e 'import("./data.mjs").then(...)'  → data.json (see README › Benchmark), then
#   HF_HUB_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 python research_bench.py data.json out.json
"""Same synthetic set as plugins/retrieval-dense/bench (data.json exported from data.mjs): dense L1 (document head + L2
sections, max-pool, like pkm.retrieval-dense) for E5 small / GTE, and GTE L1 + GTE cross-encoder L2 over the L1 top 20
(the research runner's _rerank_sections). Model loading follows adaptive-skill-retrieval/scripts/run_all_logical_paths.py."""
import json, os, re, sys, time
import numpy as np, torch
from sentence_transformers import SentenceTransformer
from transformers import AutoTokenizer, AutoModelForSequenceClassification
RESEARCH = os.environ.get("ADAPTIVE_SKILL_RETRIEVAL", "/data/yuwang8/SelfLearning/Research/adaptive-skill-retrieval")
sys.path[:0] = [f"{RESEARCH}/scripts", f"{RESEARCH}/src"]
from run_all_logical_paths import _restore_legacy_attention_mask, _load_reranker, E5_SNAPSHOT, GTE_SNAPSHOT, RERANKER_SNAPSHOT
torch.set_num_threads(4)
data = json.load(open(sys.argv[1]))
docs, targets = data["docs"], data["targets"]
ids = [d["skill_id"] for d in docs]
def sections(d):
    parts = re.split(r"(?m)^(?=#{1,6} )", d["body"])
    parts = [p.strip() for p in parts if p.strip()]
    return parts if len(parts) > 1 else []
heads = [f'{d["title"]}\n{d["description"]}\n{d["body"][:2000]}' for d in docs]
units, unit_doc = list(heads), list(range(len(docs)))
for i, d in enumerate(docs):
    for s in sections(d): units.append(f'{d["title"]}\n{s}'); unit_doc.append(i)
unit_doc = np.array(unit_doc)
def dense(model, qp="", dp=""):
    t0 = time.time(); U = model.encode([dp + u for u in units], normalize_embeddings=True, convert_to_numpy=True, batch_size=32); build = time.time() - t0
    def rank(q):
        v = model.encode([qp + q], normalize_embeddings=True, convert_to_numpy=True)[0]
        s = U @ v; best = np.full(len(docs), -9.0); np.maximum.at(best, unit_doc, s)
        return [ids[i] for i in np.argsort(-best)]
    return rank, build
def evaluate(rank):
    out = {}
    for qs in ["keyword", "paraphrase", "zh", "identifier"]:
        r1 = r5 = rr = 0; ms = []
        for t in targets:
            t0 = time.time(); order = rank(t[qs]); ms.append((time.time() - t0) * 1000)
            pos = order.index(t["id"]) + 1
            r1 += pos <= 1; r5 += pos <= 5; rr += 1 / pos
        n = len(targets); ms.sort()
        out[qs] = {"recall@1": round(r1 / n, 3), "recall@5": round(r5 / n, 3), "mrr": round(rr / n, 3), "p50ms": round(ms[n // 2])}
    return out
results = {}
e5 = SentenceTransformer(str(E5_SNAPSHOT), local_files_only=True, device="cpu")
rank, b = dense(e5, "query: ", "passage: "); results["e5-small dense (L1+L2 sections, max-pool)"] = {**evaluate(rank), "index_s": round(b, 1)}
gte = SentenceTransformer(str(GTE_SNAPSHOT), local_files_only=True, trust_remote_code=True, device="cpu"); _restore_legacy_attention_mask(gte)
grank, b = dense(gte); results["gte-multilingual-base dense"] = {**evaluate(grank), "index_s": round(b, 1)}
tok, rer = _load_reranker(RERANKER_SNAPSHOT, "cpu"); rer = rer.float().eval()
texts = {i: ([f'{docs[i]["title"]}\n{s}' for s in sections(docs[i])] or [heads[i]]) for i in range(len(docs))}
def rerank(q, K=20):
    cand = grank(q)[:K]; pairs, owner = [], []
    for sid in cand:
        i = ids.index(sid)
        for t in texts[i]: pairs.append([q, t]); owner.append(sid)
    with torch.inference_mode():
        x = tok(pairs, padding=True, truncation=True, max_length=512, return_tensors="pt"); x.pop("token_type_ids", None)
        scores = rer(**x, return_dict=True).logits.view(-1).float().tolist()
    best = {}
    for sid, s in zip(owner, scores): best[sid] = max(best.get(sid, -1e9), s)
    order = sorted(best, key=lambda k: -best[k])
    return order + [s for s in grank(q) if s not in best]
results["gte L1 + gte-reranker L2 (top 20)"] = evaluate(rerank)
json.dump(results, open(sys.argv[2], "w"), indent=1)
for k, v in results.items():
    print(k); [print(f"  {qs:11s} r@1 {m['recall@1']:.3f} r@5 {m['recall@5']:.3f} mrr {m['mrr']:.3f} p50 {m['p50ms']} ms") for qs, m in v.items() if isinstance(m, dict)]
