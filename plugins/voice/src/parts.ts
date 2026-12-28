/**
 * What the local voice needs besides the plugin: a runtime for this computer and the voice model with its word lists.
 * Fixed files (address, size, SHA-256) from the hosts in the manifest, fetched only by the user's click in Set up, checked, and removable. Nothing is
 * uploaded: the text is spoken on this computer.
 */
import type { PluginContext } from "@pkm/sdk";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

export interface PartFile { name: string; url: string; bytes: number; sha256: string; /** A package (.tgz): these files are taken out of it, the package itself is not kept. */ unpack?: RegExp }
export interface Part { id: "runtime" | "tts"; /** Changes with the files: another version is another folder. */ version: string; name: string; licence: string; source: string; files: PartFile[] }

const hf = (repo: string, revision: string) => (name: string, bytes: number, sha256: string, from = name): PartFile => ({ name, bytes, sha256, url: `https://huggingface.co/${repo}/resolve/${revision}/${from}` });
const RUNTIME = "2.0.4";
const RUNTIMES: Record<string, [bytes: number, sha256: string]> = {
  "win-x64": [9_321_134, "c06fd841b2b3c62b2c4f31b47a5262c4924d30872c2f4b6ba415f8cc40e44cee"],
  "win-arm64": [8_901_508, "726746f2ffb97df9586a8be2ef2f188d387ab33476486e5585fb612e6077bd19"],
  "linux-x64": [11_957_555, "12ea991d3532b9f0780071e52d706ff744b3badacd54600652ea667e9a98c7ab"],
  "linux-arm64": [14_753_238, "ac29f524c3746ad7f3ec97c5a6ee90fdae5b4bcf74c08aae558f8f89f3d26a19"],
  "darwin-arm64": [10_822_267, "a282cf279c5e437dc66646508952131da7f98c791bdd7c73f7031dcc406c1be0"],
  "darwin-x64": [12_045_255, "59357df99ecbb1ce6a665fd6e848ef8c73336e7c934e8b0078b64dbe2f5df05f"],
};
const matcha = hf("csukuangfj/matcha-icefall-zh-en", "fbe59d77057428c32111d5f3ea4ed67a7d440c61");
const vocoder = hf("csukuangfj/sherpa-onnx-vocoders", "ba83e216a24b2b756cccd01291cbd9953ba46079");
const words = hf("csukuangfj/kokoro-multi-lang-v1_1", "ab6064781289267ddf04cba00aeb701911449da0");

export const platformOf = (platform = process.platform, arch = process.arch) => `${platform === "win32" ? "win" : platform}-${arch}`;
export function catalog(platform = platformOf()): Part[] {
  const runtime = RUNTIMES[platform];
  return [
    ...(runtime ? [{ id: "runtime" as const, version: `${RUNTIME}-${platform}`, name: `sherpa-onnx ${RUNTIME}`, licence: "Apache-2.0", source: "https://github.com/k2-fsa/sherpa-onnx",
      files: [{ name: "runtime.tgz", url: `https://registry.npmjs.org/sherpa-onnx-${platform}/-/sherpa-onnx-${platform}-${RUNTIME}.tgz`, bytes: runtime[0], sha256: runtime[1], unpack: /\.(?:node|dll|so|dylib)$/ }] }] : []),
    { id: "tts", version: "matcha-zh-en-20251010", name: "Matcha-TTS zh-en", licence: "Apache-2.0", source: "https://modelscope.cn/models/dengcunqin/matcha_tts_zh_en_20251010", files: [
      matcha("model-steps-3.onnx", 75_717_082, "524286bf6cf11be74329ae1c682ac69e34d6860c2ea9fd1290319d561540b16a"),
      vocoder("vocos-16khz-univ.onnx", 53_882_848, "b599142a1fb8ff03de3e84ac35ff537c619e56f4267a6fe894851a42844acf9e"),
      matcha("lexicon.txt", 1_400_278, "599efdcdaff4df2a123ce988c2cb90abcd59b919ef609ce36eb587d68b7ca2c0"),
      matcha("tokens.txt", 21_146, "77fee8e5e5dd96b3547119e6159292c648e99e065c54c97777722e3ce710b9a4"),
      words("lexicon-us-en.txt", 5_956_885, "7daaab53a181be9885b853a8582bf1838186317e5dadacbcef9c426d6fa0da14")] },
  ];
}
export const bytesOf = (parts: Part[]) => parts.reduce((n, p) => n + p.files.reduce((m, f) => m + f.bytes, 0), 0);
export const mb = (bytes: number) => Math.round(bytes / 1e6);

