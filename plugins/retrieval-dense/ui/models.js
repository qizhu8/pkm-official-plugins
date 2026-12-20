"use strict";
const $ = id => document.getElementById(id);
const t = (k, v) => PKM.t(k, v);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const size = b => b < 1024 ** 2 ? t("dense.kb", { n: Math.max(1, Math.round(b / 1024)) }) : b >= 1024 ** 3 ? t("dense.gb", { n: (b / 1024 ** 3).toFixed(2) }) : t("dense.mb", { n: (b / 1024 ** 2).toFixed(b < 10 * 1024 ** 2 ? 1 : 0) });
const models = (method, args) => PKM.capability("pkm.retrieval.models", method, args ?? {});
const backend = (method, args) => PKM.capability("pkm.retrieval.backend", method, args ?? {});
let data = null, pending = null, timer = null, checked = null;
const REASONS = ["initial", "model", "manual", "knowledge.changed", "root.changed", "resync", "gap"];
function showChecked() {
  if (!checked) { $("checked").textContent = ""; return; }
  $("checked").textContent = checked.running ? t("dense.runtime.checking") : checked.ok
    ? t("dense.runtime.works", { versions: Object.entries(checked.versions ?? {}).map(([k, v]) => `${k} ${v}`).join(", ") }) : t("dense.runtime.broken", { error: checked.message });
}
const icon = (name, key, attrs = "") => `<button class="pkm-btn icon" type="button" ${attrs} title="${esc(t(key))}" aria-label="${esc(t(key))}"><span class="codicon codicon-${name}"></span></button>`;

function stateMessage(s) {
  const name = s.model?.name ?? "";
  switch (s.state) {
    case "no-model": return [t("dense.state.noModel"), "info", "info"];
    case "ready": return [t("dense.state.ready", { model: name, documents: s.documents, sections: s.sections }), "ok", "pass"];
    case "building": return [s.building?.total ? t("dense.state.buildingProgress", { done: s.building.done, total: s.building.total }) : t("dense.state.building"), "", "sync"];
    case "loading": return [t("dense.state.loading"), "", "loading"];
    case "needs-permission": return [t("dense.state.permission"), "warn", "shield"];
    case "runtime-error": return [t("dense.state.runtime", { error: s.runtime?.problem?.message ?? "" }), "err", "error"];
    default: return [t("dense.state.error", { error: s.error ?? "" }), "err", "error"];
  }
}

