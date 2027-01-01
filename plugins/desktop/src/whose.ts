/**
 * What the task's own sentence says about documents and files that were there before it. The helper stops right before the first input that would change one
 * (helper/src/core/his.rs); here it is told whether the user meant exactly that. When it is not certain, he is asked, never the model.
 */
import { clean } from "./request.js";

const WRITES = /\b(write|type|enter|delete|remove|erase|add|append|change|correct|fix|edit|replace|overwrite|save|create|make|draw|paint|insert|fill|send|rename|move|format|put|set|paste|clear|empty|cut|sort|translate|rewrite|continue|sign|submit|book|buy)\b|写|输入|键入|删|改|加上|添加|增加|替换|覆盖|保存|新建|画|填|发送|创建|清空|插入|设置|放到|粘贴|排序|翻译|续写|做一个|生成/i;
const ASKS = /^\W*(what|what's|which|who|whose|where|when|why|how|tell me|show me what|list|read|count|describe|explain|find out|look at|(check|see|look) (if|whether|what|which|how|who|when|where)|can you (tell|see|read|find))\b|^\W*(is|are|was|were|does|do|did|has|have)\b.*[?？]|[?？]\s*$|什么|哪|多少|几个|几行|吗|怎么|为什么|是否|有没有|是不是|告诉我|看看|看一下|读一下|数一下|查一下|列出/i;
/** It wants something written, made or changed. A program that is called like it (Paint) is no such word. */
export const changes = (goal: string): boolean => WRITES.test(goal.replace(/(?<=[^.!?\s]\s+)[A-Z][\w+]*/g, "").replace(/\b(do not|don't|without|never)\b[^.!?;,]*/gi, "").replace(/(不要|别|不)[^。！？；，]*/g, ""));
/** It only wants to know something: nothing is written for it. "What is 7 × 3? Use the calculator." is one; "Can you write …?" is none. */
export const asksOnly = (goal: string): boolean => ASKS.test(goal.trim()) && !changes(goal);

const flat = (t: string) => t.toLowerCase().normalize("NFKC").replace(/[\s_\u00a0-]+/g, " ").trim();
const stemOf = (name: string) => flat(name.split(/[\\/]/).at(-1)!).replace(/\.[\p{L}\p{N}]{1,6}$/u, "");
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
/** Whether these words name this file or document: by its whole name, or by its name without the ending. */
export function names(goal: string, name: string): boolean {
  const g = flat(goal), whole = flat(name.split(/[\\/]/).at(-1)!), stem = stemOf(name);
  if (!whole) return false;
  // Chinese has no spaces: 打开的his.txt末尾 names it as well.
  const at = (w: string) => CJK.test(w) ? w.length > 1 && g.includes(w) : w.length > 1 && new RegExp(`(^|[^\\p{L}\\p{N}]|${CJK.source})${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}]|${CJK.source})`, "u").test(g);
  return at(whole) || at(stem);
}
/** "the document that is open", "this text", 当前文档: what is in front, whatever its name. Not when a new one is wanted. */
const OPEN = /\b(this|the current|the active|my (open|current)|the open(ed)?)\b.{0,30}\b(document|file|text|note|notes|page|window|drawing|picture|image|sheet|table|workbook|presentation|slide|email|message|letter|list|part|model)\b|\b(document|file|text|note|page|drawing|picture|sheet|table|workbook|presentation|email|letter|part|model)\b.{0,12}\b(that|which) (is|I have) open|\bis (already )?open(ed)?\b|\bI (have|had) open|\bselected\b|打开着的|已经打开|我打开的|当前|这个(文档|文件|窗口|文字|页面|图|表)|这(篇|份|张|段)|现在的(文档|文件)|选中的/i;
const NEW = /\b(new|empty|blank|another|fresh)\b.{0,24}\b(document|file|text|note|page|window|drawing|picture|sheet|table|workbook|presentation|email|tab|one)\b|新建|空白|新的(文档|文件|窗口|一页|页面)|另一个(文档|文件)/i;
/** What is written goes somewhere else: then a file that is named may be only where it comes from. */
const ELSEWHERE = /\b(new|empty|blank|another|fresh|separate)\b.{0,24}\b(document|file|note|window|drawing|workbook|presentation|tab)\b|\b(neue[nrms]?|leere[nrms]?|andere[nrms]?)\b.{0,24}(dokument|datei|fenster|notiz)|新建|空白|(新的?|另一个|另外一个)(文档|文件|窗口|笔记|标签页)/i;
const TARGET = /(?:\b(?:as|to|into|in|named|called|als|nach|unter|namens)\s+|(?:为|成|到|叫|进|在)\s*)["“'‘「]?$/i;
const SAVED_AS = /\bsav(?:e|ing)\b[^.!?;]{0,60}?\b(?:as|under)\s+|\bspeicher\p{L}*[^.!?;]{0,60}?\b(?:als|unter)\s+|(?:另存|存|保存)(?:为|成|到)\s*/giu;
/** The sentence names another file as the one to be written: then this one is where it comes from, whatever is done with it. Not when it says "to this file" as well. */
function elsewhere(goal: string, name: string): boolean {
  const whole = name.split(/[\\/]/).at(-1)!, before = (f: string) => goal.slice(0, Math.max(0, goal.toLowerCase().indexOf(f.toLowerCase())));
  if (/(?:\b(?:to|into)\s+|(?:加到|写到|写进|加进|添加到)\s*)["“'‘「]?$/i.test(before(whole)) || /\b(?:end|bottom|top|start|beginning) of\s+["“']?$|\bende von\s+$/i.test(before(whole))) return false;
  if (filesIn(goal).some(f => !names(f, whole) && TARGET.test(before(f)))) return true;
  return [...goal.matchAll(SAVED_AS)].some(m => !names(goal.slice(m.index + m[0].length).split(/[\s,，。;；]+/).slice(0, 6).join(" "), whole));
}
/** He means this page: he says its name, or that it is the one that is open. Not certain when something new is wanted as well. */
export const means = (goal: string, name: string): boolean => (!!name && names(goal, name) ? !ELSEWHERE.test(goal) : OPEN.test(goal) && !NEW.test(goal)) && !elsewhere(goal, name);
/** He wants this file written over: he says its name, or, when the question tells none, that what is there is to be replaced. */
export const over = (goal: string, file: string): boolean => names(goal, file) || !file && /\b(replace|overwrite)\b|覆盖|替换/i.test(goal);

/** He says himself that what was not saved may go. */
export const drops = (goal: string): boolean => /\bwithout saving\b|\b(do not|don['’]t) save\b|\bdiscard\b|不(要|用)?保存|放弃(更改|修改)|ohne (zu )?speichern|nicht speichern/i.test(goal);

/** The files a sentence names. */
export const filesIn = (goal: string): string[] => [...new Set([...goal.matchAll(/[\p{L}\p{N}_][\p{L}\p{N}_ .()-]{0,80}?\.(?:txt|md|docx?|xlsx?|pptx?|pdf|png|jpe?g|bmp|gif|csv|rtf|odt|ods|html?|json|xml|svg|stl|step|fcstd|dxf)\b/giu)].map(m => m[0].trim().split(/(?:^|\s+)(?:as|to|in|into|named|called|als|nach|unter)\s+|["“”]/i).at(-1)!.trim()).map(f => /[\u3400-\u9fff]([a-z\d][\w .()-]*\.\w+)$/i.exec(f)?.[1] ?? f))];

export type Kept = { is: "page"; window: number; app: string; name: string; asks: boolean; drop?: true; drag?: true; turn?: true } | { is: "file"; file: string };
/** Why the helper stopped, when it was for this. */
export function kept(reason: string | undefined): Kept | null {
  const page = /^HIS: (-?\d+)\t([^\t]*)\t([^\t]*)\t(\w+)$/.exec(reason ?? "");
  if (page) return { is: "page", window: Number(page[1]), app: page[2], name: page[3], asks: page[4] === "asks", ...(page[4] === "drop" ? { drop: true as const } : page[4] === "drag" ? { drag: true as const } : page[4] === "turn" ? { turn: true as const } : {}) };
  const file = /^REPLACE: (.*)$/s.exec(reason ?? "");
  return file ? { is: "file", file: clean(file[1], 260) } : null;
}

/** What he asked for is the open folder itself, or he says that it is to stay: then that one is not closed at the end. */
export const staysOpen = (goal: string): boolean => /^\W*(?:(?:please|can you|could you|帮我|请|麻烦你?)\s*)*(?:open|show|bring up|go to|打开|显示|切换到)(?![^。.;；\n]*(?:\b(?:and|then)\b|，|,|然后|并|再))/i.test(goal)
  || /\b(?:leave|keep) (?:it|them|the (?:window|folder)s?) open\b|\b(?:do not|don['’]?t) close\b|(?:不要|别|不用)关|留着|保持打开/i.test(goal);
