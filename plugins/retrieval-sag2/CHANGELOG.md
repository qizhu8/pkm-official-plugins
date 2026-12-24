# Changelog

## 0.1.0 (Preview)
- New: SAG2 multi-hop retrieval as a `pkm.retrieval.backend` for the Router's `multi-hop` route. Runs upstream SAG2
  (Zleap-AI/SAG-Benchmark @ bb7f827, MIT) in a sandboxed Python helper with a local Qwen3-Reranker decision model;
  returns PKM L1 document / L2 section ids. Shadow mode (the Router's default) only records what it would return.
- Setup: Python environment from a hash-pinned lock, SAG2 source + decision model downloads (sizes shown, checksums,
  resumable), GPU consent through PKM's approvals, first index. Index generations rebuild in the background on change.
