// The user's microphone while he talks beside his recording (src/hear.ts). It is there only from his click to his click: this page is made for it and goes
// with it. The sound is passed on to PKM in pieces of a tenth of a second and kept nowhere; when PKM is silent for some seconds, it ends by itself.
let stream = null, context = null, alive = 0;
const over = () => { for (const t of stream?.getTracks() ?? []) t.stop(); void context?.close().catch(() => {}); stream = context = null; };
globalThis.pkmAlive = () => { alive = Date.now(); return !!stream && stream.getAudioTracks()[0]?.readyState === "live"; };
const USE = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
// By their names: a microphone has another id in each browser. "default" and "communications" only stand for another one, of the same group.
const inputs = async () => (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "audioinput" && d.label), stands = d => ["default", "communications"].includes(d.deviceId);
const now = async () => { const track = stream?.getAudioTracks()[0], list = await inputs(), { deviceId } = track?.getSettings() ?? {}, one = list.find(d => d.deviceId === deviceId); return (one && stands(one) ? list.find(d => !stands(d) && d.groupId === one.groupId) : one)?.label ?? track?.label ?? ""; };
globalThis.pkmMicrophones = async () => { const at = await now(), names = [...new Set((await inputs()).filter(d => !stands(d)).map(d => d.label))]; return { names: !at || names.includes(at) ? names : [at, ...names], now: at }; };
/** `name`: the one he chose; when it is not there, the usual one. */
globalThis.pkmListen = async name => {
  over();
  alive = Date.now();
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: USE }); } catch (error) { return error.name || "failed"; }
  // Their names are told only to a page that listens.
  const own = name && await now() !== name ? (await inputs()).find(d => !stands(d) && d.label === name) : null;
  if (own) try { const other = await navigator.mediaDevices.getUserMedia({ audio: { ...USE, deviceId: { exact: own.deviceId } } }); for (const t of stream.getTracks()) t.stop(); stream = other; } catch { /* the usual one */ }
  // No loudspeaker is touched, and none is needed.
  context = new AudioContext({ sampleRate: 16000, sinkId: { type: "none" } });
  await context.audioWorklet.addModule("mic-worklet.js");
  const node = new AudioWorkletNode(context, "pkm-mic", { numberOfOutputs: 0 });
  node.port.onmessage = e => { if (stream) globalThis.pkmSound?.(btoa(String.fromCharCode(...new Uint8Array(e.data)))); };
  context.createMediaStreamSource(stream).connect(node);
  await context.resume();
  return "on";
};
globalThis.pkmQuiet = () => { over(); return true; };
setInterval(() => { if (stream && Date.now() - alive > 10_000) { over(); window.close(); } }, 2000);
