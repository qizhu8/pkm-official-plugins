/** Files that have to be there when the task is over, as far as its own words say so with a whole path: where it is saved, and what something is renamed to. Nothing is guessed. */
const PATH = /(?<![\w])([A-Za-z]:\\(?:[^\\/:*?"<>|\r\n]+\\)*)([^\\/:*?"<>|\r\n]*?\.[A-Za-z]\w{0,7})(?![\w\\])/g, FOLDER = /(?<![\w])[A-Za-z]:\\(?:[^\\/:*?"<>|\r\n\s]+\\?)+/;
const MAKES = /\b(save|saved|export|write|create|make|store|put)\b|保存|另存|存到|存成|存为|导出|写到|写进|创建|新建/i, GOES = /\b(delete|remove|rename|move|open|read)\b|删除|删掉|改名|重命名|移动|移到|打开|读/i;
const RENAMED = /(?:\brename\b|改名|重命名)[^.。\n]*?(?:\b(?:to|as)\b|为|成|叫)\s*[“"']?([^\\/:*?"“”<>|\r\n,，。]*?\.[A-Za-z]\w{0,7})\b/i;
export function filesMeant(goal: string): string[] {
  const out = [...goal.matchAll(PATH)].flatMap(m => {
    // By the last word of doing before it: "open C:\a.txt and save it as C:\b.txt".
    const before = goal.slice(Math.max(0, m.index - 160), m.index), last = (re: RegExp) => Math.max(-1, ...[...before.matchAll(new RegExp(re.source, "gi"))].map(x => x.index));
    return last(MAKES) > last(GOES) ? [m[1] + m[2].trim()] : [];
  }), to = RENAMED.exec(goal)?.[1]?.trim(), folder = FOLDER.exec(goal)?.[0];
  if (to && folder && !/\.\w{1,8}$/.test(folder)) out.push(`${folder.replace(/[\\.,]+$/, "")}\\${to}`);
  return [...new Set(out)].slice(0, 5);
}
