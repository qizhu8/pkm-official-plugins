// Research Map (`pkm.research-map` map / paper): deterministic projection, topics, citations, paging and the cache by
// corpus revision; one paper for the detail pane.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestHost } from "@pkm/sdk/testing";
import definition from "../dist/index.js";
import { removeScratch } from "../../../test-support/pkm.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(here, "../pkm-plugin.json"), "utf8"));
const ID = "pkm.research-map";

/** A disposable Knowledge Root: tests never touch a real one. */
function tempRoot(t) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-research-map-test-"));
  t.after(() => removeScratch(scratch));
  const root = path.join(scratch, "root");
  fs.mkdirSync(root);
  return root;
}

const write = (root, rel, content) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), content); };
const paper = ({ title, topic, tags = [], conclusions = [], cites = [], body = "", kind }) => `---
title: ${JSON.stringify(title)}
authors: ["A. Author", "B. Author"]
year: 2024
${topic === undefined ? "" : `topic: ${JSON.stringify(topic)}\n`}tags: ${JSON.stringify(tags)}
conclusions: ${JSON.stringify(conclusions)}
cites: ${JSON.stringify(cites)}
${kind ? `kind: ${kind}\n` : ""}---
${body}
`;
const PAPERS = {
  "IR/BM25.md": { title: "Okapi BM25 ranking", topic: "Retrieval", tags: ["bm25", "sparse"], conclusions: ["BM25 is a strong sparse lexical baseline for ranking documents."] },
  "IR/Dense.md": { title: "Dense passage retrieval", topic: "Retrieval", tags: ["dense", "retrieval"], conclusions: ["Dense dual encoders beat BM25 ranking on open-domain questions."], cites: ["IR/BM25"] },
  "IR/ColBERT.md": { title: "ColBERT late interaction retrieval", topic: "Retrieval", tags: ["late-interaction", "retrieval"], conclusions: ["Token-level late interaction ranking for passage retrieval."], cites: ["Dense passage retrieval"] },
  "Ads/Dwell.md": { title: "Dwell time as a click satisfaction signal", topic: "Ads", tags: ["dwell", "clicks"], conclusions: ["Dwell time after a click predicts ad satisfaction."] },
  "Ads/CTR.md": { title: "Click-through rate prediction for ads", topic: "Ads", tags: ["ctr", "clicks"], conclusions: ["Click models predict ad click-through rate from user behavior."] },
  "Ads/Bounce.md": { title: "Short dwell bounces and ad quality", topic: "Ads", tags: ["dwell", "bounce"], conclusions: ["Short dwell time after an ad click signals low quality."], cites: ["Ads/Dwell"] },
  "Logic/Abduction.md": { title: "Abduction and negation as failure", topic: "Reasoning", tags: ["abduction", "logic"], conclusions: ["Abduction finds assumptions that explain goals in logic programs."] },
  "Logic/Causal.md": { title: "Causal models and reasoning", topic: "Reasoning", tags: ["causality", "logic"], conclusions: ["Causal models support counterfactual reasoning beyond logic programs."] },
  "Untitled.md": { title: "Loose idea without a topic", kind: "idea", conclusions: ["An idea about 检索 记忆 and dwell clicks."] },
};
function seed(root, order = Object.keys(PAPERS)) { for (const rel of order) write(root, `papers/${rel}`, paper(PAPERS[rel])); }

async function host(t, root) {
  const h = await createTestHost([{ manifest, definition }], {}, { root });
  t.after(() => h.dispose());
  return h;
}
const map = (h, params = {}) => h.call(ID, "map", params);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

test("map: one point per paper with topic, citations and weight; topics with counts; topic clusters", async t => {
  const root = tempRoot(t);
  seed(root);
  const h = await host(t, root);
  const m = await map(h);
  assert.equal(m.total, 9);
  assert.equal(m.next, null);
  assert.equal(m.projection, "tfidf-pca");
  assert.deepEqual(m.topics, [{ name: "Ads", count: 3 }, { name: "Retrieval", count: 3 }, { name: "Reasoning", count: 2 }, { name: "", count: 1 }]);
  const by = Object.fromEntries(m.points.map(p => [p.id, p]));
  assert.deepEqual(Object.keys(by).sort(), Object.keys(PAPERS).map(k => k.slice(0, -3)).sort());
  assert.deepEqual(by["IR/Dense"].cites, ["IR/BM25"]);
  assert.deepEqual(by["IR/ColBERT"].cites, ["IR/Dense"], "a cite by title resolves to the paper");
  assert.equal(by["IR/BM25"].weight, 2, "weight = 1 + times cited");
  assert.equal(by["Untitled"].kind, "idea");
  assert.deepEqual(by["Ads/CTR"].authors, ["A. Author", "B. Author"]);
  for (const p of m.points) for (const v of [p.x, p.y, p.z]) assert.ok(Number.isFinite(v) && Math.abs(v) <= 1, `${p.id} in [-1, 1]`);
  // Papers of one topic sit closer to each other than to the papers of other topics.
  const groups = ["Ads", "Retrieval", "Reasoning"].map(topic => m.points.filter(p => p.topic === topic));
  const mean = pairs => pairs.reduce((s, [a, b]) => s + dist(a, b), 0) / pairs.length;
  const within = mean(groups.flatMap(g => g.flatMap((a, i) => g.slice(i + 1).map(b => [a, b]))));
  const across = mean(groups.flatMap((g, i) => groups.slice(i + 1).flatMap(o => g.flatMap(a => o.map(b => [a, b])))));
  assert.ok(within < across * 0.7, `within ${within.toFixed(3)} < across ${across.toFixed(3)}`);
  // A topic filter keeps the global positions.
  const ads = await map(h, { topics: ["Ads", ""] });
  assert.equal(ads.total, 4);
  assert.deepEqual(ads.points.map(p => p.id).sort(), ["Ads/Bounce", "Ads/CTR", "Ads/Dwell", "Untitled"]);
  for (const p of ads.points) assert.deepEqual([p.x, p.y, p.z], [by[p.id].x, by[p.id].y, by[p.id].z]);
});

