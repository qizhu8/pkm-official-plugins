/** The three states of a browser towards agents, by the same names everywhere: at the browser, in PKM's list and on its page (ui/locales has them too). */
export type Lang = "en" | "zh";
export const MODES = {
  en: { help: "Agents can help", blind: "Agents blind for this tab", hand: "By hand only (whole browser)", again: "The window opens again with the same pages, but without private windows. Save what you are writing first.", careful: "The window opens again. Some pages may not come back, and private windows do not. Save what you are writing, and note the pages you need.", busy: "Opening again…",
    none: "None works here now.", until: (t: string) => `They may use this window until ${t}.`, task: "They may use this window for the task you allowed.", ask: "They ask you first.", by: (who: string) => `By ${who}.`, unseen: "They cannot see this tab.", kept: "You record your steps", out: "No agent can see or use this browser until you stop.", click: "Click to change." },
  zh: { help: "智能体可以帮忙", blind: "智能体看不到这个标签页", hand: "只用手操作（整个浏览器）", again: "窗口会带着同样的网页重新打开（无痕窗口除外），请先保存正在填写的内容。", careful: "窗口会重新打开，有些网页可能回不来，无痕窗口也不会再打开。请先保存正在填写的内容，并记下需要的网页。", busy: "正在重新打开…",
    none: "现在没有智能体在操作。", until: (t: string) => `智能体在 ${t} 之前可以使用这个窗口。`, task: "智能体可以为您允许的任务使用这个窗口。", ask: "智能体使用之前会先问您。", by: (who: string) => `由 ${who} 操作。`, unseen: "智能体看不到这个标签页。", kept: "您正在记录自己的操作", out: "在您结束之前，智能体看不到也不能使用这个浏览器。", click: "点击可更改。" },
} as const;
let now: Lang = "en";
/** As PKM's own pages are shown. */
export const lang = () => now;
export const modes = () => MODES[now];
/** True when it is another one than before. */
export function speak(language: unknown): boolean { const next: Lang = /^zh/i.test(String(language ?? "")) ? "zh" : "en", other = next !== now; now = next; return other; }
