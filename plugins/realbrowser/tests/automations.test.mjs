// Reading the web as Actions of a Recipe: the cards, one search, one page, and what a question to the user looks like in between.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import plugin, { readWebPage, searchWeb } from "../dist/index.js";
import { actionsOf, fits, needsActions } from "../../../test-support/automations.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hit = { kind: "web", title: "Dinghy", url: "https://a.example/1", site: "a.example", snippet: "Three metres." };

test("one search: links with a sentence each, no advertisements", { skip: needsActions }, async () => {
  const { search_web: card } = await actionsOf(here, plugin), asked = [];
  const search = answer => async p => { asked.push(p); return { searches: [answer] }; };
  const out = await searchWeb(search({ results: [{ ...hit, kind: "ad" }, hit, { ...hit, url: null }] }), { question: "dinghy", limit: 3, newer: "week" });
  fits(card, out);
  assert.deepEqual(out, { results: [{ title: "Dinghy", link: "https://a.example/1", text: "Three metres." }], found: true });
  assert.deepEqual((await searchWeb(search({ results: [] }), { question: "x", newer: "any" })).found, false);
  assert.deepEqual(asked, [{ query: "dinghy", count: 3, newerThan: "week" }, { query: "x", count: 10 }]);
  await assert.rejects(searchWeb(search({ error: "the results cannot be read" }), { question: "x" }), /network: the results cannot be read/);
});
test("one page: its text; a page that does not answer, wants a person or is not allowed says so", { skip: needsActions }, async () => {
  const { read_web_page: card } = await actionsOf(here, plugin), asked = [];
  const read = page => async p => { asked.push(p); return { pages: [page] }; };
  const out = await readWebPage(read({ status: "ok", url: "https://a.example", finalUrl: "https://a.example/home", title: "A", text: "Words" }), { address: "a.example" });
  fits(card, out);
  assert.deepEqual([out, asked[0]], [{ text: "Words", title: "A", address: "https://a.example/home" }, { urls: ["https://a.example"], maxChars: 20_000 }]);
  await assert.rejects(readWebPage(read({ status: "failed", url: "x", error: "the site answers 404" }), { address: "a.example" }), /network: .*404/);
  await assert.rejects(readWebPage(read({ status: "check", url: "x", words: "Are you human?" }), { address: "a.example" }), /permission: .*Are you human\?\nRepair: /);
  await assert.rejects(readWebPage(async () => ({ status: "approval-required", approvalId: "1" }), { address: "a.example" }), /permission: .*\nRepair: .*Needs You/);
  await assert.rejects(searchWeb(async () => { throw Object.assign(new Error("no"), { code: "ACCESS_DENIED" }); }, { question: "x" }), /permission: no/);
});