test("map: the projection is deterministic — same papers, any file order or Root, same coordinates", async t => {
  const a = tempRoot(t), b = tempRoot(t);
  seed(a);
  seed(b, Object.keys(PAPERS).reverse());
  const [ma, mb] = [await map(await host(t, a)), await map(await host(t, b))];
  const strip = m => m.points.map(({ id, x, y, z }) => ({ id, x, y, z }));
  assert.deepEqual(strip(ma), strip(mb));
  assert.deepEqual(ma.topics, mb.topics);
});

test("map: cached by corpus revision (in memory and in the data folder), rebuilt when papers/ changes; paged", async t => {
  const root = tempRoot(t);
  seed(root);
  const first = await host(t, root);
  const m1 = await map(first);
  const file = path.join(first.dataDir(ID), "papers-map.json");
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(saved.revision, m1.revision);
  // Another plugin process on the same Root and data: the saved map answers (marked here to prove it is not rebuilt).
  saved.points[0].title = "from the cache";
  const second = await createTestHost([{ manifest, definition }], {}, { root });
  t.after(() => second.dispose());
  fs.mkdirSync(second.dataDir(ID), { recursive: true });
  fs.writeFileSync(path.join(second.dataDir(ID), "papers-map.json"), JSON.stringify(saved));
  const m2 = await map(second);
  assert.equal(m2.revision, m1.revision);
  assert.equal(m2.points[0].title, "from the cache");
  // A new paper changes the revision: rebuilt, saved again.
  write(root, "papers/IR/SPLADE.md", paper({ title: "SPLADE sparse expansion", topic: "Retrieval", tags: ["sparse"], conclusions: ["Learned sparse expansion for retrieval."] }));
  const m3 = await map(second);
  assert.notEqual(m3.revision, m1.revision);
  assert.equal(m3.total, 10);
  assert.notEqual(m3.points[0].title, "from the cache");
  assert.equal(JSON.parse(fs.readFileSync(path.join(second.dataDir(ID), "papers-map.json"), "utf8")).revision, m3.revision);
  // Pages stay under the reply limit: many large papers come in more than one page, in order.
  for (let i = 0; i < 40; i++) write(root, `papers/Bulk/P${String(i).padStart(2, "0")}.md`, paper({ title: `Bulk ${i} ${"long title ".repeat(200)}`, topic: "Bulk", tags: Array.from({ length: 12 }, (_, j) => `tag-${j}-${"x".repeat(900)}`) }));
  const pages = [await map(second)];
  while (pages.at(-1).next !== null) pages.push(await map(second, { offset: pages.at(-1).next }));
  assert.ok(pages.length > 1, "more than one page");
  const ids = pages.flatMap(p => p.points.map(x => x.id));
  assert.equal(ids.length, 50);
  assert.equal(new Set(ids).size, 50);
  for (const p of pages) assert.ok(Buffer.byteLength(JSON.stringify(p)) < 1024 * 1024);
});

test("paper: one paper for the detail pane, with resolved citations both ways; hidden, asset and missing files are not papers", async t => {
  const root = tempRoot(t);
  seed(root);
  write(root, "papers/IR/BM25.assets/notes.md", paper({ title: "An asset, not a paper" }));
  write(root, "papers/.trash/Old.md", paper({ title: "Trashed" }));
  const h = await host(t, root);
  const m = await map(h);
  assert.equal(m.total, 9, "asset folders and hidden folders hold no papers");
  const { paper: bm25 } = await h.call(ID, "paper", { id: "IR/BM25" });
  assert.equal(bm25.title, "Okapi BM25 ranking");
  assert.equal(bm25.path, "papers/IR/BM25.md");
  assert.deepEqual(bm25.citedBy, [{ id: "IR/Dense", title: "Dense passage retrieval" }]);
  const { paper: colbert } = await h.call(ID, "paper", { id: "IR/ColBERT" });
  assert.deepEqual(colbert.cites, [{ id: "IR/Dense", title: "Dense passage retrieval" }], "a cite by title resolves to the paper");
  assert.deepEqual((await h.call(ID, "paper", { id: "IR/Missing" })).paper, null);
  for (const id of ["../notes/Welcome", "/etc/passwd", ".trash/Old", ""]) await assert.rejects(h.call(ID, "paper", { id }), /paper needs/);
});

test("map: an empty or missing papers/ folder is an empty map", async t => {
  const h = await host(t, tempRoot(t));
  const m = await map(h);
  assert.deepEqual([m.total, m.points, m.topics, m.next], [0, [], [], null]);
});
