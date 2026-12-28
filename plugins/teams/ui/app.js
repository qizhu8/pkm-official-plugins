// Settings › Teams. Everything goes to the view's own plugin (`pkm.teams`), which decides; this page only shows it.
(() => {
  const $ = id => document.getElementById(id);
  const t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.teams", method, args);
  const fail = error => PKM.toast(error?.message ?? String(error), { icon: "error" });
  const LICENCE = "https://www.microsoft.com/licensing/guidance/Microsoft-365-Unattended-License";
  const TONE = { off: "idle", asked: "warn", starting: "idle", on: "ok", "sign-in": "warn", window: "warn", refused: "err", "no-list": "err", changed: "err", stopped: "warn", failed: "err" };
  const KINDS = ["person", "group", "meeting", "channel"], ICON = { person: "account", group: "organization", meeting: "calendar", channel: "megaphone" };
  const YEAR = 365 * 86_400_000, PART = 50;
  let state = null, result = "";
  /** Every chat, only while this page is open: it is asked for when the page is shown and dropped when it is left. */
  let chats = null, loading = false, trouble = "", most = PART, old = false;
  const when = at => {
    const minutes = Math.round((at - Date.now()) / 60_000), of = new Intl.RelativeTimeFormat(document.documentElement.lang || undefined, { numeric: "auto", style: "short" });
    return minutes > -60 ? of.format(minutes, "minute") : minutes > -1440 ? of.format(Math.round(minutes / 60), "hour") : minutes > -43_200 ? of.format(Math.round(minutes / 1440), "day")
      : new Date(at).toLocaleDateString(document.documentElement.lang || undefined, { year: "numeric", month: "short", day: "numeric" });
  };
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const icon = name => el("span", { className: `codicon codicon-${name}`, ariaHidden: "true" });

  function row(c, mode) {
    const name = c.name || t("tm.noName"), modes = c.kind === "channel" ? ["off", "tell"] : ["off", "tell", "draft"];
    const pick = el("select", { className: "pkm-select", ariaLabel: t("tm.mode.of", { name }) }, ...modes.map(m => el("option", { value: m, textContent: t(`tm.mode.${m}`) })));
    pick.value = mode;
    pick.onchange = () => void listen(pick, c);
    return el("li", {}, el("span", { className: "tm-line", title: name }, icon(ICON[c.kind]), el("span", { className: "tm-name", textContent: name })), el("span", { className: "tm-when pkm-muted", textContent: c.at ? when(c.at) : "" }), pick);
  }
  const reason = why => t(`tm.why.${["draft", "changed", "no-line", "not-ready", "not-allowed", "stopped", "newer"].includes(why) ? why : "failed"}`);

  /** The own chat, and (on every computer of the user) whether answers from there count here. */
  function renderOwn() {
    const s = state, last = s.ownLast;
    $("ownRow").hidden = s.phase === "off" || s.phase === "asked";
    $("thereRow").hidden = !s.ownThere && !s.others || !$("ownRow").hidden && !s.ownOther;
    $("ownCard").hidden = $("ownRow").hidden && $("thereRow").hidden;
    $("ownOn").checked = s.ownChat || s.ownAsking;
    $("ownOn").disabled = s.phase !== "on" && !s.ownChat;
    $("there").checked = s.ownThere;
    $("ownText").textContent = t("tm.own.text");
    const say = s.ownAsking ? t("tm.is.asked") : s.ownOther && !s.ownChat ? t("tm.own.other", { name: s.ownOther }) : s.ownChat && last && last.end !== "sent" ? last.end === "unknown" ? t("tm.own.unknown") : t("tm.own.failed", { why: reason(last.why) }) : "";
    $("ownState").hidden = !say || $("ownRow").hidden;
    $("ownState").textContent = say;
  }

  // ---- drafts: what the user types here stays while the page is drawn again
  const typed = new Map();
  function renderDrafts() {
    const s = state, say = s.drafting ? t("tm.drafting") : s.draftFailed ? t(`tm.draft.none.${["no-text", "many"].includes(s.draftFailed.why) ? s.draftFailed.why : "model"}`, { name: s.draftFailed.name }) : "";
    $("draftCard").hidden = !s.drafts.length && !say;
    $("draftState").hidden = !say;
    $("draftState").textContent = say;
    if ($("drafts").contains(document.activeElement) && document.activeElement.tagName === "TEXTAREA" && s.drafts.some(d => d.id === document.activeElement.dataset.draft && d.state === "ready")) return;
    $("drafts").replaceChildren(...s.drafts.map(d => {
      const editing = typed.has(d.id) && d.state === "ready", busy = d.state === "sending";
      const box = editing ? el("textarea", { className: "pkm-textarea", value: typed.get(d.id), maxLength: 4000, ariaLabel: t("tm.draft.to", { name: d.name }) }) : el("p", { className: "tm-text", textContent: d.text });
      if (editing) { box.dataset.draft = d.id; box.oninput = () => typed.set(d.id, box.value); }
      const button = (key, cls, run) => { const b = el("button", { className: `pkm-btn ${cls}`.trim(), textContent: t(key), disabled: busy }); b.onclick = () => run(b); return b; };
      const note = d.state === "outdated" ? t("tm.draft.outdated") : d.state === "unknown" ? t("tm.draft.unknown") : busy ? t("tm.draft.sending") : d.why ? t("tm.draft.failed", { why: reason(d.why) }) : "";
      return el("div", { className: "tm-draft" }, el("strong", { textContent: t("tm.draft.to", { name: d.name }) }), box, note ? el("p", { className: d.state === "ready" || d.state === "unknown" ? "" : "pkm-muted", role: "status", textContent: note }) : "",
        el("div", { className: "tm-row" }, ...(d.state === "ready" || busy ? [button("tm.draft.send", "primary", b => draftDo(b, "draft.send", { id: d.id, text: typed.get(d.id) ?? d.text })),
          ...(editing ? [] : [button("tm.draft.edit", "", () => { typed.set(d.id, d.text); renderDrafts(); document.querySelector(`textarea[data-draft="${d.id}"]`)?.focus(); })])] : []),
        ...(d.state === "outdated" ? [button("tm.draft.renew", "primary", b => draftDo(b, "draft.renew", { id: d.id }))] : []), button("tm.draft.drop", "", b => draftDo(b, "draft.drop", { id: d.id }))));
    }));
  }
  async function draftDo(button, method, args) {
    const restore = PKM.busy(button);
    document.activeElement?.blur?.();
    try {
      const { result: r, ...now } = await call(method, args);
      Object.assign(state, now);
      if (r?.state === "sent") PKM.toast(t("tm.draft.sent"), { icon: "check" });
      if (method !== "draft.send" || r?.state === "sent") typed.delete(args.id);
    } catch (error) { fail(error); } finally { restore(); render(); }
  }
  let models = null;
  function renderModel() {
    const on = state.chosen.some(c => c.mode === "draft");
    $("modelRow").hidden = !on || !models;
    if (on && !models) void call("models").then(m => { models = m; renderModel(); }, () => {});
    if (!on || !models) return;
    $("model").replaceChildren(el("option", { value: "", textContent: models.used && !models.picked ? t("tm.model.auto", { name: models.used }) : t("tm.model.pkm") }), ...models.models.map(m => el("option", { value: m.id, textContent: m.label })));
    $("model").value = models.picked;
  }

  function renderList() {
    const s = state, ready = s.phase === "on";
    $("chatCard").hidden = !ready && !s.chosen.length;
    if ($("chatCard").hidden) return;
    const chosen = new Map(s.chosen.map(c => [c.id, c])), words = $("search").value.trim().toLowerCase(), kind = $("kind").value;
    const fits = c => (!kind || c.kind === kind) && (!words || (c.name || "").toLowerCase().includes(words));
    // The chosen ones first, with what is known of them from the list; then the others, the newest first.
    const known = new Map((chats ?? []).map(c => [c.id, c])), mine = s.chosen.map(c => ({ ...c, at: 0, ...known.get(c.id), mode: c.mode })).filter(fits);
    const rest = (chats ?? []).filter(c => !chosen.has(c.id) && fits(c)), recent = rest.filter(c => c.at > Date.now() - YEAR), shown = old ? rest : recent;
    $("list").replaceChildren(...mine.map(c => row(c, c.mode)), ...shown.slice(0, most).map(c => row(c, "off")));
    $("more").hidden = shown.length <= most;
    $("more").textContent = t("tm.more", { n: shown.length - most });
    $("old").hidden = old || shown.length > most || rest.length === recent.length;
    $("old").textContent = t("tm.older", { n: rest.length - recent.length });
    const say = loading && !chats ? t("tm.reading") : trouble || (chats && !mine.length && !shown.length && $("old").hidden ? t("tm.none") : "");
    $("listState").hidden = !say;
    $("listState").textContent = say;
  }
  async function load() {
    if (loading || !state?.canList) return;
    loading = true;
    renderList();
    try { chats = (await call("chats")).chats; trouble = ""; } catch (error) { trouble = error?.message ?? String(error); } finally { loading = false; }
    renderList();
  }
  async function listen(pick, c) {
    pick.disabled = true;
    try { state = await call("listen", { id: c.id, mode: pick.value }); } catch (error) { fail(error); }
    render();
  }

  const size = bytes => bytes ? bytes >= 1e9 ? t("tm.gb", { n: (bytes / 1e9).toFixed(1) }) : t("tm.mb", { n: Math.round(bytes / 1e6) }) : "?";
  function render() {
    if (!state) return;
    const s = state, on = s.phase !== "off", missing = s.browser === "missing";
    $("chip").textContent = t(`tm.chip.${s.phase}`);
    $("chip").className = `pkm-chip ${TONE[s.phase] ?? "idle"}`;
    $("status").textContent = missing ? t("tm.missing") : s.phase === "off" && s.denied ? t("tm.denied") : s.why === "no-window" ? t("tm.noWindow") : s.phase === "stopped" ? t("tm.is.stopped", { size: size(s.needed) }) : s.phase === "on" && !s.chosen.length ? t("tm.is.on.none") : t(s.phase === "sign-in" && s.open ? "tm.is.signing-in" : `tm.is.${s.phase}`);
    $("account").hidden = !s.account || !on;
    $("account").textContent = t("tm.account", { name: s.account });
    $("connect").hidden = on || missing;
    $("reopen").hidden = s.phase !== "stopped";
    $("show").hidden = !["sign-in", "refused", "no-list"].includes(s.phase) || s.why === "no-window";
    $("show").textContent = t(s.phase === "sign-in" && !s.open ? "tm.signIn" : "tm.show");
    $("end").hidden = !on;
    $("end").textContent = t(s.phase === "asked" ? "tm.cancel" : "tm.end");
    $("buttons").hidden = missing;
    $("own").hidden = on || missing || !s.own.length;
    $("own").replaceChildren(...s.own.map(b => {
      const button = Object.assign(document.createElement("button"), { className: "pkm-btn", textContent: t("tm.own", { name: b.name }) });
      button.onclick = () => act(button, "connect", { browser: b.id });
      return button;
    }));
    $("before").hidden = on;
    $("rules").replaceChildren(t("tm.note.rules"), " ", Object.assign(document.createElement("a"), { href: LICENCE, target: "_blank", rel: "noreferrer", textContent: t("tm.note.licence") }));
    renderOwn();
    renderDrafts();
    renderModel();
    $("chatsText").textContent = t("tm.chats.text");
    const r = s.test?.result;
    $("test").hidden = !s.canWrite;
    $("testState").hidden = !r && !(s.write === "asked" && !s.ownAsking);
    $("testState").textContent = r ? r.state === "sent" ? t("tm.test.sent") : r.state === "unknown" ? t("tm.own.unknown") : t("tm.test.failed", { why: reason(r.why) }) : t("tm.is.asked");
    $("newCard").hidden = !s.heard.length;
    $("news").replaceChildren(...s.heard.map(h => el("li", {}, icon(ICON[h.kind]), el("span", { className: "tm-grow", textContent: h.kind === "person" ? h.name || h.from : t("tm.news", { name: h.from || t("tm.somebody"), chat: h.name }) }), el("span", { className: "tm-when pkm-muted", textContent: when(h.at) }))));
    renderList();
    $("checkText").textContent = `${t("tm.check.text")}${s.wait ? ` ${t("tm.check.wait", { n: s.wait })}` : ""}`;
    $("checkCard").hidden = !s.canCheck && !result;
    $("check").disabled = !s.canCheck;
    $("resultBox").hidden = !result;
    $("result").textContent = result;
    $("details").hidden = !on || s.phase === "asked";
    $("switch").hidden = s.phase !== "on";
    const list = [s.writeSince && [t("tm.fact.write"), t("tm.fact.allowedText", { date: new Date(s.writeSince).toLocaleDateString(document.documentElement.lang || undefined, { dateStyle: "medium" }) })], s.allowedAt && [t("tm.fact.allowed"), t("tm.fact.allowedText", { date: new Date(s.allowedAt).toLocaleDateString(document.documentElement.lang || undefined, { dateStyle: "medium" }) })], s.listMs !== null && [t("tm.fact.start"), t("tm.seconds", { n: (s.listMs / 1000).toFixed(1) })], s.memory && [t("tm.fact.memory"), size(s.memory)], s.uses && [t("tm.fact.browser"), s.uses]].filter(Boolean);
    $("facts").hidden = !list.length;
    $("facts").replaceChildren(...list.map(([label, value]) => {
      const row = document.createElement("div");
      row.append(Object.assign(document.createElement("dt"), { textContent: label }), Object.assign(document.createElement("dd"), { textContent: value }));
      return row;
    }));
  }
  async function refresh() {
    try { state = await call("state"); } catch (error) { return fail(error); }
    render();
    if (!document.hidden && !chats && !trouble) void load();
  }
  function kinds() {
    const now = $("kind").value;
    $("kind").replaceChildren(el("option", { value: "", textContent: t("tm.kind.all") }), ...KINDS.map(k => el("option", { value: k, textContent: t(`tm.kind.${k}`) })));
    $("kind").value = now;
  }
  async function act(button, method, args) {
    const restore = PKM.busy(button);
    try { state = await call(method, args); } catch (error) { fail(error); await refresh(); } finally { restore(); render(); }
  }
  $("search").oninput = $("kind").onchange = () => { most = PART; renderList(); };
  $("more").onclick = () => { most += PART * 2; renderList(); };
  $("old").onclick = () => { old = true; renderList(); };
  $("ownOn").onchange = () => act($("ownOn"), "own", { on: $("ownOn").checked });
  $("there").onchange = () => act($("there"), "own", { there: $("there").checked });
  $("model").onchange = async () => { try { models = await call("model", { model: $("model").value }); } catch (error) { fail(error); } renderModel(); };
  $("test").onclick = () => act($("test"), "test");
  $("reopen").onclick = () => act($("reopen"), "reopen");
  $("forget").onclick = () => act($("forget"), "forget");
  $("connect").onclick = () => act($("connect"), "connect");
  $("end").onclick = () => { result = trouble = ""; chats = null; void act($("end"), "disconnect"); };
  $("show").onclick = () => act($("show"), "show");
  $("switch").onclick = () => act($("switch"), "show", { account: true });
  $("check").onclick = async () => {
    const restore = PKM.busy($("check"));
    try { result = (await call("check")).text; } catch (error) { result = ""; fail(error); } finally { restore(); render(); }
  };
  $("copy").onclick = () => PKM.copy(result, { toast: t("tm.copied") });
  addEventListener("pkm:locale", () => { kinds(); render(); });
  const looked = () => { if (!document.hidden && state?.heard.length) void call("seen").catch(() => undefined); };
  PKM.events(["teams.*"], () => void refresh());
  PKM.onShow(() => { chats = null; trouble = ""; void refresh().then(looked); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) { chats = null; old = false; most = PART; if (state) renderList(); } });
  kinds();
  void refresh().then(looked);
})();
