/**
 * The eye at a browser that is used by hand only (../eye, a small program for Windows): a window of its own at the free place of the
 * browser's title bar. Nothing is connected to the browser for it, and no page can tell. It shows the state in words, and lets the user
 * change it there. It goes with the browser, and with PKM: an eye that could do nothing would be a lie.
 */
import { spawnProcess } from "@pkm/sdk/process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { lang } from "./modes.js";

export interface EyeHost {
  pluginDir(): string;
  warn(message: string): void;
  /** The browser's own process, as the eye found it. */
  pid(identity: string, pid: number): void;
  /** His click: agents may help. Rejected when it did not work; he is told there. */
  control(identity: string): Promise<unknown>;
}
/** For this computer, when there is one. (`PKM_REALBROWSER_EYE`: another program, for tests.) */
export function eyeProgram(pluginDir: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const file = env.PKM_REALBROWSER_EYE || path.join(pluginDir, "bin", `${process.platform}-${process.arch}`, "pkm-eye.exe");
  return fs.existsSync(file) ? file : null;
}

export class Eyes {
  private readonly eyes = new Map<string, ChildProcess>();
  constructor(private readonly host: EyeHost) {}
  /** Whether the user finds one at the browser. */
  get here() { return !!eyeProgram(this.host.pluginDir()); }

  /** `again`: what is said about the window that opens again. */
  open(identity: string, profile: string, pid: number | null, again: string): void {
    const file = eyeProgram(this.host.pluginDir());
    if (!file) return;
    this.close(identity);
    const child = spawnProcess(file, [profile, String(pid ?? 0), lang(), again], { stdio: ["pipe", "pipe", "ignore"], windowsHide: false }) as ChildProcess;
    this.eyes.set(identity, child);
    child.on("error", error => { this.host.warn(`the eye at a browser could not start: ${error.message}`); this.forget(identity, child); });
    child.on("exit", code => { if (this.forget(identity, child) && code) this.host.warn(`the eye at a browser ended (${code})`); });
    child.stdin!.on("error", () => undefined);
    let rest = "";
    child.stdout!.setEncoding("utf8").on("data", (d: string) => {
      const lines = (rest + d).split(/\r?\n/);
      rest = lines.pop()!;
      for (const line of lines) {
        const found = /^pid (\d+)$/.exec(line);
        if (found) this.host.pid(identity, Number(found[1]));
        else if (line === "ends") this.quits.get(identity)?.();
        // Its own window closes with the browser: only when that did not happen there is something to say.
        else if (line === "control") void this.host.control(identity).catch(error => { this.eyes.get(identity)?.stdin?.write(`error ${(error as Error).message.replace(/\s+/g, " ").slice(0, 400)}\n`); });
      }
    });
  }
  private readonly quits = new Map<string, () => void>();
  /**
   * Windows: the browser is asked to end as when Windows signs off. It saves all of its windows then and closes none; asked to close, window after
   * window, it would keep only the last one. False: nobody is there to ask it.
   */
  async quit(identity: string): Promise<boolean> {
    const child = this.eyes.get(identity);
    if (!child || child.exitCode !== null) return false;
    const heard = new Promise<boolean>(r => { this.quits.set(identity, () => r(true)); child.once("exit", () => r(false)); setTimeout(() => r(false), 5000); });
    child.stdin!.write("end\n");
    try { return await heard; } finally { this.quits.delete(identity); }
  }
  private forget(identity: string, child: ChildProcess) { return this.eyes.get(identity) === child && this.eyes.delete(identity); }
  close(identity: string): void { const child = this.eyes.get(identity); this.eyes.delete(identity); child?.stdin?.end(); }
  closeAll(): void { for (const identity of [...this.eyes.keys()]) this.close(identity); }
}
