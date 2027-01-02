/**
 * What he wants to say in the middle of it: typed or spoken at the foot of the task list, with a picture when he has one (pasted, or a part of his screen that he frames).
 * Whoever works on the task hears it at once: a drawing stops, a plan is made anew, a model reads it next. What PKM asks him stands in the same list, with the picture it
 * is about, and his own words answer it as well as its buttons.
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { DesktopTask } from "./desktop.js";
import { tidy } from "./give.js";
import type { Asks } from "./trail.js";

export interface Said { text: string; /** As the helper has it, and as a file for whoever needs one. */ picture?: number; file?: string }

/** What came from the field, with his picture as a file. Null: nothing was said. */
export async function saidNow(task: DesktopTask, text: unknown, picture: unknown): Promise<Said | null> {
  const said: Said = { text: String(text ?? "").trim() };
  if (typeof picture !== "number") return said.text ? said : null;
  const dir = path.join(task.dataDir, "given"), file = path.join(dir, `${randomUUID().slice(0, 16)}.png`);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const got = await task.link.request<{ picture: number; file?: string }>("paint.read", { kept: picture, save: file }, 30_000).catch(() => null);
  void tidy(dir).catch(() => undefined);
  return got ? { ...said, picture: got.picture, file: got.file ?? file } : said.text ? said : null;
}
/** One question in the list; `picture`: one of `paint.read`, shown with it. His answer is a button or his own words. Null: the task is over, or he wants none. */
export async function asksHim(task: DesktopTask, text: string, buttons: Asks["buttons"], picture?: number): Promise<{ button: string } | Said | null> {
  const show = (data?: string) => task.link.request("panel.picture", data ? { data } : {}, 5000).catch(() => undefined), was = task.onSaid;
  let said: Said | null = null;
  const image = picture === undefined ? null : await task.link.request<{ image: string }>("paint.jpeg", { picture }, 20_000).catch(() => null);
  if (image) await show(image.image);
  const answer = task.trail.ask(text, [...buttons]), id = task.trail.asks?.id;
  task.onSaid = s => { said = s; if (id) task.trail.answered(id, SAID); return true; };
  try { const button = await answer; return said ?? (button === null ? null : { button }); } finally { task.onSaid = was; if (image) await show(); }
}
/** The answer that is no button: his own words. */
export const SAID = "said";
/** For a model: his words, and where his picture is. */
export const inWords = (s: Said) => [s.text, s.file ? `He gives a picture for it, the file ${s.file}` : ""].filter(Boolean).join(". ");
