// Phone notifications (pkm.phone-notify): My devices, People, Rules, Activity and Settings. Everything goes to the
// view's own plugin through PKM.capability("pkm.phone-notify", …); keys never reach this view.
(() => {
  const $ = id => document.getElementById(id);
  const t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.phone-notify", method, args);
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    for (const c of children) if (c !== undefined && c !== null && c !== false) node.append(c);
    return node;
  };
  const icon = (name, title, onclick, extra = "") => {
    const b = el("button", { type: "button", className: `pkm-btn icon ${extra}`.trim(), title, onclick });
    b.setAttribute("aria-label", title);
    b.append(el("span", { className: `codicon codicon-${name}` }));
    return b;
  };
  const chip = (text, status) => el("span", { className: `pkm-chip ${status ?? ""}`.trim(), textContent: text });
  const when = ms => new Date(ms).toLocaleString(document.documentElement.lang || undefined, { dateStyle: "short", timeStyle: "short" });
  const fail = error => PKM.toast(error?.message ?? String(error), { icon: "error" });
  const LEVELS = ["passive", "active", "timeSensitive", "critical"];
  const RULES = ["needs", "approvals", "sync", "plugins", "portal", "jobs", "agentjobs", "chat", "desktop"];
  const option = (value, text, selected) => el("option", { value, textContent: text, selected: value === selected });
  const levelSelect = (value, max = "critical") => el("select", { className: "pkm-select" }, ...LEVELS.slice(0, LEVELS.indexOf(max) + 1).map(l => option(l, t(`pn.level.${l}`), value)));
  const timeInput = value => el("input", { className: "pkm-input pn-time", type: "time", value: value ?? "" });
  const openRoute = route => parent.postMessage({ type: "pkm.open", route }, "*");

  let state = null;
  let tab = "devices";
  const invites = { mine: null, person: null };

  // ---- dialog ----
  function ask({ title, text = "", ok, danger = false, body = [] }) {
    return new Promise(resolve => {
      $("dialogTitle").textContent = title;
      $("dialogText").textContent = text;
      $("dialogBody").replaceChildren(...body);
      $("dialogOk").textContent = ok ?? t("pn.save");
      $("dialogOk").className = `pkm-btn ${danger ? "danger" : "primary"}`;
      $("dialog").hidden = false;
      (body.find?.(b => b.matches?.("input, select")) ?? $("dialogOk")).focus?.();
      const done = value => { $("dialog").hidden = true; $("dialogOk").onclick = $("dialogCancel").onclick = null; resolve(value); };
      $("dialogOk").onclick = () => done(true);
      $("dialogCancel").onclick = () => done(false);
    });
  }
  const field = (label, control) => el("label", { className: "pkm-field" }, el("span", { textContent: label }), control);

  // ---- data ----
  let waiting = null;
  /** While a code waits for its scan, look every 2 s: the phone appears here without a click. */
  function watchScan() {
    clearTimeout(waiting);
    if (invites.mine || invites.person) waiting = setTimeout(() => void refresh(), 2000);
  }
  async function refresh() {
    try { state = await call("state"); } catch (error) { return fail(error); }
    render();
  }

  let offered = false;
  /** No phone yet: the page starts with the add panel open (once; the user may close it by adding or leaving). */
  function offerFirst() {
    if (offered) return;
    offered = true;
    if (!state.devices.length) $("addMine").click();
  }

  function render() {
    if (!state) return;
    renderBanners();
    renderTargets("mine");
    renderTargets("person");
    renderSync();
    renderRules();
    renderChatWatch();
    renderSources();
    renderSettings();
    if (tab === "activity") void renderHistory();
    offerFirst();
    watchScan();
  }

  function renderBanners() {
    const out = [];
    const v = state.vault;
    if (v.state === "locked") {
      out.push(el("div", { className: "pkm-banner warn" }, el("span", { className: "codicon codicon-key" }), el("span", { className: "pn-grow", textContent: t("pn.banner.locked") }),
        el("button", { className: "pkm-btn", textContent: t("pn.banner.openApprovals"), onclick: () => openRoute("shell/approvals") }),
        icon("refresh", t("pn.banner.check"), async () => { try { await call("keys.check"); } catch (e) { fail(e); } await refresh(); })));
    } else if (v.state === "unavailable") {
      out.push(el("div", { className: "pkm-banner err" }, el("span", { className: "codicon codicon-error" }), el("span", { textContent: t("pn.banner.unavailable", { message: v.message }) })));
    }
    if (!state.devices.length) out.push(el("div", { className: "pkm-banner" }, el("span", { className: "codicon codicon-device-mobile" }), el("span", { textContent: t("pn.banner.none") })));
    $("banners").replaceChildren(...out);
  }

  // ---- devices and people ----
  function targetRow(d) {
    const meta = [d.addedOn ? t("pn.device.addedOn", { machine: d.addedOn }) : null,
      d.quiet ? t("pn.device.quiet", { from: d.quiet.from, to: d.quiet.to }) : null,
      d.kind === "person" ? t("pn.person.max", { level: t(`pn.level.${d.maxLevel}`) }) : null,
      d.kind === "person" ? (() => { const by = state.sources.filter(x => x.people.includes(d.id)).map(x => x.name); return by.length ? t("pn.person.by", { sources: by.join(", ") }) : t("pn.person.byYou"); })() : null].filter(Boolean).join(" · ");
    const toggle = el("input", { type: "checkbox", checked: d.enabled, title: t("pn.device.on") });
    toggle.setAttribute("aria-label", t("pn.device.on"));
    toggle.onchange = async () => { try { await call("device.update", { id: d.id, patch: { enabled: toggle.checked } }); } catch (e) { fail(e); } await refresh(); };
    const test = icon("bell", t("pn.device.test"), async event => {
      const restore = PKM.busy(event.currentTarget, { label: t("pn.sending") });
      try { const r = await call("test", { id: d.id }); PKM.toast(resultText(r), { icon: r.state === "delivered" ? "pass" : "error" }); } catch (e) { fail(e); } finally { restore(); }
      if (tab === "activity") void renderHistory();
    });
    const actions = el("span", { className: "pkm-row-actions" }, test, icon("edit", t("pn.device.edit"), () => edit(d)),
      icon("trash", t("pn.device.remove"), async () => {
        const ok = await PKM.confirm({ title: t("pn.device.removeTitle", { name: d.name }), message: d.kind === "mine" ? t("pn.device.removeMine") : t("pn.device.removePerson"), ok: t("pn.device.remove"), danger: true });
        if (!ok) return;
        try { await call("device.remove", { id: d.id }); } catch (e) { fail(e); }
        await refresh();
      }));
    return el("li", {}, toggle, el("span", { className: "codicon codicon-device-mobile" }),
      el("div", { className: "pn-grow pn-name" }, el("span", { className: "pkm-title", textContent: d.name }), el("span", { className: "pkm-meta", textContent: meta })),
      d.encryption ? chip(t("pn.device.encrypted"), "ok") : null,
      d.enabled ? null : chip(t("pn.device.off"), "idle"), actions);
  }

  function renderTargets(kind) {
    const list = kind === "mine" ? state.devices : state.people;
    const ul = $(kind === "mine" ? "devices" : "people");
    ul.replaceChildren(...list.map(targetRow));
    if (!list.length) ul.replaceChildren(el("li", { className: "pkm-empty", textContent: kind === "mine" ? t("pn.devices.empty") : t("pn.people.empty") }));
    renderInvite(kind);
  }

  function renderSync() {
    const mine = state.peers.filter(p => p.mine);
    if (!mine.length) { $("sync").replaceChildren(el("span", { className: "pkm-muted", textContent: t("pn.sync.none") })); return; }
    $("sync").replaceChildren(el("span", { className: "codicon codicon-sync" }),
      el("span", { className: "pn-grow", textContent: t("pn.sync.with", { machines: mine.map(p => p.alias).join(", ") }) + (state.syncedAt ? ` · ${t("pn.sync.at", { time: when(state.syncedAt) })}` : "") }),
      ...mine.map(p => chip(p.alias, p.online ? "ok" : "idle")),
      icon("sync", t("pn.sync.now"), async event => {
        const restore = PKM.busy(event.currentTarget, { label: t("pn.sync.running") });
        try { const r = await call("sync.now"); const bad = r.results.filter(x => !x.ok); PKM.toast(bad.length ? t("pn.sync.failed", { machines: bad.map(x => `${x.peer}: ${x.error}`).join("; ") }) : t("pn.sync.done"), { icon: bad.length ? "error" : "pass" }); }
        catch (e) { fail(e); } finally { restore(); }
        await refresh();
      }));
  }

  /** Step 1: the right app. Several apps in the App Store are called Bark. */
  function appStep(kind) {
    const app = state.app;
    return el("div", { className: "pn-invite pn-app" },
      el("div", { className: "pn-qr" }, el("img", { alt: t("pn.app.qrAlt"), src: `data:image/svg+xml;base64,${btoa(app.qr)}` })),
      el("div", { className: "pn-stack" },
        el("h4", { textContent: t("pn.app.title") }),
        el("p", { textContent: t(kind === "mine" ? "pn.app.scan" : "pn.app.scanPerson") }),
        el("p", {}, el("a", { href: app.url, target: "_blank", rel: "noopener", textContent: app.name })),
        el("p", { className: "pkm-form-note", textContent: t("pn.app.which", { name: app.name }) }),
        el("div", { className: "pn-row" }, el("button", { className: "pkm-btn", onclick: () => PKM.copy(app.url) }, el("span", { className: "codicon codicon-copy" }), el("span", { textContent: t("pn.app.copy") })))));
  }

  // ---- adding: an invite (QR) or a pasted address ----
  function addPanel(kind) {
    const name = el("input", { className: "pkm-input", value: kind === "mine" ? t("pn.add.defaultName") : "", placeholder: t(kind === "mine" ? "pn.add.nameMine" : "pn.add.namePerson") });
    const maxLevel = levelSelect("active");
    const extra = () => kind === "person" ? { maxLevel: maxLevel.value } : {};
    const paste = el("input", { className: "pkm-input", placeholder: "https://api.day.app/…" });
    const next = el("button", { className: "pkm-btn primary" }, el("span", { className: "codicon codicon-arrow-right" }), el("span", { textContent: t(kind === "mine" ? "pn.add.next" : "pn.add.nextPerson") }));
    next.onclick = async () => {
      const restore = PKM.busy(next, { label: t("pn.add.preparing") });
      try { invites[kind] = await call("invite.create", { kind, name: name.value, ...extra() }); } catch (e) { fail(e); } finally { restore(); }
      await refresh();
    };
    const addButton = el("button", { className: "pkm-btn" }, el("span", { className: "codicon codicon-add" }), el("span", { textContent: t("pn.add.paste") }));
    addButton.onclick = async () => {
      const restore = PKM.busy(addButton, { label: t("pn.add.adding") });
      try { await call("device.add", { kind, name: name.value, input: paste.value, ...extra() }); paste.value = ""; PKM.toast(t("pn.add.added")); $(kind === "mine" ? "addPanelMine" : "addPanelPerson").replaceChildren(); }
      catch (e) { fail(e); } finally { restore(); }
      await refresh();
    };
    return el("div", { className: "pkm-card" },
      el("h3", { textContent: t(kind === "mine" ? "pn.add.titleMine" : "pn.add.titlePerson") }),
      appStep(kind),
      el("div", { className: "pkm-form-row" }, el("label", { className: "pkm-form-field" }, el("span", { textContent: t("pn.add.name") }), name),
        kind === "person" ? el("label", { className: "pkm-form-field" }, el("span", { textContent: t("pn.person.maxLevel") }), maxLevel) : null, next),
      kind === "person" ? el("p", { className: "pkm-form-note", textContent: t("pn.person.sourcesNote") }) : null,
      el("details", { className: "pkm-details" }, el("summary", { textContent: t("pn.add.other") }),
        el("p", { className: "pkm-muted", textContent: t(kind === "mine" ? "pn.add.stepsMine" : "pn.add.stepsPerson") }),
        el("div", { className: "pkm-form-row" }, el("label", { className: "pkm-form-field" }, el("span", { textContent: t("pn.add.address") }), paste), addButton)));
  }

  function renderInvite(kind) {
    const host = $(kind === "mine" ? "addPanelMine" : "addPanelPerson");
    const inv = invites[kind];
    if (!inv) return;
    const open = state.invites.find(i => i.id === inv.id);
    if (!open) {
      invites[kind] = null;
      const added = (kind === "mine" ? state.devices : state.people).find(d => d.name === inv.name);
      host.replaceChildren(added ? el("div", { className: "pkm-banner ok" }, el("span", { className: "codicon codicon-pass" }), el("span", { textContent: t(state.vault.state === "locked" ? "pn.invite.doneLocked" : "pn.invite.done", { name: inv.name }) })) : "");
      return;
    }
    const img = el("img", { alt: t("pn.invite.qrAlt"), src: `data:image/svg+xml;base64,${btoa(inv.qr)}` });
    const minutes = Math.max(0, Math.round((inv.expiresAt - Date.now()) / 60_000));
    host.replaceChildren(el("div", { className: "pkm-card" },
      el("div", { className: "pn-invite" }, el("div", { className: "pn-qr" }, img),
        el("div", { className: "pn-stack" },
          el("h3", { textContent: t(kind === "mine" ? "pn.invite.title" : "pn.invite.titlePerson", { name: inv.name }) }),
          el("ol", {}, ...["step1", "step2", "step3"].map(k => el("li", { textContent: t(`pn.invite.${k}`) }))),
          el("p", { className: "pn-row" }, el("span", { className: "codicon codicon-loading codicon-modifier-spin", ariaHidden: "true" }), el("span", { textContent: t("pn.invite.waiting") })),
          el("p", { className: "pkm-form-note", textContent: t("pn.invite.anyNetwork") }),
          el("div", { className: "pn-row" },
            el("button", { className: "pkm-btn", onclick: () => PKM.copy(inv.link) }, el("span", { className: "codicon codicon-copy" }), el("span", { textContent: t("pn.invite.copy") })),
            el("span", { className: "pkm-meta pn-grow", textContent: t("pn.invite.expires", { minutes }) }),
            icon("close", t("pn.invite.cancel"), async () => { try { await call("invite.cancel", { id: inv.id }); } catch (e) { fail(e); } invites[kind] = null; host.replaceChildren(); await refresh(); }))))));
  }

  async function edit(d) {
    const name = el("input", { className: "pkm-input", value: d.name });
    const from = timeInput(d.quiet?.from), to = timeInput(d.quiet?.to);
    const alg = el("select", { className: "pkm-select" }, option("", t("pn.enc.off"), d.encryption ? d.encryption.algorithm : ""),
      ...["aes128", "aes192", "aes256"].map(a => option(a, a.toUpperCase().replace("AES", "AES-"), d.encryption?.algorithm)));
    const mode = el("select", { className: "pkm-select" }, ...["cbc", "ecb", "gcm"].map(m => option(m, m.toUpperCase(), d.encryption?.mode ?? "cbc")));
    const key = el("input", { className: "pkm-input", type: "password", autocomplete: "off", placeholder: t(d.encryption ? "pn.enc.keepKey" : "pn.enc.key") });
    const maxLevel = levelSelect(d.maxLevel);
    const body = [field(t("pn.add.name"), name),
      el("div", { className: "pkm-form-row" }, field(t("pn.device.quietFrom"), from), field(t("pn.device.quietTo"), to)),
      el("p", { className: "pkm-form-note", textContent: t("pn.device.quietNote") })];
    if (d.kind === "person") body.push(field(t("pn.person.maxLevel"), maxLevel), el("p", { className: "pkm-form-note", textContent: t("pn.person.sourcesNote") }));
    body.push(el("details", { className: "pkm-details", open: !!d.encryption }, el("summary", { textContent: t("pn.enc.title") }),
      el("p", { className: "pkm-muted", textContent: t("pn.enc.hint") }),
      el("div", { className: "pkm-form-row" }, field(t("pn.enc.algorithm"), alg), field(t("pn.enc.mode"), mode)), field(t("pn.enc.keyLabel"), key)));
    if (!(await ask({ title: t("pn.device.editTitle", { name: d.name }), body }))) return;
    const patch = { name: name.value, quiet: from.value && to.value ? { from: from.value, to: to.value } : null };
    if (d.kind === "person") Object.assign(patch, { maxLevel: maxLevel.value });
    if (!alg.value && d.encryption) patch.encryption = null;
    else if (alg.value && key.value) patch.encryption = { algorithm: alg.value, mode: mode.value, key: key.value };
    else if (alg.value && !d.encryption) return fail(new Error(t("pn.enc.needKey")));
    try { await call("device.update", { id: d.id, patch }); } catch (e) { fail(e); }
    await refresh();
  }

  // ---- rules ----
  function renderRules() {
    const tbody = $("rules").querySelector("tbody");
    const save = async (id, patch) => { try { await call("rules.set", { id, patch }); } catch (e) { fail(e); } await refresh(); };
    tbody.replaceChildren(...RULES.map(id => {
      const r = state.rules[id];
      const on = el("input", { type: "checkbox", checked: r.enabled });
      on.setAttribute("aria-label", t(`pn.rule.${id}`));
      on.onchange = () => save(id, { enabled: on.checked });
      const level = levelSelect(r.level); level.onchange = () => save(id, { level: level.value });
      const min = el("select", { className: "pkm-select" }, ...["info", "warn", "error"].map(s => option(s, t(`pn.severity.${s}`), r.minSeverity)));
      min.onchange = () => save(id, { minSeverity: min.value });
      if (id === "needs") min.hidden = true;
      const from = timeInput(r.quiet?.from), to = timeInput(r.quiet?.to);
      const quiet = () => save(id, { quiet: from.value && to.value ? { from: from.value, to: to.value } : null });
      from.onchange = to.onchange = quiet;
      const group = el("input", { className: "pkm-input", value: r.group }); group.onchange = () => save(id, { group: group.value });
      const st = state.stats[`rule:${id}`];
      const what = el("td", {}, el("div", { className: "pkm-title", textContent: t(`pn.rule.${id}`) }), el("div", { className: "pkm-meta", textContent: t(`pn.rule.${id}.hint`) }),
        el("div", { className: "pkm-meta", textContent: st ? t("pn.sources.last", { time: when(st.lastAt), result: t(`pn.result.${st.lastState}`), n: st.count }) : t("pn.sources.never") }));
      if (id === "chat") {
        const scope = el("select", { className: "pkm-select" }, option("watched", t("pn.chat.watched"), r.scope ?? "watched"), option("all", t("pn.chat.all"), r.scope));
        scope.onchange = () => save(id, { scope: scope.value });
        what.append(scope);
      }
      if (id === "needs" || id === "approvals") {
        const delay = el("input", { className: "pkm-input pn-num", type: "number", min: 0, max: 240, value: r.delayMinutes ?? 5 });
        delay.onchange = () => save(id, { delayMinutes: Number(delay.value) });
        what.append(el("label", { className: "pn-row pkm-meta" }, el("span", { textContent: t("pn.rule.delay") }), delay));
      }
      const devices = deviceSelect(r.devices); devices.onchange = () => save(id, { devices: devices.value ? [devices.value] : [] });
      return el("tr", {}, el("td", {}, on), what, el("td", {}, level), el("td", {}, min), el("td", {}, el("div", { className: "pn-quiet" }, from, el("span", { textContent: "–" }), to)), el("td", {}, devices), el("td", {}, group));
    }));
  }

  const deviceSelect = ids => el("select", { className: "pkm-select" }, option("", t("pn.sources.allDevices"), ids.length === 1 ? null : ""),
    ...state.devices.map(d => option(d.id, d.name, ids.length === 1 ? ids[0] : null)));

  // PKM Chat: "notify my phone when the result is ready", per Chat.
  function renderChatWatch() {
    const watched = new Map(state.watches.map(w => [w.chat, w]));
    const chats = [...state.watches.map(w => ({ chat: w.chat, at: w.at })), ...state.recentChats.filter(c => !watched.has(c.chat))].slice(0, 12);
    const row = c => {
      const w = watched.get(c.chat);
      const box = el("input", { type: "checkbox", checked: !!w });
      box.setAttribute("aria-label", t("pn.chat.notify"));
      box.onchange = async () => { try { await call("watch.set", { chat_id: c.chat, ...(box.checked ? { once: false } : { off: true }) }); } catch (e) { fail(e); } await refresh(); };
      return el("li", {}, box, el("span", { className: "codicon codicon-comment-discussion" }),
        el("div", { className: "pn-grow pn-name" }, el("span", { className: "pkm-title", textContent: w?.title || c.chat }),
          el("span", { className: "pkm-meta", textContent: w ? t(w.once ? "pn.chat.once" : "pn.chat.always", { by: w.by }) : t("pn.chat.seen", { time: when(c.at) }) })),
        el("span", { className: "pkm-row-actions" }, icon("link-external", t("pn.chat.open"), () => parent.postMessage({ type: "pkm.open", url: `pkm://chats/${encodeURIComponent(c.chat)}` }, "*"))));
    };
    $("chatWatch").replaceChildren(el("h3", { textContent: t("pn.chat.title") }), el("p", { className: "pkm-muted", textContent: t("pn.chat.intro") }),
      chats.length ? el("ul", { className: "pkm-list" }, ...chats.map(row)) : el("p", { className: "pkm-empty", textContent: t("pn.chat.none") }));
  }

  // Programs, agents and machines: allow, block, mute, limit, revoke.
  const SOURCE_ICON = { program: "terminal", agent: "hubot", plugin: "extensions", peer: "vm" };
  function renderSources() {
    const ul = $("sources");
    if (!state.sources.length) { ul.replaceChildren(el("li", { className: "pkm-empty", textContent: t("pn.sources.none") })); return; }
    ul.replaceChildren(...state.sources.map(src => {
      const st = state.stats[src.id];
      const decide = s => async () => { try { await call("source.decide", { id: src.id, state: s }); } catch (e) { fail(e); } await refresh(); };
      const status = src.state === "pending" ? chip(t("pn.source.pending"), "warn") : src.state === "blocked" ? chip(t("pn.source.blocked"), "err")
        : src.enabled ? chip(t("pn.source.allowed"), "ok") : chip(t("pn.source.muted"), "idle");
      const meta = [t(`pn.source.kind.${src.kind}`), src.id, st ? t("pn.sources.last", { time: when(st.lastAt), result: t(`pn.result.${st.lastState}`), n: st.count }) : t("pn.sources.never"),
        src.quiet ? t("pn.device.quiet", { from: src.quiet.from, to: src.quiet.to }) : null].filter(Boolean).join(" · ");
      const actions = el("span", { className: "pkm-row-actions" });
      if (src.state !== "allowed") actions.append(icon("check", t("pn.source.allow"), decide("allowed")));
      if (src.state !== "blocked") actions.append(icon("circle-slash", t("pn.source.block"), decide("blocked")));
      if (src.state === "allowed") {
        actions.append(icon(src.enabled ? "bell-slash" : "bell", t(src.enabled ? "pn.source.mute" : "pn.source.unmute"), async () => {
          try { await call("source.update", { id: src.id, patch: { enabled: !src.enabled } }); } catch (e) { fail(e); } await refresh(); }));
        actions.append(icon("edit", t("pn.device.edit"), () => editSource(src)));
      }
      actions.append(icon("trash", t("pn.source.remove"), async () => {
        if (!(await PKM.confirm({ title: t("pn.source.removeTitle", { name: src.name }), message: t("pn.source.removeText"), ok: t("pn.source.remove"), danger: true }))) return;
        try { await call("source.remove", { id: src.id }); } catch (e) { fail(e); } await refresh();
      }));
      return el("li", {}, el("span", { className: `codicon codicon-${SOURCE_ICON[src.kind] ?? "plug"}` }),
        el("div", { className: "pn-grow pn-name" }, el("span", { className: "pkm-title", textContent: src.name }), el("span", { className: "pkm-meta", textContent: meta })), status, actions);
    }));
  }

  async function editSource(src) {
    const name = el("input", { className: "pkm-input", value: src.name });
    const maxLevel = levelSelect(src.maxLevel);
    const critical = el("select", { className: "pkm-select" }, ...["inherit", "ask", "allow", "never"].map(v => option(v, t(`pn.source.critical.${v}`), src.critical)));
    const group = el("input", { className: "pkm-input", value: src.group, placeholder: t("pn.source.groupPh") });
    const from = timeInput(src.quiet?.from), to = timeInput(src.quiet?.to);
    const devices = deviceSelect(src.devices);
    const people = state.people.map(p => ({ p, box: el("input", { type: "checkbox", checked: src.people.includes(p.id) }) }));
    const body = [field(t("pn.add.name"), name),
      el("div", { className: "pkm-form-row" }, field(t("pn.person.maxLevel"), maxLevel), field(t("pn.source.critical"), critical)),
      el("div", { className: "pkm-form-row" }, field(t("pn.rules.group"), group), field(t("pn.sources.devices"), devices)),
      el("div", { className: "pkm-form-row" }, field(t("pn.device.quietFrom"), from), field(t("pn.device.quietTo"), to)),
      el("div", { className: "pkm-field" }, el("span", { textContent: t("pn.source.people") }),
        people.length ? el("div", { className: "pn-row" }, ...people.map(({ p, box }) => el("label", { className: "pkm-check" }, box, el("span", { textContent: p.name }))))
          : el("span", { className: "pkm-muted", textContent: t("pn.people.empty") }))];
    if (!(await ask({ title: src.name, text: src.id, body }))) return;
    try {
      await call("source.update", { id: src.id, patch: { name: name.value, maxLevel: maxLevel.value, critical: critical.value, group: group.value,
        quiet: from.value && to.value ? { from: from.value, to: to.value } : null, devices: devices.value ? [devices.value] : [], people: people.filter(x => x.box.checked).map(x => x.p.id) } });
    } catch (e) { fail(e); }
    await refresh();
  }

  // ---- activity ----
  const resultText = r => r.state === "delivered" ? t("pn.result.delivered") : t(`pn.result.${r.state}`) + (r.message ? ` · ${r.message}` : "");
  const STATUS = { delivered: "ok", partial: "warn", refused: "warn", failed: "err", held: "idle" };
  async function renderHistory() {
    let entries = [];
    try { entries = (await call("history", { limit: 200 })).entries; } catch (e) { return fail(e); }
    $("historyEmpty").hidden = entries.length > 0;
    $("history").querySelector("tbody").replaceChildren(...entries.map(h => el("tr", {},
      el("td", { textContent: when(h.at) }),
      el("td", { textContent: h.source.startsWith("rule:") ? t(`pn.rule.${h.source.slice(5)}`) : h.source === "test" ? t("pn.source.test") : `${h.caller} · ${h.source}` }),
      el("td", {}, el("span", { className: "pkm-clamp", textContent: h.title })),
      el("td", { textContent: h.recipient === "me" ? t("pn.to.me") : h.recipient }),
      el("td", { textContent: t(`pn.level.${h.level}`) }),
      el("td", { title: h.message }, chip(t(`pn.result.${h.state}`), STATUS[h.state])))));
  }

  // ---- settings ----
  function renderSettings() {
    const c = state.config;
    if (document.activeElement !== $("server")) $("server").value = c.server;
    $("newSources").value = c.newSources;
    $("critical").value = c.criticalFromCallers;
    $("criticalPkm").checked = c.criticalFromPkm;
    if (document.activeElement !== $("machineLabel")) { $("machineLabel").value = c.machineLabel; $("machineLabel").placeholder = state.machine; }
    $("linkStyle").value = c.linkStyle;
    $("language").value = c.language;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    $("tzNote").textContent = t("pn.settings.tz", { tz: c.timeZone || tz });
    if (tz && c.timeZone !== tz) void call("config.set", { patch: { timeZone: tz } }).catch(() => undefined);
  }
  async function setConfig(patch) { try { await call("config.set", { patch }); } catch (e) { fail(e); } await refresh(); }

  // ---- wiring ----
  PKM.tabs($("tabs"), value => {
    tab = value;
    for (const id of ["devices", "people", "sources", "activity", "settings"]) $(`part-${id}`).hidden = id !== value;
    if (value === "activity") void renderHistory();
  });
  $("addMine").onclick = () => $("addPanelMine").replaceChildren(addPanel("mine"));
  $("addPerson").onclick = () => $("addPanelPerson").replaceChildren(addPanel("person"));
  $("testAll").onclick = async event => {
    const restore = PKM.busy(event.currentTarget, { label: t("pn.sending") });
    try { const r = await call("test", {}); PKM.toast(resultText(r), { icon: r.state === "delivered" ? "pass" : "error" }); } catch (e) { fail(e); } finally { restore(); }
    if (tab === "activity") void renderHistory();
  };
  let serverApproval = null;
  $("saveServer").onclick = async event => {
    const restore = PKM.busy(event.currentTarget, { label: t("pn.saving") });
    try {
      const r = await call("server.set", { server: $("server").value });
      PKM.toast(r.granted ? t("pn.settings.serverSaved") : t("pn.settings.serverAsk"), { icon: r.granted ? "pass" : "warning" });
      // The address waits for the user's permission: Allow / Deny right under it; allowed, it is saved.
      serverApproval?.destroy();
      serverApproval = !r.granted && r.approval ? PKM.approvalBanner($("serverApproval"), { id: r.approval,
        onDecided: state => { if (state === "approved") $("saveServer").click(); } }) : null;
    } catch (e) { fail(e); } finally { restore(); }
    await refresh();
  };
  $("newSources").onchange = () => setConfig({ newSources: $("newSources").value });
  $("critical").onchange = () => setConfig({ criticalFromCallers: $("critical").value });
  $("criticalPkm").onchange = () => setConfig({ criticalFromPkm: $("criticalPkm").checked });
  $("machineLabel").onchange = () => setConfig({ machineLabel: $("machineLabel").value });
  $("linkStyle").onchange = () => setConfig({ linkStyle: $("linkStyle").value });
  $("language").onchange = () => setConfig({ language: $("language").value });
  addEventListener("pkm:locale", render);
  PKM.events(["phone-notify.*"], () => void refresh());
  PKM.onShow(() => void refresh());
  // An open invite waits for the phone: look again every few seconds while it is open.
  setInterval(() => { if (!document.hidden && (invites.mine || invites.person)) void refresh(); }, 3000);
  void refresh();
})();
