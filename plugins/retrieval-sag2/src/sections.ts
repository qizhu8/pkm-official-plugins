/**
 * L2 Markdown sections — the same slicing as pkm.retrieval-bm25 (`src/passages.ts`, a port of legacy
 * `retrieval-passages.ts`): ATX / setext headings outside code fences start a section; a section longer than
 * 4,000 characters splits into blocks. Kept identical so both backends name the same sections (same ranges and ids).
 */
import { createHash } from "node:crypto";

export const MAX_SLICE = 4_000;
export interface Slice { start: number; end: number; scope: string }
type Span = { start: number; end: number };
type Section = Span & { headings: Span[] };

export const hash = (value: string) => createHash("sha256").update(value).digest("hex");

function sections(body: string): Section[] {
  const result: Section[] = [], headings: Array<Span & { depth: number }> = [];
  const lines = [...body.matchAll(/[^\n]*(?:\n|$)/g)].filter(line => line[0]);
  let start = 0, fence: { character: string; length: number } | undefined;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index], value = line[0].replace(/[\r\n]+$/, ""), offset = line.index!;
    const delimiter = value.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (delimiter) {
      if (!fence) fence = { character: delimiter[1][0], length: delimiter[1].length };
      else if (delimiter[1][0] === fence.character && delimiter[1].length >= fence.length && value.slice(delimiter[0].length).trim() === "") fence = undefined;
      continue;
    }
    if (fence) continue;
    const atx = value.match(/^(?:\uFEFF)?(#{1,6})\s+\S/);
    const underline = index + 1 < lines.length && /^[ \t]*(?:={3,}|-{3,})[ \t]*\r?\n?$/.test(lines[index + 1][0]) && value.trim();
    if (!atx && !underline) continue;
    if (offset > start) result.push({ start, end: offset, headings: headings.map(({ start, end }) => ({ start, end })) });
    const depth = atx ? atx[1].length : lines[index + 1][0].trim()[0] === "=" ? 1 : 2;
    while (headings.length && headings[headings.length - 1].depth >= depth) headings.pop();
    const end = offset + line[0].length + (underline ? lines[index + 1][0].length : 0);
    headings.push({ start: offset, end, depth });
    start = offset;
    if (underline) index++;
  }
  if (start < body.length) result.push({ start, end: body.length, headings });
  return result;
}

function blocks(body: string, section: Section): Span[] {
  const result: Span[] = [];
  let start = section.start, fence: { character: string; length: number } | undefined;
  const push = (end: number) => { if (body.slice(start, end).trim()) result.push({ start, end }); start = end; };
  for (const line of body.slice(section.start, section.end).matchAll(/[^\n]*(?:\n|$)/g)) {
    if (!line[0]) continue;
    const offset = section.start + line.index!, end = offset + line[0].length;
    const value = line[0].replace(/[\r\n]+$/, ""), delimiter = value.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (delimiter) {
      if (!fence) { push(offset); fence = { character: delimiter[1][0], length: delimiter[1].length }; }
      else if (delimiter[1][0] === fence.character && delimiter[1].length >= fence.length && value.slice(delimiter[0].length).trim() === "") { fence = undefined; push(end); }
    } else if (!fence && !value.trim()) push(end);
  }
  push(section.end);
  const merged: Span[] = [];
  for (const unit of result) {
    const previous = merged[merged.length - 1];
    const text = body.slice(unit.start, unit.end).trimStart();
    const before = previous && body.slice(previous.start, previous.end).trimEnd();
    if (previous && (/^(?:[-+*] |\d+[.)] )/.test(text)
      || /(?:\b(?:not|no|never)\b|不|没有|禁止)/i.test(before!) && !/[.!?。！？]["'”’)]*$/.test(before!)
      || /[0-9]/.test(before!.slice(-1)) && /^(?:[%°µμ]|[\p{L}])/u.test(text))) previous.end = unit.end;
    else merged.push({ ...unit });
  }
  return merged;
}

/** The slices of a document body: whole sections, or blocks of a section over 4,000 characters. */
export function slice(body: string): Slice[] {
  if (!body) return [];
  return sections(body).flatMap(section => {
    const scope = section.headings.map(h => body.slice(h.start, h.end).trim().split(/\r?\n/)[0]).join(" > ");
    if (section.end - section.start <= MAX_SLICE) return [{ start: section.start, end: section.end, scope }];
    return blocks(body, section).map(unit => ({ start: unit.start, end: unit.end, scope }));
  }).filter(s => body.slice(s.start, s.end).trim());
}
