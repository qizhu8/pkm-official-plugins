/**
 * The user's standing answer to cookie questions, for one browser: "only necessary" or "allow all", chosen once, seen and changed at any time (My browser ›
 * Privacy). Without it PKM answers nothing (today's "ask me"). It is his own answer given in advance: it is carried out by program, without a model, in pages
 * that agents open or work in, never in what he looks at himself, and only in a cookie dialog (consentpage.ts). Afterwards it is looked whether the dialog is
 * gone; what was chosen stands in the result.
 */
import { consentDialog, consentTool, type Choice, type Look, type Pressed } from "./consentpage.js";
import { reading } from "./page.js";
import type { BrowserWindow } from "./window.js";

export type CookieAnswer = Choice;
export interface Answered {
  /** Null: his answer does not fit here, so it is his again. */ answered: "only necessary" | "all" | null;
  /** The consent tool, or "its own dialog". */ by?: string; /** What was pressed, in the site's words; missing: the tool's own function. */ pressed?: string; /** The dialog is gone. */ closed: boolean;
  why?: string;
}
export const isAnswer = (v: unknown): v is CookieAnswer => v === "necessary" || v === "all";

const WORLD = "pkm-consent", wait = (ms: number) => new Promise(r => setTimeout(r, ms));
interface Spot { session: string; frame: string }

/** The tab's frames, those of other sites too, for as long as it takes. */
async function frames(w: BrowserWindow, tab: string): Promise<{ list(): Promise<Spot[]>; top: string; done(): Promise<void> }> {
  const top = w.sessionOf(tab).sessionId, release = await w.withFrames(tab);
  return { top, done: release, list: async () => {
    const sessions = w.frameSessions(tab), out: Spot[] = [];
    await Promise.all(sessions.map(async session => {
      const r = await w.cdp.send<{ frameTree: any }>("Page.getFrameTree", {}, session, 3000).catch(() => null);
      const walk = (t: any) => { if (!t || out.length >= 40) return; out.push({ session, frame: t.frame.id }); for (const c of t.childFrames ?? []) walk(c); };
      walk(r?.frameTree);
    }));
    return out;
  } };
}

/**
 * Answers a cookie question in this tab, when one is there or comes within `comes` ms. Null: there was none. `check` is called before anything is pressed
 * and throws when nobody may any more (the user took the tab, or ended it).
 */
export async function answerCookies(w: BrowserWindow, tab: string, choice: CookieAnswer, o: { comes?: number; /** Only what is there now. */ once?: boolean; check?: () => void } = {}): Promise<Answered | null> {
  const began = Date.now(), f = await frames(w, tab), nothing: Look = { seen: false, words: "", pressed: null };
  const main = async (press: boolean): Promise<Look> => {
    const r = await w.cdp.send("Runtime.evaluate", { expression: `(${consentTool.toString()})(${JSON.stringify(choice)}, ${press})`, returnByValue: true }, f.top, 5000).catch(() => null);
    return r?.result?.value ?? nothing;
  };
  const dialogs = async (step: 0 | 1, press: boolean): Promise<Look> => {
    let seen: Look = nothing;
    // One after the other: only one is pressed.
    for (const { session, frame } of await f.list()) {
      try {
        const { executionContextId } = await w.cdp.send("Page.createIsolatedWorld", { frameId: frame, worldName: WORLD }, session, 3000);
        const r = await w.cdp.send("Runtime.evaluate", { contextId: executionContextId, expression: reading(consentDialog, choice, step, press), returnByValue: true }, session, 5000), l = r.result?.value as Look | undefined;
        if (l?.pressed) return l;
        if (l?.seen && !seen.seen) seen = l;
      } catch { /* the frame went, or the page: it is looked at again */ }
    }
    return seen;
  };
  try {
    let pressed: Pressed | null = null, tries = 0;
    for (let coming = false, quiet = 0; !pressed; await wait(150)) {
      const look = await main(false);
      coming ||= !!look.coming;
      o.check?.();
      if (look.seen) { const did = await main(true); if (did.pressed) { pressed = did.pressed; break; } }
      const l = await dialogs(0, true);
      if (l.pressed) { pressed = l.pressed; break; }
      if (o.once && !look.seen && !l.seen) return null;
      const age = Date.now() - began, there = look.seen || l.seen;
      // Asks for something else too, or offers no such answer: his.
      if (there && (l.mixed || ++tries >= 6)) return { answered: null, closed: false, why: l.mixed ? "the dialog asks for something else in the same breath" : "the dialog offers no such answer" };
      if (!there && age > (coming ? 4000 : o.comes ?? 900) && ++quiet >= 2) return null;
    }
    if (pressed.more) {
      let next: Pressed | null = null;
      for (const end = Date.now() + 4000; !next && Date.now() < end;) { await wait(200); o.check?.(); next = (await dialogs(1, true)).pressed; }
      if (!next) return { answered: null, closed: false, why: "its settings offer no such answer" };
      pressed = next;
    }
    // Gone, twice in a row: some come back, or load the page again.
    let closed = false;
    for (let gone = 0, end = Date.now() + 5000; Date.now() < end && !closed;) { await wait(200); const there = (await main(false)).seen || (await dialogs(0, false)).seen; gone = there ? 0 : gone + 1; closed = gone >= 2; }
    return { answered: choice === "all" ? "all" : "only necessary", by: pressed.tool ?? "its own dialog", ...(pressed.button ? { pressed: pressed.button } : {}), closed, ...(closed ? {} : { why: "the dialog is still there" }) };
  } finally { await f.done(); }
}