const RECORD = "part.json";
const home = (ctx: PluginContext) => path.join(ctx.dataDir, "voice");
export const folderOf = (ctx: PluginContext, part: Part) => path.join(home(ctx), `${part.id}-${part.version}`);
export function installed(ctx: PluginContext, part: Part): boolean {
  try { return JSON.parse(fs.readFileSync(path.join(folderOf(ctx, part), RECORD), "utf8")).version === part.version; } catch { return false; }
}

/** The files of a .tgz (npm packages: plain ustar, short names). */
export function* untar(tar: Buffer): Generator<{ name: string; data: Buffer }> {
  for (let at = 0; at + 512 <= tar.length;) {
    const text = (from: number, n: number) => tar.toString("latin1", at + from, at + from + n).replace(/\0.*$/s, "");
    const name = text(0, 100);
    if (!name) return;
    const size = parseInt(text(124, 12).trim() || "0", 8), type = text(156, 1), prefix = text(257, 5) === "ustar" ? text(345, 155) : "";
    if (!Number.isSafeInteger(size) || at + 512 + size > tar.length) throw new Error("the package is damaged");
    if (type === "" || type === "0") yield { name: prefix ? `${prefix}/${name}` : name, data: tar.subarray(at + 512, at + 512 + size) };
    at += 512 + Math.ceil(size / 512) * 512;
  }
}

export interface Fetched { signal: AbortSignal; report(done: number, total: number): void; fetch?: typeof fetch }
/** Fetch what is missing. A part is there completely, or not at all. */
export async function install(ctx: PluginContext, parts: Part[], { signal, report, fetch: get = fetch }: Fetched): Promise<void> {
  const missing = parts.filter(p => !installed(ctx, p)), total = bytesOf(missing);
  if (!missing.length) return;
  fs.mkdirSync(home(ctx), { recursive: true });
  try {
    const disk = fs.statfsSync(home(ctx)), free = disk.bavail * disk.bsize;
    if (free < total + 300e6) throw Object.assign(new Error(`Not enough disk space: ${mb(total)} MB are needed, ${mb(free)} MB are free.`), { code: "SPACE" });
  } catch (error) { if ((error as { code?: string }).code === "SPACE") throw error; }
  let done = 0;
  for (const part of missing) {
    const target = folderOf(ctx, part), stage = `${target}.new`;
    fs.rmSync(stage, { recursive: true, force: true });
    fs.mkdirSync(stage, { recursive: true, mode: 0o700 });
    try {
      for (const file of part.files) {
        const response = await get(file.url, { signal, redirect: "follow" });
        if (!response.ok || !response.body) throw new Error(`Download failed (${response.status}): ${file.name}`);
        const to = path.join(stage, file.name), out = fs.openSync(to, "w", 0o600), hash = createHash("sha256");
        let size = 0;
        try {
          for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
            signal.throwIfAborted();
            size += chunk.byteLength; done += chunk.byteLength;
            if (size > file.bytes) break;
            hash.update(chunk); fs.writeSync(out, chunk);
            report(done, total);
          }
        } finally { fs.closeSync(out); }
        if (size !== file.bytes || hash.digest("hex") !== file.sha256) throw new Error(`${file.name} is not the published file. It was thrown away.`);
        if (file.unpack) {
          for (const entry of untar(gunzipSync(fs.readFileSync(to), { maxOutputLength: 200e6 }))) if (file.unpack.test(entry.name)) fs.writeFileSync(path.join(stage, path.basename(entry.name)), entry.data, { mode: 0o700 });
          fs.rmSync(to);
        }
      }
      fs.writeFileSync(path.join(stage, RECORD), JSON.stringify({ version: part.version, name: part.name, licence: part.licence, source: part.source, files: part.files.map(({ name, url, sha256 }) => ({ name, url, sha256 })) }, null, 2));
      fs.rmSync(target, { recursive: true, force: true });
      fs.renameSync(stage, target);
      await ctx.call("pkm.gc", "register", { path: path.relative(ctx.dataDir, target).split(path.sep).join("/"), kind: "cache", pinned: true, group: "voice" }).catch(() => undefined);
    } catch (error) { fs.rmSync(stage, { recursive: true, force: true }); throw error; }
  }
  sweep(ctx, parts);
}
/** Older versions of the parts, after a newer one is there. */
function sweep(ctx: PluginContext, parts: Part[]) {
  const keep = new Set(parts.map(p => path.basename(folderOf(ctx, p))));
  for (const name of fs.readdirSync(home(ctx))) if (!keep.has(name) && parts.some(p => name.startsWith(`${p.id}-`))) fs.rmSync(path.join(home(ctx), name), { recursive: true, force: true });
}
export async function remove(ctx: PluginContext): Promise<void> {
  for (const part of catalog()) await ctx.call("pkm.gc", "release", { path: `voice/${path.basename(folderOf(ctx, part))}` }).catch(() => undefined);
  fs.rmSync(home(ctx), { recursive: true, force: true });
}
