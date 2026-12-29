/**
 * Files a job downloads (job.ts): the next file that its tab starts goes into the folder the user chose, under the name made for
 * that row. The browser writes it into this plugin's own folder first; it is moved when it is complete and is what was asked for.
 * What the user downloads himself in the meantime goes where it always goes.
 */
import type { PluginContext } from "@pkm/sdk";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { asPkm } from "./acting.js";
import { checkUpload } from "./uploads.js";
import type { BrowserWindow, Download } from "./window.js";

export interface Got { state: "waiting" | "running" | "saved" | "failed"; suggested?: string; received?: number; total?: number; name?: string; size?: number; lines?: number | null; kind?: string; error?: string; site?: string; extra?: string[] }
interface Awaited { id: string; job: string; window: BrowserWindow; tab: string; folder: string; name: string; overwrite: boolean; got: Got; guid?: string; from?: string; woken: Array<() => void>; said?: boolean }

/** Programs, scripts and links to them: never written for a job, whatever the page calls them. */
const RUNS = /\.(exe|msi|msix|appx|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|mjs|wsf|wsh|hta|scr|pif|cpl|dll|sys|lnk|url|reg|jar|sh|command|desktop|app|dmg|pkg|deb|rpm|appimage|scf|inf|gadget|application|chm|iso|img|vhdx?|xll|xlam|xlsm|docm|pptm|library-ms|settingcontent-ms)$/i;
const extOf = (name: string) => /\.[a-z][a-z0-9]{0,9}$/i.exec(name)?.[0].toLowerCase() ?? (/\.7z$/i.test(name) ? ".7z" : "");

