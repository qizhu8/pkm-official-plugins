// A browser the test can look into on its own, past PKM: the engine with a DevTools port beside PKM's pipe. What a page or
// the browser's frame really shows is read here, and what the user does is done here.
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import os from "node:os";
import zlib from "node:zlib";

const sleep = ms => new Promise(r => setTimeout(r, ms));
export const until = async (fn, what, ms = 10_000) => {
  let last;
  for (const end = Date.now() + ms; ;) {
    try { const v = await fn(); if (v) return v; last = v; } catch (error) { last = error; }
    if (Date.now() > end) throw new Error(`timed out: ${what} (${last?.message ?? JSON.stringify(last)})`);
    await sleep(25);
  }
};

export function tapBrowser(scratch, executable, name = "tap", args = "") {
  const file = path.join(scratch, `${name}.sh`), where = `${file}.profile`;
  fs.writeFileSync(file, `#!/bin/bash
for a in "$@"; do case "$a" in --user-data-dir=*) printf %s "\${a#--user-data-dir=}" > "${where}";; esac; done
exec "${executable}" --password-store=basic --remote-debugging-port=0 ${args} "$@"
`, { mode: 0o755 });
  return { path: file, async connect() {
    const port = await until(() => fs.readFileSync(path.join(fs.readFileSync(where, "utf8"), "DevToolsActivePort"), "utf8").split("\n"), "the browser's port");
    const ws = new WebSocket(`ws://127.0.0.1:${port[0]}${port[1]}`), waiting = new Map();
    await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
    let n = 0;
    ws.onmessage = m => { const r = JSON.parse(m.data), w = waiting.get(r.id); if (w) { waiting.delete(r.id); r.error ? w.no(new Error(r.error.message)) : w.yes(r.result); } };
    const send = (method, params = {}, sessionId) => new Promise((yes, no) => { waiting.set(++n, { yes, no }); ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) })); });
    const sessions = new Map(), ended = new Set(), targets = async () => (await send("Target.getTargets", { filter: [{}] })).targetInfos.filter(x => !ended.has(x.targetId));
    const session = async targetId => { if (!sessions.has(targetId)) sessions.set(targetId, (await send("Target.attachToTarget", { targetId, flatten: true })).sessionId); return sessions.get(targetId); };
    const evaluate = async (targetId, expression) => { const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }, await session(targetId)); if (r.exceptionDetails) {
      const said = String(r.exceptionDetails.exception?.description);
      // One that ended stays while somebody looks at it: let go of it, the next question goes to another.
      if (/No SW/.test(said)) { const s = sessions.get(targetId); sessions.delete(targetId); await send("Target.detachFromTarget", { sessionId: s }).catch(() => {}); ended.add(targetId); }
      throw new Error(said);
    } return r.result.value; };
    const mouse = async (targetId, type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 }, await session(targetId));
    /** The badge in a page as the browser has it, through its closed shadow root: { words, eye: {x, y}, box } or null. */
    const badge = async targetId => {
      const s = await session(targetId), all = (await send("DOM.getDocument", { depth: -1, pierce: true }, s)).root, find = (node, test) => test(node) ? node : [...node.children ?? [], ...node.shadowRoots ?? [], ...node.contentDocument ? [node.contentDocument] : []].map(c => find(c, test)).find(Boolean);
      const host = find(all, x => x.localName === "pkm-badge");
      if (!host) return null;
      const [words, eye] = host.shadowRoots[0].children[0].children, box = async node => { const q = (await send("DOM.getBoxModel", { nodeId: node.nodeId }, s)).model.border; return { x: q[0], y: q[1], width: q[2] - q[0], height: q[5] - q[1] }; };
      const at = await box(eye);
      return { words: words.children[0]?.nodeValue ?? "", eye: { x: at.x + at.width / 2, y: at.y + at.height / 2 }, box: await box(host.shadowRoots[0].children[0]) };
    };
    return { send, targets, evaluate, mouse, badge, session, close: () => ws.close(), press: async (targetId, { x, y }) => { await mouse(targetId, "mousePressed", x, y); await mouse(targetId, "mouseReleased", x, y); } };
  } };
}

/** A screen without a monitor; null when this machine has no Xvfb ($PKM_XVFB, the PATH, or the one PKM's VS Code tests unpacked). */
export async function screen(t) {
  const known = [process.env.PKM_XVFB, ...process.env.PATH.split(":").map(d => path.join(d, "Xvfb")), path.join(os.homedir(), ".cache/pkm-vscode-test/tools/xvfb/usr/bin/Xvfb")].find(f => f && fs.existsSync(f));
  if (!known) return null;
  const lib = path.resolve(path.dirname(known), "../lib/x86_64-linux-gnu");
  const child = spawn(known, ["-displayfd", "3", "-screen", "0", "1280x800x24", "-nolisten", "tcp"], { stdio: ["ignore", "ignore", "ignore", "pipe"], env: { ...process.env, LD_LIBRARY_PATH: [lib, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } });
  t.after(() => child.kill());
  const number = await new Promise(r => { child.stdio[3].once("data", d => r(String(d).trim())); child.once("exit", () => r(null)); });
  return number === null ? null : `:${number}`;
}

/** The process this plugin runs in. */
export function pluginHost(kernel) {
  for (const pid of fs.readdirSync("/proc").filter(n => /^\d+$/.test(n))) {
    try { if (/^PPid:\s*(\d+)/m.exec(fs.readFileSync(`/proc/${pid}/status`, "utf8"))[1] === String(kernel.child.pid) && fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("realbrowser")) return Number(pid); } catch { /* ended */ }
  }
  throw new Error("no plugin host");
}

/** A picture of a whole screen as a PNG file. */
export function photo(display, file) {
  const x = execFileSync("xwd", ["-root", "-silent", "-display", display], { maxBuffer: 1 << 28 }), u = i => x.readUInt32BE(i * 4), W = u(4), H = u(5), off = u(0) + u(19) * 12, raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) for (let i = 0; i < W; i++) { const p = off + y * u(12) + i * 4, o = y * (W * 3 + 1) + 1 + i * 3; raw[o] = x[p + 2]; raw[o + 1] = x[p + 1]; raw[o + 2] = x[p]; }
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4); size.writeUInt32BE(data.length); sum.writeUInt32BE(zlib.crc32(body)); return Buffer.concat([size, body, sum]); };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W); head.writeUInt32BE(H, 4); head.set([8, 2, 0, 0, 0], 8);
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}
