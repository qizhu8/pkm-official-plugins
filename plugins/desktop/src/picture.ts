/**
 * A picture is drawn in the window in front, in whatever program that is: the paper and its colours are found by looking (helper paint.rs), the pens and the
 * bucket come from the program's User manual or from whoever asks, and how broad a pen draws is measured on the paper. The same for a task, an Action and
 * the Showroom. How good it became is read from the screen; what the program or a model says about it does not count.
 */
import { fitPaper, undone } from "./sheet.js";
import type { DesktopTask } from "./desktop.js";
import { knownOf } from "./goon.js";
import { keepMix, type Mix, Mixer, mixOf } from "./mix.js";
import { type Manual, setData } from "./store.js";
import { fill, type Lang, words } from "./text.js";
import type { PluginContext } from "@pkm/sdk";

export const WAYS = ["dots", "outlines", "sketch", "close"] as const;
/** Names of the program's own controls. `sizes`: buttons, or one slider. */
export interface Tools { /** Its thinnest line only: nothing is tried, and the pen is chosen once. */ fine?: boolean; /** One for lines, one for areas and one for the whole paper: trying the others costs more than they bring. */ few?: boolean; pen?: string; sizes?: string[]; fill?: string; /** How broad this pen draws with the slider at `to` (0 to 1), as it was measured on the paper. */ widths?: Width[] }
export interface Width { name: string; to?: number; px: number }
export interface Wish { /** How its own colours are mixed, when it was found out before. */ mix?: Mix; /** Where the finished drawing is kept as a png, never over another file. */ save?: string; /** Its tools are what the manual says, not what somebody sees now. */ manual?: true; /** A file on this computer (png, jpeg), or one that the helper of this task has already. */ picture: string | { kept: number }; way?: typeof WAYS[number]; seconds?: number; tools?: Tools; /** With the colours that are there. */ plain?: true; /** PKM opened this window for the drawing: colours of its palette may give their places to others. In his own window none of his is taken. */ own?: true; /** What is on the paper stays; only what is missing is drawn. */ goesOn?: boolean; /** A paper with something on it is not touched. */ fresh?: boolean; /** Where the paper was in the window the last time, for `goesOn` in another task. */ paper?: number[]; /** Nothing is drawn. */ only?: "compare"; /** It ends at the next stroke. */ signal?: AbortSignal; seed?: number }
export interface Drawn { ok: boolean; /** How much of what one sees in the picture is there, of 100: what is told. `like` says how far it came with its tools. */ detail?: number; /** The window that lies over the paper. */ over?: string; /** The drawing as a file. */ file?: string; why?: string; /** Somebody asked for the end. */ stopped?: true; /** There was something on the paper. */ used?: true; /** Where the paper is in the window, and the window's size. */ paper?: number[]; /** Of 100; a sketch has its brightness and its contours instead. */ like?: number; /** Colours of its own that stand in the palette now, how that is done there, and one of them. */ mixed?: number; mix?: Mix; proof?: string; /** The most that this program's colours allow. */ most?: number; bright?: number; lines?: number; /** Places that stayed bare. */ bare?: number; /** Something nobody drew lies on the paper and could not be drawn over. */ strange?: true; /** What a person would point at (core/faults.rs): small closed outlines that are missing, lines nobody meant, hardly any of the clear edges. */ wrong?: true; missing?: number; extra?: number; faint?: true; strokes?: number; seconds?: number; way?: string; colours?: number; pens?: number; /** How broad what is chosen for it draws, in px of the screen; one that draws nothing is not in it. */ widths?: Array<{ name: string; px: number }>; app?: string; /** The user took the mouse so often. */ taken?: number }

