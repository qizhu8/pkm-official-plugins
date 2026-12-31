/**
 * Colours of one's own in a program that has a dialog for them: a button by its name, or a double click on a field of the palette; there a field takes
 * `#336699`, or three take red, green and blue. How is found out once, by trying it with a colour that is needed anyway, and proven by the palette: the new
 * colour is seen there. It stays in the program's manual as a function. No program is known by its name.
 */
import type { PluginContext } from "@pkm/sdk";
import type { DesktopTask } from "./desktop.js";
import type { Swatch } from "./canvas.js";
import { learn, type Manual, prove } from "./store.js";

type Rgb = number[];
interface Sign { role: string; name: string; /** Which of those that are called the same. */ n: number }
/** `open`: the button; none: a double click on a field of the palette. `most`: the largest number a field takes (255, or 100 of a hundred). */
export interface Mix { open?: Sign; hex?: Sign; hash?: boolean; rgb?: Sign[]; most?: number; ok?: Sign }
type El = Awaited<ReturnType<DesktopTask["elements"]>>[number];

const FIELD = /^(edit|spinner|combo box)$/, BUTTON = /^(button|menu item|hyperlink)$/, OPEN = /\b(edit|custom|more|other|add|define|mix|choose)\b.{0,12}\bcolou?rs?\b|(编辑|自定义?|更多|其他|规定|添加).{0,4}颜色|farben? (bearbeiten|definieren)|(modifier|autres).{0,6}couleurs/i;
const OK = /^(ok|okay|确定|完成|done|select|choose|add|apply|应用|übernehmen|aceptar|valider|はい|확인)$/i, LETTERS: RegExp[] = [/^(r|red|rot|rouge|rojo|rosso|红色?|赤)\b/i, /^(g|green|grün|vert|verde|绿色?|緑)\b/i, /^(b|blue|blau|bleu|azul|blu|蓝色?|青)\b/i];
const plain = (name: string) => name.replace(/[&_:：]/g, "").trim(), hexOf = (c: Rgb) => c.map(v => Math.round(v).toString(16).padStart(2, "0")).join(""), close = (a: Rgb, b: Rgb, by = 6) => a.every((v, i) => Math.abs(v - b[i]) <= by);
const valueOf = (e: El) => String((e as { value?: unknown }).value ?? "").trim(), key = (e: El) => `${e.role}|${plain(e.name)}`;
const signOf = (all: El[], e: El): Sign => ({ role: e.role, name: plain(e.name), n: all.filter(x => key(x) === key(e)).indexOf(e) }), find = (all: El[], s?: Sign) => s && all.filter(x => x.role === s.role && plain(x.name) === s.name)[s.n];
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Which fields take the colour: `was` is the colour the dialog shows now, where that is known. By what stands in them first, by their names else. */
export function fieldsOf(all: El[], was?: Rgb): Pick<Mix, "hex" | "hash" | "rgb" | "most"> | null {
  const fields = all.filter(e => FIELD.test(e.role) && e.at), hex = fields.find(e => /^#?[0-9a-f]{6}$/i.test(valueOf(e)) && (/^#|[a-f]/i.test(valueOf(e)) || /hex|html|#/i.test(e.name))) ;
  if (hex) return { hex: signOf(all, hex), ...(valueOf(hex).startsWith("#") ? { hash: true } : {}) };
  const number = (e: El) => /^\d{1,3}$/.test(valueOf(e)) ? Number(valueOf(e)) : NaN, named = LETTERS.map(r => fields.find(e => r.test(plain(e.name)))), three = named.every(Boolean) ? named as El[] : was && new Set(was).size > 1 ? fields.flatMap((_, i) => { const t = fields.slice(i, i + 3); return t.length === 3 && t.every((e, k) => Math.abs(number(e) - was[k]) <= 1) ? [t] : []; })[0] : undefined;
  if (!three) return null;
  const most = was && three.every((e, k) => Math.abs(number(e) - was[k] / 2.55) <= 1) && !three.every((e, k) => Math.abs(number(e) - was[k]) <= 1) ? 100 : 255;
  return { rgb: three.map(e => signOf(all, e)), most };
}

export class Mixer {
  constructor(private readonly task: DesktopTask, private readonly canvas: number[], private readonly signal?: AbortSignal, /** Colours that are there may give their places away. */ private readonly takes = true) {}
  why = ""; broken = false;
  private squares = () => this.task.link.request<{ colours: Swatch[] }>("paint.tools", { canvas: this.canvas }, 20_000).then(r => r.colours, () => [] as Swatch[]);
  private async act(...actions: Array<Record<string, unknown>>): Promise<void> {
    const r = await this.task.link.request<{ status: string; reason?: string }>("act", { actions, speed: "fast" }, 20_000);
    if (r.status !== "completed") throw new Error(r.reason ?? r.status);
  }
  private until = async <T>(so: (all: El[]) => T | null | undefined | false, ms = 2500): Promise<T | null> => {
    for (const end = Date.now() + ms; ;) { const r = so(await this.task.elements()); if (r) return r; if (Date.now() > end || this.signal?.aborted) return null; await sleep(60); }
  };
  private at = (e: El) => ({ x: e.at!.x, y: e.at!.y, space: "screen" });
  /** What opened: fields that were not there before. */
  private async opens(how: Sign | undefined, square: Swatch, was: Rgb | undefined, before: Set<string>, known?: Mix): Promise<{ all: El[]; is: NonNullable<ReturnType<typeof fieldsOf>> } | null> {
    if (how) { const b = find(await this.task.elements(), how); if (!b?.at) return null; await this.act({ type: "click", ...this.at(b) }); }
    else { const [[x, y]] = square.clicks; await this.act({ type: "double_click", x, y, space: "screen" }); }
    return this.until(all => { const fresh = all.filter(e => !before.has(key(e))), is = known ? [known.hex, ...known.rgb ?? []].every(s => !s || find(fresh, s)?.at) && known : fresh.some(e => FIELD.test(e.role)) && fieldsOf(fresh, was); return is ? { all: fresh, is } : null; });
  }
  private async enters(all: El[], m: Mix, c: Rgb): Promise<void> {
    const put = (s: Sign, text: string) => { const e = find(all, s); if (!e?.at) throw new Error("its fields are not there"); return [{ type: "triple_click", ...this.at(e) }, { type: "keypress", keys: ["CTRL", "A"] }, { type: "type", text }, { type: "keypress", keys: ["TAB"] }]; };
    await this.act(...m.hex ? put(m.hex, `${m.hash ? "#" : ""}${hexOf(c)}`) : m.rgb!.flatMap((s, i) => put(s, String(Math.round(c[i] * (m.most ?? 255) / 255)))));
    const ok = find(all, m.ok); await this.act(ok?.at ? { type: "click", ...this.at(ok) } : { type: "keypress", keys: ["ENTER"] });
  }
  /** One colour in the place of this field of the palette. Whether it is seen is asked by whoever calls. */
  async one(m: Mix, square: Swatch, c: Rgb, before: Set<string>): Promise<boolean> {
    const open = await this.opens(m.open, square, undefined, before, m);
    if (!open) { this.why = "its dialog did not open"; return false; }
    await this.enters(open.all, m, c);
    if (await this.until(all => !all.some(e => !before.has(key(e)) && FIELD.test(e.role)), 2000)) return true;
    this.why = "its dialog did not close"; await this.act({ type: "keypress", keys: ["ESC"] }).catch(() => undefined); return false;
  }
  /** Finds out how, with a colour that is needed anyway. */
  async learns(square: Swatch, c: Rgb): Promise<Mix | null> {
    const now = await this.task.elements(), before = new Set(now.map(key)), had = await this.squares();
    const ways: Array<Sign | undefined> = [...now.filter(e => BUTTON.test(e.role) && e.at && OPEN.test(plain(e.name))).slice(0, 2).map(e => signOf(now, e)), ...(this.takes ? [undefined] : [])];
    for (const open of ways) {
      const o = await this.opens(open, square, open ? undefined : square.rgb, before).catch(() => null);
      if (!o) { await this.act({ type: "keypress", keys: ["ESC"] }).catch(() => undefined); continue; }
      const ok = o.all.find(e => e.role === "button" && e.at && OK.test(plain(e.name))), m: Mix = { ...(open ? { open } : {}), ...o.is, ...(ok ? { ok: signOf(o.all, ok) } : {}) };
      await this.enters(o.all, m, c);
      await this.until(all => !all.some(e => !before.has(key(e)) && FIELD.test(e.role)), 2000);
      // The palette says it, not the dialog: this colour is there now, and it was not before.
      for (let i = 0; i < 8; i++, await sleep(120)) if ((await this.squares()).some(s => close(s.rgb, c)) && !had.some(s => close(s.rgb, c))) return m;
      this.why = "the new colour is not seen in its palette"; await this.act({ type: "keypress", keys: ["ESC"] }).catch(() => undefined);
    }
    this.why ||= "no way to a colour of its own was found"; return null;
  }
  /** `wishes`: which colour, and in the place of which one. What is there afterwards is read from the palette. */
  async all(known: Mix | null, wishes: Array<{ rgb: Rgb; instead: number }>, colours: Swatch[], until: number): Promise<{ mix: Mix | null; colours: Swatch[]; mixed: number }> {
    if (known && !known.open && !this.takes) return { mix: null, colours, mixed: 0 };
    let mix = known, mixed = 0, failed = 0; const before = new Set((await this.task.elements()).map(key));
    for (const w of wishes) {
      if (Date.now() > until || this.signal?.aborted || failed > 1) break;
      const square = colours[w.instead];
      // Broken off in the middle (he took the mouse, the window went away): what the palette shows then is what counts, not what was there before.
      try { if (!mix) { mix = await this.learns(square, w.rgb); if (!mix) break; mixed++; } else if (await this.one(mix, square, w.rgb, before)) mixed++; else failed++; }
      catch (error) { this.why = (error as Error).message; this.broken = true; break; }
    }
    if (this.broken) await this.act({ type: "keypress", keys: ["ESC"] }).catch(() => undefined);
    const now = mixed || this.broken ? await this.squares() : colours;
    return { mix, colours: now.length >= colours.length / 2 ? now : colours, mixed: now === colours ? 0 : wishes.filter(w => now.some(s => close(s.rgb, w.rgb))).length };
  }
}

export const NAME = "Mix any colour";
export const mixOf = (m: Manual | null): Mix | null => { const f = m?.functions.find(f => f.role === "mix" && f.state === "proven"); return (f?.machine as { mix?: Mix } | undefined)?.mix ?? null; };
/** As a person would do it, and what the program needs beside it. */
export async function keepMix(ctx: PluginContext, app: string, m: Manual | null, d: { ok: boolean; mix?: Mix; mixed?: number; proof?: string }): Promise<void> {
  if (!m || !d.mix || !d.mixed || JSON.stringify(mixOf(m)) === JSON.stringify(d.mix)) return;
  const { open, hex, rgb } = d.mix, steps = [open ? `Press **${open.name}** (button)` : "Double click on a colour of the palette", hex ? `Write the colour as #336699 into **${hex.name || "the field with #"}**` : `Write red, green and blue into **${rgb!.map(s => s.name).join("**, **")}**`, d.mix.ok ? `Press **${d.mix.ok.name}** (button)` : "Press Enter", ...(open ? [] : ["Click on that colour of the palette once more: only then the pen has it"])], check = "the palette shows that colour";
  const text = hex ? [{ name: "colour", type: "text" as const, example: d.proof ?? "#336699" }] : ["red", "green", "blue"].map(name => ({ name, type: "number" as const, min: 0, max: d.mix!.most ?? 255 }));
  const now = await learn(ctx, app, { functions: [{ name: NAME, labels: ["自定颜色"], area: "Colour", role: "mix", sentence: "A colour that was not in the palette can be chosen.", steps, check, state: "partly", by: "pkm", values: text, machine: { mix: d.mix } }] });
  await prove(ctx, app, now.functions.find(f => f.name === NAME)!.id, { saw: `${d.proof ?? "the colour"} stands in the palette` });
}
