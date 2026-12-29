/**
 * How sure the recognizer is of its least certain word, for an answer that sends something. X-ASR tells a probability for
 * each piece; a model that tells none reads a short sentence twice, with other silence around it: both have to be the same.
 */
const SHORT_S = 3;
const letters = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
export async function leastSure(r: { text?: unknown; tokens?: unknown; ys_log_probs?: unknown }, seconds: number, again: () => Promise<string>): Promise<number | undefined> {
  const text = String(r.text ?? "");
  if (!letters(text)) return undefined;
  const probs = Array.isArray(r.ys_log_probs) ? r.ys_log_probs.map(Number) : [], tokens = Array.isArray(r.tokens) ? r.tokens.map(String) : [];
  if (probs.length && probs.length === tokens.length) {
    const words = probs.filter((_, i) => letters(tokens[i]));
    if (words.length) return Math.round(Math.exp(Math.min(...words)) * 1000) / 1000;
  }
  return seconds > SHORT_S ? undefined : letters(await again()) === letters(text) ? 1 : 0;
}
