/**
 * What a number display should show, worked out by the program from a formula a model named. Never tested on a neutral value: what an operation leaves as it is
 * (0, 1) says nothing of it, so there are two inputs that tell, and a pair for what needs two.
 */
export const INPUTS = ["0.6", "5"] as const, PAIR = ["7", "3"] as const;

const fact = (n: number) => { let r = 1; for (let i = 2; i <= n; i++) r *= i; return Number.isInteger(n) && n >= 0 && n < 171 ? r : NaN; };
const ONE: Record<string, (v: number, turn: number) => number> = {
  sqrt: Math.sqrt, cbrt: Math.cbrt, ln: Math.log, log: Math.log10, exp: Math.exp, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, neg: v => -v, fact,
  sin: (v, t) => Math.sin(v * t), cos: (v, t) => Math.cos(v * t), tan: (v, t) => Math.tan(v * t), sec: (v, t) => 1 / Math.cos(v * t), csc: (v, t) => 1 / Math.sin(v * t), cot: (v, t) => 1 / Math.tan(v * t),
  dms: v => { const s = Math.abs(v) * 3600, d = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return Math.sign(v) * (d + m / 100 + s % 60 / 10000); }, deg: v => { const d = Math.trunc(v), m = Math.trunc((v - d) * 100); return d + m / 60 + ((v - d) * 100 - m) / 36; },
};
/** The value of `sqrt(x)`, `x*y`, `2^x`; NaN: not a formula, or not defined there. `turn`: what an angle is counted in. */
export function formula(text: string, x: number, y = NaN, turn = 1): number {
  const t = text.toLowerCase().replace(/×/g, "*").replace(/÷/g, "/").replace(/√/g, "sqrt").match(/\d+(?:\.\d+)?|[a-z]+|\*\*|[-+*/^%()]/g) ?? [];
  if (t.join("").length !== text.replace(/\s+/g, "").replace(/√/g, "sqrt").length) return NaN;
  let i = 0;
  const atom = (): number => {
    const a = t[i++];
    if (a === undefined) return NaN;
    if (a === "(") { const v = sum(); return t[i++] === ")" ? v : NaN; }
    if (a === "-") return -power();
    if (/^\d/.test(a)) return Number(a);
    if (a === "x") return x;
    if (a === "y") return y;
    if (a === "pi") return Math.PI;
    if (a === "e") return Math.E;
    if (ONE[a] && t[i] === "(") { i++; const v = sum(); return t[i++] === ")" ? ONE[a](v, turn) : NaN; }
    return NaN;
  };
  const power = (): number => { const v = atom(); if (t[i] === "^" || t[i] === "**") { i++; return Math.pow(v, power()); } return v; };
  const product = (): number => { let v = power(); for (; /^([*/%]|mod)$/.test(t[i] ?? "");) { const o = t[i++], r = power(); v = o === "*" ? v * r : o === "/" ? v / r : ((v % r) + r) % r; } return v; };
  const sum = (): number => { let v = product(); while (t[i] === "+" || t[i] === "-") v = t[i++] === "+" ? v + product() : v - product(); return v; };
  const v = sum();
  return i === t.length ? v : NaN;
}
/** The number a line shows, with the marks of his language: "Display is 1,234.5", "0,6". NaN: none. */
export function shown(text: string, comma = false): number {
  const m = /[-−–]?\s?\d[\d.,'\u00a0\u202f]*(?:\s?[eE]\s?[+−-]?\s?\d+)?/g, all = [...text.matchAll(m)].map(x => x[0]);
  const n = all.at(-1);
  if (n === undefined) return NaN;
  const plain = n.replace(/[\s'\u00a0\u202f]/g, "").replace(/[−–]/g, "-");
  return Number((comma ? plain.replace(/\./g, "").replace(",", ".") : plain.replace(/,/g, "")).replace(/\.(?=e|$)/i, ""));
}
/** The same number, as far as a display has room for it. */
export const equal = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * 2e-6);

export interface Read { in: string; out: string }
/**
 * Whether what the display showed is what the claim says. Null: these inputs do not tell. `wrong`: what it should have been.
 * Claims: a formula in x (and y) · `append 7` · `clear` · `back` · `total` · `format` (the same number, written in another way).
 */
export function agrees(claim: string, one: Read[], two: string | null, total: string | null, o: { start: string; comma: boolean }): { yes: boolean | null; saw: string; wrong?: string } {
  const n = (t: string) => shown(t, o.comma), say = (r: Read[]) => r.map(x => `${x.in} → ${x.out}`).join(", "), c = claim.trim().toLowerCase().replace(/^=\s*/, "");
  const add = /^append\s*(\d|\.|point|decimal)/.exec(c);
  if (add) { const d = /\d/.test(add[1]) ? add[1] : ".", ok = one.filter(r => d === "." ? !r.in.includes(".") : true), hit = ok.filter(r => d === "." ? /5[.,]\s*$/.test(r.out.trim()) || /5\s*(point|comma|[.,])/i.test(r.out) : equal(n(r.out), Number(r.in + d))); return { yes: ok.length > 0 && hit.length === ok.length, saw: say(ok) }; }
  if (c === "clear") return { yes: one.every(r => r.out === o.start), saw: say(one) };
  if (c === "back") return { yes: one.every(r => equal(n(r.out), Number(r.in.slice(0, -1) || 0))), saw: say(one) };
  if (c === "format") return { yes: one.some(r => r.out.replace(/\s/g, "") !== r.in && equal(n(r.out), Number(r.in))), saw: say(one) };
  if (c === "total") return total === null ? { yes: null, saw: "" } : { yes: equal(n(total), 21), saw: `7 × 3 → ${total}` };
  if (/\by\b/.test(c)) { if (two === null) return { yes: null, saw: "" }; const want = formula(c, 7, 3); return Number.isFinite(want) ? { yes: equal(n(two), want), saw: `7 and 3 → ${two}`, ...(equal(n(two), want) ? {} : { wrong: String(want) }) } : { yes: null, saw: `7 and 3 → ${two}` }; }
  let last = "";
  for (const turn of /\b(sin|cos|tan|sec|csc|cot)\b/.test(c) ? [Math.PI / 180, 1, Math.PI / 200] : [1]) {
    const want = one.map(r => formula(c, Number(r.in), NaN, turn)), told = one.filter((r, i) => Number.isFinite(want[i]) && !equal(want[i], Number(r.in)));
    // An input it leaves as it is, or for which it is not defined, says nothing.
    if (!told.length) continue;
    const bad = told.filter(r => !equal(n(r.out), want[one.indexOf(r)]));
    if (!bad.length) return { yes: true, saw: say(told) };
    last ||= String(Math.round(want[one.indexOf(bad[0])] * 1e6) / 1e6);
  }
  return last ? { yes: false, saw: say(one), wrong: last } : { yes: null, saw: say(one) };
}
