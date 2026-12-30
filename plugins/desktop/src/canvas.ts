/**
 * Whether the window in front is one to draw in, whatever program it is: a field of one even colour that is not a text, and beside it colours to choose from
 * (seen as small fields, or called like colours), or a manual that says how one draws there. No program is known by its name.
 */
import type { PluginContext } from "@pkm/sdk";
import type { DesktopTask } from "./desktop.js";
import { colourOf } from "./figures.js";
import { toolsOf } from "./picture.js";
import { manual } from "./store.js";

export interface Swatch { rgb: number[]; clicks: number[][] }
/** The colours that are seen beside the paper. */
export const palette = (task: DesktopTask, canvas: number[]): Promise<Swatch[]> => task.link.request<{ colours: Swatch[] }>("paint.tools", { canvas }, 20_000).then(r => r.colours, () => []);

interface Seen { role: string; name: string }
/**
 * `seen`: what was read of the window already. Nothing is read once more, and no look is taken where something can be typed (a form, a sign-in): only
 * where colours are called by name, the manual says so, or there is no field for text at all.
 */
export async function drawsHere(ctx: PluginContext, task: DesktopTask, app: string, seen: Seen[]): Promise<boolean> {
  const named = new Set(seen.map(n => colourOf(n.name)).filter(Boolean)).size > 2, known = named || !!toolsOf(await manual(ctx, app).catch(() => null)).pen;
  if (!known && seen.some(n => /^(document|edit|combo box|spinner)$/.test(n.role))) return false;
  const r = (await task.link.request<{ paper: number[] | null }>("paper", { points: [] }, 15_000).catch(() => null))?.paper;
  return !!r && (known || (await palette(task, r)).length > 2);
}
/** One that draws stays one. A no counts only for what was read just then: the window may have been read before its content was there. */
export function canvases(ctx: PluginContext, task: DesktopTask) {
  const yes = new Set<string>(), no = new Set<string>();
  return async (app: string, title: string): Promise<boolean> => {
    const seen = task.read, key = `${app}\n${title}\n${seen?.map(n => `${n.role} ${n.name}`).join("\n")}`;
    if (!app || !seen || no.has(key)) return false;
    if (yes.has(app)) return true;
    const is = await drawsHere(ctx, task, app, seen);
    if (is) yes.add(app); else no.add(key);
    return is;
  };
}
