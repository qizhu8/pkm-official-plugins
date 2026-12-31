const FUNCTIONS: Record<string, (v: number) => number> = { sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, ln: Math.log, log: Math.log10, abs: Math.abs, exp: Math.exp };
/** A sum that a program is to work out, worked out here as well: the two are compared, and no model does it in its head. With `x`: a formula at that place. `null`: it is no sum. */
export function worked(sum: string, x?: number): number | null {
  const s = sum.replace(/^\s*(?:=|[yf]\s*(?:\(\s*x\s*\))?\s*=)/i, "").replace(/²/g, "^2").replace(/³/g, "^3").replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/[×·]/g, "*").replace(/[÷:]/g, "/").replace(/−/g, "-").replace(/\*\*/g, "^").replace(/√/g, "sqrt").replace(/\s+/g, "");
  let i = 0;
  const eat = (c: string) => s.startsWith(c, i) ? (i += c.length, true) : false, fail = (): never => { throw new Error("no sum"); };
  const all = (): number => { let v = part(); for (;;) if (eat("+")) v += part(); else if (eat("-")) v -= part(); else return v; };
  const part = (): number => { let v = sign(); for (;;) if (eat("*")) v *= sign(); else if (eat("/")) v /= sign(); else if (x !== undefined && /^[x(a-z]/i.test(s.slice(i))) v *= power(); else return v; };
  const sign = (): number => eat("-") ? -sign() : eat("+") ? sign() : power();
  const power = (): number => { const v = after(); return eat("^") ? v ** sign() : v; };
  const after = (): number => { let v = one(); for (;;) if (eat("%")) v /= 100; else if (eat("!")) v = factorial(v); else return v; };
  const factorial = (n: number) => { if (!Number.isInteger(n) || n < 0 || n > 170) return fail(); let v = 1; for (let k = 2; k <= n; k++) v *= k; return v; };
  const one = (): number => {
    if (eat("(")) { const v = all(); return eat(")") ? v : fail(); }
    for (const [n, f] of Object.entries(FUNCTIONS)) if (eat(n)) return f(one());
    if (eat("pi")) return Math.PI;
    if (x !== undefined && (eat("x") || eat("X"))) return x;
    const m = /^(\d+(?:\.\d*)?|\.\d+)/.exec(s.slice(i)) ?? fail();
    i += m[0].length;
    return Number(m[0]);
  };
  try { const v = all(); return i === s.length && Number.isFinite(v) ? v : null; } catch { return null; }
}
/** As a display begins with it, however many places it shows. */
export function shownAs(v: number): string {
  const r = Number(v.toPrecision(12));
  if (Number.isInteger(r) && Math.abs(r) < 1e15) return String(r);
  const t = Math.abs(r) < 1e-6 || Math.abs(r) >= 1e15 ? String(r) : r.toFixed(12).replace(/0+$/, ""), whole = t.indexOf(".") + 1;
  // The last places are rounded in one way or another.
  return t.length - whole > 7 ? t.slice(0, whole + 7) : t;
}
/** `{date}`, `{time}` and what a part gave, put in when it is done: the same words another day have that day's date. */
export function filled<T>(value: T, given: Record<string, string>): T {
  if (typeof value === "string") return value.replace(/\{([a-z][a-z0-9_]*)\}/gi, (all, k) => given[k.toLowerCase()] ?? all) as T;
  if (Array.isArray(value)) return value.map(v => filled(v, given)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, filled(v, given)])) as T;
  return value;
}
/** What a value still needs. */
export const needs = (value: unknown): string[] => [...new Set([...JSON.stringify(value).matchAll(/\{([a-z][a-z0-9_]*)\}/gi)].map(m => m[1].toLowerCase()))];
export function now(lang: string): Record<string, string> {
  const d = new Date(), l = lang === "en" ? undefined : lang === "zh-hans" ? "zh-CN" : lang;
  return { date: d.toLocaleDateString(l, { dateStyle: "long" }), time: d.toLocaleTimeString(l, { timeStyle: "short" }) };
}
