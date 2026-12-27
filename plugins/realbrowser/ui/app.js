// PKM Browser (pkm.realbrowser): identities on the left; the selected identity's window, network and location,
// cookies, audio and agent access on the right. Everything goes to the view's own plugin through PKM.capability.
(() => {
  const $ = id => document.getElementById(id);
  const t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.realbrowser", method, args);
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    for (const c of children) if (c !== undefined && c !== null) node.append(c);
    return node;
  };
  const icon = (name, title, onclick, extra = "") => {
    const b = el("button", { type: "button", className: `pkm-btn icon ${extra}`.trim(), title, onclick });
    b.setAttribute("aria-label", title);
    b.append(el("span", { className: `codicon codicon-${name}` }));
    return b;
  };
  const size = bytes => {
    if (!bytes) return t("rb.size.mb", { n: "0" });
    return bytes >= 1e9 ? t("rb.size.gb", { n: (bytes / 1e9).toFixed(1) }) : t("rb.size.mb", { n: Math.max(1, Math.round(bytes / 1e6)) });
  };
  const when = ms => new Date(ms).toLocaleString(document.documentElement.lang || undefined);
  const fail = error => PKM.toast(error?.message ?? String(error), { icon: "error" });
  const surface = new URLSearchParams(location.search).get("surface");

  let state = null;
  let selected = null;
  let part = "overview";
  let draftSites = [];
  let audit = [];
  let live = null;
  let peersLoaded = false;
  let sessions = { at: 0, identity: null, list: [] };
  const view = { tab: null, seq: undefined, running: false, window: null, tabs: null, closed: 0, fitSent: null };

  // ---- dialog ----
  function ask({ title, text = "", ok, danger = false, body = [] }) {
    return new Promise(resolve => {
      $("dialogTitle").textContent = title;
      $("dialogText").textContent = text;
      $("dialogBody").replaceChildren(...body);
      $("dialogOk").textContent = ok;
      $("dialogOk").className = `pkm-btn ${danger ? "danger" : "primary"}`;
      $("dialog").hidden = false;
      (body.find(b => b.matches?.("input, select")) ?? body[0]?.querySelector?.("input") ?? $("dialogOk")).focus();
      const done = value => { $("dialog").hidden = true; $("dialogOk").onclick = $("dialogCancel").onclick = null; resolve(value); };
      $("dialogOk").onclick = () => done(true);
      $("dialogCancel").onclick = () => done(false);
    });
  }

  const field = (label, control) => el("div", { className: "pkm-field" }, el("label", { textContent: label }), control);
  const option = (value, text, selectedValue) => el("option", { value, textContent: text, selected: value === selectedValue });
  const permissionOptions = (select, value) => select.replaceChildren(...["ask", "allow", "block"].map(v => option(v, t(`rb.perm.${v}`), value)));
  const countryName = code => { try { return new Intl.DisplayNames([document.documentElement.lang || "en"], { type: "region" }).of(code); } catch { return code; } };
  const countryOptions = (select, value) => select.replaceChildren(option("", t("rb.country.none"), value ?? ""),
    ...[...state.countries].sort((a, b) => countryName(a.code).localeCompare(countryName(b.code))).map(c => option(c.code, `${c.flag} ${countryName(c.code)}`, value)));

  // ---- data ----
  // The view asks every few seconds; it draws only when the answer differs (a form the user was typing in is filled later).
  let stateText = "", formsBehind = false;
  async function refresh() {
    let next;
    try { next = await call("state"); } catch (error) { return fail(error); }
    layout ??= next.layout;
    delete next.layout;
    const text = JSON.stringify(next);
    if (text === stateText && !formsBehind) return tick();
    state = next;
    stateText = text;
    if (selected && !state.identities.some(i => i.id === selected)) selected = null;
    if (!selected && surface?.startsWith("launch:")) selected = state.identities.find(i => i.name === surface.slice(7))?.id ?? null;
    selected ??= state.identities[0]?.id ?? null;
    render();
  }
  /** What a part shows beyond the state, while it shows. */
  function tick() {
    const w = windowOf(current());
    if (document.hidden || !w) return;
    if (part === "overview" && Date.now() - sessions.at > 5000) loadSessions(w.identityId);
    if (part === "live" && !looksHere(w)) ownWindow(w);
  }
  const current = () => state?.identities.find(i => i.id === selected) ?? null;
  const windowOf = identity => state.windows.find(w => w.identityId === identity?.id) ?? null;

  // ---- render ----
  // Access an agent asked for: the global approval with Allow / Deny / Details (PKM.approvalBanner), above everything;
  // allowed, the plugin makes the grant for its time (the same as Allow agents below).
  const accessBanners = new Map();
  function renderAccess() {
    const box = $("access");
    const pending = state?.accessRequests ?? [];
    for (const [id, b] of accessBanners) if (!pending.some(a => a.approvalId === id)) { b.destroy(); accessBanners.delete(id); }
    for (const a of pending) if (!accessBanners.has(a.approvalId)) accessBanners.set(a.approvalId, PKM.approvalBanner(box, { id: a.approvalId, onDecided: () => setTimeout(refresh, 300) }));
    box.hidden = !pending.length;
  }
  function render() {
    if (!state) return;
    formsBehind = false;
    renderAccess();
    renderList();
    renderEngine();
    const identity = current();
    $("empty").hidden = !!identity;
    $("detail").hidden = !identity;
    if (identity) renderDetail(identity);
    tick();
  }

  function renderList() {
    $("count").textContent = String(state.identities.length);
    $("list").replaceChildren(...state.identities.map(i => {
      const w = windowOf(i);
      const dot = w ? "ok" : i.proxy && i.lastCheck && !i.lastCheck.ok ? "err" : "idle";
      const meta = i.proxy ? (i.lastCheck?.ok ? `${i.lastCheck.country ?? ""} ${i.lastCheck.ip ?? ""}`.trim() : i.proxy.scheme.toUpperCase()) : t("rb.direct");
      const item = el("li", { className: `pkm-tree-item${i.id === selected ? " active" : ""}`, tabIndex: 0, title: i.proxyLabel ?? t("rb.direct") },
        el("span", { className: `pkm-dot ${dot}` }),
        el("span", { className: "pkm-title", textContent: `${i.flag ? i.flag + " " : ""}${i.name}` }),
        i.burn ? el("span", { className: "codicon codicon-flame", title: t("rb.private") }) : el("span"),
        w?.agent?.agent ? el("span", { className: "codicon codicon-robot", title: t("rb.agentActive") }) : el("span", { className: "pkm-meta", textContent: meta }));
      item.onclick = () => { selected = i.id; live = null; draftSites = []; render(); };
      item.onkeydown = e => { if (e.key === "Enter") item.onclick(); };
      return item;
    }));
  }

  function renderEngine() {
    const e = state.engine;
    $("engineText").textContent = e.installed ? t("rb.engine.installed", { version: e.version, size: size(e.onDiskBytes) })
      : e.supported ? t("rb.engine.none") : t("rb.engine.unsupported");
    $("engineRemove").hidden = !e.installed;
    const usesBundled = state.identities.some(i => i.engine !== "system") || !state.identities.length;
    $("engineBanner").hidden = e.installed || !e.supported || !usesBundled;
    $("engineInfo").textContent = t("rb.engine.info", { name: e.name, version: e.version, download: size(e.downloadBytes), disk: size(e.diskBytes) });
    $("engineDownloadText").textContent = t("rb.engine.download", { size: size(e.downloadBytes) });
    const busy = e.download && ["downloading", "verifying", "unpacking"].includes(e.download.phase);
    $("engineDownload").disabled = !!busy;
    $("engineProgress").hidden = !busy;
    if (busy) {
      $("engineBar").style.width = `${Math.round(100 * e.download.received / Math.max(1, e.download.total))}%`;
      $("engineInfo").textContent = t(`rb.engine.phase.${e.download.phase}`, { done: size(e.download.received), total: size(e.download.total) });
    } else if (e.download?.phase === "failed") $("engineInfo").textContent = t("rb.engine.failed", { error: e.download.error ?? "" });
    // While browsing, the page gets the room (the note about a machine without a desktop stays in the other parts).
    $("noDisplay").hidden = state.display || (part === "live" && !!windowOf(current()));
    if (!state.display && !peersLoaded) {
      peersLoaded = true;
      call("portal.targets").then(r => $("peers").replaceChildren(...(r.peers.length ? r.peers.map(p => {
        const b = el("button", { type: "button", className: "pkm-btn", onclick: () => call("portal.open", { node: p.node }).then(() => PKM.toast(t("rb.portal.opened", { name: p.alias })), fail) },
          el("span", { className: "codicon codicon-remote" }), el("span", { textContent: t("rb.portal.open", { name: p.alias }) }));
        return b;
      }) : [el("span", { className: "pkm-muted", textContent: t("rb.portal.none") })])), fail);
    }
  }

  function renderDetail(i) {
    const w = windowOf(i);
    $("flag").textContent = i.flag;
    $("name").textContent = i.name;
    $("state").textContent = w ? t("rb.state.open") : t("rb.state.closed");
    $("state").className = `pkm-chip ${w ? "ok" : ""}`;
    $("launch").hidden = !!w;
    $("close").hidden = $("mute").hidden = !w;
    if (w) {
      $("mute").querySelector(".codicon").className = `codicon codicon-${w.muted ? "unmute" : "mute"}`;
      $("mute").title = t(w.muted ? "rb.unmute" : "rb.mute");
    }
    $("launch").disabled = i.engine !== "system" && !state.engine.installed;
    $("launch").title = $("launch").disabled ? t("rb.engine.missing") : "";
    // Without a desktop the window can only be shown inside PKM.
    if (!state.display) $("inView").checked = true;
    $("inView").disabled = !state.display;
    $("inViewLabel").hidden = !!w;
    for (const s of document.querySelectorAll(".rb-part")) s.hidden = s.dataset.part !== part;
    renderOverview(i, w);
    renderLive(i, w);
    renderLocation(i);
    renderAudio(i);
    renderAgents(i, w);
    renderInspector();
  }

  function renderOverview(i, w) {
    const fact = (label, value) => el("div", {}, el("dt", { textContent: label }), el("dd", { textContent: value }));
    $("facts").replaceChildren(
      fact(t("rb.fact.country"), i.emulation.country ? `${i.flag} ${countryName(i.emulation.country)}` : t("rb.country.none")),
      fact(t("rb.fact.proxy"), i.proxyLabel ?? t("rb.direct")),
      fact(t("rb.fact.exit"), i.lastCheck ? (i.lastCheck.ok ? `${i.lastCheck.ip} · ${i.lastCheck.country ?? "?"}` : t("rb.proxy.failed", { error: i.lastCheck.error ?? "" })) : t("rb.fact.unchecked")),
      fact(t("rb.fact.timezone"), i.emulation.timezone ?? t("rb.fact.machine")),
      fact(t("rb.fact.language"), (i.emulation.languages ?? [i.emulation.locale]).filter(Boolean).join(", ") || t("rb.fact.machine")),
      fact(t("rb.fact.engine"), i.engine === "system" ? (i.systemBrowser || t("rb.engine.system")) : `${state.engine.name} ${state.engine.version}`),
      fact(t("rb.fact.kind"), i.burn ? t("rb.private") : t("rb.persistent")),
      fact(t("rb.fact.created"), when(i.createdAt)));
    const checks = live?.id === i.id ? live.checks : i.checks;
    $("checks").replaceChildren(...checks.map(c => el("li", {},
      el("span", { className: `pkm-dot ${c.status === "ok" ? "ok" : c.status === "warn" ? "warn" : "idle"}` }),
      el("span", { className: "pkm-title", textContent: t(`rb.check.${c.id}`) }),
      el("span", { className: "pkm-meta", textContent: c.note ? t(`rb.note.${c.note}`) : c.id === "webrtc" ? t({ disable_non_proxied_udp: "rb.webrtc.proxied", default_public_interface_only: "rb.webrtc.public" }[c.detail] ?? "rb.webrtc.default") : c.detail ?? "" }))),
      ...(live?.id === i.id && live.live ? [el("li", {}, el("span", { className: "codicon codicon-eye" }),
        el("span", { className: "pkm-title", textContent: t("rb.checks.seen") }),
        el("span", { className: "pkm-meta", textContent: `${live.live.timezone} · ${live.live.locale} · ${live.live.languages.join(",")}${live.live.geolocation?.latitude !== undefined ? ` · ${live.live.geolocation.latitude.toFixed(3)}, ${live.live.geolocation.longitude.toFixed(3)}` : ""}` }))] : []));
    $("recheck").disabled = !w;
    $("tabsHead").hidden = !w;
    // The session list: each tab with a small screenshot (fetched while the overview shows), its state, watch, resume.
    const shot = w && sessions.identity === i.id ? sessions.list.find(x => x.windowId === w.windowId) : null;
    $("tabs").replaceChildren(...(w?.tabs ?? []).map(tab => {
      const thumb = shot?.tabs.find(x => x.targetId === tab.targetId)?.thumbnail;
      return el("li", { className: "rb-line" },
        thumb ? el("img", { className: "rb-thumb", src: thumb, alt: "" }) : el("span", { className: `codicon codicon-${tab.handoff ? "person" : "browser"}` }),
        el("span", { className: "pkm-title rb-grow", textContent: tab.title || tab.url, title: tab.url }),
        tab.handoff ? el("span", { className: "pkm-chip warn", textContent: t("rb.handoff", { kind: t(`rb.handoff.${tab.handoff.kind}`) }) }) : el("span"),
        icon("eye", t("rb.live.watch"), () => { view.tab = tab.targetId; view.seq = undefined; call("view.tab", { window: w.windowId, action: "activate", targetId: tab.targetId }).catch(() => {}); showPart("live"); }),
        tab.handoff ? icon("debug-continue", t("rb.resume"), () => call("handoff.resume", { window: w.windowId, tab: tab.targetId }).then(refresh, fail)) : el("span"));
    }));
    const log = shot?.log ?? [];
    $("windowLogHead").hidden = !w || !log.length;
    $("windowLog").replaceChildren(...log.slice(0, 12).map(auditLine));
  }

  function renderLocation(i) {
    if (document.activeElement?.closest?.('[data-part="location"]')) { formsBehind = true; return; }
    const e = i.emulation;
    $("proxyUrl").value = i.proxyLabel ?? "";
    $("proxyPassword").value = "";
    $("proxyPassword").placeholder = i.proxy?.hasPassword ? t("rb.proxy.passwordSet") : t("rb.proxy.password");
    $("proxyResult").textContent = i.lastCheck ? (i.lastCheck.ok ? t("rb.proxy.ok", { ip: i.lastCheck.ip, country: i.lastCheck.country ?? "?", ms: i.lastCheck.latencyMs ?? 0 }) : t("rb.proxy.failed", { error: i.lastCheck.error ?? "" })) : "";
    $("proxyCheck").disabled = $("proxyClear").disabled = !i.proxy;
    countryOptions($("country"), e.country ?? "");
    $("locale").value = e.locale ?? "";
    $("languages").value = (e.languages ?? []).join(", ");
    $("timezone").value = e.timezone ?? "";
    const c = state.countries.find(x => x.code === e.country);
    $("zones").replaceChildren(...(c?.timezones ?? []).map(z => el("option", { value: z })));
    $("lat").value = e.geolocation?.latitude ?? "";
    $("lon").value = e.geolocation?.longitude ?? "";
    $("lat").placeholder = t("rb.latitude");
    $("ua").value = e.userAgent ?? "";
    $("uaPlatform").replaceChildren(option("", t("rb.auto"), e.uaPlatform ?? ""), ...["Windows", "macOS", "Linux", "Android"].map(p => option(p, p, e.uaPlatform)));
    $("webrtc").replaceChildren(option("", t("rb.auto"), e.webrtc ?? ""), option("disable_non_proxied_udp", t("rb.webrtc.proxied"), e.webrtc),
      option("default_public_interface_only", t("rb.webrtc.public"), e.webrtc), option("default", t("rb.webrtc.default"), e.webrtc));
  }

  function renderAudio(i) {
    if (document.activeElement?.closest?.('[data-part="audio"]')) { formsBehind = true; return; }
    const a = i.audio;
    $("muteStart").checked = a.mute;
    $("outDevice").value = a.outputDevice ?? "";
    $("inDevice").value = a.inputDevice ?? "";
    permissionOptions($("micDefault"), a.microphone);
    permissionOptions($("camDefault"), a.camera);
    permissionOptions($("siteMic"), "allow");
    permissionOptions($("siteCam"), "ask");
    if (!draftSites.length || draftSites.id !== i.id) { draftSites = a.sites.map(s => ({ ...s })); draftSites.id = i.id; }
    renderSites();
  }
  function renderSites() {
    $("sites").replaceChildren(...draftSites.map((s, n) => el("li", { className: "rb-line" },
      el("span", { className: "pkm-title rb-grow", textContent: s.origin }),
      el("span", { className: "pkm-meta", textContent: t("rb.audio.siteLine", { mic: t(`rb.perm.${s.microphone ?? "ask"}`), camera: t(`rb.perm.${s.camera ?? "ask"}`) }) }),
      icon("close", t("rb.remove"), () => { draftSites.splice(n, 1); renderSites(); }))));
  }

  function renderAgents(i, w) {
    $("minutes").replaceChildren(...[15, 60, 240].map(m => option(String(m), t("rb.minutes", { n: m }), "60")));
    const mine = state.grants.filter(g => g.identityId === i.id);
    $("grants").replaceChildren(...mine.map(g => el("li", { className: "rb-line" },
      el("span", { className: "codicon codicon-robot" }),
      el("span", { className: "pkm-title rb-grow", textContent: [...g.kinds.map(k => t(`rb.kind.${k}`)), ...(g.sites === "any" ? [t("rb.sites.any")] : [])].join(" · ") }),
      el("span", { className: "pkm-meta", textContent: t("rb.until", { time: new Date(g.expiresAt).toLocaleTimeString(document.documentElement.lang || undefined) }) }),
      icon("lock", t("rb.revoke"), () => call("grants.revoke", { id: g.id }).then(refresh, fail)))),
      ...(mine.length ? [] : [el("li", { className: "pkm-muted", textContent: t("rb.noGrants") })]));
    const recordings = state.recordings.filter(r => r.identityId === i.id);
    $("recCount").textContent = String(recordings.length);
    $("recordings").replaceChildren(...recordings.map(r => el("li", { className: "rb-line" },
      el("span", { className: "codicon codicon-record" }),
      el("span", { className: "pkm-title rb-grow", textContent: r.url, title: r.url }),
      el("span", { className: "pkm-meta", textContent: `${when(r.startedAt)} · ${size(r.bytes)} · ${r.format}` }),
      icon("trash", t("rb.remove"), () => call("recordings.delete", { id: r.id }).then(refresh, fail)))),
      ...(recordings.length ? [] : [el("li", { className: "pkm-muted", textContent: t("rb.noRecordings") })]));
    $("audit").replaceChildren(...audit.filter(a => a.identity === i.id || !a.identity).slice(0, 30).map(auditLine));
    $("grantSites").replaceChildren(option("ask", t("rb.sites.ask"), $("grantSites").value || "ask"), option("any", t("rb.sites.any"), $("grantSites").value));
    $("sitesCount").textContent = String(i.agentSites?.length ?? 0);
    $("agentSites").replaceChildren(...(i.agentSites ?? []).map(site => el("li", { className: "rb-line" },
      el("span", { className: "codicon codicon-globe" }), el("span", { className: "pkm-title rb-grow", textContent: site }),
      icon("close", t("rb.remove"), () => call("sites.remove", { identityId: i.id, site }).then(refresh, fail)))),
      ...(i.agentSites?.length ? [] : [el("li", { className: "pkm-muted", textContent: t("rb.sites.none") })]));
    void w;
  }

  function auditLine(a) {
    return el("li", { className: "rb-line" },
      el("span", { className: `pkm-dot ${/ok|done|completed|approved/.test(a.outcome) ? "ok" : /ACCESS|denied|failed/.test(a.outcome) ? "err" : "warn"}` }),
      el("span", { className: "pkm-title rb-grow", textContent: `${a.op} · ${a.actor}${a.detail?.site ? ` · ${a.detail.site}` : ""}` }),
      el("span", { className: "pkm-meta", textContent: `${new Date(a.at).toLocaleTimeString(document.documentElement.lang || undefined)} · ${a.outcome}` }));
  }

  async function loadSessions(identity) {
    sessions.at = Date.now();
    try {
      const { sessions: list } = await call("sessions", { identity });
      const changed = JSON.stringify([sessions.identity, sessions.list]) !== JSON.stringify([identity, list]);
      sessions = { at: Date.now(), identity, list };
      if (changed) render();
    } catch { /* the next refresh tries again */ }
  }

  // ---- Browse: tabs, address row, bookmarks bar, the page, and the inspector beside it ----
  const prefs = (() => { try { return JSON.parse(localStorage.getItem("pkm.realbrowser.prefs") || "{}"); } catch { return {}; } })();
  const savePrefs = () => { try { localStorage.setItem("pkm.realbrowser.prefs", JSON.stringify(prefs)); } catch { /* a sandboxed frame may have no storage */ } };
  prefs.fit ??= {};
  let vp = null, strip = null, bar = null, star = null;
  let marks = null;
  const liveWindow = () => state?.windows.find(w => w.windowId === view.window) ?? null;
  /** How the user arranged the view, kept by the plugin (this frame has no storage): the Inspector is closed until opened. */
  let layout = null;
  /** The user's own windows shown here on request, until they close or the user has seen enough. */
  const mirrored = new Set();
  /** A window without a screen is shown here; the user's own window is not: it would be a slow copy of what they have. */
  const looksHere = w => !!w && (w.headless || mirrored.has(w.windowId));
  const watching = () => part === "live" && !document.hidden && looksHere(liveWindow());
  const fitOn = w => !!w?.headless && (prefs.fit[w.identityId] ?? true);
  const plainAddress = url => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.host + (u.pathname === "/" ? "" : u.pathname) : url.slice(0, 200); } catch { return ""; } };

  function renderLive(i, w) {
    const here = looksHere(w), browsing = part === "live" && !!w;
    $("liveEmpty").hidden = !!w;
    $("liveBody").hidden = !here;
    $("ownWindow").hidden = !w || here;
    $("main").classList.toggle("rb-fill", browsing);
    document.body.classList.toggle("rb-full", browsing && here && !!prefs.full);
    if (view.streaming && view.streaming !== w?.windowId) stopLive();
    const handed = here ? null : w?.tabs.find(x => x.handoff);
    if (!here) showHandoff(handed?.handoff, handed?.targetId);
    if (!w) { view.window = null; return; }
    if (view.window !== w.windowId) {
      Object.assign(view, { window: w.windowId, seq: undefined, tabs: w.tabs, tab: w.tabs.find(x => x.active)?.targetId ?? w.tabs[0]?.targetId ?? null, fitSent: null, closed: 0 });
      vp.clear();
    }
    if (!here) { stopLive(); return; }
    $("fullExit").hidden = !prefs.full;
    $("fitToggle").hidden = !w.headless;
    $("ownBack").hidden = w.headless;
    $("fitToggle").setAttribute("aria-pressed", String(fitOn(w)));
    $("marksToggle").setAttribute("aria-pressed", String(marks?.showBar !== false));
    arrangeInspector();
    renderTabs();
    renderMarks();
    if (watching()) startLive(); else stopLive();
  }

  // The user's own window: what it shows, in words.
  async function ownWindow(w) {
    const r = await call("window.current", { window: w.windowId }).catch(() => null);
    if (!r || windowOf(current())?.windowId !== w.windowId) return;
    const address = plainAddress(r.url), title = r.title && r.title !== r.url ? r.title : address || t("bc.tab.blank");
    setText($("ownTitle"), title);
    setText($("ownAddress"), address === title ? "" : address);
  }
  const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

  function showHandoff(handoff, tab) {
    $("liveHandoff").hidden = !handoff;
    view.handoffTab = tab;
    if (handoff) setText($("liveHandoffText"), t("rb.handoff", { kind: t(`rb.handoff.${handoff.kind}`) }));
  }

  // The Inspector beside the page. The kit's divider button opens and closes the panel; every other way presses it, so
  // its arrow, the panel and what is remembered cannot differ.
  const split = $("liveSplit"), dividerButton = split.querySelector(":scope > .pkm-divider > button");
  function arrangeInspector() {
    if (split.classList.contains("collapsed") === layout.inspector) dividerButton.click();
    if (layout.inspectorWidth) split.style.setProperty("--rb-side", `${layout.inspectorWidth}px`);
    $("inspectToggle").setAttribute("aria-pressed", String(layout.inspector));
  }
  function setInspector(open) {
    if (!layout || layout.inspector === open) return;
    layout.inspector = open;
    arrangeInspector();
    renderInspector();
    if (!open && (document.activeElement === document.body || split.querySelector(":scope > .pkm-side, :scope > .pkm-divider:focus-within")?.contains(document.activeElement))) $(prefs.full ? "fullExit" : "inspectToggle").focus();
    call("layout.set", { inspector: open }).catch(() => {});
  }
  function wireInspectorPanel() {
    const divider = dividerButton.parentElement;
    $("inspectToggle").onclick = () => setInspector(!layout.inspector);
    $("inspectClose").onclick = () => { setInspector(false); $(prefs.full ? "fullExit" : "inspectToggle").focus(); };
    // On the divider, so it runs after the kit's own handler on the button (which draws a new arrow: the target is gone).
    divider.addEventListener("click", e => { if (e.composedPath().includes(dividerButton)) setInspector(!split.classList.contains("collapsed")); });
    // Dragging: at most a third of the pane, and remembered (the kit's own drag knows neither).
    divider.addEventListener("pointerdown", e => {
      if (dividerButton.contains(e.target) || split.classList.contains("overlay")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const from = $("inspectorSide").offsetWidth, start = e.clientX, sign = document.documentElement.dir === "rtl" ? 1 : -1;
      const move = m => {
        layout.inspectorWidth = Math.round(Math.max(240, Math.min(split.clientWidth / 3, from + sign * (m.clientX - start))));
        split.style.setProperty("--rb-side", `${layout.inspectorWidth}px`);
      };
      const end = () => {
        divider.removeEventListener("pointermove", move);
        divider.removeEventListener("pointerup", end);
        divider.removeEventListener("pointercancel", end);
        if (layout.inspectorWidth) call("layout.set", { inspectorWidth: layout.inspectorWidth }).catch(() => {});
      };
      divider.setPointerCapture(e.pointerId);
      divider.addEventListener("pointermove", move);
      divider.addEventListener("pointerup", end);
      divider.addEventListener("pointercancel", end);
    }, true);
    // In a narrow pane it floats over the page: Escape closes it (a menu, a dialog or a search text goes first).
    document.addEventListener("keydown", e => {
      if (e.key !== "Escape" || e.defaultPrevented || !layout?.inspector || !split.classList.contains("overlay") || !split.clientWidth) return;
      if (!$("dialog").hidden || document.querySelector(".pkm-menu, .pkm-dialog:not([hidden])") || (e.target.matches?.("#inBody input") && e.target.value)) return;
      e.preventDefault();
      setInspector(false);
    });
    new ResizeObserver(() => split.classList.toggle("overlay", split.clientWidth > 0 && split.clientWidth < 840)).observe(split);
  }

  let stripText = "";
  function renderTabs() {
    const w = liveWindow();
    const items = (view.tabs ?? []).map(x => ({ id: x.targetId, title: x.title, url: x.url, favicon: x.favicon, loading: x.loading, audible: x.audible, muted: !!w?.muted,
      agent: x.agent ? { ...x.agent, actor: actorName(x.agent.actor) } : null, active: x.targetId === view.tab }));
    const text = JSON.stringify([items, document.documentElement.lang]);
    if (text !== stripText) { stripText = text; strip.set(items); }
    const tab = (view.tabs ?? []).find(x => x.targetId === view.tab);
    const address = tab?.url && tab.url !== "about:blank" ? tab.url : "";
    if (document.activeElement !== $("liveUrl") && $("liveUrl").value !== address) $("liveUrl").value = address;
    star.set(!!tab && bookmarksOf(tab.url).length > 0);
    const agent = tab?.agent;
    setText($("liveStatus"), agent?.busy ? t("rb.live.agentDriving", { actor: actorName(agent.actor) }) : w?.agent?.agent ? t("rb.live.agent") : "");
  }
  const actorName = a => String(a ?? "").replace(/^agent:|^mcp:|^plugin:/, "") || t("rb.who.agent");

  async function sendFit(force) {
    const w = liveWindow();
    if (!w?.headless || !vp || !watching()) return;
    const size = vp.size();
    if (!fitOn(w)) { if (view.fitSent !== "off") { view.fitSent = "off"; await call("view.fit", { window: w.windowId, fit: false }).catch(() => {}); } return; }
    if (size.width < 50 || size.height < 50) return;
    const f = view.fitSent;
    if (!force && f && f !== "off" && f.width === size.width && f.height === size.height && f.dpr === size.dpr) return;
    view.fitSent = { ...size };
    await call("view.fit", { window: w.windowId, width: size.width, height: size.height, dpr: size.dpr }).catch(() => {});
  }

  async function startLive() {
    if (view.running) return;
    view.running = true;
    try {
      while (watching()) {
        await sendFit();
        if (!watching()) break;
        const size = vp.size(), scale = Math.min(size.dpr || 1, 2);
        view.streaming = view.window;
        let r;
        try { r = await call("view.frame", { window: view.window, since: view.seq, waitMs: 1500, scale, maxWidth: Math.round(Math.max(320, size.width) * scale), maxHeight: Math.round(Math.max(200, size.height) * scale) }); }
        catch (error) { $("liveStatus").textContent = t("rb.live.failed", { error: error?.message ?? String(error) }); await new Promise(res => setTimeout(res, 1500)); continue; }
        if (r.window !== view.window || !watching()) continue;
        // The user just picked another tab: frames of the one before may still be on their way.
        if (view.pending && Date.now() < view.pending.until && r.tab !== view.pending.id) continue;
        view.pending = null;
        if (r.tab !== view.tab) { view.tab = r.tab; view.seq = undefined; }
        view.tabs = r.tabs ?? view.tabs;
        view.closed = r.closed ?? 0;
        renderTabs();
        showHandoff(r.handoff, r.tab);
        if (r.frame && r.frame.seq !== view.seq) {
          view.seq = r.frame.seq;
          // The next picture is asked for when this one is on screen: one that arrives during decoding would replace it unseen.
          if (await vp.setFrame({ data: r.frame.data, mime: r.frame.mime }, r.frame.viewport)) await Promise.race([new Promise(requestAnimationFrame), new Promise(res => setTimeout(res, 200))]);
        }
      }
    } finally { view.running = false; if (!watching()) stopLive(); }
  }
  /** Nobody looks any more: the browser makes no pictures, and its pages have their own size again. */
  function stopLive() {
    const id = view.streaming;
    if (!id) return;
    view.streaming = null;
    view.seq = undefined;
    view.fitSent = null;
    call("view.stop", { window: id }).catch(() => {});
  }

  let queue = [], flushing = false;
  function send(events) {
    for (const e of events) {
      // What waits is brought up to date instead of growing: one position, one wheel turn.
      const last = queue.at(-1);
      if (e.type === "mouse" && last?.type === "mouse" && e.action === last.action && e.modifiers === last.modifiers && (e.action === "wheel" || (e.action === "move" && e.buttons === last.buttons)))
        queue[queue.length - 1] = e.action === "wheel" ? { ...e, dx: last.dx + e.dx, dy: last.dy + e.dy } : e;
      else queue.push(e);
    }
    if (flushing || !view.window) return;
    flushing = true;
    (async () => {
      while (queue.length) {
        const batch = queue.splice(0, 50);
        // A tab that just closed takes its last keys with it; nothing to tell the user.
        await call("view.input", { window: view.window, tab: view.tab, events: batch }).catch(error => { if (!/^no tab /.test(error?.message ?? "")) fail(error); });
      }
      flushing = false;
    })();
  }

  const choose = id => { view.tab = id; view.seq = undefined; view.pending = { id, until: Date.now() + 3000 }; };
  const tabCall = (action, args = {}) => call("view.tab", { window: view.window, action, ...args }).then(r => {
    if (r.tabs) view.tabs = r.tabs;
    if (r.targetId) choose(r.targetId);
    else if (r.tabs && !r.tabs.some(x => x.targetId === view.tab)) { const a = r.tabs.find(x => x.active) ?? r.tabs[0]; if (a) choose(a.targetId); }
    renderTabs();
    return r;
  }, fail);
  const nav = args => call("view.navigate", { window: view.window, tab: view.tab, ...args }).then(() => { view.seq = undefined; }, fail);
  function selectTab(n) {
    const tabs = view.tabs ?? [];
    const target = n === "last" ? tabs.at(-1) : typeof n === "number" ? tabs[n] : null;
    if (target) { choose(target.targetId); renderTabs(); tabCall("activate", { targetId: target.targetId }); }
  }
  const step = d => { const tabs = view.tabs ?? []; const i = tabs.findIndex(x => x.targetId === view.tab); if (tabs.length) selectTab((i + d + tabs.length) % tabs.length); };

  function wireLive() {
    vp = BrowserChrome.viewport($("liveView"), {
      label: t("rb.live.screen"),
      onInput: send,
      onResize: () => sendFit(),
      onCopy: () => call("view.selection", { window: view.window, tab: view.tab }).then(r => r.text && PKM.copy(r.text, { toast: false, manual: false }), () => {}),
    });
    vp.setInteractive(true);
    strip = BrowserChrome.tabStrip($("liveTabs"), {
      t,
      onActivate: id => { if (id === view.tab) return vp.focus(); choose(id); renderTabs(); tabCall("activate", { targetId: id }); },
      onClose: id => tabCall("close", { targetId: id }),
      onNew: () => tabCall("new").then(() => $("liveUrl").focus()),
      onMove: (id, index) => {
        const list = (view.tabs ?? []).filter(x => x.targetId !== id), moved = view.tabs.find(x => x.targetId === id);
        list.splice(index, 0, moved);
        view.tabs = list;
        renderTabs();
        tabCall("move", { targetId: id, index });
      },
      onRestore: () => tabCall("restore"),
      canRestore: () => view.closed > 0,
      onDuplicate: id => tabCall("duplicate", { targetId: id }),
      onCloseOthers: async id => { for (const x of [...(view.tabs ?? [])]) if (x.targetId !== id) await tabCall("close", { targetId: x.targetId }); },
    });
    bar = BrowserChrome.bookmarksBar($("marks"), {
      t,
      onOpen: (b, { newTab }) => openBookmark(b.url, newTab),
      onEdit: b => editBookmark(b),
      onDelete: b => call("bookmarks.remove", { id: selected, bookmark: b.id }).then(setMarks, fail),
      onMove: (id, parentId, index) => call("bookmarks.move", { id: selected, bookmark: id, parentId: parentId ?? "bar", index }).then(setMarks, fail),
      onAddFolder: parentId => addFolder(parentId),
      onManage: () => manageBookmarks(),
    });
    star = BrowserChrome.starButton($("star"), { t });
    $("star").onclick = () => bookmarkPage();
    BrowserChrome.shortcuts($("liveBody"), {
      newTab: () => tabCall("new").then(() => $("liveUrl").focus()),
      closeTab: () => view.tab && tabCall("close", { targetId: view.tab }),
      nextTab: () => step(1), prevTab: () => step(-1), selectTab,
      restoreTab: () => tabCall("restore"),
      bookmark: () => bookmarkPage(),
      toggleBookmarks: () => toggleBar(),
      focusAddress: () => { $("liveUrl").focus(); $("liveUrl").select(); },
      back: () => nav({ action: "back" }), forward: () => nav({ action: "forward" }), reload: () => nav({ action: "reload" }),
    });
    $("liveBack").onclick = () => nav({ action: "back" });
    $("liveForward").onclick = () => nav({ action: "forward" });
    $("liveReload").onclick = () => nav({ action: "reload" });
    $("liveUrl").onkeydown = e => {
      if (e.key === "Enter" && $("liveUrl").value.trim()) { e.preventDefault(); nav({ url: $("liveUrl").value.trim() }); vp.focus(); }
      else if (e.key === "Escape") { e.preventDefault(); renderTabs(); vp.focus(); }
    };
    $("liveUrl").onfocus = () => $("liveUrl").select();
    $("liveResume").onclick = () => call("handoff.resume", { window: view.window, tab: view.handoffTab ?? view.tab }).then(refresh, fail);
    $("marksToggle").onclick = () => toggleBar();
    $("marksManage").onclick = () => manageBookmarks();
    $("fitToggle").onclick = () => { const w = liveWindow(); if (!w) return; prefs.fit[w.identityId] = !fitOn(w); savePrefs(); view.fitSent = null; render(); sendFit(true); };
    $("ownFront").onclick = () => call("window.front", { window: view.window }).catch(fail);
    $("ownHere").onclick = () => { mirrored.add(view.window); render(); };
    $("ownBack").onclick = () => { mirrored.delete(view.window); render(); };
    $("fullEnter").onclick = () => { prefs.full = true; savePrefs(); render(); vp.focus(); };
    $("fullExit").onclick = () => { prefs.full = false; savePrefs(); render(); };
    wireInspectorPanel();
    document.addEventListener("visibilitychange", () => { if (document.hidden) stopLive(); else render(); recordNetwork(); });
  }

  // ---- bookmarks ----
  const setMarks = r => { marks = r; renderMarks(); renderTabs(); if (inspect.manager) inspect.manager(); };
  const loadMarks = () => call("bookmarks.get", { id: selected }).then(setMarks, () => {});
  function barItems() {
    if (!marks) return [];
    const common = [...marks.shared.bar, ...marks.shared.other];
    return [...marks.bar, ...(common.length ? [{ id: "shared", title: t("rb.marks.shared"), children: marks.shared.bar.concat(marks.shared.other) }] : [])];
  }
  function renderMarks() {
    if (!bar) return;
    if (marks?.identityId !== selected) { $("marks").hidden = true; if (selected) loadMarks(); return; }
    $("marks").hidden = marks.showBar === false;
    bar.set(barItems());
  }
  function bookmarksOf(url) {
    if (!marks || !url) return [];
    const out = [];
    const walk = (list, shared) => { for (const b of list) { if (b.url === url) out.push({ ...b, shared }); if (b.children) walk(b.children, shared); } };
    walk(marks.bar, false); walk(marks.other, false); walk(marks.shared.bar, true); walk(marks.shared.other, true);
    return out;
  }
  function folders() {
    const out = [{ id: "bar", label: t("rb.marks.bar") }, { id: "other", label: t("rb.marks.other") }, { id: "shared", label: t("rb.marks.shared") }];
    const walk = (list, prefix) => { for (const b of list) if (b.children) { out.push({ id: b.id, label: `${prefix} › ${b.title}` }); walk(b.children, `${prefix} › ${b.title}`); } };
    walk(marks.bar, t("rb.marks.bar")); walk(marks.other, t("rb.marks.other")); walk(marks.shared.bar, t("rb.marks.shared"));
    return out;
  }
  function toggleBar() {
    if (!marks) return;
    call("identities.update", { id: selected, bookmarksBar: marks.showBar === false }).then(() => loadMarks(), fail);
  }
  async function openBookmark(url, newTab) {
    if (!view.window) return PKM.toast(t("rb.marks.launchFirst"), { icon: "info" });
    if (newTab) await tabCall("new", { url });
    else await nav({ url });
    vp.focus();
  }
  async function bookmarkPage() {
    const tab = (view.tabs ?? []).find(x => x.targetId === view.tab);
    if (!tab || !/^https?:/.test(tab.url)) return PKM.toast(t("rb.marks.noPage"), { icon: "info" });
    const known = bookmarksOf(tab.url)[0];
    if (known) return editBookmark(known);
    const r = await call("bookmarks.add", { id: selected, parentId: "bar", title: tab.title || tab.url, url: tab.url }).catch(fail);
    if (!r) return;
    setMarks(r);
    PKM.toast(t("rb.marks.added"));
    editBookmark(r.bookmark);
  }
  async function editBookmark(b) {
    const name = el("input", { className: "pkm-input", value: b.title ?? "" });
    const url = el("input", { className: "pkm-input", value: b.url ?? "" });
    const where = el("select", { className: "pkm-select" }, option("", t("rb.marks.keepFolder"), ""), ...folders().filter(f => f.id !== b.id).map(f => option(f.id, f.label, "")));
    const body = [field(t("rb.marks.name"), name), ...(b.children ? [] : [field(t("rb.marks.url"), url)]), field(t("rb.marks.folder"), where)];
    const remove = el("button", { type: "button", className: "pkm-btn danger", textContent: t("rb.marks.remove") });
    let removed = false;
    remove.onclick = () => { removed = true; $("dialogOk").click(); };
    body.push(el("div", { className: "pkm-toolbar" }, remove));
    const ok = await ask({ title: t(b.children ? "rb.marks.editFolder" : "rb.marks.edit"), ok: t("rb.save"), body });
    if (!ok) return;
    if (removed) return call("bookmarks.remove", { id: selected, bookmark: b.id }).then(setMarks, fail);
    try {
      setMarks(await call("bookmarks.update", { id: selected, bookmark: b.id, title: name.value, ...(b.children ? {} : { url: url.value }) }));
      if (where.value) setMarks(await call("bookmarks.move", { id: selected, bookmark: b.id, parentId: where.value, index: -1 }));
    } catch (error) { fail(error); }
  }
  async function addFolder(parentId) {
    const name = await PKM.prompt({ title: t("bc.mark.addFolder"), message: t("rb.marks.folderName"), value: t("bc.mark.folder"), ok: t("rb.create") });
    if (name) call("bookmarks.add", { id: selected, parentId: parentId ?? "bar", folder: true, title: name }).then(setMarks, fail);
  }

  /** The bookmark manager: search, edit, delete, folders; import and export (HTML, or Chrome / Edge on this computer). */
  async function manageBookmarks() {
    await loadMarks();
    const q = el("input", { className: "pkm-input", type: "search", placeholder: t("rb.marks.search") });
    q.setAttribute("aria-label", t("rb.marks.search"));
    const listEl = el("ul", { className: "pkm-list" });
    const showBar = el("input", { type: "checkbox", checked: marks.showBar !== false });
    const paint = () => {
      const needle = q.value.trim().toLowerCase();
      const rows = [];
      const walk = (list, depth, root) => { for (const b of list) {
        const hit = !needle || `${b.title} ${b.url ?? ""}`.toLowerCase().includes(needle);
        if (hit || b.children) {
          const li = el("li", { className: "rb-line rb-tree-pad" },
            el("span", { className: `codicon codicon-${b.children ? "folder" : "globe"}` }),
            el("span", { className: "pkm-title rb-grow rb-cell", textContent: b.title, title: b.url ?? b.title }),
            b.url ? el("span", { className: "pkm-meta rb-cell", textContent: b.url }) : null,
            el("span", { className: "pkm-row-actions" },
              b.url ? icon("link-external", t("bc.mark.openNewTab"), () => openBookmark(b.url, true)) : null,
              icon("edit", t("bc.mark.edit"), () => editBookmark(b)),
              icon("trash", t("bc.mark.delete"), () => call("bookmarks.remove", { id: selected, bookmark: b.id }).then(setMarks, fail), "danger")));
          li.style.setProperty("--d", String(depth));
          if (hit || !needle) rows.push(li);
        }
        if (b.children) walk(b.children, depth + 1, root);
      } };
      const head = label => el("li", { className: "pkm-meta", textContent: label });
      rows.push(head(t("rb.marks.bar"))); walk(marks.bar, 1);
      rows.push(head(t("rb.marks.other"))); walk(marks.other, 1);
      rows.push(head(t("rb.marks.shared"))); walk([...marks.shared.bar, ...marks.shared.other], 1);
      listEl.replaceChildren(...rows);
    };
    inspect.manager = paint;
    q.oninput = paint;
    showBar.onchange = () => call("identities.update", { id: selected, bookmarksBar: showBar.checked }).then(loadMarks, fail);
    const btn = (iconName, label, run) => el("button", { type: "button", className: "pkm-btn", onclick: run }, el("span", { className: `codicon codicon-${iconName}` }), el("span", { textContent: label }));
    const tools = el("div", { className: "rb-in-bar" },
      btn("new-folder", t("bc.mark.addFolder"), () => addFolder("bar")),
      btn("cloud-upload", t("rb.marks.importHtml"), () => $("marksFile").click()),
      btn("export", t("rb.marks.exportHtml"), () => exportBookmarks()),
      btn("browser", t("rb.marks.importBrowser"), () => importFromBrowser()),
      el("label", { className: "pkm-check" }, showBar, el("span", { textContent: t("rb.marks.showBar") })));
    $("dialogBox").classList.add("wide");
    $("dialogCancel").hidden = true;
    paint();
    await ask({ title: t("rb.marks.manage"), ok: t("rb.done"), body: [tools, q, listEl] });
    $("dialogBox").classList.remove("wide");
    $("dialogCancel").hidden = false;
    inspect.manager = null;
  }
  async function exportBookmarks() {
    const scope = el("select", { className: "pkm-select" }, option("identity", t("rb.marks.scopeIdentity"), "identity"), option("shared", t("rb.marks.shared"), "identity"));
    if (!await ask({ title: t("rb.marks.exportHtml"), text: t("rb.marks.exportConfirm"), ok: t("rb.export"), body: [field(t("rb.marks.scope"), scope)] })) return;
    const r = await call("bookmarks.export", { id: selected, scope: scope.value }).catch(fail);
    if (r) { download(r.text, `${current().name.replace(/[^\w.-]+/g, "_")}-bookmarks.html`, "text/html"); PKM.toast(t("rb.marks.exported", { n: r.count })); }
  }
  async function importHtml(text) {
    const preview = await call("bookmarks.import", { id: selected, html: text, dryRun: true }).catch(fail);
    if (!preview) return;
    const target = el("select", { className: "pkm-select" }, option("identity", t("rb.marks.scopeIdentity"), "identity"), option("shared", t("rb.marks.shared"), "identity"));
    if (!await ask({ title: t("rb.marks.importHtml"), text: t("rb.marks.importConfirm", { n: preview.count, skipped: preview.skipped }), ok: t("rb.import"), body: [field(t("rb.marks.into"), target)] })) return;
    const r = await call("bookmarks.import", { id: selected, html: text, target: target.value }).catch(fail);
    if (r) { setMarks(r); PKM.toast(t("rb.marks.imported", { n: r.imported })); }
  }
  async function importFromBrowser() {
    const { sources } = await call("bookmarks.sources").catch(e => { fail(e); return { sources: [] }; });
    if (!sources.length) return PKM.toast(t("rb.marks.noSources"), { icon: "info" });
    const pick = el("select", { className: "pkm-select" }, ...sources.map(s => option(s.path, `${s.browser} · ${s.profile} (${when(s.modifiedAt)})`, sources[0].path)));
    if (!await ask({ title: t("rb.marks.importBrowser"), text: t("rb.marks.browserConsent"), ok: t("rb.next"), body: [field(t("rb.marks.source"), pick)] })) return;
    const preview = await call("bookmarks.importBrowser", { id: selected, path: pick.value, dryRun: true }).catch(fail);
    if (!preview) return;
    if (!await PKM.confirm({ title: t("rb.marks.importBrowser"), message: t("rb.marks.importConfirm", { n: preview.count, skipped: preview.skipped }), ok: t("rb.import") })) return;
    const r = await call("bookmarks.importBrowser", { id: selected, path: pick.value }).catch(fail);
    if (r) { setMarks(r); PKM.toast(t("rb.marks.imported", { n: r.imported })); }
  }

  // ---- inspector: one panel per identity (beside the page while browsing, or the "Activity and data" part) ----
  const inspect = { section: "activity", tab: "", data: {}, at: 0, busy: false, revealed: new Map(), opened: new Set(), manager: null, filter: { cookies: "", network: "", history: "", who: "all", type: "" } };
  const SECTIONS = ["activity", "cookies", "storage", "history", "downloads", "network", "permissions", "emulation", "devices"];
  const inspectorVisible = () => !!current() && (part === "data" || (part === "live" && looksHere(windowOf(current())) && !!layout?.inspector));
  /** Lists that grow while you look: asked for again this often. The rest is loaded when opened, and on Refresh. */
  const LIVE_MS = { activity: 3000, history: 3000, downloads: 3000, network: 1000 };

  function placeInspector() {
    const slot = part === "live" ? $("inspectorSlot") : $("dataSlot");
    if ($("inspector").parentElement !== slot) slot.append($("inspector"));
  }

  /** The browser reports its requests only while the Network part shows. */
  function recordNetwork() {
    const id = inspectorVisible() && inspect.section === "network" && !document.hidden ? selected : null;
    if (inspect.recording && inspect.recording !== id) call("network.stop", { id: inspect.recording }).catch(() => {});
    inspect.recording = id;
  }

  function renderInspector(force) {
    placeInspector();
    recordNetwork();
    if (!inspectorVisible()) return;
    const w = windowOf(current());
    setText($("inTitle"), t(`rb.in.${inspect.section}`));
    const tabs = w?.tabs ?? [];
    $("inTab").hidden = !["activity", "history", "network"].includes(inspect.section) || !tabs.length;
    const choices = [["", t("rb.in.allTabs")], ...tabs.map((x, n) => [x.targetId, `${n + 1}. ${x.title && x.title !== x.url ? x.title : plainAddress(x.url) || t("bc.tab.blank")}`])], text = JSON.stringify([choices, inspect.tab]);
    if (text !== inspect.tabsText) { inspect.tabsText = text; $("inTab").replaceChildren(...choices.map(([id, label]) => option(id, label, inspect.tab))); }
    // Something else is shown than what was loaded (another identity, its window opened or closed): load it.
    const shown = JSON.stringify([selected, inspect.section, w?.windowId ?? null, document.documentElement.lang]);
    if (force || shown !== inspect.shown) { inspect.shown = shown; loadSection(); }
    else paintSection();
  }

  async function loadSection() {
    const i = current();
    if (!i) return;
    if (inspect.busy) { inspect.again = true; return; }
    inspect.busy = true;
    const s = inspect.section, tab = inspect.tab || undefined, id = i.id;
    const running = !!windowOf(i);
    try {
      const data = s === "activity" ? await call("activity.list", { id, tab, who: inspect.filter.who })
        : s === "cookies" ? (running || inspect.data.cookiesWanted === id ? await call("cookies.list", { id }) : { closed: true })
        : s === "storage" ? await call("storage.summary", { id })
        : s === "history" ? await call("history.list", { id, tab, q: inspect.filter.history })
        : s === "downloads" ? await call("downloads.list", { id })
        : s === "network" ? await call("network.list", { id, tab, q: inspect.filter.network, type: inspect.filter.type || undefined })
        : s === "permissions" ? await call("permissions.list", { id })
        : s === "emulation" ? await call("inspect.emulation", { id })
        : await call("audio.devices", { id });
      if (current()?.id === id && inspect.section === s) { inspect.data[s] = { id, ...data }; inspect.data.error = null; }
    } catch (error) { inspect.data.error = error?.message ?? String(error); }
    finally { inspect.busy = false; inspect.at = Date.now(); }
    if (inspect.again) { inspect.again = false; loadSection(); }
    else if (inspectorVisible()) paintSection();
  }

  /** Draw the section, only when something in it differs. Lists keep their rows and change the ones that differ. */
  function paintSection() {
    const s = inspect.section, d = inspect.data[s], body = $("inBody"), lang = document.documentElement.lang;
    const text = JSON.stringify([s, selected, lang, inspect.data.error, d, inspect.filter, [...inspect.revealed], s === "storage" ? inspect.data.items : 0, (windowOf(current())?.tabs ?? []).map(x => x.targetId)]);
    if (text === inspect.painted) return;
    inspect.painted = text;
    const list = !inspect.data.error && d?.id === selected && { activity: activityList, history: historyList, downloads: downloadsList, network: networkList }[s];
    const key = JSON.stringify([s, selected, lang, d?.running]);
    if (!list || inspect.list?.key !== key) inspect.list = null;
    if (list) {
      if (!inspect.list) { inspect.list = { key, ...list(d) }; body.replaceChildren(...inspect.list.nodes); }
      inspect.list.update?.(d);
      return;
    }
    const keepFocus = document.activeElement?.closest?.("#inBody") ? document.activeElement.dataset.key : null;
    if (inspect.data.error) { body.replaceChildren(el("p", { className: "pkm-error", textContent: inspect.data.error })); return; }
    if (!d || d.id !== selected) { body.replaceChildren(el("p", { className: "pkm-muted", textContent: t("rb.in.loading") })); return; }
    PKM.keep(body, () => body.replaceChildren(...({ cookies: paintCookies, storage: paintStorage, permissions: paintPermissions, emulation: paintEmulation, devices: paintDevices })[s](d)));
    if (keepFocus) body.querySelector(`[data-key="${keepFocus}"]`)?.focus();
  }

  const rowText = new WeakMap();
  /** Bring `parent`'s rows to `rows` ({ key, text: what it shows, make() }): the ones that stay are not touched. */
  function syncRows(parent, rows) {
    const wanted = new Set(rows.map(r => r.key)), known = new Map();
    for (const node of [...parent.children]) if (wanted.has(node.dataset.key)) known.set(node.dataset.key, node); else node.remove();
    let at = parent.firstElementChild;
    for (const r of rows) {
      let node = known.get(r.key);
      if (!node || rowText.get(node) !== r.text) {
        const next = r.make();
        next.dataset.key = r.key;
        rowText.set(next, r.text);
        if (node) {
          const focused = node.contains(document.activeElement);
          if (at === node) at = next;
          node.replaceWith(next);
          if (focused) next.querySelector("button")?.focus();
        }
        node = next;
      }
      if (node === at) at = at.nextElementSibling; else parent.insertBefore(node, at);
    }
  }
  /** A table that is filled row by row, or the words for an empty one. */
  function rowTable(heads, empty) {
    const body = el("tbody"), wrap = el("div", { className: "pkm-table-wrap" }, el("table", { className: "pkm-table rb-tight" }, el("thead", {}, el("tr", {}, ...heads.map(h => el("th", { textContent: h.label ?? h, className: h.num ? "num" : "" })))), body));
    const none = el("p", { className: "pkm-empty", textContent: empty });
    return { nodes: [wrap, none], sync(rows) { wrap.hidden = !rows.length; none.hidden = !!rows.length; syncRows(body, rows); } };
  }
  /** Keys for entries without an id: what they are, and which of the same it is (oldest first: they do not shift). */
  function keysOf(list, name) {
    const seen = new Map();
    return [...list].reverse().map(x => { const k = name(x), n = seen.get(k) ?? 0; seen.set(k, n + 1); return `${k}|${n}`; }).reverse();
  }

  const timeOf = ms => new Date(ms).toLocaleTimeString(document.documentElement.lang || undefined);
  const dateOf = ms => new Date(ms).toLocaleString(document.documentElement.lang || undefined, { dateStyle: "short", timeStyle: "short" });
  const tabLabel = id => { const tabs = windowOf(current())?.tabs ?? []; const n = tabs.findIndex(x => x.targetId === id); return n >= 0 ? t("rb.in.tabN", { n: n + 1 }) : id ? t("rb.in.tabClosed") : ""; };
  const table = (heads, rows, empty) => rows.length
    ? el("div", { className: "pkm-table-wrap" }, el("table", { className: "pkm-table rb-tight" }, el("thead", {}, el("tr", {}, ...heads.map(h => el("th", { textContent: h.label ?? h, className: h.num ? "num" : "" })))), el("tbody", {}, ...rows)))
    : el("p", { className: "pkm-empty", textContent: empty });
  const td = (text, extra = {}) => el("td", { textContent: text ?? "", ...extra });
  const search = (key, placeholder, onChange) => {
    const input = el("input", { className: "pkm-input rb-grow", type: "search", value: inspect.filter[key] ?? "", placeholder });
    input.dataset.key = `filter-${key}`;
    input.setAttribute("aria-label", placeholder);
    let timer = 0;
    input.oninput = () => { inspect.filter[key] = input.value; clearTimeout(timer); timer = setTimeout(onChange ?? (() => loadSection()), 250); };
    return input;
  };
  const button = (iconName, label, run, extra = "") => el("button", { type: "button", className: `pkm-btn ${extra}`.trim(), onclick: run }, el("span", { className: `codicon codicon-${iconName}` }), el("span", { textContent: label }));
  const noWindow = () => el("p", { className: "pkm-empty", textContent: t("rb.in.needsWindow") });

  function activityList() {
    const seg = el("div", { className: "pkm-seg", role: "tablist" }, ...["all", "agents", "me"].map(v => {
      const b = el("button", { type: "button", textContent: t(`rb.who.${v}`) });
      b.dataset.value = v;
      return b;
    }));
    seg.onclick = e => { const v = e.target.closest("button")?.dataset.value; if (v) { inspect.filter.who = v; loadSection(); } };
    const OPS = ["navigate", "act", "tab", "snapshot", "read", "wait", "upload", "downloads", "cookies_get", "cookies_set", "open_window", "close_window", "bookmarks",
      "audio_capture", "audio_inject", "audio_say", "credential_fill", "site", "cookies.reveal", "cookies.copy", "cookies.add", "cookies.edit", "cookies.delete", "cookies.export",
      "cookies.import", "site.clear", "storage.clear", "storage.reveal", "history.clear", "network.export", "permission", "bookmarks.export", "bookmarks.import", "grant", "revoke",
      "window.open", "window.closed", "identity.burned"];
    const kind = it => it.kind === "visit" ? t("rb.act.visit") : it.kind === "download" ? t("rb.act.download") : OPS.includes(it.kind) ? t(`rb.op.${it.kind}`) : it.kind;
    // The icon says it was you; a visited page needs no verb.
    const words = it => [it.agent ? actorName(it.who) : it.who === "system" ? t("rb.who.system") : "", it.kind === "visit" && it.what ? "" : kind(it), it.what].filter(Boolean).join(" · ");
    const place = it => ((windowOf(current())?.tabs.length ?? 0) > 1 ? tabLabel(it.tab) : "");
    const who = it => it.agent ? actorName(it.who) : it.who === "system" ? t("rb.who.system") : t("rb.who.you");
    const line = it => [
      el("span", { className: `codicon codicon-${it.agent ? "robot" : it.who === "system" ? "gear" : "person"}`, title: who(it) }),
      el("span", { className: "pkm-title rb-grow rb-cell", textContent: words(it), title: it.url ?? it.what ?? "" }),
      it.outcome && !/^(ok|done|completed)$/.test(it.outcome) ? el("span", { className: `pkm-chip ${/denied|failed|ACCESS/.test(it.outcome) ? "err" : "warn"}`, textContent: it.outcome }) : null,
      it.steps ? el("span", { className: "pkm-count", textContent: String(it.steps.length), title: t("rb.act.pages", { n: it.steps.length }) }) : null,
      el("span", { className: "pkm-meta", textContent: `${place(it)} ${timeOf(it.at)}`.trim() })];
    // A visit that went through several pages (redirects, signing in) is one row; the pages are inside.
    const row = it => {
      if (!it.steps) return el("li", { className: "rb-line" }, ...line(it));
      const head = el("button", { type: "button" }, ...line(it));
      const steps = el("ol", { className: "rb-steps" }, ...it.steps.map(x => el("li", {}, el("span", { className: "rb-grow", textContent: x.what, title: x.url }),
        x.signIn ? el("span", { className: "pkm-chip", textContent: t("rb.act.signIn") }) : null, el("span", { className: "pkm-meta", textContent: timeOf(x.at) }))));
      const show = () => { steps.hidden = !inspect.opened.has(it.id); head.setAttribute("aria-expanded", String(!steps.hidden)); };
      head.onclick = () => { if (!inspect.opened.delete(it.id)) inspect.opened.add(it.id); show(); };
      show();
      return el("li", { className: "rb-fold" }, head, steps);
    };
    const list = el("ul", { className: "pkm-list" }), none = el("p", { className: "pkm-empty", textContent: t("rb.in.noActivity") });
    return { nodes: [el("div", { className: "rb-in-bar" }, seg), list, none], update(d) {
      for (const b of seg.children) b.setAttribute("aria-pressed", String(inspect.filter.who === b.dataset.value));
      list.hidden = !d.items.length;
      none.hidden = !!d.items.length;
      syncRows(list, d.items.map(it => ({ key: it.id, text: JSON.stringify([it, place(it)]), make: () => row(it) })));
    } };
  }

  function paintCookies(d) {
    const i = current();
    if (d.closed) return [el("p", { className: "pkm-muted", textContent: t("rb.cookies.closedHint") }),
      button("key", t("rb.cookies.load"), () => { inspect.data.cookiesWanted = i.id; loadSection(); }, "primary")];
    const filter = inspect.filter.cookies.trim().replace(/^\./, "").toLowerCase();
    const list = d.cookies.filter(c => !filter || c.domain.toLowerCase().includes(filter) || c.name.toLowerCase().includes(filter));
    const keyOf = c => `${c.domain}|${c.path}|${c.name}`;
    const rows = list.map(c => {
      const shown = inspect.revealed.get(keyOf(c));
      const value = el("td", { className: "rb-cell rb-mono" }, el("span", { className: shown === undefined ? "rb-mask" : "", textContent: shown ?? "•".repeat(Math.min(8, Math.max(3, c.valueLength))), title: shown === undefined ? t("rb.cookies.masked", { n: c.valueLength }) : shown }));
      const reveal = icon(shown === undefined ? "eye" : "eye-closed", t(shown === undefined ? "rb.cookies.reveal" : "rb.cookies.hide"), async () => {
        if (shown !== undefined) { inspect.revealed.delete(keyOf(c)); return paintSection(); }
        const r = await call("cookies.value", { id: i.id, name: c.name, domain: c.domain, path: c.path }).catch(fail);
        if (r) { inspect.revealed.set(keyOf(c), r.value); paintSection(); }
      });
      const copy = icon("copy", t("rb.cookies.copy"), () => PKM.copySecret("pkm.realbrowser", "cookies.value", { id: i.id, name: c.name, domain: c.domain, path: c.path, copy: true },
        { field: "value", confirm: { title: t("rb.cookies.copy"), message: t("rb.cookies.copyConfirm", { name: c.name, domain: c.domain }), ok: t("rb.cookies.copy"), cancel: t("rb.cancel") } })
        .then(() => PKM.toast(t("rb.cookies.copied")), e => { if (String(e?.message ?? e) !== "cancelled") fail(e); }));
      const flags = el("td", {}, el("span", { className: "rb-flags" }, ...[c.httpOnly && "HttpOnly", c.secure && "Secure", c.sameSite].filter(Boolean).map(f => el("span", { className: "pkm-chip", textContent: f }))));
      return el("tr", {}, td(c.domain, { className: "rb-cell" }), td(c.name, { className: "rb-cell rb-mono", title: c.name }), value, td(c.path, { className: "rb-cell" }),
        td(c.expires > 0 ? dateOf(c.expires * 1000) : t("rb.cookies.session")), flags, td(String(c.size), { className: "num" }),
        el("td", {}, el("span", { className: "rb-acts" }, reveal, copy, icon("edit", t("rb.cookies.edit"), () => editCookie(c)), icon("trash", t("rb.cookies.delete"), () => deleteCookies([c]), "danger"))));
    });
    const domain = filter && list.length ? list[0].domain.replace(/^\./, "") : filter;
    return [
      el("p", { className: "pkm-muted", textContent: t("rb.cookies.hint") }),
      el("div", { className: "rb-in-bar" }, search("cookies", t("rb.cookies.filter"), () => paintSection()),
        icon("add", t("rb.cookies.add"), () => editCookie(null)),
        icon("cloud-upload", t("rb.cookies.import"), () => $("importFile").click()),
        icon("export", t("rb.cookies.exportJson"), () => exportCookies("json")),
        icon("file-text", t("rb.cookies.exportNetscape"), () => exportCookies("netscape")),
        icon("clear-all", t("rb.cookies.clearSite"), () => clearSite(domain), "danger"),
        icon("trash", t("rb.cookies.clear"), () => clearAllCookies(), "danger")),
      el("p", { className: "pkm-meta", textContent: t("rb.cookies.count", { n: list.length, total: d.total }) }),
      table([t("rb.cookies.domain"), t("rb.cookies.name"), t("rb.cookies.value"), t("rb.cookies.path"), t("rb.cookies.expires"), t("rb.cookies.flags"), { label: t("rb.cookies.size"), num: true }, ""], rows, t("rb.cookies.none")),
    ];
  }
  async function editCookie(c) {
    const f = (v, extra = {}) => el("input", { className: "pkm-input", value: v ?? "", ...extra });
    const domain = f(c?.domain ?? inspect.filter.cookies), name = f(c?.name), value = f("", { placeholder: c ? t("rb.cookies.keepValue") : "" }), pathEl = f(c?.path ?? "/");
    const expires = f(c && c.expires > 0 ? new Date(c.expires * 1000).toISOString().slice(0, 16) : "", { type: "datetime-local" });
    const httpOnly = el("input", { type: "checkbox", checked: !!c?.httpOnly }), secure = el("input", { type: "checkbox", checked: c ? !!c.secure : true });
    const sameSite = el("select", { className: "pkm-select" }, option("", t("rb.auto"), c?.sameSite ?? ""), ...["Lax", "Strict", "None"].map(v => option(v, v, c?.sameSite ?? "")));
    const ok = await ask({ title: t(c ? "rb.cookies.edit" : "rb.cookies.add"), ok: t("rb.save"), body: [field(t("rb.cookies.domain"), domain), field(t("rb.cookies.name"), name), field(t("rb.cookies.value"), value),
      field(t("rb.cookies.path"), pathEl), field(t("rb.cookies.expiresEmpty"), expires),
      // i18n-ok: cookie attribute names (HTTP terms, shown as they are in every language)
      el("div", { className: "rb-row" }, el("label", { className: "pkm-check" }, httpOnly, el("span", { textContent: "HttpOnly" })), el("label", { className: "pkm-check" }, secure, el("span", { textContent: "Secure" })), sameSite)] }); // i18n-ok: cookie attribute names
    if (!ok) return;
    const cookie = { domain: domain.value.trim(), name: name.value.trim(), value: value.value, path: pathEl.value.trim() || "/", httpOnly: httpOnly.checked, secure: secure.checked,
      ...(sameSite.value ? { sameSite: sameSite.value } : {}), expires: expires.value ? Math.floor(new Date(expires.value).getTime() / 1000) : -1 };
    call("cookies.set", { id: selected, cookie, ...(c ? { replace: { name: c.name, domain: c.domain, path: c.path }, keepValue: !value.value } : {}) })
      .then(() => { inspect.revealed.clear(); PKM.toast(t("rb.saved")); loadSection(); }, fail);
  }
  async function deleteCookies(list) {
    if (!await PKM.confirm({ title: t("rb.cookies.delete"), message: t("rb.cookies.deleteConfirm", { name: list[0].name, domain: list[0].domain }), ok: t("rb.cookies.delete"), danger: true })) return;
    call("cookies.delete", { id: selected, cookies: list.map(({ name, domain, path }) => ({ name, domain, path })) }).then(() => loadSection(), fail);
  }
  async function clearSite(domain) {
    const site = el("input", { className: "pkm-input", value: domain || "", placeholder: t("rb.eg.origin") });
    if (!await ask({ title: t("rb.cookies.clearSite"), text: t("rb.cookies.clearSiteConfirm"), ok: t("rb.cookies.clearSite"), danger: true, body: [field(t("rb.cookies.site"), site)] })) return;
    if (!site.value.trim()) return;
    call("site.clear", { id: selected, origin: /^https?:/.test(site.value.trim()) ? site.value.trim() : `https://${site.value.trim().replace(/^\./, "")}` })
      .then(r => { PKM.toast(t("rb.cookies.siteCleared", { site: r.cleared, n: r.cookies })); loadSection(); }, fail);
  }
  async function clearAllCookies() {
    if (await ask({ title: t("rb.cookies.clear"), text: t("rb.cookies.clearConfirm", { name: current().name }), ok: t("rb.cookies.clear"), danger: true }))
      call("cookies.clear", { id: selected }).then(() => { PKM.toast(t("rb.cookies.cleared")); loadSection(); }, fail);
  }
  async function exportCookies(format) {
    if (!await PKM.confirm({ title: t(format === "json" ? "rb.cookies.exportJson" : "rb.cookies.exportNetscape"), message: t("rb.cookies.exportConfirm"), ok: t("rb.export") })) return;
    call("cookies.export", { id: selected, format }).then(r => {
      download(r.text, `${current().name.replace(/[^\w.-]+/g, "_")}-cookies.${format === "netscape" ? "txt" : "json"}`);
      PKM.toast(t("rb.cookies.exported", { n: r.count }));
    }, fail);
  }
  async function importCookies(text) {
    const preview = await call("cookies.preview", { text }).catch(fail);
    if (!preview) return;
    if (!await PKM.confirm({ title: t("rb.cookies.import"), message: t("rb.cookies.importConfirm", { n: preview.count, domains: preview.domains.slice(0, 8).join(", ") }), ok: t("rb.import") })) return;
    call("cookies.import", { id: selected, text }).then(r => { PKM.toast(t("rb.cookies.imported", { n: r.imported })); loadSection(); }, fail);
  }

  function paintStorage(d) {
    if (!d.running) return [noWindow()];
    if (!d.origins.length) return [el("p", { className: "pkm-empty", textContent: t("rb.storage.none") })];
    return d.origins.map(o => {
      const line = (label, v) => el("div", { className: "rb-line" }, el("span", { className: "pkm-title rb-grow", textContent: label }), el("span", { className: "pkm-meta", textContent: v }));
      const kinds = el("div", { className: "rb-in-bar" },
        o.local ? button("list-flat", t("rb.storage.viewLocal"), () => storageItems(o.origin, "local")) : null,
        o.session ? button("list-flat", t("rb.storage.viewSession"), () => storageItems(o.origin, "session")) : null,
        button("clear-all", t("rb.storage.clear"), () => clearStorage(o.origin), "danger"));
      return el("div", { className: "pkm-card" }, el("span", { className: "pkm-title", textContent: o.origin }),
        line(t("rb.storage.local"), o.local ? t("rb.storage.items", { n: o.local.count, size: kb(o.local.bytes) }) : "—"),
        line(t("rb.storage.session"), o.session ? t("rb.storage.items", { n: o.session.count, size: kb(o.session.bytes) }) : "—"),
        line(t("rb.storage.idb"), o.indexedDb.length ? o.indexedDb.map(x => x.name).join(", ") : "—"),
        line(t("rb.storage.usage"), o.usage ? `${kb(o.usage.bytes)}${o.usage.breakdown.length ? ` (${o.usage.breakdown.map(b => `${b.storageType} ${kb(b.usage)}`).join(", ")})` : ""}` : "—"),
        inspect.data.items?.origin === o.origin ? storageTable(inspect.data.items) : null, kinds);
    });
  }
  const kb = n => n >= 1e6 ? t("rb.size.mb", { n: (n / 1e6).toFixed(1) }) : t("rb.size.kb", { n: Math.max(0, Math.round((n ?? 0) / 100) / 10) });
  function storageItems(origin, kind) {
    call("storage.items", { id: selected, origin, kind }).then(r => { inspect.data.items = r; paintSection(); }, fail);
  }
  function storageTable(r) {
    const key = item => `${r.origin}|${r.kind}|${item.key}`;
    return table([t("rb.storage.key"), t("rb.cookies.value"), { label: t("rb.cookies.size"), num: true }, ""], r.items.map(item => {
      const shown = inspect.revealed.get(key(item));
      return el("tr", {}, td(item.key, { className: "rb-cell rb-mono", title: item.key }), td(shown ?? "•••", { className: `rb-cell rb-mono${shown === undefined ? " rb-mask" : ""}`, title: shown ?? "" }), td(String(item.size), { className: "num" }),
        el("td", {}, icon(shown === undefined ? "eye" : "eye-closed", t(shown === undefined ? "rb.cookies.reveal" : "rb.cookies.hide"), async () => {
          if (shown !== undefined) { inspect.revealed.delete(key(item)); return paintSection(); }
          const v = await call("storage.value", { id: selected, origin: r.origin, kind: r.kind, key: item.key }).catch(fail);
          if (v) { inspect.revealed.set(key(item), v.value ?? ""); paintSection(); }
        })));
    }), t("rb.storage.empty"));
  }
  async function clearStorage(origin) {
    if (!await PKM.confirm({ title: t("rb.storage.clear"), message: t("rb.storage.clearConfirm", { site: origin }), ok: t("rb.storage.clear"), danger: true })) return;
    call("storage.clear", { id: selected, origin }).then(() => { inspect.data.items = null; loadSection(); }, fail);
  }

  function historyList() {
    const table = rowTable([t("rb.history.time"), t("rb.history.title"), t("rb.history.url"), t("rb.history.tab"), t("rb.history.by")], t("rb.history.none"));
    const clear = icon("trash", t("rb.history.clear"), async () => {
      if (await PKM.confirm({ title: t("rb.history.clear"), message: t("rb.history.clearConfirm"), ok: t("rb.history.clear"), danger: true })) call("history.clear", { id: selected }).then(() => loadSection(), fail);
    }, "danger");
    return { nodes: [el("div", { className: "rb-in-bar" }, search("history", t("rb.history.filter")), clear), ...table.nodes], update(d) {
      const keys = keysOf(d.visits, v => `${v.at}|${v.tab}|${v.url}`);
      table.sync(d.visits.map((v, n) => ({ key: keys[n], text: `${v.title}|${tabLabel(v.tab)}`, make: () => el("tr", {}, td(dateOf(v.at)), td(v.title, { className: "rb-cell", title: v.url }), td(v.url, { className: "rb-cell rb-mono", title: v.url }),
        td(tabLabel(v.tab)), td(v.by === "user" ? t("rb.who.you") : actorName(v.by))) })));
    } };
  }

  function downloadsList() {
    const table = rowTable([t("rb.dl.name"), t("rb.dl.state"), { label: t("rb.cookies.size"), num: true }, t("rb.history.time"), t("rb.history.by"), ""], t("rb.dl.none"));
    return { nodes: [el("div", { className: "rb-in-bar" }, el("span", { className: "pkm-muted rb-grow", textContent: t("rb.dl.hint") }), icon("clear-all", t("rb.dl.clear"), () => call("downloads.clear", { id: selected }).then(() => loadSection(), fail))), ...table.nodes], update(d) {
      table.sync(d.downloads.map(x => ({ key: x.guid, text: JSON.stringify(x), make: () => el("tr", {}, td(x.name, { className: "rb-cell", title: x.url }), td(t(`rb.dl.${x.state}`)), td(x.total ? kb(x.total) : x.received ? kb(x.received) : "", { className: "num" }),
        td(dateOf(x.at)), td(x.by === "user" ? t("rb.who.you") : actorName(x.by)),
        el("td", {}, x.saved ? icon("save", t("rb.dl.save"), () => call("downloads.get", { id: selected, guid: x.guid }).then(r => downloadBytes(r.base64, r.name), fail)) : null)) })));
    } };
  }

  function networkList(first) {
    if (!first.running) return { nodes: [noWindow()] };
    const type = el("select", { className: "pkm-select" }, option("", t("rb.net.allTypes"), inspect.filter.type),
      ...["Document", "Script", "Stylesheet", "Image", "Font", "XHR", "Fetch", "Media", "WebSocket", "Other"].map(v => option(v, v, inspect.filter.type)));
    type.setAttribute("aria-label", t("rb.net.type"));
    type.onchange = () => { inspect.filter.type = type.value; loadSection(); };
    const count = el("p", { className: "pkm-meta" });
    const table = rowTable([t("rb.net.method"), t("rb.net.status"), t("rb.net.type"), { label: t("rb.cookies.size"), num: true }, { label: t("rb.net.time"), num: true }, t("rb.history.by"), t("rb.history.url")], t("rb.net.none"));
    return { nodes: [el("div", { className: "rb-in-bar" }, search("network", t("rb.net.filter")), type,
      icon("export", t("rb.net.har"), () => exportHar()), icon("clear-all", t("rb.net.clear"), () => call("network.clear", { id: selected, tab: inspect.tab || undefined }).then(() => loadSection(), fail))),
      el("p", { className: "pkm-muted", textContent: t("rb.net.starts") }), count, ...table.nodes], update(d) {
      setText(count, t("rb.net.count", { n: d.requests.length, total: d.total }));
      table.sync(d.requests.map(r => ({ key: r.id, text: JSON.stringify(r), make: () => el("tr", {}, td(r.method), td(r.failed ? t("rb.net.failed") : r.status ?? "…", { className: r.failed || r.status >= 400 ? "rb-err" : "" }), td(r.type),
        td(r.size ? kb(r.size) : r.fromCache ? t("rb.net.cache") : "", { className: "num" }), td(r.ms !== null ? `${r.ms} ms` : "", { className: "num" }),
        td(r.by === "user" ? t("rb.who.you") : actorName(r.by)), td(r.url, { className: "rb-cell rb-mono", title: r.url })) })));
    } };
  }
  async function exportHar() {
    const secrets = el("input", { type: "checkbox" });
    if (!await ask({ title: t("rb.net.har"), text: t("rb.net.harConfirm"), ok: t("rb.export"), body: [el("label", { className: "pkm-check" }, secrets, el("span", { textContent: t("rb.net.harSecrets") }))] })) return;
    call("network.har", { id: selected, tab: inspect.tab || undefined, secrets: secrets.checked }).then(r => {
      download(r.text, `${current().name.replace(/[^\w.-]+/g, "_")}-network.har`, "application/json");
      PKM.toast(t("rb.net.exported", { n: r.count }));
    }, fail);
  }

  function paintPermissions(d) {
    const live = new Map(d.live.map(x => [x.origin, x.states]));
    const origins = [...new Set([...d.configured.map(c => c.origin), ...d.live.map(x => x.origin)])];
    const settingOf = (origin, name) => d.configured.find(c => c.origin === origin && c.name === name)?.setting ?? "ask";
    const rows = origins.flatMap(origin => d.names.map(name => {
      const configured = settingOf(origin, name), state = live.get(origin)?.[name];
      if (configured === "ask" && (!state || state === "prompt") && !d.configured.some(c => c.origin === origin)) return null;
      const select = el("select", { className: "pkm-select" }, ...["ask", "allow", "block"].map(v => option(v, t(`rb.perm.${v}`), configured)));
      select.setAttribute("aria-label", t(`rb.permName.${name}`));
      select.onchange = () => call("permissions.set", { id: selected, origin, name, setting: select.value }).then(() => loadSection(), fail);
      return el("tr", {}, td(origin, { className: "rb-cell" }), td(t(`rb.permName.${name}`)), el("td", {}, select),
        td(state ? t(`rb.permState.${state}`) : "—", { className: state === "granted" ? "rb-ok" : state === "denied" ? "rb-err" : "" }));
    }).filter(Boolean));
    const origin = el("input", { className: "pkm-input rb-grow", placeholder: t("rb.eg.origin") });
    origin.setAttribute("aria-label", t("rb.cookies.site"));
    const name = el("select", { className: "pkm-select" }, ...d.names.map(n => option(n, t(`rb.permName.${n}`), "geolocation")));
    const setting = el("select", { className: "pkm-select" }, ...["allow", "block", "ask"].map(v => option(v, t(`rb.perm.${v}`), "allow")));
    const add = icon("add", t("rb.perm.add"), () => {
      let o; try { o = new URL(/^https?:/.test(origin.value.trim()) ? origin.value.trim() : `https://${origin.value.trim()}`).origin; } catch { return PKM.toast(t("rb.audio.badOrigin"), { icon: "error" }); }
      call("permissions.set", { id: selected, origin: o, name: name.value, setting: setting.value }).then(() => loadSection(), fail);
    });
    const firstLive = d.live[0]?.origin;
    if (firstLive && !origin.value) origin.value = firstLive;
    return [el("p", { className: "pkm-muted", textContent: t("rb.perm.hint", { mic: t(`rb.perm.${d.defaults.microphone}`), camera: t(`rb.perm.${d.defaults.camera}`) }) }),
      table([t("rb.cookies.site"), t("rb.perm.name"), t("rb.perm.choice"), t("rb.perm.now")], rows, t(d.running ? "rb.perm.none" : "rb.perm.noneClosed")),
      el("div", { className: "rb-in-bar" }, origin, name, setting, add)];
  }

  function paintEmulation(d) {
    const e = d.effective;
    const fact = (label, value) => el("div", {}, el("dt", { textContent: label }), el("dd", { textContent: value ?? "—" }));
    const facts = el("dl", { className: "pkm-facts" },
      fact(t("rb.fact.proxy"), e.proxy ?? t("rb.direct")), fact(t("rb.fact.exit"), e.exit ? `${e.exit.ip} · ${e.exit.country ?? "?"}` : t("rb.fact.unchecked")),
      fact(t("rb.fact.country"), e.country ? countryName(e.country) : t("rb.country.none")), fact(t("rb.fact.language"), e.languages.join(", ") || t("rb.fact.machine")),
      fact(t("rb.fact.timezone"), e.timezone ?? t("rb.fact.machine")), fact(t("rb.geo"), e.geolocation ? `${e.geolocation.latitude}, ${e.geolocation.longitude}` : t("rb.emu.geoOff")),
      fact(t("rb.webrtc"), t({ disable_non_proxied_udp: "rb.webrtc.proxied", default_public_interface_only: "rb.webrtc.public" }[e.webrtc] ?? "rb.webrtc.default")),
      fact(t("rb.emu.viewport"), e.viewport ?? t("rb.emu.windowSize")));
    const ua = el("div", { className: "wide" }, el("dt", { textContent: t("rb.emu.ua") }), el("dd", { className: "rb-mono", textContent: e.userAgent ?? t("rb.emu.engineUa") }));
    facts.append(ua);
    const parts = [facts, el("div", { className: "pkm-section-head" }, el("h2", { textContent: t("rb.emu.seen") }),
      icon("refresh", t("rb.checks.live"), () => loadSection()), icon("pulse", t("rb.proxy.check"), () => call("proxy.check", { id: selected }).then(() => { refresh(); loadSection(); }, fail)))];
    if (!d.seen) { parts.push(el("p", { className: "pkm-empty", textContent: t(d.running ? "rb.emu.noPage" : "rb.in.needsWindow") })); return parts; }
    const s = d.seen;
    const rows = [["timezone", `${s.timezone} (UTC${s.offsetMinutes >= 0 ? "+" : "−"}${Math.abs(s.offsetMinutes / 60)})`], ["language", s.languages.join(", ")], ["locale", s.locale], ["userAgent", s.userAgent],
      ["platform", [s.platform, s.uaPlatform].filter(Boolean).join(" / ")], ["brands", s.uaBrands], ["screen", `${s.screen} · ${s.colorDepth} bit`], ["viewport", `${s.viewport} @${s.dpr}x`],
      ["hardware", t("rb.emu.hardwareValue", { cores: s.cores, memory: s.memoryGb ?? "?" })], ["webgl", s.webgl ? `${s.webgl.vendor} · ${s.webgl.renderer}` : "—"], ["canvas", s.canvasHash ?? "—"],
      ["webdriver", s.webdriver ? t("rb.emu.yes") : t("rb.emu.no")], ["touch", String(s.touchPoints)], ["dnt", s.doNotTrack ?? "—"],
      ["permissions", Object.entries(s.permissions).map(([k, v]) => `${t(`rb.permName.${k}`)}: ${v ? t(`rb.permState.${v}`) : "—"}`).join(" · ")]]
      .map(([id, value]) => {
        const cmp = d.compare.find(c => c.id === id || (id === "language" && c.id === "language") || (id === "platform" && c.id === "platform"));
        const status = cmp ? (cmp.ok ? "ok" : "warn") : id === "webdriver" && s.webdriver ? "warn" : "idle";
        return el("tr", {}, el("td", {}, el("span", { className: `pkm-dot ${status}`, title: cmp && !cmp.ok ? t("rb.emu.mismatch", { want: cmp.want }) : "" })), td(t(`rb.emu.k.${id}`)), td(value ?? "—", { className: "rb-cell rb-mono", title: value ?? "" }));
      });
    parts.push(el("p", { className: "pkm-meta", textContent: t("rb.emu.seenAt", { url: s.url }) }), table(["", t("rb.emu.property"), t("rb.emu.value")], rows, ""));
    return parts;
  }

  function paintDevices(d) {
    const c = d.configured;
    const fact = (label, value) => el("div", {}, el("dt", { textContent: label }), el("dd", { textContent: value ?? "—" }));
    const list = (title, items) => [el("div", { className: "pkm-section-head" }, el("h2", { textContent: title })),
      items === null ? el("p", { className: "pkm-muted", textContent: t("rb.dev.unknown") }) : items.length ? el("ul", { className: "pkm-list" }, ...items.map(x => el("li", { className: "rb-line" },
        el("span", { className: `codicon codicon-${/input|source|mic/i.test(x.kind ?? title) ? "mic" : /video|camera/i.test(x.kind ?? "") ? "device-camera" : "unmute"}` }),
        el("span", { className: "pkm-title rb-grow", textContent: x.label || x.name || t("rb.dev.unnamed") }),
        x.kind ? el("span", { className: "pkm-meta", textContent: x.kind }) : null))) : el("p", { className: "pkm-empty", textContent: t("rb.dev.none") })];
    return [el("dl", { className: "pkm-facts" }, fact(t("rb.audio.output"), c.output ?? t("rb.audio.systemDefault")), fact(t("rb.audio.input"), c.input ?? t("rb.audio.systemDefault")),
      fact(t("rb.audio.mic"), t(`rb.perm.${c.microphone}`)), fact(t("rb.audio.camera"), t(`rb.perm.${c.camera}`)),
      fact(t("rb.dev.muted"), d.muted === null ? t("rb.state.closed") : d.muted ? t("rb.emu.yes") : t("rb.emu.no")), fact(t("rb.dev.agentMic"), d.agentMic === null ? "—" : d.agentMic ? t("rb.emu.yes") : t("rb.emu.no"))),
      ...list(t("rb.dev.outputs"), d.system.outputs?.map(name => ({ name })) ?? null), ...list(t("rb.dev.inputs"), d.system.inputs?.map(name => ({ name, kind: "source" })) ?? null),
      ...list(t("rb.dev.page"), d.page), button("settings", t("rb.dev.change"), () => showPart("audio"))];
  }

  function wireInspector() {
    PKM.tabs($("inspectTabs"), value => { inspect.section = value; inspect.data.error = null; renderInspector(true); });
    $("inTab").onchange = () => { inspect.tab = $("inTab").value; renderInspector(true); };
    $("inRefresh").onclick = () => renderInspector(true);
    $("importFile").onchange = async () => {
      const file = $("importFile").files[0];
      $("importFile").value = "";
      if (file) importCookies(await file.text());
    };
    $("marksFile").onchange = async () => {
      const file = $("marksFile").files[0];
      $("marksFile").value = "";
      if (file) importHtml(await file.text());
    };
  }
  function downloadBytes(base64, name) {
    const bin = atob(base64), bytes = new Uint8Array(bin.length);
    for (let n = 0; n < bin.length; n++) bytes[n] = bin.charCodeAt(n);
    const a = el("a", { href: URL.createObjectURL(new Blob([bytes])), download: name });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function showPart(value) {
    for (const b of $("parts").querySelectorAll("button")) b.setAttribute("aria-selected", String(b.dataset.value === value));
    part = value;
    render();
  }

  // ---- actions ----
  async function create(burn) {
    const name = el("input", { className: "pkm-input", value: burn ? t("rb.private") : "" });
    const country = el("select", { className: "pkm-select" });
    countryOptions(country, "");
    const system = el("select", { className: "pkm-select" }, option("bundled", t("rb.engine.bundled"), "bundled"),
      ...state.systemBrowsers.map(b => option(`system:${b.path}`, t("rb.engine.systemNamed", { kind: b.kind, path: b.path }))));
    if (!await ask({ title: t(burn ? "rb.addPrivate" : "rb.add"), text: burn ? t("rb.private.hint") : "", ok: t("rb.create"),
      body: [field(t("rb.name"), name), field(t("rb.country"), country), field(t("rb.fact.engine"), system)] })) return;
    const engine = system.value.startsWith("system:") ? { engine: "system", systemBrowser: system.value.slice(7) } : { engine: "bundled" };
    try {
      const created = await call("identities.create", { name: name.value, burn, ...(country.value ? { country: country.value } : {}), ...engine });
      selected = created.id;
      await refresh();
    } catch (error) { fail(error); }
  }

  async function launch() {
    const i = current();
    const inView = $("inView").checked;
    try {
      await call("launch", { identity: i.id, agentAudio: $("agentAudio").checked, ...(inView ? { headless: true } : {}) });
      $("agentAudio").checked = false;
      if (inView) { await refresh(); return showPart("live"); }
    }
    catch (error) {
      if (/without a desktop/.test(error.message)) $("noDisplay").hidden = false;
      fail(error);
    }
    refresh();
  }

  function download(text, name, type = "text/plain") {
    const a = el("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function wire() {
    PKM.tabs($("parts"), value => { part = value; render(); if (value === "agents") call("audit.list", { limit: 100 }).then(r => { audit = r.entries; render(); }, () => {}); });
    $("add").onclick = () => create(false);
    $("addPrivate").onclick = () => create(true);
    $("launch").onclick = launch;
    $("close").onclick = () => call("close", { window: windowOf(current()).windowId }).then(refresh, fail);
    $("mute").onclick = () => { const w = windowOf(current()); call("mute", { window: w.windowId, on: !w.muted }).then(refresh, fail); };
    $("rename").onclick = async () => {
      const name = el("input", { className: "pkm-input", value: current().name });
      if (await ask({ title: t("rb.rename"), ok: t("rb.save"), body: [field(t("rb.name"), name)] })) call("identities.rename", { id: selected, name: name.value }).then(refresh, fail);
    };
    $("clone").onclick = () => call("identities.clone", { id: selected }).then(c => { selected = c.id; return refresh(); }, fail);
    $("delete").onclick = async () => {
      if (await ask({ title: t("rb.delete"), text: t("rb.delete.confirm", { name: current().name }), ok: t("rb.delete"), danger: true }))
        call("identities.delete", { id: selected }).then(() => { selected = null; return refresh(); }, fail);
    };
    $("engineDownload").onclick = async () => {
      const e = state.engine;
      if (!await ask({ title: t("rb.engine.confirmTitle"), text: t("rb.engine.confirm", { name: e.name, version: e.version, download: size(e.downloadBytes), disk: size(e.diskBytes) }), ok: t("rb.engine.download", { size: size(e.downloadBytes) }) })) return;
      call("engine.download", { confirmBytes: e.downloadBytes }).then(refresh, fail);
    };
    $("engineRemove").onclick = async () => {
      if (await ask({ title: t("rb.engine.remove"), text: t("rb.engine.removeConfirm", { size: size(state.engine.onDiskBytes) }), ok: t("rb.remove"), danger: true }))
        call("engine.remove").then(refresh, fail);
    };
    $("recheck").onclick = () => call("consistency", { id: selected }).then(r => { live = { id: selected, ...r }; render(); }, fail);
    $("proxySave").onclick = () => call("proxy.set", { id: selected, url: $("proxyUrl").value, ...($("proxyPassword").value ? { password: $("proxyPassword").value } : {}) })
      .then(() => { $("proxyPassword").value = ""; PKM.toast(t("rb.saved")); return refresh(); }, fail);
    $("proxyClear").onclick = () => call("proxy.set", { id: selected, proxy: null, password: null }).then(refresh, fail);
    $("proxyCheck").onclick = () => { $("proxyResult").textContent = t("rb.proxy.checking"); call("proxy.check", { id: selected }).then(refresh, fail); };
    $("preset").onclick = async () => {
      if (!$("country").value) return;
      const p = await call("identities.preset", { country: $("country").value }).catch(fail);
      if (!p) return;
      $("locale").value = p.locale; $("languages").value = p.languages.join(", "); $("timezone").value = p.timezone;
      $("lat").value = p.geolocation.latitude; $("lon").value = p.geolocation.longitude;
    };
    $("emulationSave").onclick = () => {
      const num = v => v.trim() === "" ? null : Number(v);
      const lat = num($("lat").value), lon = num($("lon").value);
      const emulation = {
        ...($("country").value ? { country: $("country").value } : {}),
        ...($("locale").value.trim() ? { locale: $("locale").value.trim() } : {}),
        ...($("languages").value.trim() ? { languages: $("languages").value.split(",").map(s => s.trim()).filter(Boolean) } : {}),
        ...($("timezone").value.trim() ? { timezone: $("timezone").value.trim() } : {}),
        ...(lat !== null && lon !== null ? { geolocation: { latitude: lat, longitude: lon, accuracy: 100 } } : {}),
        ...($("ua").value.trim() ? { userAgent: $("ua").value.trim() } : {}),
        ...($("uaPlatform").value ? { uaPlatform: $("uaPlatform").value } : {}),
        ...($("webrtc").value ? { webrtc: $("webrtc").value } : {}),
      };
      call("identities.update", { id: selected, emulation }).then(() => { PKM.toast(t("rb.saved")); return refresh(); }, fail);
    };
    $("siteAdd").onclick = () => {
      let origin;
      try { origin = new URL($("siteOrigin").value.trim()).origin; } catch { return PKM.toast(t("rb.audio.badOrigin"), { icon: "error" }); }
      draftSites = draftSites.filter(s => s.origin !== origin);
      draftSites.push({ origin, microphone: $("siteMic").value, camera: $("siteCam").value });
      $("siteOrigin").value = "";
      renderSites();
    };
    $("audioSave").onclick = () => call("identities.update", { id: selected, audio: { mute: $("muteStart").checked, microphone: $("micDefault").value, camera: $("camDefault").value,
      sites: draftSites.map(({ origin, microphone, camera }) => ({ origin, microphone, camera })),
      ...($("outDevice").value.trim() ? { outputDevice: $("outDevice").value.trim() } : {}), ...($("inDevice").value.trim() ? { inputDevice: $("inDevice").value.trim() } : {}) } })
      .then(() => { PKM.toast(t("rb.saved")); return refresh(); }, fail);
    $("grant").onclick = () => {
      const kinds = ["control", ...($("kindAudio").checked ? ["audio"] : []), ...($("kindCookies").checked ? ["cookies"] : [])];
      const w = windowOf(current());
      call("grants.grant", { identityId: selected, kinds, minutes: Number($("minutes").value), sites: $("grantSites").value }).then(() => { PKM.toast(t("rb.granted")); return refresh(); }, fail);
      void w;
    };
    addEventListener("pkm:locale", () => { stripText = ""; render(); });
    addEventListener("message", e => { if (e.data?.type === "pkm.surface" && String(e.data.surface ?? "").startsWith("launch:")) { const i = state?.identities.find(x => x.name === e.data.surface.slice(7)); if (i) { selected = i.id; render(); } } });
  }

  wire();
  wireLive();
  wireInspector();
  PKM.onShow?.(() => { refresh(); renderInspector(true); });
  setInterval(() => { if (!document.hidden && inspectorVisible() && Date.now() - inspect.at >= (LIVE_MS[inspect.section] ?? Infinity)) loadSection(); }, 500);
  // An agent asked for access (or it was decided): the banner above shows it at once.
  PKM.events("realbrowser.access.changed", () => refresh());
  refresh();
  setInterval(() => { if (!document.hidden && $("dialog").hidden) refresh(); }, 3000);
})();
