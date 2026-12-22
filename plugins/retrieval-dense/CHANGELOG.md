# Changelog

## 1.1.0

- Set up after install (Plugins › Set up): choose the Python environment (or let PKM create `pkm-dense`); PKM checks that
  torch, transformers and sentence-transformers import and offers "Install missing packages" with its size; choose and download a
  model with its size (or use an installed one; every file checked), then build the index with progress and the time
  left. Nothing downloads before the click. The router lists the semantic route once the index is ready.
- Uninstall says what it would delete (model packages, index, with sizes); only ticked items are deleted.
- The consent page says what you get, what it needs and what happens next.
- Root changes outside Knowledge (build output, source checkouts) are ignored and a changed folder is rescanned alone,
  not the whole corpus; the plugin runs at background CPU priority.

## 1.0.0

- pkm.retrieval-dense 1.0.0: dense (model-based) retrieval with a local embedding model (multilingual-e5), index generations, model packages; serves the router's dense and hybrid routes. Moved out of PKM 5.1's bundle into the Retrieval models suite.
