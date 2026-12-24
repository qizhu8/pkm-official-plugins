"""Evaluation sets for the PKM retrieval comparison (frozen corpus from export_corpus.ts).

* human-gold-pkm-multilingual-v3 (18 human-written queries, Skill-level relevance; adaptive-skill-retrieval
  experiments/pkm_multilingual_cases.json). Skills moved since 2026-09 are remapped by unique file name (listed).
* usage-weak-v1: real task descriptions from the Root's ``_feedback/skill-usage.jsonl`` (written by agents at the end of
  real tasks) with the Skills they reported using as WEAK labels — what was used, not everything relevant. Read-only.
  Queries with several used Skills are the multi-evidence (all-evidence recall) slice.

Usage: python datasets.py <corpus.json> <cases.json> <skill-usage.jsonl> <out-dir>
Writes gold-v3.json, usage-weak-v1.json: [{id, query, language, slice, relevant: [L1 ids], meta}]
"""

import json
import re
import sys
from collections import Counter
from pathlib import Path

CJK = re.compile(r"[\u3400-\u9fff]")


def language(text: str) -> str:
    cjk = len(CJK.findall(text))
    letters = len(re.findall(r"[A-Za-z]", text))
    return "zh" if cjk >= 0.2 * max(1, letters) else "en"


def main(corpus_file, cases_file, usage_file, out_dir):
    docs = json.load(open(corpus_file))["documents"]
    ids = {d["skill_id"] for d in docs}
    by_name = Counter(d["skill_id"].rsplit("/", 1)[-1] for d in docs if d["content_type"] == "skill")
    name_to_id = {d["skill_id"].rsplit("/", 1)[-1]: d["skill_id"] for d in docs if d["content_type"] == "skill"}
    doc_lang = {d["skill_id"]: language(d["title"] + "\n" + d["body"][:4000]) for d in docs}
    remapped, missing = {}, Counter()

    def resolve(skill: str):
        sid = f"skill:{skill}"
        if sid in ids:
            return sid
        name = skill.rsplit("/", 1)[-1]
        if by_name.get(name) == 1:
            remapped[sid] = name_to_id[name]
            return name_to_id[name]
        missing[sid] += 1
        return None

    def slice_of(query_lang, relevant):
        langs = {doc_lang[r] for r in relevant}
        return "cross" if query_lang not in langs else query_lang

    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    gold = []
    for c in json.load(open(cases_file)):
        rel = [r for r in (resolve(s) for s in c["relevant_skill_ids"]) if r]
        lang = c["language"]
        gold.append({"id": c["case_id"], "query": c["query"], "language": lang, "slice": slice_of(lang, rel),
                     "relevant": rel, "meta": {"domain": c["domain"], "split": c["split"], "labels": "human"}})
    weak, seen = [], set()
    for line in open(usage_file):
        row = json.loads(line)
        task = (row.get("task") or "").strip()
        rel = list(dict.fromkeys(r for r in (resolve(s) for s in row.get("used_skills") or []) if r))
        if not task or not rel or task in seen:
            continue
        seen.add(task)
        lang = language(task)
        weak.append({"id": f"usage-{row['id'][:8]}", "query": task, "language": lang, "slice": slice_of(lang, rel),
                     "relevant": rel, "meta": {"created": row.get("created"), "labels": "weak-usage",
                                               "multi_evidence": len(rel) >= 2}})
    json.dump(gold, open(out / "gold-v3.json", "w"), ensure_ascii=False, indent=1)
    json.dump(weak, open(out / "usage-weak-v1.json", "w"), ensure_ascii=False, indent=1)
    report = {"gold": len(gold), "gold_slices": Counter(g["slice"] for g in gold),
              "weak": len(weak), "weak_slices": Counter(w["slice"] for w in weak),
              "weak_multi": sum(w["meta"]["multi_evidence"] for w in weak),
              "remapped": remapped, "unresolved_labels": dict(missing)}
    json.dump(report, open(out / "datasets-report.json", "w"), ensure_ascii=False, indent=1)
    print(json.dumps({k: v for k, v in report.items() if k not in ("remapped", "unresolved_labels")}, ensure_ascii=False),
          "remapped", len(remapped), "unresolved", sum(missing.values()))


if __name__ == "__main__":
    main(*sys.argv[1:5])
