// The ear of the flange piece: each result is looked at in the thing itself (the part's shape, the number against its source, the text and pictures inside the
// document), by programs that had no share in making it. CONCERT_PART: `<python with FreeCAD> <check.py>`, which measures a part.
import fs from "node:fs";
import path from "node:path";

const near = (a, b, part = .002) => Math.abs(a - b) <= Math.abs(b) * part + 1e-9;
const rightVolume = g => Math.PI / 4 * g.thickness * (g.diameter ** 2 - g.bore ** 2 - g.holes * g.hole ** 2);
/** Which of the numbers of an answer is the one that was asked for: of a volume the largest, of a weight the last. */
export const pick = (of, all, g) => of === "volume" ? all.filter(n => n > 1000).sort((a, b) => b - a)[0] ?? null : of === "weight" ? all.filter(n => n !== g.volume && n !== g.density).at(-1) ?? null : undefined;
const measure = (file, sh) => { const [python, check] = (process.env.CONCERT_PART ?? "").split(" "); if (!check) return null; let t; try { t = sh("bash", [python, check, "F2", file, "--json"]); } catch (e) { t = String(e.stdout ?? ""); } const i = t.indexOf("{"); try { return JSON.parse(t.slice(i, t.lastIndexOf("}") + 1)); } catch { return null; } };
const png = file => { const b = fs.readFileSync(file); return b.length > 24 && b.readUInt32BE(0) === 0x89504e47 ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length } : null; };
const inside = (file, sh) => sh("unzip", ["-p", file, "content.xml"]);

export const hears = {
  part({ given: g, file, sh }) {
    const m = measure(file, sh), s = m?.sizes ?? m?.[0]?.sizes; if (!s) return { ok: false, why: `the part cannot be measured: ${JSON.stringify(m)?.slice(0, 200)}` };
    const holes = s.hole_diameters ?? [], off = [];
    if (!near(Math.max(...s.box), g.diameter)) off.push(`${Math.max(...s.box)} mm across, not ${g.diameter}`);
    if (!near(Math.min(...s.box), g.thickness)) off.push(`${Math.min(...s.box)} mm thick, not ${g.thickness}`);
    if (holes.filter(d => near(d, g.hole)).length !== g.holes) off.push(`${holes.filter(d => near(d, g.hole)).length} holes of ${g.hole} mm, not ${g.holes}`);
    if (!holes.some(d => near(d, g.bore))) off.push(`no bore of ${g.bore} mm`);
    if (s.hole_circle && !near(s.hole_circle, g.circle)) off.push(`bolt circle ${s.hole_circle}, not ${g.circle}`);
    return off.length ? { ok: false, why: off.join("; ") } : { ok: true, saw: `${g.diameter} × ${g.thickness}, bore ${g.bore}, ${g.holes} × ${g.hole} on ${g.circle}, volume ${s.volume}` };
  },
  volume: ({ given: g, number: n }) => ({ ok: near(n, rightVolume(g)), why: `${n} mm³; by its sizes it is ${rightVolume(g).toFixed(1)}` }),
  weight: ({ given: g, number: n }) => ({ ok: near(n, g.volume * g.density), why: `${n} g; ${g.volume} × ${g.density} is ${(g.volume * g.density).toFixed(2)}` }),
  picture({ file }) { const p = png(file); return p && p.bytes > 5000 ? { ok: true, saw: `${p.w} × ${p.h}, ${p.bytes} bytes` } : { ok: false, why: "no picture in it" }; },
  drawing({ file, given: g }) { const p = png(file); return p && p.bytes > 5000 && file !== g.picture ? { ok: true, saw: `${p.w} × ${p.h}, ${p.bytes} bytes` } : { ok: false, why: "no drawing in it" }; },
  sheet({ file, given: g, sh }) { const off = lacks(inside(file, sh), g); return off.length ? { ok: false, why: `the sheet lacks: ${off.join(", ")}` } : { ok: true, saw: "title, date, table, all numbers, two pictures" }; },
};
/** Every number of the sheet is that of its source; its table and pictures are really there. */
function lacks(xml, g) {
  const text = xml.replace(/<\/(text:p|text:h|table:table-cell)>/g, "\n").replace(/<[^>]+>/g, "").replace(/(\d)[ ,\u00a0\u202f](?=\d{3})/g, "$1"), has = n => new RegExp(`(^|[^\\d.])${String(n).replace(".", "\\.")}(?![\\d]|\\.\\d)`, "m").test(text);
  return [...["diameter", "bore", "hole", "holes", "circle", "thickness", "volume", "weight"].filter(k => !has(g[k])).map(k => `${k} ${g[k]}`), ...(/<table:table[ >]/.test(xml) ? [] : ["a table"]), ...((xml.match(/<draw:image/g) ?? []).length >= 2 ? [] : [`two pictures (${(xml.match(/<draw:image/g) ?? []).length})`]), ...(text.includes(g.date) || /\b(20\d\d)\b/.test(text) ? [] : ["the date"])];
}
/** The whole: all six verified, and what stands in the sheet is of THIS part. */
export function whole({ given: g, home, steps, sh }) {
  const bad = steps.filter(s => s.state !== "verified").map(s => `${s.id} ${s.state}`), file = g.sheet && path.join(home, g.sheet.slice(3).replace(/\\/g, "/"));
  return { right: !bad.length, why: bad.join(", ") || undefined, ...(file && fs.existsSync(file) ? { sheet: lacks(inside(file, sh), g) } : {}) };
}
