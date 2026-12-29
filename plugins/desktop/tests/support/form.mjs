// The 43 rows in a tool whose form is a table, its words not tied to the fields (tool-form.html), with exact steps.
import path from "node:path";
import { uploads } from "./tool.mjs";

export function formUploads(url, folder, p = path.win32) {
  const same = (name, value, say) => ({ do: "expect", name, value, in: "dialog Upload Normal task", say });
  const job = uploads(url, folder, p), code = { 219747: "EN", 220729: "DE", 220730: "ES", 220731: "IT", 220732: "NL", 220733: "PT", 220734: "JP", 220735: "ZH", 220764: "FR" };
  return { ...job, rows: job.rows.map(r => ({ ...r, title: `Textual Asset ${code[r.group]} - Default` })), steps: [
    { do: "open", url, say: "Open the task groups" },
    { do: "click", name: "Actions", role: "button", in: "{group}" },
    { do: "click", name: "Upload Task", role: "menuitem" },
    { do: "click", name: "Normal", role: "menuitem" },
    { do: "upload", name: "Task file", in: "dialog Upload Normal task", file: "{file}" },
    { do: "expect", after: "Records loaded", value: "1000", seconds: 60 },
    { do: "expect", name: "Task name", value: "{name}", seconds: 60 },
    { do: "fill", name: "Task name", with: "{name}-1k" },
    { do: "fill", name: "How many judges", with: "{judges}" },
    { do: "expect", text: "Every HIT will be judged by {judges} judges" },
    same("Priority", "1000", "Priority is 1000"), same("Exhaust", "true", "Exhaust is on"), same("Skip factor", "0", "Skip factor is 0"), { ...same("Normal", "true", "Overlap type is Normal"), role: "radio" },
    same("Percent of hits", "100", "Percent of hits is 100"), same("Max per judge", "-1", "Max per judge is -1"), same("Fresh judgments", "false", "Fresh judgments is off"), same("Enable Review", "false", "Enable Review is off"),
    { do: "submit", name: "Submit", role: "button", in: "dialog Upload Normal task", then: "in the background", seconds: 90, shows: [{ label: "Task group", name: "Task group", is: "{title} ({group})" }, { label: "File", name: "Task file", is: "{name}.tsv" }, { label: "Task name", name: "Task name", is: "{name}-1k" },
      { label: "Records", after: "Records loaded", is: "1000" }, { label: "Judges", name: "How many judges", is: "{judges}" }] },
  ] };
}
