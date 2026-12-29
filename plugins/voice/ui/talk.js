// Talk: whom to call (talk-card.js), and what PKM understands and speaks now. Everything is set in Settings › Voice.
(() => {
  const $ = id => document.getElementById(id), t = (key, vars) => PKM.t(key, vars), call = (method, args = {}) => PKM.capability("pkm.voice", method, args);
  const minutes = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  let state = null;

  function render() {
    const s = state, c = s?.active;
    $("now").hidden = $("chip").hidden = !c;
    if (c) { $("chip").textContent = t("tk.on"); $("nowText").textContent = t("tk.now", { name: c.name, time: minutes(c.seconds) }); }
    $("last").hidden = !s?.last || !!c;
    const credits = s?.last?.usage?.call.credits;
    if (s?.last) $("last").textContent = t(credits ? "tk.last" : "tk.last.free", { name: s.last.name, time: minutes(s.last.seconds), n: credits ? new Intl.NumberFormat(PKM.i18n.locale, credits < 1 ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: 2 }).format(credits) : "" });
  }
  const card = TalkCard($("card"));
  card.want(new URLSearchParams(location.search).get("surface") ?? "");
  async function refresh() { try { state = await call("call.state"); } catch (error) { return VoiceModels.oops(error); } render(); }

  $("end").onclick = async () => { try { state = await call("call.end"); } catch (error) { VoiceModels.oops(error); } render(); };
  $("set").onclick = () => parent.postMessage({ type: "pkm.open", route: "pkm.voice/voice" }, "*");
  addEventListener("message", e => { if (e.source === parent && e.data?.type === "pkm.surface") { card.want(String(e.data.surface ?? "")); void card.load(); } });
  addEventListener("pkm:locale", render);
  VoiceModels.offer($("offer"));
  VoiceModels.watch(s => {
    const of = use => s.models.filter(m => m.use === use && m.installed).sort((a, b) => b.inUse - a.inUse), hears = of("listen")[0], speaks = [...new Set([...(s.system?.languages ?? []), ...of("voice").flatMap(m => m.languages)])];
    $("set-row").hidden = false;
    $("hearingText").textContent = hears ? t("tk.hears", { names: VoiceModels.short(hears.languages) }) : t("tk.hears.not");
    $("speakingText").textContent = speaks.length ? t("tk.speaks", { names: VoiceModels.short(speaks) }) : t("tk.speaks.not");
    $("set").textContent = t(hears ? "tk.set" : "tk.set.first");
    $("set").classList.toggle("primary", !hears); $("open").classList.toggle("primary", !!hears);
  });
  PKM.events(["voice.*"], () => { void refresh(); void VoiceModels.load(); });
  PKM.onShow(() => { void refresh(); void card.load(); void VoiceModels.load(); });
  setInterval(() => { if (state?.active && !document.hidden) void refresh(); }, 5000);
  void refresh(); void card.load(); void VoiceModels.load();
})();
