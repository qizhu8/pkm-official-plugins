/**
 * The browser engine: a pinned "Chrome for Testing" build per platform, downloaded from Google's official storage
 * only when the user confirms it (with its size), verified against the SHA-256 pinned here, unpacked into the
 * plugin's data dir (`engine/<version>-<platform>/`). Nothing is downloaded at install time.
 *
 * Updating the engine = a plugin release with new pins (`scripts/pin-engine.mjs` computes them); older engine folders
 * are removed after the new one is in place. An installed Chrome, Edge or Chromium can be used instead (`system`).
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { dirSize } from "./identities.js";
import { extractZip } from "./zip.js";

export interface PlatformPin { sha256: string; bytes: number; executable: string }

export const ENGINE = {
  name: "Chrome for Testing",
  version: "159.0.8154.112",
  base: "https://storage.googleapis.com/chrome-for-testing-public",
  platforms: {
    "linux64": { sha256: "6b10f4a9d82f26bff4c2ad4884f3ff955245de7cd8c9ec0745eee485fdd2f4eb", bytes: 209036698, executable: "chrome-linux64/chrome" },
    "linux-arm64": { sha256: "e843c235a8544e90d5db31d8113d49b3cffc40e57e3701280791a455c2994b5d", bytes: 207265436, executable: "chrome-linux-arm64/chrome" },
    "mac-arm64": { sha256: "5e17989f49537c43cc79c976d395f59fdae24d3e5c819922fd7ead662d9ad743", bytes: 201509367,
      executable: "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" },
    "mac-x64": { sha256: "01d22a50096e9d46979845ec0b71ae54c2bc13334a474575ef7c7bd3f6c3a2dd", bytes: 213195981,
      executable: "chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" },
    "win64": { sha256: "15213afbf51b58d415731ad42d53fac7e2151b534c4325c2b14c5899e9ca9f31", bytes: 218390088, executable: "chrome-win64/chrome.exe" },
    "win32": { sha256: "4b85a4c0fec21bafff337ccc9dc79d8d1a1daedc6a7c761ffb5d8fe5b5f9d0f1", bytes: 188857715, executable: "chrome-win32/chrome.exe" },
  } as Record<string, PlatformPin>,
};

export function platformKey(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string | null {
  if (platform === "linux") return arch === "x64" ? "linux64" : arch === "arm64" ? "linux-arm64" : null;
  if (platform === "darwin") return arch === "arm64" ? "mac-arm64" : arch === "x64" ? "mac-x64" : null;
  // Windows on Arm runs the x64 build emulated.
  if (platform === "win32") return arch === "ia32" ? "win32" : arch === "x64" || arch === "arm64" ? "win64" : null;
  return null;
}

export const archiveName = (key: string) => `chrome-${key}.zip`;
export const engineUrl = (key: string, mirror?: string) => `${(mirror || ENGINE.base).replace(/\/$/, "")}/${ENGINE.version}/${key}/${archiveName(key)}`;
export const engineRoot = (dataDir: string) => path.join(dataDir, "engine");
const installDir = (dataDir: string, key: string) => path.join(engineRoot(dataDir), `${ENGINE.version}-${key}`);
const MARKER = ".pkm-engine.json";

export interface EngineStatus {
  name: string;
  version: string;
  platform: string | null;
  supported: boolean;
  installed: boolean;
  executable: string | null;
  /** What the download costs (compressed) and roughly what it takes on disk once unpacked. */
  downloadBytes: number;
  diskBytes: number;
  /** Bytes the engine folder holds now (all versions, partial downloads included). */
  onDiskBytes: number;
  download: Progress | null;
}

export interface Progress { phase: "downloading" | "verifying" | "unpacking" | "failed" | "done"; received: number; total: number; error?: string; startedAt: number }

let progress: Progress | null = null;
let running: Promise<EngineStatus> | null = null;

export function status(dataDir: string, key = platformKey()): EngineStatus {
  const pin = key ? ENGINE.platforms[key] : undefined;
  const dir = key ? installDir(dataDir, key) : null;
  const installed = !!(pin && dir && fs.existsSync(path.join(dir, MARKER)) && fs.existsSync(path.join(dir, pin.executable)));
  return {
    name: ENGINE.name, version: ENGINE.version, platform: key, supported: !!pin, installed,
    executable: installed ? path.join(dir!, pin!.executable) : null,
    downloadBytes: pin?.bytes ?? 0, diskBytes: pin ? Math.round(pin.bytes * 2.1) : 0,
    onDiskBytes: dirSize(engineRoot(dataDir)), download: progress,
  };
}

export interface DownloadOptions {
  /** The size the user was shown and accepted; must equal the pinned size. */
  confirmBytes: number;
  /** Another base URL with the same layout (a company mirror, tests). The pinned SHA-256 still decides. */
  mirror?: string;
  key?: string;
  fetchImpl?: typeof fetch;
  /** Stops the download (Plugins › Set up › Stop); the partial file is removed. */
  signal?: AbortSignal;
}

/** Throws unless this platform has a pinned engine and `confirmBytes` is its download size. */
export function checkConfirmed(confirmBytes: number, key = platformKey()): PlatformPin {
  const pin = key ? ENGINE.platforms[key] : undefined;
  if (!key || !pin) throw new Error(`no ${ENGINE.name} build for ${process.platform}-${process.arch}; choose an installed Chrome or Edge instead`);
  if (confirmBytes !== pin.bytes) throw Object.assign(new Error(`the download is ${pin.bytes} bytes; confirm that size (confirmBytes) to start it`), { code: "CONFIRM_REQUIRED", bytes: pin.bytes });
  return pin;
}

