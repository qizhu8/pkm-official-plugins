// What the tests of this plugin share: documents, a tiny model, the plugin on the SDK test host.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTestHost } from "@pkm/sdk/testing";
import definition from "../../dist/index.js";

export const manifest = JSON.parse(fs.readFileSync(new URL("../../pkm-plugin.json", import.meta.url), "utf8"));
export const ID = "pkm.retrieval-dense";
export const python3 = (() => { try { execFileSync("python3", ["-c", "pass"]); return true; } catch { return false; } })();

export const doc = (kind, name, title, body, extra = {}) => ({
  skill_id: `${kind}:${name}`, source_id: `pkm://${kind}s/${name}.md`, source_revision: "r1", source_uri: `pkm://${kind}s/${name}.md`,
  content_type: kind, content_hash: `h-${name}`, title, description: "", body, metadata: {}, provenance: { provider: "pkm" }, read_only: false, ...extra,
});
export const DOCS = [
  doc("note", "Cars", "Garage notes", "# Garage\n\nThe automobile needs fresh oil.\n\n## Tyres\n\nRotate the wheels every spring.\n\n## Engine\n\nThe motor runs hot in summer; check the coolant.\n"),
  doc("note", "Cooking", "Kitchen", "# Recipes\n\nBake bread with flour, water and yeast.\n"),
  doc("skill", "Deploy", "Deploy a service", "# Deploy\n\nShip the release to production with the pipeline.\n"),
  doc("note", "Hidden", "Hidden note", "automobile automobile", { visibility: "hidden" }),
];

/** The tiny test model (format pkm-hash): feature hashing over words, with a synonym table so it "understands" paraphrases. */
export function tinyModel(dir, synonyms = { vehicle: ["car", "automobile", "auto", "vehicle"], repair: ["repair", "fix", "maintenance", "service"], engine: ["engine", "motor"] }) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({ format: "pkm-hash", dimensions: 256, name: "Tiny test model" }));
  fs.writeFileSync(path.join(dir, "synonyms.json"), JSON.stringify(synonyms));
  fs.writeFileSync(path.join(dir, "README.md"), "---\nlicense: mit\n---\n# Tiny\n");
  return dir;
}

export function knowledge(documents) {
  const corpus = new Map(documents.map(d => [d.skill_id, d]));
  const calls = [];
  return {
    corpus, calls,
    stub: {
      documents: params => {
        calls.push(params);
        // `under`: only documents below that Root folder (what pkm.knowledge does).
        const [area, ...rest] = String(params.under ?? "").split("/");
        const kind = { notes: "note", skills: "skill", papers: "research", scripts: "script" }[area];
        const below = d => !params.under || d.skill_id.startsWith(`${kind}:`) && (!rest.length || d.skill_id.slice(kind.length + 1).startsWith(`${rest.join("/")}/`));
        const all = [...corpus.values()].filter(below), offset = params.cursor ? Number(params.cursor) : 0;
        return { corpusRevision: `rev-${corpus.size}`, documents: all.slice(offset, offset + 2), next: offset + 2 < all.length ? String(offset + 2) : null };
      },
      document: ({ kind, path: p }) => ({ document: corpus.get(`${kind}:${p.replace(/\.md$/, "")}`) ?? null }),
    },
  };
}

export async function setup(t, { documents = DOCS, plugins = [], stubs = {} } = {}) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-dense-test-"));
  const k = knowledge(documents);
  const host = await createTestHost([{ manifest, definition }, ...plugins], { "pkm.knowledge": k.stub, ...stubs });
  t.after(async () => { await host.dispose(); fs.rmSync(scratch, { recursive: true, force: true }); });
  const models = (method, params = {}) => host.call("pkm.retrieval.models", method, params);
  const backend = (method, params = {}) => host.call("pkm.retrieval.backend", method, params, undefined, { provider: ID });
  return { host, k, scratch, models, backend };
}

/** Import a folder, approving the folder permission the plugin asks for (as the user would in Settings). */
export async function importApproved(host, models, folder, params = {}) {
  const first = await models("import", { path: folder, ...params });
  if (first.result.state !== "needs-approval") return first;
  assert.equal(first.result.approval.state, "pending");
  await host.decideApproval(first.result.approval.id, "approve");
  return models("import", { path: folder, ...params });
}

export const until = async (check, ms = 10_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value || Date.now() > end) return value;
    await new Promise(r => setTimeout(r, 25));
  }
};
export const ready = backend => until(async () => { const s = await backend("status"); return s.ready && !s.building ? s : null; });

/** Many one-section notes (one embedded text each), so a build through the Python helper takes a while. */
export const many = (n, prefix = "Note") => Array.from({ length: n }, (_, i) => doc("note", `${prefix}${i}`, `${prefix} ${i}`, `Text number ${i} about ${["cars", "bread", "deploys", "oil"][i % 4]} ${"and more words ".repeat(i % 7)}`));
export const statusOf = backend => backend("status");
