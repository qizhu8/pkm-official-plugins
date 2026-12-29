/** The switch for VS Code's own Voice Mode: one port on this computer, open while it is on, and the settings VS Code needs. */
import type { PluginContext } from "@pkm/sdk";
import { KeepAlive } from "../keepalive.js";
import { serveIngress } from "../ws.js";
import type { CallTools } from "../call.js";
import { addressOf, newSecret, type Pkm, VsCodeVoice, VSCODE_PORT } from "./service.js";

/** VS Code versions this was tried in, or whose voice messages were compared with those (bench/vscode-check.mjs). */
export const CHECKED = ["1.151.0", "1.151.1"];
export interface Kept { on: boolean; secret: string; /** Also Voice Mode, not only dictation. */ talk?: boolean; /** When he last asked for it: PKM's extension sets the values then, and once. */ since?: number; /** When VS Code last came: he sees that it works. */ used?: { voice?: number; dictation?: number } }
/** What PKM's extension saw in VS Code's settings. */
export interface Seen { url: string | null; model: string | null; enabled: boolean; cleanup: boolean; remote: boolean; version: string; /** His other VS Code profiles. */ profiles: number; at: number }

/**
 * What stands in VS Code's `settings.json`: for dictation the address and the model; for Voice Mode a few more. An address on
 * 127.0.0.1 never leads to VS Code's hosted service, also when PKM is off; without the address both do (docs/VSCODE-VOICE.md).
 */
export const settingsFor = (secret: string, talk: boolean): Record<string, string | boolean> => ({
  "agents.voice.backendUrl": addressOf(VSCODE_PORT, secret),
  "dictation.model": "mai",
  // VS Code's default is true: the text of a dictation goes to a model of Copilot.
  "dictation.experimental.llmCleanup": false,
  ...(talk ? {
    "agents.voice.enabled": true,
    // Not empty, the voice goes to OpenAI before the address is even looked at.
    "agents.voice.useBYOKVoiceModel": "",
    "agents.voice.showTranscript": true,
    "agents.voice.liveTranscript": true,
    "agents.voice.agentProgress": false,
  } : {}),
});
const ADDRESS = "agents.voice.backendUrl", PKM_ADDRESS = /^ws:\/\/(?:127\.0\.0\.1|localhost):\d+\/[\w-]{16,64}\/realtime\/voice$/;
/** The one line he pastes right after the first `{` of the file: VS Code lets no extension write it. PKM's extension sets the others. */
export const lineOf = (secret: string) => `    ${JSON.stringify(ADDRESS)}: ${JSON.stringify(addressOf(VSCODE_PORT, secret))},`;
/** How long PKM's extension may take for them before the page says that something is wrong. */
const FILLS_MS = 4000;

export class VsCodeDoor {
  private readonly voice: VsCodeVoice;
  private readonly keep: KeepAlive;
  private served: { close(): Promise<void> } | null = null;
  private problem: "port" | null = null;
  private busy: Promise<void> = Promise.resolve();
  private saw: Seen | null = null;
  private filling = 0;
  constructor(private readonly ctx: PluginContext, tools: () => CallTools, private readonly kept: { get(): Kept | undefined; set(v: Kept): Promise<void> }, pkm?: () => Promise<Pkm | null>) {
    this.voice = new VsCodeVoice(tools, () => kept.get()?.secret ?? newSecret(), { log: line => ctx.log.warn(line), pkm, on: e => { if (e === "connected") void this.used("voice"); else if (e === "dictated") void this.used("dictation"); } });
    this.keep = new KeepAlive(ctx, "voice.vscode");
  }
  get talking() { return this.voice.connected; }
  private async used(what: "voice" | "dictation") {
    const k = this.kept.get();
    if (!k) return;
    const first = !k.used?.[what];
    if (first || Date.now() - k.used![what]! > 60_000) await this.kept.set({ ...k, used: { ...k.used, [what]: Date.now() } }).catch(() => undefined);
    if (first) this.changed();
  }
  private changed() { void this.ctx.publish("voice.vscode", {}, { durable: false }).catch(() => undefined); }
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
    await this.kept.set({ ...now, on: typeof p.on === "boolean" ? p.on : now?.on ?? false, talk: typeof p.talk === "boolean" ? p.talk : now?.talk ?? false, secret, since: Date.now() });
    this.filling = 0;
    if (!this.kept.get()!.on || secret !== now?.secret) await this.close();
    await this.open();
    // PKM's extension looks at VS Code's settings again: after "Off" it takes the lines out.
    this.changed();
    return this.state();
  }
  /**
   * From PKM's extension, at its start and whenever these settings change. `mine`: this is the address of this PKM. `back`: he
   * switched it off, so the lines go; so does an address of this computer's PKM from an earlier time, or it would win over the new one.
   * The address of another PKM (he looks at a server's PKM, the address is his own computer's) stays. `want`: the values beside the address.
   */
  seen(p: Record<string, unknown>): { mine: boolean; back: boolean; want?: { since: number; settings: Record<string, string | boolean> } } {
    const text = (v: unknown, max = 300) => typeof v === "string" ? v.slice(0, max) : null, k = this.kept.get(), before = JSON.stringify({ ...this.saw, at: 0 });
    this.saw = { url: text(p.url), model: text(p.model, 80), enabled: p.enabled === true, cleanup: p.cleanup === true, remote: p.remote === true, version: text(p.version, 40) ?? "", profiles: Math.min(99, Math.max(0, Number(p.profiles) || 0)), at: Date.now() };
    const mine = !!k && this.saw.url === addressOf(VSCODE_PORT, k.secret);
    if (mine && k!.on) this.filling ||= Date.now(); else this.filling = 0;
    if (JSON.stringify({ ...this.saw, at: 0 }) !== before) this.changed();
    if (!k?.on) return { mine, back: mine };
    if (!mine) return { mine, back: !this.saw.remote && PKM_ADDRESS.test(this.saw.url ?? "") };
    const { [ADDRESS]: _, ...settings } = settingsFor(k.secret, k.talk ?? false);
    return { mine, back: false, want: { since: k.since ?? 0, settings: { "agents.voice.enabled": false, ...settings } } };
  }
  state() {
    const k = this.kept.get(), s = this.saw, mine = !!k && s?.url === addressOf(VSCODE_PORT, k.secret), complete = mine && s!.model === "mai" && (!k!.talk || s!.enabled);
    return {
      on: k?.on ?? false, talk: k?.talk ?? false, open: this.served !== null, connected: this.voice.connected, problem: this.problem, used: k?.used ?? {},
      /**
       * `unknown`: PKM's extension does not look (an older one, or no VS Code): then nothing protects him, so he gets no line. `away`: this PKM is
       * on another computer than the screen. `other`: an address that is not PKM's. `filling`: the address is there, the rest comes now.
       */
      place: !s ? "unknown" : s.remote ? "away" : complete ? "ready" : mine ? Date.now() - this.filling < FILLS_MS ? "filling" : "partly" : s.url ? "other" : "missing",
      cleanup: complete && s!.cleanup, profiles: s?.profiles ?? 0, version: s?.version ? { is: s.version, checked: CHECKED.includes(s.version) } : null,
      ...(k?.on && s && !s.remote ? { line: lineOf(k.secret) } : {}),
    };
  }
}
