/** There is one mouse: what he starts while something is at work waits its turn. Each still asks for its permission when it is its turn. */
import { randomUUID } from "node:crypto";
import type { PluginContext } from "@pkm/sdk";
import { clean } from "./request.js";

export interface Waiting { id: string; kind: "task" | "learn"; title: string; at: number; args: Record<string, unknown> }
const KEY = "line", MOST = 20;
export class Line {
  private all: Waiting[] = [];
  /** After Stop, and after PKM was started again, nothing begins by itself: he says when. */
  held = false;
  private read: Promise<void> | null = null;
  constructor(private readonly o: { ctx: () => PluginContext; busy: () => boolean; start: (w: Waiting) => Promise<unknown>; changed: (titles: string[]) => void; /** So long the end of the one before stays to be read. */ pauseMs?: number }) {}
  private ready() { return this.read ??= this.o.ctx().store.get<Waiting[]>(KEY).then(r => { const was = r?.value ?? []; if (was.length) { this.all = [...was, ...this.all]; this.held = true; } }, () => undefined); }
  private async kept() { this.o.changed(this.all.map(w => w.title)); await this.o.ctx().store.commit({ changes: [{ key: KEY, value: this.all.length ? this.all : null }] }).catch(error => this.o.ctx().log.warn(`what waits: ${(error as Error).message}`)); }
  async view() { await this.ready(); return { line: this.all.map(({ id, kind, title }) => ({ id, kind, title })), held: this.held && this.all.length > 0 }; }
  async add(kind: Waiting["kind"], title: string, args: Record<string, unknown>) {
    await this.ready();
    if (this.all.length >= MOST) throw new Error("too many are waiting already");
    const w = { id: randomUUID(), kind, title: clean(title, 200), at: Date.now(), args };
    this.all.push(w);
    await this.kept();
    return { waits: this.all.length, id: w.id };
  }
  async drop(id: string) { await this.ready(); this.all = this.all.filter(w => w.id !== id); await this.kept(); }
  /** `id`: this one is next. What cannot begin is gone, and says why where every start that failed is said. */
  async go(id?: string) {
    await this.ready();
    this.held = false;
    if (this.o.busy()) return;
    const w = id ? this.all.find(x => x.id === id) : this.all[0];
    if (!w) return;
    this.all = this.all.filter(x => x !== w);
    await this.kept();
    try { await this.o.start(w); } catch (error) { this.o.ctx().log.warn(`${w.title}: ${(error as Error).message}`); void this.next(false); }
  }
  /** One is over. */
  async next(stopped: boolean) {
    await this.ready();
    if (stopped) this.held = this.all.length > 0;
    if (this.held || !this.all.length) { this.o.changed(this.all.map(w => w.title)); return; }
    setTimeout(() => { if (!this.held) void this.go(); }, this.o.pauseMs ?? 2500).unref?.();
  }
}
