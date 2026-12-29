/**
 * What is read aloud: the public prose of an answer, sentence by sentence while it is written. Never code, tables,
 * addresses or markup. `Sentences` takes the text as it streams in and gives back complete sentences.
 */
import { weigh } from "./language.js";

/**
 * What a model meant for the machine and wrote into its answer by mistake: "to=functions.x {…}", "<|channel|>", the bare JSON of a tool call.
 * PKM Chat keeps it back; an older one does not. It is never read aloud and not shown on the call page.
 */
const MACHINE = /<\|[a-z_]{2,24}\|>|<\/?(?:tool_call|function_calls?|invoke|parameter)\b|(?:(?:assistant|commentary|analysis|final)\s+)?\bto=(?:functions|multi_tool_use|browser|python|container|web|[a-z]\w*__)[\w.-]*|(?<![\w.])(?:functions|multi_tool_use)\.\w+|(?:^|\n)\s*\{\s*"[\w-]+"\s*:/i;
/** From there to the end of the paragraph. */
export const withoutMachine = (text: string): string => { for (let m = MACHINE.exec(text); m; m = MACHINE.exec(text)) { const end = text.indexOf("\n\n", m.index + m[0].length); text = text.slice(0, m.index) + (end < 0 ? "" : text.slice(end)); } return text; };

export interface Spoken { text: string; /** Something here is only in the written text. */ skipped: boolean; /** What was left out as a whole. */ what?: "code" | "table" | "formula" }

const CJK = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/;
/** Markup out of one sentence. */
export function plain(raw: string): Spoken {
  let skipped = false;
  const drop = (re: RegExp, to: string | ((...m: string[]) => string)) => { raw = raw.replace(re, (...m: any[]) => { skipped = true; return typeof to === "string" ? to : to(...m); }); };
  drop(/!\[[^\]]*\]\([^)]*\)/g, " ");
  raw = raw.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  drop(/<?\b(?:https?|pkm|file|vscode):\/\/[^\s<>)）。，]+>?/gi, " ");
  // A name in backticks is a word of the sentence; anything longer is code.
  raw = raw.replace(/`([^`]*)`/g, (_m, code: string) => { if (/^[\p{L}\d][\p{L}\d ._-]{0,30}$/u.test(code)) return code.replace(/_/g, " "); skipped = true; return " "; });
  // $x + 1$ is read as it is, \frac{…} is not.
  raw = raw.replace(/\$(?![\s\d])([^$\n]{1,200}?)(?<!\s)\$/g, (_m, f: string) => { if (!/[\\{}^]/.test(f)) return f; skipped = true; return " "; });
  raw = raw.replace(/<\/?[a-z][^>]*>/gi, " ").replace(/^\s*(?:>\s*)*(?:#{1,6}\s+|[-*+•]\s+(?:\[[ xX]\]\s+)?|\d{1,2}[.)、]\s+)?/, "")
    .replace(/\*\*|__|~~|(?<![\w\d])[*_](?=\S)|(?<=\S)[*_](?![\w\d])/g, "")
    // Emoji and pictographs have no sound.
    .replace(/[\p{Extended_Pictographic}\u200d\ufe0f]/gu, "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return { text: /[\p{L}\p{N}]/u.test(raw) ? raw : "", skipped };
}

/** Where the first sentence of `text` ends, or -1. `soon`: a longer first part may also end at a comma, for an early first sound. */
function sentenceEnd(text: string, soon: boolean): number {
  let open = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\n") return i + 1;
    if (c === "`") open = !open;
    if (open) continue;
    if (/[。！？!?…؟۔।]/.test(c)) {
      let end = i + 1;
      while (end < text.length && /[。！？!?…؟۔।”"’')）】」*_]/.test(text[end])) end++;
      // "!=" and "?x=" are not ends.
      if (/[。！？…؟۔।]/.test(c) || end < text.length && /\s/.test(text[end]) || end < text.length && CJK.test(text[end])) return end;
    }
    if (c === "." && i + 1 < text.length && /[\s”"’')]/.test(text[i + 1]) && !/(?:^|[\s(])(?:[A-Za-z]|\d{1,2}|e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|Prof|No|Fig|St)$/.test(text.slice(0, i))) return /[”"’')]/.test(text[i + 1]) ? i + 2 : i + 1;
    if (soon && (/[，；：、]/.test(c) && i >= 9 || /[,;:]/.test(c) && i >= 28 && /\s/.test(text[i + 1] ?? ""))) return i + 1;
  }
  return -1;
}

export class Sentences {
  private rest = "";
  private fence = "";
  private first = true;
  private at0 = true;
  private table = false;
  /** In a paragraph that is for the machine. */
  private machine = false;

  /** `soon`: let the first sentence start early, at a comma. */
  constructor(private readonly soon = true) {}

  push(delta: string): Spoken[] { this.rest += delta; return this.take(false); }
  /** No more text: the rest is the last sentence. */
  end(): Spoken[] { const out = this.take(true); this.rest = ""; return out; }

  private take(all: boolean): Spoken[] {
    const out: Spoken[] = [];
    for (;;) {
      if (this.machine) {
        const end = this.rest.indexOf("\n\n");
        if (end < 0) { this.rest = this.rest.endsWith("\n") && !all ? "\n" : ""; return out; }
        this.rest = this.rest.slice(end + 2); this.machine = false; this.at0 = true;
      }
      if (this.at0) {
        const line = this.rest.indexOf("\n"), head = line < 0 ? this.rest : this.rest.slice(0, line);
        // The start of a line decides (code fence, table): wait until enough of it is there.
        if (line < 0 && !all && /^\s*(?:[`~|$]{0,3}|\d{1,2}[.)]?|[-*+#>]{1,6})$/.test(head)) return out;
        const mark = /^\s*(```+|~~~+|\$\$)/.exec(head)?.[1], oneLine = mark === "$$" && /\S\s*\$\$\s*$/.test(head.replace(/^\s*\$\$/, ""));
        const skip = this.fence !== "" || mark !== undefined || /^\s*\|/.test(head) || /^\s*(?:-{3,}|\*{3,}|={3,})\s*$/.test(head);
        if (skip) {
          if (line < 0 && !all) return out;
          const inside = this.fence !== "", rule = !inside && /^\s*[-*=]{3,}\s*$/.test(head), table = !inside && !mark && !rule;
          if (inside) { if (mark && mark[0] === this.fence[0] && mark.length >= this.fence.length) this.fence = ""; }
          else if (mark && !oneLine) this.fence = mark;
          // One notice for a block, not one a line.
          if (mark && !inside || table && !this.table) out.push({ text: "", skipped: true, what: table ? "table" : mark === "$$" ? "formula" : "code" });
          this.table = table;
          if (line < 0) { this.rest = ""; return out; }
          this.rest = this.rest.slice(line + 1);
          continue;
        }
        this.table = false;
      }
      let end = sentenceEnd(this.rest, this.soon && this.first);
      if (end < 0 && all && this.rest.trim()) end = this.rest.length;
      if (end < 0) return out;
      const mark = this.fence ? null : MACHINE.exec(this.rest.slice(0, end));
      if (mark) {
        const before = plain(this.rest.slice(0, mark.index));
        if (before.text) { this.first = false; out.push(before); }
        this.rest = this.rest.slice(mark.index + mark[0].length); this.machine = true;
        continue;
      }
      const raw = this.rest.slice(0, end);
      this.at0 = raw.endsWith("\n");
      this.rest = this.rest.slice(end);
      const spoken = plain(raw);
      if (!spoken.text && !spoken.skipped) continue;
      if (spoken.text) this.first = false;
      out.push(spoken);
    }
  }
}

/** A long sentence in parts, at its commas: the first is heard while the next is made. */
export function clauses(text: string, max = 40, first = 16): string[] {
  const out: string[] = [];
  let now = "";
  for (const c of text.split(/(?<=[,;:]\s)|(?<=[、，；：،])/)) { if (now && weigh(now + c) > (out.length ? max : first)) { out.push(now.trim()); now = ""; } now += c; }
  if (now.trim()) out.push(now.trim());
  return out;
}
