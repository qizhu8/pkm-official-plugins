/**
 * What is drawn, in words: the helper measures each figure in the picture (core/figures.rs), here it gets its name and its colours, and is compared with
 * what was meant. No model says what is there.
 */

/** As the helper measured it. `round`: its shortest radius to its longest; `full`: how much of its frame it covers; `at`, `high`: percent of the paper. */
export interface Figure { width: number; height: number; ratio: number; round: number; full: number; closed: boolean; outline: number[] | null; inside: number[] | null; empty: boolean; at: [number, number]; high: number }
/** What has to be there: `fill`: a colour, true (any), false (nothing in it); `colour`: of the outline. */
export interface Wanted { shape: string; fill?: string | boolean; colour?: string; where?: string }

/** The colours a person names, in English and Chinese, with the shades that go by them. */
const COLOURS: Record<string, RegExp> = {
  black: /^(black|黑色?)$/i, white: /^(white|白色?)$/i, gray: /^(gr[ae]y|gr[ae]y-50 ?%|灰色?|灰色-50 ?%)$/i, red: /^(red|红色?|dark red|深红色?)$/i, orange: /^(orange|橙色?|橘黄色?)$/i, yellow: /^(yellow|黄色?|gold|金色?)$/i,
  green: /^(green|绿色?|lime|酸橙色?|浅绿色?)$/i, turquoise: /^(turquoise|cyan|青绿色?|青色?|light blue|浅蓝色?)$/i, blue: /^(blue|蓝色?|indigo|靛蓝色?|靛青色?)$/i, purple: /^(purple|violet|紫色?)$/i, brown: /^(brown|棕色?|褐色?)$/i, pink: /^(pink|rose|粉红?色?|玫瑰色?)$/i,
};
export const colourNames = Object.keys(COLOURS);
/** "Red", "红色" → red. */
export const colourOf = (name: string): string | null => colourNames.find(c => COLOURS[c].test(name.trim())) ?? null;
/** What a colour in the picture is called. */
export function colourSeen(rgb: number[]): string {
  const [r, g, b] = rgb.map(v => v / 255), max = Math.max(r, g, b), by = max - Math.min(r, g, b), s = max ? by / max : 0;
  if (max < 0.2) return "black";
  if (s < 0.12) return max > 0.92 ? "white" : max < 0.25 ? "black" : "gray";
  const h = (max === r ? (g - b) / by + 6 : max === g ? (b - r) / by + 2 : (r - g) / by + 4) % 6 * 60;
  if (h < 15 || h >= 335) return s < 0.5 && max > 0.8 ? "pink" : "red";
  if (h < 42) return max < 0.78 ? "brown" : "orange";
  return h < 70 ? "yellow" : h < 165 ? "green" : h < 202 ? "turquoise" : h < 258 ? "blue" : h < 310 && !(s < 0.35 && max > 0.9) ? "purple" : "pink";
}

const SHAPES: Array<[string, RegExp]> = [["circle", /circles?|圆形?|圆圈/i], ["square", /squares?|正方形|方块/i], ["rectangle", /rectangles?|长方形|矩形/i], ["triangle", /triangles?|三角形/i], ["oval", /ovals?|ellipses?|椭圆形?/i]];
/** Width and height are the same: within 3 %, or as near as a line is thick. */
const even = (f: Figure) => Math.abs(f.ratio - 1) <= 0.03 || Math.abs(f.width - f.height) <= 2;
export const shapeOf = (f: Figure): string => !f.closed ? "line" : f.full >= 0.93 ? even(f) ? "square" : "rectangle" : f.full > 0.73 && f.full < 0.83 ? even(f) && f.round >= 0.93 ? "circle" : "oval" : f.full > 0.42 && f.full < 0.58 ? "triangle" : "figure";

/** "circle 0.99 round, outline black, not filled, closed". */
export function described(f: Figure): string {
  const shape = shapeOf(f);
  return [shape === "circle" ? `circle ${f.round.toFixed(2)} round` : `${shape} ${f.ratio.toFixed(2)} : 1`, ...(f.outline ? [`outline ${colourSeen(f.outline)}`] : []), ...(shape === "line" ? ["not closed"] : [f.empty ? "not filled" : f.inside ? `filled ${colourSeen(f.inside)}` : "something in it", "closed"])].join(", ");
}

