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
const num = n => Number(n ?? 0).toLocaleString(PKM.i18n.locale);
/** "45 s", "12 min", "1.5 h". */
function span(ms) {
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 60) return t("dense.time.seconds", { n: num(sec) });
  const min = Math.round(sec / 60);
  return min < 90 ? t("dense.time.minutes", { n: num(min) }) : t("dense.time.hours", { n: (sec / 3600).toLocaleString(PKM.i18n.locale, { maximumFractionDigits: 1 }) });
}
/** "CPU, 8 threads", "GPU 0 (NVIDIA RTX A6000)". */
function deviceText(d) {
  if (!d) return "";
  if (d.kind === "cpu") return d.inProcess ? t("dense.device.inProcess") : t("dense.device.cpu", { n: num(d.threads ?? 1) });
  return t("dense.device.gpu", { label: d.kind === "mps" ? "Apple GPU" : `GPU ${d.index ?? 0}`, name: d.name ? ` (${d.name})` : "" });
}
const icon = (name, key, attrs = "") => `<button class="pkm-btn icon" type="button" ${attrs} title="${esc(t(key))}" aria-label="${esc(t(key))}"><span class="codicon codicon-${name}"></span></button>`;

function stateMessage(s) {
  const name = s.model?.name ?? "";
  switch (s.state) {
    case "no-model": return [t("dense.state.noModel"), "info", "info"];
    case "ready": return [t("dense.state.ready", { model: name, documents: s.documents, sections: s.sections }), "ok", "pass"];
    case "building": return [s.building?.total ? t("dense.state.buildingProgress", { done: num(s.building.done), total: num(s.building.total) }) : t("dense.state.building"), "", "sync"];
    case "paused": return [t("dense.state.paused", { done: num(s.paused?.done ?? 0), total: num(s.paused?.total ?? 0) }), "warn", "debug-pause"];
    case "waiting": return [t(s.paused?.held === "battery" ? "dense.state.waitingPower" : "dense.state.waitingIdle"), "warn", "watch"];
    case "stopped": return [t("dense.state.stopped", { done: num(s.paused?.done ?? 0), total: num(s.paused?.total ?? 0) }), "warn", "debug-stop"];
    case "not-built": return [t("dense.state.notBuilt"), "warn", "info"];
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
  renderBuild();

  const env = $("env");
  if (document.activeElement !== env) {
    env.innerHTML = `<option value="">${esc(t("dense.runtime.auto"))}</option>` + data.environments.map(e => {
      const label = esc(e.managedKind === "retrieval-runtime" ? `${e.name} (${t("dense.runtime.managed")})` : e.name);
      return `<option value="${esc(e.id)}"${e.missing ? " disabled" : ""}>${label}</option>`;
    }).join("");
    env.value = data.config.environment ?? "";
  }
  const speed = s.speed ?? {}, gpu = data.gpu ?? {};
  if (document.activeElement !== $("threads")) { $("threads").value = speed.threadsAuto ? "" : speed.threads; $("threads").placeholder = t("dense.runtime.threadsAuto", { n: num(speed.threads ?? 1) }); }
  const device = $("device");
  if (document.activeElement !== device) {
    device.innerHTML = `<option value="cpu">${esc(t("dense.runtime.cpu"))}</option><option value="gpu"${gpu.available ? "" : " disabled"}>${esc(t(gpu.available ? "dense.runtime.gpu" : "dense.runtime.noGpu"))}</option>`;
    device.value = speed.configured === "gpu" ? "gpu" : "cpu";
  }
  for (const id of ["onlyOnAc", "onlyWhenIdle"]) if (document.activeElement !== $(id)) $(id).checked = !!speed[id];
  $("speedNote").textContent = [speed.device ? t("dense.runtime.runsOn", { device: deviceText(speed.device) }) : "", speed.gpuProblem ? t("dense.runtime.gpuProblem", { reason: speed.gpuProblem }) : ""].filter(Boolean).join(" ");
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
  else if (s.building || s.state === "waiting" || s.state === "loading" || s.state === "preparing" || s.state === "needs-permission" || data.jobs.some(j => j.state === "running"))
    timer = setTimeout(load, live ? 10000 : 2000);
}

// ---- The index build: progress, pace, time left, device; Pause / Resume / Cancel; the plan before it starts ----
let steps = null, plan = null, planAsked = 0;
const STEPS = ["read", "prepare", "load", "embed"];
function figure(label, value, note, glyph) {
  const noteHtml = note ? `<span class="pkm-stat-note">${esc(note)}</span>` : "";
  return `<div class="pkm-stat"><span class="pkm-stat-label"><span class="codicon codicon-${glyph}"></span>${esc(label)}</span><span class="pkm-stat-value">${value}</span>${noteHtml}</div>`;
}
function bar(done, total) {
  const pct = total ? Math.floor(done / total * 100) : null;
  return `<div class="pkm-progress" role="progressbar"${pct === null ? "" : ` aria-valuenow="${pct}"`} aria-label="${esc(t("dense.build.title"))}"><i class="accent" style="width:${pct ?? 0}%"></i></div>`;
}
function buildButton(action, glyph, key, primary = false) {
  const label = primary ? ` ${esc(t(key))}` : "", kind = primary ? " primary" : " icon";
  return `<button class="pkm-btn${kind}" type="button" data-build="${action}" title="${esc(t(key))}" aria-label="${esc(t(key))}"><span class="codicon codicon-${glyph}"></span>${label}</button>`;
}
function renderBuild() {
  const s = data.status, b = s.building, kept = s.paused;
  const show = !!s.model && (!!b || ["paused", "waiting", "stopped", "not-built"].includes(s.state));
  $("buildSection").hidden = !show;
  if (!show) { steps = null; return; }
  const box = $("build"), actions = $("buildActions");
  const survives = `<p class="pkm-meta"><span class="codicon codicon-info"></span> ${esc(t("dense.build.background"))}</p>`;
  if (b) {
    const total = b.total || 0, done = b.done || 0;
    const figures = total ? [
      figure(t("dense.build.embedded"), `${esc(num(done))}<small>/ ${esc(num(total))}</small>`, b.resumed ? t("dense.build.resumed", { n: num(b.resumed) }) : "", "symbol-number"),
      figure(t("dense.build.speed"), b.rate ? esc(t("dense.build.rate", { n: b.rate >= 10 ? num(Math.round(b.rate)) : b.rate.toLocaleString(PKM.i18n.locale, { maximumFractionDigits: 1 }) })) : "—", "", "dashboard"),
      figure(t("dense.build.left"), Number.isFinite(b.etaMs) && done < total ? esc(span(b.etaMs)) : "—", "", "clock"),
      figure(t("dense.build.device"), esc(deviceText(b.device)) || "—", "", b.device?.kind && b.device.kind !== "cpu" ? "circuit-board" : "chip"),
    ].join("") : "";
    box.innerHTML = `<div class="steps"></div>${total ? bar(done, total) : ""}<div class="figures">${figures}</div>${survives}`;
    steps = PKM.stepper(box.querySelector(".steps"), { steps: STEPS.map(id => ({ id, label: t(`dense.build.step.${id}`) })) });
    if (s.operation) steps.update(s.operation);
    actions.innerHTML = buildButton("pause", "debug-pause", "dense.build.pause") + buildButton("cancel", "debug-stop", "dense.build.cancel");
    return;
  }
  steps = null;
  if (kept) {
    const words = s.state === "paused" ? t("dense.build.pausedAt", { done: num(kept.done), total: num(kept.total) })
      : s.state === "waiting" ? t(kept.held === "battery" ? "dense.build.waitingPower" : "dense.build.waitingIdle", { done: num(kept.done), total: num(kept.total) })
      : t("dense.build.stoppedAt", { done: num(kept.done), total: num(kept.total) });
    box.innerHTML = `<p>${esc(words)}</p>${bar(kept.done, kept.total)}<p class="pkm-meta">${esc(t("dense.build.saved", { size: size(s.checkpoint?.bytes ?? 0) }))}</p>`;
    actions.innerHTML = s.state === "waiting" ? buildButton("pause", "debug-pause", "dense.build.pause") + buildButton("cancel", "debug-stop", "dense.build.cancel")
      : buildButton(s.state === "paused" ? "resume" : "start", "debug-continue", s.state === "paused" ? "dense.build.resume" : "dense.build.continue", true)
        + (s.state === "paused" ? buildButton("cancel", "debug-stop", "dense.build.cancel") : "") + buildButton("discard", "trash", "dense.build.discard");
    return;
  }
  // Not built and nothing saved: the plan for this computer.
  if (!plan && Date.now() - planAsked > 30_000) { planAsked = Date.now(); models("estimate").then(r => { plan = r.estimate; if (data) renderBuild(); }).catch(() => undefined); }
  const p = plan;
  if (p) {
    const cpu = figure(t("dense.build.onCpu", { n: num(p.cpu.threads) }), esc(span(p.cpu.seconds * 1000)), t(p.cpu.measured ? "dense.build.measured" : "dense.build.estimated"), "chip");
    const gpuFigure = p.gpu.available ? figure(t("dense.build.onGpu"), esc(span(p.gpu.seconds * 1000)), t(p.gpu.measured ? "dense.build.measured" : "dense.build.estimated"), "circuit-board") : "";
    box.innerHTML = `<p>${esc(t("dense.build.plan", { n: num(p.left) }))}</p><div class="figures">${cpu}${gpuFigure}</div>${survives}`;
  } else box.innerHTML = `<p class="pkm-meta">${esc(t("dense.build.planning"))}</p>`;
  actions.innerHTML = buildButton("start", "play", "dense.build.start", true);
}
$("buildActions").addEventListener("click", async e => {
  const b = e.target.closest("button[data-build]");
  if (!b) return;
  const action = b.dataset.build;
  if (action === "discard" && !await PKM.confirm({ title: t("dense.build.discardTitle"), message: t("dense.build.discardMessage", { done: num(data.status.paused?.done ?? 0) }), ok: t("dense.build.discard"), danger: true })) return;
  PKM.busy(b);
  plan = null;
  act(() => models("build", { action }));
});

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
$("save").addEventListener("click", e => {
  const restore = PKM.busy(e.currentTarget);
  // The click also lets the model use the GPU, when chosen (granted on the user's action only).
  act(() => models("configure", { environment: $("env").value || null, threads: $("threads").value ? Number($("threads").value) : "auto", baseUrl: $("base").value,
    device: $("device").value, onlyOnAc: $("onlyOnAc").checked, onlyWhenIdle: $("onlyWhenIdle").checked })).finally(restore);
});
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
PKM.events("retrieval.backend.operation", (_topic, op) => { live = true; if (steps && op?.kind !== "download") steps.update(op); if (!soon) soon = setTimeout(() => { soon = 0; load(); }, 500); });
PKM.onShow(load);
load();
