/** The switch for VS Code's own Voice Mode: one port on this computer, open while it is on, and the settings VS Code needs. */
import type { PluginContext } from "@pkm/sdk";
import { KeepAlive } from "../keepalive.js";
import { serveIngress } from "../ws.js";
import type { CallTools } from "../call.js";
import { addressOf, newSecret, VsCodeVoice, VSCODE_PORT } from "./service.js";

/**
 * What stands in VS Code's `settings.json`. All of it together, or a computer that shares its settings could have Voice Mode
 * without the address: then VS Code uses its hosted service. An address on 127.0.0.1 never leads there, also when PKM is off.
 */
export const settingsFor = (secret: string) => ({
  "agents.voice.backendUrl": addressOf(VSCODE_PORT, secret),
  "agents.voice.enabled": true,
  // Not empty, it goes to OpenAI before the address is even looked at.
  "agents.voice.useBYOKVoiceModel": "",
  "agents.voice.showTranscript": true,
  "agents.voice.liveTranscript": true,
  "agents.voice.agentProgress": false,
  "dictation.model": "mai",
  // Else the text of a dictation goes to a model of Copilot.
  "dictation.experimental.llmCleanup": false,
});

export class VsCodeDoor {
  private readonly voice: VsCodeVoice;
  private readonly keep: KeepAlive;
  private served: { close(): Promise<void> } | null = null;
  private problem: "port" | null = null;
  private busy: Promise<void> = Promise.resolve();
  constructor(private readonly ctx: PluginContext, tools: () => CallTools, private readonly kept: { get(): { on: boolean; secret: string } | undefined; set(v: { on: boolean; secret: string }): Promise<void> }) {
    this.voice = new VsCodeVoice(tools, () => kept.get()?.secret ?? newSecret(), { log: line => ctx.log.warn(line) });
    this.keep = new KeepAlive(ctx, "voice.vscode");
  }
  get talking() { return this.voice.connected; }
  open(): Promise<void> {
    return this.busy = this.busy.then(async () => {
      if (this.served || !this.kept.get()?.on) return;
      // No other port: this one stands in his settings.
      const listener = await this.ctx.network.listen({ port: VSCODE_PORT, bind: "loopback" }).catch(error => { this.ctx.log.warn(`VS Code's voice: port ${VSCODE_PORT}: ${(error as Error).message}`); return null; });
      this.problem = listener ? null : "port";
      if (!listener) return;
      const server = this.voice.server(), ingress = serveIngress(server, listener);
      this.served = { close: async () => { await ingress.close(); server.close(); } };
      await this.keep.hold();
    }).catch(error => this.ctx.log.warn(`VS Code's voice: ${(error as Error).message}`));
  }
  /** `soon`: PKM starts again, and VS Code comes back by itself. */
  close(soon = false): Promise<void> {
    return this.busy = this.busy.then(async () => {
      const s = this.served; this.served = null;
      if (!s) return;
      this.voice.close(soon);
      await new Promise(r => setTimeout(r, 50));
      await s.close().catch(() => undefined);
      await this.keep.release();
    });
  }
  async set(p: Record<string, unknown>) {
    const now = this.kept.get(), secret = p.renew === true || !now ? newSecret() : now.secret;
    await this.kept.set({ on: typeof p.on === "boolean" ? p.on : now?.on ?? false, secret });
    if (!this.kept.get()!.on || secret !== now?.secret) await this.close();
    await this.open();
    return this.state();
  }
  state() { const k = this.kept.get(); return { on: k?.on ?? false, open: this.served !== null, connected: this.voice.connected, problem: this.problem, ...(k ? { settings: settingsFor(k.secret) } : {}) }; }
}
