/** A page of Real Browser for the model, in the form it knows from windows: one element per line, later only what changed. */
import { clean } from "./request.js";
import { valueOf, type Element, type Page } from "./routine.js";
import type { Look } from "./talk.js";
import type { Line } from "./tree.js";

const MOST = 160;
const line = (e: Element): string => {
  const home = e.in?.find(a => a.name), value = e.type === "password" ? "(password)" : e.value !== undefined || e.checked !== undefined || e.files ? valueOf(e) : undefined;
  return `${e.ref} ${e.role} "${clean(e.name || e.near || e.field, 90)}"${e.name && e.near && e.near !== e.name ? ` beside "${clean(e.near, 60)}"` : ""}${value !== undefined ? ` ="${clean(value, 90)}"` : ""}${e.disabled ? " disabled" : ""}${home ? ` in ${home.role} "${clean(home.name, 60)}"` : ""}`;
};

export function pageLook(page: Page, browser: string, words: boolean, notes: string[]): Look {
  const lines = page.elements.slice(0, MOST).map(e => ({ id: e.ref, text: line(e) }) as unknown as Line), more = page.elements.length > MOST || page.truncated;
  return {
    window: `Real Browser “${clean(browser, 40)}” — “${clean(page.title, 120)}” ${clean(page.url, 200)}`, app: "real-browser", lines,
    notes: [...notes, ...(words ? [`Text of the page:\n${page.text.replace(/\n{2,}/g, "\n").slice(0, 5000)}`] : [])],
    full: () => [...lines.map(l => l.text), ...(more ? ["(more elements are not listed)"] : [])].join("\n") || "(nothing to use in this page)",
    since: before => {
      const old = new Map(before.map(l => [l.id, l.text])), now = new Set(lines.map(l => l.id));
      const out = [...lines.filter(l => !old.has(l.id)).map(l => `+ ${l.text}`), ...lines.filter(l => old.has(l.id) && old.get(l.id) !== l.text).map(l => `~ ${l.text}`)], gone = before.filter(l => !now.has(l.id)).map(l => l.id);
      if (gone.length) out.push(`- ${gone.join(" ")}`);
      return out.length > lines.length ? null : out.join("\n") || "(no element changed)";
    },
  };
}
