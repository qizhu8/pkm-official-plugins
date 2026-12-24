"""Candidate pooling + a small local labeling form for growing the PKM retrieval gold set.

  # 1. pool: top-k of every system run on the worksheet queries (run_bench.py --sets worksheet.json), blind-shuffled
  python labeler.py pool --worksheet worksheet-draft.jsonl --corpus corpus.json --runs runs-ws/*.json --k 5 \
      --out worksheet-pooled.jsonl
  # 2. judge in the browser (only this computer: binds 127.0.0.1); judgments go to labels.jsonl next to the worksheet
  python labeler.py serve --worksheet worksheet-pooled.jsonl --corpus corpus.json [--port 8765]
  # 3. export judged queries as a gold set (evaluate.py format; graded 2 = relevant, 1 = partly)
  python labeler.py export --worksheet worksheet-pooled.jsonl --out gold-v4.json [--min-grade 1]

Candidates are shown without the system that found them (pool membership is kept in a sidecar, *.pool.json). The
query text can be edited or rejected; a missing relevant document can be added by id. Nothing leaves the machine.
"""

import argparse
import glob
import hashlib
import html
import json
import random
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse


def read_jsonl(path):
    return [json.loads(line) for line in open(path) if line.strip()]


def labels_path(worksheet):
    return Path(worksheet).with_suffix(".labels.jsonl")


def latest_labels(worksheet):
    out = {}
    p = labels_path(worksheet)
    if p.exists():
        for row in read_jsonl(p):
            out[row["id"]] = row
    return out


def pool(a):
    rows = read_jsonl(a.worksheet)
    runs = {}
    for pattern in a.runs:
        for f in glob.glob(pattern):
            data = json.load(open(f))
            runs[data.get("meta", {}).get("system", Path(f).stem)] = data.get("results", data)
    membership = {}
    for r in rows:
        found = {}
        for system, res in runs.items():
            hit = res.get(r["id"])
            if not hit:
                continue
            ids = hit["l1"] if isinstance(hit, dict) else hit
            secs = hit.get("l2", []) if isinstance(hit, dict) else []
            for d in list(dict.fromkeys(ids))[: a.k]:
                found.setdefault(d, {"systems": [], "section": None})["systems"].append(system)
                if found[d]["section"] is None:
                    found[d]["section"] = next((s for s in secs if s.split("#", 1)[0] == d), None)
        for d in r.get("existing_labels", []) + r.get("weak_hint", []):
            found.setdefault(d, {"systems": [], "section": None})
        order = sorted(found, key=lambda d: hashlib.sha256(f"{r['id']}|{d}".encode()).hexdigest())
        r["candidates"] = [{"doc_id": d, "section_id": found[d]["section"]} for d in order]
        membership[r["id"]] = {d: found[d]["systems"] for d in order}
    with open(a.out, "w") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    json.dump({"systems": sorted(runs), "k": a.k, "membership": membership}, open(Path(a.out).with_suffix(".pool.json"), "w"),
              ensure_ascii=False)
    sizes = [len(r["candidates"]) for r in rows]
    print(json.dumps({"queries": len(rows), "systems": sorted(runs), "candidates_mean": round(sum(sizes) / max(1, len(sizes)), 1),
                      "candidates_total": sum(sizes)}))


PAGE = """<!doctype html><meta charset=utf-8><title>PKM retrieval labels</title>
<style>body{{font:14px system-ui;margin:24px;max-width:1100px}}.c{{border:1px solid #ccc;border-radius:6px;padding:8px;margin:8px 0}}
.c pre{{white-space:pre-wrap;max-height:180px;overflow:auto;background:#f6f6f6;padding:6px}}textarea{{width:100%}}
.meta{{color:#666;font-size:12px}}label{{margin-right:12px}}nav a{{margin-right:10px}}</style>{body}"""


def snippet(doc, section_id, limit=900):
    if doc is None:
        return "(document not in the corpus snapshot)"
    if section_id and "#" in section_id:
        try:
            a, b = section_id.rsplit("#", 1)[1].split("-")
            return doc["body"][int(a):int(b)][:limit]
        except ValueError:
            pass
    return ((doc.get("description") or "") + "\n" + doc["body"])[:limit]


