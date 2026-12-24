"""RRF (k=60) of two runs, like the Router does when GraphRAG is turned on next to hybrid search.
usage: fuse.py <a.json> <b.json> <out.json> <system>"""
import json, sys
def load(p):
    d = json.load(open(p)); r = d["results"] if "results" in d else d
    return {q: (v["l1"] if isinstance(v, dict) else v) for q, v in r.items()}, {q: (v.get("ms", 0) if isinstance(v, dict) else 0) for q, v in r.items()}
a, ams = load(sys.argv[1]); b, bms = load(sys.argv[2])
out = {}
for q in a:
    s = {}
    for lst in (a[q], b.get(q, [])):
        for i, d in enumerate(lst[:100]):
            s[d] = s.get(d, 0) + 1 / (60 + i + 1)
    out[q] = {"l1": [d for d, _ in sorted(s.items(), key=lambda x: -x[1])][:50], "ms": max(ams.get(q, 0), bms.get(q, 0))}
json.dump({"meta": {"system": sys.argv[4], "fusion": "RRF k60"}, "results": out}, open(sys.argv[3], "w"), ensure_ascii=False)
