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
  const view = { tab: null, seq: undefined, frame: null, running: false, window: null };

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
  async function refresh() {
    try { state = await call("state"); } catch (error) { return fail(error); }
    if (selected && !state.identities.some(i => i.id === selected)) selected = null;
    if (!selected && surface?.startsWith("launch:")) selected = state.identities.find(i => i.name === surface.slice(7))?.id ?? null;
    selected ??= state.identities[0]?.id ?? null;
    render();
  }
  const current = () => state?.identities.find(i => i.id === selected) ?? null;
  const windowOf = identity => state.windows.find(w => w.identityId === identity?.id) ?? null;

  // ---- render ----
  function render() {
    if (!state) return;
    renderList();
    renderEngine();
    const identity = current();
    $("empty").hidden = !!identity;
    $("detail").hidden = !identity;
    if (identity) renderDetail(identity);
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
    $("noDisplay").hidden = state.display;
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
    if (w && part === "overview" && !document.hidden && Date.now() - sessions.at > 5000) loadSessions(i.id);
    $("tabs").replaceChildren(...(w?.tabs ?? []).map(tab => {
      const thumb = shot?.tabs.find(x => x.targetId === tab.targetId)?.thumbnail;
      return el("li", { className: "rb-line" },
        thumb ? el("img", { className: "rb-thumb", src: thumb, alt: "" }) : el("span", { className: `codicon codicon-${tab.handoff ? "person" : "browser"}` }),
        el("span", { className: "pkm-title rb-grow", textContent: tab.title || tab.url, title: tab.url }),
        tab.handoff ? el("span", { className: "pkm-chip warn", textContent: t("rb.handoff", { kind: t(`rb.handoff.${tab.handoff.kind}`) }) }) : el("span"),
        icon("eye", t("rb.live.watch"), () => { view.tab = tab.targetId; view.seq = undefined; showPart("live"); }),
        tab.handoff ? icon("debug-continue", t("rb.resume"), () => call("handoff.resume", { window: w.windowId, tab: tab.targetId }).then(refresh, fail)) : el("span"));
    }));
    const log = shot?.log ?? [];
    $("windowLogHead").hidden = !w || !log.length;
    $("windowLog").replaceChildren(...log.slice(0, 12).map(auditLine));
  }

  function renderLocation(i) {
    if (document.activeElement?.closest?.('[data-part="location"]')) return;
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
    if (document.activeElement?.closest?.('[data-part="audio"]')) return;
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
    try { sessions = { at: Date.now(), identity, list: (await call("sessions", { identity })).sessions }; render(); } catch { /* the next refresh tries again */ }
  }

  // ---- live view ----
  function renderLive(i, w) {
    $("liveEmpty").hidden = !!w;
    $("liveBody").hidden = !w;
    if (!w) { view.window = null; return; }
    if (view.window !== w.windowId || !w.tabs.some(x => x.targetId === view.tab)) {
      view.window = w.windowId;
      view.tab = w.tabs.find(x => x.active)?.targetId ?? w.tabs[0]?.targetId ?? null;
      view.seq = undefined;
    }
    $("liveTabs").replaceChildren(...w.tabs.map(tab => {
      const chip = el("button", { type: "button", className: "pkm-chip", title: tab.url, role: "tab" }, el("span", { className: "rb-trunc", textContent: tab.title || tab.url || t("rb.live.blank") }));
      chip.setAttribute("aria-pressed", String(tab.targetId === view.tab));
      chip.onclick = () => { view.tab = tab.targetId; view.seq = undefined; call("view.tab", { window: w.windowId, action: "activate", targetId: tab.targetId }).then(refresh, fail); };
      return chip;
    }));
    if (part === "live") startLive();
  }

  async function startLive() {
    if (view.running) return;
    view.running = true;
    try {
      while (part === "live" && view.window && !document.hidden) {
        const img = $("liveFrame");
        const width = Math.round(Math.max(320, img.parentElement.clientWidth) * (devicePixelRatio || 1));
        let r;
        try { r = await call("view.frame", { window: view.window, tab: view.tab, since: view.seq, waitMs: 1500, maxWidth: width, maxHeight: Math.round(width * 0.75) }); }
        catch (error) { $("liveStatus").textContent = t("rb.live.failed", { error: error?.message ?? String(error) }); await new Promise(res => setTimeout(res, 1500)); continue; }
        if (r.tab !== view.tab) view.tab = r.tab;
        if (r.frame && r.frame.seq !== view.seq) { view.seq = r.frame.seq; view.frame = r.frame; img.src = `data:${r.frame.mime};base64,${r.frame.data}`; }
        if (document.activeElement !== $("liveUrl")) $("liveUrl").value = r.url;
        $("liveHandoff").hidden = !r.handoff;
        if (r.handoff) $("liveHandoffText").textContent = t("rb.handoff", { kind: t(`rb.handoff.${r.handoff.kind}`) });
        $("liveStatus").textContent = r.agent ? t("rb.live.agent") : "";
      }
    } finally { view.running = false; }
  }

  /** Page coordinates (CSS px of the page) of a pointer event on the frame image. */
  function pagePoint(e) {
    const img = $("liveFrame"), f = view.frame;
    if (!f || !img.clientWidth) return null;
    return { x: Math.round(e.offsetX / img.clientWidth * f.viewport.width), y: Math.round(e.offsetY / img.clientHeight * f.viewport.height) };
  }
  const MODS = e => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
  const BUTTONS = ["left", "middle", "right"];
  let queue = [], flushing = false, lastMove = 0;
  function send(events) {
    queue.push(...events);
    if (flushing || !view.window) return;
    flushing = true;
    (async () => {
      while (queue.length) {
        const batch = queue.splice(0, 50);
        await call("view.input", { window: view.window, tab: view.tab, events: batch }).catch(fail);
      }
      flushing = false;
    })();
  }
  function wireLive() {
    const img = $("liveFrame");
    img.addEventListener("mousedown", e => { e.preventDefault(); img.focus(); const p = pagePoint(e); if (p) send([{ type: "mouse", action: "down", ...p, button: BUTTONS[e.button] ?? "left", clickCount: e.detail || 1, modifiers: MODS(e) }]); });
    img.addEventListener("mouseup", e => { const p = pagePoint(e); if (p) send([{ type: "mouse", action: "up", ...p, button: BUTTONS[e.button] ?? "left", clickCount: e.detail || 1, modifiers: MODS(e) }]); });
    img.addEventListener("mousemove", e => { if (Date.now() - lastMove < 50) return; lastMove = Date.now(); const p = pagePoint(e); if (p) send([{ type: "mouse", action: "move", ...p, modifiers: MODS(e) }]); });
    img.addEventListener("wheel", e => { e.preventDefault(); const p = pagePoint(e); if (p) send([{ type: "mouse", action: "wheel", ...p, dx: e.deltaX, dy: e.deltaY }]); }, { passive: false });
    img.addEventListener("contextmenu", e => e.preventDefault());
    img.addEventListener("keydown", e => { e.preventDefault(); send([{ type: "key", key: e.key, code: e.code, keyCode: e.keyCode, modifiers: MODS(e) }]); });
    img.addEventListener("paste", e => { const text = e.clipboardData?.getData("text"); if (text) { e.preventDefault(); send([{ type: "text", text }]); } });
    const nav = args => call("view.navigate", { window: view.window, tab: view.tab, ...args }).then(() => { view.seq = undefined; }, fail);
    $("liveBack").onclick = () => nav({ action: "back" });
    $("liveForward").onclick = () => nav({ action: "forward" });
    $("liveReload").onclick = () => nav({ action: "reload" });
    $("liveUrl").onkeydown = e => { if (e.key === "Enter" && $("liveUrl").value.trim()) { nav({ url: $("liveUrl").value.trim() }); img.focus(); } };
    $("liveNewTab").onclick = () => call("view.tab", { window: view.window, action: "new" }).then(r => { view.tab = r.targetId; view.seq = undefined; return refresh(); }, fail);
    $("liveResume").onclick = () => call("handoff.resume", { window: view.window, tab: view.tab }).then(refresh, fail);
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

  function download(text, name) {
    const a = el("a", { href: URL.createObjectURL(new Blob([text], { type: "text/plain" })), download: name });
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
    const exportAs = format => call("cookies.export", { id: selected, format }).then(r => {
      download(r.text, `${current().name.replace(/[^\w.-]+/g, "_")}-cookies.${format === "netscape" ? "txt" : "json"}`);
      $("cookieResult").textContent = t("rb.cookies.exported", { n: r.count });
    }, fail);
    $("exportJson").onclick = () => exportAs("json");
    $("exportNetscape").onclick = () => exportAs("netscape");
    $("importButton").onclick = () => $("importFile").click();
    $("importFile").onchange = async () => {
      const file = $("importFile").files[0];
      $("importFile").value = "";
      if (!file) return;
      call("cookies.import", { id: selected, text: await file.text() }).then(r => { $("cookieResult").textContent = t("rb.cookies.imported", { n: r.imported }); }, fail);
    };
    $("clearCookies").onclick = async () => {
      if (await ask({ title: t("rb.cookies.clear"), text: t("rb.cookies.clearConfirm", { name: current().name }), ok: t("rb.cookies.clear"), danger: true }))
        call("cookies.clear", { id: selected }).then(() => { $("cookieResult").textContent = t("rb.cookies.cleared"); }, fail);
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
    addEventListener("pkm:locale", render);
    addEventListener("message", e => { if (e.data?.type === "pkm.surface" && String(e.data.surface ?? "").startsWith("launch:")) { const i = state?.identities.find(x => x.name === e.data.surface.slice(7)); if (i) { selected = i.id; render(); } } });
  }

  wire();
  wireLive();
  PKM.onShow?.(() => { if (part === "live") startLive(); });
  refresh();
  setInterval(() => { if (!document.hidden && $("dialog").hidden) refresh(); }, 3000);
})();
