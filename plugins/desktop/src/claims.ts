/**
 * What a model says at the end about values it set. A number that was sent to a program is not yet one that stands there: only what was read back from its
 * field, or stands in the elements after the last change, may be said as it is. The rest is looked at once, and then said to be not checked.
 */
const NUMBER = /(?<![\p{L}\d.,])[-−]?\d+(?:[ ,.]\d{3})*(?:[.,]\d+)?(?![\d])/gu;
/** "1,250.00" and "1250" are one number; "20.00 mm" is 20. */
export const numbers = (s: string): string[] => [...s.matchAll(NUMBER)].map(m => {
  const bare = m[0].replace("−", "-").replace(/[ ,](?=\d{3}(?!\d))/g, "").replace(",", "."), n = Number(bare);
  return Number.isFinite(n) ? String(Math.round(n * 1e6) / 1e6) : bare;
});
/** A field that holds one number: what it is. */
const only = (s: string): string | null => /^\s*[-−+]?\d[\d.,\s]*\s*(%|°|["'′″]|\p{L}{1,4}[²³]?)?\s*$/u.test(s) ? numbers(s)[0] ?? null : null;
const MM: Record<string, number> = { mm: 1, cm: 10, dm: 100, m: 1000, in: 25.4, '"': 25.4, "″": 25.4, "'": 304.8, "′": 304.8, ft: 304.8, pt: 25.4 / 72, pc: 25.4 / 6 };
/** What a field shows instead of the number that was typed into it; null: it is that number, or no number at all. */
export function unread(typed: string, shows: string): string | null {
  const want = only(typed), is = only(shows);
  if (want === null || is === null) return null;
  const [a, b] = [typed, shows].map(s => /(%|°|["'′″]|\p{L}{1,4}[²³]?)\s*$/u.exec(s.trim())?.[1].toLowerCase() ?? "");
  // A program may show it in a unit of its own: 6 cm are 2.36″. Where the units cannot be compared nothing is claimed.
  if (a && b && a !== b) { const x = MM[a], y = MM[b], digits = /[.,](\d+)/.exec(shows)?.[1].length ?? 0; return x && y && Math.abs(Number(want) * x / y - Number(is)) > 0.6 * 10 ** -digits ? shows.trim() : null; }
  return want === is ? null : shows.trim();
}

const SETS = /\b(set|sets|setting|change|resize|enter|type|make it|give it)\b|设|改成|改为|输入|调到|调成/i;
/** The numbers of the answer that this task set and that nobody has read since: `typed` into a field that does not tell, or only `said` in what a step was for. */
export function claims(summary: string, of: { intents: string[]; typed: string[]; /** Read back from the fields. */ stood: string[]; /** The elements after the last change. */ now: string }): { typed: string[]; said: string[] } {
  const read = new Set([...of.stood, of.now].flatMap(numbers)), own = [...new Set(numbers(summary))].filter(n => !read.has(n));
  const typed = new Set(of.typed.flatMap(numbers)), said = new Set(of.intents.filter(i => SETS.test(i)).flatMap(numbers));
  return { typed: own.filter(n => typed.has(n)), said: own.filter(n => !typed.has(n) && said.has(n)) };
}
