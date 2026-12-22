"use strict";
const $ = id => document.getElementById(id);
const t = (k, v) => PKM.t(k, v);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Decimal units, like PKM's Plugins and setup pages (a download shows the same size everywhere).
const size = b => b < 1e6 ? t("dense.kb", { n: Math.max(1, Math.round(b / 1e3)) }) : b >= 1e9 ? t("dense.gb", { n: (b / 1e9).toFixed(1) }) : t("dense.mb", { n: (b / 1e6).toFixed(b < 1e7 ? 1 : 0) });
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
    case "preparing": return [t("dense.state.preparing"), "", "loading"];
    case "needs-permission": return [t("dense.state.permission"), "warn", "shield"];
    case "runtime-error": return [t("dense.state.runtime", { error: s.runtime?.problem?.message ?? "" }), "err", "error"];
    default: return [t("dense.state.error", { error: s.error ?? "" }), "err", "error"];
  }
}

/** Models on this computer while none is in use: the one to switch on (the recommended one first). */
function switchOnCandidate() {
  if (data.status.state !== "no-model") return null;
  const usable = data.models.filter(m => m.verified !== false);
  const rank = m => data.catalog.find(c => c.id === m.catalog)?.tier === "recommended" ? 0 : 1;
  return [...usable].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

function render() {
  const s = data.status;
  const [text, level, ic] = stateMessage(s);
  // Downloaded but none switched on: say so, with the one button that switches the best one on.
  const candidate = switchOnCandidate();
  $("banner").className = `pkm-banner ${candidate ? "warn" : level}`;
  $("banner").innerHTML = candidate
    ? `<span class="codicon codicon-warning"></span><span>${esc(t("dense.state.downloadedOff"))}</span>
      <button class="pkm-btn primary" type="button" id="switchOn" data-model="${esc(candidate.id)}"><span class="codicon codicon-check"></span> ${esc(t("dense.model.useNamed", { model: candidate.name }))}</button>`
    : `<span class="codicon codicon-${ic}"></span><span>${esc(text)}</span>`;
  const approval = pending?.approval ?? s.runtime?.problem?.approval;
  $("approval").innerHTML = approval ? `<div class="pkm-banner warn"><span class="codicon codicon-shield"></span><span>${esc(t("dense.approval.ask", { reason: pending?.reason ?? s.runtime?.problem?.message ?? "" }))}</span>
    <button class="pkm-btn primary" type="button" data-decide="approve" data-id="${esc(approval.id)}">${esc(t("dense.approval.approve"))}</button>
    <button class="pkm-btn" type="button" data-decide="deny" data-id="${esc(approval.id)}">${esc(t("dense.approval.deny"))}</button></div>` : "";

  renderModels();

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
  else if (s.building || s.state === "loading" || s.state === "preparing" || s.state === "needs-permission" || data.jobs.some(j => j.state === "running"))
    timer = setTimeout(load, live ? 10000 : 2000);
}

// ---- Models: one choice (radio cards), one primary button; once a model is active, the others are "Switch to…" ----
// The catalog follows the user's research: Recommended (the delivered engine), the research control, and experimental
// challengers plus custom models under "More models". PKM uses one model at a time.
let chosen = null, switching = false, custom = null, inspecting = false, moreOpen = false;
const loc = v => v == null ? "" : typeof v === "string" ? v : v[PKM.i18n.locale] ?? v[String(PKM.i18n.locale).split("-")[0]] ?? v.en ?? "";
/** Every model the user can choose: installed ones, catalog ones not installed yet, and a custom model just checked. */
function options() {
  const out = data.models.map(m => ({ key: m.id, model: m, catalog: data.catalog.find(c => c.id === m.catalog) ?? null }));
  for (const c of data.catalog.filter(c => !c.installed)) out.push({ key: c.id, model: null, catalog: c });
  if (custom && !out.some(o => o.key === custom.id)) out.push({ key: custom.id, model: null, catalog: null, custom });
  return out;
}
const tierOf = o => o.catalog?.tier ?? "custom";
const more = o => tierOf(o) === "experimental" || tierOf(o) === "custom";
const measured = o => o.catalog ? o.catalog.tier !== "experimental" : false;
const nameOf = o => o.catalog?.names?.[PKM.i18n.locale] ?? o.catalog?.name ?? o.model?.name ?? o.custom?.repository ?? o.key;
const sizeOf = o => o.model?.bytes ?? o.catalog?.bytes ?? o.custom?.bytes ?? 0;
const jobOf = key => data.jobs.find(j => j.id === key && j.state === "running");
/** `.pkm/…/models` for a path inside the Root's `.pkm`, else the path. */
const shortPath = p => p.includes("/.pkm/") ? `.pkm/…/${p.split("/").pop()}` : p;

function card(o, { radio = true, active = false } = {}) {
  const job = jobOf(o.key), m = o.model, c = o.catalog;
  const pct = job ? Math.floor(job.done / Math.max(1, job.total) * 100) : 0;
  const downloading = t("dense.model.downloading", { pct });
  const chip = (key, tone) => `<span class="pkm-chip ${tone}">${esc(t(key))}</span>`;
  const badges = [c?.tier === "recommended" ? chip("dense.model.recommended", "ok") : "", c?.tier === "control" ? chip("dense.model.control", "info") : "",
    c?.tier === "experimental" ? chip("dense.model.experimental", "warn") : "", !measured(o) ? chip("dense.model.unmeasured", "warn") : "",
    active ? chip("dense.model.active", "ok") : "", m && !active ? chip("dense.model.installed", "info") : "",
    m?.verified === false ? chip("dense.model.damaged", "err") : "", c?.unavailable ? chip("dense.model.unavailable", "") : ""].join("");
  const failed = data.jobs.find(j => j.id === o.key && j.state === "failed");
  const lines = [c ? loc(c.tradeoff) : o.custom ? t("dense.custom.line", { repository: o.custom.repository, revision: o.custom.revision.slice(0, 12) }) : t("dense.model.dims", { n: m?.dimensions }),
    c ? loc(c.evidence) : t("dense.custom.unmeasured"), c?.unavailable ? loc(c.unavailable) : ""].filter(Boolean);
  const status = job ? `<div class="pkm-progress" role="progressbar" aria-valuenow="${pct}" aria-label="${esc(downloading)}"><i class="accent" style="width:${pct}%"></i></div>
      <span class="pkm-meta">${esc(downloading)}</span>` : failed ? `<p class="problems">${esc(t("dense.model.failed"))}: ${esc(failed.error ?? "")}</p>` : "";
  const actions = (c?.why ? `<button class="pkm-btn why" type="button" data-why="${esc(c.why)}" title="${esc(c.why)}"><span class="codicon codicon-${c.why.startsWith("pkm://") ? "book" : "copy"}"></span> ${esc(t("dense.model.why"))}</button>` : "")
    + (job ? icon("debug-stop", "dense.model.cancel", 'data-act="cancel"')
      : active ? icon("verified", "dense.model.verify", 'data-act="verify"') + icon("circle-slash", "dense.model.stop", 'data-act="stop"')
      : m ? icon("verified", "dense.model.verify", 'data-act="verify"') + icon("trash", "dense.model.remove", 'data-act="remove"') : "");
  const selected = radio && chosen === o.key;
  const disabled = m?.verified === false || !!c?.unavailable;
  const marker = radio ? `<input type="radio" name="model" value="${esc(o.key)}"${selected ? " checked" : ""}${disabled ? " disabled" : ""}>`
    : `<span class="codicon codicon-pass-filled"></span>`;
  const lineHtml = lines.map(l => `<span class="pkm-meta line">${esc(l)}</span>`).join("")
    + (m?.problems?.length ? `<p class="problems">${esc(m.problems.join("; "))}</p>` : "") + status;
  const sizeText = size(sizeOf(o)) + (c ? ` · ${c.licence}` : "");
  return `<label class="pkm-card choice${radio && !disabled ? " selectable" : ""}${selected || active ? " active" : ""}" data-key="${esc(o.key)}" data-tier="${esc(tierOf(o))}">
    ${marker}<span><span class="head"><span class="pkm-title">${esc(nameOf(o))}</span>${badges}</span>
      ${lineHtml}</span>
    <span class="side"><span class="pkm-meta">${esc(sizeText)}</span><span class="actions">${actions}</span></span></label>`;
}

function customForm() {
  const check = t(inspecting ? "dense.custom.checking" : "dense.custom.check");
  const repoHint = t("dense.custom.repository"), revHint = t("dense.custom.revision");
  return `<div class="pkm-card custom-form"><div class="pkm-title">${esc(t("dense.custom.title"))}</div><p class="pkm-meta">${esc(t("dense.custom.hint"))}</p>
    <div class="pkm-toolbar"><input id="customRepo" class="pkm-input" placeholder="${esc(repoHint)}" value="${esc(custom?.repository ?? "")}">
    <input id="customRev" class="pkm-input" placeholder="${esc(revHint)}" value="${esc(custom?.revision ?? "")}">
    <button id="customCheck" class="pkm-btn" type="button"${inspecting ? " disabled" : ""}>${esc(check)}</button></div></div>`;
}

function renderModels() {
  const all = options();
  const active = all.find(o => o.model?.active) ?? null;
  const running = all.find(o => jobOf(o.key)) ?? null;
  const pickable = all.filter(o => o !== active);
  const usable = o => !(o.model?.verified === false || o.catalog?.unavailable);
  if (!pickable.some(o => o.key === chosen && usable(o))) chosen = running?.key ?? pickable.find(o => o.catalog?.tier === "recommended")?.key ?? pickable.find(usable)?.key ?? null;
  $("active").innerHTML = active ? `<div class="choices">${card(active, { radio: false, active: true })}</div>` : "";
  const main = pickable.filter(o => !more(o)), extra = pickable.filter(more);
  const showMore = moreOpen || extra.some(o => o.key === chosen) || !!custom || inspecting;
  const moreCount = String(extra.length + 1);
  const group = t("dense.models.choose"), moreTitle = t("dense.models.more");
  const list = `<div class="choices" role="radiogroup" aria-label="${esc(group)}">${main.map(o => card(o)).join("")}
    <details class="pkm-details" id="moreModels"${showMore ? " open" : ""}><summary><span class="codicon codicon-beaker"></span><strong>${esc(moreTitle)}</strong><span class="pkm-count">${esc(moreCount)}</span></summary>
    <div class="choices">${extra.map(o => card(o)).join("")}${customForm()}</div></details></div>`;
  const pick = pickable.find(o => o.key === chosen);
  const busy = pick && jobOf(pick.key);
  const name = pick ? nameOf(pick) : "", amount = pick ? size(sizeOf(pick)) : "";
  const label = !pick ? "" : busy ? t("dense.model.downloadingNamed", { model: name })
    : active ? (pick.model ? t("dense.model.switchTo", { model: name }) : t("dense.model.switchDownload", { model: name, size: amount }))
    : pick.model ? t("dense.model.useNamed", { model: name }) : t("dense.model.downloadUse", { model: name, size: amount });
  const glyph = pick?.model ? "check" : "cloud-download";
  const primary = pick ? `<div class="pkm-toolbar"><button id="primary" class="pkm-btn primary" type="button"${busy ? " disabled" : ""}><span class="codicon codicon-${glyph}"></span> ${esc(label)}</button></div>` : "";
  const intro = t("dense.models.chooseOne"), switchTitle = t("dense.models.switch"), switchCount = String(pickable.length);
  if (active) $("choose").innerHTML = `<details class="pkm-details" id="switch"${switching || running || custom ? " open" : ""}><summary><span class="codicon codicon-arrow-swap"></span><strong>${esc(switchTitle)}</strong><span class="pkm-count">${esc(switchCount)}</span></summary>${list}${primary}</details>`;
  else $("choose").innerHTML = `<p class="pkm-meta">${esc(intro)}</p>${list}${primary}`;
  const unused = data.unused;
  const unusedText = unused ? t("dense.unused.text", { model: unused.name, size: size(unused.bytes) }) : "";
  $("unused").innerHTML = unused ? `<div class="pkm-banner" id="unusedBanner"><span class="codicon codicon-info"></span><span>${esc(unusedText)}</span>
    <button class="pkm-btn" type="button" data-unused="remove">${esc(t("dense.unused.remove", { size: size(unused.bytes) }))}</button>
    <button class="pkm-btn" type="button" data-unused="keep">${esc(t("dense.unused.keep"))}</button></div>` : "";
  $("where").textContent = shortPath(data.storage.folder);
  $("where").title = data.storage.folder;
}

/** The primary button: download and use, use, or switch — asking first when it replaces a download or the active model. */
async function choose() {
  const all = options(), pick = all.find(o => o.key === chosen);
  if (!pick) return;
  const active = all.find(o => o.model?.active), running = all.find(o => jobOf(o.key) && o.key !== pick.key);
  const instead = running ?? active;
  if (instead && !await PKM.confirm({ title: t("dense.instead.title", { model: nameOf(pick), other: nameOf(instead) }),
    message: running ? t("dense.instead.download", { other: nameOf(running) }) : pick.model ? t("dense.instead.use", { other: nameOf(instead) })
      : t("dense.instead.downloadUse", { size: size(sizeOf(pick)), other: nameOf(instead) }), ok: t("dense.instead.ok") })) return;
  if (pick.model) return act(() => models("use", { id: pick.model.id }));
  const licence = pick.catalog?.licence ?? pick.custom?.licence ?? "";
  if (!instead && !await PKM.confirm({ title: t("dense.download.title", { model: nameOf(pick) }), message: t("dense.download.message", { size: size(sizeOf(pick)), licence, from: data.config.baseUrl, folder: data.storage.folder })
    + (measured(pick) ? "" : ` ${t("dense.custom.unmeasured")}`), ok: t("dense.model.download") })) return;
  const target = pick.custom ? { custom: { repository: pick.custom.repository, revision: pick.custom.revision } } : { model: pick.catalog.id };
  return act(() => models("install", { ...target, use: true, replace: !!running }));
}

async function checkCustom() {
  const repository = $("customRepo").value.trim(), revision = $("customRev").value.trim();
  if (!repository || !revision) return;
  inspecting = true; renderModels();
  try {
    const r = await models("inspect", { repository, revision });
    if (r.result?.state === "needs-approval") { pending = { ...r.result, retry: null }; await load(); return; }
    custom = r.result;
    chosen = custom.id;
  } catch (error) { PKM.toast(t("dense.failed", { error: error.message }), { icon: "error" }); }
  finally { inspecting = false; if (data) renderModels(); }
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
$("choose").addEventListener("change", e => { if (e.target.name === "model") { chosen = e.target.value; renderModels(); } });
$("choose").addEventListener("toggle", e => { if (e.target.id === "switch") switching = e.target.open; if (e.target.id === "moreModels") moreOpen = e.target.open; }, true);
$("choose").addEventListener("click", e => {
  if (e.target.closest("#primary")) choose();
  if (e.target.closest("#customCheck")) checkCustom();
});
for (const id of ["active", "choose"]) $(id).addEventListener("click", async e => {
  const why = e.target.closest("button[data-why]");
  if (why) {
    e.preventDefault();
    // "Why this model?": a research note opens in PKM; a file path is copied.
    if (why.dataset.why.startsWith("pkm://")) parent.postMessage({ type: "pkm.links.open", url: why.dataset.why }, "*");
    else PKM.copy(why.dataset.why);
    return;
  }
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  e.preventDefault();
  const key = b.closest("[data-key]").dataset.key, o = options().find(x => x.key === key), act_ = b.dataset.act;
  if (act_ === "cancel") return act(() => models("cancel", { model: key }));
  if (act_ === "stop") return act(() => models("use", { id: null }));
  if (act_ === "verify") return act(() => models("verify", { id: o.model.id }));
  if (act_ === "remove") {
    if (!await PKM.confirm({ title: t("dense.remove.title", { model: nameOf(o) }), message: t("dense.remove.message", { size: size(o.model.bytes) }), ok: t("dense.model.remove"), danger: true })) return;
    return act(() => models("remove", { id: o.model.id }));
  }
});
$("unused").addEventListener("click", e => {
  const b = e.target.closest("button[data-unused]");
  if (!b) return;
  if (b.dataset.unused === "remove") act(() => models("remove", { id: data.unused.id }));
  else act(() => models("keep"));
});
$("copyWhere").addEventListener("click", () => PKM.copy(data.storage.folder));
$("banner").addEventListener("click", e => {
  const b = e.target.closest("#switchOn");
  if (!b) return;
  PKM.busy(b);
  act(() => models("use", { id: b.dataset.model }));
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
// Live: this plugin's operations (download, model start, index build) — read again at most every 0.5 s while they move.
let live = false, soon = 0;
PKM.events("retrieval.backend.operation", () => { live = true; if (!soon) soon = setTimeout(() => { soon = 0; load(); }, 500); });
PKM.onShow(load);
load();
