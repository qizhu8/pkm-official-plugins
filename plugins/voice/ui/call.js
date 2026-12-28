// The call page, in the user's own browser. It has the microphone and the loudspeaker; everything else is in the plugin.
// The microphone is asked for at the first call, is open only while the call lasts, and with the button its sound leaves
// this page only while the button is down.
(() => {
  const $ = id => document.getElementById(id), t = (key, vars) => PKM.t(key, vars);
  const S = { ws: null, who: null, state: "off", mode: "hold", muted: false, ear: false, voice: false, ended: false, began: 0, usage: null, lines: new Map(), held: false };
  let session = null, code = new URLSearchParams(location.hash.slice(1)).get("c"), tries = 0;
  // Used once, then it is nobody's: not in the history, not in a bookmark.
  if (code) history.replaceState(null, "", location.pathname);
  try { session = sessionStorage.getItem("pkm.call"); } catch { /* no storage in this browser: a reload ends the call */ }

  const send = (message, bytes) => { if (S.ws?.readyState === 1) S.ws.send(bytes ?? JSON.stringify(message)); };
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
  const wants = () => S.ear && !S.muted && !S.ended && (S.mode === "free" || S.held);
  const tell = () => mic?.port.postMessage({ on: wants(), keep: S.mode === "hold" && !S.muted });
  async function openMic() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error(t("ca.mic.none"));
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    await audio.audioWorklet.addModule("call-mic.js");
    mic = new AudioWorkletNode(audio, "mic");
    mic.port.onmessage = e => { send(null, e.data.pcm); if (e.data.loud !== undefined) $("ring").style.setProperty("--loud", Math.min(1, e.data.loud * 2).toFixed(2)); };
    // Its output is silence; without a way to the loudspeaker a browser may not run it.
    audio.createMediaStreamSource(stream).connect(mic).connect(audio.destination);
    // Pulled out, or taken away in the browser's settings.
    stream.getAudioTracks()[0].addEventListener("ended", () => { if (!S.ended) { closeMic(); problem(t("ca.mic.lost")); render(); } });
  }
  function closeMic() { stream?.getTracks().forEach(x => x.stop()); mic?.disconnect(); stream = mic = null; }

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
    const on = S.state !== "off", idle = S.state === "listening" && (S.mode === "hold" || S.muted || !stream);
    document.title = `${on ? "● " : ""}${S.who?.name ?? "PKM"}`;
    $("title").textContent = S.who ? t(S.who.kind === "room" ? "ca.title.room" : "ca.title", { name: S.who.name }) : "PKM";
    $("ring").dataset.state = idle ? "off" : S.state;
    $("icon").className = `codicon codicon-${S.muted && S.state === "listening" ? "mute" : ICON[S.state]}`;
    $("state").textContent = !on ? "" : S.state === "listening" ? !stream ? t("ca.is.typing") : S.muted ? t("ca.is.muted") : S.mode === "hold" ? t("ca.is.ready") : t("ca.is.listening") : t(`ca.is.${S.state}`);
    $("begin").hidden = on; $("foot").hidden = !on;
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
    cost(); down();
  }
  function cost() {
    const s = S.began ? Math.max(0, ((S.stopped || Date.now()) - S.began) / 1000) : 0, tokens = S.usage ? S.usage.input + S.usage.output : null;
    $("cost").textContent = !S.began ? "" : tokens === null ? clock(s) : t("ca.cost", { time: clock(s), n: tokens.toLocaleString() });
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
      if (e.code === 4002) { finish(); S.lost = true; problem(t("ca.moved")); return render(); }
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
  const WHY = { ear: "ca.earStopped", "allow-all": "ca.allowAll", "old-pkm": "ca.oldPkm", "no-voice": "ca.noVoiceFor" };
  const why = m => WHY[m.reason] ? t(WHY[m.reason], { name: m.lang ? language(m.lang) : "" }) : m.text || t("ca.failed");
  function hear(m) {
    switch (m.t) {
      case "hello":
        code = null; session = m.session; tries = 0; problem("");
        try { sessionStorage.setItem("pkm.call", session); } catch { /* as above */ }
        S.who = { name: m.name, kind: m.kind }; S.ear = m.ear; S.voice = m.voice;
        window.postMessage({ type: "pkm.theme", kind: m.look.kind, vars: m.look.vars, locale: m.locale }, "*");
        if (!m.voice) problem(t("ca.noVoice"));
        // The page was loaded again in a call: a browser wants one click before it gives sound back.
        break;
      case "call":
        for (const l of m.lines) line(l);
        S.who = { name: m.name, kind: m.kind }; S.mode = m.mode; S.muted = m.muted; S.usage = m.usage; S.began = Date.now() - m.seconds * 1000; S.stopped = 0;
        if (!audio) { S.resume = true; return render(); }
        S.state = "listening"; S.ended = false; $("needs").hidden = !m.waits; tell();
        break;
      case "state": if (!audio) return; S.state = m.state; $("partial").textContent = m.tools?.length ? t("ca.tools", { names: m.tools.join(", ") }) : m.state === "hearing" ? $("partial").textContent : ""; break;
      case "partial": $("partial").textContent = m.text; return;
      case "line": line(m.line); return;
      case "sound": return;
      case "say": if (!S.voice || !audio) { said.set(m.id, { left: 0, made: false, started: false }); } return;
      case "said": { const e = said.get(m.id) ?? { left: 0, started: false }; e.made = true; said.set(m.id, e); over(m.id, e); return; }
      case "quiet": quiet(); return;
      case "pending": $("pending").hidden = !m.text; $("pendingText").textContent = m.text ? t("ca.pending", { text: m.text }) : ""; return;
      case "needs-you": $("needs").hidden = !m.on; return down();
      case "usage": S.usage = m; return cost();
      case "ear":
        // Another model was chosen, or the last one removed. A page that had no microphone asks for it now.
        S.ear = m.on;
        if (!m.on) { closeMic(); problem(t("ca.noEar")); }
        else if (!stream && audio && !S.ended) void openMic().then(() => { problem(""); tell(); render(); }, error => problem(error.name === "NotAllowedError" ? t("ca.mic.denied") : t("ca.mic.none")));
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
  function finish() { S.stopped = Date.now(); S.ended = true; S.held = false; S.state = "off"; quiet(); closeMic(); void audio?.close(); audio = null; $("partial").textContent = ""; $("pending").hidden = $("needs").hidden = true; }

  // ---- the user -------------------------------------------------------------------------------------------------------
  $("call").onclick = async () => {
    const restore = PKM.busy($("call"));
    problem(S.voice ? "" : t("ca.noVoice"));
    audio = new AudioContext(); next = 0;
    void audio.resume();
    S.ended = false;
    if (S.ear) try { await openMic(); } catch (error) { problem(error.name === "NotAllowedError" ? t("ca.mic.denied") : error.name === "NotFoundError" ? t("ca.mic.none") : t("ca.mic.failed", { text: error.message })); }
    restore();
    if (S.resume) { S.resume = false; S.state = "listening"; tell(); return render(); }
    S.lines.clear(); $("lines").replaceChildren(); S.usage = null; S.muted = false; S.mode = "hold";
    send({ t: "start", mode: "hold" });
    $("callText").textContent = t("ca.wait");
  };
  $("hold").onpointerdown = e => { if (e.button) return; $("hold").setPointerCapture(e.pointerId); hold(true); };
  $("hold").onpointerup = $("hold").onpointercancel = () => hold(false);
  $("hold").oncontextmenu = e => e.preventDefault();
  const typing = e => e.target.closest?.("input:not([type=checkbox]), textarea");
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
