// The user's 43 uploads: the rows, and the steps of one (the page: tool.html). `site`: the address of the page's server.
import path from "node:path";

const LANGS = { English: ["219747", 3], German: ["220729", 3], Spanish: ["220730", 3], French: ["220764", 3], Italian: ["220731", 2], Dutch: ["220732", 2], Portuguese: ["220733", 2], Japanese: ["220734", 2], Chinese: ["220735", 2] };
export function uploads(url, folder, p = path.win32) {
  const rows = Object.entries(LANGS).flatMap(([lang, [group, judges]]) => ["Callout", "Description", "Headline", "SLAB-Headline", "Smart"].map(kind => ({ name: `${kind}_${lang}`, file: p.join(folder, `${kind}_${lang}.tsv`), group, judges }))).slice(0, 43);
  const steps = [
  { do: "open", url: url, say: "Open the task groups" },
  { do: "click", name: "Actions", in: "{group}" },
  { do: "click", name: "Upload Task", in: "menu Actions of {group}" },
  { do: "click", name: "Normal" },
  { do: "expect", text: "({group})" },
  { do: "upload", name: "Choose File", file: "{file}" },
  { do: "expect", text: "Records loaded: 1,000" },
  { do: "expect", name: "Task name", value: "{name}" },
  { do: "fill", name: "Task name", with: "{name}-1k" },
  { do: "fill", name: "How many judges", with: "{judges}" },
  { do: "expect", text: "judged by {judges} judges" },
  { do: "submit", name: "Submit", in: "Upload Normal task", then: "{name}.tsv: the task will be processed in the background", shows: [{ label: "Task group", after: "Task group:", is: undefined }, { label: "File", name: "Choose File", is: "{name}.tsv" }, { label: "Task name", name: "Task name", is: "{name}-1k" }, { label: "Records", after: "Records loaded", is: "1000" }, { label: "Judges", name: "How many judges", is: "{judges}" }] },
];
  return { rows, steps, web: { url, browser: "TOOL" } };
}
