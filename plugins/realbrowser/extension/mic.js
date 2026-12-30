// The user's microphone while he talks beside his recording (src/hear.ts). It is there only from his click to his click: this page is made for it and goes
// with it. The sound is passed on to PKM in pieces of a tenth of a second and kept nowhere; when PKM is silent for some seconds, it ends by itself.
let stream = null, context = null, alive = 0;
const over = () => { for (const t of stream?.getTracks() ?? []) t.stop(); void context?.close().catch(() => {}); stream = context = null; };
globalThis.pkmAlive = () => { alive = Date.now(); return !!stream && stream.getAudioTracks()[0]?.readyState === "live"; };
globalThis.pkmListen = async () => {
  over();
  alive = Date.now();
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch (error) { return error.name || "failed"; }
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
