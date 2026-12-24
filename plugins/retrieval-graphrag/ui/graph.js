"use strict";
const $ = id => document.getElementById(id);
const t = (k, v) => PKM.t(k, v);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const gr = (method, args) => PKM.capability("pkm.retrieval-graphrag", method, args ?? {});
const num = n => Number(n ?? 0).toLocaleString(PKM.i18n.locale);
const loc = v => v == null ? "" : typeof v === "string" ? v : v[PKM.i18n.locale] ?? v[String(PKM.i18n.locale).split("-")[0]] ?? v.en ?? "";
let data = null, communitiesLoaded = null, selected = null;

function stateMessage(s) {
  switch (s.state) {
    case "no-model": return [t("gr.state.off"), "info", "circle-slash"];
    case "ready": return [loc(s.words) || t("gr.state.ready"), s.serving === "on" ? "ok" : "info", s.serving === "on" ? "pass" : "eye-closed"];
    case "building": return [loc(s.words) || t("gr.state.building"), "", "sync"];
    case "paused": return [t("gr.state.paused", { done: num(s.paused?.done), total: num(s.paused?.total) }), "warn", "debug-pause"];
    case "stopped": return [t("gr.state.stopped"), "warn", "debug-stop"];
    case "not-built": return [t("gr.state.notBuilt"), "warn", "info"];
    case "loading": return [t("gr.state.loading"), "", "loading"];
    case "needs-permission": return [t("gr.state.permission"), "warn", "shield"];
    case "runtime-error": return [t("gr.state.problem", { error: s.runtime?.problem?.message ?? "" }), "err", "error"];
    default: return [t("gr.state.problem", { error: s.error ?? s.message ?? "" }), "err", "error"];
  }
}

const icon = (name, key, act) => `<button class="pkm-btn icon" type="button" data-act="${act}" title="${esc(t(key))}" aria-label="${esc(t(key))}"><span class="codicon codicon-${name}"></span></button>`;
const figure = (label, value) => `<div><div class="pkm-meta">${esc(label)}</div><div>${value}</div></div>`;

let approvalUi = null;
function showApproval(approval) {
  if (!approval?.id) { approvalUi?.destroy(); approvalUi = null; return; }
  if (approvalUi) { approvalUi.update({ id: approval.id }); return; }
  approvalUi = PKM.approvalBanner($("approval"), { id: approval.id, onDecided: () => setTimeout(load, 400), onAskedAgain: () => setTimeout(load, 400) });
}

function render() {
  const s = data.status, u = data.upstream;
  const [text, level, ic] = stateMessage(s);
  $("banner").className = `pkm-banner ${level}`;
  $("banner").innerHTML = `<span class="codicon codicon-${ic}"></span> <span>${esc(text)}</span> <span class="pkm-badge">${esc(t("gr.preview"))}</span>`;
  showApproval(s.approval);
  $("upstream").innerHTML = `${esc(t("gr.upstream", { name: u.name, version: u.version, licence: u.licence }))} · <a href="${esc(u.url)}" target="_blank" rel="noopener">${esc(u.url)}</a>`;
  const acts = [];
  if (s.state === "building") acts.push(icon("debug-pause", "gr.act.pause", "pause"));
  if (s.state === "paused" || s.state === "stopped") acts.push(icon("debug-continue", "gr.act.resume", "resume"));
  if (s.state !== "building" && s.state !== "no-model") acts.push(icon("debug-restart", "gr.act.rebuild", "start"));
  acts.push(icon("refresh", "gr.act.refresh", "refresh"));
  $("actions").innerHTML = acts.join("");
  const g = s.graph, b = s.building;
  $("figures").innerHTML = [
    figure(t("gr.fig.generation"), s.generation ? num(s.generation) : "—"),
    figure(t("gr.fig.nodes"), g ? num(g.nodes) : "—"),
    figure(t("gr.fig.edges"), g ? num(g.edges) : "—"),
    figure(t("gr.fig.communities"), g ? num(g.communities) : "—"),
    figure(t("gr.fig.documents"), num(s.documents)),
    figure(t("gr.fig.model"), esc(s.models?.llm?.model ?? "—")),
    figure(t("gr.fig.checkpoint"), `${num(Math.round((s.checkpoint?.bytes ?? 0) / 1e6))} MB`),
    ...(b ? [figure(t("gr.fig.step"), esc(loc(s.words)))] : []),
    ...(data.estimate ? [figure(t("gr.fig.estimate"), esc(t("gr.estimate", { chunks: num(data.estimate.chunks), hours: (data.estimate.seconds / 3600).toFixed(1) })))] : []),
  ].join("");
  $("serving").value = s.serving;
  $("serving").disabled = !s.ready;
  $("privacy").textContent = s.privacy === "this-computer" ? t("gr.privacy.local") : s.models?.llm ? t("gr.privacy.provider") : "";
  if (s.ready && communitiesLoaded !== s.generation) loadCommunities(s.generation);
}

async function loadCommunities(generation) {
  communitiesLoaded = generation;
  try {
    const r = await gr("communities", { limit: 80 });
    $("communities").innerHTML = (r.communities ?? []).map(c => `<button class="pkm-card item" type="button" data-community="${esc(c.id)}">
      <strong>${esc(c.title)}</strong><span class="pkm-meta">${esc(t("gr.community.meta", { level: c.level, size: num(c.size) }))}</span></button>`).join("") || `<p class="pkm-meta">${esc(t("gr.none"))}</p>`;
  } catch (error) { $("communities").innerHTML = `<p class="pkm-meta">${esc(error.message)}</p>`; }
}

