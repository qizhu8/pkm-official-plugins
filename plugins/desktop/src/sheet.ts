/**
 * An empty new paper gets the proportions of the picture before it is drawn, and as much of the screen as there is: else the picture takes a part of a paper that is too
 * wide or too high, and the rest stays white. By the dialog in which a program asks for the size of its picture, whatever program it is: two fields that are called width
 * and height. What came of it is measured; a program without such a dialog keeps its paper, and so does one in which anything was done already.
 */
import type { DesktopTask } from "./desktop.js";

type El = Awaited<ReturnType<DesktopTask["elements"]>>[number];
interface Paper { canvas: number[]; window: number; used?: number; colour?: number[]; at?: number[] }
const WIDTH = /^(width|宽度?|水平|breite|largeur|ancho|larghezza|largura|幅|너비|ширина)\b|^(宽|幅)/i, HEIGHT = /^(height|高度?|垂直|höhe|hauteur|alto|altezza|altura|高さ|높이|высота)\b|^高/i, PIXELS = /^(pixels?|像素|pixel|píxeles|ピクセル|픽셀|пиксел)/i, OK = /^(ok|确定|好|aceptar|はい|확인|ок)$/i;
/** It can change the size of a picture at all; and something was done here that can be taken back. */
const RESIZES = /\bresiz|größe ändern|redimension|ridimension|cambiar.{0,8}tamaño|调整大小|調整大小|サイズ変更|크기 조정|изменить размер/i, UNDO = /^(undo|撤销|撤消|復原|rückgängig|annuler|deshacer|annulla|desfazer|元に戻す|실행 취소|отменить)\b/i;
const pause = (ms: number) => new Promise<void>(ok => setTimeout(ok, ms));
/** Clicks as fast as a program takes them: each waits for nothing but its own arrival. */
export const taps = (...places: number[][]) => ({ type: "strokes", space: "screen", strokes: places.map(p => [[Math.round(p[0]), Math.round(p[1])]]), gapUs: [0, 0, 0], rests: places.map((_, i) => i) });
/** The largest of these proportions that fits. */
export const fitted = (ratio: number, width: number, height: number): [number, number] => width / height > ratio ? [Math.max(1, Math.round(height * ratio)), Math.round(height)] : [Math.round(width), Math.max(1, Math.round(width / ratio))];
/** The button that takes something back, and there is nothing. */
export const undone = (e: { role: string; name: string; enabled?: boolean }) => /button|item/.test(e.role) && UNDO.test(e.name.trim()) && e.enabled === false;
/** Nothing stands on this paper, and nothing was done to it. A few thousandths are its rim, where it reaches the bars of the window: that something was drawn is told by Undo. */
export const isNew = (p: Paper, all: Array<{ role: string; name: string; enabled?: boolean }>) => (p.used ?? 0) <= 3 && (p.colour ?? []).every(c => c >= 250) && !all.some(e => /button|item/.test(e.role) && UNDO.test(e.name.trim()) && e.enabled !== false);

