// My browser (pkm.realbrowser): the control panel of the user's extra browsers. On a computer with a desktop each one is
// its own real window and this page only says what it shows; the page itself is shown here (the live view) where there is
// no window to look at. Everything goes to the view's own plugin through PKM.capability. In the code a browser of the
// user is an "identity" (its profile, settings and window), the word agents' tools use too.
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
  let part = "page";
  let draftSites = [];
  let live = null;
  let peers = null;
  const view = { tab: null, seq: undefined, running: false, window: null, tabs: null, closed: 0, fitSent: null };
  const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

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
      $("dialog").onkeydown = e => {
        if (e.key === "Escape") { e.preventDefault(); done(false); }
        else if (e.key === "Enter" && e.target.matches("#dialogBody input:not([type=checkbox])")) { e.preventDefault(); done(true); }
      };
    });
  }

  const field = (label, control) => el("div", { className: "pkm-field" }, el("label", { textContent: label }), control);
  const option = (value, text, selectedValue) => el("option", { value, textContent: text, selected: value === selectedValue });
  const permissionOptions = (select, value) => select.replaceChildren(...["ask", "allow", "block"].map(v => option(v, t(`rb.perm.${v}`), value)));
  const countryName = code => { try { return new Intl.DisplayNames([document.documentElement.lang || "en"], { type: "region" }).of(code); } catch { return code; } };
  const countryOptions = (select, value) => select.replaceChildren(option("", t("rb.pretend.none"), value ?? ""),
    ...[...state.countries].sort((a, b) => countryName(a.code).localeCompare(countryName(b.code))).map(c => option(c.code, countryName(c.code), value)));

  /** Browsers of which he was just told that their sign-ins are written down first. */
  const told = new Set();
  // ---- data ----
  // The view asks every few seconds; it draws only when the answer differs (a form the user was typing in is filled later).
  let stateText = "", formsBehind = false;
  async function refresh() {
    let next;
    try { next = await call("state", { lang: document.documentElement.lang }); } catch (error) { return fail(error); }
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
  /** What the page shows beyond the state, while it shows. */
  function tick() {
    const w = windowOf(current());
    if (!document.hidden && w && part === "page" && !looksHere(w)) ownWindow(w);
    if (!document.hidden && part === "lists") void loadLists();
  }
  const current = () => state?.identities.find(i => i.id === selected) ?? null;
  const windowOf = identity => state.windows.find(w => w.identityId === identity?.id) ?? null;

  // ---- render ----
  // Access an agent asked for: the global approval with Allow / Deny / Details (PKM.approvalBanner), above everything;
  // allowed, the plugin makes the grant for its time (the same as Allow agents below).
  const accessBanners = new Map();
  const accessBanner = (box, a, more) => {
    const i = state.identities.find(x => x.id === a.identityId);
    return PKM.approvalBanner(box, { id: a.approvalId, ...more, ...(i ? { message: `${t(`rb.asks.${a.kind}`, { actor: actorName(a.actor), name: i.name, n: a.minutes })} ${agentsMean(i)}` } : {}) });
  };
  /** What allowing agents means, in the words of the permission itself. */
  const agentsMean = i => [t(i.account ? "rb.agents.meanAs" : "rb.agents.mean", { account: i.account }), i.program.signsIn ? t("rb.agents.meanEdge") : ""].filter(Boolean).join(" ");
  function renderAccess() {
    const box = $("access");
    const pending = state?.accessRequests ?? [];
    for (const [id, b] of accessBanners) if (!pending.some(a => a.approvalId === id)) { b.destroy(); accessBanners.delete(id); }
    for (const a of pending) if (!accessBanners.has(a.approvalId)) accessBanners.set(a.approvalId, accessBanner(box, a, { onDecided: () => setTimeout(refresh, 300) }));
    box.hidden = !pending.length;
  }
  function render() {
    if (!state) return;
    formsBehind = false;
    renderAccess();
    for (const i of state.identities) { if (i.saving && !told.has(i.id)) PKM.toast(t("rb.mode.saving", { name: i.name })); if (i.saving) told.add(i.id); else told.delete(i.id); }
    renderList();
    renderEngine();
    const identity = current();
    document.body.classList.toggle("rb-none", !state.identities.length);
    $("empty").hidden = !!state.identities.length || !$("engineBanner").hidden;
    $("detail").hidden = !identity;
    if (identity) renderDetail(identity);
    tick();
  }

  function renderList() {
    $("count").textContent = String(state.identities.length);
    $("list").replaceChildren(...state.identities.map(i => {
      const w = windowOf(i) ?? i.byHand;
      const item = el("li", { className: `pkm-tree-item${i.id === selected ? " active" : ""}`, tabIndex: 0 },
        el("span", { className: `pkm-dot ${w ? "ok" : "idle"}`, title: t(w ? "rb.state.open" : "rb.state.closed") }),
        el("span", { className: "pkm-title", textContent: i.name }),
        ...(i.burn || agentsOf(i).length ? [el("span", {}, i.burn ? el("span", { className: "codicon codicon-flame", title: t("rb.private") }) : null,
          agentsOf(i).length ? el("span", { className: "codicon codicon-robot", title: t("rb.agentActive") }) : null)] : []),
        ...(i.usedBy ? [el("span", { className: "codicon codicon-plug", title: t("rb.usedBy", { name: userName(i) }) })] : []),
        el("span", { className: "pkm-meta", textContent: i.program.name }), modeOf(i) && !i.usedBy ? modeButton(el("button", { type: "button", className: "pkm-btn icon rb-mode" }), i) : null);
      item.onclick = () => { if (selected !== i.id) { selected = i.id; live = null; draftSites = []; } render(); };
      item.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); item.onclick(); } };
      return item;
    }));
  }
  // ---- what this browser is for agents: three states, by the same names as at the browser itself ----
  const frontOf = w => w?.tabs.find(x => x.active) ?? w?.tabs[0];
  const modeOf = i => i.byHand ? "hand" : !windowOf(i) ? null : frontOf(windowOf(i))?.hidden ? "blind" : "help";
  const modeIcon = mode => el("span", { className: mode === "hand" ? "rb-lid" : `codicon codicon-${mode === "blind" ? "eye-closed" : "eye"}` });
  /** The eye: what is so, and one click to the three choices. */
  function modeButton(b, i, words) {
    const mode = modeOf(i), name = t(`rb.mode.${mode}`);
    b.dataset.mode = mode;
    b.replaceChildren(...[modeIcon(mode), words ? el("span", { textContent: name }) : null, words ? el("span", { className: "codicon codicon-chevron-down" }) : null].filter(Boolean));
    b.title = words ? t("rb.mode.change") : `${name}. ${t("rb.mode.change")}`;
    b.setAttribute("aria-label", `${name}. ${t("rb.mode.change")}`);
    b.setAttribute("aria-haspopup", "menu");
    b.onclick = event => { event.stopPropagation(); openMode(b, i); };
    return b;
  }
  function openMode(b, { id }) {
    const i = state.identities.find(x => x.id === id);
    if (!i || !modeOf(i)) return;
    const mode = modeOf(i), w = windowOf(i), tab = frontOf(w)?.targetId, hide = on => call("tab.hide", { window: w.windowId, tab, on }), again = t(i.careful ? "rb.mode.careful" : "rb.mode.again"), apart = [again, i.emulation.country ? t("rb.hand.noPretend", { country: countryName(i.emulation.country) }) : ""].filter(Boolean).join(" ");
    const to = f => () => { toldOf(i, "hand"); toldOf(i, "help"); return f().then(refresh, fail); };
    openMenu(b, [
      { label: t("rb.mode.help"), icon: "eye", checked: mode === "help", ...(mode === "hand" ? { hint: again } : {}), disabled: mode === "hand" && state.remote, run: mode === "help" ? undefined : to(() => mode === "hand" ? call("control", { identity: i.id }) : hide(false)) },
      { label: t("rb.mode.blind"), icon: "eye-closed", checked: mode === "blind", disabled: mode === "hand" || !tab, run: mode === "blind" ? undefined : to(() => hide(true)) },
      { label: t("rb.mode.hand"), checked: mode === "hand", ...(mode !== "hand" ? { hint: apart } : {}), disabled: mode !== "hand" && (state.remote || !state.display || !!i.usedBy || !!i.burn), run: mode === "hand" ? undefined : to(() => call("byhand", { identity: i.id })) },
    ], true);
  }
  /** Said once for each of the two ways a browser opens: which it is, and where to change it. */
  function toldOf(i, which) { if (layout.seen.includes(which)) return; layout.seen.push(which); void call("layout.set", { seen: which }).catch(() => {}); }
  /** A window that opened again without all of its pages: never silently. */
  function renderLost(i) {
    const l = i.pages;
    $("eyeOld").hidden = !i.eyeOld;
    $("lost").hidden = !l;
    if (!l) return;
    setText($("lostText"), l.missing ? t("rb.lost.some", { n: l.missing }) : l.count ? t("rb.lost.maybe", { n: l.count }) : t("rb.lost.unknown"));
    $("lostShow").hidden = !l.count;
    $("lostShow").onclick = async () => {
      const { urls } = await call("pages.get", { identity: i.id }), boxes = urls.map(url => ({ url, box: el("input", { type: "checkbox", checked: !!l.missing }) }));
      if (!await ask({ title: t("rb.lost.title"), ok: t("rb.lost.open"), body: boxes.map(({ url, box }) => el("label", { className: "pkm-check" }, box, el("span", { className: "rb-trunc", textContent: url, title: url }))) })) return;
      await call("pages.open", { identity: i.id, urls: boxes.filter(b => b.box.checked).map(b => b.url) }).catch(fail);
      await call("pages.done", { identity: i.id }).then(refresh, fail);
    };
    $("lostDone").onclick = () => call("pages.done", { identity: i.id }).then(refresh, fail);
  }
  function renderMode(i) {
    const mode = modeOf(i), which = mode === "hand" ? "hand" : "help", first = !!mode && !i.usedBy && !layout.seen.includes(which);
    $("mode").hidden = !mode || !!i.usedBy;
    if (!$("mode").hidden) { const shown = `${i.id} ${mode} ${document.documentElement.lang}`; if ($("mode").dataset.shown !== shown) { modeButton($("mode"), i, true); $("mode").dataset.shown = shown; } }
    $("firstMode").hidden = !first;
    if (!first) return;
    setText($("firstModeText"), t(which === "help" ? "rb.mode.first.help" : state.eye && !state.remote ? "rb.mode.first.hand" : "rb.mode.first.handHere"));
    $("firstModeOk").onclick = () => { toldOf(i, which); renderMode(i); };
  }
  /** The plugin a browser is for. */
  const userName = i => ({ "pkm.teams": "Teams" })[i.usedBy] ?? i.usedBy;
  const agentsOf = i => state.grants.filter(g => g.identityId === i.id);

  // Only where there is nothing to open a browser with: no Chrome, Edge or Chromium, and no downloaded engine.
  function renderEngine() {
    const e = state.engine, busy = e.download && ["downloading", "verifying", "unpacking"].includes(e.download.phase);
    $("engineBanner").hidden = !busy && (e.installed || !e.supported || (state.identities.length ? state.identities.every(i => i.opensWith) : state.systemBrowsers.length > 0));
    $("engineInfo").textContent = t("rb.engine.info", { name: e.name, version: e.version, download: size(e.downloadBytes), disk: size(e.diskBytes) });
    $("engineDownloadText").textContent = t("rb.engine.download", { size: size(e.downloadBytes) });
    $("engineDownload").disabled = !!busy;
    $("engineProgress").hidden = !busy;
    if (busy) {
      $("engineBar").style.width = `${Math.round(100 * e.download.received / Math.max(1, e.download.total))}%`;
      $("engineInfo").textContent = t(`rb.engine.phase.${e.download.phase}`, { done: size(e.download.received), total: size(e.download.total) });
    } else if (e.download?.phase === "failed") $("engineInfo").textContent = t("rb.engine.failed", { error: e.download.error ?? "" });
  }

  function renderDetail(i) {
    const w = windowOf(i);
    setText($("name"), i.name);
    $("name").title = i.name;
    $("usedBy").hidden = !i.usedBy;
    if (i.usedBy) setText($("usedBy"), t("rb.usedBy.text", { name: userName(i) }));
    $("state").hidden = $("close").hidden = !w && !i.byHand;
    $("headProgram").hidden = !w && !i.byHand;
    for (const b of [$("headProgram"), $("startProgram")]) {
      const text = JSON.stringify([i.program.name, i.account, document.documentElement.lang]);
      if (b.dataset.shown === text) continue;
      b.dataset.shown = text;
      b.replaceChildren(el("span", { textContent: i.program.name }), el("span", { className: "codicon codicon-chevron-down" }));
      b.title = [t("rb.program.change"), i.account ? t("rb.program.account", { name: i.program.name, account: i.account }) : ""].filter(Boolean).join("\n");
      b.setAttribute("aria-label", `${i.program.name}. ${t("rb.program.change")}`);
    }
    // Whose sign-ins it starts with: the browser's own account when it has one, else what the program does by itself.
    setText($("account"), i.account ? t("rb.program.account", { name: i.program.name, account: i.account }) : i.program.signsIn ? t("rb.program.signsIn") : "");
    const e = i.emulation, disguised = !!(e.country || e.locale || e.languages?.length || e.timezone || e.geolocation);
    $("pretend").hidden = !disguised;
    if (disguised) setText($("pretendText"), e.country ? t("rb.pretend.is", { country: countryName(e.country) }) : t("rb.pretend.other"));
    for (const s of document.querySelectorAll(".rb-part")) s.hidden = s.dataset.part !== part;
    renderMode(i);
    renderLost(i);
    renderLabel(i, w);
    renderAgentBar(i, w);
    renderStart(i, w);
    renderLive(i, w);
    renderAnswer(i);
    renderLocation(i);
    renderChecks(i, w);
    renderAudio(i);
    renderAgents(i, w);
    renderAbout(i, w);
    renderSteps(i, w);
    renderInspector();
  }

  // ---- lists of pages ----
  const listed = { id: null, state: "", text: "", table: null, busy: false };
  async function loadLists() {
    const i = current();
    if (!i || listed.busy) return;
    listed.busy = true;
    try {
      let d = await call("lists.get", { identity: i.id, ...(listed.id ? { list: listed.id, count: 500, ...(listed.state ? { state: listed.state } : {}) } : {}) });
      if (i.id !== current()?.id) return;
      if (!d.lists.some(l => l.id === listed.id)) { listed.id = d.lists[0]?.id ?? null; listed.state = ""; if (listed.id) d = await call("lists.get", { identity: i.id, list: listed.id, count: 500 }); }
      const text = JSON.stringify([i.id, i.byHand, listed.id, listed.state, d, document.documentElement.lang]);
      if (text !== listed.text) { listed.text = text; drawLists(i, d); }
    } catch (error) { fail(error); } finally { listed.busy = false; }
  }
  const listWhy = x => x.why ? t(`rb.list.why.${x.why}`, { detail: x.detail ?? "" }) : "";
  /** It works in a window that agents can use; when it is his by hand, he is asked in one line. */
  async function listWindow() {
    const i = current();
    if (!i.byHand) return true;
    if (!await ask({ title: t("rb.mode.help"), text: t(i.careful ? "rb.mode.careful" : "rb.hand.back.text"), ok: t("rb.mode.help") })) return false;
    try { await call("control", { identity: i.id }); await refresh(); return true; } catch (error) { fail(error); return false; }
  }
  const listDo = (method, args = {}) => async () => {
    if (!["lists.pause", "lists.skip", "lists.delete"].includes(method) && !await listWindow()) return;
    await call(method, { list: listed.id, ...args }).then(loadLists, fail);
  };
  function listRow(l, x) {
    const acts = el("div", { className: "rb-acts" }), own = !x.behind, kind = { read: "rb-ok", refused: "rb-err", failed: "rb-err" }[x.state] ?? "";
    if (x.state === "yours" && own) acts.append(icon("link-external", t("rb.list.open"), listDo("lists.visit", { n: x.n })));
    if (["yours", "refused", "failed", "skipped"].includes(x.state) && own && x.why !== "robots") acts.append(icon("refresh", t("rb.list.again"), listDo("lists.again", { n: x.n })));
    if (x.state === "yours" && own) acts.append(icon("circle-slash", t("rb.list.skip"), listDo("lists.skip", { n: x.n })));
    if (x.state === "read") acts.append(icon("note", t("rb.list.text"), () => call("lists.text", { list: l.id, n: x.n }).then(({ page }) => page && ask({ title: page.title || x.url, ok: t("rb.list.close"), body: [el("textarea", { className: "pkm-textarea rb-list-text", readOnly: true, value: page.text })] }), fail)));
    const said = [t(`rb.list.state.${x.state}`), x.behind ? t("rb.list.behind") : listWhy(x), x.cookies === "answered" ? t("rb.list.cookie") : "", x.passed ? t("rb.list.passed") : ""].filter(Boolean).join(" · ");
    return el("tr", {}, td(x.url.replace(/^https?:\/\/(www\.)?/, ""), { className: "rb-cell", title: x.url }), td(said, { className: kind }), td(x.guard ?? ""), td(x.title ?? "", { className: "rb-cell", title: x.title ?? "" }), el("td", {}, acts));
  }
  function drawLists(i, d) {
    const l = d.lists.find(x => x.id === listed.id), lang = document.documentElement.lang;
    $("listPick").hidden = !l;
    $("listPick").replaceChildren(...d.lists.map(x => option(x.id, `${x.name} · ${dateOf(x.createdAt)}`, listed.id)));
    $("listHint").hidden = !!l;
    $("listBox").hidden = !l;
    if (!l) return;
    const c = l.counts, over = l.pages - c.waiting - c.reading, guards = l.guards.map(g => t("rb.list.guard", g)).join(", ");
    $("listBar").replaceChildren(...[["ok", c.read], ["warn", c.yours], ["err", c.refused + c.failed], ["idle", c.skipped]].map(([k, n]) => { const b = el("i", { className: k }); b.style.width = `${100 * n / l.pages}%`; return b; }));
    setText($("listNow"), l.state === "running" ? t("rb.list.now", { n: over, of: l.pages, min: l.minutes || 1 }) : l.state === "done" ? t("rb.list.done", { n: c.read, of: l.pages })
      : [t("rb.list.paused", { n: over, of: l.pages }), l.why === "error" ? l.detail ?? "" : l.why && l.why !== "you" ? t(`rb.list.rest.${l.why}`) : ""].join(" "));
    $("listPause").hidden = l.state !== "running";
    $("listGo").hidden = l.state !== "paused";
    $("listYours").hidden = !c.yours;
    setText($("listYoursText"), t("rb.list.yours", { n: c.yours, sites: l.asks }));
    $("listStates").replaceChildren(...["", "read", "yours", "refused", "failed", "skipped", "waiting"].filter(s => !s || c[s] || s === listed.state).map(s => {
      const b = el("button", { type: "button", className: "pkm-chip", textContent: `${t(`rb.list.state.${s || "all"}`)} ${s ? c[s] : l.pages}` });
      b.setAttribute("aria-pressed", String(s === listed.state));
      b.onclick = () => { listed.state = s; void loadLists(); };
      return b;
    }));
    setText($("listGuards"), [l.cookies ? t("rb.list.cookies", { n: l.cookies }) : "", guards ? t("rb.list.guards", { list: guards }) : ""].filter(Boolean).join(" "));
    $("listGuards").hidden = !$("listGuards").textContent;
    if (listed.table?.lang !== lang) {
      listed.table = Object.assign(rowTable([t("rb.list.address"), t("rb.list.result"), t("rb.list.guardedBy"), t("rb.list.titleCol"), ""], t("rb.list.none")), { lang });
      $("listRows").replaceChildren(...listed.table.nodes);
    }
    setText($("listMore"), d.total > d.rows.length ? t("rb.list.more", { n: d.rows.length, of: d.total }) : "");
    listed.table.sync(d.rows.map(x => ({ key: `${l.id} ${x.n}`, text: JSON.stringify([x, !!i.byHand]), make: () => listRow(l, x) })));
  }
  async function newList() {
    const i = current(), name = el("input", { className: "pkm-input", maxLength: 80 }), text = el("textarea", { className: "pkm-textarea rb-list-text", placeholder: "https://…" }), says = el("p", { className: "pkm-muted" });
    let last = 0, later = null;
    const look = async (body, table) => {
      const n = ++last, r = body.trim() ? await call("lists.look", { text: body, table }).catch(() => null) : null;
      if (n !== last) return;
      if (table && r) text.value = r.urls.join("\n");
      says.textContent = r ? [t("rb.list.found", { n: r.pages, sites: r.sites }), r.twice ? t("rb.list.twice", { n: r.twice }) : "", r.more ? t("rb.list.most", { n: r.more, of: r.pages }) : ""].filter(Boolean).join(" ") : body.trim() ? t("rb.list.no") : "";
      $("dialogOk").disabled = !r;
    };
    text.setAttribute("aria-label", t("rb.list.address"));
    text.oninput = () => { clearTimeout(later); later = setTimeout(() => look(text.value, false), 250); };
    const file = el("button", { type: "button", className: "pkm-btn", textContent: t("rb.list.file") });
    file.onclick = () => $("listFile").click();
    $("listFile").onchange = async () => {
      const f = $("listFile").files[0];
      $("listFile").value = "";
      if (!f) return;
      if (!name.value) name.value = f.name.replace(/\.\w+$/, "").slice(0, 80);
      await look(await f.text(), true);
    };
    const hints = [i.account || i.program.signsIn ? t("rb.list.signedIn") : "", i.cookieAnswer && i.cookieAnswer !== "ask" ? "" : t("rb.list.cookieHint")].filter(Boolean).join(" ");
    const asked = ask({ title: t("rb.list.new"), text: hints, ok: t("rb.list.start"), body: [text, el("div", { className: "rb-row" }, file, says), field(t("rb.list.name"), name)] });
    $("dialogOk").disabled = true;
    text.focus();
    const yes = await asked;
    $("dialogOk").disabled = false;
    if (!yes || !await listWindow()) return;
    try {
      const l = await call("lists.create", { identity: i.id, name: name.value, text: text.value });
      Object.assign(listed, { id: l.id, state: "" });
      await loadLists();
      void refresh();
    } catch (error) { fail(error); }
  }
  /** For a table program: one line an address. A cell that begins like a formula stays words. */
  async function saveList() {
    const { lists: all, rows } = await call("lists.get", { identity: selected, list: listed.id, count: 2000 }), l = all.find(x => x.id === listed.id);
    const cell = v => { const s = String(v ?? "").replace(/\s+/g, " "); return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`; };
    const heads = ["address", "result", "why", "guardedBy", "cookieCol", "titleCol", "when"].map(k => t(`rb.list.${k}`));
    const lines = rows.map(x => [x.url, t(`rb.list.state.${x.state}`), x.behind ? t("rb.list.behind") : listWhy(x), x.guard, x.cookies ? t(x.cookies === "answered" ? "rb.list.cookie" : "rb.list.cookieOpen") : "", x.title, x.at ? new Date(x.at).toISOString() : ""]);
    download(`\ufeff${[heads, ...lines].map(r => r.map(cell).join(",")).join("\r\n")}\r\n`, `${l.name.replace(/[^\p{L}\p{N}._-]+/gu, "_")}.csv`, "text/csv");
  }
  function wireLists() {
    $("listNew").onclick = newList;
    $("listPick").onchange = () => { Object.assign(listed, { id: $("listPick").value, state: "" }); void loadLists(); };
    for (const [id, method] of [["listPause", "lists.pause"], ["listGo", "lists.start"], ["listSkipAll", "lists.skip"]]) $(id).onclick = () => listDo(method)();
    $("listSave").onclick = () => saveList().catch(fail);
    $("listDelete").onclick = async () => { if (await ask({ title: t("rb.list.delete"), text: t("rb.list.deleteText"), ok: t("rb.delete"), danger: true })) await listDo("lists.delete")(); };
  }

  // Closed: one button. On a computer without a desktop the pages show here, or on another computer of the user.
  function renderStart(i, w) {
    $("start").hidden = !!w || !!i.byHand;
    $("handWindow").hidden = !i.byHand;
    // The test build of Chromium says so to every site; an installed one is a normal browser for them.
    const better = i.byHand && i.program.id === "bundled" && state.programs.find(p => p.id !== "bundled" && p.path);
    $("handHint").hidden = !better;
    if (better) setText($("handHint"), t("rb.hand.testing", { name: i.program.name, to: better.name }));
    if (w || i.byHand) return;
    $("open").disabled = !i.opensWith || !!view.opening;
    setText($("startText"), view.opening ? t("rb.opening") : [i.opensWith ? "" : t("rb.program.gone", { name: i.program.name }), state.display ? "" : t("rb.start.noDesktop")].filter(Boolean).join(" "));
    if (!state.display && !peers) {
      peers = [];
      call("portal.targets").then(r => { peers = r.peers; render(); }, () => {});
    }
    $("peers").replaceChildren(...(state.display ? [] : peers ?? []).map(p => el("button", { type: "button", className: "pkm-btn", textContent: t("rb.portal.open", { name: p.alias }),
      onclick: () => call("portal.open", { node: p.node }).then(() => PKM.toast(t("rb.portal.opened", { name: p.alias })), fail) })));
  }

  // ---- his own steps: recorded by his click, repeated with other values ----
  const rec = { now: null, run: null, list: null, one: null, values: {}, last: null, timer: null, open: new Set(), pictures: new Map(), shown: "" };
  const stepName = s => { const n = s.target?.name || s.target?.near || s.target?.row?.key || s.target?.field || ""; return plainText(n).slice(0, 80); };
  /** `{{Job name}}`: what it was when it was recorded, or what stands in the field now. */
  const plainText = x => String(x ?? "").replace(/\{\{([^{}]+)\}\}/g, (all, key) => { const p = rec.one?.params.find(q => q.key === key); return rec.values[key] ?? p?.example ?? all; });
  function stepText(s) {
    const a = s.do.action, name = stepName(s), v = { name: name || t("rb.step.nameless") };
    if (s.do.tool === "navigate") return typeof a === "string" ? t(`rb.step.${a}`) : t("rb.step.open", { address: plainAddress(plainText(s.do.url)) });
    if (s.do.tool === "tab") return t(a === "new" ? "rb.step.tabNew" : "rb.step.tabClose");
    if (s.do.tool === "upload") return t("rb.step.upload", { ...v, file: s.do.files.map(plainText).join(", ") });
    if (a.type === "type") return a.secret ? t("rb.step.secret", v) : t("rb.step.type", { ...v, text: plainText(a.text).slice(0, 120) });
    if (a.type === "choose") return t("rb.step.choose", { ...v, option: plainText(a.option) });
    if (a.type === "keypress") return t("rb.step.key", { keys: a.keys.map(k => k[0] + k.slice(1).toLowerCase()).join("+") });
    return t({ double_click: "rb.step.double", right_click: "rb.step.right" }[a.type] ?? "rb.step.click", v);
  }
  const running = () => rec.run && rec.run.state !== "over" && rec.run.window === windowOf(current())?.windowId;
  async function pollSteps() {
    clearTimeout(rec.timer);
    if (document.hidden || !state) { rec.timer = setTimeout(pollSteps, 2000); return; }
    const before = JSON.stringify([rec.now, rec.run]);
    try {
      const s = await call("record.state"), ended = rec.now && !s.recording ? rec.now.id : null;
      rec.now = s.recording;
      if (s.run) rec.run = s.run; else if (running()) rec.run = await call("record.run", { run: rec.run.run });
      // What he said at the end is understood a moment later: then it stands there too.
      if (rec.writing && !s.writing && rec.one?.id === rec.writing) void changeSteps("record.get", {});
      rec.writing = s.writing ?? null;
      if (ended) { rec.list = null; rec.shown = ""; if (part === "steps") await openSteps(ended); }
    } catch { /* the next time */ }
    if (JSON.stringify([rec.now, rec.run]) !== before) { const i = current(); if (i) renderSteps(i, windowOf(i)); }
    rec.timer = setTimeout(pollSteps, rec.now || rec.writing || running() ? 700 : 2500);
  }
  async function openSteps(id) {
    rec.one = id ? await call("record.get", { id }).catch(e => { fail(e); return null; }) : null;
    rec.values = {}; rec.last = null; rec.shown = ""; rec.open.clear(); rec.pictures.clear();
    if (current()) renderSteps(current(), windowOf(current()));
  }
  function renderSteps(i, w) {
    const mine = rec.now && rec.now.window === w?.windowId ? rec.now : null;
    $("recordBar").hidden = !mine;
    if (mine) {
      setText($("recordText"), mine.state === "paused" ? t(mine.why === "you" ? "rb.rec.paused" : `rb.rec.why.${mine.why}`) : t("rb.rec.on", { n: mine.steps }));
      const mic = mine.mic === "on" ? "on" : mine.mic === "starting" ? "starting" : "off";
      setText($("recordMicText"), t(`rb.rec.mic.${mic}`));
      $("recordMic").setAttribute("aria-pressed", String(mic !== "off"));
      $("recordMic").classList.toggle("danger", mic === "on");
      $("recordMic").title = t("rb.rec.mic.title");
      const say = x => (/^zh/i.test(document.documentElement.lang) ? x?.["zh-hans"] : x?.en) ?? "";
      $("recordThere").hidden = $("recordAlone").hidden = !mine.offer; $("recordMic").hidden = !!mine.offer;
      if (mine.offer) { setText($("recordText"), say(mine.offer.text)); $("recordThere").title = mine.offer.lines.map(say).join("\n"); }
      else if (mine.silent) setText($("recordText"), say(mine.silent));
      if (mine.place && mic === "on") { setText($("recordMicText"), `${t("rb.rec.mic.on")} → ${mine.place.at === "server" ? mine.place.name : mine.place.at === "here" ? t("rb.rec.here") : t("rb.rec.away", { name: mine.place.name })}`); $("recordMic").title = [t("rb.rec.mic.title"), ...mine.place.lines.map(say)].join("\n"); }
      if (mine.deaf) setText($("recordText"), t(`rb.rec.deaf.${mine.deaf}`));
      setText($("recordPause"), t(mine.why === "you" ? "rb.rec.resume" : "rb.rec.pause"));
    }
    if (part !== "steps") return;
    if (!rec.list) { rec.list = []; call("record.list").then(r => { rec.list = r.recordings; renderSteps(i, windowOf(i)); }, fail); }
    $("recordStart").disabled = !!rec.now || running() || !!i.burn || !!i.usedBy;
    const one = rec.one?.identityId === i.id ? rec.one : null, list = rec.list.filter(r => r.identityId === i.id && r.id !== rec.now?.id);
    $("stepsAll").hidden = !!one; $("stepsOne").hidden = !one;
    if (!one) {
      syncRows($("recorded"), list.map(r => ({ key: r.id, text: JSON.stringify([r, document.documentElement.lang]), make: () => {
        const row = el("li", { className: "rb-line", tabIndex: 0 }, el("span", { className: "pkm-title rb-grow", textContent: r.title || r.site || t("rb.rec.untitled") }), el("span", { className: "pkm-meta", textContent: `${t("rb.rec.steps", { n: r.steps })} · ${when(r.startedAt)}` }));
        row.onclick = () => openSteps(r.id);
        row.onkeydown = e => { if (e.key === "Enter") row.onclick(); };
        return row;
      } })));
      return;
    }
    setText($("stepsTitle"), one.title || rec.list.find(r => r.id === one.id)?.site || t("rb.rec.untitled"));
    const run = rec.run?.recording === one.id ? rec.run : null, busy = running();
    $("stepsRun").disabled = busy || !!rec.now || !one.steps.length;
    $("stepsHalt").hidden = !busy;
    renderOutcome(one, run);
    renderRecipe(one);
    // It ended well: whether that was with other values is known in the recording.
    if (run?.state === "over" && rec.proved !== run.run) { rec.proved = run.run; if (run.outcome?.status === "completed") void changeSteps("record.get", {}); }
    const shown = JSON.stringify([one, rec.values, [...rec.open], run?.state === "running" ? run.index : -1, document.documentElement.lang, rec.pictures.size]);
    if (rec.shown === shown) return;
    rec.shown = shown;
    drawValues(one);
    $("stepsList").replaceChildren(...one.steps.map((s, n) => {
      const isOpen = rec.open.has(s.id), line = el("div", { className: "rb-line" }, el("span", { className: "pkm-meta", textContent: String(n + 1) }), el("span", { className: "pkm-title rb-grow", textContent: stepText(s) }),
        s.risk ? el("span", { className: "pkm-chip warn", textContent: t("rb.rec.asks"), title: t("rb.rec.asks.title") }) : null, s.weak ? el("span", { className: "pkm-chip warn", textContent: t("rb.rec.weak"), title: t(`rb.rec.weak.${s.weak}`) }) : null,
        s.picture ? icon("device-camera", t(isOpen ? "rb.rec.picture.hide" : "rb.rec.picture"), async () => {
          if (isOpen) rec.open.delete(s.id);
          else { rec.open.add(s.id); if (!rec.pictures.has(s.id)) { const r = await call("record.picture", { id: one.id, step: s.id }).catch(() => null); rec.pictures.set(s.id, r?.data ? `data:${r.mime};base64,${r.data}` : ""); } }
          renderSteps(i, windowOf(i));
        }) : null,
        s.do.tool === "navigate" && s.do.url ? icon("edit", t("rb.rec.step.address"), async () => { const input = el("input", { className: "pkm-input", value: plainText(s.do.url) }); if (await ask({ title: t("rb.rec.step.address"), ok: t("rb.save"), body: [input] })) await changeSteps("record.step.address", { step: s.id, address: input.value }); }) : null,
        icon("comment", t("rb.note.add"), () => addNote(s)),
        icon("close", t("rb.rec.step.remove"), async () => { rec.list = null; await changeSteps("record.step.remove", { step: s.id }); }));
      const src = isOpen && rec.pictures.get(s.id), box = s.picture?.box, pct = x => `${Math.round(x * 1000) / 10}%`, frame = src && box ? el("i") : null;
      if (frame) Object.assign(frame.style, { left: pct(box[0]), top: pct(box[1]), width: pct(box[2]), height: pct(box[3]) });
      const li = el("li", { className: run?.state === "running" && run.index === n ? "now" : "" }, line, src ? el("figure", {}, el("img", { src, alt: "" }), frame) : null, ...one.notes.filter(x => x.step === s.id).map(noteLine));
      return li;
    }), ...(one.notes.some(x => !x.step) ? [el("li", { className: "rb-free" }, el("span", { className: "pkm-meta", textContent: t("rb.note.free") }), ...one.notes.filter(x => !x.step).map(noteLine))] : []));
  }
  /** One change to the recording that is open; the view shows what became of it. */
  async function changeSteps(method, args) {
    try { rec.one = await call(method, { id: rec.one.id, ...args }); } catch (error) { fail(error); }
    rec.shown = "";
    if (current()) renderSteps(current(), windowOf(current()));
  }
  async function addNote(s) {
    const text = el("textarea", { className: "pkm-textarea rb-list-text", maxLength: 2000 });
    text.setAttribute("aria-label", t("rb.note.add"));
    const asked = ask({ title: t("rb.note.add"), text: t("rb.note.why"), ok: t("rb.save"), body: [text] });
    text.focus();
    if (await asked && text.value.trim()) await changeSteps("record.note", { step: s.id, text: text.value });
  }
  /** What he typed and chose: different each time, or always the same; under his own name for it. */
  function drawValues(one) {
    const own = one.params.filter(p => !p.secret && p.from !== "address"), text = JSON.stringify([one.id, own, document.documentElement.lang]);
    $("stepsAsk").hidden = !own.length;
    if ($("stepsValues").dataset.shown === text) return;
    $("stepsValues").dataset.shown = text;
    $("stepsValues").replaceChildren(...own.map(p => {
      const input = el("input", { className: "pkm-input", value: rec.values[p.key] ?? (p.from === "file" ? "" : p.example), placeholder: p.from === "file" ? t("rb.rec.file", { name: p.example }) : "", id: `value-${p.key}` });
      const each = el("input", { type: "checkbox", checked: p.ask });
      each.onchange = () => { delete rec.values[p.key]; void changeSteps("record.input", { was: p.was, ask: each.checked }); };
      input.oninput = () => { if (p.ask) rec.values[p.key] = input.value; };
      input.onchange = () => { if (p.ask) renderSteps(current(), windowOf(current())); else void changeSteps("record.input", { was: p.was, value: input.value }); };
      return el("div", { className: "rb-value" }, el("div", { className: "rb-line" }, el("label", { className: "rb-grow", htmlFor: input.id, textContent: p.key }),
        icon("edit", t("rb.rec.value.name"), async () => { const name = el("input", { className: "pkm-input", value: p.key, maxLength: 60 }); if (!await ask({ title: t("rb.rec.value.name"), ok: t("rb.save"), body: [name] })) return; if (p.key in rec.values) { rec.values[name.value.trim()] = rec.values[p.key]; delete rec.values[p.key]; } await changeSteps("record.input", { was: p.was, name: name.value }); })), input,
        el("label", { className: "pkm-check" }, each, el("span", { textContent: t("rb.rec.value.each") })));
    }));
  }
  /** The draft of a Recipe: whether it has proved itself, and one click that keeps it. */
  function renderRecipe(one) {
    const made = one.recipe, changed = one.tried?.changed ?? [];
    setText($("recipeText"), one.tried ? changed.length ? t("rb.recipe.tried", { names: changed.join(", ") }) : t("rb.recipe.triedSame") : t("rb.recipe.untried"));
    $("recipeText").classList.toggle("rb-ok", !!one.tried);
    setText($("recipeKeep"), t(made ? "rb.recipe.keepAgain" : "rb.recipe.keep"));
    $("recipeKeep").classList.toggle("primary", !!one.tried && !made);
    $("recipeOpen").hidden = !made;
    $("recipeKeep").hidden = !!made && !made.old;
    $("recipeOpen").onclick = () => parent.postMessage({ type: "pkm.open", url: `pkm://automation/${made.name}` }, "*");
    $("recipeKeep").disabled = !one.steps.length || !!rec.now || running();
    $("recipeKeep").onclick = async () => {
      if (!one.tried && !await ask({ title: t("rb.recipe.keep"), text: t("rb.recipe.sure"), ok: t("rb.recipe.keep") })) return;
      const before = { ...rec.values };
      rec.values = {};
      const says = one.steps.map(s => stepText(s));
      rec.values = before;
      try {
        const r = await call("record.recipe", { id: one.id, says });
        rec.one = r.recording; rec.shown = "";
        PKM.toast(r.draft ? t("rb.recipe.draft", { why: r.problems[0]?.text ?? "" }) : t("rb.recipe.kept"), r.draft ? { icon: "warning" } : {});
        renderSteps(current(), windowOf(current()));
      } catch (error) { fail(error); }
    };
  }
  /** What he said, and where it belongs: he moves it, corrects it or takes it out. */
  /** Names that were heard wrong and put right are marked; a click takes back what was heard. */
  function noteWords(x, set) {
    const out = [];
    let from = 0;
    for (const f of x.fixed ?? []) { const word = el("button", { type: "button", className: "rb-fixed", textContent: f.now, title: t("rb.note.fixed", { was: f.was }), onclick: () => set({ heard: f.at }) }); word.setAttribute("aria-label", `${f.now}: ${word.title}`); out.push(x.text.slice(from, f.at), word); from = f.at + f.now.length; }
    return [...out, x.text.slice(from)];
  }
  function noteLine(x) {
    const one = rec.one, at = one.steps.findIndex(s => s.id === x.step), late = at < 0 ? one.steps.filter(s => s.from <= x.from).length : 0, before = at < 0 ? late - 1 : at - 1, after = at < 0 ? late : at + 1;
    const set = async p => { rec.one = await call("record.note", { id: one.id, note: x.id, ...p }).catch(e => { fail(e); return rec.one; }); rec.shown = ""; renderSteps(current(), windowOf(current())); };
    return el("div", { className: "rb-line rb-note" }, el("span", { className: "rb-grow" }, "“", ...noteWords(x, set), "”"),
      before >= 0 ? icon("arrow-up", t("rb.note.up"), () => set({ step: one.steps[before].id })) : null, after < one.steps.length ? icon("arrow-down", t("rb.note.down"), () => set({ step: one.steps[after].id })) : null,
      icon("edit", t("rb.note.edit"), async () => { const input = el("input", { className: "pkm-input", value: x.text }); if (await ask({ title: t("rb.note.edit"), ok: t("rb.save"), body: [input] })) await set({ text: input.value }); }),
      icon("close", t("rb.note.remove"), () => set({ remove: true })));
  }
  /** How a repeat ended, or what it waits for, and what he can do now. */
  function renderOutcome(one, run) {
    const box = $("stepsSaid"), o = run?.outcome, go = more => call("record.replay", { window: windowOf(current()).windowId, again: run.run, values: { ...rec.values }, ...more }).then(r => { rec.run = { run: r.run, window: run.window, recording: one.id, state: "running", index: more.from, outcome: null }; pollSteps(); }, fail);
    box.hidden = !run || run.state === "running";
    if (box.hidden) return;
    const s = one.steps[o?.index ?? run.index], key = `rb.why.${run.state === "asks" ? "asks" : o.status === "completed" ? "completed" : o.why}`, words = t(key, { name: s ? stepName(s) || stepText(s) : "" });
    box.classList.toggle("warn", run.state === "asks" || o?.status !== "completed");
    setText($("stepsSaidText"), run.state === "asks" || o?.status === "completed" ? words : `${t("rb.rec.stoppedAt", { n: (o.index ?? 0) + 1 })} ${words === key ? o.reason : words}`);
    const button = (word, onclick) => el("button", { type: "button", className: "pkm-btn", textContent: t(word), onclick }), can = o?.choices ?? [];
    $("stepsChoices").replaceChildren(...(run.state === "asks" ? [] : [can.includes("again") ? button("rb.rec.go", () => go({ from: o.index })) : null, can.includes("myself") || can.includes("skip") ? button("rb.rec.did", () => go({ from: o.index + 1 })) : null].filter(Boolean)));
  }
  function wireSteps() {
    $("recordStart").onclick = async () => {
      // Whether it is by hand only is what he is told now.
      await refresh();
      const i = current(), title = await ask({ title: t("rb.rec.start"), text: [t("rb.rec.ask"), i.byHand ? t("rb.mode.again") : ""].filter(Boolean).join(" "), ok: t("rb.rec.begin"), body: [el("input", { className: "pkm-input", id: "recordTitle", placeholder: t("rb.rec.name") })] }) ? document.getElementById("recordTitle")?.value ?? "" : null;
      if (title === null) return;
      try {
        await call("record.start", { identity: i.id, title, lang: document.documentElement.lang });
        await refresh();
        const w = windowOf(i);
        if (w && !w.headless && !state.remote) await call("window.front", { window: w.windowId }).catch(() => {}); else showPart("page");
      } catch (error) { fail(error); }
      pollSteps();
    };
    $("recordMic").onclick = () => call("record.mic").then(pollSteps, fail);
    $("recordThere").onclick = () => call("record.there", { yes: true }).then(pollSteps, fail);
    $("recordAlone").onclick = () => call("record.there", { yes: false }).then(pollSteps, fail);
    $("recordPause").onclick = () => call(rec.now?.why === "you" ? "record.resume" : "record.pause").then(pollSteps, fail);
    $("recordStop").onclick = () => call("record.stop").then(async r => { rec.now = null; rec.list = null; showPart("steps"); await openSteps(r.id); }, fail);
    $("stepsBack").onclick = () => openSteps(null);
    $("stepsRun").onclick = async () => {
      await refresh();
      const i = current(), id = rec.one.id, values = Object.fromEntries(Object.entries(rec.values).filter(([, v]) => v !== ""));
      if (i.byHand && !await ask({ title: t("rb.rec.again"), text: t("rb.mode.again"), ok: t("rb.rec.again") })) return;
      try {
        const r = await call("record.replay", { identity: i.id, id, values });
        await refresh();
        rec.run = { run: r.run, window: r.window, recording: id, state: "running", index: 0, outcome: null };
      } catch (error) { fail(error); }
      pollSteps(); renderSteps(current(), windowOf(current()));
    };
    $("stepsHalt").onclick = () => call("record.run.stop", { run: rec.run.run }).then(pollSteps, fail);
    $("stepsRename").onclick = async () => { const input = el("input", { className: "pkm-input", value: rec.one.title }); if (!await ask({ title: t("rb.rename"), ok: t("rb.save"), body: [input] })) return; rec.one = await call("record.rename", { id: rec.one.id, title: input.value }).catch(e => { fail(e); return rec.one; }); rec.list = null; renderSteps(current(), windowOf(current())); };
    $("stepsDelete").onclick = async () => { if (!await ask({ title: t("rb.rec.delete"), text: t("rb.rec.delete.text"), ok: t("rb.delete"), danger: true })) return; await call("record.delete", { id: rec.one.id }).catch(fail); rec.list = null; openSteps(null); };
    pollSteps();
  }

  const opText = op => (OPS.includes(op) ? t(`rb.op.${op}`) : op);
  const clock = ms => new Date(ms).toLocaleTimeString(document.documentElement.lang || undefined, { hour: "2-digit", minute: "2-digit" });
  // The same words as in the browser itself, from the same place; shown while agents have to do with it.
  function renderLabel(i, w) {
    const l = w?.label, on = !!l && (agentsOf(i).length > 0 || l.state === "controlled");
    $("label").hidden = !on;
    if (!on) return;
    setText($("label"), t(`rb.label.${l.state}`) + (w.recording ? ` · ${t("rb.label.recording")}` : ""));
    $("label").classList.toggle("err", l.state === "controlled");
    $("label").title = l.who.map(actorName).join(", ");
  }
  /** Until when: a time given here, or as long as the task they were allowed in PKM runs. */
  const untilText = list => list.some(g => g.expiresAt === null) ? t("rb.agents.task") : t("rb.agents.until", { time: clock(Math.max(...list.map(g => g.expiresAt))) });
  /** The eye: hide a tab from agents, or let them see it again. */
  function setEye(button, hidden) {
    button.setAttribute("aria-pressed", String(!!hidden));
    button.firstElementChild.className = `codicon codicon-${hidden ? "eye-closed" : "eye"}`;
    const text = t(hidden ? "rb.mode.help" : "rb.mode.blind");
    button.title = hidden ? `${t("rb.mode.blind")}. ${t("rb.eye.show")}` : t("rb.eye.hide");
    button.setAttribute("aria-label", text);
  }
  // Agents in this browser: who does what now, and the user's ways in: look, take over, hand back, stop.
  function renderAgentBar(i, w) {
    const grants = agentsOf(i), waiting = w?.tabs.find(x => x.handoff), kind = waiting?.handoff.kind;
    $("agentBar").hidden = !waiting && !(w && grants.length);
    if ($("agentBar").hidden) return;
    const last = w.tabs.map(x => x.agent).filter(Boolean).sort((a, b) => Number(b.busy) - Number(a.busy) || b.at - a.at)[0];
    $("agentBar").classList.toggle("warn", !!waiting);
    setText($("agentText"), kind === "user" ? t("rb.took") : waiting ? t("rb.handoff", { kind: t(`rb.handoff.${kind}`) })
      : last ? t(last.busy ? "rb.agent.now" : "rb.agent.last", { actor: actorName(last.actor), what: opText(last.op), time: clock(last.at) })
        : untilText(grants));
    view.handoffTab = waiting?.targetId;
    $("agentShow").hidden = !waiting || w.headless || state.remote;
    $("agentHand").hidden = kind !== "captcha" || !state.display || !!i.burn || !!i.usedBy;
    $("agentResume").hidden = !waiting;
    $("agentTake").hidden = !!waiting;
    $("agentStop").hidden = !grants.length;
  }

  // Shown while it matters: with a country or a proxy, what does not match.
  function renderChecks(i, w) {
    $("fits").hidden = !i.emulation.country && !i.proxy;
    const checks = live?.id === i.id ? live.checks : i.checks, wrong = checks.filter(c => c.status === "warn").length;
    $("fitsWarn").hidden = !wrong;
    setText($("fitsWarn"), String(wrong));
    $("checks").replaceChildren(...checks.map(c => el("li", {},
      el("span", { className: `pkm-dot ${c.status === "ok" ? "ok" : c.status === "warn" ? "warn" : "idle"}` }),
      el("span", { className: "pkm-title", textContent: t(`rb.check.${c.id}`) }),
      el("span", { className: "pkm-meta", textContent: c.note ? t(`rb.note.${c.note}`) : c.id === "webrtc" ? t({ disable_non_proxied_udp: "rb.webrtc.proxied", default_public_interface_only: "rb.webrtc.public" }[c.detail] ?? "rb.webrtc.default") : c.detail ?? "" }))),
      ...(live?.id === i.id && live.live ? [el("li", {}, el("span", { className: "codicon codicon-eye" }),
        el("span", { className: "pkm-title", textContent: t("rb.checks.seen") }),
        el("span", { className: "pkm-meta", textContent: [live.live.timezone, live.live.locale, live.live.languages.join(","), live.live.geolocation?.latitude !== undefined ? `${live.live.geolocation.latitude.toFixed(3)}, ${live.live.geolocation.longitude.toFixed(3)}` : ""].filter(Boolean).join(" · ") }))] : []));
    $("recheck").disabled = !w;
  }

  // Details: what somebody looks up once.
  let about = { window: null, bytes: undefined };
  function renderAbout(i, w) {
    if (part !== "more") return;
    const fact = (label, value) => el("div", {}, el("dt", { textContent: label }), el("dd", { textContent: value }));
    if (about.window !== (w?.windowId ?? null)) about = { window: w?.windowId ?? null, bytes: undefined };
    if (w && about.bytes === undefined && $("about").open) {
      about.bytes = null;
      call("window.memory", { window: w.windowId }).then(r => { about.bytes = r.bytes; render(); }, () => {});
    }
    $("facts").replaceChildren(
      fact(t("rb.fact.window"), w ? t(w.headless ? "rb.fact.here" : "rb.fact.own") : t("rb.state.closed")),
      ...(w ? [fact(t("rb.fact.memory"), about.bytes ? size(about.bytes) : "…")] : []),
      fact(t("rb.fact.kind"), i.burn ? t("rb.private") : t("rb.persistent")),
      ...(i.lastCheck?.ok ? [fact(t("rb.fact.exit"), `${i.lastCheck.ip} · ${i.lastCheck.country ? countryName(i.lastCheck.country) : "?"}`)] : []),
      fact(t("rb.fact.created"), when(i.createdAt)),
      el("div", { className: "wide" }, el("dt", { textContent: t("rb.fact.engine") }), el("dd", { textContent: i.program.path ? `${i.program.name} · ${i.program.path}` : i.program.name })));
    $("note").hidden = !i.note;
    if (i.note) setText($("note"), t(`rb.note.${i.note.what}`, { time: when(i.note.at), size: i.note.bytes ? size(i.note.bytes) : "?" }));
    $("engineRow").hidden = !state.engine.installed;
    setText($("engineText"), t("rb.engine.installed", { name: state.engine.name, version: state.engine.version, size: size(state.engine.onDiskBytes) }));
  }
  /** A program in words, with what choosing it costs. */
  const programLabel = p => (p.path ? p.name : `${p.name} · ${t("rb.engine.download", { size: size(p.downloadBytes) })}`);
  function programMenu(button) {
    const i = current();
    openMenu(button, state.programs.map(p => ({ label: programLabel(p), checked: p.id === i.program.id, run: () => switchProgram(i, p) })), true);
  }
  /** Another program from now on. Each keeps its own sign-ins; the user hears it before, and an open window is opened again. */
  async function switchProgram(i, p) {
    if (p.id === i.program.id) return;
    const w = windowOf(i);
    if (w && i.burn) return PKM.toast(t("rb.program.burn"), { icon: "info" });
    if (!p.path && !await downloadEngine()) return;
    const from = i.program.name, had = i.profiles.includes(i.program.id), back = i.profiles.includes(p.id);
    if (had || w) {
      const text = [w ? t("rb.program.reopens") : "", had ? t(back ? "rb.program.back" : "rb.program.fresh", { from, to: p.name }) : "", p.signsIn ? t("rb.program.signsIn") : ""].filter(Boolean).join(" ");
      if (!await ask({ title: t("rb.program.title", { name: i.name, to: p.name }), text, ok: t(w ? "rb.program.reopen" : "rb.program.switch") })) return;
    }
    call("identities.program", { id: i.id, program: p.id, reopen: !!w }).then(refresh, fail);
  }

  function renderAnswer(i) {
    const box = $("cookieAnswer"), shown = `${i.id} ${i.cookieAnswer ?? "ask"} ${document.documentElement.lang}`;
    if (box.dataset.shown === shown) return;
    box.dataset.shown = shown;
    box.replaceChildren(...["ask", "necessary", "all"].map(v => option(v, t(`rb.answer.${v}`), i.cookieAnswer ?? "ask")));
    box.onchange = () => call("identities.update", { id: i.id, cookieAnswer: box.value }).then(() => { PKM.toast(t("rb.saved")); return refresh(); }, fail);
  }
  function renderLocation(i) {
    // What he is filling in stays when something else of this browser changes.
    const e = i.emulation, form = $("country"), shown = JSON.stringify([i.id, e, i.proxyLabel, !!i.proxy?.hasPassword, i.lastCheck, document.documentElement.lang]);
    if (form.dataset.shown === shown) return;
    form.dataset.shown = "";
    if (document.activeElement?.closest?.('[data-part="privacy"]')) { formsBehind = true; return; }
    form.dataset.shown = shown;
    $("proxyUrl").value = i.proxyLabel ?? "";
    $("proxyPassword").value = "";
    $("proxyPassword").placeholder = i.proxy?.hasPassword ? t("rb.proxy.passwordSet") : t("rb.proxy.password");
    $("proxyResult").textContent = i.lastCheck ? (i.lastCheck.ok ? t("rb.proxy.ok", { ip: i.lastCheck.ip, country: i.lastCheck.country ?? "?", ms: i.lastCheck.latencyMs ?? 0 }) : t("rb.proxy.failed", { error: i.lastCheck.error ?? "" })) : "";
    $("proxyCheck").hidden = $("proxyClear").hidden = !i.proxy;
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
    if (document.activeElement?.closest?.("#sound")) { formsBehind = true; return; }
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
    const mine = agentsOf(i);
    setText($("agentsMean"), agentsMean(i));
    setText($("agentsNow"), mine.length ? untilText(mine) : t("rb.agents.none"));
    if (!$("minutes").options.length || $("minutes").lang !== document.documentElement.lang) {
      $("minutes").lang = document.documentElement.lang;
      $("minutes").replaceChildren(...[30, 60, 240].map(m => option(String(m), t(m < 60 ? "rb.minutes" : m === 60 ? "rb.hour" : "rb.hours", { n: m < 60 ? m : m / 60 }), "60")));
    }
    $("grants").hidden = !mine.length;
    $("grants").replaceChildren(...mine.map(g => el("li", { className: "rb-line" },
      el("span", { className: "codicon codicon-robot" }),
      el("span", { className: "pkm-title rb-grow", textContent: g.from === "list" ? t("rb.may.list", { name: g.title }) : [...g.kinds.map(k => t(`rb.may.${k}`)), ...(g.sites === "any" ? [t("rb.may.any")] : [])].join(" · ") }),
      el("span", { className: "pkm-meta", textContent: g.expiresAt === null ? t("rb.agents.forTask") : t("rb.until", { time: clock(g.expiresAt) }) }),
      el("button", { type: "button", className: "pkm-btn", textContent: t("rb.revoke"), onclick: () => call("grants.revoke", { id: g.id }).then(refresh, fail) }))));
    const recordings = state.recordings.filter(r => r.identityId === i.id);
    $("recBox").hidden = !recordings.length;
    $("recCount").textContent = String(recordings.length);
    $("recordings").replaceChildren(...recordings.map(r => el("li", { className: "rb-line" },
      el("span", { className: "codicon codicon-record" }),
      el("span", { className: "pkm-title rb-grow", textContent: plainAddress(r.url), title: r.url }),
      el("span", { className: "pkm-meta", textContent: `${when(r.startedAt)} · ${size(r.bytes)} · ${r.format}` }),
      icon("trash", t("rb.remove"), () => call("recordings.delete", { id: r.id }).then(refresh, fail)))));
    $("sitesCount").textContent = String(i.agentSites?.length ?? 0);
    $("agentSites").replaceChildren(...(i.agentSites ?? []).map(site => el("li", { className: "rb-line" },
      el("span", { className: "codicon codicon-globe" }), el("span", { className: "pkm-title rb-grow", textContent: site }),
      icon("close", t("rb.remove"), () => call("sites.remove", { identityId: i.id, site }).then(refresh, fail)))),
      ...(i.agentSites?.length ? [] : [el("li", { className: "pkm-muted", textContent: t("rb.sites.none") })]));
    void w;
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
  /** Windows on the screen of PKM's computer, shown here because the user asked from another device. */
  const mirrored = new Set();
  /** The page is shown here only where there is no window to look at: a hidden browser, or a window on another computer. */
  const looksHere = w => !!w && (w.headless || (state.remote && mirrored.has(w.windowId)));
  const watching = () => part === "page" && !document.hidden && looksHere(liveWindow());
  const fitOn = w => !!w?.headless && (prefs.fit[w.identityId] ?? true);
  const plainAddress = url => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.host + (u.pathname === "/" ? "" : u.pathname) : url.slice(0, 200); } catch { return ""; } };

  function renderLive(i, w) {
    const here = looksHere(w), browsing = part === "page" && !!w;
    $("liveBody").hidden = !here;
    $("ownWindow").hidden = !w || here;
    $("main").classList.toggle("rb-fill", browsing && here);
    document.body.classList.toggle("rb-full", browsing && here && !!prefs.full);
    if (view.streaming && view.streaming !== w?.windowId) stopLive();
    if (!w) { view.window = null; return; }
    if (view.window !== w.windowId) {
      Object.assign(view, { window: w.windowId, seq: undefined, tabs: w.tabs, tab: w.tabs.find(x => x.active)?.targetId ?? w.tabs[0]?.targetId ?? null, fitSent: null, closed: 0 });
      vp.clear();
    }
    if (!here) { stopLive(); return; }
    $("fullExit").hidden = !prefs.full;
    arrangeInspector();
    renderTabs();
    renderMarks();
    if (watching()) startLive(); else stopLive();
  }

  // The user's own window: what it shows, in words; its other tabs one click away.
  async function ownWindow(w) {
    const r = await call("window.current", { window: w.windowId }).catch(() => null);
    if (!r || windowOf(current())?.windowId !== w.windowId) return;
    const address = plainAddress(r.url), title = r.title && r.title !== r.url ? r.title : (r.url !== "about:blank" && address) || t("bc.tab.blank");
    setText($("ownTitle"), title);
    setText($("ownAddress"), address === title || r.url === "about:blank" ? "" : address);
    view.ownTab = r.tab;
    view.ownUrl = /^https?:/.test(r.url) ? r.url : null;
    $("toUsual").hidden = !view.ownUrl;
    $("ownFront").hidden = state.remote;
    $("ownHere").hidden = !state.remote;
    $("ownTabs").hidden = w.tabs.length < 2;
    setText($("ownTabsText"), t("rb.own.tabs", { n: w.tabs.length }));
    syncRows($("tabs"), w.tabs.map(tab => ({ key: tab.targetId, text: JSON.stringify([tab.title, tab.url, tab.handoff, tab.hidden, document.documentElement.lang]), make: () => el("li", { className: "rb-line" },
      el("span", { className: "pkm-title rb-grow", textContent: tab.title && tab.title !== tab.url ? tab.title : plainAddress(tab.url) || t("bc.tab.blank"), title: tab.url }),
      tab.hidden ? el("span", { className: "codicon codicon-eye-closed", title: t("bc.tab.hidden") }) : null,
      tab.handoff ? el("span", { className: "pkm-chip warn", textContent: t("rb.waits") }) : null,
      state.remote ? null : el("button", { type: "button", className: "pkm-btn", textContent: t("rb.own.tab"), onclick: () => call("window.front", { window: w.windowId, tab: tab.targetId }).catch(fail) })) })));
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
      agent: x.agent ? { ...x.agent, actor: actorName(x.agent.actor) } : null, hidden: !!x.hidden, active: x.targetId === view.tab }));
    const text = JSON.stringify([items, document.documentElement.lang]);
    if (text !== stripText) { stripText = text; strip.set(items); }
    const tab = (view.tabs ?? []).find(x => x.targetId === view.tab);
    const address = tab?.url && tab.url !== "about:blank" ? tab.url : "";
    if (document.activeElement !== $("liveUrl") && $("liveUrl").value !== address) $("liveUrl").value = address;
    star.set(!!tab && bookmarksOf(tab.url).length > 0);
    $("liveEye").disabled = !tab;
    setEye($("liveEye"), tab?.hidden);
    setText($("liveStatus"), "");
  }
  const actorName = a => String(a ?? "").replace(/^(agent|mcp|plugin):/, "").replace(/^external$/, "") || t("rb.who.agent");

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
        // An agent started or stopped waiting for the user: the bar above says so.
        if (JSON.stringify(r.handoff ?? null) !== JSON.stringify(liveWindow()?.tabs.find(x => x.targetId === r.tab)?.handoff ?? null) && Date.now() - (view.asked ?? 0) > 1000) { view.asked = Date.now(); refresh(); }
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
    const hide = (tab, on) => call("tab.hide", { window: view.window, tab, on });
    $("liveEye").onclick = () => hide(view.tab, !(view.tabs ?? []).find(x => x.targetId === view.tab)?.hidden).then(r => { view.tabs = r.tabs; renderTabs(); return refresh(); }, fail);
    $("liveUrl").onkeydown = e => {
      if (e.key === "Enter" && $("liveUrl").value.trim()) { e.preventDefault(); nav({ url: $("liveUrl").value.trim() }); vp.focus(); }
      else if (e.key === "Escape") { e.preventDefault(); renderTabs(); vp.focus(); }
    };
    $("liveUrl").onfocus = () => $("liveUrl").select();
    const refit = () => { const w = liveWindow(); if (!w) return; prefs.fit[w.identityId] = !fitOn(w); savePrefs(); view.fitSent = null; render(); sendFit(true); };
    $("liveMore").onclick = () => openMenu($("liveMore"), [
      { label: t("rb.marks.showBar"), checked: marks?.showBar !== false, keys: "Ctrl+Shift+B", run: () => toggleBar() },
      { label: t("bc.mark.manage"), icon: "library", run: () => manageBookmarks() },
      liveWindow()?.headless ? { label: t("rb.fit"), checked: fitOn(liveWindow()), run: refit } : { label: t("rb.own.stop"), icon: "eye-closed", run: () => { mirrored.delete(view.window); render(); } },
    ]);
    $("ownFront").onclick = () => call("window.front", { window: view.window }).catch(fail);
    $("ownHere").onclick = () => { mirrored.add(view.window); render(); };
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
    // The page as it is now: the tabs here may be a moment old.
    const now = (await call("state").catch(() => null))?.windows.find(w => w.windowId === view.window)?.tabs;
    if (now) { view.tabs = now; renderTabs(); }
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
  /** Where each section is found; beside the page (`page`) all of them. */
  const PLACES = { data: ["activity", "history", "downloads", "cookies", "storage", "network"], page: ["activity", "history", "downloads", "cookies", "storage", "network", "permissions", "emulation", "devices"] };
  const chosen = { data: "activity", page: "activity" };
  /** The place the panel is in now: beside the page, the Data part, or an opened box of another part. Null: nothing is loaded. */
  function place() {
    if (!current()) return null;
    if (part === "page") return looksHere(windowOf(current())) && layout?.inspector ? { slot: $("inspectorSlot"), sections: PLACES.page } : null;
    if (part === "data") return { slot: $("dataSlot"), sections: PLACES.data };
    const box = document.querySelector(`[data-part="${part}"] details[data-section][open]`);
    return box ? { slot: box.querySelector(".rb-slot"), sections: [box.dataset.section], agents: part === "agents" } : null;
  }
  const inspectorVisible = () => !!place();
  /** Lists that grow while you look: asked for again this often. The rest is loaded when opened, and on Refresh. */
  const LIVE_MS = { activity: 3000, history: 3000, downloads: 3000, network: 1000 };

  /** Move the panel to its place, with that place's sections in words. */
  function placeInspector() {
    const at = place();
    if (!at) return;
    if ($("inspector").parentElement !== at.slot) at.slot.append($("inspector"));
    inspect.agents = !!at.agents;
    inspect.section = at.sections.length > 1 ? chosen[part] : at.sections[0];
    $("inspectTabs").hidden = at.sections.length < 2;
    const text = JSON.stringify([at.sections, document.documentElement.lang]);
    if (text !== inspect.placed) {
      inspect.placed = text;
      $("inspectTabs").replaceChildren(...at.sections.map(v => { const b = el("button", { type: "button", role: "tab", textContent: t(`rb.in.${v}`) }); b.dataset.value = v; return b; }));
    }
    for (const b of $("inspectTabs").children) b.setAttribute("aria-selected", String(b.dataset.value === inspect.section));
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
    const tabs = w?.tabs ?? [];
    $("inTab").hidden = !["activity", "history", "network"].includes(inspect.section) || !tabs.length;
    const choices = [["", t("rb.in.allTabs")], ...tabs.map((x, n) => [x.targetId, `${n + 1}. ${x.title && x.title !== x.url ? x.title : plainAddress(x.url) || t("bc.tab.blank")}`])], text = JSON.stringify([choices, inspect.tab]);
    if (text !== inspect.tabsText) { inspect.tabsText = text; $("inTab").replaceChildren(...choices.map(([id, label]) => option(id, label, inspect.tab))); }
    // Something else is shown than what was loaded (another identity, its window opened or closed): load it.
    const shown = JSON.stringify([selected, inspect.section, inspect.agents, w?.windowId ?? null, document.documentElement.lang]);
    if (force || shown !== inspect.shown) { inspect.shown = shown; loadSection(); }
    else paintSection();
  }

  async function loadSection() {
    const i = current();
    if (!i) return;
    if (inspect.busy) { inspect.again = true; return; }
    inspect.busy = true;
    const s = inspect.section, tab = inspect.tab || undefined, id = i.id;
    const running = !!windowOf(i), agents = inspect.agents;
    try {
      const data = s === "activity" ? await call("activity.list", { id, tab, who: inspect.agents ? "agents" : inspect.filter.who })
        : s === "cookies" ? (running || inspect.data.cookiesWanted === id ? await call("cookies.list", { id }) : { closed: true })
        : s === "storage" ? await call("storage.summary", { id })
        : s === "history" ? await call("history.list", { id, tab, q: inspect.filter.history })
        : s === "downloads" ? await call("downloads.list", { id })
        : s === "network" ? await call("network.list", { id, tab, q: inspect.filter.network, type: inspect.filter.type || undefined })
        : s === "permissions" ? await call("permissions.list", { id })
        : s === "emulation" ? await call("inspect.emulation", { id })
        : await call("audio.devices", { id });
      if (current()?.id === id && inspect.section === s && inspect.agents === agents) { inspect.data[s] = { id, ...data }; inspect.data.error = null; }
    } catch (error) { inspect.data.error = error?.message ?? String(error); }
    finally { inspect.busy = false; inspect.at = Date.now(); }
    if (inspect.again) { inspect.again = false; loadSection(); }
    else if (inspectorVisible()) paintSection();
  }

  /** Draw the section, only when something in it differs. Lists keep their rows and change the ones that differ. */
  function paintSection() {
    const s = inspect.section, d = inspect.data[s], body = $("inBody"), lang = document.documentElement.lang;
    const text = JSON.stringify([s, inspect.agents, selected, lang, inspect.data.error, d, inspect.filter, [...inspect.revealed], s === "storage" ? inspect.data.items : 0, (windowOf(current())?.tabs ?? []).map(x => x.targetId)]);
    if (text === inspect.painted) return;
    inspect.painted = text;
    const list = !inspect.data.error && d?.id === selected && { activity: activityList, history: historyList, downloads: downloadsList, network: networkList }[s];
    const key = JSON.stringify([s, inspect.agents, selected, lang, d?.running]);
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

  const OPS = ["navigate", "act", "tab", "snapshot", "read", "wait", "upload", "downloads", "cookies_get", "cookies_set", "open_window", "close_window", "bookmarks", "web_search", "read_pages", "takeover", "cookies.answered", "cookies.answer",
    "audio_capture", "audio_inject", "audio_say", "credential_fill", "site", "cookies.reveal", "cookies.copy", "cookies.add", "cookies.edit", "cookies.delete", "cookies.export",
    "cookies.import", "site.clear", "storage.clear", "storage.reveal", "history.clear", "network.export", "permission", "bookmarks.export", "bookmarks.import", "grant", "revoke",
    "window.open", "window.closed", "window.restarted", "handoff", "identity.burned"];
  function activityList() {
    const seg = el("div", { className: "pkm-seg", role: "tablist" }, ...["all", "agents", "me"].map(v => {
      const b = el("button", { type: "button", textContent: t(`rb.who.${v}`) });
      b.dataset.value = v;
      return b;
    }));
    seg.onclick = e => { const v = e.target.closest("button")?.dataset.value; if (v) { inspect.filter.who = v; loadSection(); } };
    const kind = it => it.kind === "visit" ? t("rb.act.visit") : it.kind === "download" ? t("rb.act.download") : opText(it.kind);
    // The icon says it was you; a visited page needs no verb.
    const words = it => [it.agent ? actorName(it.who) : it.who === "system" ? t("rb.who.system") : "", it.kind === "visit" && it.what ? "" : kind(it), it.what].filter(Boolean).join(" · ");
    const place = it => ((windowOf(current())?.tabs.length ?? 0) > 1 ? tabLabel(it.tab) : "");
    const who = it => it.agent ? actorName(it.who) : it.who === "system" ? t("rb.who.system") : t("rb.who.you");
    const line = it => [
      el("span", { className: `codicon codicon-${it.agent ? "robot" : it.who === "system" ? "gear" : "person"}`, title: who(it) }),
      el("span", { className: "pkm-title rb-grow", textContent: words(it), title: it.url ?? it.what ?? "" }),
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
    return { nodes: [...(inspect.agents ? [] : [el("div", { className: "rb-in-bar" }, seg)]), list, none], update(d) {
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
    PKM.tabs($("inspectTabs"), value => { chosen[part] = value; inspect.data.error = null; renderInspector(true); });
    // One box at a time in a part: the panel is in the one that was opened last.
    for (const box of document.querySelectorAll("details[data-section]")) box.addEventListener("toggle", () => {
      if (box.open) for (const other of box.parentElement.querySelectorAll(":scope > details[data-section][open]")) if (other !== box) other.open = false;
      if (state) renderInspector();
    });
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

  /** A menu under its button. */
  function openMenu(button, items, atStart = false) {
    const r = button.getBoundingClientRect();
    PKM.menu.context(button, items.filter(Boolean), { x: (document.documentElement.dir === "rtl") !== atStart ? r.left : r.right, y: r.bottom });
  }

  // ---- actions ----
  // A name is all it takes. A country is a disguise, so it is never chosen for the user and says what it does.
  async function create() {
    const name = el("input", { className: "pkm-input", placeholder: t("rb.new.name"), maxLength: 80 });
    const country = el("select", { className: "pkm-select" }), opens = el("select", { className: "pkm-select" }), says = el("p", { className: "pkm-muted" }), proxy = el("input", { className: "pkm-input", placeholder: t("rb.proxy.url") }), burn = el("input", { type: "checkbox" });
    countryOptions(country, "");
    // The first program there is. One that is meant to be separate gets none that signs in by itself, until the user picks.
    let picked = "";
    const suggest = () => {
      const separate = burn.checked || !!country.value || !!proxy.value.trim(), first = state.programs[0], fits = separate ? state.programs.find(p => !p.signsIn) ?? first : first;
      const id = picked || fits?.id || "bundled", p = state.programs.find(x => x.id === id);
      opens.replaceChildren(...state.programs.map(x => option(x.id, programLabel(x), id)));
      says.textContent = p?.signsIn ? t("rb.program.signsIn") : separate && first?.signsIn && !picked ? t("rb.program.separate") : "";
      says.hidden = !says.textContent;
    };
    opens.onchange = () => { picked = opens.value; suggest(); };
    burn.onchange = country.onchange = proxy.oninput = suggest;
    suggest();
    const more = el("details", { className: "pkm-details" }, el("summary", { textContent: t("rb.new.more") }),
      field(t("rb.pretend"), el("div", {}, country, el("p", { className: "pkm-muted", textContent: t("rb.pretend.hint") }))), field(t("rb.proxy"), proxy),
      el("label", { className: "pkm-check" }, burn, el("span", { textContent: t("rb.new.private") })));
    if (!await ask({ title: t("rb.new"), ok: t("rb.create"), body: [field(t("rb.name"), name), field(t("rb.fact.engine"), el("div", {}, opens, says)), more] })) return;
    if (opens.value === "bundled" && !state.engine.installed && !await downloadEngine()) return;
    try {
      const created = await call("identities.create", { name: name.value.trim() || t("rb.new.name"), burn: burn.checked, ...(country.value ? { country: country.value } : {}), ...(opens.value ? { program: opens.value } : {}) });
      selected = created.id;
      if (proxy.value.trim()) await call("proxy.set", { id: created.id, url: proxy.value.trim() }).catch(fail);
      showPart("page");
      await refresh();
      $("open").focus();
    } catch (error) { fail(error); }
  }

  async function downloadEngine() {
    const e = state.engine;
    if (!await ask({ title: t("rb.engine.confirmTitle"), text: t("rb.engine.confirm", { name: e.name, version: e.version, download: size(e.downloadBytes), disk: size(e.diskBytes) }), ok: t("rb.engine.download", { size: size(e.downloadBytes) }) })) return false;
    call("engine.download", { confirmBytes: e.downloadBytes }).then(refresh, fail);
    return true;
  }

  async function open(hidden) {
    const i = current();
    view.opening = true;
    render();
    try {
      const audio = $("agentAudio").checked;
      if (hidden || !state.display) await call("launch", { identity: i.id, agentAudio: audio, headless: true }); else await call("open", { identity: i.id, agentAudio: audio });
      $("agentAudio").checked = false;
    } catch (error) { fail(error); }
    view.opening = false;
    await refresh();
    render();
  }

  async function rename() {
    const name = el("input", { className: "pkm-input", value: current().name, maxLength: 80 });
    if (await ask({ title: t("rb.rename"), ok: t("rb.save"), body: [field(t("rb.name"), name)] })) call("identities.rename", { id: selected, name: name.value }).then(refresh, fail);
  }

  async function remove() {
    const i = current(), holds = await call("identities.holds", { id: i.id }).catch(() => null);
    const lost = [t("rb.delete.signIns"), holds?.visits ? t("rb.delete.visits", { n: holds.visits }) : "", holds?.bookmarks ? t("rb.delete.bookmarks", { n: holds.bookmarks }) : ""].filter(Boolean);
    if (await ask({ title: t("rb.delete.title", { name: i.name }), text: t("rb.delete.confirm"), ok: t("rb.delete"), danger: true,
      body: [el("ul", {}, ...lost.map(x => el("li", { textContent: x }))), el("p", { className: "pkm-muted", textContent: t("rb.delete.keeps") })] }))
      call("identities.delete", { id: i.id }).then(() => { selected = null; return refresh(); }, fail);
  }

  function download(text, name, type = "text/plain") {
    const a = el("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function wire() {
    PKM.tabs($("parts"), value => showPart(value));
    wireSteps();
    $("add").onclick = $("addFirst").onclick = () => create();
    $("open").onclick = () => open(false);
    $("close").onclick = async () => {
      const i = current(), w = windowOf(i);
      if (i.burn && !await PKM.confirm({ title: t("rb.close"), message: t("rb.private.closing"), ok: t("rb.close"), danger: true })) return;
      call("close", w ? { window: w.windowId } : { identity: i.id }).then(refresh, fail);
    };
    // Both ways the window closes for a moment: said once, in one line.
    const change = (method, title, text) => async () => { const i = current(); if (!await ask({ title: t(title), text: [t(i.careful ? "rb.mode.careful" : text), method === "byhand" && i.emulation.country ? t("rb.hand.noPretend", { country: countryName(i.emulation.country) }) : ""].filter(Boolean).join(" "), ok: t(title) })) return; call(method, { identity: i.id }).then(refresh, fail); };
    $("agentHand").onclick = change("byhand", "rb.mode.hand", "rb.hand.go.text");
    $("toControl").onclick = change("control", "rb.mode.help", "rb.hand.back.text");
    wireLists();
    $("toUsual").onclick = () => PKM.call("browser", { url: view.ownUrl }).catch(fail);
    $("menu").onclick = () => {
      const w = windowOf(current());
      openMenu($("menu"), [
        !w && !current().byHand && state.display ? { label: t("rb.openHidden"), icon: "eye", run: () => open(true) } : null,
        w ? { label: t(w.muted ? "rb.unmute" : "rb.mute"), icon: w.muted ? "unmute" : "mute", run: () => call("mute", { window: w.windowId, on: !w.muted }).then(refresh, fail) } : null,
        { label: t("rb.rename"), icon: "edit", run: rename },
        { label: t("rb.clone"), icon: "copy", run: () => call("identities.clone", { id: selected }).then(c => { selected = c.id; return refresh(); }, fail) },
        { label: t("bc.mark.manage"), icon: "library", run: () => manageBookmarks() },
        "-",
        { label: t("rb.delete"), icon: "trash", danger: true, run: remove },
      ]);
    };
    $("pretendOff").onclick = async () => {
      // The disguise only: a User-Agent and the WebRTC choice were set for other reasons.
      const { userAgent, uaPlatform, webrtc } = current().emulation, open = !!windowOf(current());
      call("identities.update", { id: selected, emulation: { ...(userAgent ? { userAgent } : {}), ...(uaPlatform ? { uaPlatform } : {}), ...(webrtc ? { webrtc } : {}) } })
        .then(() => { if (open) PKM.toast(t("rb.pretend.next")); return refresh(); }, fail);
    };
    $("agentShow").onclick = () => call("window.front", { window: windowOf(current()).windowId, tab: view.handoffTab }).catch(fail);
    $("agentTake").onclick = () => call("handoff.take", { window: windowOf(current()).windowId }).then(refresh, fail);
    $("agentResume").onclick = () => call("handoff.resume", { window: windowOf(current()).windowId, tab: view.handoffTab }).then(refresh, fail);
    $("agentStop").onclick = () => Promise.all(agentsOf(current()).map(g => call("grants.revoke", { id: g.id }))).then(refresh, fail);
    $("about").addEventListener("toggle", () => { about.bytes = undefined; if (state) render(); });
    for (const id of ["headProgram", "startProgram"]) $(id).onclick = () => programMenu($(id));
    $("engineDownload").onclick = () => downloadEngine();
    $("engineRemove").onclick = async () => {
      if (await ask({ title: t("rb.engine.remove"), text: t("rb.engine.removeConfirm", { size: size(state.engine.onDiskBytes) }), ok: t("rb.remove"), danger: true }))
        call("engine.remove").then(refresh, fail);
    };
    $("recheck").onclick = () => call("consistency", { id: selected }).then(r => { live = { id: selected, ...r }; render(); }, fail);
    $("proxySave").onclick = () => call("proxy.set", { id: selected, url: $("proxyUrl").value, ...($("proxyPassword").value ? { password: $("proxyPassword").value } : {}) })
      .then(() => { $("proxyPassword").value = ""; PKM.toast(t("rb.saved")); return refresh(); }, fail);
    $("proxyClear").onclick = () => call("proxy.set", { id: selected, proxy: null, password: null }).then(refresh, fail);
    $("proxyCheck").onclick = () => { $("proxyResult").textContent = t("rb.proxy.checking"); call("proxy.check", { id: selected }).then(refresh, fail); };
    // A country brings its language, time zone and place; "my real one" takes them away.
    $("country").onchange = async () => {
      const p = $("country").value ? await call("identities.preset", { country: $("country").value }).catch(fail) : { locale: "", languages: [], timezone: "" };
      if (!p) return;
      $("locale").value = p.locale; $("languages").value = p.languages.join(", "); $("timezone").value = p.timezone;
      $("lat").value = p.geolocation?.latitude ?? ""; $("lon").value = p.geolocation?.longitude ?? "";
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
      const open = !!windowOf(current());
      call("identities.update", { id: selected, emulation }).then(() => { PKM.toast(t(open ? "rb.pretend.next" : "rb.saved")); return refresh(); }, fail);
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
    $("grant").onclick = async () => {
      if (current().byHand && !await ask({ title: t("rb.grant"), text: t(current().careful ? "rb.mode.careful" : "rb.hand.allow"), ok: t("rb.grant") })) return;
      const kinds = ["control", ...($("kindAudio").checked ? ["audio"] : []), ...($("kindCookies").checked ? ["cookies"] : [])];
      call("grants.grant", { identityId: selected, kinds, minutes: Number($("minutes").value), sites: $("anySite").checked ? "any" : "ask" }).then(refresh, fail);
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
  PKM.events("realbrowser.hidden.changed", () => refresh());
  refresh();
  setInterval(() => { if (!document.hidden && $("dialog").hidden) refresh(); }, 3000);
})();
