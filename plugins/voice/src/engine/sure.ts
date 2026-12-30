/**
 * How sure the recognizer is of its least certain word, for an answer that sends something. X-ASR tells a probability for
 * each piece; it changes with the silence around a short word, so a doubtful one is read twice, and counts only when both
 * readings are the same. A model that tells none reads a short sentence twice as well.
 */
interface Raw { text?: unknown; tokens?: unknown; ys_log_probs?: unknown }
export const SHORT_S = 3;
const DOUBT = 0.6;
const letters = (r: Raw) => String(r.text ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
function least(r: Raw): number | undefined {
  const probs = Array.isArray(r.ys_log_probs) ? r.ys_log_probs.map(Number) : [], tokens = Array.isArray(r.tokens) ? r.tokens.map(String) : [];
  const words = probs.length === tokens.length ? probs.filter((_, i) => letters({ text: tokens[i] })) : [];
  return words.length ? Math.round(Math.exp(Math.min(...words)) * 1000) / 1000 : undefined;
}
export async function leastSure(r: Raw, seconds: number, again: () => Promise<Raw>): Promise<number | undefined> {
  if (!letters(r)) return undefined;
  const sure = least(r);
  if (seconds > SHORT_S || sure !== undefined && sure >= DOUBT) return sure;
  const second = await again(), same = letters(second) === letters(r);
  return sure === undefined ? same ? 1 : 0 : same ? Math.max(sure, least(second) ?? 0) : sure;
}
