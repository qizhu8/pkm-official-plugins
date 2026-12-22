import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { createTestHost } from "@pkm/sdk/testing";
import definition from "../dist/index.js";

const manifest = JSON.parse(fs.readFileSync(new URL("../pkm-plugin.json", import.meta.url), "utf8"));

test("command, tool and capability greet with plugin-owned state", async t => {
  const host = await createTestHost([{ manifest, definition }]);
  t.after(() => host.dispose());
  assert.deepEqual(await host.invoke("example.hello", "greet", { name: "Ada" }), { message: "Hello, Ada!", count: 1 });
  assert.equal((await host.invoke("example.hello", "greet", {})).count, 2);
  assert.deepEqual(await host.callTool("example.hello", "greet", { name: "Bo" }), { content: [{ type: "text", text: "Hello, Bo!" }] });
  assert.deepEqual(await host.call("example.greeting", "greet", { name: "Cy" }), { message: "Hello, Cy!", caller: null });
  assert.deepEqual(host.logs, [{ plugin: "example.hello", level: "info", message: "hello activated" }]);
});

test("undeclared callers are denied exactly as the kernel denies them", async t => {
  const stranger = { manifest: { ...manifest, id: "example.stranger", provides: {}, contributes: {}, setup: undefined }, definition: {} };
  const host = await createTestHost([{ manifest, definition }, stranger]);
  t.after(() => host.dispose());
  await assert.rejects(host.call("example.greeting", "greet", {}, "example.stranger"), /did not declare capability example\.greeting/);
});
