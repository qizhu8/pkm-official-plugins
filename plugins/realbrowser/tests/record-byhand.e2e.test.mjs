// "Record what I do" in a browser that is by hand only: asked in one line, in My browser. PKM_SCREENSHOTS=<dir> saves pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { options, setup, until } from "./support/recording.mjs";

test("a browser that was by hand only is asked about once and comes back with its pages, recorded", options, async t => {
  const p = await setup(t, { ui: true });
  if (!p) return;
  const { rb, site } = p, shots = process.env.PKM_SCREENSHOTS, { page, view, errors } = await p.mine("en-US"), shot = async name => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
  await p.open(site.home);
  await view.locator('#parts [data-value="steps"]').click();
  // By hand only until now: asked in one line, then the same pages come back with the red frame.
  await rb("byhand", { identity: p.id });
  await view.locator("#recordStart").click();
  await view.locator("#dialogText", { hasText: "The window closes and opens again with the same pages; save what you are writing first." }).waitFor();
  await shot("steps-ask-by-hand");
  await view.locator("#dialogCancel").click();
  assert.ok((await rb("state")).identities[0].byHand, "no: nothing changes");
  await view.locator("#recordStart").click(); await view.locator("#dialogOk").click();
  const again = await until(async () => (await rb("record.state")).recording, "recording again", 25_000);
  assert.ok((await rb("state")).windows.find(x => x.windowId === again.window).tabs.some(x => x.url.startsWith(site.url)), "the same pages");
  await view.locator("#recordStop").click();
  assert.deepEqual(errors, []);
});
