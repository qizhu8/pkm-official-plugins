// Talk: whom to call. The call itself is a page in the user's browser (call.html): only there is a microphone.
(() => {
  const $ = id => document.getElementById(id), t = (key, vars) => PKM.t(key, vars), call = (method, args = {}) => PKM.capability("pkm.voice", method, args);
  const option = (value, text) => Object.assign(document.createElement("option"), { value, textContent: text });
  const minutes = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  let who = null, state = null, wanted = new URLSearchParams(location.search).get("surface") ?? "", url = "";

  function render() {
    const room = $("who").value.startsWith("room:") && who?.rooms.find(r => `room:${r.id}` === $("who").value);
    $("memberRow").hidden = !room || !room.members.length;
    const s = state, c = s?.active;
    $("now").hidden = $("chip").hidden = !c;
    if (c) { $("chip").textContent = t("tk.on"); $("nowText").textContent = t("tk.now", { name: c.name, time: minutes(c.seconds) }); }
    $("last").hidden = !s?.last || !!c;
    if (s?.last) $("last").textContent = t(s.last.usage ? "tk.last" : "tk.last.free", { name: s.last.name, time: minutes(s.last.seconds), n: s.last.usage ? (s.last.usage.input + s.last.usage.output).toLocaleString() : "" });
  }
  function fill() {
    const before = wanted || $("who").value;
    const chats = Object.assign(document.createElement("optgroup"), { label: t("tk.chats") }), rooms = Object.assign(document.createElement("optgroup"), { label: t("tk.rooms") });
    chats.append(...(who?.chats ?? []).map(c => option(`chat:${c.id}`, c.title || c.id)));
    rooms.append(...(who?.rooms ?? []).map(r => option(`room:${r.id}`, r.name)));
    $("who").replaceChildren(option("chat:", t("tk.new")), ...(chats.children.length ? [chats] : []), ...(rooms.children.length ? [rooms] : []));
    if ([...$("who").options].some(o => o.value === before)) { $("who").value = before; wanted = ""; }
    members();
  }
  function members() {
    const room = who?.rooms.find(r => `room:${r.id}` === $("who").value), before = $("member").value;
    $("member").replaceChildren(...(room?.members ?? []).map(m => option(m.name, m.name)));
    const first = room?.members.find(m => m.name === before) ?? room?.members.find(m => m.agent) ?? room?.members[0];
    if (first) $("member").value = first.name;
    render();
  }
  async function refresh() { try { state = await call("call.state"); } catch (error) { return VoiceModels.oops(error); } render(); }
  let shown = null;
  /** With a manager nobody is chosen: one button. The others stay behind "Other…"; an older PKM has only them. */
  function withManager() {
    const has = who?.manager === true;
    if (has !== shown) { shown = has; $("managerCard").hidden = $("otherText").hidden = !has; $("other").open = !has; }
    // The button in PKM Chat: straight to the call.
    if (has && wanted === "manager") { wanted = ""; void callManager(); }
  }
  async function load() { try { who = await call("call.partners"); } catch { who = { chats: [], rooms: [] }; } fill(); withManager(); }
  async function callManager() {
    const restore = PKM.busy($("manager"));
    try {
      const page = await VoiceModels.browse("call.open", { target: { kind: "manager" } });
      url = page.url; $("managerOpened").textContent = t(page.opened ? "tk.opened" : "tk.copyIt");
      if (!page.opened) $("other").open = true;
      $("linkRow").hidden = page.opened; $("link").textContent = url;
    } catch (error) { VoiceModels.oops(error); } finally { restore(); }
  }
  $("manager").onclick = callManager;

  $("who").onchange = members;
  $("open").onclick = async () => {
    const [kind, ...rest] = $("who").value.split(":"), id = rest.join(":"), restore = PKM.busy($("open"));
    $("opened").textContent = ""; $("linkRow").hidden = true;
    try {
      const target = { kind, ...(id ? { id } : {}), ...(kind === "room" && $("member").value ? { member: $("member").value } : {}) };
      let page = await VoiceModels.browse("call.open", { target });
      if (page.ask) {
        if (!await PKM.confirm({ title: t("tk.unasked.title"), message: t("tk.unasked.text", { name: page.name }), ok: t("tk.unasked.ok"), cancel: t("vo.cancel") })) return;
        page = await VoiceModels.browse("call.open", { target, askFirst: true });
      }
      const { opened } = page;
      url = page.url;
      $("opened").textContent = t(opened ? "tk.opened" : "tk.copyIt");
      $("linkRow").hidden = opened;
      $("link").textContent = url;
    } catch (error) { VoiceModels.oops(error); } finally { restore(); }
  };
  $("copy").onclick = () => PKM.copy(url);
  $("end").onclick = async () => { try { state = await call("call.end"); } catch (error) { VoiceModels.oops(error); } render(); };
  addEventListener("message", e => { if (e.source === parent && e.data?.type === "pkm.surface") { wanted = String(e.data.surface ?? ""); fill(); void load(); } });
  addEventListener("pkm:locale", fill);
  let first = true;
  const what = (state, use) => state.models.filter(m => m.use === use && m.installed).sort((a, b) => b.inUse - a.inUse);
  VoiceModels.offer($("offer"));
  VoiceModels.mount($("listens"), "listen", s => {
    const now = what(s, "listen")[0];
    $("hearingText").textContent = now ? t("tk.hears", { names: VoiceModels.short(now.languages) }) : t("tk.hears.not");
    // Nothing to hear with: what to do is on top, not behind a click.
    if (first && !now) $("hearing").open = true;
    first = false;
  });
  VoiceModels.mount($("voices"), "voice", s => { const all = [...new Set([...(s.system?.languages ?? []), ...what(s, "voice").flatMap(m => m.languages)])]; $("speakingText").textContent = all.length ? t("tk.speaks", { names: VoiceModels.short(all) }) : t("tk.speaks.not"); });
  PKM.events(["voice.*"], () => { void refresh(); void VoiceModels.load(); });
  PKM.onShow(() => { void refresh(); void load(); void VoiceModels.load(); });
  setInterval(() => { if (state?.active && !document.hidden) void refresh(); }, 5000);
  fill(); void refresh(); void load(); void VoiceModels.load();
})();
