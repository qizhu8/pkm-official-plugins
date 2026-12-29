// The Action `notify_me`: its card, only ever to the user himself, and what each refusal means for a Recipe.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import plugin, { internals } from "../dist/index.js";
import { actionsOf, fits, needsActions } from "../../../test-support/automations.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), { notifyMe } = internals;

test("a push to his own phone; quiet hours do not stop the Recipe, a question does", { skip: needsActions }, async () => {
  const { notify_me: card } = await actionsOf(here, plugin), sent = [];
  assert.deepEqual(card.effects, ["send"], "it leaves this computer");
  const send = receipt => async p => { sent.push(p); return { devices: [], message: "m", ...receipt }; };
  const out = await notifyMe(send({ state: "partial", devices: [{ state: "delivered" }, { state: "failed" }] }), { title: "Ready", text: "Look", link: "pkm://x", recipient: "someone" });
  fits(card, out);
  assert.deepEqual([out, sent[0]], [{ devices: 1 }, { title: "Ready", body: "Look", url: "pkm://x" }], "no recipient can be named");
  assert.deepEqual(await notifyMe(send({ state: "refused", reason: "quiet-hours" }), { title: "x" }), { devices: 0 });
  await assert.rejects(notifyMe(send({ state: "refused", reason: "source-pending" }), { title: "x" }), /permission: .*\nRepair: .*Needs You/);
  await assert.rejects(notifyMe(send({ state: "refused", reason: "no-devices" }), { title: "x" }), /missing-program: /);
  await assert.rejects(notifyMe(send({ state: "failed" }), { title: "x" }), /network: m/);
});
