"""LLM / embedding usage of one GraphRAG run, from upstream's own cache (every model answer with its usage).
usage: tokens.py <run-root>..."""
import json, sqlite3, sys, collections
for root in sys.argv[1:]:
    db = sqlite3.connect(f"{root}/cache/cache.db")
    agg = collections.defaultdict(lambda: collections.Counter())
    for ns, v in db.execute("select namespace, value_json from cache_entries"):
        r = json.loads(v).get("result", {}).get("response", {}) or {}
        u = r.get("usage") or {}
        a = agg[ns]
        a["calls"] += 1
        a["prompt"] += u.get("prompt_tokens") or 0
        a["completion"] += u.get("completion_tokens") or 0
        for c in r.get("choices") or []:
            if c.get("finish_reason") == "length":
                a["truncated"] += 1
    tot = collections.Counter()
    for ns, a in sorted(agg.items()):
        tot.update(a)
        print(f"{root:28s} {ns:22s} calls={a['calls']:6d} prompt={a['prompt']:9d} completion={a['completion']:9d} truncated={a['truncated']}")
    print(f"{root:28s} {'TOTAL':22s} calls={tot['calls']:6d} prompt={tot['prompt']:9d} completion={tot['completion']:9d} truncated={tot['truncated']}")
