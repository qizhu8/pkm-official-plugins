// Settings › Voice. The plugin decides everything; this page shows it. A PKM window that can make sound is the shell's business.
(() => {
  const $ = id => document.getElementById(id);
  const t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.voice", method, args);
  const fail = VoiceModels.oops;
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const SWITCHES = ["on", "needs", "done", "others", "machines", "lend"];
  let state = null, chats = null, said = "", moving = false;

  const place = where => where === "here" ? t("vo.on.here") : where === "window" ? t("vo.on.window") : where?.startsWith("machine:") ? where.slice(8) : "";
  /** Where it will speak now, by the plugin's own order. */
  function speaksOn(s) {
    const w = s.settings.where, up = s.machines.filter(m => m.online);
    if (w.startsWith("machine:")) { const m = up.find(x => x.hostId === w.slice(8)); return m ? { kind: "machine", name: m.alias } : { kind: "nowhere" }; }
    if (w === "here" || w === "auto" && s.here) return s.here && !s.here.problem ? { kind: "here" } : w === "here" ? { kind: "nowhere" } : { kind: "window" };
    const m = w === "auto" && up.find(x => /win|mac|darwin/i.test(x.os ?? ""));
    return m ? { kind: "machine", name: m.alias } : { kind: "window" };
  }
  const option = (value, text) => el("option", { value, textContent: text });
  function render() {
    if (!state) return;
    vscode.listening((state.call?.listens ?? [""]).length > 0);
    const s = state, set = s.settings, now = s.now, where = speaksOn(s);
    const mood = !set.on ? "off" : set.silent ? "silent" : s.quietNow ? "quiet" : "on";
    $("chip").textContent = t(`vo.chip.${mood}`);
    $("chip").className = `pkm-chip ${{ off: "idle", silent: "warn", quiet: "idle", on: "ok" }[mood]}`;
    for (const k of SWITCHES) $(k).checked = set[k];
    $("where").textContent = t(`vo.is.${where.kind}`, { name: where.name });
    $("better").hidden = !(where.kind === "window" && !s.here);
    const trouble = s.noVoice?.length ? t("vo.noVoice", { names: s.noVoice.map(VoiceModels.name).join(t("vm.comma")) }) : s.here?.problem ? t("vo.problem") : s.needsClick ? t("vo.click") : s.problem === "nowhere" ? t("vo.nowhere") : s.fallback ? t("vo.fallback", { why: t(`vm.why.${s.fallback}`) }) : "";
    $("trouble").hidden = !trouble;
    $("trouble").textContent = trouble;
    $("silence").hidden = !set.on;
    $("silence").textContent = t(set.silent ? "vo.unsilence" : "vo.silence");
    $("said").textContent = said;
    $("nowBox").hidden = !now;
    $("nowText").textContent = now ? now.title ? `${now.title}: ${now.text}` : now.text : "";
    $("nowPart").textContent = now && now.total > 1 ? t("vo.reading", { n: now.index + 1, total: now.total }) : "";
    $("pause").textContent = t(now?.paused ? "vo.resume" : "vo.pause");
    $("pause").hidden = !!now?.where?.startsWith("machine:");
    $("machinesRow").hidden = !s.here;
    far(s.far ?? { chosen: null, offers: [], empty: [] });
    rows();
    $("chats").replaceChildren(...set.chats.map(c => el("li", {}, el("span", { className: "vo-grow", textContent: c.title || c.id }), button(t("vo.remove"), () => save({ chat: { id: c.id, on: false } })))));
    $("addChat").replaceChildren(option("", t("vo.chats.add")), ...(chats ?? []).filter(c => !set.chats.some(x => x.id === c.id)).map(c => option(c.id, c.title || c.id)));
    $("sourceCard").hidden = !s.sources.length;
    // Who asks now is seen at once; who was answered is with the rest.
    if (s.sources.some(x => x.state === "pending")) $("more").before($("sourceCard")); else $("howCard").before($("sourceCard"));
    $("sources").replaceChildren(...s.sources.map(x => el("li", {}, el("span", { className: "vo-grow", textContent: x.label }), el("span", { className: "pkm-muted", textContent: t(`vo.source.${x.state}`) }),
      ...(x.state === "pending" ? [] : [button(t(x.state === "allowed" ? "vo.source.block" : "vo.source.allow"), () => source(x.id, x.state === "allowed" ? "blocked" : "allowed"))]))));
    $("place").replaceChildren(option("auto", t("vo.where.auto")), ...(s.here ? [option("here", t("vo.where.here"))] : []), option("window", t("vo.where.window")),
      ...s.machines.map(m => option(`machine:${m.hostId}`, t(m.online ? "vo.where.machine" : "vo.where.offline", { name: m.alias }))));
    $("place").value = set.where;
    if (!moving) { $("speed").value = set.speed; $("volume").value = set.volume; }
    numbers();
    if (document.activeElement !== $("wishes")) $("wishes").value = set.wishes ?? "";
    $("quiet").checked = !!set.quiet;
    $("from").disabled = $("to").disabled = !set.quiet;
    if (set.quiet) { $("from").value = set.quiet.from; $("to").value = set.quiet.to; }
    $("mic").textContent = t(s.microphone === "known" ? "vo.mic" : "vo.mic.unknown");
  }
  let models = [];
  /** What is of use only with the graphics card here, or with his other computer. */
  const rows = () => { $("lendRow").hidden = !models.some(m => m.card?.there && m.installed); $("wishesRow").hidden = !models.some(m => m.use === "write" && m.installed) && !state?.far?.chosen; };
  /** His other computers with a graphics card: one switch each, and below it how it is now. */
  function far(f) {
    const c = f.chosen, row = (id, name, checked, text, work) => {
      const input = el("input", { type: "checkbox", checked, id }), label = el("label", { className: "vo-switch" }, input, el("span", { textContent: name }), el("small", { className: "pkm-muted", textContent: text }));
      input.setAttribute("role", "switch");
      input.onchange = async () => { input.disabled = true; try { state = await call("far", work(input.checked)); } catch (error) { fail(error); } render(); void VoiceModels.load(); };
      return label;
    }, what = o => o.ear && o.speaker ? "both" : o.ear ? "ear" : "voice", focus = document.activeElement?.id;
    $("farCard").hidden = !c && !f.offers.length && !f.empty.length;
    $("far").replaceChildren(...(c ? [row("far-on", t("fa.use", { name: c.alias }), true, t("fa.text"), () => ({ on: false })),
      el("p", { role: "status", className: c.up ? "" : "pkm-form-note warn", textContent: c.changed ? t("fa.changed", { name: c.alias }) : c.up ? t(`fa.now.${!c.voice && c.ear ? "ear" : what(c)}`, { name: c.alias }) : t("fa.away", { name: c.alias }) }),
      ...(c.changed ? [button(t("fa.again"), async () => { try { state = await call("far", { hostId: c.hostId }); } catch (error) { fail(error); } render(); })] : []),
      ...(c.speaker ? [row("far-voice", t("fa.voice", { speaker: c.speaker }), c.voice, "", voice => ({ voice }))] : [])] : []),
      ...f.offers.map(o => row(`far-${o.hostId}`, t("fa.use", { name: o.alias }), false, c ? "" : `${t(`fa.can.${what(o)}`)} ${t("fa.text")}`, () => ({ hostId: o.hostId }))),
      ...(c || f.offers.length ? [] : f.empty.map(name => el("p", { className: "pkm-muted", textContent: t("fa.empty", { name }) }))));
    if (focus?.startsWith("far-")) document.getElementById(focus)?.focus();
  }
  const button = (text, work) => { const b = el("button", { className: "pkm-btn", textContent: text }); b.onclick = work; return b; };
  async function save(patch) { try { state = await call("set", patch); } catch (error) { fail(error); return refresh(); } render(); }
  async function source(id, to) { try { state = await call("source", { id, state: to }); } catch (error) { fail(error); } render(); }
  async function refresh() { try { state = await call("state", { locale: PKM.i18n.locale }); } catch (error) { return fail(error); } render(); }
  async function loadChats() { try { chats = (await call("chats")).chats; } catch { chats = []; } render(); }

  for (const k of SWITCHES) $(k).onchange = () => save({ [k]: $(k).checked });
  $("place").onchange = () => save({ where: $("place").value });
  // The number moves with the slider; when it is let go the new value counts and is heard.
  const numbers = () => {
    const percent = `${Math.round($("volume").value * 100)} %`, times = `${Number($("speed").value).toLocaleString(PKM.i18n.locale)}×`;
    $("volumeNow").textContent = percent; $("speedNow").textContent = times;
    $("volume").setAttribute("aria-valuetext", percent); $("speed").setAttribute("aria-valuetext", times);
  };
  for (const id of ["speed", "volume"]) {
    $(id).oninput = () => { moving = true; numbers(); };
    $(id).onchange = async () => { moving = false; await save({ [id]: Number($(id).value) }); const hint = await VoiceModels.sample(); if (hint !== null) $("sampled").textContent = hint; };
  }
  $("mictest").onclick = async () => {
    const restore = PKM.busy($("mictest"));
    $("micLink").textContent = "";
    try { const { url, opened } = await VoiceModels.browse("call.test"); $("micOpened").textContent = t(opened ? "tk.opened" : "tk.copyIt"); $("micLink").textContent = opened ? "" : url; } catch (error) { fail(error); } finally { restore(); }
  };
  $("quiet").onchange = () => save({ quiet: $("quiet").checked ? { from: "22:00", to: "08:00" } : null });
  $("from").onchange = $("to").onchange = () => { if ($("from").value && $("to").value) void save({ quiet: { from: $("from").value, to: $("to").value } }); };
  $("addChat").onchange = () => { const c = (chats ?? []).find(x => x.id === $("addChat").value); if (c) void save({ chat: { ...c, on: true } }); };
  $("silence").onclick = () => save({ silent: !state.settings.silent });
  $("stop").onclick = () => call("stop").then(refresh, fail);
  $("pause").onclick = () => call("pause", { on: !state.now?.paused }).then(refresh, fail);
  $("try").onclick = async () => {
    const restore = PKM.busy($("try"));
    said = "";
    try {
      const r = await call("test", { locale: PKM.i18n.locale });
      said = r.ended === "done" ? t("vo.said", { where: place(r.where) }) : r.ended === "stopped" ? t("vo.said.stopped") : "";
    } catch (error) { fail(error); } finally { restore(); await refresh(); void VoiceModels.load(); }
  };
  addEventListener("pkm:locale", () => { render(); vscode.render(); void refresh(); });
  const vscode = VsCodeCard($("vscodeCard"));
  PKM.events(["voice.vscode"], () => { void vscode.load(); });
  PKM.onShow(() => { void vscode.load(); });
  void vscode.load();
  VoiceModels.mount($("voices"), "voice");
  VoiceModels.mount($("listens"), "listen");
  VoiceModels.mount($("writes"), "write");
  VoiceModels.mount($("thinks"), "think");
  VoiceModels.watch(s => { models = s.models; rows(); });
  $("wishes").onchange = () => save({ wishes: $("wishes").value });
  PKM.events(["voice.*"], () => { void refresh(); void VoiceModels.load(); });
  PKM.onShow(() => { void refresh(); void loadChats(); void VoiceModels.load(); });
  void refresh();
  void loadChats();
  void VoiceModels.load();
  // Where PKM lists the page Talk or has a Manager, one talks from there; else from here.
  let alone = false;
  const card = TalkCard($("card"), list => { $("talkCard").hidden = !alone || !!list?.manager; });
  const lookForTalk = () => PKM.call("speak", "", undefined, { probe: true }).then(r => { alone = r?.available === true && r.talk === false; if (alone) void card.load(); }, () => {});
  PKM.onShow(() => { void lookForTalk(); });
  void lookForTalk();
})();
