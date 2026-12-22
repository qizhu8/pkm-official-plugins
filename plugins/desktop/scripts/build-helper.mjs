#!/usr/bin/env node
// Build the desktop helper for Windows and put it where the manifest pins it (bin/win32-x64/pkm-desktop-helper.exe).
// On Windows: cargo build. Elsewhere: cargo xwin (cross build with the MSVC SDK). Then `npm run build` re-pins it.
//   node scripts/build-helper.mjs [--target x86_64-pc-windows-msvc]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const target = process.argv.includes("--target") ? process.argv[process.argv.indexOf("--target") + 1] : "x86_64-pc-windows-msvc";
const targetDir = process.env.CARGO_TARGET_DIR ?? path.join(here, "helper", "target");
const cargo = process.platform === "win32" ? ["cargo", ["build", "--release", "--target", target]] : ["cargo", ["xwin", "build", "--release", "--target", target]];
const r = spawnSync(cargo[0], cargo[1], { cwd: path.join(here, "helper"), stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: targetDir } });
if (r.status !== 0) process.exit(r.status ?? 1);
const arch = target.startsWith("aarch64") ? "arm64" : "x64";
const out = path.join(here, "bin", `win32-${arch}`, "pkm-desktop-helper.exe");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.copyFileSync(path.join(targetDir, target, "release", "pkm-desktop-helper.exe"), out);
console.log(`helper → ${path.relative(here, out)} (${fs.statSync(out).size} bytes)`);