function render() {
  const s = data.status;
  const [text, level, ic] = stateMessage(s);
  $("banner").className = `pkm-banner ${level}`;
  $("banner").innerHTML = `<span class="codicon codicon-${ic}"></span><span>${esc(text)}</span>`;
  const approval = pending?.approval ?? s.runtime?.problem?.approval;
  $("approval").innerHTML = approval ? `<div class="pkm-banner warn"><span class="codicon codicon-shield"></span><span>${esc(t("dense.approval.ask", { reason: pending?.reason ?? s.runtime?.problem?.message ?? "" }))}</span>
    <button class="pkm-btn primary" type="button" data-decide="approve" data-id="${esc(approval.id)}">${esc(t("dense.approval.approve"))}</button>
    <button class="pkm-btn" type="button" data-decide="deny" data-id="${esc(approval.id)}">${esc(t("dense.approval.deny"))}</button></div>` : "";

  const rows = [];
  const jobOf = id => data.jobs.find(j => j.id === id);
  const nameOf = m => data.catalog.find(c => c.id === m.catalog)?.names?.[PKM.i18n.locale] ?? m.name;
  for (const m of data.models) {
    const state = m.verified === false ? `<span class="pkm-chip err">${esc(t("dense.model.damaged"))}</span>${m.problems?.length ? `<p class="problems">${esc(m.problems.join("; "))}</p>` : ""}`
      : `<span class="pkm-chip ${m.active ? "ok" : "info"}">${esc(t(m.active ? "dense.model.inUse" : "dense.model.installed"))}</span> <span class="pkm-meta">${esc(t(m.pinned ? "dense.model.pinned" : "dense.model.unpinned"))}</span>`;
    rows.push(`<tr data-id="${esc(m.id)}"><td><span class="pkm-title">${esc(nameOf(m))}</span><div class="pkm-meta">${esc(t("dense.model.dims", { n: m.dimensions }))} · ${esc(m.source.kind === "download" ? t("dense.model.downloaded") : t("dense.model.imported"))}</div></td>
      <td class="num">${esc(size(m.bytes))}</td><td>${esc(m.licence)}</td><td>${state}</td><td class="where">${esc(m.folder)}</td>
      <td class="actions">${m.active ? icon("debug-stop", "dense.model.stop", 'data-act="stop"') : icon("play", "dense.model.use", 'data-act="use"')}${icon("verified", "dense.model.verify", 'data-act="verify"')}${icon("trash", "dense.model.remove", 'data-act="remove"')}</td></tr>`);
  }
  for (const c of data.catalog.filter(c => !c.installed)) {
    const job = jobOf(c.id);
    const pct = job ? Math.floor(job.done / job.total * 100) : 0, progress = esc(t("dense.model.downloading", { pct }));
    const state = job?.state === "running" ? `<div class="pkm-progress" aria-label="${progress}"><i class="accent" style="width:${pct}%"></i></div><span class="pkm-meta">${progress}</span>`
      : job?.state === "failed" ? `<span class="pkm-chip err">${esc(t("dense.model.failed"))}</span><p class="problems">${esc(job.error)}</p>`
      : `<span class="pkm-chip">${esc(t("dense.model.notInstalled"))}</span>`;
    rows.push(`<tr data-catalog="${esc(c.id)}"><td><span class="pkm-title">${esc(c.names?.[PKM.i18n.locale] ?? c.name)}</span><div class="pkm-meta">${esc(c.repository)} · ${esc(t("dense.model.dims", { n: c.dimensions }))} · ${esc(c.languages)}</div></td>
      <td class="num">${esc(size(c.bytes))}</td><td>${esc(c.licence)}</td><td>${state}</td><td class="where">${esc(data.storage.folder)}</td>
      <td class="actions">${job?.state === "running" ? "" : icon("cloud-download", "dense.model.download", 'data-act="download"')}</td></tr>`);
  }
  $("models").tBodies[0].innerHTML = rows.join("") || `<tr><td colspan="6" class="pkm-empty">${esc(t("dense.models.none"))}</td></tr>`;

  const env = $("env");
  if (document.activeElement !== env) {
    env.innerHTML = `<option value="">${esc(t("dense.runtime.auto"))}</option>` + data.environments.map(e => {
      const label = esc(e.managedKind === "retrieval-runtime" ? `${e.name} (${t("dense.runtime.managed")})` : e.name);
      return `<option value="${esc(e.id)}"${e.missing ? " disabled" : ""}>${label}</option>`;
    }).join("");
    env.value = data.config.environment ?? "";
  }
  if (document.activeElement !== $("threads")) $("threads").value = data.config.threads;
  if (document.activeElement !== $("base")) $("base").value = data.config.baseUrl;

  $("generations").tBodies[0].innerHTML = s.generations.map(g => {
    const why = REASONS.includes(g.reason) ? t(`dense.reason.${g.reason}`) : g.reason;
    const reason = esc(g.state === "other-model" ? `${why} · ${t("dense.index.otherModel")}` : why);
    const action = g.state === "previous" ? icon("history", "dense.index.use", `data-generation="${g.id}"`) : g.state === "active" ? `<span class="pkm-chip ok">${esc(t("dense.index.active"))}</span>` : "";
    return `<tr class="${g.state === "active" ? "current" : ""}"><td class="num">${g.id}</td><td>${esc(new Date(g.builtAt).toLocaleString())}</td>
    <td class="num">${g.documents}</td><td class="num">${g.sections}</td><td class="num">${g.embedded} / ${g.reused}</td><td class="num">${esc(size(g.bytes))}</td>
    <td>${reason}</td><td class="actions">${action}</td></tr>`;
  }).join("")
    || `<tr><td colspan="8" class="pkm-empty">${esc(t("dense.index.none"))}</td></tr>`;
  $("rebuild").disabled = !s.model || !!s.building;

  clearTimeout(timer);
  // Also while a permission is pending: it may be decided elsewhere (on the PKM computer, Activity).
  if (pending?.retry) timer = setTimeout(() => act(pending.retry, true), 3000);
  else if (s.building || s.state === "loading" || s.state === "needs-permission" || data.jobs.some(j => j.state === "running")) timer = setTimeout(load, 2000);
}

