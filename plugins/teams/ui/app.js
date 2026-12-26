// Settings › Teams. Everything goes to the view's own plugin (`pkm.teams`), which decides; this page only shows it.
(() => {
  const $ = id => document.getElementById(id);
  const t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.teams", method, args);
  const fail = error => PKM.toast(error?.message ?? String(error), { icon: "error" });
  const ACTIVE = { "needs-grant": "needs-grant", running: "running", paused: "needs-you", confirm: "needs-you", handoff: "needs-you" };
  let state = null, banner = null, others = [], typed = false, again = false, steps = false, why = null;

  const task = () => ACTIVE[state.task?.state];
  function statusText() {
    const s = state;
    if (s.problem) return t(["other-computer", "no-access", "not-there"].includes(s.problem.reason) ? `tm.problem.${s.problem.reason}` : "tm.problem.failed", { text: s.problem.text });
    if (task()) return t(`tm.task.${task()}`);
    if (s.status === "confirm") return t("tm.confirm.text", s.by);
    if (s.status === "test") return t("tm.test.text");
    if (s.status === "on") return s.other ? t("tm.other.text", { computer: s.other.alias, name: s.owner.name }) : t("tm.on.text", s.owner);
    if (["denied", "stopped", "failed"].includes(s.task?.state)) return t(`tm.task.${s.task.state}`);
    return t(s.status === "paused" ? "tm.paused.text" : "tm.off.text");
  }
  function render() {
    if (!state) return;
    const s = state, waits = s.status === "test" || s.status === "confirm", busy = !!task(), form = !busy && !waits && s.windows && (again || s.status === "off");
    $("status").textContent = statusText();
    const [chip, tone] = s.problem ? ["problem", "err"] : busy ? ["setup", "info"] : waits ? ["test", "warn"] : s.status === "on" ? ["on", "ok"] : ["off", "idle"];
    $("chip").textContent = t(`tm.chip.${chip}`);
    $("chip").className = `pkm-chip ${tone}`;
    const show = { yes: s.status === "confirm", no: s.status === "confirm", stop: busy, take: s.problem?.reason === "other-computer", on: s.status === "paused" && !busy, test: s.ready && !busy && (s.status === "on" || s.status === "test" || steps),
      again: s.windows && !busy && !waits && !again && s.status !== "off", off: !busy && (s.status === "on" || s.status === "test") };
    for (const [id, shown] of Object.entries(show)) $(id).hidden = !shown;
    $("buttons").hidden = !Object.values(show).some(Boolean);
    $("form").hidden = !form;
    $("hint").hidden = s.ready;
    if (!typed) { $("folder").value = s.folder; $("email").value = s.email; }
    $("why").hidden = !why;
    $("why").textContent = why ? t(`tm.desktop.${why.why}`, { text: why.text ?? "" }) : "";
    $("steps").hidden = !steps || !s.ready;
    $("zip").textContent = s.zip;
    $("cloud").textContent = s.cloud ? `${s.cloud}/Requests` : "";
    $("to").textContent = s.email;
    const choose = !busy && !waits && (s.status === "off" || again);
    $("others").hidden = !choose || !others.length;
    $("windows").hidden = !choose || s.windows || !!others.length;
  }
  async function refresh() { try { state = await call("state"); } catch (error) { return fail(error); } render(); }
  async function computers() {
    others = (await call("computers").catch(() => null))?.computers ?? [];
    $("computers").replaceChildren(...others.map(c => {
      const b = Object.assign(document.createElement("button"), { type: "button", className: "pkm-btn", textContent: t("tm.use", { name: c.alias }) });
      b.onclick = () => act(b, "use", c);
      return b;
    }));
    render();
  }

  async function act(button, method, args) {
    const restore = PKM.busy(button);
    try { const r = await call(method, args); state = r.state; return r; } catch (error) { fail(error); await refresh(); return null; } finally { restore(); render(); }
  }
  /** The folder and the address; false while PKM waits for the user's permission (`then` follows once it is given). */
  async function prepare(button, then) {
    why = null; steps = false;
    const r = await act(button, "prepare", { folder: $("folder").value, email: $("email").value });
    if (!r) return false;
    typed = false;
    banner?.destroy();
    banner = null;
    if (!r.ready && r.approval) banner = PKM.approvalBanner($("approval"), { id: r.approval, message: t("tm.permission"), onDecided: decision => { if (decision === "approved") then(); } });
    return r.ready;
  }
  async function byHand() { if (await prepare($("hand"), byHand)) { steps = true; render(); } }
  async function setUp() {
    if (!await prepare($("setup"), setUp)) return;
    const r = await act($("setup"), "desktop.start");
    if (r?.started) again = false;
    else if (r) { why = r; steps = true; }
    render();
  }

  $("setup").onclick = setUp;
  $("hand").onclick = byHand;
  $("folder").oninput = $("email").oninput = () => { typed = true; };
  $("again").onclick = () => { again = true; render(); };
  $("stop").onclick = () => act($("stop"), "desktop.stop");
  $("test").onclick = async () => { if (await act($("test"), "test")) { again = steps = false; why = null; render(); } };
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