/** Download, verify and unpack the engine. Concurrent calls share one download. */
export function download(dataDir: string, o: DownloadOptions): Promise<EngineStatus> {
  const key = o.key ?? platformKey();
  let pin: PlatformPin;
  try { pin = checkConfirmed(o.confirmBytes, key); } catch (error) { return Promise.reject(error); }
  if (!key) return Promise.reject(new Error("unsupported platform"));
  if (status(dataDir, key).installed) return Promise.resolve(status(dataDir, key));
  running ??= run(dataDir, key, pin, o).finally(() => { running = null; });
  return running;
}

async function run(dataDir: string, key: string, pin: PlatformPin, o: DownloadOptions): Promise<EngineStatus> {
  const root = engineRoot(dataDir);
  fs.mkdirSync(root, { recursive: true });
  const part = path.join(root, `.${ENGINE.version}-${key}.zip.part`);
  const staging = path.join(root, `.${ENGINE.version}-${key}.staging`);
  progress = { phase: "downloading", received: 0, total: pin.bytes, startedAt: Date.now() };
  try {
    const response = await (o.fetchImpl ?? fetch)(engineUrl(key, o.mirror), o.signal ? { signal: o.signal } : undefined);
    if (!response.ok || !response.body) throw new Error(`download failed: HTTP ${response.status}`);
    const hash = createHash("sha256");
    const out = fs.createWriteStream(part);
    for await (const chunk of Readable.fromWeb(response.body as any)) {
      const bytes = chunk as Buffer;
      if (o.signal?.aborted) throw new Error("the download was stopped");
      progress.received += bytes.length;
      if (progress.received > pin.bytes) throw new Error("the download is larger than the pinned engine; refused");
      hash.update(bytes);
      if (!out.write(bytes)) await new Promise(r => out.once("drain", r));
    }
    await new Promise<void>((resolve, reject) => out.end((error?: Error | null) => error ? reject(error) : resolve()));
    progress.phase = "verifying";
    const digest = hash.digest("hex");
    if (progress.received !== pin.bytes || digest !== pin.sha256) throw new Error(`verification failed: got ${progress.received} bytes with SHA-256 ${digest}, expected ${pin.bytes} bytes with ${pin.sha256}`);
    progress.phase = "unpacking";
    fs.rmSync(staging, { recursive: true, force: true });
    await extractZip(part, staging);
    fs.writeFileSync(path.join(staging, MARKER), JSON.stringify({ name: ENGINE.name, version: ENGINE.version, platform: key, sha256: pin.sha256, installedAt: new Date().toISOString() }, null, 2));
    const dir = installDir(dataDir, key);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(staging, dir);
    // Older engines go once the new one is in place.
    for (const name of fs.readdirSync(root)) if (name !== path.basename(dir)) fs.rmSync(path.join(root, name), { recursive: true, force: true });
    progress = { ...progress, phase: "done" };
    return status(dataDir, key);
  } catch (error) {
    progress = { ...progress!, phase: "failed", error: (error as Error).message };
    throw error;
  } finally {
    fs.rmSync(part, { force: true });
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

/** Remove every engine version (the user's choice at uninstall, or "remove engine" in the view). */
export function remove(dataDir: string): number {
  const bytes = dirSize(engineRoot(dataDir));
  fs.rmSync(engineRoot(dataDir), { recursive: true, force: true });
  progress = null;
  return bytes;
}

/** What people call these browsers. */
export const BROWSER_NAMES: Record<string, string> = { chrome: "Google Chrome", edge: "Microsoft Edge", chromium: "Chromium" };

/** Installed Chrome / Edge / Chromium builds, the one to use first: the user's windows open with it; the downloaded engine
 *  is for computers without any. Windows always has Edge, and company sign-ins expect it. */
export function systemBrowsers(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): Array<{ kind: string; path: string }> {
  const candidates: Array<[string, string]> = [];
  if (platform === "linux") {
    for (const [kind, p] of [["chrome", "/opt/google/chrome/chrome"], ["chrome", "/usr/bin/google-chrome"], ["edge", "/opt/microsoft/msedge/msedge"],
      ["edge", "/usr/bin/microsoft-edge"], ["chromium", "/usr/bin/chromium"], ["chromium", "/usr/bin/chromium-browser"], ["chromium", "/snap/bin/chromium"]]) candidates.push([kind, p]);
    // Elsewhere on the PATH (Nix, a user's own install).
    for (const dir of (env.PATH ?? "").split(":").filter(d => path.isAbsolute(d)))
      for (const [kind, name] of [["chrome", "google-chrome"], ["chrome", "google-chrome-stable"], ["edge", "microsoft-edge"], ["edge", "microsoft-edge-stable"], ["chromium", "chromium"], ["chromium", "chromium-browser"]]) candidates.push([kind, path.join(dir, name)]);
  } else if (platform === "darwin") {
    candidates.push(["chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"], ["edge", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"],
      ["chromium", "/Applications/Chromium.app/Contents/MacOS/Chromium"]);
  } else if (platform === "win32") {
    for (const base of [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean) as string[]) {
      candidates.push(["edge", path.join(base, "Microsoft/Edge/Application/msedge.exe")], ["chrome", path.join(base, "Google/Chrome/Application/chrome.exe")]);
    }
    candidates.sort(([a], [b]) => Number(b === "edge") - Number(a === "edge"));
  }
  const seen = new Set<string>();
  return candidates.filter(([, p]) => { if (seen.has(p)) return false; seen.add(p); try { return fs.statSync(p).isFile(); } catch { return false; } })
    .map(([kind, p]) => ({ kind, path: p }));
}
