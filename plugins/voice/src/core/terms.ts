/**
 * Technical words that a recognizer wrote wrong, put right: only to words PKM knows (its own, the trade's, the names of the user's
 * Chats, projects and plugins), and only where what stands there is no word, or an absurd one. Everything else stays as heard.
 */
import { NEIGHBOURS } from "./neighbours.js";

/** Words of the trade that are said in the middle of Chinese sentences. */
export const TRADE = ["PKM", "Portal", "agent", "Copilot", "VS Code", "Claude", "Codex", "Gemini", "Qwen", "GPT", "Opus", "Sonnet", "GitHub", "pull request", "issue", "commit", "merge", "rebase", "branch", "push", "diff", "release", "CHANGELOG", "README", "repo", "review",
  "debug", "bug", "log", "kernel", "plugin", "MCP", "SSH", "API", "token", "context", "session", "server", "port", "timeout", "connection", "workflow", "build", "test", "deploy", "Docker", "container", "Python", "TypeScript", "Node", "Linux", "Windows", "GPU", "prompt", "model", "credits", "beta", "chat", "Chat Room", "Todo Board", "Real Browser", "Teams", "Knowledge"];
/** Heard in tests and by users: it sounds the same and cannot be meant. The word must be known (`to`) for the change. */
const SOUNDS: Array<[RegExp, string]> = [
  [/A\s?片(?![区段])|[诶哎]\s?(?:整|真|郑)特|阿?爱真特|a\s?gent\b|\ba?gen t\b/gi, "agent"], [/保生(?!大帝)/g, "发生"], [/\b(?:P\s?PM|P\s?K\s?N|B\s?KM|PK\s?am|P\s?克\s?M)\b/gi, "PKM"],
  [/\b(?:d\s?bu|d\s?bug|dbugg?|de\s?bug|the bug(?=\s?一下))(?![a-z])/gi, "debug"], [/\b(?:coppi|copp?y\s?lot|co[-\s]?pilot|co[-\s]?pilate|coppilot|capilot|oh,? pilot)(?![a-z])/gi, "Copilot"],
  [/\b(?:pool|poor|pole)\s?request/gi, "pull request"], [/\b(?:git\s?hub|gi[td]?h?ub|dig\s?hub|get\s?hub)(?![a-z])/gi, "GitHub"], [/\breal\s?(?:brother|brows[ae]r?|browse)(?![a-z])/gi, "Real Browser"],
  [/\b(?:v\s?s\s?co[dt]e?|vis\s?code|b\s?s\s?code)(?![a-z])/gi, "VS Code"], [/\bpo?r?tt?o?a?l?al(?![a-z])|\bportto(?![a-z])/gi, "Portal"], [/\b(?:plug\s?in|plugn|pl\s?in|pluginin)(?![a-z])/gi, "plugin"], [/\bto do board/gi, "Todo Board"], [/\bchatroom/gi, "Chat Room"],
  [/\bcode\s?x(?![a-z])|\bcodeex/gi, "Codex"], [/\b(?:work\s?flow)(?![a-z])/gi, "workflow"], [/\btime\s?out(?![a-z])/gi, "timeout"], [/\bread\s?me(?![a-z])/gi, "README"], [/\bchange\s?log(?![a-z])/gi, "CHANGELOG"], [/\btype\s?script(?![a-z])/gi, "TypeScript"],
];
const letters = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** "P K M" and "V S Code": letters said one by one belong together. */
const spelled = (t: string) => t.replace(/(?<![A-Za-z])[A-Z](?: [A-Z])+(?![A-Za-z])/g, m => m.replaceAll(" ", ""));

function distance(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))); row = next; }
  return row[b.length];
}
export class Terms {
  readonly all: string[];
  private readonly exact = new Map<string, string>();
  /** `names`: of the user's Chats, projects, sessions and plugins. */
  constructor(names: readonly string[] = []) {
    // A name is one that can be said: a few words, no path, no key.
    const good = names.map(n => n.trim()).filter(n => n.length > 1 && n.length <= 40 && !/[\\/@{}<>=|]|\d{6}|[A-Za-z0-9_-]{24}/.test(n) && n.split(/\s+/).length <= 5);
    this.all = [...new Map([...TRADE, ...good].map(t => [t.toLowerCase(), t])).values()];
    for (const t of this.all) if (letters(t).length > 1 && !/\p{Script=Han}/u.test(t)) this.exact.set(letters(t), t);
  }
  /** These words, one after the other, are known words and nothing else. */
  knows(words: string[]): boolean {
    for (let i = 0; i < words.length;) { let n = Math.min(4, words.length - i); while (n && !this.exact.has(letters(words.slice(i, i + n).join("")))) n--; if (!n) return false; i += n; }
    return words.length > 0;
  }
  fix(text: string): string {
    if (!/[A-Za-z]|保生/.test(text)) return text;
    let t = spelled(text);
    for (const [re, to] of SOUNDS) if (to === "发生" || this.exact.has(letters(to))) t = t.replace(re, to);
    // One, two or three words at a time: "research mapp" is one name.
    return t.replace(/[A-Za-z][A-Za-z0-9]*(?:[ -][A-Za-z][A-Za-z0-9]*)*/g, run => {
      const words = run.split(/[ -]/), out: string[] = [];
      for (let i = 0; i < words.length;) {
        let n = Math.min(3, words.length - i), hit: string | undefined;
        for (; n > 0 && !(hit = this.near(words.slice(i, i + n))); n--);
        if (hit) { out.push(hit); i += n; } else out.push(words[i++]);
      }
      return out.join(" ") === words.join(" ") ? run : out.join(" ");
    });
  }
  private near(words: string[]): string | undefined {
    const w = letters(words.join("")), same = this.exact.get(w);
    // The way it is written: "vscode" is VS Code. A plain word keeps its own capitals.
    if (same) return words.length === 1 && same.toLowerCase() === words[0].toLowerCase() && same === same.toLowerCase() ? words[0] : same;
    if (w.length < 5 || NEIGHBOURS.has(w) || words.some(x => x.length < 3)) return undefined;
    const most = w.length >= 9 ? 2 : 1;
    let best: string | undefined, d = most + 1;
    for (const [key, term] of this.exact) {
      // "agents", "merged": the same word in another form.
      if (key.length < 5 || key[0] !== w[0] || w.startsWith(key) || key.startsWith(w) || words.length > 1 && !term.includes(" ") || words.length === 1 && term.includes(" ") && !w.includes(letters(term).slice(0, 4))) continue;
      const x = distance(w, key, most);
      if (x < d) { d = x; best = term; } else if (x === d) best = undefined;
    }
    return best;
  }
}