/** A slider for how much shows through, in the languages of Windows programs. */
export const isClear = (name: string) => /opacit|opazit|transparen|deckkraft|\balpha\b|непрозрачн|прозрачн|不透明|透明|투명|شفافية|عتامة/i.test(name);
export const widthsOf = (pen?: string) => (pen ?? "").trim().toLowerCase();
/** What was measured is kept with the manual: the next drawing takes it as it is. */
export async function keepWidths(ctx: PluginContext, app: string, m: Manual | null, tools: Tools, d: Drawn): Promise<void> {
  await keepMix(ctx, app, m, d);
  if (!m || !d.ok || new Set(d.widths?.map(w => w.px)).size < 2) return;
  const all = (m.data.widths ?? {}) as Record<string, Width[]>, key = widthsOf(tools.pen);
  if (JSON.stringify(all[key]) !== JSON.stringify(d.widths)) await setData(ctx, app, { widths: { ...all, [key]: d.widths } });
}
/** Slider positions that are tried when nothing is known: close together where it is thin. */
/** What part of the time colours of its own may take, and how long one takes. */
/** So long its own colours may take at least and at most, by the time there is; and so long one that was begun may still take then. After that it draws with those that are there. */
const OWN_MS = [15_000, 60_000] as const, LAST_MS = 6000;
const COLOURS_PART = .3, COLOUR_S = 1.1;
export const PLACES = [.02, .035, .05, .065, .08, .1, .16, .22, .3, .4, .5];
const FEW = [.02, .1, .3], FEW_PX = [1, 7, 26];
/** From so many seconds on a picture is drawn region by region (core/regions.rs), with so many colours of its own in each round: a program keeps the last ten. */
const REGIONS_S = 30, ROUND = 10, MIX_MS = 1000;
/** How many rounds there are: each costs its colours and going over the picture once more. */
export const roundsIn = (seconds: number) => seconds >= 150 ? 3 : seconds >= 90 ? 2 : 1;
/** What its manual says: the proven functions that draw, choose a size and fill, by their role, never by their names. */
export function toolsOf(m: Manual | null): Tools {
  // By what it does (its check says "broader") as well as by its role: one that was learned before there were roles is found, too.
  const does = (f: Manual["functions"][number]) => { const c = knownOf(f).plan?.check; return f.role ?? (c && "width" in c ? "size" : ""); };
  const pressed = (role: RegExp) => (m?.functions ?? []).filter(f => role.test(does(f)) && f.state === "proven").map(f => {
    const { plan, elements = [] } = knownOf(f), steps = plan ? [...plan.before ?? [], ...plan.steps] : [], name = (k: string) => elements.find(e => e.k === k)?.name ?? "";
    return { free: !!plan?.check && "ink" in plan.check && plan.check.ink === "drag", press: steps.flatMap(s => "press" in s ? [name(s.press)] : []).filter(Boolean), set: steps.flatMap(s => "set" in s ? [name(s.set)] : []).filter(Boolean) };
  });
  // One that follows the hand, before one that makes a line or a frame of every stroke.
  // How broad a line is was proven with one tool, and a slider may be another one for the next tool: these two belong together.
  const drawers = pressed(/^(draw|tool)$/).filter(p => p.press.length), size = pressed(/^size$/), pen = size.find(s => s.set.length && s.press.length)?.press[0] ?? (drawers.find(p => p.free) ?? drawers[0])?.press.at(-1), fill = pressed(/^fill$/).find(p => p.press.length)?.press.at(-1), sizes = [...new Set(size.flatMap(s => s.set.length ? s.set : s.press.slice(-1)))].filter(n => n !== pen && !isClear(n));
  const widths = (m?.data?.widths as Record<string, Width[]> | undefined)?.[widthsOf(pen)];
  return { ...(widths?.length ? { widths } : {}), ...(pen ? { pen } : {}), ...(sizes.length ? { sizes } : {}), ...(fill && fill !== pen ? { fill } : {}) };
}

