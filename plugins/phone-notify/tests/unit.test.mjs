// Pure parts: the Bark request (URL, JSON, where the key goes), Bark's encryption (the vector from Bark's docs; CBC,
// ECB and GCM as the app decrypts them), answers, pasted addresses, limits, quiet hours, redaction, sealing between
// machines, claims, rule texts.
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { decrypt } from "./support/fake.mjs";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { internals } = await import(pathToFileURL(path.join(dir, "dist/index.js")).href);
const { bark, limits, sync, rules } = internals;

test("Bark request: JSON POST to <server>/push with the key in the body, never in the URL", () => {
  const r = bark.buildRequest("https://api.day.app/", "AbCdEf1234567890xyzQ", { title: "T", body: "B", level: "timeSensitive", group: "PKM", url: "pkm://x", badge: 2, sound: "minuet" });
  assert.equal(r.url, "https://api.day.app/push");
  assert.equal(r.method, "POST");
  assert.equal(r.headers["content-type"], "application/json; charset=utf-8");
  assert.ok(!r.url.includes("AbCdEf"));
  assert.deepEqual(JSON.parse(r.body), { device_key: "AbCdEf1234567890xyzQ", title: "T", body: "B", level: "timeSensitive", isArchive: "1", group: "PKM", url: "pkm://x", sound: "minuet", badge: 2 });
  const critical = JSON.parse(bark.buildRequest("http://10.0.0.2:8080", "AbCdEf1234567890xyzQ", { title: "T", body: "B", level: "critical" }).body);
  assert.equal(critical.volume, 5, "critical alerts carry a volume");
  assert.equal(bark.buildRequest("http://10.0.0.2:8080/bark", "AbCdEf1234567890xyzQ", { title: "T", body: "", level: "active" }).url, "http://10.0.0.2:8080/bark/push");
  const long = JSON.parse(bark.buildRequest(bark.PUBLIC_SERVER, "AbCdEf1234567890xyzQ", { title: "x".repeat(500), body: "y".repeat(5000), level: "active" }).body);
  assert.equal([...long.title].length, 120);
  assert.equal([...long.body].length, 1500);
  assert.throws(() => bark.buildRequest(bark.PUBLIC_SERVER, "bad key!", { title: "T", body: "", level: "active" }), /not a Bark device key/);
});

test("Bark encryption: the vector from Bark's documentation (AES-128-CBC)", () => {
  const e = { algorithm: "aes128", mode: "cbc", key: "1234567890123456" };
  assert.equal(bark.encrypt('{"body": "test", "sound": "birdsong"}', e, "1111111111111111"), "d3QhjQjP5majvNt5CjsvFWwqqj2gKl96RFj5OO+u6ynTt7lkyigDYNA3abnnCLpr");
});

test("Bark encryption: every algorithm and mode decrypts the way the app does; level stays outside", () => {
  const keys = { aes128: "1234567890123456", aes192: "123456789012345678901234", aes256: "12345678901234567890123456789012" };
  for (const algorithm of ["aes128", "aes192", "aes256"]) for (const mode of ["cbc", "ecb", "gcm"]) {
    const enc = { algorithm, mode, key: keys[algorithm] };
    const r = JSON.parse(bark.buildRequest(bark.PUBLIC_SERVER, "AbCdEf1234567890xyzQ", { title: "Hi", body: "secret body", level: "critical", group: "g" }, enc).body);
    assert.deepEqual(Object.keys(r).sort(), (mode === "ecb" ? ["ciphertext", "device_key", "level", "volume"] : ["ciphertext", "device_key", "iv", "level", "volume"]).sort(), `${algorithm}-${mode}`);
    if (mode !== "ecb") assert.equal(r.iv.length, mode === "gcm" ? 12 : 16);
    const inner = JSON.parse(decrypt(r.ciphertext, enc, r.iv));
    assert.deepEqual([inner.title, inner.body, inner.group, inner.level], ["Hi", "secret body", "g", undefined]);
  }
  assert.match(bark.encryptionProblem({ algorithm: "aes256", mode: "cbc", key: "short" }), /exactly 32 characters/);
  assert.match(bark.encryptionProblem({ algorithm: "aes128", mode: "gcm", key: "1234567890123456", iv: "1234567890123456" }), /12 characters/);
  assert.equal(bark.encryptionProblem(null), null);
});

