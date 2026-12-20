/** Frontmatter exactly as the legacy PKM readers parse it (the same parser as pkm.knowledge). */

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/**
 * The legacy line parser (Python `_parse` and filestore `parseStoreFrontmatter`): one `key: JSON-or-text` per line.
 * `store` mirrors filestore, which turns an unparsable `[...]` value into an empty list.
 */
export function parseFrontmatter(text: string, store = false): { fm: Record<string, any>; body: string } {
  const match = FRONTMATTER.exec(text);
  if (!match) return { fm: {}, body: text };
  const fm: Record<string, any> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const index = line.indexOf(":");
    if (index < 0) continue;
    const key = line.slice(0, index).trim();
    const raw = line.slice(index + 1).trim();
    if (!key) continue;
    try { fm[key] = JSON.parse(raw); }
    catch {
      // Python's str.strip("\"'") removes every surrounding quote; filestore removes one and empties a broken list.
      fm[key] = !store ? raw.replace(/^["']+|["']+$/g, "") : raw.startsWith("[") ? [] : raw.replace(/^["']|["']$/g, "");
    }
  }
  return { fm, body: text.slice(match[0].length) };
}