export const said = ({ detail, like, most, bright, lines, bare, strange, wrong, missing, extra, faint }: Record<string, any>) => ({ ...(wrong ? { wrong: true as const, ...(missing ? { missing } : {}), ...(extra ? { extra } : {}), ...(faint ? { faint: true as const } : {}) } : {}), ...like === undefined ? { bright, lines } : { like, bare, ...(detail === undefined ? {} : { detail }), ...(strange ? { strange: true as const } : {}), ...(most === undefined ? {} : { most: Math.max(most, like) }) } });
const PENS = [/^(pencil|铅笔|鉛筆|연필|bleistift|crayon( à papier)?|lápiz|matita|lápis|карандаш)$/i, /^((paint|art) ?)?(brush(es)?|画笔|刷子|ブラシ|브러시|pinsel|pinceaux?|pincel(es)?|pennell[oi]|кист[ьи])$/i, /\b(pencil|pen|brush|marker)\b|铅笔|画笔/i];
const NO_PEN = /size|width|setting|option|eraser|粗细|大小|选项|设置|橡皮/i, BREADTH = /^((brush|pen|line|stroke|tool)\s*)?(size|thickness|width)\b|粗细|线宽|^(画笔)?大小|stärke|größe|épaisseur|taille|grosor|tamaño|spessore|dimensione|espessura|tamanho/i, BUCKET = /^((flood|bucket) ?fill|fill( with colou?r)?|(paint )?bucket|填充|用颜色填充|油漆桶|颜料桶|塗りつぶし|füllen|remplir|rellenar|riempimento|preencher)$/i;
/** As a person who has never opened this program finds them: the pencil, what makes it thicker, the bucket, by what they are called. Nothing is asked of a model. */
export function namedTools(all: Array<{ role: string; name: string; at?: unknown; enabled?: boolean }>): Tools {
  const press = all.filter(e => e.at && e.name?.trim() && e.enabled !== false && /button|item|tab|radio|box/.test(e.role)).map(e => e.name.trim());
  const pen = PENS.map(p => press.find(n => p.test(n) && !NO_PEN.test(n))).find(Boolean), size = all.find(e => e.at && e.role === "slider" && BREADTH.test(e.name?.trim() ?? "") && !isClear(e.name))?.name.trim(), fill = press.find(n => BUCKET.test(n));
  return { ...(pen ? { pen } : {}), ...(size ? { sizes: [size] } : {}), ...(fill ? { fill } : {}) };
}
export type Clicks = number[][];
export interface Has { colours: Array<{ rgb: number[]; clicks: Clicks }>; pens?: Array<{ width?: number; clicks: Clicks }>; fill?: Clicks }
interface Placed { clicks: Clicks; name: string; to?: number; width?: number }
/** Pens and bucket where they are now, in the window in front. `manual`: they are what the manual says, and it may know more than this window shows. */
export async function findTools(task: DesktopTask, tools: Tools, manual: boolean): Promise<Pick<Has, "pens" | "fill"> & { placed: Placed[] }> {
  const { link } = task;
  const named = async () => tools.pen || tools.sizes?.length || tools.fill ? (await task.elements()).filter(n => n.name && n.at) : [];
  let all = await named();
  // A group is often called like the button in it: what can be pressed goes before it.
  const there = (name: string) => { const its = all.filter(e => e.name.trim().toLowerCase() === name.trim().toLowerCase()); return its.find(e => e.role === "slider") ?? its.find(e => /button|item|tab|box/.test(e.role)) ?? its[0]; }, at = tools.pen ? there(tools.pen) : undefined;
  // How thick it draws is often shown only while a pen is chosen, and the bucket was used last.
  if (at?.at && (tools.sizes ?? []).some(s => !there(s) || isClear(s))) {
    const r = await link.request<{ status: string }>("act", { actions: [{ type: "click", x: at.at.x, y: at.at.y, space: "screen", verify: { name: at.name, role: at.role } }], speed: "fast" }, 20_000).catch(() => null);
    if (r?.status === "completed") { await new Promise(done => setTimeout(done, 250)); all = await named(); }
  }
  // How much shows through is no breadth: at its thin end nothing is seen of a stroke. It may stand there from before, so it is moved to full once.
  const clear = (tools.sizes ?? []).filter(isClear);
  if (clear.length) tools.sizes = tools.sizes!.filter(s => !isClear(s));
  for (const e of all.filter(e => e.role === "slider" && isClear(e.name) && e.at)) {
    const [w, h] = (e as { size?: [number, number] }).size ?? [0, 0], [x, y] = w >= h ? [e.at!.x + w / 2 - 3, e.at!.y] : [e.at!.x, e.at!.y - h / 2 + 3];
    await link.request("act", { actions: [{ type: "click", x: Math.round(x), y: Math.round(y), space: "screen" }], speed: "fast" }, 20_000).catch(() => null);
  }
  // A manual may know more than this window shows now.
  if (manual) { if (tools.sizes) tools.sizes = tools.sizes.filter(there); if (tools.fill && !there(tools.fill)) delete tools.fill; }
  const find = (name: string) => { const n = there(name); if (!n) throw new Error(`nothing called “${name}” is in this window. It has: ${all.map(e => e.name.trim()).filter(Boolean).slice(0, 60).join(", ")}`); return n; };
  /** A click on its own knob moves nothing, and the knob covers the next few places: first far away from there. */
  const slide = (name: string, to: number): Clicks => [...spot(name, to < .55 ? .85 : .15).map(([x, y]) => [x, y, 40] as [number, number, number]), ...spot(name, to)];
  const spot = (name: string, part = .5): Clicks => { const n = find(name), at = n.at!, [w, h] = (n as { size?: [number, number] }).size ?? [0, 0], c = w >= h ? { x: at.x + w * (part - .5), y: at.y } : { x: at.x, y: at.y - h * (part - .5) }; return [[Math.round(c.x), Math.round(c.y), 150]]; };
  // A pen is often half a button and half a list, the list below or at the right: its middle would open that, and the next click would only close it again.
  const half = (name: string): Clicks => { const [w, h] = (find(name) as { size?: [number, number] }).size ?? [0, 0]; return spot(name, w >= h ? .25 : .75); };
  const pen = tools.pen ? half(tools.pen) : [], sizes = (tools.sizes ?? []).flatMap(s => {
    const all = tools.fine ? [] : tools.widths?.filter(w => w.name.trim().toLowerCase() === s.trim().toLowerCase()) ?? [], known = tools.few ? FEW_PX.flatMap(px => [...all].sort((a, b) => Math.abs(a.px - px) - Math.abs(b.px - px)).slice(0, 1)).filter((w, i, l) => l.indexOf(w) === i) : all;
    return find(s).role === "slider" ? known.length > 1 && known.every(w => w.to !== undefined) ? known.map(w => ({ clicks: slide(s, w.to!), width: w.px, name: s, to: w.to })) : (tools.fine ? PLACES.slice(0, 1) : tools.few ? FEW : PLACES).map(to => ({ clicks: slide(s, to), name: s, to })) : [{ clicks: spot(s), name: s, ...(known[0] ? { width: known[0].px } : {}) }];
  });
  return { placed: sizes, ...(sizes.length || pen.length ? { pens: sizes.length ? sizes.map(({ clicks, width }: { clicks: Clicks; width?: number }) => ({ ...(width ? { width } : {}), clicks: [...pen, ...clicks] })) : [{ clicks: pen }] } : {}), ...(tools.fill ? { fill: spot(tools.fill) } : {}) };
}
/** The colours this picture needs most, in the place of those it needs least, before the first stroke. */
export async function ownColours(task: DesktopTask, o: { picture: number; canvas: number[]; colours: Has["colours"]; most: number; ms?: number; known: Mix | null; own: boolean; signal?: AbortSignal; /** Which ones, where that is known already. */ wishes?: Array<{ rgb: number[]; instead: number }> }): Promise<{ colours: Has["colours"]; own: Pick<Drawn, "mixed" | "mix" | "proof"> }> {
  const { own: wishes } = o.wishes ? { own: o.wishes } : o.most ? await task.link.request<{ own: Array<{ rgb: number[]; instead: number }> }>("paint.own", { picture: o.picture, colours: o.colours.map(c => c.rgb), most: o.most }, 20_000).catch(() => ({ own: [] })) : { own: [] };
  if (!wishes.length) return { colours: o.colours, own: {} };
  const set = task.timing?.coloursMs, ms = set ?? Math.min(OWN_MS[1], Math.max(OWN_MS[0], o.ms ?? 0)), late = new AbortController(), mixer = new Mixer(task, o.canvas, o.signal ? AbortSignal.any([o.signal, late.signal]) : late.signal, o.own, (n, of) => { if (!late.signal.aborted) task.doing?.({ kind: "colours", n, of }); });
  let timer: NodeJS.Timeout | undefined;
  const r = await Promise.race([mixer.all(o.known, wishes, o.colours, Date.now() + ms).catch(() => null), new Promise<"late">(ok => { timer = setTimeout(() => ok("late"), set ?? ms + LAST_MS); })]);
  clearTimeout(timer); task.doing?.(null);
  if (r === "late") {
    // A dialog that does not answer (Paint's own on some computers): it is closed, and what the palette shows now is what there is.
    late.abort();
    for (let n = 0; n < 12; n++) { try { await task.link.request("act", { actions: [{ type: "keypress", keys: ["ESC"] }], speed: "fast" }, 25_000); break; } catch (error) { if (!/busy/.test((error as Error).message)) break; await new Promise(done => setTimeout(done, 300)); } }
    // While the dialog goes away no palette is seen at all: what was mixed until then would be lost.
    let now = await mixer.squares().catch(() => []);
    for (let n = 0; n < 12 && now.length < o.colours.length; n++) { await new Promise(done => setTimeout(done, 250)); now = await mixer.squares().catch(() => []); }
    return { colours: now.length >= o.colours.length / 2 ? now : o.colours, own: { mixed: 0 } };
  }
  if (mixer.broken && !(await task.myTurn())) throw new Error("the task is over");
  return r ? { colours: r.colours, own: { mixed: r.mixed, ...(r.mix ? { mix: r.mix, proof: `#${wishes[0].rgb.map(v => v.toString(16).padStart(2, "0")).join("")}` } : {}) } } : { colours: o.colours, own: {} };
}
export async function drawPicture(task: DesktopTask, wish: Wish, manual: Manual | null = null): Promise<Drawn> {
  const { link } = task, seconds = Math.min(3600, Math.max(5, Math.round(wish.seconds ?? 30))), way = wish.way ?? "dots", tools = { ...toolsOf(manual), ...wish.tools };
  let app: string | undefined, paper: number[] | undefined, taken = 0, again = 0;
  try {
    if (!(WAYS as readonly string[]).includes(way)) throw new Error(`way: ${WAYS.join(", ")}`);
    const its = await link.request<{ picture: number; width: number; height: number }>("paint.read", typeof wish.picture === "string" ? { path: wish.picture } : { kept: wish.picture.kept }, 30_000), picture = its.picture;
    if (!(await task.myTurn())) throw new Error("the task is over");
    const place = await link.request<{ over?: string; canvas: number[]; app: string; used?: number; colour?: number[]; at?: number[] }>("paint.canvas", { over: true, ...(wish.goesOn || wish.only ? { on: true, known: wish.paper } : {}) }, 20_000);
    if (place.over) return { ok: false, way, over: place.over, why: `the window “${place.over}” lies over the one with the paper: it has to be moved away first` };
    const has = await link.request<Has>("paint.tools", { canvas: place.canvas }, 20_000);
    app = place.app;
    paper = place.at && [place.canvas[0] - place.at[0], place.canvas[1] - place.at[1], place.canvas[2], place.canvas[3], place.at[2], place.at[3]];
    // An even part of something that is there looks like a small paper, or like a coloured one.
    const k = wish.paper, small = !!paper && k?.length === 6 && k[4] === paper[4] && k[5] === paper[5] && paper[2] * paper[3] < k[2] * k[3] * .9;
    // What is still bare of a paper that was begun is not the paper.
    if (wish.goesOn && small && place.at) { place.canvas = [place.at[0] + k![0], place.at[1] + k![1], k![2], k![3]]; paper = k; }
    // One that was made smaller for another picture is a small paper: there is nothing to be taken back.
    if (wish.fresh && ((place.used ?? 0) > 3 || small && !(await task.elements()).some(undone) || place.colour?.some(c => c < 235))) return { ok: false, used: true, way, app, why: "something is on this paper already: open a new one, or draw over it (goes_on)" };
    // In a few seconds the dialog would take what the drawing needs.
    if (!wish.goesOn && !wish.only && seconds >= 20 && (place.used ?? 0) <= 3 && Math.abs(place.canvas[2] / place.canvas[3] / (its.width / its.height) - 1) > .03) {
      const fit = await fitPaper(task, its, place as never, !task.record.ways || task.record.ways.only.includes("keys")).catch(error => { if (task.final) throw error; return null; });
      if (fit) { Object.assign(place, { canvas: fit.canvas, at: fit.at }); paper = place.at && [place.canvas[0] - place.at[0], place.canvas[1] - place.at[1], place.canvas[2], place.canvas[3], place.at[2], place.at[3]]; Object.assign(has, await link.request<Has>("paint.tools", { canvas: place.canvas }, 20_000)); }
    }
    if (wish.only === "compare") { const r = await link.request<Record<string, any>>("paint.compare", { picture, canvas: place.canvas, way, tools: has }, 60_000); return { ok: true, way, app, paper, ...said(r) }; }
    if (!has.colours.length) {
      // The bars of a window that just opened come after its paper; and where it is narrow the colours are folded into one button: it is made larger then.
      for (let n = 0; n < 9 && !has.colours.length; n++) {
        if (n === 4) { const { window } = await link.request<{ window: number }>("paint.canvas", {}, 20_000); await link.request("paint.tile", { windows: [window] }, 15_000).catch(() => null); }
        await new Promise(done => setTimeout(done, 300));
        const now = await link.request<{ canvas: number[]; at?: number[] }>("paint.canvas", {}, 20_000).catch(() => null);
        if (now) { place.canvas = now.canvas; place.at = now.at; has.colours = (await link.request<Has>("paint.tools", { canvas: now.canvas }, 20_000)).colours; }
      }
      if (!(await task.myTurn())) throw new Error("the task is over");
      if (place.at) paper = [place.canvas[0] - place.at[0], place.canvas[1] - place.at[1], place.canvas[2], place.canvas[3], place.at[2], place.at[3]];
    }
    if (!has.colours.length) throw new Error("no palette is seen in this window, also not after it was made larger: small fields in different colours beside the paper");
    const begun = Date.now();
    // While something stands on the paper its colours stay as they are.
    const regions = (way === "dots" || way === "close") && seconds >= REGIONS_S, most = regions ? Math.min(roundsIn(seconds) * ROUND, Math.floor(seconds / 6)) : 0, mixing = way !== "sketch" && !wish.goesOn && !wish.plain;
    // Region by region: what the picture needs most, in rounds, as its own colours have only ten places. The details come last, with the last ones.
    const wishes = regions && mixing ? (await link.request<{ own: Array<{ rgb: number[]; instead: number }> }>("paint.own", { picture, canvas: place.canvas, colours: has.colours.map(c => c.rgb), most, regions: true }, 30_000).catch(() => ({ own: [] }))).own : [];
    let rounds = Array.from({ length: Math.ceil(wishes.length / ROUND) }, (_, i) => wishes.slice(i * ROUND, i * ROUND + ROUND)), round = 0;
    const mixes = mixing && (!regions || rounds.length) ? await ownColours(task, { ...(regions ? { wishes: rounds[0] } : {}), picture, canvas: place.canvas, colours: has.colours, most: Math.min(24, Math.floor(seconds * COLOURS_PART / COLOUR_S)), ms: seconds * COLOURS_PART * 1000, known: wish.mix ?? mixOf(manual), own: wish.own === true, signal: wish.signal }) : null, own = { ...mixes?.own };
    // Where no colour came, or each takes the place of another one for good, there is no second round.
    if (!mixes?.own.mixed || !mixes.own.mix?.open) rounds = rounds.slice(0, 1);
    if (mixes) has.colours = mixes.colours;
    // Nobody said with what, and no manual knows: whatever is chosen now may be a tool that draws nothing.
    if (!wish.manual && !tools.pen) Object.assign(tools, { ...namedTools(await task.elements()), ...tools });
    // A sketch is fine lines. In his Paint, trying eleven breadths and going back and forth between them took most of a minute, and the picture was not there.
    if (way === "sketch") tools.fine = true;
    if (regions) tools.few = true;
    let placed: Placed[] = [];
    const others = async () => { const { placed: all, ...has } = await findTools(task, tools, wish.manual === true); placed = all; return has; };
    Object.assign(has, await others());
    const widths = (l: unknown) => (Array.isArray(l) ? l as number[][] : []).flatMap(([x, y, px]): Width[] => { const p = placed.find(p => p.clicks.at(-1)?.[0] === x && p.clicks.at(-1)?.[1] === y); return p && px > 0 ? [{ name: p.name, ...(p.to === undefined ? {} : { to: p.to }), px }] : []; }).sort((a, b) => a.px - b.px);
    // Of a few that are as broad as they were known to be, all are kept.
    const measured = (now: Width[]) => tools.few && (tools.widths?.length ?? 0) > now.length && now.every(w => tools.widths!.some(k => k.name === w.name && k.to === w.to && Math.abs(k.px - w.px) <= 1)) ? tools.widths! : now;
    // Mixing colours is part of the time he gave; most of it is for drawing all the same.
    const end = Math.max(begun + seconds * 1000, Date.now() + seconds * 700), off = () => void link.request("paint.stop", {}, 5000).catch(() => undefined);
    // Asked before it began to draw, it is asked once more.
    const ending = async <T>(work: Promise<T>): Promise<T> => { if (!wish.signal) return work; const again = setInterval(() => { if (wish.signal!.aborted) off(); }, 300); wish.signal.addEventListener("abort", off, { once: true }); try { return await work; } finally { clearInterval(again); wish.signal.removeEventListener("abort", off); } };
    let strokes = 0;
    for (let goesOn = wish.goesOn === true; ;) {
      const later = rounds.slice(round + 1).flat(), left = Math.max(5, Math.round((end - Date.now() - later.length * MIX_MS) / Math.max(1, rounds.length - round) / 1000)), r = await ending(link.request<Record<string, any>>("paint.draw", { picture, canvas: place.canvas, way: regions ? "regions" : way, seconds: left, tools: has, seed: wish.seed ?? 1, goesOn, ...(later.length ? { later: later.map(c => c.rgb) } : {}) }, (left + 90) * 1000));
      if (r.status === "paused" && wish.signal?.aborted) return { ok: false, stopped: true, way, app, paper, why: "stopped" };
      if (r.status === "paused") {
        taken++;
        // What stands there stays; when he lets go, only what is missing is drawn.
        if (!(await task.myTurn())) throw new Error("the task is over");
        const now = await link.request<{ canvas: number[] }>("paint.canvas", {}, 20_000).catch(() => null);
        if (now && now.canvas.some((v, i) => Math.abs(v - place.canvas[i]) > 3) && !goesOn && taken === 1) place.canvas = now.canvas;
        goesOn = true;
        continue;
      }
      // Its bars went to another place, or the paper did, or PKM's own list came over it: a look where all of it is now, and on with what is missing.
      if (r.status === "failed" && /no longer seen|PKM's own controls/.test(String(r.why)) && again < 3 && Date.now() < end - 3000) {
        again++;
        const now = await link.request<{ canvas: number[] }>("paint.again", {}, 20_000).catch(() => null), there = now && await link.request<Has>("paint.tools", { canvas: now.canvas }, 20_000).catch(() => null);
        if (now && there?.colours.length) {
          place.canvas = now.canvas; has.colours = there.colours;
          Object.assign(has, await others());
          goesOn = true;
          continue;
        }
      }
      if (r.status !== "done") throw new Error(r.why ?? r.status);
      strokes += r.strokes ?? 0;
      if (later.length && end - Date.now() > later.length * MIX_MS + 5000) {
        round++;
        // How broad its pens are is known now, and what stands on the paper stays.
        has.pens = has.pens?.flatMap(p => { const [x, y] = p.clicks.at(-1) ?? [], w = (r.widths as number[][] | undefined)?.find(w => w[0] === x && w[1] === y)?.[2]; return w ? [{ ...p, width: w }] : []; });
        if (!has.pens?.length) Object.assign(has, await others());
        const more = await ownColours(task, { picture, canvas: place.canvas, colours: has.colours, most, wishes: rounds[round], known: own.mix ?? null, own: wish.own === true, signal: wish.signal });
        has.colours = more.colours; own.mixed = (own.mixed ?? 0) + (more.own.mixed ?? 0); goesOn = true;
        continue;
      }
      // What stands on the paper now, as a file of its own: whoever goes on with it needs no window.
      const file = wish.save && r.at ? (await link.request<{ file: string }>("paint.read", { region: r.at, save: wish.save, new: true }, 30_000)).file : undefined;
      return { ok: true, way, app, paper, ...(file ? { file } : {}), ...own, colours: has.colours.length, pens: has.pens?.length ?? 1, widths: measured(widths(r.widths)), ...(placed.filter(p => p.to !== undefined).length > 1 && new Set(widths(r.widths).map(w => w.px)).size < 2 && !placed.some(p => p.width) ? { dead: [...new Set(placed.map(p => p.name))] } : {}), strokes, seconds: regions ? Math.round((Date.now() - begun) / 100) / 10 : r.seconds, ...said(r), ...(taken ? { taken } : {}) };
    }
  } catch (error) { return { ok: false, why: (error as Error).message, way, ...(app ? { app } : {}), ...(paper ? { paper } : {}), ...(taken ? { taken } : {}) }; }
}
/** What is wrong with it, in words; "": nothing that was noticed. */
export function wrongText(d: Drawn, lang: Lang = "en"): string {
  const w = words(lang).picture.wrong, some = (n: number | undefined, one: string, many: string) => !n ? "" : n === 1 ? one : fill(many, { n });
  return d.wrong ? [some(d.missing, w.missing1, w.missing), some(d.extra, w.extra1, w.extra), d.faint ? w.faint : ""].filter(Boolean).join(w.and) : "";
}
/** Good enough to be called done: near what is possible here, and nothing in it that a person would point at. */
export const goodEnough = (d: Drawn) => nearEnough(d) && !d.wrong;
/** Whether more strokes could help: that is by its colours only. What is wrong stays wrong when the same is drawn once more. */
export const nearEnough = (d: Drawn) => !d.strange && (d.like === undefined ? Math.min(d.lines ?? 100, d.bright ?? 100) >= SEEN : d.like >= (d.most ?? 100) * .8);
/** A sketch in which fewer of the lines and shades are there is none. */
const SEEN = 50;
export const pictureText = (d: Drawn) => d.ok ? `${goodEnough(d) ? "done, the whole picture is there" : "drawn, but parts are still off: goes_on true draws only what is missing"}: ${d.wrong ? `NOT RIGHT: ${wrongText(d)}. Tell the user so; ` : ""}${d.like === undefined ? `brightness ${d.bright} %, contours ${d.lines} %` : d.detail !== undefined ? `${d.detail} % of what one sees in the picture is there` : `${d.like} % like the picture${d.most === undefined ? "" : `, of ${d.most} % that are possible with the ${d.colours} colours of this program`}`}${d.strange ? ", but something lies on the paper that is not part of it" : ""}, compared on the screen by PKM; ${d.strokes} strokes, ${d.seconds} s${d.taken ? `; the user had the mouse ${d.taken}×, it went on afterwards` : ""}` : `not drawn: ${d.why}`;
