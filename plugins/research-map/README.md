# Research Map (`pkm.research-map`)

Knowledge › Research › **Map** (preview): every paper and idea of Knowledge › Research as a point in 3D, near the papers
it shares words with. Colors are topics, sizes are how often a paper is cited, lines are citations.

- **Where.** It is a mode of the Research tab, not a tab of its own (manifest `areaView: { area: "research" }`, SDK
  1.89): the switcher under the tabs is **List | Map**; PKM remembers the last choice. Without this plugin the switcher
  offers "Map (install)", which opens the Research suite in the Plugin Marketplace. Old links to the view
  (`#view=pkm.research-map/map`) open Research › Map.
- **Topics** (navigation panel): "All topics" and every topic with its count; click to select one or more. The other
  papers fade and the view zooms to the selection (toggle with the zoom button). The legend above the map follows.
- **Hover** a point for title, authors, year and topic; **click** to open the paper in Research's own detail pane
  (`pkm://papers/<slug>`, List mode). **Right-click** a point: Open in Research, Copy PKM URL.
- **Show on Map** (Research's paper detail and its list menu) opens the map with the paper selected, its topic in view
  and zoomed to the papers it cites or that cite it; the line under the map names it, with Open in Research.
- **Search** highlights the papers whose title, authors, topic or tags match; the arrows step through them (and select
  each).
- Drag to rotate, Shift+drag to pan, wheel to zoom; rotate, citation lines and reset are the buttons on the map.

Part of the **Research** suite of PKM Official Plugins. It used to be the Map mode of Knowledge › Research inside PKM;
it is optional now: install it from Plugin Marketplace › Available › PKM Official Plugins › Research (or from the
switcher's "Map (install)").

## Capability `pkm.research-map` v1

| Method | Params → result |
| --- | --- |
| `map` | `{ topics?: string[], offset? }` → `{ revision, projection, total, topics: [{ name, count }], points, next }`. One point per paper / idea `{ id, title, authors, year, topic, tags, kind, weight, cites, x, y, z }` (`weight` = 1 + times cited, `cites` = resolved slugs of the papers it cites, coordinates in [-1, 1]³). `topics` filters the points without moving them; pages stay under 512 KB, fetch the next with `offset: next`. |
| `paper` | `{ id }` (slug under papers/) → `{ paper: { id, path, title, kind, authors, year, topic, publisher, tags, url, conclusions, description, content, truncated, cites, citedBy } }` or `{ paper: null }` when it is gone |

Positions are a deterministic text projection (no embedding backend is needed): TF-IDF of title (twice), description,
conclusions, tags, topic (weighted, so a topic forms a cluster) and the start of the body → PCA to three axes → each
axis scaled and softly bounded. The same papers always give the same map.

## Data

It reads `<Root>/papers/**.md` through the kernel's `pkm.root` (hidden folders and `*.assets` / `_assets` folders are
skipped) and writes nothing to the Root. The only file it keeps is the newest map, `<dataDir>/papers-map.json`
(registered with `pkm.gc` as a 30-day cache), keyed by a revision of the papers/ listing (paths, sizes, modification
times): a cache hit costs one directory listing. Uninstalling removes it; nothing else changes.

## Tests

- `tests/map.test.mjs` (SDK test host): one point per paper, topics, citations and weights, topic clusters, topic filter
  keeps positions, deterministic across file order, cache by revision (memory and data folder), paging, the paper reply,
  hidden/asset folders, an empty Root.
- `npm run check` at the repository root (with `PKM_REPO`): `pkm-plugin check` in a real kernel.
- In PKM (`PKM_OFFICIAL_PLUGINS=<this checkout>`): `framework/tests/ui.research-map.e2e.test.mjs` (Chromium: the switcher
  with and without the suite, node → Research detail, Show on Map, remembered mode, old link, narrow) and the
  `research-map` scenario of `ui.vscode-webview.e2e.test.mjs` (a real VS Code webview).