async function load() { try { data = await models("list"); render(); } catch (error) { $("banner").className = "pkm-banner err"; $("banner").textContent = error.message; } }
async function act(work, retrying = false) {
  try {
    const before = pending?.approval?.id;
    const r = await work();
    // Retried while the approval is pending; a new approval means the earlier one was denied or expired: stop asking.
    if (r?.result?.state === "needs-approval") pending = { ...r.result, retry: retrying && before !== r.result.approval.id ? null : work };
    else pending = null;
    if (r?.result?.message) PKM.toast(r.result.message);
    if (r?.overview) data = r.overview; else if (r?.status) data = await models("list"); else if (r?.catalog) data = r;
    await load();
  } catch (error) { PKM.toast(t("dense.failed", { error: error.message }), { icon: "error" }); }
}

const replies = new Map();
addEventListener("message", e => { if (e.source === parent && e.data?.type === "pkm.approval.result") { replies.get(e.data.id)?.(e.data); replies.delete(e.data.id); } });
$("approval").addEventListener("click", async e => {
  const b = e.target.closest("[data-decide]");
  if (!b) return;
  const result = await new Promise(r => { replies.set(b.dataset.id, r); parent.postMessage({ type: "pkm.approval.decide", id: b.dataset.id, decision: b.dataset.decide }, "*"); });
  // Some permissions can only be given on the computer that runs PKM (a browser elsewhere may not decide them).
  if (result.error) { PKM.toast(/remote|this machine|local/i.test(result.error) ? t("dense.approval.local") : t("dense.failed", { error: result.error }), { icon: "error" }); return; }
  const retry = pending?.retry;
  pending = null;
  if (result.state === "approved") await act(retry ?? (() => models("check").then(r => { checked = r; showChecked(); return null; })));
  else await load();
});
$("models").addEventListener("click", async e => {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  const row = b.closest("tr"), id = row.dataset.id, catalog = row.dataset.catalog, act_ = b.dataset.act;
  if (act_ === "download") {
    const c = data.catalog.find(x => x.id === catalog);
    if (!await PKM.confirm({ title: t("dense.download.title", { model: c.name }), message: t("dense.download.message", { size: size(c.bytes), licence: c.licence, from: data.config.baseUrl, folder: data.storage.folder }), ok: t("dense.model.download") })) return;
    return act(() => models("install", { model: catalog }));
  }
  if (act_ === "use") return act(() => models("use", { id }));
  if (act_ === "stop") return act(() => models("use", { id: null }));
  if (act_ === "verify") return act(() => models("verify", { id }));
  if (act_ === "remove") {
    const m = data.models.find(x => x.id === id);
    if (!await PKM.confirm({ title: t("dense.remove.title", { model: m.name }), message: t("dense.remove.message", { size: size(m.bytes) }), ok: t("dense.model.remove"), danger: true })) return;
    return act(() => models("remove", { id }));
  }
});
$("generations").addEventListener("click", e => { const b = e.target.closest("button[data-generation]"); if (b) act(() => backend("activate", { generation: Number(b.dataset.generation) })); });
$("rebuild").addEventListener("click", () => { act(() => { const p = backend("rebuild"); setTimeout(load, 300); return p; }); });
$("refresh").addEventListener("click", load);
$("import").addEventListener("click", async () => {
  const folder = await PKM.prompt({ title: t("dense.import.title"), message: t("dense.import.message"), value: "", ok: t("dense.import.ok") });
  if (folder) act(() => models("import", { path: folder.trim() }));
});
$("save").addEventListener("click", () => act(() => models("configure", { environment: $("env").value || null, threads: Number($("threads").value), baseUrl: $("base").value })));
$("check").addEventListener("click", async () => {
  checked = { running: true }; showChecked();
  try {
    const r = await models("check");
    if (r.problem?.approval) { pending = { approval: r.problem.approval, reason: r.problem.message }; await load(); }
    checked = r;
  } catch (error) { checked = { ok: false, message: error.message }; }
  showChecked();
});
addEventListener("pkm:locale", () => { if (data) render(); showChecked(); });
PKM.onShow(load);
load();
