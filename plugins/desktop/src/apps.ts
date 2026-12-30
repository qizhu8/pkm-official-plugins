/**
 * The app limit of a task ("Apps: only …"): names as they were given, to be looked up in what is installed and open (programs.ts), and the lines
 * the user reads on the card. Window titles are never part of it: any page or document can put any words in its title.
 */
const MAX = 10;

/** The names of a limit; undefined when none was given (absent or an empty list: any app that is not blocked). One that cannot be a name is an error, never "no limit". */
export function appNames(input: unknown): string[] | undefined {
  if (input === undefined || input === null || (Array.isArray(input) && !input.length)) return undefined;
  if (!Array.isArray(input) || input.length > MAX) throw new Error(`apps: a list of up to ${MAX} programs, e.g. ["notepad.exe"]`);
  return [...new Set(input.map(entry => {
    const name = typeof entry === "string" ? entry.trim().replace(/^.*[\\/]/, "") : "";
    // What Windows allows in a file name; nothing that could pass for other text on the card.
    if (!/^[^"*:<>?|,\u0000-\u001f\u007f]{1,64}$/.test(name)) throw new Error(`apps: name each program, e.g. Word or notepad.exe, not ${JSON.stringify(entry)}`);
    return /\.exe$/i.test(name) ? name.toLowerCase() : name;
  }))];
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