/** The paper now, or null: nothing was changed. `picture`: its width and height. */
export async function fitPaper(task: DesktopTask, picture: { width: number; height: number }, was: Paper, keys = true): Promise<Paper | null> {
  const ratio = picture.width / picture.height, { link } = task;
  if (!(ratio > .1 && ratio < 10) || !keys) return null;
  const seen = await task.elements();
  if (!isNew(was, seen) || !seen.some(e => /button|item/.test(e.role) && RESIZES.test(e.name))) return null;
  const act = async (...actions: Array<Record<string, unknown>>) => { if (!(await task.myTurn())) throw new Error("the task is over"); const r = await link.request<{ status: string; reason?: string }>("act", { actions, speed: "fast" }, 30_000); if (r.status !== "completed") throw new Error(r.reason ?? r.status); };
  const paper = () => link.request<Paper>("paint.canvas", {}, 20_000), at = (e: El) => [e.at!.x, e.at!.y];
  /** As large as it was told, or so long the same that it stays so: on the way there the window shows the old paper once more, and one that is half of each. */
  const settled = async (before: Paper, w = 0, h = 0): Promise<Paper> => {
    let last = before, since = Date.now();
    for (const end = Date.now() + 2000; Date.now() < end; await pause(50)) {
      const now = await paper().catch(() => last);
      if (Math.abs(now.canvas[2] - w) < 2 && Math.abs(now.canvas[3] - h) < 2) return now;
      if (now.canvas.join() !== last.canvas.join()) { last = now; since = Date.now(); } else if (Date.now() - since > 450 && (!w || now.canvas.join() !== before.canvas.join())) return now;
    }
    return last;
  };
  const sets = async (w: number, h: number): Promise<Paper | null> => {
    const before = await paper();
    await act({ type: "keypress", keys: ["CTRL", "E"] });
    await pause(350);
    let all: El[] = [];
    const field = (re: RegExp) => all.find(n => n.role === "edit" && n.at && re.test(n.name)) ?? all.find(n => n.role === "spinner" && n.at && re.test(n.name));
    for (const end = Date.now() + 3000; Date.now() < end; await pause(100)) { all = await task.elements(); if (field(WIDTH) && field(HEIGHT)) break; }
    const ok = all.find(n => n.role === "button" && n.at && OK.test(n.name.trim())), gives = async () => { await act({ type: "keypress", keys: ["ESC"] }).catch(() => undefined); await pause(200); return null; };
    if (!field(WIDTH) || !field(HEIGHT) || !ok) return field(WIDTH) || field(HEIGHT) ? gives() : null;
    const px = all.find(n => /radio/.test(n.role) && n.at && PIXELS.test(n.name)), stands = () => ([[WIDTH, w], [HEIGHT, h]] as const).every(([re, v]) => String((field(re) as { value?: unknown })?.value ?? v).replace(/\D/g, "") === String(v));
    if (px) await act(taps(at(px)));
    // What stands in the fields is read before it counts.
    for (let n = 0; ; n++) {
      for (const [re, v] of [[WIDTH, w], [HEIGHT, h]] as const) { const p = at(field(re)!); await act(taps(p, p, p), { type: "keypress", keys: ["CTRL", "A"] }, { type: "type", text: String(v), exact: true, gapUs: 1000 }, { type: "keypress", keys: ["TAB"] }); }
      all = await task.elements();
      if (field(WIDTH) && field(HEIGHT) && stands()) break;
      if (n || !field(WIDTH) || !field(HEIGHT)) return gives();
    }
    await act(taps(at(ok)));
    return settled(before, w, h);
  };
  await link.request("paint.tile", { windows: [was.window] }, 15_000).catch(() => null);
  const room = (await settled(was)).at ?? [0, 0, 1600, 900];
  // Larger than the window in both directions: what is seen of it then is all the room there is.
  const large = () => sets(room[2] * 2, room[3] * 2), grew = (p: Paper | null) => p && p.canvas.join() !== was.canvas.join() ? p : null;
  const view = grew(await large()) ?? grew(await large());
  if (!view) { const now = await paper().catch(() => was); return now.canvas.join() === was.canvas.join() ? null : now; }
  const [w, h] = fitted(ratio, view.canvas[2] - 4, view.canvas[3] - 4);
  // Never left with a paper that is none of both: once more, else back to what it was.
  const right = (p: Paper | null) => p && Math.abs(p.canvas[2] / p.canvas[3] / ratio - 1) < .03 && p.canvas[2] < view.canvas[2] + 20 && p.canvas.join() !== view.canvas.join() ? p : null;
  let now = right(await sets(w, h)) ?? right(await sets(w, h)) ?? await sets(was.canvas[2], was.canvas[3]) ?? await paper();
  // On a screen of another scale one of its pixels is not one of the screen: by what came of it, once more.
  const by = now.canvas[2] / w;
  if (right(now) && Math.abs(by - 1) > .03 && by > .2 && by < 5) now = right(await sets(Math.round(w / by), Math.round(h / by))) ?? await paper();
  return now;
}
