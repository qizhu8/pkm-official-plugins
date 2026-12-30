#!/usr/bin/env node
// Build the eye for Windows (eye/) and put it where the manifest pins it (bin/win32-x64/pkm-eye.exe).
// On Windows: cargo build. Elsewhere: cargo xwin (cross build with the MSVC SDK). Then `npm run build` re-pins it.
//   node scripts/build-eye.mjs [--target x86_64-pc-windows-msvc]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const target = process.argv.includes("--target") ? process.argv[process.argv.indexOf("--target") + 1] : "x86_64-pc-windows-msvc";
const targetDir = process.env.CARGO_TARGET_DIR ?? path.join(here, "eye", "target");
// The program is public: no path of the computer it was built on. The later ones count first.
const home = os.homedir(), paths = [[home, "/build"], [process.env.CARGO_HOME ?? path.join(home, ".cargo"), "/cargo"], [path.join(here, "eye"), "/eye"]];
const flags = [...paths.map(([from, to]) => `--remap-path-prefix=${from}=${to}`), "-Clink-arg=/PDBALTPATH:%_PDB%"];
// Beside the flags cargo xwin adds for the target, which RUSTFLAGS would replace.
const clean = ["--config", `target.'cfg(windows)'.rustflags=${JSON.stringify(flags)}`];
const cargo = process.platform === "win32" ? ["cargo", ["build", "--release", "--target", target, ...clean]] : ["cargo", ["xwin", "build", "--release", "--target", target, ...clean]];
const r = spawnSync(cargo[0], cargo[1], { cwd: path.join(here, "eye"), stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: targetDir } });
if (r.status !== 0) process.exit(r.status ?? 1);
const arch = target.startsWith("aarch64") ? "arm64" : "x64";
const out = path.join(here, "bin", `win32-${arch}`, "pkm-eye.exe");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.copyFileSync(path.join(targetDir, target, "release", "pkm-eye.exe"), out);
console.log(`eye → ${path.relative(here, out)} (${fs.statSync(out).size} bytes)`);
