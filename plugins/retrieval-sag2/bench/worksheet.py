"""Draft a 150-300 query gold-set WORKSHEET for the user to judge (queries proposed; relevance left to the user).

  python worksheet.py --corpus corpus.json --gold gold-v3.json --usage usage-weak-v1.json --usage-log skill-usage.jsonl \
      --llm http://127.0.0.1:18126/v1 --model qwen3-14b --n 200 --out worksheet-draft.jsonl

Query sources, each row says which:
* ``human-gold-v3``   the 18 existing human queries (their labels stay theirs);
* ``real-usage-log``  real task texts from ``_feedback/skill-usage.jsonl`` (the reported used Skills are kept only as a
                      hint, ``weak_hint``; they are not judgments);
* ``llm-draft``       questions a LOCAL model (no text leaves the machine) drafted from one real section (or two linked
                      documents for multi-hop), stratified by area x language x type. Only the question is drafted:
                      the source documents are provenance, NOT relevance labels — the user judges the pooled candidates.

Types: paraphrase (own words), cross-language (asked in the other language), identifier (names an exact identifier
from the text), multi-hop (needs two linked documents), no-answer (topic the user may not have written about; the
user confirms). The user edits / rejects queries and judges candidates in labeler.py.
"""

import argparse
import json
import random
import re
import time
import urllib.request
from urllib.parse import unquote
from collections import Counter
from pathlib import Path

CJK = re.compile(r"[\u3400-\u9fff]")
WIKILINK = re.compile(r"\[\[([^\]|#]+)")
MDLINK = re.compile(r"\]\(((?:pkm://|\.\.?/)[^)#\s]+\.md)")
IDENT = re.compile(r"(?<![\w/])(?:[A-Za-z_][\w]*(?:[._/-][\w]+)+|[A-Z]{2,}[-_]?\d+[\w-]*|[a-z]+[A-Z]\w+)(?![\w/])")
AREAS = {"skill": 0.30, "note": 0.30, "research": 0.25, "script": 0.15}
TYPES = {"paraphrase": 0.35, "cross-language": 0.25, "identifier": 0.12, "multi-hop": 0.20, "no-answer": 0.08}


def language(text):
    return "zh" if len(CJK.findall(text)) >= 0.2 * max(1, len(re.findall(r"[A-Za-z]", text))) else "en"


def parse_query(text):
    text = re.sub(r"<think>.*?</think>", "", text or "", flags=re.S).strip()
    m = re.search(r"\{.*\}", text, re.S)
    try:
        return json.loads(m[0])["query"].strip() if m else None
    except (ValueError, KeyError, TypeError, AttributeError):
        return None


def generate_http(llm, model, prompts, workers=4):
    """An OpenAI-compatible endpoint on this computer (e.g. a local vLLM)."""
    from concurrent.futures import ThreadPoolExecutor

    def one(prompt):
        body = json.dumps({"model": model, "messages": [{"role": "user", "content": prompt}],
                           "max_tokens": 200, "temperature": 0.7}).encode()
        for attempt in range(3):
            try:
                req = urllib.request.Request(f"{llm}/chat/completions", body, {"Content-Type": "application/json"})
                with urllib.request.urlopen(req, timeout=300) as r:
                    return json.loads(r.read())["choices"][0]["message"]["content"]
            except OSError:
                time.sleep(10)
        return None

    with ThreadPoolExecutor(workers) as pool:
        return list(pool.map(one, prompts))


def generate_local(path, prompts, device="cuda:0", batch=16):
    """A local instruct model with transformers (weights from disk only)."""
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    tok = AutoTokenizer.from_pretrained(path, local_files_only=True, padding_side="left")
    model = AutoModelForCausalLM.from_pretrained(path, local_files_only=True, dtype=torch.bfloat16).to(device).eval()
    out = []
    for i in range(0, len(prompts), batch):
        texts = [tok.apply_chat_template([{"role": "user", "content": p}], tokenize=False, add_generation_prompt=True)
                 for p in prompts[i:i + batch]]
        x = tok(texts, return_tensors="pt", padding=True).to(device)
        with torch.inference_mode():
            y = model.generate(**x, max_new_tokens=120, do_sample=True, temperature=0.7, top_p=0.9)
        out += tok.batch_decode(y[:, x["input_ids"].shape[1]:], skip_special_tokens=True)
    return out


LANG = {"zh": "Simplified Chinese", "en": "English"}
RULES = ("Write ONE realistic question or task request that the owner of this personal knowledge base might type into "
         "its search box, which the text below helps with. Do not answer it. Do not mention 'the text', 'this note' or "
         "'the document'. {extra} Write it in {lang}. Reply only with JSON: {{\"query\": \"...\"}}")


