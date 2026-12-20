// The engine for end-to-end tests: Chrome for Testing as pinned in src/engine.ts, installed by the plugin's own
// download code (SHA-256 verified, unpacked by our ZIP reader) into a cache that survives test runs:
// $PKM_REALBROWSER_ENGINE_CACHE, default ~/.cache/pkm-realbrowser-test. The archive is fetched from Google once
// (or placed there by hand); later runs reuse the unpacked engine. Linux x64 only; elsewhere the tests skip.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { load } from "./load.mjs";

export const cacheDir = process.env.PKM_REALBROWSER_ENGINE_CACHE ?? path.join(os.homedir(), ".cache", "pkm-realbrowser-test");

async function withLock(fn) {
  const lock = path.join(cacheDir, ".lock");
  fs.mkdirSync(cacheDir, { recursive: true });
  for (const end = Date.now() + 600_000; ;) {
    try { fs.mkdirSync(lock); break; } catch {
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 600_000) fs.rmSync(lock, { recursive: true, force: true }); } catch {}
      if (Date.now() > end) throw new Error("engine cache lock timed out");
      await new Promise(r => setTimeout(r, 500));
    }
  }
  try { return await fn(); } finally { fs.rmSync(lock, { recursive: true, force: true }); }
}

/** The engine's executable, or null with a reason. */
export async function cachedEngine() {
  const engine = await load("engine");
  const key = engine.platformKey();
  if (key !== "linux64") return { executable: null, reason: `no cached engine for ${process.platform}-${process.arch}` };
  const ready = engine.status(cacheDir, key);
  if (ready.installed) return { executable: ready.executable };
  return withLock(async () => {
    const again = engine.status(cacheDir, key);
    if (again.installed) return { executable: again.executable };
    const pin = engine.ENGINE.platforms[key];
    const zip = path.join(cacheDir, engine.archiveName(key));
    if (!fs.existsSync(zip) || fs.statSync(zip).size !== pin.bytes) {
      try {
        const response = await fetch(engine.engineUrl(key));
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        fs.writeFileSync(zip + ".part", Buffer.from(await response.arrayBuffer()));
        fs.renameSync(zip + ".part", zip);
      } catch (error) {
        return { executable: null, reason: `cannot fetch ${engine.engineUrl(key)}: ${error.message}` };
      }
    }
    // Serve the archive as a mirror and let the plugin's download path fetch, verify and unpack it.
    const server = http.createServer((req, res) => {
      if (req.url !== `/${engine.ENGINE.version}/${key}/${engine.archiveName(key)}`) { res.statusCode = 404; return res.end(); }
      res.setHeader("content-length", String(pin.bytes));
      fs.createReadStream(zip).pipe(res);
    });
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    try {
      const s = await engine.download(cacheDir, { key, confirmBytes: pin.bytes, mirror: `http://127.0.0.1:${server.address().port}` });
      return { executable: s.executable };
    } finally { server.close(); }
  });
}
