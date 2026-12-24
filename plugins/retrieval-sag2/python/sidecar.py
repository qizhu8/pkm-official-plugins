"""pkm.retrieval-sag2 helper: upstream SAG2 behind a JSON-lines protocol on stdin / stdout (started by the plugin through
PKM's ``pkm.process``, sandboxed, offline).

  python sidecar.py --upstream <checkout> --model <model folder | lexical> --device cuda|cpu --index-dir <dir>

First line out: ``{"ready": true, "versions": {...}, "device": {...}, "upstream": {...}}`` (or ``{"error": ...}``).
Requests (one JSON object per line, answered in order, each answer carries its ``id``):
  {"id", "op": "build", "documents_file", "generation"}   → {"id", "ok", "documents", "chunks", "seconds", "path"}
  {"id", "op": "open", "generation", "documents_file"}     → {"id", "ok", ...}   (reuse a built generation)
  {"id", "op": "search", "query", "seeds"?, "max_hops"?, "candidate_k"?} → {"id", "ok", "documents", "sections", "elapsed_ms", ...}
  {"id", "op": "quit"}
No request opens a network connection: no Jev client exists here and model files load with local_files_only.
"""

import argparse
import json
import os
import sys
import time
import traceback
from pathlib import Path

os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
sys.path.insert(0, str(Path(__file__).resolve().parent))

import pkm_sag2  # noqa: E402


def out(value):
    sys.stdout.write(json.dumps(value, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--upstream", required=True)
    p.add_argument("--model", required=True)
    p.add_argument("--device", default="cpu")
    p.add_argument("--index-dir", required=True)
    p.add_argument("--batch", type=int, default=8)
    a = p.parse_args()
    a.index_dir = str(Path(a.index_dir).resolve())
    Path(a.index_dir).mkdir(parents=True, exist_ok=True)
    # Upstream compiles its SQLite ranking extension on first use into XDG_CACHE_HOME: keep it in PKM's data folder.
    os.environ["XDG_CACHE_HOME"] = str(Path(a.index_dir) / "cache")
    try:
        sag2, local_reranker = pkm_sag2.load_upstream(a.upstream)
        device = {"kind": "cpu"}
        if a.model == "lexical":
            scorer, model = pkm_sag2.LexicalScorer(sag2), "lexical"
        else:
            import torch

            want = a.device
            if want in ("cuda", "gpu", "auto"):
                want = "cuda" if torch.cuda.is_available() else "cpu"
            engine = pkm_sag2.make_reranker(local_reranker, a.model, device=want, batch_size=a.batch)
            scorer, model = pkm_sag2.LocalSag2Scorer(sag2, engine), Path(a.model).name
            device = {"kind": "cuda" if want.startswith("cuda") else "cpu",
                      "name": torch.cuda.get_device_name(0) if want.startswith("cuda") else None}
        versions = {"python": sys.version.split()[0]}
        for dist in ("torch", "transformers", "jieba", "regex", "pyuca"):
            try:
                from importlib.metadata import version

                versions[dist] = version(dist)
            except Exception:
                pass
        out({"ready": True, "versions": versions, "device": device, "model": model, "upstream": pkm_sag2.UPSTREAM})
    except Exception as error:  # the plugin shows the reason
        out({"ready": False, "error": f"{type(error).__name__}: {error}"})
        return
    current = None
    for line in sys.stdin:
        if not line.strip():
            continue
        req = json.loads(line)
        rid = req.get("id")
        try:
            op = req.get("op")
            if op == "quit":
                out({"id": rid, "ok": True})
                return
            if op in ("build", "open"):
                docs = json.load(open(req["documents_file"]))
                path = Path(a.index_dir) / f"gen-{int(req['generation'])}.db"
                if op == "build" and path.exists():
                    path.unlink()
                started = time.perf_counter()
                current = pkm_sag2.PkmSag2(docs, path, checkout=a.upstream)
                out({"id": rid, "ok": True, "documents": len(docs), "chunks": current.index.total,
                     "seconds": round(time.perf_counter() - started, 3), "path": str(path)})
            elif op == "search":
                if current is None:
                    raise RuntimeError("no index is open")
                options = {k: int(req[k]) for k in ("max_hops", "candidate_k") if req.get(k) is not None}
                r = current.search(scorer, req["query"], seeds=req.get("seeds") or None, **options)
                out({"id": rid, "ok": True, **r, "state_cuts": getattr(scorer, "state_cuts", 0)})
            else:
                raise ValueError(f"unknown op {op!r}")
        except Exception as error:
            out({"id": rid, "ok": False, "error": f"{type(error).__name__}: {error}", "trace": traceback.format_exc()[-1500:]})


if __name__ == "__main__":
    main()