test("Bark answers and pasted addresses", () => {
  assert.deepEqual(bark.parseResponse(200, '{"code":200,"message":"success","timestamp":1}'), { ok: true, code: 200, message: "success" });
  assert.deepEqual(bark.parseResponse(400, '{"code":400,"message":"failed to get device token"}'), { ok: false, code: 400, message: "failed to get device token", retryable: false });
  assert.equal(bark.parseResponse(502, "<html>").retryable, true);
  assert.deepEqual(bark.parseBarkInput("https://api.day.app/AbCdEf1234567890xyzQ/这里改成你自己的推送内容"), { server: "https://api.day.app", key: "AbCdEf1234567890xyzQ" });
  assert.deepEqual(bark.parseBarkInput("http://192.168.1.5:8080/AbCdEf1234567890xyzQ/body"), { server: "http://192.168.1.5:8080", key: "AbCdEf1234567890xyzQ" });
  assert.deepEqual(bark.parseBarkInput("AbCdEf1234567890xyzQ", "https://bark.example.com"), { server: "https://bark.example.com", key: "AbCdEf1234567890xyzQ" });
  assert.throws(() => bark.parseBarkInput("ftp://x/AbCdEf1234567890xyzQ"), /https/);
  assert.deepEqual(bark.parseBarkInput("curl -X GET 'https://api.day.app/AbCdEf1234567890xyzQ/title/body?group=example&ttl=600'"), { server: "https://api.day.app", key: "AbCdEf1234567890xyzQ" });
  assert.throws(() => bark.parseBarkInput("curl -X GET 'https://api.day.app/YOUR_KEY/title/body'"), /no key for api\.day\.app/);
  assert.throws(() => bark.parseBarkInput("http://10.0.0.2:46275/i/vU3tgthBagkFSrMh0FHQnND/YOUR_KEY/title/body"), /pairing address/);
  assert.throws(() => bark.normalizeServer("https://u:p@api.day.app"), /user name/);
  assert.equal(bark.addServerLink("http://192.168.1.5:41000/i/tok"), "bark://addServer?address=http%3A%2F%2F192.168.1.5%3A41000%2Fi%2Ftok");
  assert.equal(bark.egressOf("http://10.0.0.2:8080"), "10.0.0.2:8080");
  assert.equal(bark.egressOf("https://api.day.app"), "api.day.app");
});

test("rate limits: a burst, then one token per period; refunds", () => {
  let now = 0;
  const b = new limits.Buckets(() => now);
  const spec = { perMinute: 10, burst: 5 };
  for (let i = 0; i < 5; i++) assert.equal(b.take("a", spec).ok, true);
  const refused = b.take("a", spec);
  assert.equal(refused.ok, false);
  assert.equal(refused.retryAfterMs, 6000);
  now += 6000;
  assert.equal(b.take("a", spec).ok, true);
  assert.equal(b.take("b", spec).ok, true, "buckets are per key");
  const all = b.takeAll([["c", spec], ["a", spec]]);
  assert.equal(all.ok, false);
  assert.equal(all.key, "a");
  for (let i = 0; i < 5; i++) assert.equal(b.take("c", spec).ok, true, "the refused takeAll gave c its token back");
});

