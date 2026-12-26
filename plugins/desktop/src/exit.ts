/**
 * How the desktop helper ended, in plain words: the exit code (Windows codes in hex, with what the usual ones mean), at
 * which step, and its last error lines. "It exited" and "its output could not be read" are different problems.
 */

export interface ProcessEnd { exitCode: number | null; signal: number | string | null; timedOut?: boolean }

const CODES: Record<number, string> = {
  0: "it ended without an error",
  1: "ended from outside: antivirus, Task Manager or another program does it with this code",
  70: "its overlay ended, so it stopped itself",
  71: "it cannot use this desktop",
  0x40010004: "ended because Windows signed out or shut down",
  0xc0000005: "crashed: memory access error",
  0xc000001d: "crashed: this processor lacks an instruction it uses",
  0xc0000022: "blocked: Windows denied access",
  0xc0000135: "a DLL it needs is missing",
  0xc0000138: "a DLL on this computer is too old for it",
  0xc0000139: "a DLL on this computer is too old for it",
  0xc000013a: "ended by PKM or from outside",
  0xc0000142: "a DLL could not start: usually no access to the desktop",
  0xc0000409: "crashed: it stopped itself after an internal error",
  0xc00000fd: "crashed: stack overflow",
  0xc0000374: "crashed: damaged memory",
  0xc0000428: "blocked: Windows does not accept its signature",
  0xc0000906: "blocked: antivirus says it is infected",
  0xc0000907: "blocked: antivirus removed it",
  0xc0e90002: "blocked by this computer's app control policy",
};

/** Win32 errors of a start that failed (the kernel tells them as `os error N`). */
const START_ERRORS: Record<number, string> = {
  2: "its file is missing; antivirus may have removed it",
  5: "Windows denied access: antivirus or a policy may block it",
  216: "it was not built for this kind of processor",
  225: "antivirus says it is infected",
  226: "antivirus removed it",
  577: "Windows does not accept its signature",
  740: "Windows wants it to run as administrator",
  1260: "a policy of this computer blocks it",
  4551: "this computer's app control policy blocks it",
};

export function exitWords(end: ProcessEnd): string {
  if (end.exitCode === null || end.exitCode === undefined) {
    return `signal ${end.signal ?? "unknown"} (${end.timedOut ? "its time limit" : "ended by PKM or from outside"})`;
  }
  // The kernel reports Windows' unsigned codes as signed numbers.
  const code = end.exitCode >>> 0;
  const shown = code > 0xffff ? `0x${code.toString(16).toUpperCase().padStart(8, "0")}` : String(code);
  const known = CODES[code] ?? (code >= 0xc0000000 ? "crashed" : null);
  return `code ${shown}${known ? ` (${known})` : ""}`;
}

export function startWords(error: string): string {
  const known = START_ERRORS[Number(/os error (\d+)/.exec(error)?.[1])];
  return `the desktop helper did not start${known ? `: ${known}` : ""} (${error})`;
}

const STEPS: Record<string, string> = {
  hello: "right after it started", check: "while it tried to draw the permission card", card: "while it showed a card", overlay: "while it drew the status bar",
  "session.begin": "while it began the session", observe: "while it looked at the screen", probe: "while it looked at what an action would hit",
  act: "while it used the mouse and keyboard",
};

/** `op`: the request it had not answered; else `last`, the one before it ended. */
export function stepWords(op: string | null, last: string | null): string {
  if (op) return `${STEPS[op] ?? "while it worked"} (${op})`;
  return last ? `while it waited (after ${last})` : "before it was ready";
}
