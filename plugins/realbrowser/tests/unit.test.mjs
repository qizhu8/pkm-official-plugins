// L0: the pure parts of pkm.realbrowser — emulation and flag builders, identity store, cookie formats, proxy
// validation and tunnelling, ZIP extraction, engine download/verification, grants and audio helpers.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import zlib from "node:zlib";
import { load } from "./support/load.mjs";
import { startProxy } from "./support/proxy.mjs";

const scratch = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-rb-unit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const identity = (over = {}) => ({ id: "abc", name: "Test", createdAt: 0, updatedAt: 0, burn: false, proxy: null, emulation: {},
  audio: { mute: false, microphone: "ask", camera: "ask", sites: [] }, engine: "bundled", ...over });

test("upload by path: a plain local file of an ordinary folder only; the folder counts for one site, one browser, one hour", async () => {
  const { checkUpload, UploadFolders } = await load("uploads");
  const win = v => checkUpload(v, "win32"), nix = v => checkUpload(v, "linux");
  assert.deepEqual(win("C:\\Users\\me\\OneDrive - Work\\First1k\\Smart_Dutch.tsv"), { ok: true, file: "C:\\Users\\me\\OneDrive - Work\\First1k\\Smart_Dutch.tsv", folder: "C:\\Users\\me\\OneDrive - Work\\First1k" });
  assert.equal(win("C:/Users/me/docs/a.tsv").folder, "C:\\Users\\me\\docs");
  assert.equal(nix("/home/me/docs/a.tsv").folder, "/home/me/docs");
  for (const bad of ["\\\\server\\share\\a.tsv", "//server/share/a.tsv", "\\\\?\\C:\\x\\a.tsv", "a.tsv", "C:a.tsv", "\\x\\a.tsv", "C:\\a.tsv", "C:\\Users\\me\\docs\\..\\.ssh\\id", "C:\\Users\\me\\docs\\a.tsv:x",
    "C:\\Users\\me\\AppData\\Local\\a.db", "C:\\Windows\\win.ini", "C:\\ProgramData\\x\\a", "C:\\Users\\me\\.ssh\\config", "C:\\Users\\me\\PKM\\.pkm\\a", "C:\\Users\\me\\docs\\.env", "C:\\Users\\me\\docs\\NUL", "C:\\Users\\me\\docs\\a.tsv ", "", null, 7])
    assert.equal(win(bad).ok, false, String(bad));
  for (const bad of ["/etc/passwd", "/home/me/.ssh/id_rsa", "/home/me/docs/id_ed25519", "/a.txt", "docs/a.txt", "/home/me/../me/a.txt", "/home/me/a\n.txt"]) assert.equal(nix(bad).ok, false, bad);
  let now = 0;
  const f = new UploadFolders(() => now);
  f.allow("b1", "site.test", "C:\\Docs", 60);
  assert.deepEqual([f.has("b1", "site.test", "c:\\docs"), f.has("b1", "other.test", "C:\\Docs"), f.has("b2", "site.test", "C:\\Docs"), f.has("b1", "site.test", "C:\\Docs\\in")], [true, false, false, false]);
  now = 61 * 60_000;
  assert.equal(f.has("b1", "site.test", "C:\\Docs"), false);
  f.allow("b1", "site.test", "C:\\Docs", 60);
  f.forget("b1");
  assert.equal(f.has("b1", "site.test", "C:\\Docs"), false);
});

