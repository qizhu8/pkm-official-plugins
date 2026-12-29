// The user's 43 uploads: the rows, and the steps of one (the page: upload-tool.html). `site`: the address of the page's server.
import path from "node:path";

const LANGS = { English: ["510747", 3], German: ["510729", 3], Spanish: ["510730", 3], French: ["510764", 3], Italian: ["510731", 2], Dutch: ["510732", 2], Portuguese: ["510733", 2], Japanese: ["510734", 2], Chinese: ["510735", 2] };
export function uploads(url, folder, p = path.win32) {
  const rows = Object.entries(LANGS).flatMap(([lang, [group, readers]]) => ["North", "South", "West", "Mid-West", "East"].map(kind => ({ name: `${kind}_${lang}`, file: p.join(folder, `${kind}_${lang}.tsv`), group, readers }))).slice(0, 43);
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
  { do: "fill", name: "How many readers", with: "{readers}" },
  { do: "expect", text: "checked by {readers} readers" },
  { do: "expect", name: "Priority", value: "1000", say: "Priority is 1000" },
  { do: "expect", name: "Exhaust", value: "true", say: "Exhaust is on" },
  { do: "expect", name: "Normal", role: "radio", value: "true", say: "Overlap type is Normal" },
  { do: "expect", name: "Percent of entries", value: "100", say: "Percent of entries is 100" },
  { do: "submit", name: "Submit", in: "Upload Normal task", then: "background", seconds: 90, shows: [{ label: "Task group", name: "Task group" }, { label: "File", name: "Task file", is: "{name}.tsv" }, { label: "Task name", name: "Task name", is: "{name}-1k" }, { label: "Records", after: "Records loaded", is: "1000" }, { label: "Readers", name: "How many readers", is: "{readers}" }] },
];
  return { rows, steps, web: { url, browser: "Office" } };
}

/** The same tool's finished tasks: a menu with dangerous entries beside the right one, a dialog with options, and files as they come in life. */
export const FINISHED = [{ id: "8801", name: "North - round 1", lines: 250 }, { id: "8802", name: "South - round 1", lines: 260 }, { id: "8803", name: "West - round 1", lines: 240 }, { id: "8804", name: "Hill - round 1", lines: 255 }];
const listPage = (tasks, tell) => `<!doctype html><meta charset="utf-8"><title>Finished tasks</title><h1>Finished tasks</h1><table>${tasks.map(t => `<tr><td>${t.id}</td><td>${t.name}</td><td><button aria-haspopup="menu" data-id="${t.id}">Actions</button></td></tr>`).join("")}</table><div id="here"></div><script>
  const TASKS = ${JSON.stringify(tasks)}, $ = s => document.querySelector(s), tell = what => fetch("/changed", { method: "POST", body: what });
  document.onclick = e => {
    const d = e.target.dataset ?? {}; if (!e.target.closest("[role=dialog]")) $("[role=menu]")?.remove();
    if (d.id) e.target.insertAdjacentHTML("afterend", '<div role="menu" aria-label="Actions of ' + d.id + '">' + ["Download results", "Download results - Advanced", "Mark as completed", "Disable"].map(x => '<div role="menuitem" data-do="' + x + '" data-of="' + d.id + '">' + x + '</div>').join("") + '</div>');
    if (/^(Mark|Disable)/.test(d.do ?? "")) tell(d.do + " " + d.of);
    if (/Advanced/.test(d.do ?? "")) setTimeout(() => {
      const t = TASKS.find(x => x.id === d.of);
      $("#here").innerHTML = '<div role="dialog" aria-label="Download results"><form action="/file"><h3>' + t.name + '</h3>${tell ? "<p>Lines in the file: <b>' + (t.says ?? t.lines) + '</b></p>" : ""}<input type="hidden" name="id" value="' + t.id + '"><label>Format <select name="format"><option>TSV</option><option' + (t.format ? " selected" : "") + '>' + (t.format ?? "CSV") + '</option></select></label><label><input type="checkbox" name="names" checked> With reader names</label><label><input type="checkbox" name="mark"' + (t.marks ? " checked" : "") + '> Mark as completed after the download</label><button type="button" id="no">Cancel</button><button>Download</button></form></div>';
      $("#no").onclick = () => { $("#here").innerHTML = ""; };
    }, 60);
  };</script>`;
/** Its server. `how` of a task: slow, late, flaky (breaks off once), broken, inline, empty, page, small, none; `says`: another number of lines than there are. */
export async function finishedTool(http, tasks, { tell = true, listen = 0 } = {}) {
  const w = { changed: [], fetched: [], hold: null };
  const answer = async (q, r) => {
    const u = new URL(q.url, "http://x");
    if (q.method === "POST") { let b = ""; for await (const d of q) b += d; w.changed.push(b); r.end(); return; }
    if (u.pathname !== "/file") { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(listPage(tasks, tell)); return; }
    const t = tasks.find(x => x.id === u.searchParams.get("id")), n = w.fetched.filter(x => x === t.id).length, csv = u.searchParams.get("format") === "CSV";
    w.fetched.push(t.id);
    if (u.searchParams.get("mark")) w.changed.push(`marked ${t.id}`);
    const rows = Array.from({ length: t.how === "small" ? 3 : t.lines }, (_, i) => `${t.id}-${i}\tsome words to have a size\t${i * 7}`), body = t.how === "empty" ? "" : `${t.same ? "x" : t.id}\ttext\tn\n${(t.same ? rows.map(l => l.replace(/^\d+/, "x")) : rows).join("\n")}\n`;
    if (t.how === "late") await new Promise(f => setTimeout(f, 40_000));
    if (t.how === "none") { r.statusCode = 204; r.end(); return; }
    if (t.how === "page") { r.setHeader("content-type", "text/html"); r.setHeader("content-disposition", `attachment; filename="result.html"`); r.end("<!doctype html><title>Sign in</title><p>Please sign in"); return; }
    if (t.how === "inline") { r.setHeader("content-type", "text/plain; charset=utf-8"); r.end(body); return; }
    r.setHeader("content-type", "text/tab-separated-values"); r.setHeader("content-length", Buffer.byteLength(body)); r.setHeader("content-disposition", `attachment; filename="result_${t.id}.${csv ? "csv" : "tsv"}"`);
    const half = body.length >> 1;
    if (t.how === "slow") for (let i = 0; i < 10; i++) { r.write(body.slice(i * body.length / 10 | 0, (i + 1) * body.length / 10 | 0)); await new Promise(f => setTimeout(f, 250)); }
    else if (t.how === "broken" || t.how === "flaky" && !n) { r.write(body.slice(0, half)); setTimeout(() => r.destroy(), 150); return; } else { r.write(body.slice(0, half)); await w.hold?.(t); r.write(body.slice(half)); }
    r.end();
  };
  w.server = http((q, r) => void answer(q, r).catch(() => r.destroy()));
  await new Promise(done => w.server.listen(listen, "127.0.0.1", done));
  w.port = w.server.address().port;
  return w;
}
/** The steps of one row; the row is found by its id, as two tasks may have one name. */
export const saveSteps = (url, name = "{name}") => [{ do: "open", url }, { do: "click", name: "Actions", role: "button", in: "{task}" }, { do: "click", name: "Download results - Advanced", role: "menuitem" }, { do: "expect", text: name }, { do: "download", name: "Download", role: "button", in: "dialog Download results", after: "Lines in the file:" }];
