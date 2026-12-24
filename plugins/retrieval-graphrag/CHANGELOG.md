# Changelog

## 0.1.0 (experimental, not published)

- First version: Microsoft GraphRAG (upstream graphrag 3.3.0, MIT) as a `pkm.retrieval.backend` (level `graphrag`), off until
  a model is chosen and in shadow once built (the Router does not use it for answers until `serving: "on"`).
- Setup: Python with graphrag 3.3.0 (pkm-graphrag), a local model server (OpenAI-compatible; network access asked through
  PKM's approvals), the first graph build with progress, the time left, Stop / Resume.
- Builds as generations (current + previous kept); checkpoint / resume through upstream's SQLite LLM cache; changes are
  batched (6 h) into one update build (extraction only for changed chunks; most community reports are rewritten because Leiden re-partitions the graph).
- Agent tool `graphrag_search` (local / global / DRIFT / basic); view Knowledge › Research › Graph (communities, entities,
  ask the graph). en + zh-hans. Preview.
