// Settings › Teams. Everything goes to the view's own plugin (`pkm.teams`), which decides; this page only shows it.
(() => {
  const $ = id => document.getElementById(id);
  const t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.teams", method, args);
  const fail = error => PKM.toast(error?.message ?? String(error), { icon: "error" });
  let state = null, banner = null, typed = false;

  function problemText({ reason, text }) {
    const key = `tm.problem.${reason}`;
    return ["other-computer", "no-access", "not-there"].includes(reason) ? t(key, { text }) : t("tm.problem.failed", { text });
  }
  function statusText() {
    const s = state, active = s.task && ["needs-grant", "running", "paused", "confirm", "handoff"].includes(s.task.state);
    if (s.problem) return problemText(s.problem);
    if (active) return t("tm.task.text");
    if (s.status === "confirm") return t("tm.confirm.text", s.by);
    if (s.status === "test") return t("tm.test.text");
    if (s.task && ["failed", "stopped", "denied"].includes(s.task.state) && s.status !== "on") return t("tm.task.failed", { reason: s.task.reason ?? "" });
    if (s.status === "paused") return t("tm.paused.text");
    if (s.status !== "on") return t("tm.off.text");
    const tested = s.testedAt ? ` ${t("tm.tested.text", { time: new Date(s.testedAt).toLocaleString(document.documentElement.lang || undefined, { dateStyle: "short", timeStyle: "short" }) })}` : "";
    return s.other ? t("tm.other.text", { computer: s.other.alias, name: s.owner.name, open: s.open }) : t("tm.on.text", { ...s.owner, open: s.open }) + tested;
  }
  function render() {
    if (!state) return;
    const s = state, waits = s.status === "test" || s.status === "confirm";
    $("status").textContent = statusText();
    $("chip").textContent = t(s.problem ? "tm.chip.problem" : waits ? "tm.chip.test" : s.status === "on" ? "tm.chip.on" : "tm.chip.off");
    $("chip").className = `pkm-chip ${s.problem ? "err" : waits ? "warn" : s.status === "on" ? "ok" : "idle"}`;
    $("yes").hidden = $("no").hidden = s.status !== "confirm";
    $("take").hidden = s.problem?.reason !== "other-computer";
    $("test").hidden = !s.folder;
    $("on").hidden = s.status !== "paused";
    $("off").hidden = s.status !== "on" && s.status !== "test";
    if (!typed) { $("folder").value = s.folder; $("email").value = s.email; }
    $("zip").textContent = s.zip;
    $("cloud").textContent = s.cloud ? `${s.cloud}/Requests` : "";
    $("to").textContent = s.email;
  }
  async function refresh() { try { state = await call("state"); } catch (error) { return fail(error); } render(); }
  async function computers() {
    const { computers } = await call("computers").catch(() => ({ computers: [] }));
    $("others").hidden = !computers.length;
    $("computers").replaceChildren(...computers.map(c => {
      const b = Object.assign(document.createElement("button"), { type: "button", className: "pkm-btn", textContent: t("tm.use", { name: c.alias }) });
      b.onclick = () => act(b, "use", c);
      return b;
    }));
  }

  async function act(button, method, args) {
    const restore = PKM.busy(button);
    try { const r = await call(method, args); state = r.state; return r; } catch (error) { fail(error); await refresh(); return null; } finally { restore(); render(); }
  }
  /** The folder and the address; false while PKM waits for the user's permission (`then` follows once it is given). */
  async function prepare(button, then) {
    const r = await act(button, "prepare", { folder: $("folder").value, email: $("email").value });
    if (!r) return false;
    typed = false;
    banner?.destroy();
    banner = null;
    if (!r.ready && r.approval) banner = PKM.approvalBanner($("approval"), { id: r.approval, message: t("tm.permission"), onDecided: decision => { if (decision === "approved") then(); } });
    return r.ready;
  }
  async function byHand() { if (await prepare($("hand"), byHand)) $("steps").hidden = false; }
  async function setUp() { if (await prepare($("setup"), setUp) && !await act($("setup"), "desktop.start")) $("steps").hidden = false; }

  $("setup").onclick = setUp;
  $("hand").onclick = byHand;
  $("folder").oninput = $("email").oninput = () => { typed = true; };
  $("test").onclick = async () => { if (await act($("test"), "test")) PKM.toast(t("tm.sent"), { icon: "pass" }); };
  $("yes").onclick = () => act($("yes"), "confirm", { yes: true });
  $("no").onclick = () => act($("no"), "confirm", { yes: false });
  $("take").onclick = () => act($("take"), "take");
  $("on").onclick = () => act($("on"), "turn", { on: true });
  $("off").onclick = () => act($("off"), "turn", { on: false });
  addEventListener("pkm:locale", () => { render(); void computers(); });
  PKM.events(["teams.*"], () => void refresh());
  PKM.onShow(() => { void refresh(); void computers(); });
  void refresh();
  void computers();
})();
