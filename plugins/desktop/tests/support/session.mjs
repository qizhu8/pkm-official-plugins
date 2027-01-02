// A Desktop Control task on the fake desktop: the real helper (--backend sim) over stdio, the plugin on the SDK test host,
// a scripted vision model, and a stand-in for PKM's Needs You.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTestHost } from "@pkm/sdk/testing";
import { createPlugin } from "../../dist/index.js";
import { corePlugin, removeScratch } from "../../../../test-support/pkm.mjs";
import { fakeModel, simHelper, stdioLink } from "./sim.mjs";

export const manifest = JSON.parse(fs.readFileSync(new URL("../../pkm-plugin.json", import.meta.url), "utf8"));
export const bin = simHelper();
export const skip = bin ? false : "the helper cannot be built here (no cargo)";

/** `timing`: more of the plugin's knobs; `needs`: a stand-in for Needs You (`fakeNeeds`) instead of PKM's settings only; `plugins`: more plugins on the host;
 * `link`: another helper than the one of the fake desktop. */
export async function setup(t, script, { lang = "en", timing = {}, needs, plugins = [], stubs = {}, approveTimeoutMs = 1500, opened, link = () => stdioLink(bin), wrap = l => l, usage, ...settings } = {}) {
  const links = [];
  const definition = createPlugin({
    ...(opened ? { opened } : {}),
    lang,
    timing: { back: 0, quick: false, approveTimeoutMs, grantTimeoutMs: 5000, recheckMs: 50, pace: { follow: 0, fast: 0 }, noticeMs: 0, wholeScreen: true, ...timing },
    link: async () => { const l = wrap(await link()); links.push(l); await l.ready; return l; },
  });
  const model = fakeModel(script, usage);
  const values = () => ({ values: { ...settings } });
  // PKM_DESKTOP_LIBRARY=1 (with PKM_REPO): the same tests with the manuals in PKM's Library, the real Knowledge plugin.
  const root = process.env.PKM_DESKTOP_LIBRARY ? fs.mkdtempSync(path.join(os.tmpdir(), "pkm-library-")) : null, library = root && !plugins.some(p => p.manifest.id === "pkm.knowledge") ? [await corePlugin("knowledge")] : [];
  if (root) t.after(() => removeScratch(root));
  const host = await createTestHost([{ manifest, definition }, ...library, model.plugin, ...(needs ? [needs.plugin(values)] : []), ...plugins], { ...(needs ? {} : { "pkm.settings": { values } }), ...(library.length ? { "pkm.attention": { set: () => ({}) } } : {}), ...stubs }, root ? { root } : undefined);
  t.after(async () => { for (const l of links) await l.kill(); await host.dispose(); });
  const helper = () => links[links.length - 1];
  const task = async id => (await host.call("pkm.desktop", "tasks.get", { taskId: id })).task;
  const until = async (id, pred, ms = 8000) => {
    const end = Date.now() + ms;
    for (;;) {
      const t = await task(id);
      if (pred(t)) return t;
      if (Date.now() > end) throw new Error(`timed out; task is ${JSON.stringify({ state: t.state, reason: t.reason, steps: t.steps })}`);
      await new Promise(r => setTimeout(r, 30));
    }
  };
  const start = async (goal, more = {}) => {
    const out = await host.callTool("pkm.desktop", "desktop_task", { goal, ...more });
    return out.content ? JSON.parse(out.content[0].text) : out;
  };
  // The names of a limit are looked up first: the question comes a moment later.
  const click = async (card, button) => {
    if (card === "grant") for (const end = Date.now() + 3000; Date.now() < end && (await helper().request("sim.state")).overlay?.card?.card !== "grant";) await new Promise(r => setTimeout(r, 20));
    return helper().request("sim.physical", { kind: "card", card, button });
  };
  return { host, needs, definition, model, helper, task, until, start, click };
}

export const act = (intent, actions, more = {}) => ({ name: "act", arguments: { intent, actions, ...more } });

/** What pkm.settings does with `pkm.attention`, as far as a question goes: keep it, give the answer to its owner, close it. */
export function fakeNeeds() {
  const items = new Map(), closed = [];
  const attention = {
    raise: ({ item }) => { items.set(item.key, item); return {}; },
    clear: ({ key, prefix, answeredFrom }) => {
      for (const k of [...items.keys()].filter(k => k === key || prefix && k.startsWith(prefix))) { items.delete(k); closed.push({ key: k, answeredFrom }); }
      return {};
    },
    list: () => ({ items: [...items.values()] }),
    respond: async ({ key, action, text, state, place = "computer" }, context) => {
      const result = await context.call("pkm.attention.owner", "respond", { key, action, text, state: state ?? items.get(key)?.ask.state, from: { place } });
      if (result.state === "done") items.delete(key);
      return result;
    },
  };
  const plugin = values => ({
    manifest: { schema: "pkm.plugin/v3", id: "pkm.settings", name: "Settings", description: "stand-in", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.js",
      provides: { capabilities: { "pkm.settings": 1, "pkm.attention": 1 } }, requires: { capabilities: { "pkm.attention.owner": { major: 1, optional: true } } }, files: {} },
    definition: { capabilities: { "pkm.settings": { values }, "pkm.attention": attention } },
  });
  return { items, closed, plugin, first: () => [...items.values()][0] };
}