test("country presets, emulation commands and the consistency check", async () => {
  const e = await load("emulation");
  const de = e.presetFor("DE");
  assert.deepEqual([de.country, de.locale, de.timezone, de.languages], ["DE", "de-DE", "Europe/Berlin", ["de-DE", "de", "en"]]);
  assert.equal(e.acceptLanguage(de.languages), "de-DE,de,en");
  const ua = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
  const page = Object.fromEntries(e.targetCommands(de, ua, "page"));
  assert.equal(page["Network.setUserAgentOverride"], undefined, "languages stand in the profile: the client hints of the browser stay");
  assert.deepEqual(page["Emulation.setTimezoneOverride"], { timezoneId: "Europe/Berlin" });
  assert.deepEqual(page["Emulation.setLocaleOverride"], { locale: "de-DE" });
  assert.equal(page["Emulation.setGeolocationOverride"].latitude, 52.52);
  // Workers take no locale or geolocation override.
  assert.deepEqual(e.targetCommands(de, ua, "worker").map(c => c[0]), ["Emulation.setTimezoneOverride"]);
  // A custom User-Agent carries client hints for its platform.
  const custom = Object.fromEntries(e.targetCommands({ userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/150.0.1.2 Safari/537.36", uaPlatform: "Windows" }, ua));
  assert.equal(custom["Network.setUserAgentOverride"].platform, "Win32");
  assert.equal(custom["Network.setUserAgentOverride"].userAgentMetadata.platform, "Windows");
  assert.equal(custom["Network.setUserAgentOverride"].userAgentMetadata.fullVersion, "150.0.1.2");
  assert.deepEqual(e.targetCommands({}, ua), [], "nothing to emulate, nothing sent");

  assert.deepEqual(e.validateEmulation(de), []);
  assert.equal(e.validateEmulation({ timezone: "Mars/Base", locale: "x y", country: "ZZ", geolocation: { latitude: 99, longitude: 0 }, webrtc: "leak" }).length, 5);

  const status = checks => Object.fromEntries(checks.map(c => [c.id, c.status]));
  assert.deepEqual(status(e.consistency(de, { exitCountry: "DE", proxy: true })), { timezone: "ok", language: "ok", geolocation: "ok", exit: "ok", webrtc: "ok" });
  const mixed = status(e.consistency({ ...de, timezone: "Asia/Tokyo", languages: ["ja-JP"], geolocation: { latitude: 35.6, longitude: 139.6 } }, { exitCountry: "US", proxy: true }));
  assert.deepEqual(mixed, { timezone: "warn", language: "warn", geolocation: "warn", exit: "warn", webrtc: "ok" });
  assert.equal(status(e.consistency(de, { proxy: false })).exit, "warn", "no proxy: the real IP shows");
  assert.equal(status(e.consistency({ ...de, webrtc: "default" }, { proxy: true, exitCountry: "DE" })).webrtc, "warn", "WebRTC may leak past the proxy");
});

test("launch flags, environment and profile preferences", async () => {
  const f = await load("flags");
  const plain = f.launchArgs(identity(), "/p", {});
  assert.ok(plain.includes("--remote-debugging-pipe") && plain.includes("--user-data-dir=/p"));
  assert.ok(!plain.some(a => /proxy|webrtc|mute|fake|headless/.test(a)), plain.join(" "));
  assert.equal(plain.at(-1), "about:blank");

  const proxied = identity({ proxy: { scheme: "socks5", host: "p.example", port: 1080 }, emulation: { locale: "fr-FR", timezone: "Europe/Paris", userAgent: "UA/1" }, audio: { mute: true, microphone: "ask", camera: "ask", sites: [] } });
  const args = f.launchArgs(proxied, "/p", { bridgePort: 4321, headless: true, tabCapture: true, fakeMicFile: "/m.wav%noloop", extraArgs: ["--autoplay-policy=no-user-gesture-required"] });
  for (const flag of ["--proxy-server=http://127.0.0.1:4321", "--proxy-bypass-list=<-loopback>", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--lang=fr-FR", "--user-agent=UA/1", "--mute-audio", "--headless=new",
    "--auto-accept-this-tab-capture", "--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=/m.wav%noloop", "--autoplay-policy=no-user-gesture-required"])
    assert.ok(args.includes(flag), `missing ${flag}`);
  assert.ok(!args.some(a => a.includes("p.example")), "the real proxy (and its credentials) never reach the command line");

  assert.deepEqual(f.launchEnv(proxied, "linux"), { TZ: "Europe/Paris", LANGUAGE: "fr_FR" });
  assert.deepEqual(f.launchEnv(identity({ audio: { mute: false, outputDevice: "sink1", inputDevice: "src1", microphone: "ask", camera: "ask", sites: [] } }), "linux"), { PULSE_SINK: "sink1", PULSE_SOURCE: "src1" });
  assert.deepEqual(f.launchEnv(proxied, "win32"), { TZ: "Europe/Paris" });

  const prefs = f.preferencesPatch(identity({ proxy: { scheme: "http", host: "h", port: 1 }, emulation: { languages: ["de-DE", "en"] },
    audio: { mute: false, microphone: "block", camera: "ask", sites: [{ origin: "https://meet.example", microphone: "allow" }] } }));
  assert.equal(prefs.intl.accept_languages, "de-DE,en");
  assert.equal(prefs.webrtc.ip_handling_policy, "disable_non_proxied_udp");
  assert.equal(prefs.profile.default_content_setting_values.media_stream_mic, 2);
  assert.deepEqual(prefs.profile.content_settings.exceptions.media_stream_mic, { "https://meet.example,*": { setting: 1, last_modified: "0" } });
  assert.deepEqual(f.mergePrefs({ a: { b: 1, c: 2 }, d: [1] }, { a: { b: 3 }, d: [2] }), { a: { b: 3, c: 2 }, d: [2] });

  assert.ok(f.launchArgs(identity(), "/p", { passwordStore: "basic" }).includes("--password-store=basic"));
  assert.equal(f.linuxSecretService(() => null), false);
  assert.equal(f.linuxSecretService(() => ":1.5 1234 gnome-keyring-d user :1.5 user@1000.service - -\norg.freedesktop.secrets 1234 gnome-keyring-d"), true);
  assert.equal(f.linuxSecretService(() => "org.freedesktop.Notifications 99 dunst"), false);
  assert.equal(f.hasDisplay({}, "linux"), false, "Remote-SSH Linux: no desktop, windows go through Portal");
  assert.equal(f.hasDisplay({ WAYLAND_DISPLAY: "wayland-0" }, "linux"), true);
  assert.equal(f.hasDisplay({}, "win32"), true);
  assert.throws(() => f.checkExtraArgs(["--remote-debugging-port=9222"]), /may only hold/);
  assert.throws(() => f.checkExtraArgs(["--load-extension=/x"]), /may only hold/);
});

test("identity store: create, update, clone (profile copied, locks skipped), rename, wipe, delete", async t => {
  const { IdentityStore, dirSize } = await load("identities");
  const dir = scratch(t);
  const store = new IdentityStore(dir);
  assert.deepEqual(store.list(), []);
  const a = store.create({ name: "  Work DE ", emulation: { country: "DE", timezone: "Europe/Berlin" }, proxy: { scheme: "socks5", host: "10.0.0.1", port: 1080, username: "u" } });
  assert.equal(a.name, "Work DE");
  assert.equal(a.proxy.hasPassword, false);
  assert.ok(fs.statSync(store.profileDir(a.id)).isDirectory());
  assert.throws(() => store.create({ name: "" }), /name/);
  assert.throws(() => store.create({ name: "x", proxy: { scheme: "ftp", host: "h", port: 0 } }), /scheme.*port/);
  assert.throws(() => store.create({ name: "x", emulation: { timezone: "Nowhere/City" } }), /time zone/);
  assert.throws(() => store.create({ name: "x", audio: { sites: [{ origin: "https://a.example/path" }] } }), /origin/);
  assert.throws(() => store.get("../etc"), /no identity/);

  fs.mkdirSync(path.join(store.profileDir(a.id), "Default"), { recursive: true });
  fs.writeFileSync(path.join(store.profileDir(a.id), "Default", "Cookies"), "cookie-db");
  fs.writeFileSync(path.join(store.profileDir(a.id), "SingletonLock"), "lock");
  const b = store.clone(a.id);
  assert.equal(b.name, "Work DE (copy)");
  assert.equal(fs.readFileSync(path.join(store.profileDir(b.id), "Default", "Cookies"), "utf8"), "cookie-db");
  assert.ok(!fs.existsSync(path.join(store.profileDir(b.id), "SingletonLock")));
  assert.ok(dirSize(store.dir) >= 9);

  const renamed = store.rename(b.id, "Shop US");
  assert.equal(store.get(b.id).name, "Shop US");
  assert.ok(renamed.updatedAt >= renamed.createdAt);
  assert.equal(store.update(a.id, { proxy: null }).proxy, null);
  store.wipeProfile(a.id);
  assert.deepEqual(fs.readdirSync(store.profileDir(a.id)), []);
  const burn = store.create({ name: "Private", burn: true });
  assert.deepEqual(store.list().map(i => [i.name, i.burn]), [["Work DE", false], ["Shop US", false], ["Private", true]]);
  store.delete(b.id);
  assert.ok(!fs.existsSync(path.join(store.dir, b.id)));
  assert.equal(store.list().length, 2);
  assert.ok(burn.id);
  assert.ok(!fs.readFileSync(path.join(store.dir, a.id, "identity.json"), "utf8").includes("password"));
});

test("cookies: JSON (CDP and extension exports) and Netscape round trips", async () => {
  const c = await load("cookies");
  const list = [
    { name: "sid", value: "abc", domain: ".example.com", path: "/", expires: 2000000000, httpOnly: true, secure: true, sameSite: "Lax" },
    { name: "pref", value: "x=1", domain: "www.example.com", path: "/app", expires: -1, httpOnly: false, secure: false },
  ];
  assert.throws(() => c.parseJson(JSON.stringify([{ name: "a", value: "b;c", domain: "x.com" }])), /bad value/);
  const json = c.parseCookies(c.toJson(list));
  assert.deepEqual(json, list);
  const netscape = c.toNetscape(list);
  assert.match(netscape, /^#HttpOnly_\.example\.com\tTRUE\t\/\tTRUE\t2000000000\tsid\tabc$/m);
  assert.match(netscape, /^www\.example\.com\tFALSE\t\/app\tFALSE\t0\tpref\tx=1$/m);
  assert.deepEqual(c.parseCookies(netscape), list.map(x => ({ ...x, sameSite: undefined })).map(({ sameSite, ...x }) => x));
  // EditThisCookie / Cookie-Editor shape.
  const ext = c.parseJson(JSON.stringify([{ name: "t", value: "1", domain: "shop.example", hostOnly: false, expirationDate: 1999999999.5, sameSite: "no_restriction", session: false }]));
  assert.deepEqual(ext, [{ name: "t", value: "1", domain: ".shop.example", path: "/", expires: 1999999999, httpOnly: false, secure: false, sameSite: "None" }]);
  assert.throws(() => c.parseNetscape("a\tb\tc"), /7 tab-separated/);
  assert.throws(() => c.parseJson("{}"), /list of cookies/);
  assert.deepEqual(c.forHost(list, "app.example.com").map(x => x.name), ["sid"]);
  assert.deepEqual(c.forHost(list, "www.example.com").map(x => x.name), ["sid", "pref"]);
  assert.deepEqual(c.toCdp(list[1]), { name: "pref", value: "x=1", domain: "www.example.com", path: "/app", secure: false, httpOnly: false });
});

/** A server that answers every request with JSON { ip, country, path }. */
async function echoServer(t, country = "DE") {
  const server = http.createServer((req, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ ip: "203.0.113.7", country, path: req.url })); });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return server.address().port;
}

test("proxies: validation, tunnels through HTTP and SOCKS5 with credentials, the loopback bridge and the exit check", async t => {
  const p = await load("proxy");
  assert.deepEqual(p.validateProxy({ scheme: "socks5", host: "proxy.example", port: 1080 }), []);
  assert.equal(p.validateProxy({ scheme: "socks4", host: "bad host", port: 70000, username: "a:b" }).length, 4);
  assert.deepEqual(p.parseProxyUrl("socks5://ada:s%40cret@10.1.2.3:9050"), { proxy: { scheme: "socks5", host: "10.1.2.3", port: 9050, username: "ada", hasPassword: true }, password: "s@cret" });
  assert.equal(p.proxyLabel({ scheme: "http", host: "::1", port: 8080, username: "u" }), "http://u@[::1]:8080");

  const echo = await echoServer(t);
  const proxy = await startProxy({ hosts: { "ip.test": { host: "127.0.0.1", port: echo } }, user: "ada", password: "pw" });
  t.after(() => proxy.close());
  for (const scheme of ["http", "socks5"]) {
    const upstream = { scheme, host: "127.0.0.1", port: scheme === "http" ? proxy.httpPort : proxy.socksPort, username: "ada" };
    const exit = await p.checkExit(upstream, "pw", "http://ip.test/json");
    assert.deepEqual([exit.ok, exit.ip, exit.country], [true, "203.0.113.7", "DE"], `${scheme}: ${exit.error}`);
    const wrong = await p.checkExit(upstream, "nope", "http://ip.test/json");
    assert.equal(wrong.ok, false);
    assert.match(wrong.error, scheme === "http" ? /407/ : /user name or password/);
  }
  assert.ok(proxy.seen.every(s => s === "ip.test:80"), "the proxy resolved the name (no local DNS)");

  // The bridge: Chromium speaks plain HTTP proxy to 127.0.0.1; the bridge adds the SOCKS5 credentials.
  const bridge = await p.startBridge({ scheme: "socks5", host: "127.0.0.1", port: proxy.socksPort, username: "ada" }, async () => "pw", () => {});
  t.after(() => bridge.close());
  const viaBridge = await new Promise((resolve, reject) => {
    const s = net.connect(bridge.port, "127.0.0.1", () => s.write("GET http://ip.test/abs?x=1 HTTP/1.1\r\nHost: ip.test\r\nProxy-Connection: keep-alive\r\n\r\n"));
    let out = "";
    s.on("data", d => { out += d; }).on("end", () => resolve(out)).on("error", reject);
  });
  assert.match(viaBridge, /"path":"\/abs\?x=1"/);
  const tunnelled = await p.checkExit({ scheme: "http", host: "127.0.0.1", port: bridge.port }, undefined, "http://ip.test/via-connect");
  assert.equal(tunnelled.ok, true, tunnelled.error);
  assert.equal(bridge.connections, 2);
});

/** A ZIP with a stored file, a deflated executable, a directory and a relative symlink (Unix "made by"). */
function makeZip(entries) {
  const locals = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const raw = Buffer.from(e.data ?? "");
    const data = e.deflate ? zlib.deflateRawSync(raw) : raw;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(e.deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE((3 << 8) | 20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(e.deflate ? 8 : 0, 10);
    c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(((e.mode ?? 0o100644) << 16) >>> 0, 38); c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

test("ZIP extraction: modes, symlinks, and entries that try to escape", async t => {
  const { extractZip } = await load("zip");
  const dir = scratch(t);
  const zip = path.join(dir, "a.zip");
  fs.writeFileSync(zip, makeZip([
    { name: "eng/", mode: 0o040755 },
    { name: "eng/chrome", data: "#!/bin/sh\necho hi\n".repeat(50), deflate: true, mode: 0o100755 },
    { name: "eng/README", data: "plain" },
    { name: "eng/current", data: "chrome", mode: 0o120777 },
  ]));
  assert.equal(await extractZip(zip, path.join(dir, "out")), 2);
  assert.equal(fs.readFileSync(path.join(dir, "out/eng/chrome"), "utf8").length, 900);
  assert.ok(fs.statSync(path.join(dir, "out/eng/chrome")).mode & 0o100);
  assert.equal(fs.readlinkSync(path.join(dir, "out/eng/current")), "chrome");
  fs.writeFileSync(zip, makeZip([{ name: "../evil", data: "x" }]));
  await assert.rejects(extractZip(zip, path.join(dir, "out2")), /outside the destination/);
  fs.writeFileSync(zip, makeZip([{ name: "link", data: "/etc/passwd", mode: 0o120777 }]));
  await assert.rejects(extractZip(zip, path.join(dir, "out3")), /points outside/);
});

test("engine: nothing without the user's confirmed size; pinned SHA-256 decides; remove frees it", async t => {
  const engine = await load("engine");
  const dir = scratch(t);
  const zip = makeZip([{ name: "chrome-test/", mode: 0o040755 }, { name: "chrome-test/chrome", data: "binary", deflate: true, mode: 0o100755 }]);
  engine.ENGINE.platforms.test = { sha256: createHash("sha256").update(zip).digest("hex"), bytes: zip.length, executable: "chrome-test/chrome" };
  let fetched = 0;
  const fetchImpl = async url => { fetched++; assert.match(url, /\/159\.0\.8154\.112\/test\/chrome-test\.zip$/); return new Response(zip); };
  assert.equal(engine.status(dir, "test").installed, false);
  await assert.rejects(engine.download(dir, { key: "test", confirmBytes: 1, fetchImpl }), e => e.code === "CONFIRM_REQUIRED" && e.bytes === zip.length);
  assert.equal(fetched, 0, "no confirmation, no request");
  assert.ok(!fs.existsSync(engine.engineRoot(dir)), "nothing written either");

  const s = await engine.download(dir, { key: "test", confirmBytes: zip.length, fetchImpl });
  assert.equal(s.installed, true);
  assert.equal(fs.readFileSync(s.executable, "utf8"), "binary");
  assert.equal(s.download.phase, "done");
  assert.deepEqual(fs.readdirSync(engine.engineRoot(dir)), ["159.0.8154.112-test"], "no partial files left");

  engine.remove(dir);
  assert.equal(engine.status(dir, "test").installed, false);
  const tampered = Buffer.from(zip); tampered[40] ^= 1;
  await assert.rejects(engine.download(dir, { key: "test", confirmBytes: zip.length, fetchImpl: async () => new Response(tampered) }), /verification failed/);
  assert.deepEqual(fs.readdirSync(engine.engineRoot(dir)), [], "a failed download leaves nothing behind");
  assert.equal(engine.platformKey("linux", "x64"), "linux64");
  assert.equal(engine.platformKey("win32", "arm64"), "win64");
  assert.equal(engine.platformKey("darwin", "arm64"), "mac-arm64");
  assert.equal(engine.platformKey("freebsd", "x64"), null);
  for (const pin of Object.values(engine.ENGINE.platforms)) assert.match(pin.sha256, /^[0-9a-f]{64}$/);
});

test("agent grants: off by default, scoped, time-limited, revocable; audit redaction", async () => {
  const { Grants, redact } = await load("agent");
  let now = 1_000_000;
  const g = new Grants(() => now);
  assert.equal(g.find("id1", "w1", "control"), null);
  assert.throws(() => g.grant({ identityId: "id1", minutes: 0 }, "user:local"), /minutes/);
  assert.throws(() => g.grant({ identityId: "id1", kinds: ["root"], minutes: 5 }, "user:local"), /kinds/);
  const window = g.grant({ identityId: "id1", windowId: "w1", kinds: ["audio"], minutes: 10 }, "user:local");
  assert.deepEqual(window.kinds, ["control", "audio"], "audio implies control");
  assert.ok(g.find("id1", "w1", "audio"));
  assert.equal(g.find("id1", "w2", "control"), null, "another window of the identity is not covered");
  assert.equal(g.find("id1", "w1", "cookies"), null);
  g.grant({ identityId: "id1", minutes: 5 }, "user:local");
  assert.ok(g.find("id1", "w2", "control"), "an identity grant covers every window");
  assert.deepEqual(g.covers("id1", "w1").kinds.sort(), ["audio", "control"]);
  now += 6 * 60_000;
  assert.equal(g.find("id1", "w2", "control"), null, "expired");
  assert.ok(g.find("id1", "w1", "control"));
  assert.equal(g.revoke({ windowId: "w1" }), 1);
  assert.deepEqual(g.active(), []);
  assert.deepEqual(redact({ actions: [{ type: "type", text: "secret" }], cookies: [{ value: "v" }] }), { actions: [{ type: "type", text: "<6 characters>" }], cookies: [{ value: "<1 characters>" }] });
});

test("audio helpers: WAV writing and parsing, tone detection", async () => {
  const a = await load("audio");
  const wav = a.toneWav(440, 0.5, 16000);
  const parsed = a.parseWav(wav);
  assert.deepEqual([parsed.sampleRate, parsed.channels, parsed.bits, parsed.data.length], [16000, 1, 16, 16000]);
  assert.ok(a.toneStrength(parsed.data, 16000, 440) > 0.8);
  assert.ok(a.toneStrength(parsed.data, 16000, 880) < 0.05);
  assert.throws(() => a.parseWav(Buffer.from("OggS....")), /not a WAV/);
});

test("new sites: site of a URL, user input, approvals per identity, grants that allow any site", async () => {
  const { siteOf, parseSite, SiteApprovals } = await load("sites");
  assert.equal(siteOf("https://www.example.com/x?y"), "example.com");
  assert.equal(siteOf("https://a.b.example.co.uk/"), "example.co.uk");
  assert.equal(siteOf("http://127.0.0.1:8080/"), "127.0.0.1");
  assert.equal(siteOf("http://[::1]:9/"), "[::1]");
  assert.equal(siteOf("http://localhost:3000/"), "localhost");
  assert.equal(siteOf("about:blank"), null);
  assert.equal(siteOf("chrome://settings"), null);
  assert.equal(parseSite("WWW.Example.com"), "example.com");
  assert.equal(parseSite("https://mail.example.org/inbox"), "example.org");
  assert.throws(() => parseSite("not a site"), /not a site/);
  const approvals = new SiteApprovals();
  approvals.approve("id1", "example.com");
  assert.ok(approvals.has("id1", "example.com") && !approvals.has("id2", "example.com"), "per identity");
  approvals.remove("id1");
  assert.deepEqual(approvals.list("id1"), []);
  const { Grants } = await load("agent");
  const g = new Grants();
  assert.equal(g.grant({ identityId: "id1", minutes: 5 }, "user:local").sites, "ask", "asking is the default");
  assert.equal(g.anySite("id1", "w1"), false);
  g.grant({ identityId: "id1", windowId: "w1", minutes: 5, sites: "any" }, "user:local");
  assert.ok(g.anySite("id1", "w1") && !g.anySite("id1", "w2"));
  assert.throws(() => g.grant({ identityId: "id1", minutes: 5, sites: "some" }, "user:local"), /sites is ask or any/);
});

test("agent microphone: any PCM WAV becomes 16-bit mono chunks of bounded size", async () => {
  const { micChunks } = await load("mic");
  const a = await load("audio");
  const stereo = Buffer.concat([a.wavHeader(8, 8000, 2), Buffer.from([0x10, 0x00, 0x30, 0x00, 0xf0, 0xff, 0xd0, 0xff])]);
  const s = micChunks(stereo);
  assert.deepEqual([s.rate, s.seconds], [8000, 2 / 8000]);
  assert.deepEqual([...new Int16Array(new Uint8Array(Buffer.from(s.chunks[0], "base64")).buffer)], [0x20, -0x20], "channels averaged");
  const long = micChunks(a.toneWav(440, 1, 48_000), 10_000);
  assert.equal(long.chunks.length, Math.ceil(96_000 / 10_000));
  assert.ok(long.chunks.every(c => Buffer.from(c, "base64").length <= 10_000));
  assert.throws(() => micChunks(Buffer.from("nope")), /not a WAV/);
});

test("live view input: key down/up with text, drags carry the held button", async () => {
  const { inputCommands } = await load("live");
  const keys = inputCommands([{ type: "key", action: "down", key: "a", code: "KeyA", keyCode: 65, text: "a" }, { type: "key", action: "up", key: "a", code: "KeyA", keyCode: 65 }]);
  assert.deepEqual(keys.map(([, p]) => p.type), ["keyDown", "keyUp"]);
  assert.equal(keys[0][1].text, "a");
  assert.equal(inputCommands([{ type: "key", key: "Enter" }]).length, 2, "without action: a press");
  assert.equal(inputCommands([{ type: "key", action: "down", key: "c", modifiers: 2 }])[0][1].type, "rawKeyDown", "Ctrl+C has no text");
  assert.throws(() => inputCommands([{ type: "key", action: "hold", key: "a" }]), /down or up/);
  const [[, move]] = inputCommands([{ type: "mouse", action: "move", x: 5, y: 6, buttons: 1 }]);
  assert.deepEqual([move.button, move.buttons], ["left", 1]);
  const [[, plain]] = inputCommands([{ type: "mouse", action: "move", x: 5, y: 6, button: "none", buttons: 0 }]);
  assert.equal(plain.button, "none");
});

test("bookmarks: folders, moves, Netscape HTML round trip, Chrome files, no javascript: addresses", async t => {
  const b = await load("bookmarks");
  const dir = scratch(t);
  const s = new b.BookmarkStore(path.join(dir, "bookmarks.json"));
  const news = s.add({ title: "News", url: "news.example.com" });
  assert.equal(news.url, "https://news.example.com/");
  const folder = s.add({ folder: true, title: "Work" });
  s.add({ parentId: folder.id, title: "Docs <&>", url: "https://docs.example.com/a?b=1&c=<x>" });
  s.move(news.id, folder.id, 0);
  assert.deepEqual(s.get().bar.map(x => x.title), ["Work"]);
  assert.deepEqual(s.get().bar[0].children.map(x => x.title), ["News", "Docs <&>"]);
  assert.throws(() => s.move(folder.id, folder.id, 0), /into itself/);
  assert.throws(() => s.add({ url: "javascript:alert(1)" }), /http/);
  assert.equal(s.byUrl("https://news.example.com/").length, 1);
  assert.equal(new b.BookmarkStore(path.join(dir, "bookmarks.json")).size(), 3, "kept on disk");

  const html = b.toHtml(s.get());
  assert.match(html, /PERSONAL_TOOLBAR_FOLDER/);
  assert.match(html, /b=1&amp;c=%3Cx%3E" ADD_DATE="\d+">Docs &lt;&amp;&gt;</);
  const back = b.parseHtml(html);
  assert.equal(back.tree.bar[0].title, "Work");
  assert.equal(back.tree.bar[0].children[1].url, "https://docs.example.com/a?b=1&c=%3Cx%3E");
  assert.equal(back.tree.bar[0].children[1].title, "Docs <&>");
  const firefox = b.parseHtml(`<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3>Bookmarks Toolbar</H3><DL><p><DT><A HREF="https://a.example/">A &amp; B</A><DT><A HREF="javascript:void(0)">Let</A></DL><p><DT><A HREF="https://c.example/">C</A></DL>`);
  assert.deepEqual(firefox.tree.bar.map(x => x.title), ["A & B"]);
  assert.deepEqual(firefox.tree.other.map(x => x.title), ["C"]);
  assert.equal(firefox.skipped, 1);
  assert.throws(() => b.parseHtml("hello"), /not a bookmarks file/);

  const chrome = b.parseChrome(JSON.stringify({ roots: { bookmark_bar: { children: [{ type: "url", name: "G", url: "https://g.example/", date_added: "13300000000000000" }, { type: "folder", name: "F", children: [{ type: "url", name: "H", url: "chrome://settings" }] }] },
    other: { children: [{ type: "url", name: "O", url: "https://o.example/" }] }, synced: { name: "Mobile", children: [] } } }));
  assert.deepEqual(chrome.tree.bar.map(x => x.title), ["G", "F"]);
  assert.equal(chrome.skipped, 1);
  assert.ok(chrome.tree.bar[0].addedAt > Date.UTC(2020, 0, 1), "Chrome's 1601-based microseconds");
  assert.equal(s.put("other", chrome.tree.bar), 2);
  assert.deepEqual(b.search(s.get(), "g.example").map(x => x.folder), ["Other bookmarks"]);
  // Bookmark files of Chrome / Edge profiles are found per platform.
  const home = path.join(dir, "home");
  fs.mkdirSync(path.join(home, ".config/google-chrome/Profile 1"), { recursive: true });
  fs.writeFileSync(path.join(home, ".config/google-chrome/Profile 1/Bookmarks"), "{}");
  assert.deepEqual(b.browserBookmarkFiles(home, "linux", {}).map(x => [x.browser, x.profile]), [["Chrome", "Profile 1"]]);
});

test("activity: visits, network log, HAR without secrets, one timeline of agents and the user", async t => {
  const a = await load("activity");
  const dir = scratch(t);
  const log = new a.IdentityLog(path.join(dir, "activity.json"));
  log.visit({ at: 1000, url: "https://a.example/", title: "", tab: "T1", by: "user", kind: "navigate" });
  log.visit({ at: 1500, url: "https://a.example/", title: "", tab: "T1", by: "user", kind: "navigate" });
  log.visit({ at: 3000, url: "https://b.example/", title: "", tab: "T2", by: "mcp:copilot", kind: "navigate" });
  log.title("T2", "https://b.example/", "Bee");
  assert.equal(log.visits.length, 2, "a load reported twice counts once");
  log.flush();
  assert.equal(new a.IdentityLog(path.join(dir, "activity.json")).visits[1].title, "Bee");

  const net = new a.NetworkLog();
  net.event("S", "T1", "Network.requestWillBeSent", { requestId: "1", timestamp: 10, wallTime: 1700000000, type: "Document", request: { method: "GET", url: "https://a.example/?q=1", headers: { Cookie: "sid=secret", Accept: "*/*" } } }, "user");
  net.event("S", "T1", "Network.responseReceived", { requestId: "1", type: "Document", response: { status: 200, statusText: "OK", mimeType: "text/html", headers: { "Set-Cookie": "sid=new", "Content-Type": "text/html" } } }, "user");
  net.event("S", "T1", "Network.loadingFinished", { requestId: "1", timestamp: 10.25, encodedDataLength: 1234 }, "user");
  const [e] = net.list();
  assert.deepEqual([e.status, e.size, e.ms], [200, 1234, 250]);
  const har = a.toHar(net.list(), { secrets: false, creator: "x", version: "1" });
  const entry = har.log.entries[0];
  assert.deepEqual(entry.request.headers.map(h => h.name), ["Accept"]);
  assert.deepEqual(entry.response.headers.map(h => h.name), ["Content-Type"]);
  assert.deepEqual(entry.request.queryString, [{ name: "q", value: "1" }]);
  assert.equal(a.toHar(net.list(), { secrets: true, creator: "x", version: "1" }).log.entries[0].request.headers.length, 2);

  const items = a.timeline({ audit: [{ at: 2000, actor: "mcp:copilot", op: "navigate", tab: "T2", outcome: "ok" }, { at: 2500, actor: "user:local", op: "cookies.reveal", outcome: "done" }], visits: log.visits, downloads: [] });
  assert.deepEqual(items.map(i => [i.kind, i.agent]), [["visit", true], ["cookies.reveal", false], ["navigate", true], ["visit", false]]);
  assert.deepEqual(a.timeline({ audit: [], visits: log.visits, downloads: [] }, { who: "agents" }).map(i => i.tab), ["T2"]);
  assert.deepEqual(a.timeline({ audit: [], visits: log.visits, downloads: [] }, { tab: "T1" }).length, 1);
});

test("activity: redirects and sign-in steps are one visit; addresses of a sign-in are kept without their parameters", async t => {
  const a = await load("activity");
  const log = new a.IdentityLog(path.join(scratch(t), "activity.json"));
  const s = n => n * 1000;
  const teams = "https://teams.cloud.microsoft/", login = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=1&login_hint=ada%40example.com&code_challenge=x";
  // Opening Teams with a sign-in, as a user saw it: eleven rows in three minutes.
  for (const [at, url, title] of [[0, "https://teams.microsoft.com/v2/", "Microsoft Teams"], [5, login, "Sign in to your account"], [57, login, ""], [57.5, "https://teams.microsoft.com/v2/?code=abc&state=1", ""], [57.9, `${teams}?loginHint=ada%40example.com`, ""],
    [58, teams, "Microsoft Teams"], [62, `${teams}?a=1`, ""], [105, login, "Sign in to your account"], [115, "https://login.microsoft.com/consumers/fido/get?x=1", ""], [127, login, ""], [127.5, teams, "Microsoft Teams"], [152, `${teams}#/chat`, ""]])
    log.visit({ at: s(at), url, title, tab: "T1", by: "user", kind: "navigate" });
  log.visit({ at: s(400), url: "https://news.example/today?ref=1", title: "", tab: "T1", by: "user", kind: "navigate" });
  log.visit({ at: s(130), url: "https://other.example/", title: "Other", tab: "T2", by: "user", kind: "navigate" });
  const items = a.timeline({ audit: [], visits: log.visits, downloads: [] });
  assert.deepEqual(items.map(i => [i.what, i.steps?.length ?? 1, i.at]), [["news.example/today", 1, s(400)], ["Microsoft Teams", 12, s(152)], ["Other", 1, s(130)]]);
  assert.doesNotMatch(JSON.stringify(log.visits), /code_challenge|login_hint|code=abc|fido\/get\?/, "one-time codes and accounts are not written down");
  assert.ok(items.every(i => !/[?#]|https?:/.test(i.what) && (i.steps ?? []).every(x => !/[?#]|https?:/.test(x.what))), "no parameters in what is shown");
  assert.equal(items[1].steps.filter(x => x.signIn).length, 5);
  // The row keeps its key while the visit goes on.
  log.visit({ at: s(200), url: `${teams}?b=2`, title: "", tab: "T1", by: "user", kind: "navigate" });
  assert.ok(a.timeline({ audit: [], visits: log.visits.slice(0, 12), downloads: [] }).some(i => i.id === items[1].id));
  // Both logs are bounded by size too.
  for (let i = 0; i < 1000; i++) log.visit({ at: s(1000 + i * 10), url: `https://big.example/${i}/${"x".repeat(4000)}`, title: "", tab: "T1", by: "user", kind: "navigate" });
  assert.ok(JSON.stringify(log.visits).length < 1.2 * 1024 * 1024);
  const net = new a.NetworkLog();
  for (let i = 0; i < 1000; i++) net.event("S", "T1", "Network.requestWillBeSent", { requestId: String(i), timestamp: i, type: "XHR", request: { method: "GET", url: "https://a.example/", headers: { big: "x".repeat(8000) } } }, "user");
  assert.ok(net.bytes <= 4 * 1024 * 1024 && net.list().length < 600 && net.list().at(-1).id === "S:999", `${net.list().length} entries, ${net.bytes} bytes`);
  net.clear();
  assert.equal(net.bytes, 0);
});

test("DevTools messages queued while one is being written go out together, in order", async () => {
  const { Cdp } = await load("cdp");
  const writes = [];
  let release;
  const cdp = new Cdp(text => { writes.push(text.split("\0").filter(Boolean).map(m => JSON.parse(m).method)); return writes.length === 1 ? new Promise(r => { release = r; }) : Promise.resolve(); });
  const answers = ["A", "B", "C"].map(m => cdp.send(m));
  release();
  await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(writes, [["A"], ["B", "C"]]);
  cdp.feed(Buffer.from([1, 2, 3].map(id => JSON.stringify({ id, result: { id } }) + "\0").join("")));
  assert.deepEqual(await Promise.all(answers), [{ id: 1 }, { id: 2 }, { id: 3 }]);
});

test("hidden browsers: restarted when large and idle, closed when nobody uses them; memory from tasklist", async () => {
  const m = await load("memory");
  const min = 60_000, now = 1e9, quiet = { bytes: 2e9, overSince: now - 4 * min, lastUse: now - 5 * min, lastRestart: 0, granted: true };
  assert.equal(m.judge(quiet, now), "restart");
  for (const [why, change] of Object.entries({ "not large any more": { overSince: null }, "only just": { overSince: now - min }, "used just now": { lastUse: now - min }, "restarted within the hour": { lastRestart: now - 30 * min } }))
    assert.equal(m.judge({ ...quiet, ...change }, now), "keep", why);
  assert.equal(m.judge({ ...quiet, overSince: null, lastUse: now - 61 * min }, now), "keep", "an agent may still use it");
  assert.equal(m.judge({ ...quiet, overSince: null, lastUse: now - 61 * min, granted: false }, now), "close");
  const csv = '"msedge.exe","100","Console","1","312,456 K"\r\n"msedge.exe","101","Console","1","98.304 K"\r\n"other.exe","102","Console","1","5 K"\r\n';
  assert.deepEqual([...m.parseTasklist(csv, new Set([100, 101]))], [[100, 312456 * 1024], [101, 98304 * 1024]]);
  // Windows' own counters: private memory, and what was asked for.
  assert.match(m.privateQuery([100, 101]), /-Filter "IDProcess=100 or IDProcess=101"/);
  assert.deepEqual(m.parsePrivate("100 50000000 90000000\r\n101 1000 2000\r\n102 7 7\r\nGet-CimInstance : Access denied\r\n", new Set([100, 101])), { bytes: new Map([[100, 50000000], [101, 1000]]), commit: 90002000 });
});

test("the browser of a plugin: its limit follows what it needs, and it is not restarted over and over", async () => {
  const m = await load("memory"), min = 60_000, hour = 60 * min, now = 100 * hour;
  assert.deepEqual([null, 0.6e9, 1.4e9, 2.9e9].map(m.appLimit), [3e9, 1.5e9, 1.4 * 1.4e9, 3e9]);
  const over = { overSince: now - 4 * min, lastRestart: 0 };
  assert.deepEqual([{ ...over, overSince: null }, { ...over, overSince: now - min }, over, { ...over, lastRestart: now - 5 * hour }, { ...over, lastRestart: now - 7 * hour }].map(s => m.judgeApp(s, now)), ["keep", "keep", "restart", "stop", "restart"]);
});

test("installed browsers: Edge first on Windows, none twice", async t => {
  const e = await load("engine"), dir = scratch(t), put = p => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), ""); };
  put("Google/Chrome/Application/chrome.exe"); put("Microsoft/Edge/Application/msedge.exe");
  assert.deepEqual(e.systemBrowsers("win32", { PROGRAMFILES: dir, "PROGRAMFILES(X86)": dir }).map(b => b.kind), ["edge", "chrome"]);
});

test("programs: whose a profile is, what opens a new browser, and one profile folder each", async t => {
  const p = await load("programs"), { IdentityStore } = await load("identities"), dir = scratch(t);
  const edge = { kind: "edge", path: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe" }, chrome = { kind: "chrome", path: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" };
  assert.deepEqual(p.programs(dir, [edge, { ...edge, path: "D:\\msedge.exe" }, chrome]).map(x => x.id), ["edge", "chrome", "bundled"], "each once, the download last");
  // Edge signs in with the Windows account by itself: not for a browser that is meant to be separate.
  const fresh = (separate, list, platform) => p.programForNew(dir, separate, list, platform);
  assert.deepEqual([fresh(false, [edge, chrome], "win32"), fresh(true, [edge, chrome], "win32"), fresh(true, [edge], "win32"), fresh(true, [edge], "linux"), fresh(false, [], "win32")], ["edge", "chrome", "bundled", "edge", "bundled"]);
  // The version a profile was left with says whether Edge or a Chrome opened it last.
  const profile = v => { const d = path.join(dir, `p-${v}`); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, "Last Version"), v); return d; };
  for (const [v, who] of [["159.0.4402.72", "edge"], ["159.0.8154.112", "not-edge"], ["120.0.2210.61", "edge"], ["120.0.6099.71", "not-edge"], ["junk", null]]) assert.equal(p.lastOpenedBy(profile(v)), who, v);
  const adopt = (i, v) => p.adopt(dir, { engine: "system", ...i }, profile(v), [edge, chrome]);
  assert.deepEqual(adopt({ systemBrowser: edge.path }, "159.0.4402.72"), { profileOf: "edge", program: "edge" });
  assert.deepEqual(adopt({}, "159.0.4402.72"), { profileOf: "edge", program: "edge" }, "automatic");
  assert.deepEqual(adopt({ systemBrowser: chrome.path }, "159.0.4402.72"), { profileOf: "edge", program: "chrome" }, "switched in 0.8.0, not opened since: Edge's sign-ins are safe");
  assert.deepEqual(adopt({ systemBrowser: edge.path }, "159.0.8154.112"), { profileOf: "chrome", program: "edge" });
  assert.deepEqual(adopt({ engine: "bundled" }, "159.0.4402.72"), { profileOf: "edge", program: "edge" }, "Edge stood in for an engine that was never downloaded");
  assert.equal(p.programId({ engine: "system", systemBrowser: "C:\\gone\\chrome.exe" }, [edge]), "chrome", "a program that is gone is not another one");

  const store = new IdentityStore(dir), i = store.create({ name: "Teams", engine: "system" }), at = (...a) => path.basename(store.profileDir(i.id, ...a));
  assert.equal(at("chrome"), "profile", "nobody's yet");
  store.update(i.id, { program: "edge", profileOf: "edge" });
  assert.deepEqual([at(), at("chrome"), at("bundled")], ["profile", "profile-chrome", "profile-bundled"]);
  store.update(i.id, { program: "chrome" });
  assert.equal(at(), "profile-chrome");
  assert.throws(() => store.update(i.id, { program: "../x" }), /program id/);
  fs.mkdirSync(store.profileDir(i.id), { recursive: true });
  const copy = store.clone(i.id);
  assert.deepEqual([store.profiles(copy.id).sort(), copy.program, copy.profileOf], [["profile", "profile-chrome"], "chrome", "edge"], "a copy has them all");

  // The account the browser itself is signed in with.
  const state = name => fs.writeFileSync(path.join(store.profileDir(i.id), "Local State"), JSON.stringify({ profile: { info_cache: { Default: { user_name: name } } } }));
  assert.equal(p.accountOf(store.profileDir(i.id)), null);
  state("ada@contoso.example");
  assert.equal(p.accountOf(store.profileDir(i.id)), "ada@contoso.example");
});

test("the texts: a browser is called a browser (en, zh-hans), and every language has the first steps", async () => {
  const texts = f => { let out; new Function("PKM", fs.readFileSync(new URL(`../ui/locales/${f}`, import.meta.url), "utf8"))({ i18n: { register: (_l, c) => { out = c; } } }); return out; };
  for (const [f, word] of [["en.js", /identit/i], ["zh-hans.js", /身份(?!登录)/]]) assert.deepEqual(Object.entries(texts(f)).filter(([, v]) => word.test(v)), [], f);
  const en = texts("en.js");
  for (const f of fs.readdirSync(new URL("../ui/locales/", import.meta.url))) for (const key of ["rb.new", "rb.empty", "rb.open", "rb.close", "rb.own.text", "rb.own.front", "rb.pretend.is", "rb.part.privacy", "rb.delete.title"]) {
    const text = texts(f)[key];
    assert.ok(text && (f === "en.js" || text !== en[key] || /^(Page|Privacy)$/.test(text)), `${f} ${key}`);
    assert.deepEqual(text.match(/\{\w+\}/g), en[key].match(/\{\w+\}/g), `${f} ${key}`);
  }
});

test("cookie values never leave for a paired browser or phone, only for the user at this computer", async () => {
  const { default: plugin } = await import(new URL("../dist/index.js", import.meta.url).href);
  const api = plugin.capabilities["pkm.realbrowser"];
  const handlers = typeof api === "function" ? api() : api;
  const browser = { caller: null, actor: "user:browser", device: { id: "d1", name: "Laptop", full: true } };
  for (const [method, params] of [["cookies.value", { name: "a", domain: "x" }], ["cookies.export", { id: "x" }], ["network.har", { id: "x", secrets: true }], ["storage.value", { id: "x", origin: "https://x", key: "k" }]])
    await assert.rejects(async () => handlers[method](params, {}, browser), { code: "COMPUTER_ONLY" }, method);
});

test("read marks: only the one the user asked for, never further than what they saw", async () => {
  const { judgeMark } = await load("gate"), chat = "19:a_b@unq.gbl.spaces", url = (name, id = chat) => `https://teams.cloud.microsoft/api/chatsvc/emea/v1/users/ME/conversations/${encodeURIComponent(id)}/properties?name=${name}`;
  const k = (kind, more) => ({ id: "1", to: chat, kind, message: 1_800_000_000_000, until: 100, passed: 0, stopped: 0, ...more }), at = (field, n) => JSON.stringify({ [field]: `${n};5;77` });
  const of = (mark, u, b, method = "PUT", now = 1) => { const v = judgeMark(mark, method, u, b, now); return v.why ?? v.body ?? v.do; };
  const H = "consumptionhorizon", B = "consumptionHorizonBookmark";
  assert.equal(of(k("read"), url(H), at(H, 1_800_000_000_000)), "pass");
  assert.equal(of(k("read"), url(H), at(H, 1_800_000_009_000)), JSON.stringify({ [H]: "1800000000000;5;0" }), "newer ones stay unread");
  assert.equal(of(k("unread"), url(B), at(B, 1_700_000_000_000)), "pass");
  assert.equal(of(k("unread"), url(H), at(H, 1_700_000_000_000)), "pass", "back");
  for (const [why, args] of Object.entries({ "no mark under way": [null, url(H), at(H, 1)], "a second mark": [k("read", { passed: 1 }), url(H), at(H, 1)], "another chat": [k("read"), url(H, "19:x@thread.v2"), at(H, 1)], "another kind of mark": [k("unread"), url(H), at(H, 1_800_000_009_000)],
    "the mark has another form": [k("read"), url(H), '{"consumptionhorizon":"1;2;3","topic":"x"}'] })) assert.equal(of(...args), why);
  assert.equal(of(k("read"), url(B), at(B, 1)), "another kind of mark");
  assert.equal(of(k("read"), url(H), at(H, 1), "PUT", 101), "no mark under way", "late");
  assert.equal(of(k("read"), url("topic"), '{"topic":"x"}'), "the mark has another form");
});

test("what leaves a plugin's browser: one message, to that chat, with exactly that text", async () => {
  const { judge, plainOf } = await load("gate");
  const url = id => `https://teams.cloud.microsoft/api/chatsvc/emea/v1/users/ME/conversations/${encodeURIComponent(id)}/messages`, chat = "19:a_b@unq.gbl.spaces", text = "Hi <b> & \u201cyou\u201d\nline 2 \ud83d\ude42";
  const w = () => ({ id: "1", to: chat, text, until: 100, passed: 0, stopped: 0 }), body = (more = {}) => JSON.stringify({ content: "<p>Hi &lt;b&gt; &amp;&nbsp;\u201cyou\u201d<br>line 2 <img alt=\"\ud83d\ude42\" src=x></p>", messagetype: "RichText/Html", clientmessageid: "7", properties: { files: "[]", mentions: [] }, ...more });
  const of = (write, method, u, b, now = 1) => { const v = judge(write, method, u, b, now); return v.why ?? v.do; };
  assert.equal(of(w(), "POST", url(chat), body()), "pass");
  assert.equal(of({ ...w(), passed: 1, key: "7" }, "POST", url(chat), body()), "pass", "Teams' own repeat of the same message");
  for (const [why, args] of Object.entries({
    "no write under way": [null, "POST", url(chat), body()], "a second message": [{ ...w(), passed: 1, key: "6" }, "POST", url(chat), body()], "another chat": [w(), "POST", url("19:other@thread.v2"), body()],
    "another text": [w(), "POST", url(chat), body({ content: "<p>Hi</p>" })], "not a new message": [w(), "PUT", `${url(chat)}/17`, body()], "the message has another form": [w(), "POST", url(chat), "what?"],
    "something is attached": [w(), "POST", url(chat), body({ properties: { files: '[{"a":1}]' } })] })) assert.equal(of(...args), why);
  const thread = { ...w(), to: "19:c@thread.tacv2;messageid=17" };
  assert.deepEqual([of(thread, "POST", url("19:c@thread.tacv2;messageid=17"), body()), of(thread, "POST", url("19:c@thread.tacv2"), body({ rootMessageId: "17" })), of(thread, "POST", url("19:c@thread.tacv2"), body()), of(thread, "POST", url("19:c@thread.tacv2;messageid=18"), body())],
    ["pass", "pass", "not in the thread", "another chat"], "a reply never becomes a new post");
  assert.equal(of(w(), "POST", url(chat), body(), 101), "no write under way", "late");
  assert.equal(of(w(), "DELETE", `${url(chat)}/17`, null), "not a new message");
  assert.deepEqual([of(null, "GET", url(chat), null), of(null, "POST", url(chat), '{"messagetype":"Control/Typing"}'), of(null, "POST", url("48:drafts"), body()), of(null, "POST", url("48:notes"), body())], ["read", "quiet", "quiet", "no write under way"]);
  assert.equal(plainOf("<p>a&#39;b &#x41;</p><p>c</p>"), "a'b A c");
});

test("who drives a window: calls, a moment after, jobs, recordings; hiding and ending stop calls at once", async () => {
  const { Control } = await load("control");
  let now = 1000;
  const c = new Control(() => now, 100), is = () => c.state("w").controlled;
  const a = c.lease("w", "t1", "agent:a", "act");
  assert.equal(is(), false, "nothing reached the window yet");
  a.touch("t1");
  const b = c.lease("w", "t2", "agent:b", "read");
  b.touch("t2"); b.end();
  now += 101;
  assert.deepEqual([is(), c.state("w").who, [...c.state("w").tabs.keys()]], [true, ["agent:a"], ["t1"]], "two at once: the one that runs still counts");
  a.end();
  now += 99; assert.equal(is(), true);
  now += 1; assert.equal(is(), false);
  // A job counts while it is renewed, for the agent it works for.
  c.attach("w", "j", { plugin: "pkm.desktop", actor: "agent:a", ms: 5000 });
  now += 4000; c.attach("w", "j", { plugin: "pkm.desktop", ms: 5000 });
  now += 4000; assert.deepEqual(c.state("w").who, ["agent:a"]);
  now += 1000; assert.equal(is(), false);
  // Hidden: the call on that tab ends, the other goes on; a new job, call or permission does not show it again.
  const x = c.lease("w", "t1", "agent:a", "read"), y = c.lease("w", "t2", "agent:a", "read");
  x.touch("t1"); y.touch("t2");
  c.hide("w", "t1", true);
  await assert.rejects(x.ended, { code: "TAB_HIDDEN" });
  assert.throws(() => x.touch("t1"), { code: "TAB_HIDDEN" });
  y.check();
  x.end();
  assert.deepEqual([[...c.state("w").tabs.keys()], c.hiddenTabs("w")], [["t2"], ["t1"]]);
  // What allowed it ends: only that.
  let runs = true;
  const z = c.lease("w", "t2", "agent:b", "read", { by: "permission:p", holds: () => runs });
  z.touch("t2");
  c.attach("w", "k", { plugin: "pkm.desktop", ms: 5000 });
  c.release("w", "grant");
  await assert.rejects(y.ended, { code: "ACCESS_ENDED" });
  z.check();
  assert.deepEqual(c.state("w").who, ["pkm.desktop", "agent:b"]);
  runs = false;
  assert.throws(() => z.check(), { code: "ACCESS_ENDED" });
  c.release("w", "permission:p"); c.release("w", "job:k");
  assert.deepEqual([is(), c.isHidden("w", "t1")], [false, true]);
});

test("the label: a call that begins while \"Agents can help\" is being painted waits for the next painting", async () => {
  const { Label, control } = await load("label", "control");
  const shown = [], w = { id: "race", alive: true, labelled: true, options: {}, tabs: new Map([["t", { sessionId: "s" }]]), access: () => Date.now() + 60_000, hold() {}, release() {}, labelMoved: async () => {} };
  const label = new Label(w);
  let answer = null, held = null, reads = "right";
  label.frame = { off: null, show: async (views, all, until, ask) => {
    shown.push(views.get("t").words);
    if (held) await held;
    return new Map(ask.map(t => [t, reads === "right" ? { ok: true } : { ok: false, why: "covered" }]));
  } };
  held = new Promise(r => { answer = r; });
  const none = label.changed();
  await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(shown, ["Agents can help"], "on its way");
  const call = control.lease("race", "t", "agent:a", "act");
  call.touch("t");
  let ready = false;
  const sure = label.confirm("t").then(() => { ready = true; });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(ready, false, "not before it is read back");
  held = null; answer();
  await Promise.all([none, sure]);
  assert.equal(shown.at(-1), "Agent Controlled");
  assert.equal(label.confirm("t"), null, "known now: nothing to wait for");
  // Cannot be shown: the call does not go on.
  reads = "wrong"; label.moved();
  await assert.rejects(label.confirm("t"), { code: "LABEL_NOT_SHOWN" });
  label.stop(); call.end(); control.forget("race");
});

test("permissions of PKM's: where a decision comes from, what is over at once, and what the user stopped here", async () => {
  const { Permissions, byOf, onlyThis } = await load("permission");
  assert.deepEqual([byOf(["within permission p1"]), byOf(["everything is allowed on this computer now (allow all)"]), byOf(["allowed by a kernel policy rule"])], ["permission:p1", "permission:all", "rule"]);
  assert.deepEqual([onlyThis({ reasons: ["approved by receipt a1"] }), onlyThis({ reasons: ["within permission p1"] })], [true, false]);
  const asked = [], p = new Permissions(() => ({ call: async (c, m, q) => { asked.push(m); if (m === "task.status") throw new Error("pkm.permissions has no method task.status"); return { decision: "allow", reasons: ["within permission p1"] }; } }));
  assert.equal(await p.covers("realbrowser.access", "Work", {}), null, "an older PKM: only the grants here");
  assert.deepEqual(asked, ["task.status"]);
  const permit = p.permit("b1", "permission:p1");
  assert.equal(permit.holds(), true);
  for (const state of ["paused", "reported", "ended"]) { assert.equal(p.changed({ id: "p1", state }), "permission:p1"); assert.equal(permit.holds(), false, state); assert.equal(p.changed({ id: "p1", state: "running" }), null); assert.equal(permit.holds(), true); }
  p.stopHere("b1", "permission:p1");
  assert.deepEqual([permit.holds(), p.permit("b2", "permission:p1").holds()], [false, true], "only in that browser");
  p.goOn("b1");
  assert.equal(permit.holds(), true);
});

test("search engines: addresses, what their links lead to, dates, and addresses of this network", async () => {
  const { ENGINES, ownEngine, newerThan, realAddress, dateOf, privateHost } = await load("engines"), now = Date.UTC(2026, 11, 29);
  assert.equal(ENGINES.duckduckgo.address("a b", { region: "de", language: "de", newerThan: "week" }), "https://duckduckgo.com/?q=a%20b&kl=de-de&df=w");
  assert.equal(ENGINES.google.address("a", { newerThan: "day" }), "https://www.google.com/search?q=a&tbs=qdr%3Ad");
  assert.match(ENGINES.bing.address("a", { region: "de" }), /&cc=DE&mkt=de-DE$/);
  assert.equal(ownEngine("https://find.example/?q={query}&x=1").address("a&b", {}), "https://find.example/?q=a%26b&x=1");
  assert.deepEqual([ownEngine("https://find.example/"), ownEngine("file:///{query}")], [null, null]);
  assert.deepEqual(["month", "2026-12-28", "2026-12-20", "2020-01-01", "soon", undefined].map(v => newerThan(v, now)), ["month", "day", "month", undefined, null, undefined]);
  const real = h => realAddress(h).url, shop = "https://shop.example/a?b=1";
  assert.deepEqual([real(`https://duckduckgo.com/l/?uddg=${encodeURIComponent(shop)}&rut=1`), real(`https://www.google.com/url?q=${encodeURIComponent(shop)}&sa=U`), real(`https://www.bing.com/ck/a?p=1&u=a1${Buffer.from(shop).toString("base64url")}`), real(shop)], [shop, shop, shop, shop]);
  assert.deepEqual(realAddress("https://duckduckgo.com/y.js?ad_domain=x"), { url: null, ad: true }, "only the engine knows: said, not guessed");
  assert.deepEqual([real("https://www.bing.com/ck/a?u=a1xx"), real("https://www.google.com/url?q=javascript:alert(1)"), real("javascript:1")], [null, null, null]);
  assert.deepEqual(["Dec 3, 2026 · In stock", "3 days ago — New", "vor 2 Wochen · Neu", "2026年12月1日 — 新", "11. Dez. 2026 · Neu", "3 de marzo de 2026 — Nuevo", "7 Leute 2026"].map(t => { const d = dateOf(t, now); return [d.date, d.rest]; }), [["2026-12-03", "In stock"], ["2026-12-26", "New"], ["2026-12-15", "Neu"], ["2026-12-01", "新"], ["2026-12-11", "Neu"], ["2026-03-03", "Nuevo"], [undefined, "7 Leute 2026"]]);
  assert.deepEqual(["localhost", "10.0.0.1", "172.20.1.1", "192.168.1.1", "169.254.169.254", "::1", "[::ffff:7f00:1]", "fd00::1", "router.lan", "intranet"].map(privateHost), Array(10).fill(true));
  assert.deepEqual(["example.com", "8.8.8.8", "172.32.0.1", "2606:4700::1", "10.example.com"].map(privateHost), Array(5).fill(false));
});

test("the browser's session file: what was open, also when its windows were closed one after another; what is missing is told", async () => {
  const { readSession, missing, isPage, afterClosing } = await load("kept");
  const int = (...n) => Buffer.concat(n.map(x => { const b = Buffer.alloc(4); b.writeInt32LE(x); return b; })), command = (id, body) => { const b = Buffer.alloc(3); b.writeUInt16LE(body.length + 1); b[2] = id; return Buffer.concat([b, body]); };
  const go = (tab, at, url) => { const u = Buffer.from(url), pad = Buffer.alloc((4 - u.length % 4) % 4); return command(6, Buffer.concat([int(12 + u.length + pad.length, tab, at, u.length), u, pad])); };
  const log = [command(9, int(1, 0)), command(0, int(1, 10)), command(2, int(10, 0)), go(10, 0, "https://a.example/old"), go(10, 1, "https://a.example/ä?x=1"), command(7, int(10, 1)), command(0, int(1, 11)), command(2, int(11, 1)), go(11, 0, "https://b.example/"), command(8, int(1, 1)),
    command(9, int(2, 0)), command(0, int(2, 20)), go(20, 0, "chrome://newtab/"), command(0, int(2, 21)), command(2, int(21, 1)), go(21, 0, "https://c.example/"), command(16, Buffer.concat([int(11, 0), int(0, 0)])), command(20, int(1))];
  const head = Buffer.concat([Buffer.from("SNSS"), int(3)]), open = Buffer.concat([head, ...log, command(8, int(2, 1)), go(21, 1, "https://c.example/2"), command(7, int(21, 1))]), closed = Buffer.concat([open, command(16, Buffer.concat([int(20, 0), int(0, 0)])), command(16, Buffer.concat([int(21, 0), int(0, 0)])), command(17, Buffer.concat([int(2, 0), int(0, 0)])), command(20, int(1))]);
  const urls = s => s.windows.map(w => w.pages.map(p => p.url)).sort();
  const all = [["chrome://newtab/", "https://c.example/2"], ["https://a.example/ä?x=1"]];
  assert.deepEqual(urls(readSession(open)), all, "a page he closed himself does not come back");
  assert.equal(readSession(open).closing, null);
  assert.deepEqual([urls(readSession(closed)), urls(readSession(closed, true)), readSession(closed).closing], [[["https://a.example/ä?x=1"]], all, open.length]);
  assert.deepEqual(urls(readSession(closed.subarray(0, open.length + 9))), all, "broken off in the middle of a line");
  const secret = Buffer.from(open); secret.writeInt32LE(5, 4);
  assert.deepEqual([readSession(secret), readSession(Buffer.from("x"))], [null, null]);
  // The file afterwards: the browser finds all its windows in it, and no empty session that was begun behind them.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-kept-")), S = path.join(dir, "Default/Sessions"); fs.mkdirSync(S, { recursive: true });
  fs.writeFileSync(path.join(S, "Session_100"), closed); fs.writeFileSync(path.join(S, "Session_200"), head);
  assert.deepEqual(urls({ windows: afterClosing(dir, path.join(dir, "note"), true) }), all);
  assert.deepEqual([fs.readdirSync(S), fs.readFileSync(path.join(S, "Session_100")).equals(open), fs.readdirSync(path.join(dir, "note/session-before")).sort()], [["Session_100"], true, ["Session_100", "Session_200"]]);
  fs.rmSync(dir, { recursive: true });

  assert.deepEqual(["about:blank", "chrome://newtab/", "edge://newtab/", "https://ntp.msn.com/edge/ntp?x", "chrome://settings/", "https://a.example/"].map(isPage), [false, false, false, false, true, true]);
  const want = ["https://a/1", "https://a/1", "https://a/2", "https://a/3"].map(url => ({ url })), have = (...l) => l.map(x => typeof x === "string" ? { url: x } : x);
  assert.deepEqual(missing(want, have("https://a/1", "https://a/2", "https://a/3")), ["https://a/1"], "twice is twice");
  assert.deepEqual(missing(want, have("https://a/1", "https://a/1", { url: "https://login/", history: ["https://a/2", "https://login/"] }, "https://elsewhere/", "chrome://newtab/")), [], "led on to a sign-in; another one counts for one");
});

test("lists of pages: the addresses in what is pasted or in a table; robots.txt as its standard says", async () => {
  const { addressesIn } = await load("pagelist"), { robotsOf } = await load("robots");
  const plain = addressesIn("https://a.test/x,y\n  see http://b.test/p?q=1. and https://b.test/2)\nshop.example.co.uk/lp\nnot an address\nhttps://a.test/x,y#part\nmailto:a@b.test\n");
  assert.deepEqual(plain, { urls: ["https://a.test/x,y", "http://b.test/p?q=1", "https://b.test/2", "https://shop.example.co.uk/lp"], twice: 1, more: 0 });
  assert.deepEqual(addressesIn('Name;URL\n"A, B";https://a.test/1;5\nC,https://c.test/2,"https://c.test/3,4"\nD\td.test\t7', true).urls, ["https://a.test/1", "https://c.test/3,4", "https://c.test/2", "https://d.test/"]);
  assert.deepEqual([addressesIn(Array.from({ length: 2005 }, (_, n) => `https://a.test/${n}`).join("\n")).more, addressesIn("").urls], [5, []]);

  const r = robotsOf("# ours\nUser-agent: Other\nDisallow: /\n\nUser-agent: a\nUser-agent: *\nCrawl-delay: 7\nDisallow: /private\nAllow: /private/open\nDisallow: /*.pdf$\nDisallow: /q?*id=\nDisallow:\nSitemap: https://x.test/s.xml\n"), at = p => r.allows(`https://x.test${p}`);
  assert.deepEqual([at("/"), at("/private/1"), at("/private/open/1"), at("/a.pdf"), at("/a.pdf?x"), at("/q?a=1&id=2"), at("/%70rivate/1"), r.delay], [true, false, true, false, true, false, false, 7]);
  assert.equal(robotsOf("User-agent: *\nDisallow: /\n\nUser-agent: PKM\nDisallow: /x\n").allows("https://x.test/y"), true, "named: its own rules only");
  assert.equal(robotsOf("Disallow: /\n").allows("https://x.test/"), true);
});

test("a browser that ended but was not collected by the system yet does not hold its profile", { skip: process.platform !== "linux" && "Linux only" }, async t => {
  const { inUse, clearLeft } = await load("lock"), { spawn } = await import("node:child_process"), profile = scratch(t), lock = path.join(profile, "SingletonLock");
  const parent = spawn("sh", ["-c", "true & echo $!; exec sleep 20"]);
  t.after(() => parent.kill("SIGKILL"));
  const pid = Number(await new Promise(r => parent.stdout.once("data", d => r(String(d)))));
  for (const end = Date.now() + 5000; !/\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8")) && Date.now() < end;) await new Promise(r => setTimeout(r, 20));
  process.kill(pid, 0);
  fs.symlinkSync(`${os.hostname()}-${pid}`, lock);
  assert.equal(inUse(profile), null);
  clearLeft(profile);
  assert.throws(() => fs.readlinkSync(lock));
  fs.symlinkSync(`${os.hostname()}-${parent.pid}`, lock);
  assert.deepEqual(inUse(profile), { pid: parent.pid });
});

test("a sign-in of the last half minute: written down before the browser is ended on a busy computer, at once on a calm one", { timeout: 20_000 }, async t => {
  const { signInsWritten } = await load("kept"), profile = scratch(t), sessions = path.join(profile, "Default/Sessions"), cookies = path.join(profile, "Default/Network/Cookies");
  fs.mkdirSync(sessions, { recursive: true }); fs.mkdirSync(path.dirname(cookies), { recursive: true });
  const now = Date.now() / 1000, age = (file, seconds) => { fs.writeFileSync(file, "x"); fs.utimesSync(file, now - seconds, now - seconds); };
  const took = async busy => { let said = 0; const at = Date.now(); await signInsWritten(profile, () => said++, async () => busy); return [said, Date.now() - at]; };
  age(path.join(sessions, "Session_1"), 5); age(cookies, 60);
  assert.deepEqual((await took(false))[0], 0);
  // Written while it waits: then it goes on.
  setTimeout(() => fs.writeFileSync(cookies, "y"), 900);
  const [said, ms] = await took(true);
  assert.ok(said === 1 && ms >= 700 && ms < 3000, `${said} ${ms}`);
  age(path.join(sessions, "Session_1"), 40); age(cookies, 60);
  assert.deepEqual((await took(true))[0], 0, "everything is written by now");
});

test("when a sentence was said: by the sound's own count, also when the computer stood still and all of it came late, or some of it was lost", async () => {
  const { SoundClock, Voiced } = await load("hear"), loud = Buffer.alloc(3200), quiet = Buffer.alloc(3200);
  for (let i = 0; i < 1600; i++) loud.writeInt16LE(i % 2 ? 6000 : -6000, i * 2);
  // A minute of sound, spoken in [from, to), and when each piece comes. `lost`: pieces that never come.
  const parts = (spoken, comes, lost = () => false) => {
    const voiced = new Voiced(), clock = new SoundClock((from, by) => voiced.move(from, by));
    for (let i = 0; i < 600; i++) if (!lost(i)) voiced.add(spoken.some(([a, b]) => i * 100 >= a && i * 100 < b) ? loud : quiet, clock.next(1e6 + comes(i * 100 + 100)));
    return voiced.parts.map(p => [p.from - 1e6, p.to - 1e6]);
  };
  const spoken = [[1000, 2500], [5500, 7300], [40_000, 42_000]], near = (got, want, by, words) => { assert.equal(got.length, want.length, `${words}: ${JSON.stringify(got)}`); for (const [i, p] of got.entries()) for (const j of [0, 1]) assert.ok(Math.abs(p[j] - want[i][j]) <= by, `${words}: ${JSON.stringify(got)}`); };
  near(parts(spoken, t => t + 5), spoken, 10, "as it should be");
  near(parts(spoken, t => t < 3500 ? 3500 + t / 100 : t + 5), spoken, 60, "still at the start");
  near(parts(spoken, t => t > 5000 && t < 9000 ? 9000 + t / 100 : t + 5), spoken, 60, "still in the middle");
  near(parts(spoken, t => t + 5, i => i >= 200 && i < 250), spoken, 60, "five seconds lost before the last one");
});
