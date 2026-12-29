// The user's 43 uploads: the rows, and the steps of one (the page: tool.html). `site`: the address of the page's server.
import path from "node:path";

const LANGS = { English: ["219747", 3], German: ["220729", 3], Spanish: ["220730", 3], French: ["220764", 3], Italian: ["220731", 2], Dutch: ["220732", 2], Portuguese: ["220733", 2], Japanese: ["220734", 2], Chinese: ["220735", 2] };
export function uploads(url, folder, p = path.win32) {
  const rows = Object.entries(LANGS).flatMap(([lang, [group, judges]]) => ["Callout", "Description", "Headline", "SLAB-Headline", "Smart"].map(kind => ({ name: `${kind}_${lang}`, file: p.join(folder, `${kind}_${lang}.tsv`), group, judges }))).slice(0, 43);
  const steps = [
  { do: "open", url: url, say: "Open the task groups" },
  { do: "click", name: "Actions", role: "button", in: "{group}" },
  { do: "click", name: "Upload Task", role: "menuitem" },
  { do: "click", name: "Normal", role: "menuitem" },
  { do: "expect", name: "Task group", role: "combobox", in: "dialog Upload Normal task", text: "({group})", say: "Check the task group" },
  { do: "upload", name: "Task file", file: "{file}" },
  { do: "expect", name: "Task name", value: "{name}", seconds: 60 },
  { do: "expect", text: "Records loaded: 1000", seconds: 60 },
  { do: "fill", name: "Task name", with: "{name}-1k" },
  { do: "fill", name: "How many judges", with: "{judges}" },
  { do: "expect", text: "judged by {judges} judges" },
  { do: "expect", name: "Priority", value: "1000", say: "Priority is 1000" },
  { do: "expect", name: "Exhaust", value: "true", say: "Exhaust is on" },
  { do: "expect", name: "Normal", role: "radio", value: "true", say: "Overlap type is Normal" },
  { do: "expect", name: "Percent of hits", value: "100", say: "Percent of hits is 100" },
  { do: "submit", name: "Submit", in: "Upload Normal task", then: "background", seconds: 90, shows: [{ label: "Task group", name: "Task group" }, { label: "File", name: "Task file", is: "{name}.tsv" }, { label: "Task name", name: "Task name", is: "{name}-1k" }, { label: "Records", after: "Records loaded", is: "1000" }, { label: "Judges", name: "How many judges", is: "{judges}" }] },
];
  return { rows, steps, web: { url, browser: "TOOL" } };
}