/** What is not as wanted; null: all of it is right. */
export function differs(f: Figure, w: Wanted): string | null {
  const shape = shapeOf(f), want = SHAPES.find(([, r]) => r.test(w.shape))?.[0] ?? w.shape, [x, y] = f.at;
  // A square is a rectangle, too.
  if (shape !== want && !(want === "rectangle" && shape === "square")) return `it is no ${want}`;
  if (w.colour && (!f.outline || colourSeen(f.outline) !== colourOf(w.colour))) return `its outline is not ${w.colour}`;
  if (w.fill === false && !f.empty) return "it is filled";
  if (w.fill === true && f.empty) return "it is not filled";
  if (typeof w.fill === "string" && (!f.inside || colourSeen(f.inside) !== colourOf(w.fill))) return `it is not filled ${w.fill}`;
  if (w.where && ((/left|左/i.test(w.where) && x >= 50) || (/right|右/i.test(w.where) && x <= 50) || (/top|above|上/i.test(w.where) && y >= 50) || (/bottom|below|下/i.test(w.where) && y <= 50))) return `it is not at the ${w.where}`;
  return null;
}
/** Each of these, every one another figure: what they look like, or what is missing. */
export function finds(wanted: Wanted[], figures: Figure[]): { proof?: string; why?: string } {
  const left = [...figures], out: string[] = [];
  // Those with the most demands choose first.
  for (const w of [...wanted].sort((a, b) => Object.keys(b).length - Object.keys(a).length)) {
    const i = left.findIndex(f => !differs(f, w));
    if (i < 0) return { why: `no ${[w.colour, typeof w.fill === "string" ? `${w.fill} filled` : w.fill ? "filled" : "", w.shape].filter(Boolean).join(" ")}${w.where ? ` at the ${w.where}` : ""}. On the paper: ${figures.slice(0, 6).map(f => `${described(f)}, at ${f.at.join(" %, ")} %`).join("; ") || "nothing"}` };
    out.push(described(left.splice(i, 1)[0]));
  }
  return { proof: out.join("; ") };
}

const FILLER = /^(an?|the|and|is|are|be|stands?|there|both|with|in|on|at|of|paint|paper|picture|drawing|canvas|drawn|visible|one|colou?r(ed)?|画图|画板|画布|纸上|里|中|上|有|一个|一|个|的|和|与|了|已|画好|都|在)$/i;
/** "a circle and a red filled square stand in Paint" → what has to be there. Null: it asks for more than PKM can judge, so nothing is claimed. */
export function wantedIn(text: string): Wanted[] | null {
  const out: Wanted[] = [];
  for (const part of text.split(/,|;|，|；|、|。|\.|\band\b|和|以及|与/i)) {
    let rest = ` ${part} `;
    const take = (r: RegExp) => { const m = rest.match(r)?.[0]; if (m) rest = rest.replace(m, " "); return m; };
    // An ellipse has the sign of a circle in it.
    const shape = ["oval", "square", "rectangle", "triangle", "circle"].find(s => take(SHAPES.find(([n]) => n === s)![1]));
    const outline = take(/\b(outlined?|bordered|outline)\b|轮廓|边框|空心|描边/i), filled = take(/\b(filled|solid|full)\b|实心|填充|填满|涂满/i), where = take(/\bleft\b|\bright\b|左边?|右边?/i);
    const colours = colourNames.filter(c => rest.split(/\s+/).some(w => COLOURS[c].test(w)) || take(new RegExp(COLOURS[c].source.replace(/[\^$]/g, "").split("|").filter(x => /[\u4e00-\u9fff]/.test(x)).map(x => x.replace(/[()]/g, "")).join("|"), "")));
    rest = rest.split(/\s+/).filter(w => w && !FILLER.test(w) && !colourNames.some(c => COLOURS[c].test(w))).join(" ").replace(/画图|画板|画布|纸上|一个|[里中上有的了已都在]/g, "").trim();
    if (rest || colours.length > 1) return null;
    if (!shape) { if (colours.length || filled || outline) return null; continue; }
    out.push({ shape, ...(filled ? { fill: colours[0] ?? true } : colours[0] ? { colour: colours[0] } : {}), ...(where ? { where } : {}) });
  }
  return out.length ? out : null;
}
export function readWanted(v: unknown): Wanted[] | undefined {
  const all = (Array.isArray(v) ? v : [v]).flatMap((x: any): Wanted[] => x && typeof x === "object" && typeof x.shape === "string" && SHAPES.some(([, r]) => r.test(x.shape)) ? [{ shape: x.shape, ...(typeof x.fill === "string" || typeof x.fill === "boolean" ? { fill: x.fill === "none" ? false : x.fill } : {}), ...(typeof x.colour === "string" && x.colour ? { colour: x.colour } : {}), ...(typeof x.where === "string" && x.where ? { where: x.where } : {}) }] : []);
  return all.length ? all.slice(0, 20) : undefined;
}
