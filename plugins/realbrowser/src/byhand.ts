/**
 * A browser of the user that only he uses: started the way he would start it himself. No DevTools pipe or port, no connection, no
 * script, no extension, nothing pretended. PKM knows that it runs and which process it is, and nothing of what is in it.
 *
 * Why: Chromium tells every page `navigator.webdriver = true` as soon as it is started with `--remote-debugging-pipe`, whether or not
 * anybody is connected (content/child/runtime_features.cc). That is true, and it stays true: PKM never hides that a browser can be
 * controlled. So a window that no agent uses is one that cannot be controlled. When an agent is let in, it closes and opens again with
 * control, with the same pages (the browser's own "continue where you left off", which also keeps sign-ins that last until it closes; kept.ts
 * sees to it that none is missing).
 */
import type { PluginContext } from "@pkm/sdk";
import { runProcessSync, spawnProcess } from "@pkm/sdk/process";
import { AsyncResource } from "node:async_hooks";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { standing } from "./alive.js";
import { written } from "./kept.js";
import type { Identity } from "./model.js";
import type { Bridge } from "./proxy.js";

const fail = (message: string, code: string) => Object.assign(new Error(message), { code });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const apart = new AsyncResource("pkm.realbrowser.byhand");
const START_MS = 15_000, CLOSE_MS = 10_000, LEASE_MS = 60_000;

/** For agents, instead of anything about it. */
export const byHandOnly = (name: string) => fail(`the user uses the browser "${name}" by hand only; agents cannot see or use this window. Ask for access (open_window) and wait, or use another browser`, "BY_HAND");

/** Only what makes it this browser of his: its folder, and the proxy he set, without which sites would see another address. */
export function handArgs(identity: Identity, profile: string, o: { restore?: boolean; urls?: string[]; bridgePort?: number; passwordStore?: string }): string[] {
  const webrtc = identity.emulation.webrtc ?? (identity.proxy ? "disable_non_proxied_udp" : "default");
  return [`--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", ...(o.passwordStore ? [`--password-store=${o.passwordStore}`] : []),
    ...(o.bridgePort ? [`--proxy-server=http://127.0.0.1:${o.bridgePort}`, "--proxy-bypass-list=<-loopback>", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"] : []),
    ...(webrtc !== "default" ? [`--force-webrtc-ip-handling-policy=${webrtc}`, `--webrtc-ip-handling-policy=${webrtc}`] : []),
    // (Edge likes to stay when its last window went. Then nobody could open it again.)
    "--disable-background-mode", ...(o.restore ? ["--restore-last-session"] : []), ...(o.urls ?? [])];
}

