// Settings › Voice. The plugin decides everything; this page shows it. A PKM window that can make sound is the shell's business.
(() => {
  const $ = id => document.getElementById(id);
  const t = (key, vars) => PKM.t(key, vars);
  const call = (method, args = {}) => PKM.capability("pkm.voice", method, args);
  const fail = error => PKM.toast(error?.message ?? String(error), { icon: "error" });
  const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const SWITCHES = ["on", "needs", "done", "others", "machines"];
  let state = null, chats = null, said = "";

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
    const s = state, set = s.settings, now = s.now, where = speaksOn(s);
    const mood = !set.on ? "off" : set.silent ? "silent" : s.quietNow ? "quiet" : "on";
    $("chip").textContent = t(`vo.chip.${mood}`);
    $("chip").className = `pkm-chip ${{ off: "idle", silent: "warn", quiet: "idle", on: "ok" }[mood]}`;
    for (const k of SWITCHES) $(k).checked = set[k];
    $("where").textContent = t(`vo.is.${where.kind}`, { name: where.name });
    $("better").hidden = !(where.kind === "window" && !s.here);
    const trouble = s.here?.problem ? t("vo.problem", { text: s.here.problem }) : s.needsClick ? t("vo.click") : s.problem === "nowhere" ? t("vo.nowhere") : "";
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
    $("chats").replaceChildren(...set.chats.map(c => el("li", {}, el("span", { className: "vo-grow", textContent: c.title || c.id }), button(t("vo.remove"), () => save({ chat: { id: c.id, on: false } })))));
    $("addChat").replaceChildren(option("", t("vo.chats.add")), ...(chats ?? []).filter(c => !set.chats.some(x => x.id === c.id)).map(c => option(c.id, c.title || c.id)));
    $("sourceCard").hidden = !s.sources.length;
    $("sources").replaceChildren(...s.sources.map(x => el("li", {}, el("span", { className: "vo-grow", textContent: x.label }), el("span", { className: "pkm-muted", textContent: t(`vo.source.${x.state}`) }),
      ...(x.state === "pending" ? [] : [button(t(x.state === "allowed" ? "vo.source.block" : "vo.source.allow"), () => source(x.id, x.state === "allowed" ? "blocked" : "allowed"))]))));
    $("place").replaceChildren(option("auto", t("vo.where.auto")), ...(s.here ? [option("here", t("vo.where.here"))] : []), option("window", t("vo.where.window")),
      ...s.machines.map(m => option(`machine:${m.hostId}`, t(m.online ? "vo.where.machine" : "vo.where.offline", { name: m.alias }))));
    $("place").value = set.where;
    $("voice").replaceChildren(option("auto", t("vo.voice.auto")), option("system", t("vo.voice.system")), ...(s.local.installed ? [option("local", t("vo.voice.local"))] : []));
    $("voice").value = set.voice;
    if (document.activeElement !== $("speed")) $("speed").value = set.speed;
    if (document.activeElement !== $("volume")) $("volume").value = set.volume;
    $("quiet").checked = !!set.quiet;
    $("from").disabled = $("to").disabled = !set.quiet;
    if (set.quiet) { $("from").value = set.quiet.from; $("to").value = set.quiet.to; }
    $("mic").textContent = t(s.microphone === "known" ? "vo.mic" : "vo.mic.unknown");
    $("localState").textContent = s.local.installed ? t("vo.local.have", { n: s.local.megabytes }) : s.local.available ? "" : t("vo.local.none");
    $("get").hidden = s.local.installed || !s.local.available;
    $("get").textContent = t("vo.local.get", { n: s.local.megabytes });
    $("removeVoice").hidden = !s.local.installed;
    const l = s.call.listen;
    $("listenState").textContent = l.installed ? t("vo.local.have", { n: l.megabytes }) : l.available ? "" : t("vo.local.none");
    $("getListen").hidden = l.installed || !l.available;
    $("getListen").textContent = t("vo.local.get", { n: l.megabytes });
    $("removeListen").hidden = !l.installed;
  }
  const button = (text, work) => { const b = el("button", { className: "pkm-btn", textContent: text }); b.onclick = work; return b; };
  async function save(patch) { try { state = await call("set", patch); } catch (error) { fail(error); return refresh(); } render(); }
  async function source(id, to) { try { state = await call("source", { id, state: to }); } catch (error) { fail(error); } render(); }
  async function refresh() { try { state = await call("state"); } catch (error) { return fail(error); } render(); }
  async function loadChats() { try { chats = (await call("chats")).chats; } catch { chats = []; } render(); }

  for (const k of SWITCHES) $(k).onchange = () => save({ [k]: $(k).checked });
  $("place").onchange = () => save({ where: $("place").value });
  $("voice").onchange = () => save({ voice: $("voice").value });
  $("speed").onchange = () => save({ speed: Number($("speed").value) });
  $("volume").onchange = () => save({ volume: Number($("volume").value) });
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
      const r = await call("test");
      said = r.ended === "done" ? t("vo.said", { where: place(r.where) }) : r.ended === "stopped" ? t("vo.said.stopped") : "";
    } catch (error) { fail(error); } finally { restore(); await refresh(); }
  };
  $("getListen").onclick = $("get").onclick = () => parent.postMessage({ type: "pkm.open", route: "shell/setup", surface: "pkm.voice" }, "*");
  $("removeVoice").onclick = async () => {
    if (!await PKM.confirm({ title: t("vo.local.removeAsk"), message: t("vo.local.removeText", { n: state.local.megabytes }), ok: t("vo.local.remove"), cancel: t("vo.cancel"), danger: true })) return;
    try { state = await call("removeVoice"); } catch (error) { fail(error); }
    render();
  };
  $("removeListen").onclick = async () => {
    if (!await PKM.confirm({ title: t("vo.listen.removeAsk"), message: t("vo.local.removeText", { n: state.call.listen.megabytes }), ok: t("vo.local.remove"), cancel: t("vo.cancel"), danger: true })) return;
    try { state = await call("removeListening"); } catch (error) { fail(error); }
    render();
  };
  addEventListener("pkm:locale", render);
  PKM.events(["voice.*"], () => void refresh());
  PKM.onShow(() => { void refresh(); void loadChats(); });
  void refresh();
  void loadChats();
})();
