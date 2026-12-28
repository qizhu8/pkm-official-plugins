// Settings › Teams. Everything goes to the view's own plugin (`pkm.teams`), which decides; this page only shows it.
(() => {
  const $ = id => document.getElementById(id);
  const t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.teams", method, args);
  const fail = error => PKM.toast(error?.message ?? String(error), { icon: "error" });
  const LICENCE = "https://www.microsoft.com/licensing/guidance/Microsoft-365-Unattended-License";
  const TONE = { off: "idle", asked: "warn", starting: "idle", on: "ok", "sign-in": "warn", window: "warn", refused: "err", "no-list": "err", failed: "err" };
  let state = null, result = "";

  function render() {
    if (!state) return;
    const s = state, on = s.phase !== "off", missing = s.browser === "missing";
    $("chip").textContent = t(`tm.chip.${s.phase}`);
    $("chip").className = `pkm-chip ${TONE[s.phase] ?? "idle"}`;
    $("status").textContent = missing ? t("tm.missing") : s.phase === "off" && s.denied ? t("tm.denied") : s.why === "no-window" ? t("tm.noWindow") : t(s.phase === "sign-in" && s.open ? "tm.is.signing-in" : `tm.is.${s.phase}`);
    $("account").hidden = !s.account || !on;
    $("account").textContent = t("tm.account", { name: s.account });
    $("connect").hidden = on || missing;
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
    $("checkCard").hidden = !s.canCheck && !result;
    $("check").disabled = !s.canCheck;
    $("resultBox").hidden = !result;
    $("result").textContent = result;
    $("details").hidden = !on || s.phase === "asked";
    $("switch").hidden = s.phase !== "on";
    const list = [s.listMs !== null && [t("tm.fact.start"), t("tm.seconds", { n: (s.listMs / 1000).toFixed(1) })], s.memory && [t("tm.fact.memory"), `${Math.round(s.memory / 1e6)} MB`], s.uses && [t("tm.fact.browser"), s.uses]].filter(Boolean);
    $("facts").hidden = !list.length;
    $("facts").replaceChildren(...list.map(([label, value]) => {
      const row = document.createElement("div");
      row.append(Object.assign(document.createElement("dt"), { textContent: label }), Object.assign(document.createElement("dd"), { textContent: value }));
      return row;
    }));
  }
  async function refresh() { try { state = await call("state"); } catch (error) { return fail(error); } render(); }
  async function act(button, method, args) {
    const restore = PKM.busy(button);
    try { state = await call(method, args); } catch (error) { fail(error); await refresh(); } finally { restore(); render(); }
  }
  $("connect").onclick = () => act($("connect"), "connect");
  $("end").onclick = () => { result = ""; void act($("end"), "disconnect"); };
  $("show").onclick = () => act($("show"), "show");
  $("switch").onclick = () => act($("switch"), "show", { account: true });
  $("check").onclick = async () => {
    const restore = PKM.busy($("check"));
    try { result = (await call("check")).text; } catch (error) { result = ""; fail(error); } finally { restore(); render(); }
  };
  $("copy").onclick = () => PKM.copy(result, { toast: t("tm.copied") });
  addEventListener("pkm:locale", render);
  PKM.events(["teams.*"], () => void refresh());
  PKM.onShow(() => void refresh());
  void refresh();
})();
