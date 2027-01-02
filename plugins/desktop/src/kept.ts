/**
 * Files that have to stay as they are, by his own words. Some programs write into what they have open at once (Photos does when a picture is turned), and no warning helps
 * against that: PKM keeps a copy before anything is done, compares the bytes whenever somebody looks, and puts it back.
 */
import type { DesktopTask } from "./desktop.js";
import { filesKept } from "./wanted.js";

export interface Put { /** Changed on the way, and as they were again. */ back: string[]; /** Changed, and could not be put back. */ lost: string[] }
export class Untouched {
  private readonly copies = new Map<string, number>();
  /** All that was put back so far, for the end. */
  readonly back = new Set<string>();
  constructor(private readonly task: DesktopTask) {}
  async begin(): Promise<void> {
    for (const path of filesKept(this.task.record.goal)) {
      const r = await this.task.link.request<{ kept?: number } | null>("file.keep", { path }, 60_000).catch(() => null);
      if (r?.kept) this.copies.set(path, r.kept);
    }
  }
  /** There is a copy: then the bytes say whether it was changed, and not its time. */
  has(path: string): boolean { return this.copies.has(path); }
  async look(): Promise<Put> {
    const out: Put = { back: [], lost: [] };
    for (const [path, kept] of this.copies) {
      const r = await this.task.link.request<{ same?: true }>("file.back", { path, kept }, 60_000).catch(() => null);
      if (!r) out.lost.push(path); else if (!r.same) { out.back.push(path); this.back.add(path); }
    }
    return out;
  }
}
