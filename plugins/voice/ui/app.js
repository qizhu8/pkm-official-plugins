// Settings › Voice. The plugin decides everything; this page shows it. A PKM window that can make sound is the shell's business.
(() => {
  const $ = id => document.getElementById(id);
  const t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.voice", method, args);
  const fail = VoiceModels.oops;
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  let state = null, moving = false;

  function render() {
    if (!state) return;
    vscode.listening((state.call?.listens ?? [""]).length > 0);
    const s = state, set = s.settings, trouble = s.noVoice?.length ? t("vo.noVoice", { names: s.noVoice.map(VoiceModels.name).join(t("vm.comma")) }) : s.needsClick ? t("vo.click") : s.fallback ? t("vo.fallback", { why: t(`vm.why.${s.fallback}`) }) : "";
    $("trouble").hidden = !trouble;
    $("trouble").textContent = trouble;
    far(s.far ?? { chosen: null, offers: [], empty: [] });
    rows();
    $("lend").checked = set.lend !== false;
    if (!moving) { $("speed").value = set.speed; $("volume").value = set.volume; }
    numbers();
    if (document.activeElement !== $("wishes")) $("wishes").value = set.wishes ?? "";
  }
  let models = [];
  /** What is of use only with the graphics card here, or with his other computer. */
  const rows = () => { $("lendRow").hidden = !models.some(m => m.card?.there && m.installed); $("wishesRow").hidden = !models.some(m => m.use === "write" && m.installed) && !state?.far?.chosen; };
  /** His other computers with a graphics card: one switch each, and below it how it is now. */
  function far(f) {
    const c = f.chosen, row = (id, name, checked, text, work, ask) => {
      const input = el("input", { type: "checkbox", checked, id }), label = el("label", { className: "vo-switch" }, input, el("span", { textContent: name }), el("small", { className: "pkm-muted", textContent: text }));
      input.setAttribute("role", "switch");
      input.onchange = async () => { input.disabled = true; if (input.checked && ask && !await PKM.confirm({ title: name, message: `${say(ask.text)}\n\n${ask.lines.map(say).join("\n")}`, ok: t("fa.yes"), cancel: t("fa.no") })) { input.checked = false; input.disabled = false; return; } try { state = await call("far", work(input.checked)); } catch (error) { fail(error); } render(); void VoiceModels.load(); };
      return label;
    }, what = o => o.ear && o.speaker ? "both" : o.ear ? "ear" : "voice", focus = document.activeElement?.id;
    const missing = [...(f.unmarked ?? []).map(name => t("fa.unmarked", { name })), ...(f.silent ?? []).map(name => t("fa.silent", { name }))], say = x => x?.[PKM.i18n.locale] ?? x?.en ?? "", lines = list => el("p", { className: "pkm-muted fa-lines" }, ...(list ?? []).map(x => el("span", { textContent: say(x) })));
    $("farCard").hidden = !c && !f.offers.length && !f.empty.length && !missing.length;
    $("far").replaceChildren(...(c ? [row("far-on", t("fa.use", { name: c.alias }), true, t(f.alone ? "fa.text.alone" : "fa.text"), () => ({ on: false })), lines(f.lines),
      el("p", { role: "status", className: c.up ? "" : "pkm-form-note warn", textContent: c.changed ? t("fa.changed", { name: c.alias }) : c.up ? t(`fa.now.${!c.voice && c.ear ? "ear" : what(c)}`, { name: c.alias }) : t(f.alone ? "fa.away.alone" : "fa.away", { name: c.alias }) }),
      ...(c.changed ? [button(t("fa.again"), async () => { try { state = await call("far", { hostId: c.hostId }); } catch (error) { fail(error); } render(); })] : []),
      ...(c.speaker ? [row("far-voice", t("fa.voice", { speaker: c.speaker }), c.voice, "", voice => ({ voice }))] : [])] : []),
      ...f.offers.map(o => row(`far-${o.hostId}`, t("fa.use", { name: o.alias }), false, c ? "" : `${t(`fa.can.${what(o)}`)} ${t(f.alone ? "fa.text.alone" : "fa.text")}`, () => ({ hostId: o.hostId }), o)), ...(c ? [] : f.offers.slice(0, 1).map(o => lines(o.lines))),
      ...(c || f.offers.length ? [] : missing.map(text => el("p", { className: "pkm-muted", textContent: text }))), ...(c || f.offers.length ? [] : f.empty.map(name => el("p", { className: "pkm-muted", textContent: t("fa.empty", { name }) }))));
    if (focus?.startsWith("far-")) document.getElementById(focus)?.focus();
  }
  const button = (text, work) => { const b = el("button", { className: "pkm-btn", textContent: text }); b.onclick = work; return b; };
  async function save(patch) { try { state = await call("set", patch); } catch (error) { fail(error); return refresh(); } render(); }
  async function refresh() { try { state = await call("state", { locale: PKM.i18n.locale }); } catch (error) { return fail(error); } render(); }

  $("lend").onchange = () => save({ lend: $("lend").checked });
  // The number moves with the slider; when it is let go the new value counts. The buttons of the voices let him hear it.
  const numbers = () => {
    const percent = `${Math.round($("volume").value * 100)} %`, times = `${Number($("speed").value).toLocaleString(PKM.i18n.locale)}×`;
    $("volumeNow").textContent = percent; $("speedNow").textContent = times;
    $("volume").setAttribute("aria-valuetext", percent); $("speed").setAttribute("aria-valuetext", times);
  };
  for (const id of ["speed", "volume"]) {
    $(id).oninput = () => { moving = true; numbers(); };
    $(id).onchange = async () => { moving = false; await save({ [id]: Number($(id).value) }); };
  }
  $("mictest").onclick = async () => {
    const restore = PKM.busy($("mictest"));
    $("micLink").textContent = "";
    try { const { url, opened } = await VoiceModels.browse("call.test"); $("micOpened").textContent = t(opened ? "tk.opened" : "tk.copyIt"); $("micLink").textContent = opened ? "" : url; } catch (error) { fail(error); } finally { restore(); }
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
  PKM.onShow(() => { void refresh(); void VoiceModels.load(); });
  void refresh();
  void VoiceModels.load();
  // Where PKM lists the page Talk or has a Manager, one talks from there; else from here.
  let alone = false;
  const card = TalkCard($("card"), list => { $("talkCard").hidden = !alone || !!list?.manager; });
  const lookForTalk = () => PKM.call("speak", "", undefined, { probe: true }).then(r => { alone = r?.available === true && r.talk === false; if (alone) void card.load(); }, () => {});
  PKM.onShow(() => { void lookForTalk(); });
  void lookForTalk();
})();
