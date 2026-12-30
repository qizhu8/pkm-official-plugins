/**
 * What is known of a program: its buttons (what they look like, what they are called, what they do), and lines about how it behaves. Written by
 * trying it out (tries.ts), by what went wrong in tasks, and by text somebody gave. Only on this computer, in the plugin's own folder: it is
 * private from the first moment, because it never is anywhere else. The program's manual (manual.ts) shows it, and the next task begins with that.
 */
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PluginContext } from "@pkm/sdk";
import { clean } from "./request.js";

/** What came of a click. `back`: how it was undone, null: it was not. `stays`: a small part of it, like a switch, stays as it is then. */
export interface Does { what: "nothing" | "small" | "panel" | "strip" | "view" | "popup" | "dialog"; side?: string; title?: string; new?: string[]; back?: string | null; stays?: boolean }
export interface Button { name: string; /** What it looks like (helper, core/survey.rs). */ look?: string; from: "program" | "tip" | "model"; does?: Does; /** Why it was not pressed. */ not?: string; at: number }
/** `help`: from its maker or the web; `tried`: PKM did it and saw it; `failed`: it did not work. */
export interface Line { text: string; from: "help" | "tried" | "failed"; at: number }
export interface Guide { app: string; title?: string; at: number; buttons: Button[]; lines: Line[]; given?: string }

const MOST = { buttons: 120, lines: 60, given: 40_000 };
const folder = (ctx: PluginContext) => path.join(ctx.dataDir, "guides");
export const keyOf = (app: string) => app.toLowerCase().replace(/\.exe$/, "").replace(/[^\p{L}\p{N} ._-]/gu, "").replace(/^\.+/, "").trim().slice(0, 80);
const fileOf = (ctx: PluginContext, app: string) => { const key = keyOf(app); if (!key) throw new Error("which program?"); return path.join(folder(ctx), `${key}.json`); };
/** The same button as `look`, also when it is drawn a little differently (another scale, another version). */
export function sameLook(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const x = Buffer.from(a, "base64"), y = Buffer.from(b, "base64");
  if (x.length !== y.length) return false;
  let xy = 0, xx = 0, yy = 0;
  for (let i = 0; i < x.length; i++) { const p = x[i] - 128, q = y[i] - 128; xy += p * q; xx += p * p; yy += q * q; }
  return xy / Math.max(1, Math.sqrt(xx * yy)) > 0.97;
}
/** Whether a tip names this button: "Measure" is "Measure (M)" and "Measure: distances and angles". */
export const saysSame = (tip: string, name: string) => { const [a, b] = [tip, name].map(s => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()); return !!a && !!b && (a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `)); };
export const programOf = (app: string) => app.replace(/\.exe$/i, "");

export async function guideOf(ctx: PluginContext, app: string): Promise<Guide | null> {
  if (!keyOf(app)) return null;
  try { const g = JSON.parse(await readFile(fileOf(ctx, app), "utf8")) as Guide; return Array.isArray(g.buttons) && Array.isArray(g.lines) ? g : null; } catch { return null; }
}
export async function guides(ctx: PluginContext): Promise<Guide[]> {
  const names = (await readdir(folder(ctx)).catch(() => [] as string[])).filter(n => n.endsWith(".json"));
  return (await Promise.all(names.map(n => guideOf(ctx, n.slice(0, -5))))).filter(g => g !== null).sort((a, b) => b.at - a.at);
}
export const forgetGuide = (ctx: PluginContext, app: string) => rm(fileOf(ctx, app), { force: true });

let writing: Promise<unknown> = Promise.resolve();
/** New knowledge in the place of old: a button by its name, a line by its text. */
export function addTo(ctx: PluginContext, app: string, more: { title?: string; buttons?: Button[]; lines?: Omit<Line, "at">[]; given?: string }): Promise<Guide> {
  const work = writing.then(async () => {
    const g = await guideOf(ctx, app) ?? { app: programOf(app), at: 0, buttons: [], lines: [] }, now = Date.now();
    const named = new Map(g.buttons.map(b => [b.name.toLowerCase(), b]));
    for (const b of more.buttons ?? []) { const k = b.name.toLowerCase(), was = named.get(k); named.delete(k); named.set(k, { ...was, ...b, ...(b.does ? { not: undefined } : {}) }); }
    const lines = new Map(g.lines.map(l => [l.text.toLowerCase(), l]));
    for (const l of more.lines ?? []) { const text = clean(l.text, 300), k = text.toLowerCase(); if (!text) continue; lines.delete(k); lines.set(k, { ...l, text, at: now }); }
    const next: Guide = { ...g, at: now, ...(more.title ? { title: clean(more.title, 120) } : {}), buttons: [...named.values()].slice(-MOST.buttons), lines: [...lines.values()].slice(-MOST.lines), ...(more.given?.trim() ? { given: more.given.trim().slice(0, MOST.given) } : {}) };
    await mkdir(folder(ctx), { recursive: true, mode: 0o700 });
    const to = fileOf(ctx, app);
    await writeFile(`${to}.new`, JSON.stringify(next), { mode: 0o600 });
    await rename(`${to}.new`, to);
    return next;
  });
  writing = work.catch(() => undefined);
  return work;
}

export function doesInWords(d: Does): string {
  const undo = d.what === "nothing" ? "" : d.stays ? "; a small part stays like that" : d.back === null ? "; it could not be undone" : d.back ? `; ${d.back} undoes it` : "";
  const what = { nothing: "nothing changes", small: "a small change", panel: `a panel opens at the ${d.side ?? "side"}`, strip: `a bar changes at the ${d.side ?? "edge"}`, view: "the view changes", popup: "a menu or small window opens", dialog: `the dialog “${d.title ?? ""}” opens` }[d.what];
  return `${what}${d.new?.length ? ` (${d.new.slice(0, 6).join(", ")})` : ""}${undo}`;
}

/** For a model and for people: short, each line with where it is from. */
export function asText(g: Guide, most = 6000): string {
  const buttons = g.buttons.map(b => `- ${b.name}: ${b.does ? `${doesInWords(b.does)} [tried]` : b.not ? `not tried: ${b.not}` : "[seen]"}`);
  const text = [`# ${g.app}: what is known`, ...(g.lines.length ? ["## How it behaves", ...g.lines.map(l => `- ${l.text} [${l.from}]`)] : []), ...(buttons.length ? ["## Buttons", ...buttons] : []), ...(g.given ? ["## Given", g.given] : [])].join("\n");
  return text.length > most ? `${text.slice(0, most)}\n…` : text;
}
