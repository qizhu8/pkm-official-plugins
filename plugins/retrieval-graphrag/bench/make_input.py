"""Turn the shared PKM corpus snapshot (sag2-5126/data/corpus.json) into GraphRAG JSONL input.

usage: make_input.py <out_dir> <subset: full|pilot|strat> [seed]
Document id = PKM document id (skill_id, e.g. note:Research/foo), so GraphRAG outputs map back to PKM ids.
"""
import hashlib, json, os, random, sys

SRC = "/home/yuwang8/pkm-wt/sag2-5126/data/corpus.json"
out, subset = sys.argv[1], sys.argv[2]
seed = int(sys.argv[3]) if len(sys.argv) > 3 else 5126
raw = open(SRC, "rb").read()
docs = json.loads(raw)["documents"]
rng = random.Random(seed)
if subset == "pilot":
    by = {}
    for d in docs:
        by.setdefault(d["content_type"], []).append(d)
    pick = []
    for k, n in {"note": 20, "research": 10, "skill": 10, "script": 5}.items():
        pick += rng.sample(by[k], n)
    docs = pick
elif subset == "eval":
    # every Skill (contains all gold-v3 / usage-weak relevant documents and their natural distractors),
    # every paper record and the non-PKM research notes (for "global" theme questions)
    docs = [d for d in docs if d["content_type"] in ("skill", "research")
            or (d["skill_id"].startswith("note:Research/") and not d["skill_id"].startswith("note:Research/PKM"))]
elif subset == "strat":
    # all notes + research + skills; scripts are code/config and are sampled at 15 %
    keep = [d for d in docs if d["content_type"] != "script"]
    scripts = [d for d in docs if d["content_type"] == "script"]
    docs = keep + rng.sample(scripts, int(len(scripts) * 0.15))
os.makedirs(out, exist_ok=True)
with open(os.path.join(out, "docs.jsonl"), "w") as f:
    for d in docs:
        body = d["body"].strip()
        if not body:
            continue
        f.write(json.dumps({"id": d["skill_id"], "title": d["title"], "text": f"# {d['title']}\n\n{body}"}, ensure_ascii=False) + "\n")
print(json.dumps({"source": SRC, "source_sha256": hashlib.sha256(raw).hexdigest(), "subset": subset, "docs": len(docs),
                  "chars": sum(len(d["body"]) for d in docs)}))