test("quiet hours (across midnight, in the user's time zone) and redaction", () => {
  const at = Date.UTC(2026, 0, 1, 23, 30);
  assert.equal(limits.inWindow({ from: "22:00", to: "07:00" }, at, "UTC"), true);
  assert.equal(limits.inWindow({ from: "22:00", to: "07:00" }, Date.UTC(2026, 0, 1, 12, 0), "UTC"), false);
  assert.equal(limits.inWindow({ from: "22:00", to: "07:00" }, Date.UTC(2026, 0, 1, 15, 30), "Asia/Shanghai"), true, "23:30 in Shanghai");
  assert.equal(limits.inWindow({ from: "09:00", to: "17:00" }, Date.UTC(2026, 0, 1, 9, 0), "UTC"), true);
  assert.equal(limits.inWindow(null, at, "UTC"), false);
  assert.equal(limits.redact("failed to get [AbCdEf1234567890xyzQ] device token", ["AbCdEf1234567890xyzQ", "ab"]), "failed to get [[redacted]] device token");
});

test("sealing between machines: only the receiver opens it; tampering fails", () => {
  const a = sync.newSyncKey(), b = sync.newSyncKey();
  assert.equal(sync.publicOf(b.privatePem), b.publicKey);
  const sealed = sync.seal(JSON.stringify({ d1: { key: "AbCdEf1234567890xyzQ" } }), b.publicKey);
  assert.ok(!JSON.stringify(sealed).includes("AbCdEf"));
  assert.deepEqual(JSON.parse(sync.open(sealed, b.privatePem)), { d1: { key: "AbCdEf1234567890xyzQ" } });
  assert.throws(() => sync.open(sealed, a.privatePem));
  assert.throws(() => sync.open({ ...sealed, ct: Buffer.from("x" + Buffer.from(sealed.ct, "base64").toString("latin1")).toString("base64") }, b.privatePem));
  assert.equal(sync.newer({ rev: 2, revBy: "a" }, { rev: 1, revBy: "z" }), true);
  assert.equal(sync.newer({ rev: 1, revBy: "b" }, { rev: 1, revBy: "a" }), true);
  assert.equal(sync.newer({ rev: 1, revBy: "a" }, { rev: 1, revBy: "b" }), false);
});

test("claims: two machines claim the same event at once — the lower Host ID pushes, the other holds", () => {
  const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222";
  const ca = new sync.Claims(), cb = new sync.Claims();
  ca.mine("e", A); cb.mine("e", B);
  if (cb.ask("e", A).granted === false) ca.ask("e", B);
  if (ca.ask("e", B).granted === false) cb.ask("e", A);
  assert.equal(ca.holds("e", A), true);
  assert.equal(cb.holds("e", B), false);
  // Later the same event on B alone: A's claim stands.
  cb.mine("e", B);
  assert.equal(cb.holds("e", B), false);
});

test("rule texts: what happened, safety, what to do; in English and Chinese", () => {
  const s = rules.syncAlert("sync.failed", { targetId: "notes", detail: "push rejected", errorCode: "PUSH_REJECTED", nextRetryAt: 1 });
  assert.match(s.title.en, /GitHub Sync failed: notes/);
  assert.match(s.body.en, /unchanged/);
  assert.match(s.body.zh, /没有改动/);
  assert.equal(rules.syncAlert("sync.failed", { targetId: "notes", deferred: true }), null);
  assert.equal(rules.pluginAlert("$kernel.plugin.crashed", { plugin: "pkm.phone-notify" }, "pkm.phone-notify"), null, "never about itself");
  assert.equal(rules.actionAlert({ runId: "r", actionId: "a", state: "running" }), null);
  assert.equal(rules.actionAlert({ runId: "r", actionId: "build", state: "failed" }).severity, "error");
  assert.equal(rules.chatAlert({ sessionId: "c1", outcome: "blocked", workItemId: "w" }).place.link, "pkm://chats/c1");
  assert.equal(rules.desktopAlert("desktop.task.changed", { taskId: "t", state: "running" }), null);
  assert.throws(() => rules.checkRulePatch("sync", { level: "loud" }, rules.DEFAULT_RULES.sync), /level/);
  assert.equal(rules.checkRulePatch("approvals", { delayMinutes: 0 }, rules.DEFAULT_RULES.approvals).delayMinutes, 0);
});
