import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { createTestHost } from "@pkm/sdk/testing";
import greeter from "../dist/index.js";
import hello from "../../hello/dist/index.js";

const manifest = dir => JSON.parse(fs.readFileSync(new URL(`../../${dir}/pkm-plugin.json`, import.meta.url), "utf8"));

test("greets twice through example.greeting", async t => {
  const host = await createTestHost([{ manifest: manifest("hello"), definition: hello }, { manifest: manifest("hello-greeter"), definition: greeter }]);
  t.after(() => host.dispose());
  assert.deepEqual(await host.invoke("example.hello-greeter", "greet-twice", { name: "Ada" }), { messages: ["Hello, Ada!", "Hello, Ada!"] });
});
