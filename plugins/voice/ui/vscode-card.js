// "Talk in VS Code's own Chat": the switch, the line to paste into VS Code's settings, and whether it is there. PKM's
// extension looks at the settings and sets the rest; the plugin tells what it saw (`vscode.state`).
window.VsCodeCard = card => {
  const t = (key, vars) => PKM.t(key, vars), $ = name => card.querySelector(`[data-vs="${name}"]`);
  const call = (method, args = {}) => PKM.capability("pkm.voice", method, args);
  const HOSTS = "0.0.0.0 falcon-caas.mai.microsoft.com";
  let s = null, listens = true, later = 0;
  const when = at => new Intl.DateTimeFormat(PKM.i18n.locale, { dateStyle: "medium", timeStyle: "short" }).format(at);
  /** One sentence: what is so now, or what he has to do. */
  function status() {
    if (s.place === "away") return ["warn", t("vs.away")];
    if (!s.on) return ["ready", "partly", "filling"].includes(s.place) ? ["", t("vs.leaving")] : ["", ""];
    if (s.problem === "port") return ["warn", t("vs.port")];
    if (!listens) return ["warn", t("vs.noEar", { listen: t("vm.listen") })];
    if (s.place === "filling") return ["", t("vs.filling")];
    if (s.place !== "ready") return ["warn", t(`vs.${s.place}`)];
    if (s.connected) return ["ok", t("vs.connected")];
    const last = Math.max(s.used.dictation ?? 0, s.used.voice ?? 0);
    if (last) return ["ok", t("vs.used", { when: when(last) })];
    return ["ok", t("vs.ready")];
  }
  function render() {
    if (!s) return;
    const [mood, text] = status(), inside = s.on && s.place !== "away", there = !["missing", "other"].includes(s.place);
    clearTimeout(later); if (s.place === "filling") later = setTimeout(load, 4500);
    $("on").checked = s.on; $("on").disabled = s.place === "away" && !s.on;
    $("status").textContent = text; $("status").hidden = !text; $("status").className = mood === "warn" ? "pkm-form-note warn" : "";
    $("inside").hidden = !inside;
    if (!inside) return;
    $("talk").checked = s.talk;
    $("block").textContent = s.line ?? "";
    $("again").hidden = s.place !== "partly";
    $("lines").hidden = !s.line;
    $("steps").hidden = there; $("lines").open = !there;
    $("lines").classList.toggle("vs-plain", !there);
    // How he sees it himself: no extension can ask VS Code for the plan.
    $("plan").hidden = !(s.talk && !s.used.voice);
    $("profiles").hidden = !(s.talk && s.profiles);
    $("cleanup").hidden = !s.cleanup;
    $("version").hidden = !(s.version && !s.version.checked); $("version").textContent = s.version ? t("vs.version", { version: s.version.is }) : "";
    $("hosts").textContent = HOSTS;
  }
  async function set(patch) { try { s = await call("vscode.set", patch); } catch (error) { VoiceModels.oops(error); await load(); } render(); }
  async function load() { try { s = await call("vscode.state"); } catch { return; } card.hidden = false; render(); }
  $("on").onchange = () => set({ on: $("on").checked });
  $("talk").onchange = () => set({ talk: $("talk").checked });
  $("again").onclick = () => set({ on: true });
  $("copy").onclick = () => PKM.copy(s.line);
  $("copyHosts").onclick = () => PKM.copy(HOSTS);
  return { load, render, listening(yes) { if (yes !== listens) { listens = yes; render(); } } };
};
