/**
 * The app limit of a task ("Apps: only …"), as the user reads it on the card and as the helper enforces it: a list of
 * programs (executable names). Everyday names become their programs here, before the user is asked, so the card shows
 * exactly what is enforced. Window titles are never part of it: any page or document can put any words in its title.
 */

/** Everyday names whose program is called something else. Any other name is taken as `<name>.exe`. */
const PROGRAMS: Record<string, string[]> = {
  word: ["winword.exe"], powerpoint: ["powerpnt.exe"], outlook: ["outlook.exe", "olk.exe"], teams: ["ms-teams.exe", "teams.exe"],
  edge: ["msedge.exe"], "file explorer": ["explorer.exe"], paint: ["mspaint.exe"], 画图: ["mspaint.exe"], 记事本: ["notepad.exe"], 写字板: ["wordpad.exe"],
};
/** What is started is not what the window belongs to: both are the same program for the user. */
const CALCULATOR = ["calculatorapp.exe", "calc.exe"];
const MAX = 10;

/**
 * The programs of a limit; undefined when none was given (absent or an empty list: any app that is not blocked). A limit
 * that names no usable program is an error, never "no limit".
 */
export function appLimit(input: unknown): string[] | undefined {
  if (input === undefined || input === null || (Array.isArray(input) && !input.length)) return undefined;
  if (!Array.isArray(input) || input.length > MAX) throw new Error(`apps: a list of up to ${MAX} programs, e.g. ["notepad.exe"]`);
  const programs = input.flatMap(entry => {
    const name = typeof entry === "string" ? entry.trim().replace(/^.*[\\/]/, "").toLowerCase() : "";
    // What Windows allows in a file name; nothing that could pass for other text on the card.
    if (!/^[^"*:<>?|,\u0000-\u001f\u007f]{1,64}$/.test(name)) throw new Error(`apps: name each app by its program, e.g. notepad.exe or Word, not ${JSON.stringify(entry)}`);
    if (/^(microsoft |windows )?(calc|calculator|calculatorapp)(\.exe)?$|^计算器$/.test(name)) return CALCULATOR;
    return name.endsWith(".exe") ? [name] : PROGRAMS[name.replace(/^microsoft /, "")] ?? [`${name}.exe`];
  });
  return [...new Set(programs)];
}

/** The programs as short lines (the screen card cuts long ones, and the user must see all of them). */
export function appLines(apps: string[], width = 44): string[] {
  const lines: string[] = [];
  for (const app of apps) {
    const last = lines.at(-1);
    if (last !== undefined && last.length + app.length + 2 <= width) lines[lines.length - 1] = `${last}, ${app}`;
    else lines.push(app);
  }
  return lines;
}
