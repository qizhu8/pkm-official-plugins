// A picture made from a number (hills, a sun, a house) as a png, and how far from it the paper of the drawing program nobody knows is: read by the test itself.
import zlib from "node:zlib";

const crc = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c >>> 1 ^ (c & 1 ? 0xedb88320 : 0); } return ~c >>> 0; };
const chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), e = Buffer.alloc(4); n.writeUInt32BE(data.length); e.writeUInt32BE(crc(b)); return Buffer.concat([n, b, e]); };
/** Hills, a sun and a house, all from a number. */
export function landscape(seed, w = 320, h = 200) {
  let s = seed; const r = () => (s = s * 1103515245 + 12345 & 0x7fffffff) / 0x7fffffff, sun = [r() * w, r() * h * .4, 14 + r() * 16], house = [w * (.1 + r() * .6), 40 + r() * 40], a = r() * 6, px = (x, y) => {
    if (x > house[0] && x < house[0] + house[1] && y > h * .55 && y < h * .55 + house[1]) return y < h * .55 + house[1] * .3 ? [170, 40, 40] : [235, 215, 180];
    if ((x - sun[0]) ** 2 + (y - sun[1]) ** 2 < sun[2] ** 2) return [250, 210, 60];
    return y > h * .7 + 12 * Math.sin(x / 40 + a) ? [60, 140, 70] : [120 + y / 3, 170 + y / 4, 235];
  };
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(px(x, y).map(Math.round), y * (w * 3 + 1) + 1 + x * 3);
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return { png: Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]), at: (x, y) => px(x * w, y * h) };
}
/** How far the paper is from the picture, in the middle of each field that shows some of it (0 to 255). */
export async function apart(helper, pic) {
  const [A, D] = [48, 36], size = await helper.request("sim.atelier", { size: true }), all = await helper.request("sim.atelier", { across: A, down: D }), { board } = size, by = Math.min(board[0] / 320, board[1] / 200), [w, h] = [320 * by / board[0], 200 * by / board[1]];
  let sum = 0, n = 0;
  for (let y = 0; y < D; y++) for (let x = 0; x < A; x++) { const [u, v] = [((x + .5) / A - (1 - w) / 2) / w, ((y + .5) / D - (1 - h) / 2) / h]; if (u < .03 || v < .03 || u > .97 || v > .97) continue; const want = pic.at(u, v), is = all[y * A + x]; sum += (Math.abs(want[0] - is[0]) + Math.abs(want[1] - is[1]) + Math.abs(want[2] - is[2])) / 3; n++; }
  return sum / n;
}
