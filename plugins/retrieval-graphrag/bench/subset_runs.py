"""Restrict sag2-5126's run files to the documents GraphRAG indexed (runs/eval subset), so every system is scored on the
same corpus: a document outside the subset cannot be retrieved by GraphRAG, so it is dropped from every ranking.
usage: subset_runs.py <docs.jsonl> <out_dir> <run.json>..."""
import json, os, sys
docs = {json.loads(l)["id"] for l in open(sys.argv[1]) if l.strip()}
out = sys.argv[2]
os.makedirs(out, exist_ok=True)
for p in sys.argv[3:]:
    d = json.load(open(p))
    meta, res = (d.get("meta", {}), d["results"]) if "results" in d else ({}, {q: {"l1": r} for q, r in d.items()})
    sub = {}
    for q, r in res.items():
        r = r if isinstance(r, dict) else {"l1": r}
        x = {"l1": [i for i in r["l1"] if i in docs]}
        if "l2" in r:
            x["l2"] = [s for s in r["l2"] if s.split("#", 1)[0] in docs]
        if "ms" in r:
            x["ms"] = r["ms"]
        sub[q] = x
    meta = {**meta, "subset": os.path.basename(os.path.dirname(os.path.dirname(sys.argv[1]))), "subset_docs": len(docs)}
    json.dump({"meta": meta, "results": sub}, open(os.path.join(out, os.path.basename(p)), "w"), ensure_ascii=False)
    print(os.path.basename(p), sum(len(v["l1"]) for v in sub.values()) / max(1, len(sub)))