/** Whether a program has this profile open now, and which process it is, as the browser itself marks it. */
export function inUse(profile: string, platform: NodeJS.Platform = process.platform): { pid: number | null } | null {
  // On Windows the file is there exactly as long as the browser runs: the system deletes it with its last handle.
  if (platform === "win32") return fs.existsSync(path.join(profile, "lockfile")) ? { pid: null } : null;
  let to: string;
  try { to = fs.readlinkSync(path.join(profile, "SingletonLock")); } catch { return null; }
  const at = to.lastIndexOf("-"), pid = Number(to.slice(at + 1));
  // Of another computer that shares this folder: not known here, so taken for open.
  if (to.slice(0, at) !== os.hostname()) return { pid: null };
  try { process.kill(pid, 0); return { pid }; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM" ? { pid } : null; }
}

/** What a browser that was ended by force left lying: its mark, whose process is gone. The next one sometimes stumbles over it. */
export function clearLeft(profile: string): void {
  if (process.platform === "win32" || inUse(profile)) return;
  for (const name of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) try { fs.unlinkSync(path.join(profile, name)); } catch { /* none */ }
}

const versions = new Map<string, number | null>();
/** The major version of a browser program; null: not known. */
export function majorOf(file: string, platform: NodeJS.Platform = process.platform): number | null {
  const key = (() => { try { return `${file} ${fs.statSync(file).mtimeMs}`; } catch { return file; } })(), known = versions.get(key);
  if (known !== undefined) return known;
  let found: number | null = null;
  try {
    if (platform === "win32") found = Math.max(0, ...fs.readdirSync(path.dirname(file)).map(n => Number(/^(\d+)\.\d+\.\d+\.\d+$/.exec(n)?.[1] ?? 0))) || null;
    else found = Number(/(\d+)\.\d+\.\d+\.\d+/.exec(runProcessSync(file, ["--version"], { timeoutMs: 5000 }).stdout.toString("utf8"))?.[1]) || null;
  } catch { /* not known: the browser decides itself */ }
  versions.set(key, found);
  return found;
}
/** A profile that a newer version had open must not go back: the older one may not read it, or damage it. */
export function goesBack(profile: string, file: string): { had: number; is: number } | null {
  let had = 0;
  try { had = Number(fs.readFileSync(path.join(profile, "Last Version"), "utf8").trim().split(".")[0]); } catch { return null; }
  const is = had ? majorOf(file) : null;
  return is && is < had ? { had, is } : null;
}

export interface Hand { identity: string; pid: number | null; program: string; since: number; /** Its id while it was controlled: agents still name it. */ was?: string; process?: string; bridge?: Bridge | null; closing?: boolean; execution?: { id: string; epoch: number } }
export interface HandHost {
  ctx(): PluginContext;
  folder(identity: string): string;
  /** It is open, or gone. */
  changed(identity: string, open: boolean): void;
  /** Its window is there: the eye belongs beside it. */
  shown(hand: Hand, profile: string): void;
  /** Windows: asks it to end with all its windows saved. False: that is not possible. */
  quit(identity: string): Promise<boolean>;
}

export class ByHand {
  private readonly open = new Map<string, Hand>();
  private timer: NodeJS.Timeout | null = null;
  constructor(private readonly host: HandHost) {}
  private file(identity: string) { return path.join(this.host.folder(identity), "by-hand.json"); }

  get(identity: string): Hand | null { return this.open.get(identity) ?? null; }
  all(): Hand[] { return [...this.open.values()]; }
  /** By the id its window had while it was controlled. */
  was(window: unknown): Hand | null { return this.all().find(h => h.was === window) ?? null; }

  async start(identity: Identity, program: { path: string; name: string }, profile: string, o: { restore?: boolean; urls?: string[]; was?: string; bridge?: Bridge | null; passwordStore?: string }): Promise<Hand> {
    if (inUse(profile)) throw fail("this browser is open already", "IN_USE");
    const back = goesBack(profile, program.path);
    if (back) throw fail(`This browser was last opened with version ${back.had}, and ${program.name} here is version ${back.is}. An older version could damage what is kept in it. Update ${program.name} first.`, "OLDER_VERSION");
    const ctx = this.host.ctx(), args = handArgs(identity, profile, { ...o, bridgePort: o.bridge?.port });
    // It keeps this plugin running, so that somebody notices when he closes it.
    const execution = await standing(ctx, "realbrowser-by-hand", { identity: identity.id }, LEASE_MS);
    let started: { process: string };
    try { started = await ctx.call<{ process: string }>("pkm.process", "spawn", { argv: [process.execPath, path.join(ctx.pluginDir, "dist", "launcher.js"), JSON.stringify({ executable: program.path, args, byHand: true })], stdin: true, cwd: profile, executionId: execution.id }); }
    catch (error) { await o.bridge?.close().catch(() => undefined); await ctx.executions.update(execution.id, execution.epoch, { state: "failed", error: { message: (error as Error).message } }).catch(() => undefined); throw error; }
    const hand: Hand = { identity: identity.id, pid: null, program: program.name, since: Date.now(), process: started.process, bridge: o.bridge, execution, ...(o.was ? { was: o.was } : {}) };
    let said = "", ended = false;
    const over = apart.runInAsyncScope(async () => {
      try { for await (const chunk of ctx.callStream("pkm.process", "output", { process: started.process, stream: "stdout" })) { said += Buffer.from(chunk).toString("utf8"); hand.pid ??= Number(/^pid (\d+)/m.exec(said)?.[1]) || null; } } catch { /* it is looked at below */ }
      ended = true;
    });
    for (const end = Date.now() + START_MS; !inUse(profile); await sleep(40)) {
      if (ended || Date.now() > end) { await this.finish(hand); throw fail(`${program.name} did not start`, "NOT_STARTED"); }
    }
    this.open.set(identity.id, hand);
    this.profiles.set(identity.id, profile);
    this.note(hand);
    void over.then(() => { if (!inUse(profile)) void this.gone(identity.id); });
    this.watch();
    this.host.changed(identity.id, true);
    this.host.shown(hand, profile);
    return hand;
  }

  /** One that runs since before this version of the plugin, or this PKM. */
  find(identity: Identity, profile: string): void {
    if (this.open.has(identity.id)) return;
    let kept: Partial<Hand> = {};
    try { kept = JSON.parse(fs.readFileSync(this.file(identity.id), "utf8")); } catch { return; }
    const now = inUse(profile);
    if (!now) { fs.rmSync(this.file(identity.id), { force: true }); return; }
    const hand: Hand = { identity: identity.id, pid: now.pid ?? kept.pid ?? null, program: String(kept.program ?? ""), since: Number(kept.since) || Date.now(), ...(kept.was ? { was: String(kept.was) } : {}) };
    this.open.set(identity.id, hand);
    this.profiles.set(identity.id, profile);
    this.watch();
    this.host.shown(hand, profile);
    // As one that was just started: it keeps this plugin running, and so its eye.
    void standing(this.host.ctx(), "realbrowser-by-hand", { identity: identity.id }, LEASE_MS).then(held => { hand.execution = held; if (this.open.get(identity.id) !== hand) void this.finish(hand); }).catch(() => undefined);
  }
  /** Its process, found another way: on Windows the profile does not say it. */
  known(identity: string, pid: number) { const h = this.open.get(identity); if (h && h.pid !== pid) { h.pid = pid; this.note(h); } }
  private readonly profiles = new Map<string, string>();
  private note(h: Hand) { try { fs.writeFileSync(this.file(h.identity), JSON.stringify({ pid: h.pid, program: h.program, since: h.since, was: h.was }), { mode: 0o600 }); } catch { /* the next time it is only not known */ } }
  private watch() {
    this.timer ??= setInterval(() => {
      for (const h of this.open.values()) {
        const profile = this.profiles.get(h.identity);
        if (profile && !inUse(profile)) void this.gone(h.identity);
        if (h.execution) void this.host.ctx().executions.heartbeat(h.execution.id, h.execution.epoch, { leaseMs: LEASE_MS }).catch(() => undefined);
      }
    }, 3000);
    this.timer.unref?.();
  }

  private async finish(h: Hand) {
    await h.bridge?.close().catch(() => undefined);
    if (h.execution) await this.host.ctx().executions.update(h.execution.id, h.execution.epoch, { state: "succeeded", result: { closed: true } }).catch(() => undefined);
  }
  private async gone(identity: string) {
    const h = this.open.get(identity);
    if (!h) return;
    this.open.delete(identity);
    this.profiles.delete(identity);
    fs.rmSync(this.file(identity), { force: true });
    if (!this.open.size && this.timer) { clearInterval(this.timer); this.timer = null; }
    await this.finish(h);
    this.host.changed(identity, false);
  }

  profileOf(identity: string) { return this.profiles.get(identity) ?? null; }
  /** One more page in it, or several: the program itself passes them on to the window that is open. */
  more(program: string, identity: Identity, urls: string[]) {
    const profile = this.profiles.get(identity.id), own = urls.filter(u => /^(https?|file):/i.test(u));
    if (!profile || !own.length) return;
    const child = spawnProcess(program, [...handArgs(identity, profile, {}), ...own], { stdio: "ignore", windowsHide: false, detached: true });
    child.on("error", () => undefined); child.unref();
  }

  /**
   * Closed by asking it to, never by force. `again`: it will be opened with the same pages, so they have to be written down first.
   * True: its windows were closed one after another, so by its own file only the last of them would come back.
   */
  async close(identity: string, again = false, before?: () => void): Promise<boolean> {
    const h = this.open.get(identity), profile = this.profiles.get(identity);
    if (!h || !profile) return false;
    if (again) await written(profile);
    before?.();
    const no = () => fail("The browser is still open: perhaps a page asks whether you want to leave it. Close the window yourself, then try again.", "STILL_OPEN");
    const pid = inUse(profile)?.pid ?? h.pid;
    if (!pid) throw no();
    let saved = process.platform !== "win32";
    if (!saved && again && await this.host.quit(identity)) { for (const end = Date.now() + CLOSE_MS; !(saved = !inUse(profile)) && Date.now() < end; await sleep(50)); }
    if (!saved || process.platform !== "win32") try { if (process.platform === "win32") runProcessSync("taskkill", ["/PID", String(pid)], { timeoutMs: 5000 }); else process.kill(pid, "SIGTERM"); } catch { /* gone meanwhile */ }
    for (const end = Date.now() + CLOSE_MS; inUse(profile); await sleep(50)) if (Date.now() > end) throw no();
    await this.gone(identity);
    return !saved;
  }

  /** This version of the plugin ends. The windows go on; only one that needs PKM's proxy cannot. Says which those were. */
  async letGo(): Promise<string[]> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const again: string[] = [];
    for (const h of this.all()) if (h.bridge) { again.push(h.identity); await this.close(h.identity, true).catch(() => undefined); }
    return again;
  }
}
