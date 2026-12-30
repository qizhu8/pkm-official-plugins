/**
 * Voice as Actions (manifest `contributes.automations`, PKM 5.1.56): a step of a Recipe writes down a sound file, or makes one from a text. Files
 * are files of the PKM folder; a sound that is made goes to `automations/.files/`, which is not synchronized. It is never played here.
 */
import { createHash } from "node:crypto";
import path from "node:path";
import { PkmCallError, type CallInfo, type PluginContext } from "@pkm/sdk";

/** What went wrong, as an Action says it: a code of pkm.automation/v1, one sentence, and what to do. PKM reads exactly this form. */
const failure = (code: string, message: string, repair?: string) => new PkmCallError("failed", `${code}: ${message}${repair ? `\nRepair: ${repair}` : ""}`);
/** PKM's Recipes call through the kernel, which first decides by the card's effects: the user's click, his rules, or his answer. `caller` is the kernel's word. */
export const fromRecipe = (call: Pick<CallInfo, "caller">): boolean => call.caller === "pkm.workflows";
type Blob = { $blob: string };
export interface Ears { transcribe(wav: Buffer): Promise<{ text: string; ms: number }> }

async function place(ctx: PluginContext, file: string): Promise<string> {
  const { root = "" } = await ctx.call<{ root?: string }>("pkm.kernel", "info", {}), rel = path.isAbsolute(file) ? path.relative(root, file) : path.normalize(file);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw failure("input", `${file} is not in your PKM folder.`, "Put the sound into your PKM folder and give its path there.");
  return rel.split(path.sep).join("/");
}

export async function transcribeAudio(ctx: PluginContext, ears: Ears, p: { sound: string }): Promise<{ text: string; seconds: number }> {
  if (!/\.wav$/i.test(p.sound)) throw failure("input", `${path.basename(p.sound)} is not a WAV file.`, "Save the recording as WAV (16 bit).");
  const at = await place(ctx, p.sound);
  let blob: Blob;
  try { blob = await ctx.call<Blob>("pkm.root", "readBlob", { path: at }); } catch { throw failure("input", `There is no file ${at} in your PKM folder.`, "Correct the path."); }
  try {
    const { text, ms } = await ears.transcribe(Buffer.from(await ctx.blobs.bytes(blob as never)));
    return { text, seconds: Math.round(ms / 100) / 10 };
  } catch (error) {
    const e = error as { reason?: string; message: string };
    throw e.reason === "needs-setup" ? failure("missing-program", "Voice cannot listen yet.", "Get a model for listening in Settings › Voice, then go on.") : failure("input", e.message.slice(0, 300), "Use a WAV file of at most ten minutes.");
  } finally { await ctx.blobs.release(blob as never).catch(() => undefined); }
}

export async function speakText(ctx: PluginContext, synthesize: (p: { text: string; voice?: string }) => Promise<{ blob: Blob; ms: number }>, p: { text: string; voice?: string }): Promise<{ sound: string; seconds: number; $changed: string[] }> {
  let made: { blob: Blob; ms: number };
  try { made = await synthesize({ text: p.text, ...(p.voice ? { voice: p.voice } : {}) }); } catch (error) {
    const e = error as { reason?: string; message: string };
    throw e.reason === "needs-setup" || e.reason === "no-voice" ? failure("missing-program", "Voice cannot speak yet, or not in this language.", "Get a voice in Settings › Voice, then go on.") : failure("input", e.message.slice(0, 300));
  }
  const file = `automations/.files/voice-${createHash("sha256").update(`${p.voice ?? ""}\n${p.text}`).digest("hex").slice(0, 16)}.wav`;
  await ctx.call("pkm.root", "mkdir", { path: "automations/.files" }).catch(() => undefined);
  // What is said lives in memory only; a file is made from a blob on the disk.
  const kept = await ctx.blobs.create(await ctx.blobs.bytes(made.blob as never));
  try { await ctx.call("pkm.root", "writeBlob", { path: file, blob: kept }); } finally { for (const b of [kept, made.blob]) await ctx.blobs.release(b as never).catch(() => undefined); }
  // The whole path: the program of another Action does not know where the PKM folder is.
  return { sound: path.join((await ctx.call<{ root?: string }>("pkm.kernel", "info", {})).root ?? "", file), seconds: Math.round(made.ms / 100) / 10, $changed: [file] };
}
