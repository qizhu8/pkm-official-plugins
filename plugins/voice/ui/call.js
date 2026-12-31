// The call page, in the user's own browser. It has the microphone and the loudspeaker; everything else is in the plugin.
// The microphone is asked for at the first call, is open only while the call lasts, and with the button its sound leaves
// this page only while the button is down.
(() => {
  const $ = id => document.getElementById(id), t = (key, vars) => PKM.t(key, vars);
  const S = { testing: false, rec: null, ws: null, who: null, state: "off", mode: "hold", muted: false, ear: false, voice: false, ended: false, began: 0, usage: null, setup: null, lines: new Map(), held: false };
  let session = null, code = new URLSearchParams(location.hash.slice(1)).get("c"), tries = 0;
  // Used once, then it is nobody's: not in the history, not in a bookmark.
  if (code) history.replaceState(null, "", location.pathname);
  try { session = sessionStorage.getItem("pkm.call"); } catch { /* no storage in this browser: a reload ends the call */ }

  const send = (message, bytes) => { if (S.ws?.readyState === 1) S.ws.send(bytes ?? JSON.stringify(message)); };
  const asks = CallAsk(m => send(m), t);
  const problem = text => { $("problem").textContent = text ?? ""; $("problem").hidden = !text; };

  // ---- sound out ------------------------------------------------------------------------------------------------------
  let audio = null, next = 0, playing = [];
  const said = new Map();
  function sound(id, rate, bytes) {
    if (!audio) return;
    const n = bytes.byteLength >> 1, view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), buffer = audio.createBuffer(1, Math.max(1, n), rate), out = buffer.getChannelData(0);
    for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true) / 32768;
    const source = audio.createBufferSource(), entry = said.get(id) ?? { left: 0, made: false, started: false };
    source.buffer = buffer; source.connect(audio.destination);
    const at = Math.max(audio.currentTime + 0.01, next);
    next = at + buffer.duration;
    source.start(at);
    if (!entry.started) { entry.started = true; send({ t: "playing", id, inMs: (at - audio.currentTime + (audio.outputLatency || audio.baseLatency || 0)) * 1000 }); }
    entry.left++; said.set(id, entry);
    playing.push(source);
    source.onended = () => { playing = playing.filter(s => s !== source); if (said.get(id) !== entry) return; entry.left--; over(id, entry); };
  }
  function over(id, entry) { if (entry.made && !entry.left) { said.delete(id); send({ t: "played", id }); } }
  function quiet() { said.clear(); for (const s of playing) { s.onended = null; try { s.stop(); } catch { /* not started */ } } playing = []; next = 0; }

  // ---- microphone -----------------------------------------------------------------------------------------------------
  let stream = null, mic = null, trailing = null;
  const wants = () => S.ear && !S.testing && !S.muted && !S.ended && (S.mode === "free" || S.held);
  const tell = () => mic?.port.postMessage({ on: wants() || !!S.rec, keep: !S.testing && S.mode === "hold" && !S.muted });
  async function openMic() {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("", "NotFoundError");
    // The browser itself brings a quiet voice up (autoGainControl); more than that did not help PKM to understand.
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, ...(chosen() ? { deviceId: { ideal: chosen() } } : {}) } });
    await audio.audioWorklet.addModule("call-mic.js");
    mic = new AudioWorkletNode(audio, "mic");
    mic.port.onmessage = e => {
      if (e.data.pcm) return S.testing ? record(e.data.pcm) : send(null, e.data.pcm);
      if (S.testing) return listenTo(e.data);
      if (!S.muted) level.add(e.data);
      if (wants()) $("ring").style.setProperty("--loud", Math.min(1, e.data.loud * 2).toFixed(2));
    };
    // Its output is silence; without a way to the loudspeaker a browser may not run it.
    audio.createMediaStreamSource(stream).connect(mic).connect(audio.destination);
    // Pulled out, or taken away in the browser's settings.
    stream.getAudioTracks()[0].addEventListener("ended", () => { if (S.testing) { closeMic(); hint(t("ca.mic.lost.test")); render(); } else if (!S.ended) { closeMic(); problem(t("ca.mic.lost")); render(); } });
  }
  function closeMic() { stream?.getTracks().forEach(x => x.stop()); mic?.disconnect(); stream = mic = null; level.clear(); }
  const level = MicLevel.meter($("bar"), $("word"), w => t(`mt.is.${w}`));
  /** The microphone chosen here, for the next call too. */
  function chosen() { try { return localStorage.getItem("pkm.mic") ?? ""; } catch { return ""; } }
  const system = () => /win/i.test(navigator.platform) ? "win" : /mac/i.test(navigator.platform) ? "mac" : "other";
  /** Why there is no microphone, and the way to it. The browser's own words are for the console. */
  function whyNoMic(error) {
    console.warn("[voice] microphone:", error?.name, error?.message);
    if (error?.name === "NotAllowedError" || error?.name === "SecurityError") return /system/i.test(error.message) ? t(`ca.mic.system.${system()}`) : t("ca.mic.denied");
    return t(error?.name === "NotReadableError" || error?.name === "AbortError" ? "ca.mic.busy" : error?.name === "NotFoundError" || !navigator.mediaDevices ? "ca.mic.none" : "ca.mic.failed");
  }

  // ---- trying the microphone, before a call ---------------------------------------------------------------------------
  const testLevel = MicLevel.meter($("testBar"), $("testWord"), w => t(`mt.is.${w}`)), LONGEST = 12;
  let mine = null, asked = 0;
  const hint = text => { $("hint").textContent = text ?? ""; $("hint").hidden = !text; };
  const deaf = () => t("mt.nothing", { way: t(`mt.way.${system()}`) });
  async function openTest() {
    S.testing = true; problem(""); hint(""); $("result").textContent = ""; mine = null;
    render();
    audio = new AudioContext(); next = 0; void audio.resume();
    await useMic();
  }
  async function useMic() {
    closeMic(); testLevel.clear(); hint("");
    try { await openMic(); } catch (error) { closeMic(); hint(whyNoMic(error)); }
    // Their names are told only after the browser gave one.
    const list = (await navigator.mediaDevices?.enumerateDevices().catch(() => []) ?? []).filter(d => d.kind === "audioinput" && d.label), now = stream?.getAudioTracks()[0]?.getSettings().deviceId;
    $("mics").replaceChildren(...(list.length ? list : [{ deviceId: "", label: "–" }]).map(d => Object.assign(document.createElement("option"), { value: d.deviceId, textContent: d.label })));
    if (list.some(d => d.deviceId === now)) $("mics").value = now;
    render();
  }
  function listenTo(l) {
    testLevel.add(l);
    // Exact silence: switched off at the headset, or by the system.
    if (testLevel.silentFor > 2) { if ($("hint").hidden) { S.deaf = true; hint(deaf()); } } else if (S.deaf && testLevel.silentFor === 0) { S.deaf = false; hint(""); }
    const r = S.rec;
    if (!r) return;
    r.levels.push(MicLevel.db(l.rms)); if (l.loud > 0.985) r.clipped++;
    const speech = MicLevel.judge(r.levels, 0), room = [...r.levels].sort((a, b) => a - b)[Math.floor(r.levels.length * 0.1)];
    if (speech && r.levels.at(-1) > room + 10) r.lastWord = r.levels.length;
    // A second and a half of quiet after some speech: the sentence is over.
    if (r.lastWord && (r.levels.length - r.lastWord) * 0.032 > 1.5 || r.levels.length * 0.032 > LONGEST) recorded();
  }
  function record(pcm) { if (!S.rec) return; S.rec.parts.push(new Int16Array(pcm.slice(0))); if (S.ear) send(null, pcm); }
  function recorded() {
    const r = S.rec;
    if (!r) return;
    S.rec = null; tell();
    const live = $("result").textContent; $("result").textContent = "";
    const word = MicLevel.judge(r.levels, r.clipped), all = new Int16Array(r.parts.reduce((n, p) => n + p.length, 0));
    r.parts.reduce((at, p) => { all.set(p, at); return at + p.length; }, 0);
    if (S.ear) send({ t: "tried", keep: !!word && all.length > 0 });
    if (!word || !all.length) { hint(deaf()); return render(); }
    mine = all;
    if (!S.ear) { $("result").textContent = `${t(`mt.level.${word}`)} ${t("mt.noEar")}`; return render(); }
    $("result").textContent = r.live ? live : t("mt.reading"); asked = performance.now(); S.word = word; S.reading = true;
    render();
  }
  function tried(m) {
    if (!S.testing || !S.reading) return;
    S.reading = false;
    const seconds = Math.max(0.1, (performance.now() - asked) / 1000).toLocaleString(PKM.i18n.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    $("result").textContent = `${t(`mt.level.${S.word}`)} ${m.reason ? t(m.reason === "no-ear" ? "mt.noEar" : m.at === "nowhere" ? "ca.place.nowhere" : "ca.earStopped.test", { name: m.name }) : m.text ? t("mt.understood", { text: m.text, seconds }) : t("mt.noWords")}${m.at === "server" && !m.reason ? ` · ${m.name}` : ""}`;
  }
  /** Once, then it is gone. */
  function hearMine() {
    if (!mine || !audio) return;
    const buffer = audio.createBuffer(1, mine.length, 16000), out = buffer.getChannelData(0), source = audio.createBufferSource();
    for (let i = 0; i < mine.length; i++) out[i] = mine[i] / 32768;
    mine = null;
    source.buffer = buffer; source.connect(audio.destination); source.start(); playing.push(source);
    source.onended = () => { playing = playing.filter(s => s !== source); render(); };
    render();
  }
  function closeTest() { if (S.rec && S.ear) send({ t: "tried" }); S.testing = S.reading = S.deaf = false; S.rec = mine = null; quiet(); closeMic(); testLevel.clear(); void audio?.close(); audio = null; render(); }

  // ---- the button -----------------------------------------------------------------------------------------------------
  function hold(down) {
    if (down === S.held || S.mode !== "hold" || down && (S.muted || !stream || S.state === "off")) return;
    if (trailing) { clearTimeout(trailing); trailing = null; if (down) send({ t: "hold", down: false }); }
    S.held = down;
    if (down) { quiet(); send({ t: "hold", down: true }); tell(); }
    // The last syllable is still on its way when the finger goes up.
    else trailing = setTimeout(() => { trailing = null; tell(); $("ring").style.setProperty("--loud", 0); send({ t: "hold", down: false }); }, 160);
    if (down) tell();
    render();
  }

  // ---- what is shown --------------------------------------------------------------------------------------------------
  const ICON = { off: "mic", listening: "mic", hearing: "mic", thinking: "mic", speaking: "unmute" };
  const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  function render() {
    const on = S.state !== "off", idle = S.state === "listening" && (S.mode === "hold" || S.muted || !stream), only = S.who?.kind === "test";
    document.title = `${on ? "● " : ""}${S.who?.name || "PKM"}`;
    $("title").textContent = S.who ? only ? t("mt.open") : t({ room: "ca.title.room", manager: "ca.title.pkm" }[S.who.kind] ?? "ca.title", { name: S.who.name, me: t("tk.me") }) : "PKM";
    // The same drawing as in PKM (ui-kit/icons/pkm-helper.svg there). Its `hidden` is an attribute only: it is no HTML element.
    $("me").toggleAttribute("hidden", S.who?.kind !== "manager" || only);
    $("ring").dataset.state = idle ? "off" : S.state;
    $("icon").className = `codicon codicon-${S.muted && S.state === "listening" ? "mute" : ICON[S.state]}`;
    $("state").textContent = !on ? "" : S.state === "listening" ? !stream ? t("ca.is.typing") : S.muted ? t("ca.is.muted") : S.mode === "hold" ? t("ca.is.ready") : t("ca.is.listening") : t(`ca.is.${S.state}`);
    $("begin").hidden = on || S.testing || only; $("foot").hidden = !on; $("test").hidden = !S.testing && !(only && !S.lost); $("ring").hidden = $("state").hidden = !on && (S.testing || only);
    $("level").hidden = !on || !stream; $("bar").classList.toggle("idle", !wants());
    $("try").hidden = !S.who || S.lost;
    $("say").disabled = S.testing && !stream || S.reading || playing.length > 0 && !S.rec; $("say").textContent = t(S.rec ? "mt.done" : mine || $("result").textContent ? "mt.again" : S.testing ? "mt.say" : "mt.open");
    $("hear").hidden = !mine || S.reading; $("close").hidden = only || !S.testing; $("mics").disabled = !stream || !!S.rec;
    $("callText").textContent = S.who ? t(S.ended ? "ca.again" : "ca.call") : t("ca.wait");
    $("call").disabled = !S.who || S.lost;
    $("promise").textContent = S.who && !S.ear ? t("ca.noEar") : t("ca.promise");
    $("live").hidden = !on || !stream || !wants();
    $("hold").hidden = S.mode !== "hold" || !stream;
    $("hold").setAttribute("aria-pressed", String(S.held));
    $("hold").disabled = S.muted;
    $("freeRow").hidden = $("mute").hidden = !stream;
    $("free").checked = S.mode === "free";
    $("mute").textContent = t(S.muted ? "ca.unmute" : "ca.mute");
    $("mute").setAttribute("aria-pressed", String(S.muted));
    $("stop").disabled = S.state !== "speaking";
    cost(); behind(); down();
  }
  // ---- the model behind it, and what was used --------------------------------------------------------------------------
  const number = n => new Intl.NumberFormat(PKM.i18n.locale).format(Math.round(n)), money = n => new Intl.NumberFormat(PKM.i18n.locale, { maximumFractionDigits: 2 }).format(n);
  /** As PKM Chat writes credits. */
  const amount = n => new Intl.NumberFormat(PKM.i18n.locale, n < 1 ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: 2 }).format(n);
  const short = n => n < 1000 ? String(Math.round(n)) : n < 999_500 ? `${(n / 1000).toFixed(n < 99_950 ? 1 : 0).replace(/\.0$/, "")}k` : `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  const window_ = n => n < 1000 ? String(n) : n < 950_000 ? `${Math.round(n / 1000)}k` : `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  const tokens = u => t(u.about ? "ca.tokens.about" : "ca.tokens", { n: short(u.input + u.output) });
  const effort = e => { const key = `ca.effort.${e}`, text = t(key); return text === key ? e : text; };
  const full = s => s.used && s.context ? Math.min(100, Math.max(1, Math.round(100 * s.used / s.context))) : null;
  const usage = u => [t("ca.used.in", { n: number(u.input) }), u.cached ? t("ca.used.cached", { n: number(u.cached) }) : "", t("ca.used.out", { n: number(u.output) }), u.credits === null ? "" : t("ca.credits", { n: amount(u.credits) })].filter(Boolean).join(", ");
  function details() {
    const u = S.usage;
    return !u ? [] : [t("ca.used.call", { text: usage(u.call) }), t("ca.used.chat", { text: usage(u.chat) }), u.call.credits === null ? t("ca.used.unknown") : "", u.call.about ? t("ca.used.about") : ""].filter(Boolean);
  }
  function cost() {
    const s = S.began ? Math.max(0, ((S.stopped || Date.now()) - S.began) / 1000) : 0, u = S.usage?.call, any = !!u && u.input + u.output > 0;
    $("clock").textContent = S.began ? clock(s) : "";
    $("used").hidden = !any;
    if (any) { $("usedText").textContent = [tokens(u), u.credits === null ? "" : t("ca.credits", { n: amount(u.credits) })].filter(Boolean).join(" · "); $("usedMore").textContent = details().join("\n"); }
  }
  let waiting = null;
  /** Always beside the microphone while another computer hears him; it changes at once when that one is gone. */
  function place(w) {
    const say = x => x?.[PKM.i18n.locale] ?? x?.en ?? "";
    $("place").hidden = !w; if (!w) return;
    clearInterval(waiting);
    const until = Date.now() + (w.left ?? 0), soon = () => { const s = Math.ceil((until - Date.now()) / 1000); if (s <= 0) clearInterval(waiting); $("place").textContent = `→ ${w.name}${s > 0 ? ` · ${t("ca.place.soon", { n: s })}` : ""}`; };
    if (w.at === "server") { soon(); if (w.left) waiting = setInterval(soon, 1000); }
    else $("place").textContent = t(w.at === "here" ? "ca.place.here" : "ca.place.nowhere", { name: w.name });
    $("place").title = [...w.lines.map(say), w.ms ? t("ca.place.ms", { n: (w.ms / 1000).toLocaleString(PKM.i18n.locale, { maximumFractionDigits: 1 }) }) : ""].filter(Boolean).join("\n");
  }
  function behind() {
    const s = S.setup, m = s && s.member === undefined && s.label;
    $("setup").hidden = !m; $("member").hidden = !s?.member;
    $("goes").hidden = !m; $("goes").textContent = m ? t(s.here ? S.heard ? "ca.goes.here.other" : "ca.goes.here" : S.heard ? "ca.goes.other" : "ca.goes", { name: S.heard, model: s.source && s.source !== s.label ? t("ca.goes.model", { name: s.label, source: s.source }) : s.label }) : "";
    if (s?.member) $("member").textContent = s.member;
    if (!m) return;
    const name = s.model ? s.label : t("ca.auto", { name: s.label }), more = [s.effort ? effort(s.effort) : "", s.context ? t("ca.context", { n: window_(s.context) }) : ""].filter(Boolean), share = full(s);
    $("setupName").textContent = name; $("setupMore").textContent = more.map(x => `· ${x}`).join(" ");
    $("setup").title = share ? t("ca.context.full", { n: share }) : "";
    $("setup").setAttribute("aria-label", t("ca.behind", { text: [name, ...more].join(", ") }));
  }
  const price = c => !c ? "" : c.kind === "included" ? t("ca.cost.included") : c.kind === "times" ? t("ca.cost.times", { n: money(c.n) }) : t("ca.cost.metered", { input: money(c.input), output: money(c.output), currency: c.currency });
  const choose = what => { if (what.model !== undefined || what.effort !== undefined || what.context !== undefined) send({ t: "choose", ...what }); };
  /** One menu: the model, how much it sees, and on a narrow page what was used. */
  function menu(m) {
    const s = m.setup ?? S.setup, share = full(s), sources = new Set(m.models.map(x => x.source)).size;
    const model = x => ({ label: x.key ? x.label : t("ca.auto", { name: x.label }), checked: x.inUse, run: () => { if (!x.inUse) choose({ model: x.key }); },
      hint: [sources > 1 ? x.source : "", x.here ? t("ca.here") : "", x.context ? t("ca.context", { n: window_(x.context) }) : "", price(x.cost), x.more ? t("ca.cost.more") : ""].filter(Boolean).join(" · ") });
    const size = n => ({ label: n === s.most ? t("ca.context.all", { n: window_(n) }) : window_(n), checked: n === s.context, run: () => { if (n !== s.context) choose({ context: n }); }, hint: n > s.context ? t("ca.context.more") : "" });
    const level = l => { const on = l.id === (s.effort ?? ""); return { label: effort(l.id || "default"), checked: on, run: () => { if (!on) choose({ effort: l.id }); }, hint: l.more ? t("ca.effort.more") : "" }; };
    const sizes = m.sizes.includes(s.context) || !s.context ? m.sizes : [...m.sizes, s.context].sort((a, b) => a - b);
    return [{ label: t("ca.menu.model", { name: s.model ? s.label : t("ca.auto", { name: s.label }) }), icon: "sparkle", items: m.models.map(model), hint: price(m.models.find(x => x.inUse)?.cost) },
      ...(sizes.length ? [{ label: t("ca.context", { n: window_(s.context) }), icon: "book", items: sizes.map(size), hint: [t("ca.context.what"), share ? t("ca.context.full", { n: share }) : ""].filter(Boolean).join(" ") }] : []),
      ...(s.efforts ? [{ label: t("ca.effort", { name: effort(s.effort || "default") }), icon: "dashboard", hint: t("ca.effort.what"), items: s.efforts.map(level) }] : s.effort ? [{ label: t("ca.effort", { name: effort(s.effort) }), icon: "dashboard", disabled: true, hint: t("ca.effort.own") }] : []),
      ...(!$("used").hidden && !$("used").checkVisibility() ? ["-", { label: $("usedText").textContent, icon: "graph", disabled: true, hint: details().join(" ") }] : []),
      "-", { label: t("ca.menu.when"), icon: "info", disabled: true, hint: t("ca.menu.stays") }];
  }
  function openMenu(m) {
    $("setup").removeAttribute("aria-busy");
    if (!S.setup || !m.models.length) return problem(t("ca.noModels"));
    const r = $("setup").getBoundingClientRect();
    $("setup").setAttribute("aria-expanded", "true");
    PKM.menu.context($("setup"), menu(m), { x: r.left, y: r.bottom + 4 }, { focusFirst: true, onClose: () => $("setup").setAttribute("aria-expanded", "false") });
  }
  const down = () => { $("lines").scrollTop = $("lines").scrollHeight; };
  function line(l) {
    let e = S.lines.get(l.id);
    if (!e) {
      const box = document.createElement("article"), head = document.createElement("div"), who = document.createElement("strong"), body = document.createElement("div");
      box.className = `pkm-message${l.who === "you" ? " user" : ""}`; head.className = "pkm-message-head"; body.className = "pkm-message-body ca-text";
      who.textContent = l.who === "you" ? t("ca.you") : l.who === "pkm" ? "PKM" : l.who;
      head.append(who); box.append(head, body); $("lines").append(box);
      S.lines.set(l.id, e = { box, body });
    }
    e.body.textContent = l.text.replace(/\*\*|__|`/g, "");
    down();
  }

  // ---- the plugin -----------------------------------------------------------------------------------------------------
  function connect() {
    if (!code && !session) { S.lost = true; problem(t("ca.old")); return render(); }
    const ws = S.ws = new WebSocket(`ws://${location.host}/call`);
    ws.binaryType = "arraybuffer";
    ws.onopen = () => { ws.send(JSON.stringify({ t: "hello", ...(code ? { code } : { session }) })); };
    ws.onmessage = e => { if (ws === S.ws) typeof e.data === "string" ? hear(JSON.parse(e.data)) : hearSound(e.data); };
    ws.onclose = e => {
      if (ws !== S.ws) return;
      quiet();
      // A newer call has its own tab: this one is of no more use. Some browsers do not let it close itself; then it says so.
      if (e.code === 4002) { finish(); S.lost = true; problem(t("ca.moved")); setTimeout(() => window.close(), 300); return render(); }
      if (e.code === 4003) { finish(); S.lost = true; problem(t("ca.old")); return render(); }
      if (S.lost) return;
      // The line broke (sleep, a network change): the call waits a while for this page.
      if (tries++ < 8) { problem(t("ca.reconnect")); return void setTimeout(connect, Math.min(3000, 300 * tries)); }
      finish(); S.lost = true; problem(t("ca.gone")); render();
    };
  }
  function hearSound(data) {
    const view = new DataView(data), json = view.getUint32(4, true), m = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 8, json)));
    if (m.t === "sound") sound(m.id, m.rate, new Uint8Array(data.slice(8 + json)));
  }
  const language = code => { try { return new Intl.DisplayNames([PKM.i18n.locale], { type: "language" }).of(code) ?? code; } catch { return code; } };
  const WHY = { ear: "ca.earStopped", voice: "ca.voiceFailed", chat: "ca.chatFailed", model: "ca.modelFailed", "no-room": "ca.noRoom", "allow-all": "ca.allowAll", "old-pkm": "ca.oldPkm", "no-voice": "ca.noVoiceFor", "not-known": "ca.notKnown", "other-voice": "ca.otherVoice" };
  const why = m => WHY[m.reason] ? t(WHY[m.reason], { name: m.lang ? language(m.lang) : "", me: t("tk.me") }) : t("ca.failed");
  function hear(m) {
    switch (m.t) {
      case "hello":
        code = null; session = m.session; tries = 0; problem("");
        try { sessionStorage.setItem("pkm.call", session); } catch { /* as above */ }
        S.who = { name: m.name, kind: m.kind }; S.ear = m.ear; S.voice = m.voice; S.free = m.free === true; if (!audio) S.resume = m.on === true;
        window.postMessage({ type: "pkm.theme", kind: m.look.kind, vars: m.look.vars, locale: m.locale }, "*");
        if (!m.voice && m.kind !== "test") problem(t("ca.noVoice"));
        // The page was loaded again in a call: a browser wants one click before it gives sound back.
        break;
      case "call":
        for (const l of m.lines) line(l);
        // (Only the call with PKM itself joins phrases; to the call it is a Chat like the others.)
        S.who = { name: m.name, kind: m.joins ? "manager" : m.kind }; S.mode = m.mode; S.muted = m.muted; S.usage = m.usage; S.joins = m.joins === true; asks.ask(m.ask); S.began = Date.now() - m.seconds * 1000; S.stopped = 0;
        if (!audio) { S.resume = true; return render(); }
        S.state = "listening"; S.ended = false; $("needs").hidden = !m.waits; tell();
        break;
      case "state": if (!audio) return; S.state = m.state; $("partial").textContent = m.tools?.length ? t("ca.tools", { names: m.tools.join(", ") }) : m.state === "hearing" ? $("partial").textContent : ""; break;
      case "tried": tried(m); break;
      case "trying": if (S.rec && m.text) { S.rec.live = true; $("result").textContent = m.text; } return;
      case "partial": $("partial").textContent = m.text; return;
      case "line": line(m.line); return;
      case "sound": return;
      case "say": if (!S.voice || !audio) { said.set(m.id, { left: 0, made: false, started: false }); } return;
      case "said": { const e = said.get(m.id) ?? { left: 0, started: false }; e.made = true; said.set(m.id, e); over(m.id, e); return; }
      case "quiet": quiet(); return;
      case "pending": asks.pending(m, S.joins); return;
      case "ask": asks.ask(m.ask); return down();
      case "needs-you": $("needs").hidden = !m.on; return down();
      case "usage": S.usage = m; return cost();
      case "setup": S.setup = m; return behind();
      case "heard": S.heard = m.on; place(m.where); return behind();
      case "choices": return openMenu(m);
      case "ear":
        // Another model was chosen, or the last one removed. A page that had no microphone asks for it now.
        S.ear = m.on;
        if (S.testing) break;
        if (!m.on) { closeMic(); problem(t("ca.noEar")); }
        else if (!stream && audio && !S.ended) void openMic().then(() => { problem(""); tell(); render(); }, error => problem(whyNoMic(error)));
        else problem("");
        tell();
        break;
      case "voice": S.voice = m.on; if (!m.on) problem(t("ca.noVoice")); break;
      case "problem": problem(why(m)); return;
      case "refused-call": finish(); problem(why(m)); break;
      case "ended": finish(); S.usage = m.usage ?? S.usage; break;
    }
    render();
  }
  function finish() { S.stopped = Date.now(); S.ended = true; S.resume = false; S.held = false; S.state = "off"; quiet(); closeMic(); void audio?.close(); audio = null; $("partial").textContent = ""; $("needs").hidden = true; asks.pending({}); asks.ask(null); }

  // ---- the user -------------------------------------------------------------------------------------------------------
  $("call").onclick = async () => {
    if (S.testing) closeTest();
    const restore = PKM.busy($("call"));
    problem(S.voice ? "" : t("ca.noVoice"));
    audio = new AudioContext(); next = 0;
    void audio.resume();
    S.ended = false;
    if (S.ear) try { await openMic(); } catch (error) { closeMic(); problem(whyNoMic(error)); }
    restore();
    if (S.resume) { S.resume = false; S.state = "listening"; tell(); return render(); }
    S.lines.clear(); $("lines").replaceChildren(); S.usage = null; S.muted = false; S.mode = S.free ? "free" : "hold";
    send({ t: "start", mode: S.mode });
    $("callText").textContent = t("ca.wait");
  };
  $("setup").onclick = () => { $("setup").setAttribute("aria-busy", "true"); send({ t: "choices" }); };
  $("try").onclick = () => void openTest();
  $("say").onclick = () => {
    if (!S.testing) return void openTest();
    if (S.rec) return recorded();
    quiet(); mine = null; hint(""); $("result").textContent = t("mt.talk");
    const r = S.rec = { parts: [], levels: [], clipped: 0, lastWord: 0 };
    if (S.ear) send({ t: "try" });
    // Also when the device gives nothing at all.
    setTimeout(() => { if (S.rec === r) recorded(); }, (LONGEST + 1) * 1000);
    tell(); render();
  };
  $("hear").onclick = hearMine;
  $("close").onclick = closeTest;
  $("mics").onchange = () => { try { localStorage.setItem("pkm.mic", $("mics").value); } catch { /* only for now */ } mine = null; $("result").textContent = ""; void useMic(); };
  $("hold").onpointerdown = e => { if (e.button) return; $("hold").setPointerCapture(e.pointerId); hold(true); };
  $("hold").onpointerup = $("hold").onpointercancel = () => hold(false);
  $("hold").oncontextmenu = e => e.preventDefault();
  const typing = e => e.target.closest?.("input:not([type=checkbox]), textarea, #setup, .pkm-menu");
  addEventListener("keydown", e => { if (e.code === "Space" && !typing(e) && S.state !== "off" && S.mode === "hold") { e.preventDefault(); if (!e.repeat) hold(true); } if (e.key === "Escape" && S.state === "speaking") send({ t: "stop" }); });
  addEventListener("keyup", e => { if (e.code === "Space" && S.held) { e.preventDefault(); hold(false); } });
  // Nobody holds a button in a window that is not in front.
  addEventListener("blur", () => hold(false));
  $("free").onchange = () => { hold(false); S.mode = $("free").checked ? "free" : "hold"; send({ t: "mode", mode: S.mode }); tell(); render(); };
  $("mute").onclick = () => { hold(false); S.muted = !S.muted; send({ t: "mute", on: S.muted }); tell(); $("ring").style.setProperty("--loud", 0); render(); };
  $("stop").onclick = () => { quiet(); send({ t: "stop" }); };
  $("end").onclick = () => send({ t: "end" });
  $("takeBack").onclick = () => send({ t: "take-back" });
  $("type").onsubmit = e => { e.preventDefault(); const text = $("text").value.trim(); if (!text) return; $("text").value = ""; send({ t: "text", text }); };
  addEventListener("pagehide", () => { closeMic(); });
  addEventListener("pkm:locale", render);
  setInterval(() => { if (S.state !== "off") cost(); }, 1000);
  render();
  connect();
})();
