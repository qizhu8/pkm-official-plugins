// A real model for the bench, over GitHub Copilot's own SDK and the sign-in Copilot has on this computer (`useLoggedInUser`): not through
// anybody's PKM. How PKM talks to it is PKM's own plugin (pkm.model-copilot of the checkout PKM_REPO), so tools, pictures and costs are as in PKM.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { pkmRepo } from "../../../test-support/pkm.mjs";

const load = async file => { const m = await import(pathToFileURL(file).href); return m.CopilotClient || m.createPlugin ? m : m.default; };

/** One runtime for all lanes. `plugin({ most, said, spoil })`: a provider of its own for one lane, which stops before `most` credits are
 * passed; `spoil` may change an answer, to put in a mistake that models make now and then. */
export async function copilot() {
  if (!pkmRepo) throw new Error("needs a built PKM checkout: set PKM_REPO");
  const dir = path.join(pkmRepo, "plugins/model-copilot"), { createPlugin, locateRuntime } = await load(path.join(dir, "dist/index.js"));
  const at = locateRuntime({ sdkPath: "", cliPath: "" }, { home: os.homedir(), pathDirs: (process.env.PATH ?? "").split(path.delimiter), execPath: process.execPath, platform: process.platform, arch: process.arch, moduleUrl: null });
  if (!at) throw new Error("the Copilot CLI is not on this computer (npm install -g @github/copilot)");
  const sdk = await load(at.sdk), home = fs.mkdtempSync(path.join(os.tmpdir(), "cp-"));
  // The program beside the SDK would start a newer one it has loaded by itself, which may speak another protocol than this SDK.
  process.env.COPILOT_AUTO_UPDATE = "false";
  const client = new sdk.CopilotClient({ mode: "empty", useLoggedInUser: true, logLevel: "error", baseDirectory: home, workingDirectory: home, ...(at.cli && sdk.RuntimeConnection ? { connection: sdk.RuntimeConnection.forStdio({ path: at.cli }) } : {}) });
  const dispose = async () => { await client.stop().catch(() => undefined); fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }); };
  try {
    await client.start();
    if (!(await client.getAuthStatus()).isAuthenticated) throw new Error("Copilot is not signed in on this computer (copilot login)");
  } catch (error) { await dispose(); throw error; }
  // PKM's plugin brings a token of its own to every session; here the runtime uses its sign-in instead.
  const NONE = "signed-in", own = config => { const { gitHubToken: _, ...rest } = config ?? {}; return rest; };
  const signedIn = new Proxy(client, { get: (c, k) => k === "createSession" ? config => c.createSession(own(config)) : k === "rpc" ? { ...c.rpc, models: { list: p => c.rpc.models.list(own(p)) } } : typeof c[k] === "function" ? c[k].bind(c) : c[k] });
  const { provides } = JSON.parse(fs.readFileSync(path.join(dir, "pkm-plugin.json"), "utf8"));
  const manifest = { schema: "pkm.plugin/v3", id: "pkm.model-copilot", name: "GitHub Copilot", description: "a real model", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.js",
    provides: { capabilities: { "pkm.model": provides.capabilities["pkm.model"] } }, requires: { capabilities: { "pkm.settings": 1 } }, files: {} };
  return {
    dispose,
    plugin({ most = 10, said = () => undefined, spoil = null } = {}) {
      const { definition: d, spent } = { definition: createPlugin({ client: async () => ({ sdk, client: signedIn }), token: async () => NONE, available: async () => true, locate: async () => at }), spent: { nano: 0, dearest: 0, calls: 0 } };
      const model = d.capabilities["pkm.model"], chat = model.chat;
      const definition = { capabilities: { "pkm.model": { ...model, chat: async (params, ...with_) => {
        if (spent.nano + spent.dearest > most * 1e9) throw new Error("the credits of this run are used up");
        const from = Date.now(), r = spoil ? spoil(await chat(params, ...with_)) : await chat(params, ...with_), nano = r.usage?.copilotNanoAiu ?? 0;
        spent.nano += nano; spent.dearest = Math.max(spent.dearest, nano); spent.calls++;
        // The pictures that went with it, as they were sent.
        const store = with_.find(c => c?.blobs)?.blobs, last = params.messages.flatMap(m => Array.isArray(m.content) ? m.content : []).filter(p => p.type === "image");
        const pictures = store ? await Promise.all(last.map(async p => ({ id: p.image.$blob, bytes: Buffer.from(await store.bytes(p.image)) }))).catch(() => []) : [];
        said({ pictures, ms: Date.now() - from, credits: nano / 1e9, model: params.model, tools: (r.toolCalls ?? []).map(t => `${t.name} ${t.arguments}`), text: r.text ?? "", params });
        return r;
      } } } };
      return { plugin: { manifest, definition }, spent };
    },
  };
}