const entityChip = (title, extra = "") => `<button class="pkm-chip" type="button" data-entity="${esc(title)}">` + esc(title) + extra + `</button>`;
const list = html => `<ul>` + html + `</ul>`;
const chips = html => `<div class="chips">` + html + `</div>`;
const docLink = id => `<button class="pkm-btn link" type="button" data-doc="${esc(id)}">${esc(id)}</button>`;
async function showCommunity(id) {
  selected = id;
  for (const el of document.querySelectorAll("[data-community]")) el.classList.toggle("sel", el.dataset.community === id);
  $("detail").innerHTML = `<p class="pkm-meta">${esc(t("gr.loading"))}</p>`;
  const { community: c } = await gr("community", { community: id });
  if (!c) { $("detail").textContent = t("gr.none"); return; }
  $("detail").innerHTML = `<h3>${esc(c.title)}</h3><p>${esc(c.summary)}</p>
    <details><summary>${esc(t("gr.community.report"))}</summary><div class="answer">${esc(c.report)}</div></details>
    <h4>${esc(t("gr.entities.title"))}</h4>${chips(c.entities.map(e => entityChip(e.title)).join(""))}
    <h4>${esc(t("gr.documents.title"))}</h4>${chips(c.documents.map(docLink).join(""))}`;
}
async function showEntity(title) {
  const { entity: e } = await gr("entity", { title });
  if (!e) { $("detail").textContent = t("gr.none"); return; }
  $("detail").innerHTML = `<h3>${esc(e.title)} <span class="pkm-badge">${esc(e.type)}</span></h3><p>${esc(e.description)}</p>
    <h4>${esc(t("gr.relationships.title"))}</h4>${list(e.relationships.map(r => `<li>` + entityChip(r.source === e.title ? r.target : r.source) + " " + esc(r.description ?? "") + `</li>`).join(""))}
    <h4>${esc(t("gr.documents.title"))}</h4>${chips(e.documents.map(docLink).join(""))}`;
}
async function findEntities(q) {
  const { entities } = await gr("entities", { query: q, limit: 40 });
  $("detail").innerHTML = chips(entities.map(e => entityChip(e.title, ` · ${num(e.degree)}`)).join("") || esc(t("gr.none")));
}

async function ask() {
  const query = $("q").value.trim();
  if (!query) return;
  const restore = PKM.busy($("ask"));
  $("result").innerHTML = `<p class="pkm-meta">${esc(t("gr.search.running"))}</p>`;
  try {
    const r = await gr("search", { query, mode: $("mode").value, answer: true, limit: 10 });
    if (!r.ok) { $("result").innerHTML = `<p class="pkm-meta">${esc(r.error)}</p>`; return; }
    const hits = chips(r.hits.map(h => `<button class="pkm-btn link" type="button" data-uri="${esc(h.source_uri)}">` + esc(h.title) + `</button>`).join(""));
    const reports = r.reports?.length ? `<h4>` + esc(t("gr.communities.title")) + `</h4>` + chips(r.reports.map(x => `<span class="pkm-chip">` + esc(x.title) + `</span>`).join("")) : "";
    $("result").innerHTML = `<div class="pkm-card"><div class="answer">${esc(r.answer ?? "")}</div>
      <p class="pkm-meta">${esc(t("gr.search.took", { s: (r.ms / 1000).toFixed(1), mode: r.mode }))}</p>
      <h4>${esc(t("gr.documents.title"))}</h4>` + hits + reports + `</div>`;
  } catch (error) { $("result").innerHTML = `<p class="pkm-meta">${esc(error.message)}</p>`; }
  finally { restore(); }
}

async function load() {
  try { data = await gr("overview"); render(); }
  catch (error) { $("banner").className = "pkm-banner err"; $("banner").textContent = error.message; }
}

document.body.addEventListener("click", e => {
  const c = e.target.closest("[data-community]"); if (c) return void showCommunity(c.dataset.community);
  const en = e.target.closest("[data-entity]"); if (en) return void showEntity(en.dataset.entity);
  const u = e.target.closest("[data-uri]"); if (u) return void parent.postMessage({ type: "pkm.links.open", url: u.dataset.uri }, "*");
  const d = e.target.closest("[data-doc]");
  if (d) { const [kind, ...rest] = d.dataset.doc.split(":"); const area = { note: "notes", skill: "skills", research: "papers" }[kind]; if (area) parent.postMessage({ type: "pkm.links.open", url: `pkm://${area}/${rest.join(":").split("/").map(encodeURIComponent).join("/")}` }, "*"); return; }
  const a = e.target.closest("[data-act]");
  if (!a) return;
  if (a.dataset.act === "refresh") return void load();
  const restore = PKM.busy(a);
  gr("build", { action: a.dataset.act }).then(load, err => PKM.toast(err.message, "err")).finally(restore);
});
$("ask").addEventListener("click", ask);
$("q").addEventListener("keydown", e => { if (e.key === "Enter") ask(); });
$("entityQ").addEventListener("keydown", e => { if (e.key === "Enter") findEntities($("entityQ").value.trim()); });
$("serving").addEventListener("change", () => gr("configure", { serving: $("serving").value }).then(load, err => PKM.toast(err.message, "err")));
addEventListener("pkm:locale", () => { if (data) render(); });
let soon = 0;
PKM.events("retrieval.backend.operation", () => { if (!soon) soon = setTimeout(() => { soon = 0; load(); }, 500); });
PKM.onShow(load);
load();
