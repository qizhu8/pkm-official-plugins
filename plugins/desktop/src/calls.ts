/**
 * The user drives, PKM assists: what waits for them is said at once. One matter is one notification by Windows, with a short sound,
 * beside the card and the yellow list; a click on it brings the place into view. While they are answering anyway, the next question
 * is on the screen already and needs no sound: it gets one only when it stays. Answered anywhere, it goes. The phone gets what stays
 * longer from Needs You (pkm.phone-notify).
 */
import type { HelperLink } from "./link.js";

/** They answered something so short a time ago: they are there. */
const THERE_MS = 8000;

export interface Asked { count: number; /** From the moment PKM knew it until it was said, the slowest, in ms. */ slowest: number }

export class Calls {
  readonly asked: Asked = { count: 0, slowest: 0 };
  private now: { id: string; at: number; text: string; told: boolean } | null = null;
  private timer: NodeJS.Timeout | undefined;
  private answered = -Infinity;
  constructor(private readonly link: () => HelperLink, private readonly title: string, private readonly failed: (error: Error) => void, private readonly there: () => number | undefined = () => undefined) {}

  /** `at`: when PKM knew that it needs them. The same matter again (another attempt, a reminder) is not a new one. */
  waits(id: string, text: string, at = Date.now()) {
    if (this.now?.id === id) return;
    this.over();
    const now = this.now = { id, at, text, told: false };
    this.asked.count++;
    this.asked.slowest = Math.max(this.asked.slowest, Date.now() - at);
    const wait = this.answered + (this.there() ?? THERE_MS) - Date.now();
    if (wait > 0) { this.timer = setTimeout(() => this.tell(now), wait); this.timer.unref?.(); } else this.tell(now);
  }
  /** Something to look at, without a question: the work goes on, and it stays until they click it or something else is said. */
  tells(id: string, text: string) {
    void this.link().request("notify", { note: id, title: this.title, text: text.slice(0, 200) }, 3000).catch(error => this.failed(error as Error));
  }
  private tell(now: NonNullable<Calls["now"]>) {
    if (this.now !== now) return;
    now.told = true;
    void this.link().request("notify", { note: now.id, title: this.title, text: now.text.slice(0, 200) }, 3000).catch(error => this.failed(error as Error));
  }
  /** `answered`: by the user; else it is only over. */
  over(answered = false) {
    clearTimeout(this.timer);
    const was = this.now;
    this.now = null;
    if (answered && was) this.answered = Date.now();
    if (was?.told) void this.link().request("notify", {}, 3000).catch(() => undefined);
  }
}