class Handler(BaseHTTPRequestHandler):
    rows: list = []
    docs: dict = {}
    worksheet = ""

    def send(self, body, status=200, ctype="text/html; charset=utf-8"):
        data = body.encode()
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass

    def do_GET(self):
        url = urlparse(self.path)
        labels = latest_labels(self.worksheet)
        if url.path == "/":
            done = sum(1 for r in self.rows if r["id"] in labels)
            items = "".join(
                f'<li><a href="/q/{i}">{html.escape(r["id"])}</a> [{r["source"]} · {r["type"]} · {r["language"]}] '
                f'{"✔ " + labels[r["id"]]["status"] if r["id"] in labels else ""} — {html.escape(r["query"][:120])}</li>'
                for i, r in enumerate(self.rows))
            return self.send(PAGE.format(body=f"<h2>PKM retrieval worksheet — {done}/{len(self.rows)} judged</h2>"
                                              f"<p>Judge each candidate: 2 = answers / needed, 1 = partly, 0 = not relevant. "
                                              f"Edit or reject the query if it is not something you would ask.</p><ol start=0>{items}</ol>"))
        if url.path.startswith("/q/"):
            i = int(url.path[3:])
            r = self.rows[i]
            lab = labels.get(r["id"], {})
            grades = lab.get("judgments", {})
            cands = "".join(
                f'<div class=c><b>{html.escape((self.docs.get(c["doc_id"]) or {}).get("title", c["doc_id"]))}</b>'
                f'<div class=meta>{html.escape(c["doc_id"])}</div><pre>{html.escape(snippet(self.docs.get(c["doc_id"]), c.get("section_id")))}</pre>'
                + "".join(f'<label><input type=radio name="g:{html.escape(c["doc_id"])}" value={g} {"checked" if grades.get(c["doc_id"]) == g else ""}> {g}</label>' for g in (0, 1, 2))
                + "</div>" for c in r["candidates"])
            prov = r.get("provenance_docs") or []
            body = (f'<nav><a href="/">all</a>{f"<a href=/q/{i-1}>← prev</a>" if i else ""}{f"<a href=/q/{i+1}>next →</a>" if i + 1 < len(self.rows) else ""}</nav>'
                    f'<h3>{html.escape(r["id"])}</h3><div class=meta>{r["source"]} · {r["type"]} · {r["language"]} · area {r.get("area")}'
                    f'{" · drafted from " + html.escape(", ".join(prov)) + " (provenance, not a label)" if prov else ""}</div>'
                    f'<form method=post action="/q/{i}"><p><textarea name=query rows=3>{html.escape(lab.get("query", r["query"]))}</textarea></p>'
                    + "".join(f'<label><input type=radio name=status value={s} {"checked" if lab.get("status", "keep") == s else ""}> {s}</label>'
                              for s in ("keep", "edited", "reject", "no-answer"))
                    + f'{cands}<p>Missing relevant documents (ids, one per line):<textarea name=extra rows=2>{html.escape(chr(10).join(lab.get("extra", [])))}</textarea></p>'
                    f'<p>Note: <input name=note size=80 value="{html.escape(lab.get("note", ""))}"></p><button>Save</button></form>')
            return self.send(PAGE.format(body=body))
        self.send("not found", 404, "text/plain")

    def do_POST(self):
        i = int(urlparse(self.path).path[3:])
        r = self.rows[i]
        form = parse_qs(self.rfile.read(int(self.headers.get("Content-Length", 0))).decode())
        judgments = {k[2:]: int(v[0]) for k, v in form.items() if k.startswith("g:")}
        label = {"id": r["id"], "query": form.get("query", [r["query"]])[0].strip(), "status": form.get("status", ["keep"])[0],
                 "judgments": judgments, "extra": [x.strip() for x in form.get("extra", [""])[0].splitlines() if x.strip()],
                 "note": form.get("note", [""])[0], "judged_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "judge": "user"}
        with open(labels_path(self.worksheet), "a") as f:
            f.write(json.dumps(label, ensure_ascii=False) + "\n")
        self.send_response(303)
        self.send_header("Location", f"/q/{i + 1}" if i + 1 < len(self.rows) else "/")
        self.end_headers()


def serve(a):
    Handler.rows = read_jsonl(a.worksheet)
    Handler.docs = {d["skill_id"]: d for d in json.load(open(a.corpus))["documents"]}
    Handler.worksheet = a.worksheet
    server = ThreadingHTTPServer(("127.0.0.1", a.port), Handler)
    print(f"http://127.0.0.1:{a.port}/  (labels → {labels_path(a.worksheet)})", flush=True)
    server.serve_forever()


def export(a):
    rows = {r["id"]: r for r in read_jsonl(a.worksheet)}
    gold = []
    for lab in latest_labels(a.worksheet).values():
        if lab["status"] == "reject" or lab["id"] not in rows:
            continue
        r = rows[lab["id"]]
        relevant = [d for d, g in lab["judgments"].items() if g >= a.min_grade] + lab.get("extra", [])
        gold.append({"id": lab["id"], "query": lab["query"], "language": r["language"], "slice": r.get("slice") or r["language"],
                     "relevant": list(dict.fromkeys(relevant)), "grades": lab["judgments"],
                     "meta": {"source": r["source"], "type": r["type"], "area": r.get("area"), "labels": "human",
                              "no_answer": lab["status"] == "no-answer", "judged_at": lab["judged_at"]}})
    json.dump(gold, open(a.out, "w"), ensure_ascii=False, indent=1)
    print(json.dumps({"exported": len(gold), "with_relevant": sum(1 for g in gold if g["relevant"])}))


def main():
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("pool")
    s.add_argument("--worksheet", required=True)
    s.add_argument("--corpus", required=True)
    s.add_argument("--runs", nargs="+", required=True)
    s.add_argument("--k", type=int, default=5)
    s.add_argument("--out", required=True)
    s = sub.add_parser("serve")
    s.add_argument("--worksheet", required=True)
    s.add_argument("--corpus", required=True)
    s.add_argument("--port", type=int, default=8765)
    s = sub.add_parser("export")
    s.add_argument("--worksheet", required=True)
    s.add_argument("--out", required=True)
    s.add_argument("--min-grade", type=int, default=1)
    a = p.parse_args()
    {"pool": pool, "serve": serve, "export": export}[a.cmd](a)


if __name__ == "__main__":
    random.seed(0)
    main()
