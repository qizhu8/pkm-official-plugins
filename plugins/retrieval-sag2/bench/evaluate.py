"""Metrics for PKM retrieval runs, with paired bootstrap confidence intervals.

Run file: either ``{qid: [L1 ids ranked]}`` or ``{"meta": {...}, "results": {qid: {"l1": [...], "l2": [...], "ms": float}}}``.
Gold file: ``[{id, query, language, slice, relevant: [L1 ids]}]`` (datasets.py).

  python evaluate.py --gold gold-v3.json --run runs/a.json [--run runs/b.json ...] [--control runs/a.json] [--json out]

Metrics per run (mean over queries; L1 = documents): R@1/5/10 (fraction of relevant found), MRR@10, nDCG@10 (binary),
AE@10 (all relevant in the top 10), Hit@5; L2 Hit@5 (a top-5 section belongs to a relevant document) when the run has
sections; p50/p95 ms. Slices: language/slice field (en, zh, cross) and multi-evidence (>= 2 relevant).
Paired bootstrap (10,000 resamples of queries, seed 0) of the difference to ``--control``: 95% CI and P(diff <= 0).
"""

import argparse
import json
import math
import random
from statistics import median

KS = (1, 5, 10)


def load_run(path):
    data = json.load(open(path))
    if "results" in data and isinstance(data["results"], dict):
        return data.get("meta", {}), {q: (r if isinstance(r, dict) else {"l1": r}) for q, r in data["results"].items()}
    return {}, {q: {"l1": r} for q, r in data.items()}


def dedupe(ids):
    return list(dict.fromkeys(ids))


def per_query(ranked, relevant, sections=None):
    ranked = dedupe(ranked)[:10]
    rel = set(relevant)
    m = {f"R@{k}": len(rel & set(ranked[:k])) / len(rel) for k in KS}
    m["Hit@5"] = float(bool(rel & set(ranked[:5])))
    m["AE@10"] = float(rel <= set(ranked))
    m["MRR@10"] = next((1 / (i + 1) for i, d in enumerate(ranked) if d in rel), 0.0)
    dcg = sum(1 / math.log2(i + 2) for i, d in enumerate(ranked) if d in rel)
    m["nDCG@10"] = dcg / sum(1 / math.log2(i + 2) for i in range(min(len(rel), 10)))
    if sections is not None:
        m["L2 Hit@5"] = float(any(s.split("#", 1)[0] in rel for s in sections[:5]))
    return m


def quantile(values, q):
    v = sorted(values)
    if not v:
        return None
    i = min(len(v) - 1, max(0, math.ceil(q * len(v)) - 1))
    return v[i]


def evaluate(gold, results):
    rows = {}
    for g in gold:
        r = results.get(g["id"])
        if r is None:
            continue
        rows[g["id"]] = per_query(r.get("l1", []), g["relevant"], r.get("l2"))
    return rows


def summarize(gold, rows, results):
    def mean(keys, metric):
        vals = [rows[k][metric] for k in keys if metric in rows[k]]
        return round(sum(vals) / len(vals), 4) if vals else None

    metrics = sorted({m for r in rows.values() for m in r}, key=lambda m: (m.startswith("L2"), m))
    groups = {"all": [g["id"] for g in gold if g["id"] in rows]}
    for g in gold:
        if g["id"] in rows:
            groups.setdefault(f"slice:{g['slice']}", []).append(g["id"])
            if len(g["relevant"]) >= 2:
                groups.setdefault("multi-evidence", []).append(g["id"])
    ms = [results[q]["ms"] for q in groups["all"] if "ms" in results[q]]
    return {
        "n": len(groups["all"]),
        "missing": [g["id"] for g in gold if g["id"] not in rows],
        "groups": {name: {"n": len(keys), **{m: mean(keys, m) for m in metrics}} for name, keys in groups.items()},
        "latency_ms": {"p50": round(median(ms), 1) if ms else None, "p95": round(quantile(ms, 0.95), 1) if ms else None},
    }


def bootstrap(a_rows, b_rows, metric, n=10000, seed=0):
    keys = sorted(set(a_rows) & set(b_rows))
    diffs = [a_rows[k][metric] - b_rows[k][metric] for k in keys]
    if not diffs:
        return None
    rng = random.Random(seed)
    samples = sorted(sum(diffs[rng.randrange(len(diffs))] for _ in diffs) / len(diffs) for _ in range(n))
    return {"diff": round(sum(diffs) / len(diffs), 4), "ci95": [round(samples[int(0.025 * n)], 4), round(samples[int(0.975 * n) - 1], 4)],
            "p_le_0": round(sum(s <= 0 for s in samples) / n, 4), "n": len(diffs),
            "wins": sum(d > 0 for d in diffs), "losses": sum(d < 0 for d in diffs)}


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--gold", required=True)
    p.add_argument("--run", action="append", required=True)
    p.add_argument("--control")
    p.add_argument("--metrics", default="nDCG@10,R@10,MRR@10,AE@10")
    p.add_argument("--json")
    a = p.parse_args()
    gold = json.load(open(a.gold))
    control_rows = None
    if a.control:
        _, cres = load_run(a.control)
        control_rows = evaluate(gold, cres)
    out = {}
    for path in a.run:
        meta, res = load_run(path)
        rows = evaluate(gold, res)
        s = summarize(gold, rows, res)
        s["meta"] = meta
        if control_rows is not None and path != a.control:
            s["vs_control"] = {m: bootstrap(rows, control_rows, m) for m in a.metrics.split(",")}
        out[path] = s
        g = s["groups"]["all"]
        print(f"{meta.get('system', path):40s} n={s['n']:3d} " + " ".join(f"{m}={g.get(m)}" for m in a.metrics.split(","))
              + f" p50={s['latency_ms']['p50']}ms" + (f"  Δ{a.metrics.split(',')[0]} {s['vs_control'][a.metrics.split(',')[0]]}" if "vs_control" in s else ""))
    if a.json:
        json.dump(out, open(a.json, "w"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
