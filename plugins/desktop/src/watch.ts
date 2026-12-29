/**
 * So that the user sees what a job does in its page: how fast it goes, the page in small in the task list when the page itself is
 * covered, and the page in view when they are asked. The picture goes from Real Browser to the list on the same screen; it is
 * not kept, not logged and not sent to anybody.
 */
import type { HelperLink } from "./link.js";
import type { Pace } from "./rows.js";
import type { Web } from "./web.js";

/** A step a second can be followed; what is known then goes by, still shown for a moment. */
export const PACE = { follow: 1000, fast: 180 };
const LOOK_MS = 600, EDGE = 520;
/** Less of the page in sight than this: the list shows it. */
const ENOUGH = 0.55;

export type Speed = "auto" | "slow" | "step";

export class Watch {
  speed: Speed = "auto";
  /** The first row of a way that nobody saw yet. */
  first = true;
  private next: (() => void) | null = null;
  private timer: NodeJS.Timeout | undefined;
  private live = true;
  private shown = "";
  /** The part of the page that is in sight. */
  seen = 1;

  constructor(private readonly link: HelperLink, private readonly web: Web, private readonly changed: () => void, private readonly pace_: { follow: number; fast: number } = PACE) {}

  /** The page above the others, without the focus. */
  raise = (at: Record<string, unknown>) => this.link.request("page.seen", { ...at, above: true });

  /** For the page's own window: beside or away from where the user works. */
  async place() {
    const p = await this.link.request<{ x: number; y: number; width: number; height: number; scale: number; other: boolean }>("page.where", {}).catch(() => null);
    if (p) this.web.place = { x: p.x, y: p.y, width: p.width, height: p.height, scale: p.scale };
    return p;
  }

  /** The page's window is there: behind the user's when both have to share a screen, once. */
  async arrived(behind: boolean) {
    const s = this.web.shown;
    if (s?.pid && s.bounds) await this.look(behind);
    if (!this.timer) this.tick();
  }

  private async look(behind = false) {
    const s = this.web.shown;
    if (!s?.pid || !s.bounds) return;
    const r = await this.link.request<{ seen: number }>("page.seen", { pid: s.pid, ...s.bounds, ...(behind ? { behind } : {}) }).catch(() => null);
    if (r) this.seen = r.seen;
  }

  private tick() {
    const again = () => { if (this.live) { this.timer = setTimeout(() => void run(), LOOK_MS); this.timer.unref?.(); } };
    const run = async () => {
      if (!this.live) return;
      try {
        await this.look();
        const p = this.web.tab && this.web.state !== "hidden" && (!this.web.shown || this.seen < ENOUGH) ? await this.web.picture(EDGE) : null;
        const data = p?.status === "ok" ? p.data ?? "" : "";
        const mark = data && this.web.last ? { mark: this.web.last } : {}, key = data + JSON.stringify(mark);
        if (this.live && (data ? key : "") !== this.shown) { this.shown = data ? key : ""; await this.link.request("panel.picture", data ? { data, ...mark } : {}, 3000); }
      } catch { /* The picture is a help, no more. */ }
      again();
    };
    again();
  }

  get pace(): Pace {
    return { ms: this.speed === "slow" || this.first && this.speed === "auto" ? this.pace_.follow : this.speed === "step" ? 0 : this.pace_.fast, ...(this.speed === "step" ? { step: () => this.waits() } : {}) };
  }
  /** Step by step: until "Next step", or until it goes by itself again. */
  private waits(): Promise<void> { return new Promise(r => { this.next = () => { this.next = null; this.changed(); r(); }; this.changed(); }); }
  get waiting() { return this.next !== null; }

  /** The buttons in the list. */
  tools(w: { show: string; slower: string; faster: string; step: string; nextStep: string; bySelf: string }): Array<{ id: string; label: string }> {
    const show = this.web.tab ? [{ id: "show", label: w.show }] : [];
    return this.speed === "step" ? [...show, { id: "next", label: w.nextStep }, { id: "auto", label: w.bySelf }]
      : [...show, this.speed === "slow" || this.first ? { id: "faster", label: w.faster } : { id: "slower", label: w.slower }, { id: "step", label: w.step }];
  }
  /** One of them was clicked. */
  async clicked(id: string, by: string) {
    if (id === "show") await this.web.show(by).catch(() => undefined);
    else if (id === "next") this.next?.();
    else {
      this.speed = id === "slower" ? "slow" : id === "step" ? "step" : "auto";
      if (id === "faster" || id === "auto") this.first = false;
      if (this.speed !== "step") this.next?.();
    }
    this.changed();
  }
  end() {
    this.live = false;
    clearTimeout(this.timer);
    this.next?.();
  }
}
