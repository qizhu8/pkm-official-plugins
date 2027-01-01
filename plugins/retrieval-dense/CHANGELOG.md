# Changelog

## 1.5.1

- **Models can be brought by hand** where this computer may not download them: Settings › Retrieval models says which files are missing and into which folder they
  belong (a list lies in it). What they are called does not matter; only the published file is taken.

## 1.5.0

- `near` of `pkm.retrieval.backend` (read only): how near some short texts are to a question, without an index. PKM uses it to find
  the user's Actions and Recipes when he says it in other words or another language. It never waits for the model to load.

## 1.4.0

- `alike` of `pkm.retrieval.backend` (read only): sections of different documents that mean about the same, from the index as it
  is, without the model. PKM's clean-up of Skills uses it (PKM 5.1.59).

## 1.3.4

- The UI kit of this repository's SDK (1.103); no change in behaviour.

## 1.3.3

- The same as 1.3.2, packaged anew.

## 1.3.2

- Settings › Retrieval models fits a side bar (340 px): a model's size and buttons go under its text, and the table of
  indexes scrolls in its own box instead of the whole page.

## 1.3.1

- A helper that is gone is named: "it was killed (SIGKILL) — usually because the computer ran out of memory …", "it
  exited with code 1: <its last error>", "it did not answer for 120 s while working on 32 texts, so PKM stopped it"
  (1.3.0 said "The embedding helper stopped or did not answer:" with nothing after the colon).
- A slow computer is not a dead helper: the helper reports progress after each of its batches and PKM waits as long as
  progress comes (only 120 s of silence ends it). A failed read of its output (a missed deadline on a busy computer) is
  no longer taken for its end — 1.3.0 then started a second helper next to the first, doubling the memory.
- A helper that dies mid-build is started again and the batch retried (twice); a build that still fails is tried
  again by itself after 30 s, 2 min and 10 min, each time from its checkpoint.
- Knowledge restarting while the documents are read ("plugin pkm.knowledge was stopped before replying") starts the
  read again instead of failing the build.
- Memory: batches are planned from the texts' tokens and the memory available (CPU: a quarter of MemAvailable, at most
  192 MB of activations; GPU: half its free memory), long texts in small batches, no autograd, freed memory returned
  after each request. Measured with multilingual-e5-small, 32 texts of 512 tokens: helper peak 1,217 → 1,064 MB on the
  CPU at the same speed (751 MB of it is the loaded model and PyTorch); 1,297 MB on the GPU (CUDA context). Settings ›
  Retrieval models status gives the helper's memory now and at its peak.

## 1.3.0

- Permissions through PKM's global approvals (SDK 1.91 `permissionGate` / `requestPermission`): the Python folder the
  model needs, a model download and a folder import are one normal approval with a plain title ("Dense retrieval wants
  to use the Python in ~/pkm-envs/pkm-dense") that Activity › Approvals, the VS Code notice and the attention dot show
  too. The warning in Settings › Retrieval models, the Router card and Plugins › Set up show Allow / Deny / Details
  bound to it; once allowed the index build goes on by itself, refused it stays paused with Ask again (no new approval
  on every rebuild).
- `status` adds `approval` (state `needs-permission`); the setup steps carry it (`problem.approval`), so the strip above
  the view names the step and offers Allow / Deny instead of "has a setup problem". A permission need is no longer
  reported as a failed index build, and messages no longer end in "..".
- Checkpoint / resume (断点续存): a build saves what it embedded as it goes (every 15 s and when it stops; atomic,
  checksummed chunks per model identity), so a pause, a cancel, a plugin restart (a PKM update restarts plugins), a
  crash or a reboot continue where it stopped ("Embedded 4,200 of 12,944 texts (4,120 resumed)"). Unchanged texts are
  found by content hash in any generation; a model change invalidates the saved vectors; damaged chunks are dropped;
  the same text is embedded once per build.
- Fixed: a build no longer runs inside an event delivery or the setup click (their deadlines cancelled it and the
  retried delivery started it again from zero — "Embedded 256 of 12944" for ever on PKM 5.1.22); events only queue work.
- Speed: the GPU when you allow it (setup "Use the GPU (much faster)" or Settings › Retrieval models › Run on; PKM
  5.1.24's `device:gpu` grant binds the GPU into the model's sandbox; CUDA, ROCm, Apple MPS; fp16); on the CPU half the
  cores (up to 8) instead of 2, configurable; texts of similar length batched together, cut to what the model reads.
  Measured here: CPU 2 threads ≈ 3.9 texts/s (56 min), 8 threads ≈ 28 texts/s (6.5 min), A6000 ≈ 700 texts/s (15 s).
- One time left everywhere: a moving average over work (not texts), the same number on the setup card, this view, the
  Router's Retrieval worker (operation `etaMs`) and Status › Who is busy; texts/s and the device ("on CPU, 8 threads",
  "on GPU 0 (NVIDIA RTX A6000)"). The setup plan says how many texts and how long on the CPU and the GPU here
  (measured, or a device-aware estimate) instead of a fixed "about 5 min".
- Pause / Resume / Cancel (and Discard the saved progress) on Settings › Retrieval models; Stop on the setup card
  pauses; "Build the index only on mains power / only while the computer is otherwise idle".
- Needs PKM SDK 1.92 or newer (global approvals 1.91; operation estimates, setup steps outside the user's call, `stop`: 1.92);
  the GPU needs PKM 5.1.24+.

## 1.2.1

- UI kit refreshed with SDK 1.82 (views follow their pane's width; no change in behaviour).

## 1.2.0

- Says what it is doing, live: the index build or update, the model start (preparing: Python and its packages; loading
  the model) and a model download run as operations on `retrieval.backend.operation` (phases, counts, the end), which
  PKM's Router shows on the Retrieval worker, its side panel and the method card ("Building index 1,234/10,512 docs ·
  3 min left", "Downloading model 43%", "Needs setup: choose Python environment"); Status › Who is busy shows the same
  step. `status` adds `needs` (model, environment, packages, permission), `operation`, `downloads`, `downloaded` and the
  `preparing` state; an update records what changed (`building.cause`).
- Settings › Retrieval models: models are "In use" or "Downloaded, not in use"; models downloaded while none is switched
  on show "Downloaded but not switched on" with one button, "Use E5 Small". The view follows the plugin's operations
  instead of polling every 2 s.
- Needs PKM SDK 1.75 or newer (operations, setup choices).

## 1.1.0

- Models follow the user's retrieval research: Recommended E5 small (the delivered engine, L1 documents + L2 sections),
  E5 base (the research control), and under "More models" the experimental BGE-M3 and GTE + reranker (best on 8
  validation samples; PKM cannot run it yet) and a custom model (any sentence-transformers model pinned to a commit,
  marked unmeasured). Each has "Why this model?" (the research note or file).
- One choice, one button ("Download and use E5 small (493 MB)"); once a model is active the others are "Switch to…".
  One download at a time (a second asks "Use this instead?"), Cancel on a download, the old model offered for removal
  after a switch; the storage path shortened with the full path in its tooltip and Copy. Sizes in decimal units.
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