/** Why this cannot be the name of a file, or null. Windows' rules everywhere: files travel. */
export function badName(name: unknown): string | null {
  if (typeof name !== "string" || !name.trim()) return "a file needs a name";
  if (name.length > 180) return "the name is too long";
  if (/[\\/:*?"<>|\0-\x1f\u202a-\u202e\u2066-\u2069]/.test(name)) return 'a name cannot have \\ / : * ? " < > |';
  if (/^[. ]|[. ]$/.test(name)) return "a name cannot begin or end with a dot or a space";
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) return "Windows keeps this name for itself";
  return null;
}
/** The name with the file's own ending, or why not. */
export function fullName(name: string, suggested: string): { name: string } | { kind: "type" | "program"; error: string } {
  const own = extOf(suggested), asked = extOf(name);
  if (RUNS.test(suggested) || RUNS.test(name)) return { kind: "program", error: "programs and scripts are not saved" };
  if (own && asked && asked !== own && /^\.(csv|tsv|txt|json|jsonl|xlsx?|zip|gz|7z|pdf|docx?|pptx?|xml|html?|parquet|png|jpe?g|mp[34]|wav|md|log)$/.test(asked)) return { kind: "type", error: `the page gives a ${own.slice(1)} file, not ${asked.slice(1)}` };
  return { name: !own || asked === own ? name : name + own };
}

export class Fetching {
  private readonly all = new Map<string, Awaited>();
  constructor(private readonly ctx: () => PluginContext, private readonly siteOk: (job: string, url: string) => string | null) {}

  private async ask<T>(question: object, ms = 20_000): Promise<T> {
    const ctx = this.ctx(), r = await ctx.call<{ stdout: string; stderr: string }>("pkm.process", "run", { argv: [process.execPath, path.join(ctx.pluginDir, "dist", "saver.js")], stdin: JSON.stringify(question), limits: { timeoutMs: ms } }, { deadlineMs: ms + 5000 });
    try { return JSON.parse(r.stdout) as T; } catch { throw new Error(`the file could not be saved: ${r.stderr.split("\n")[0].slice(0, 200)}`); }
  }
  /** A folder the user chose: a plain local one, also where a link in it leads. */
  async folder(folder: unknown): Promise<string> {
    const p = process.platform === "win32" ? path.win32 : path.posix, check = (f: unknown) => { const c = checkUpload(typeof f === "string" ? p.join(f, "file") : f); if (!c.ok) throw Object.assign(new Error(`BAD_FOLDER: ${c.why.replace(/^path: /, "").replace("never uploads from", "does not write into")}`), { code: "BAD_FOLDER" }); return c.folder; };
    const plain = check(folder);
    check((await this.ask<{ folders?: string[] }>({ op: "real", folders: [plain] })).folders?.[0]);
    return plain;
  }
  async look(folder: string, names: string[], lines: boolean) {
    const good = names.filter(n => !badName(n)), r = good.length ? await this.ask<{ files?: Array<{ name: string }>; error?: string }>({ op: "look", folder, names: good, lines }) : { files: [] };
    if (!r.files) throw new Error(r.error ?? "the folder could not be read");
    const by = new Map(r.files.map(f => [f.name, f]));
    return names.map(name => by.get(name) ?? { name, exists: false, bad: badName(name) });
  }

  async expect(job: string, window: BrowserWindow, tab: string, folder: string, name: string, overwrite: boolean) {
    const bad = badName(name);
    if (bad) throw Object.assign(new Error(`INVALID_ARGUMENT: ${bad}`), { code: "INVALID_ARGUMENT" });
    if (!overwrite && extOf(name)) { const [there] = await this.look(folder, [name], false) as Array<{ exists: boolean; size?: number }>; if (there.exists) return { status: "exists" as const, size: there.size }; }
    for (const a of this.all.values()) if (a.job === job && a.tab === tab && !a.guid) await this.drop(a.id);
    const a: Awaited = { id: randomUUID(), job, window, tab, folder, name, overwrite, got: { state: "waiting" }, woken: [] };
    this.all.set(a.id, a);
    window.catching.add(a.id);
    await asPkm(() => window.agentDownloads(window.downloadsForAgents));
    return { status: "ok" as const, expect: a.id };
  }
  find(job: string, id: unknown) { const a = this.all.get(String(id)); if (a?.job !== job) throw Object.assign(new Error("NO_EXPECT: nothing is waited for under this id"), { code: "NO_EXPECT" }); return a; }

  async got(a: Awaited, ms: number, more: { overwrite?: boolean; name?: string }): Promise<Got> {
    if ((more.overwrite || more.name) && a.got.state === "failed" && a.from && ["exists", "type", "write"].includes(a.got.kind!)) {
      if (more.name) { const bad = badName(more.name); if (bad) return { state: "failed", kind: "write", error: bad }; a.name = more.name; }
      a.overwrite = !!more.overwrite;
      await this.save(a);
    }
    for (const end = Date.now() + ms; ["waiting", "running"].includes(a.got.state) && !a.got.site && Date.now() < end; )
      await new Promise<void>(r => { const t = setTimeout(r, Math.min(1000, end - Date.now())); a.woken.push(() => { clearTimeout(t); r(); }); });
    const now = { ...a.got };
    // Told once: after the user's answer the next click starts anew.
    delete a.got.site;
    return now;
  }
  private say(a: Awaited, got: Partial<Got>) {
    a.got = { ...a.got, ...got };
    if (a.got.state === "saved" || a.got.state === "failed") this.quiet(a);
    for (const w of a.woken.splice(0)) w();
  }
  private quiet(a: Awaited) { if (a.window.catching.delete(a.id) && !a.window.catching.size && a.window.alive) void asPkm(() => a.window.agentDownloads(a.window.downloadsForAgents)).catch(() => undefined); }

  async drop(id: string) {
    const a = this.all.get(id);
    if (!a) return;
    this.all.delete(id);
    this.quiet(a);
    for (const w of a.woken.splice(0)) w();
    if (a.guid && a.got.state === "running") await asPkm(() => a.window.cdp.send("Browser.cancelDownload", { guid: a.guid }, undefined, 3000)).catch(() => undefined);
    if (a.from) fs.rmSync(a.from, { force: true });
  }
  /** The user hides the tab: nothing of it is saved. */
  async stop(job: string, tab: string) {
    for (const a of this.all.values()) if (a.job === job && a.tab === tab && ["waiting", "running"].includes(a.got.state)) {
      const running = a.guid && a.got.state === "running";
      this.say(a, { state: "failed", kind: "cancelled", error: "the user hides this tab" });
      if (running) await asPkm(() => a.window.cdp.send("Browser.cancelDownload", { guid: a.guid }, undefined, 3000)).catch(() => undefined);
    }
  }
  async dropAll(job: string) { await Promise.all([...this.all.values()].filter(a => a.job === job).map(a => this.drop(a.id))); }

  /** A file begins somewhere in the browser. Until it is known whose it is, no agent sees it. */
  async begins(w: BrowserWindow, d: Download, frame: string) {
    // Who waits first, then who has its file already (for this one it is one too many).
    const free = (a: Awaited) => a.got.state === "waiting" && !a.guid, waiting = [...this.all.values()].filter(a => a.window === w && (free(a) || a.got.state === "running")).sort((a, b) => Number(free(b)) - Number(free(a)));
    if (!w.catching.size || !waiting.length) return;
    d.hidden = true;
    let mine: Awaited | undefined;
    for (const a of waiting) if (await asPkm(() => w.startedIn(frame, a.tab)).catch(() => false)) { mine = a; break; }
    if (!mine || !free(mine) || !this.all.has(mine.id)) { if (mine) mine.got.extra = [...mine.got.extra ?? [], d.suggestedFilename]; d.hidden = false; d.aside = true; if (d.state === "completed") void this.aside(w, d); return; }
    d.job = mine.job;
    mine.guid = d.guid;
    const site = this.siteOk(mine.job, d.url), full = fullName(mine.name, d.suggestedFilename);
    if (site || "kind" in full && full.kind === "program") {
      await asPkm(() => w.cdp.send("Browser.cancelDownload", { guid: d.guid }, undefined, 3000)).catch(() => undefined);
      if (site) { mine.guid = undefined; this.say(mine, { state: "waiting", site, suggested: d.suggestedFilename }); }
      else this.say(mine, { state: "failed", suggested: d.suggestedFilename, ...full });
      return;
    }
    this.say(mine, { state: "running", site: undefined, suggested: d.suggestedFilename });
    this.moves(w, d);
  }
  moves(w: BrowserWindow, d: Download) {
    const a = [...this.all.values()].find(a => a.window === w && a.guid === d.guid);
    if (!a) { if (d.aside && d.state === "completed") void this.aside(w, d); return; }
    if (a.got.state !== "running" || a.from) return;
    if (d.state === "canceled") { this.say(a, { state: "failed", kind: "cancelled", error: "the download was cancelled or broke off" }); return; }
    if (d.state !== "completed") { a.got.received = d.receivedBytes; a.got.total = d.totalBytes || undefined; return; }
    a.from = path.join(w.downloadFolder, d.guid);
    void this.save(a);
  }
  private async save(a: Awaited) {
    const full = fullName(a.name, a.got.suggested ?? "");
    if ("kind" in full) { this.say(a, { state: "failed", ...full }); return; }
    a.got = { ...a.got, state: "running", kind: undefined, error: undefined };
    const r = await this.ask<{ name?: string; size?: number; lines?: number | null; kind?: string; error?: string }>({ op: "save", from: a.from, folder: a.folder, name: full.name, overwrite: a.overwrite }, 15 * 60_000).catch(error => ({ kind: "write", error: (error as Error).message.slice(0, 200) }) as { kind: string; error: string; name?: undefined });
    const why: Record<string, string> = { empty: "the file is empty", "web-page": "the site gave a web page instead of the file", exists: "a file with this name is there already" };
    this.say(a, r.name ? { state: "saved", name: r.name, size: r.size, lines: r.lines } : { state: "failed", name: full.name, kind: r.kind, error: r.error ?? why[r.kind!] });
  }
  /** The user's own download while a job waited for one. */
  private async aside(w: BrowserWindow, d: Download) {
    if (w.downloadsForAgents || w.options.headless) return;
    d.aside = false;
    await this.ask({ op: "aside", from: path.join(w.downloadFolder, d.guid), folder: w.ownDownloads(), name: badName(d.suggestedFilename) ? "download" : d.suggestedFilename }, 15 * 60_000).catch(error => this.ctx().log.warn(`a download of the user's: ${(error as Error).message}`));
  }
}
