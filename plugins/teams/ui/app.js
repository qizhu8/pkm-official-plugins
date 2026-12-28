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

  function row(c, on) {
    const box = el("input", { type: "checkbox", role: "switch", checked: on });
    box.onchange = () => void listen(box, c);
    const name = c.name || t("tm.noName");
    return el("li", {}, el("label", { title: name }, box, icon(ICON[c.kind]), el("span", { className: "tm-name", textContent: name })), el("span", { className: "tm-when pkm-muted", textContent: c.at ? when(c.at) : "" }));
  }
  function renderList() {
    const s = state, ready = s.phase === "on";
    $("chatCard").hidden = !ready && !s.chosen.length;
    if ($("chatCard").hidden) return;
    const chosen = new Map(s.chosen.map(c => [c.id, c])), words = $("search").value.trim().toLowerCase(), kind = $("kind").value;
    const fits = c => (!kind || c.kind === kind) && (!words || (c.name || "").toLowerCase().includes(words));
    // The chosen ones first, with what is known of them from the list; then the others, the newest first.
    const known = new Map((chats ?? []).map(c => [c.id, c])), mine = s.chosen.map(c => ({ ...c, at: 0, ...known.get(c.id) })).filter(fits);
    const rest = (chats ?? []).filter(c => !chosen.has(c.id) && fits(c)), recent = rest.filter(c => c.at > Date.now() - YEAR), shown = old ? rest : recent;
    $("list").replaceChildren(...mine.map(c => row(c, true)), ...shown.slice(0, most).map(c => row(c, false)));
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
  async function listen(box, c) {
    box.disabled = true;
    try { state = await call("listen", { id: c.id, on: box.checked }); } catch (error) { fail(error); }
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
    const list = [s.allowedAt && [t("tm.fact.allowed"), t("tm.fact.allowedText", { date: new Date(s.allowedAt).toLocaleDateString(document.documentElement.lang || undefined, { dateStyle: "medium" }) })], s.listMs !== null && [t("tm.fact.start"), t("tm.seconds", { n: (s.listMs / 1000).toFixed(1) })], s.memory && [t("tm.fact.memory"), size(s.memory)], s.uses && [t("tm.fact.browser"), s.uses]].filter(Boolean);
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
