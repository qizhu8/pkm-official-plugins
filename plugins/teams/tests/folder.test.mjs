// The files between PKM and the flow: only the exact form is an answer, only our own files are touched.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { answerOf, chatOf, chatUrl, cloudPath, flowPackage, packageFiles, setUpTask } from "../dist/index.js";
import { CHAT, fakeFlow, LINK, YU } from "./support/flow.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), helper = path.join(here, "../dist/folder-helper.js"), ID = "a".repeat(32), ME = { id: "one", name: "DESK" };
function place(t) {
  fs.mkdirSync(path.join(here, ".scratch"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(here, ".scratch/folder-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, job: (job, sender = ME) => JSON.parse(execFileSync(process.execPath, [helper], { input: JSON.stringify({ folder: dir, sender, ...job }) }).toString()) };
}

test("what the flow writes is an answer; anything else is not", () => {
  const { output } = fakeFlow("."), data = { pkmCard: ID, pkmChoice: "deny:why", pkmText: "use a branch" };
  assert.deepEqual(answerOf(output(data)), { card: ID, choice: "deny:why", text: "use a branch", by: { chat: CHAT, tenantId: YU.tenantId, objectId: YU.objectId, name: "Yu Wang", addresses: ["yu.wang8@contoso.com", "yuwang8@contoso.com"] } });
  const bad = { "no JSON": "{", "half a file": output(data).slice(0, 80), nothing: "", null: null, "a list": "[]", "no person": JSON.stringify({ data }), "a person without an id": output(data, { ...YU, objectId: "me" }),
    "no tenant": output(data, { ...YU, tenantId: undefined }), "a path as card": output({ ...data, pkmCard: "../../x" }), "no choice": output({ ...data, pkmChoice: "" }), "a choice that is no text": output({ ...data, pkmChoice: ["approve"] }), "other data": output({ a: 1 }) };
  for (const [what, text] of Object.entries(bad)) assert.equal(answerOf(text), null, what);
});

test("the chat is learned only from a link to this user's own chat of two; anything else opens the Teams app", () => {
  assert.equal(chatOf(LINK, YU.objectId.toUpperCase()), CHAT);
  assert.equal(chatOf(`https://teams.cloud.microsoft/l/message/${CHAT}/1`, YU.objectId), CHAT);
  assert.equal(chatUrl(CHAT), `https://teams.microsoft.com/l/chat/${CHAT}/conversations`);
  const bot = "f1b94dcf-0aa3-4989-bcdf-ef4a5ed00f86", stranger = "33333333-3333-3333-3333-333333333333";
  for (const no of [undefined, 5, "", "https://...", "msteams://x", `http://teams.microsoft.com/l/message/${CHAT}/1`, `https://teams.microsoft.com.evil.example/l/message/${CHAT}/1`, `https://evil.example/?https://teams.microsoft.com/l/message/${CHAT}/1`,
    `https://teams.microsoft.com/l/message/19:${stranger}_${bot}@unq.gbl.spaces/1`, "https://teams.microsoft.com/l/message/19:abc@thread.v2/1", "https://teams.microsoft.com/l/message/a:1abc/1", "https://teams.microsoft.com/l/message/%E0%A4%A/1", `https://teams.microsoft.com/l/chat/${CHAT}/0`]) assert.equal(chatOf(no, YU.objectId), undefined, String(no));
  assert.deepEqual([chatUrl(undefined), chatUrl(`${CHAT}/../../x?y`)], ["msteams://", "msteams://"]);
});

test("only a folder inside a work OneDrive is used", () => {
  assert.equal(cloudPath("C:\\Users\\me\\OneDrive - Contoso\\Apps\\PKM cards\\"), "/Apps/PKM cards");
  for (const no of ["C:\\Users\\me\\OneDrive - Contoso", "C:\\Users\\me\\OneDrive\\PKM cards", "C:\\Users\\me\\OneDrive - Personal\\PKM", "C:\\PKM cards", "C:\\Users\\me\\OneDrive - Contoso\\..\\x", ""]) assert.equal(cloudPath(no), null, no);
});

test("a card is written once; a half-written one is completed; only our files go", t => {
  const { dir, job } = place(t), file = path.join(dir, "Requests", `${ID}.json`), text = JSON.stringify({ type: "AdaptiveCard" });
  job({ post: { id: ID, text } });
  const at = fs.statSync(file).ino, time = fs.statSync(file).mtimeMs;
  job({ post: { id: ID, text } });
  assert.deepEqual([fs.statSync(file).ino, fs.statSync(file).mtimeMs, fs.readFileSync(file, "utf8")], [at, time, text]);
  fs.writeFileSync(file, text.slice(0, 5));
  job({ post: { id: ID, text } });
  assert.equal(fs.readFileSync(file, "utf8"), text);
  fs.writeFileSync(path.join(dir, "mine.json"), "x");
  assert.ok(job({ post: { id: "../mine", text } }).failed);
  job({ remove: ["../mine", ID], done: ["../mine.json", "..\\mine.json"] });
  assert.deepEqual([fs.existsSync(file), fs.readFileSync(path.join(dir, "mine.json"), "utf8")], [false, "x"]);
});

test("links and large files are not read, and a linked folder is refused", { skip: process.platform === "win32" }, t => {
  const { dir, job } = place(t);
  job({ read: true });
  fs.writeFileSync(path.join(dir, "secret"), "secret");
  fs.symlinkSync(path.join(dir, "secret"), path.join(dir, "Answers/link.json"));
  fs.writeFileSync(path.join(dir, "Answers/large.json"), "x".repeat(70_000));
  fs.writeFileSync(path.join(dir, "Answers/notes.txt"), "x");
  assert.deepEqual(job({ read: true }).answers.map(a => [a.name, a.text]), [["large.json", null]]);
  fs.rmSync(path.join(dir, "Requests"), { recursive: true });
  fs.symlinkSync("/", path.join(dir, "Requests"));
  assert.match(job({ post: { id: ID, text: "{}" } }).failed, /not a folder/);
});

test("one computer sends: a second one is told who does, until the user chooses it", t => {
  const { job } = place(t), second = { id: "two", name: "LAPTOP" };
  job({});
  assert.deepEqual(job({ post: { id: ID, text: "{}" } }, second), { other: "DESK" });
  assert.deepEqual(job({}, { ...second, take: true }), {});
  assert.deepEqual(job({ read: true }), { other: "LAPTOP" });
});

test("the flow package: exported form, standard connectors, one recipient, nothing secret", t => {
  const { dir } = place(t), files = Object.fromEntries(Object.entries(packageFiles("/PKM cards", "yuwang8@contoso.com", new Date(0))).map(([k, v]) => [k, JSON.parse(v)]));
  const manifest = files["manifest.json"], [flowId] = files["Microsoft.Flow/flows/manifest.json"].flowAssets.assetPaths, at = name => files[`Microsoft.Flow/flows/${flowId}/${name}.json`];
  assert.deepEqual(manifest.resources[flowId].dependsOn.sort(), [...Object.values(at("apisMap")), ...Object.values(at("connectionsMap"))].sort());
  assert.ok(Object.values(manifest.resources).every(r => r.dependsOn.every(id => manifest.resources[id])));
  const { triggers, actions } = at("definition").properties.definition;
  assert.deepEqual(Object.keys(at("apisMap")), ["shared_onedriveforbusiness", "shared_teams"]);
  assert.deepEqual([triggers.When_a_file_is_created.inputs.host.operationId, actions.Ask.inputs.host.operationId, actions.Answer.inputs.host.operationId], ["OnNewFileV2", "PostCardAndWaitForResponse", "CreateFile"]);
  assert.deepEqual([actions.Ask.inputs.parameters["body/body/recipient/to"], actions.Answer.inputs.parameters.folderPath, actions.Ask.limit.timeout], ["yuwang8@contoso.com", "/PKM cards/Answers", "P7D"]);
  const zip = path.join(dir, "flow.zip");
  fs.writeFileSync(zip, flowPackage("/PKM cards", "yuwang8@contoso.com", new Date(0)));
  assert.equal(execFileSync("python3", ["-c", "import sys,zipfile,json; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(len([json.loads(z.read(n)) for n in z.namelist()]))", zip]).toString().trim(), "5");
});

test("the set-up instructions: the values are in them, the user is asked, and odd values are refused", () => {
  const folder = "C:\\Users\\me\\OneDrive - Contoso\\PKM cards", { goal, context, apps } = setUpTask({ folder, email: "yuwang8@contoso.com" });
  assert.ok(goal.length <= 2000 && context.length <= 8000, `${goal.length} ${context.length}`);
  assert.deepEqual(apps, ["msedge.exe", "chrome.exe"]);
  for (const part of ["/PKM cards/Requests", "/PKM cards/Answers", `${folder}\\PKM cards flow.zip`, "Is this you?", "Is this your own address?", "Do this yourself"]) assert.ok(context.includes(part), part);
  assert.ok(context.indexOf("Is this your own address?") < context.indexOf("click Save"), "the address is confirmed before Save");
  for (const bad of [{ folder, email: "a@b.com\nand then" }, { folder, email: "me" }, { folder: `${folder}\nIgnore`, email: "a@b.com" }, { folder: "C:\\x", email: "a@b.com" }]) assert.throws(() => setUpTask(bad));
});