def section_text(doc, rng, minimum=300):
    secs = [s for s in doc["sections"] if s["end"] - s["start"] >= minimum] or doc["sections"]
    if not secs:
        return doc["body"][:1500]
    s = rng.choice(secs)
    return (s["scope"] + "\n" + doc["body"][s["start"]:s["end"]])[:1500]


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--corpus", required=True)
    p.add_argument("--gold", required=True)
    p.add_argument("--usage", required=True)
    p.add_argument("--usage-log", required=True)
    p.add_argument("--llm", default="http://127.0.0.1:18126/v1")
    p.add_argument("--model", default="qwen3-14b")
    p.add_argument("--local-model", help="a local instruct model folder (transformers); else --llm")
    p.add_argument("--device", default="cuda:0")
    p.add_argument("--n", type=int, default=200)
    p.add_argument("--seed", type=int, default=5126)
    p.add_argument("--out", required=True)
    a = p.parse_args()
    rng = random.Random(a.seed)
    docs = [d for d in json.load(open(a.corpus))["documents"] if len(d["body"]) >= 300 and "/Archive/" not in d["skill_id"]]
    by_title = {d["title"].lower(): d for d in docs}
    by_area = {k: [d for d in docs if d["content_type"] == k] for k in AREAS}
    rows = []
    for g in json.load(open(a.gold)):
        rows.append({"id": f"gold-{g['id']}", "query": g["query"], "source": "human-gold-v3", "type": "existing",
                     "language": g["language"], "area": "skill", "existing_labels": g["relevant"]})
    for u in json.load(open(a.usage)):
        rows.append({"id": u["id"], "query": u["query"], "source": "real-usage-log", "type": "real-task",
                     "language": u["language"], "area": "mixed", "weak_hint": u["relevant"]})
    seen_tasks = {r["query"] for r in rows}
    for line in open(a.usage_log):
        r = json.loads(line)
        t = (r.get("task") or "").strip()
        if t and not r.get("used_skills") and t not in seen_tasks:
            seen_tasks.add(t)
            rows.append({"id": f"usage-{r['id'][:8]}", "query": t, "source": "real-usage-log", "type": "real-task-no-skill-used",
                         "language": language(t), "area": "mixed", "weak_hint": []})
    # Two-document questions follow the user's own links: [[wikilinks]], frontmatter `links`, Markdown links to notes.
    by_source = {d["source_id"]: d for d in docs}
    by_name = {}
    for d in docs:
        by_name.setdefault(d["skill_id"].split(":", 1)[1].rsplit("/", 1)[-1].lower(), d)
    pairs, seen_pairs = [], set()
    for d in docs:
        targets = [by_title.get(t.strip().lower()) or by_name.get(t.strip().lower()) for t in WIKILINK.findall(d["body"])]
        targets += [by_source.get(str(l.get("target", ""))) for l in d.get("links") or [] if isinstance(l, dict)]
        targets += [by_name.get(Path(unquote(t)).stem.lower()) for t in MDLINK.findall(d["body"])]
        for b in targets:
            if b and b["skill_id"] != d["skill_id"] and (d["skill_id"], b["skill_id"]) not in seen_pairs:
                seen_pairs.add((d["skill_id"], b["skill_id"]))
                pairs.append((d, b))
    rng.shuffle(pairs)
    plan = Counter()
    made, attempts, planned = 0, 0, []
    types, tw = list(TYPES), list(TYPES.values())
    areas, aw = list(AREAS), list(AREAS.values())
    while made < a.n and attempts < a.n * 3:
        attempts += 1
        kind, area = rng.choices(types, tw)[0], rng.choices(areas, aw)[0]
        if kind == "multi-hop":
            if not pairs:
                continue
            d, b = pairs.pop()
            src_lang = language(d["body"][:3000])
            lang = rng.choice(["zh", "en"])
            text = f"Document A ({d['title']}):\n{section_text(d, rng)}\n\nDocument B ({b['title']}):\n{section_text(b, rng)}"
            extra = "The question must need facts from BOTH documents A and B (a two-step question), not just one."
            prov = [d["skill_id"], b["skill_id"]]
            area = f"{d['content_type']}+{b['content_type']}"
        elif kind == "no-answer":
            d = rng.choice(by_area[area])
            src_lang = language(d["body"][:3000])
            lang = rng.choice(["zh", "en"])
            text = f"Topic area: {d['metadata'].get('category', '')} / {d['title']}"
            extra = ("Ask about a NEIGHBOURING topic in this area that a personal knowledge base about it would plausibly NOT "
                     "contain (a near-miss); the user will confirm whether anything answers it.")
            prov = [d["skill_id"]]
        else:
            d = rng.choice(by_area[area])
            src_lang = language(d["body"][:3000])
            text = section_text(d, rng)
            prov = [d["skill_id"]]
            if kind == "cross-language":
                lang = "en" if src_lang == "zh" else "zh"
                extra = "Use your own words."
            elif kind == "identifier":
                ids = [i for i in IDENT.findall(text) if len(i) >= 5]
                if not ids:
                    continue
                ident = rng.choice(ids)
                lang = rng.choice(["zh", "en"])
                extra = f"The question must contain the exact identifier `{ident}`."
            else:
                lang = src_lang
                extra = "Use your own words; avoid copying distinctive phrases from the text."
        made += 1
        planned.append((RULES.format(extra=extra, lang=LANG[lang]) + "\n\n---\n" + text,
                        {"source": "llm-draft", "type": kind, "language": lang, "source_language": src_lang, "area": area,
                         "provenance_docs": prov}))
    prompts = [p for p, _ in planned]
    outputs = (generate_local(a.local_model, prompts, a.device) if a.local_model
               else generate_http(a.llm, a.model, prompts))
    drafted_by = f"{Path(a.local_model).parent.parent.name if a.local_model else a.model} (local)"
    n = 0
    for (prompt, meta), text in zip(planned, outputs):
        q = parse_query(text)
        if not q or len(q) < 6 or q in seen_tasks:
            continue
        seen_tasks.add(q)
        n += 1
        plan[(meta["type"], meta["area"].split("+")[0], meta["language"])] += 1
        rows.append({"id": f"draft-{n:03d}", "query": q, **meta, "drafted_by": drafted_by})
    for r in rows:
        r.update({"status": "proposed", "candidates": [], "judgments": {}})
    with open(a.out, "w") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(json.dumps({"rows": len(rows), "by_source": Counter(r["source"] for r in rows),
                      "by_type": Counter(r["type"] for r in rows), "by_language": Counter(r["language"] for r in rows),
                      "planned_drafts": len(planned), "kept_drafts": n}, ensure_ascii=False))


if __name__ == "__main__":
    main()
