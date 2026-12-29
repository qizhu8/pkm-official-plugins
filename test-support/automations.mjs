// The Actions a plugin declares (manifest `contributes.automations`): every card is checked by the check of PKM itself (PKM_REPO, SDK 1.115),
// every Action has its method, and what a function answers fits its card.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { pkmRepo } from "./pkm.mjs";

const at = pkmRepo && path.join(pkmRepo, "framework/sdk/dist/contracts/automation-check.js");
export const needsActions = at && fs.existsSync(at) ? false : "needs a built PKM checkout that knows Actions of plugins: set PKM_REPO";

/** The declared Actions by name; throws when a card or a method is wrong. */
export async function actionsOf(dir, plugin) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "pkm-plugin.json"), "utf8")), { checkCard } = await import(pathToFileURL(at).href);
  for (const { card, calls } of manifest.contributes.automations) {
    const { errors } = checkCard(card);
    assert.deepEqual(errors, [], card.name);
    assert.ok(card.about.en && card.about["zh-hans"] && card.title["zh-hans"], `${card.name}: words for people`);
    assert.equal(typeof plugin.capabilities[calls.capability]?.[calls.method], "function", `${card.name}: ${calls.method}`);
    if (calls.tool) assert.ok(manifest.contributes.tools.some(t => t.name === calls.tool), `${card.name}: tool ${calls.tool}`);
  }
  return Object.fromEntries(manifest.contributes.automations.map(a => [a.card.name, a.card]));
}
/** The output has the fields of the card, no others ("$…" is for PKM). */
export function fits(card, output) {
  const known = Object.keys(card.output.properties), got = Object.keys(output).filter(k => !k.startsWith("$"));
  for (const k of card.output.required) assert.ok(got.includes(k), `${card.name}: ${k} is missing`);
  for (const k of got) assert.ok(known.includes(k), `${card.name}: ${k} is not in the card`);
}
