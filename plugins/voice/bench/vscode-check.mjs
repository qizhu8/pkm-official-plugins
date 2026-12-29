// Does a VS Code version still talk as PKM expects (docs/VSCODE-VOICE.md)? Reads its public source; starts nothing and sends nothing.
//   node bench/vscode-check.mjs              all stable versions newer than the last one in `CHECKED` (src/vscode/door.ts)
//   node bench/vscode-check.mjs 1.152.0 …    these; `main` is what comes next
// "unchanged": put it into CHECKED. "look": a sentence PKM relies on is not there as it was: read the file, run bench/vscode-voice.mjs
// (its three scenarios) with that version, then change src/vscode or CHECKED. Exit code 1 when there is something to look at.
import { CHECKED } from "../dist/index.js";

const CHAT = "src/vs/workbench/contrib/chat", CLIENT = `${CHAT}/browser/voiceClient/voiceClientService.ts`, CONTROLLER = `${CHAT}/browser/voiceClient/voiceSessionController.ts`, DICTATION = `${CHAT}/browser/speechToText/voiceCodeTranscriptionClient.ts`;
/** What PKM relies on, by file: pieces of its source, spaces do not count. The first group is about his voice staying here. */
const RELIES = [
  ["his voice stays here", `${CHAT}/browser/voiceClient/voiceEndpoint.ts`, ["return configuredUrl || productService.voiceWsUrl || '';", "configuredUrl && isLoopbackWebSocketUrl(configuredUrl) ? configuredUrl : productService.voiceWsUrl || ''", "const VOICE_PATH = '/realtime/voice'", "const TRANSCRIPTION_PATH = '/realtime/transcription'", "hostname === '127.0.0.1'"]],
  ["his voice stays here", CLIENT, ["const baseUrl = this._getWsUrl();", "return getVoiceWebSocketUrl(this._configurationService, this._productService);", "`${baseUrl}?token=${encodeURIComponent(this._authToken)}`", "getValue<string>('agents.voice.useBYOKVoiceModel')?.trim()"]],
  ["his voice stays here", `${CHAT}/browser/speechToText/chatSpeechToTextService.ts`, ["model === DICTATION_MAI_MODEL_ID ? 'mai' : 'nemo'", "DICTATION_MAI_MODEL_ID = 'mai'", "DICTATION_MODEL_SETTING = 'dictation.model'", "LLM_CLEANUP_SETTING = 'dictation.experimental.llmCleanup'"]],
  ["his voice stays here", "src/vs/workbench/contrib/agentsVoice/browser/agentsVoice.contribution.ts", ["'agents.voice.enabled': {", "'agents.voice.backendUrl': {", "'agents.voice.showTranscript': {", "'agents.voice.liveTranscript': {"]],
  ["his voice stays here", CONTROLLER, ["e.affectsConfiguration('agents.voice.enabled') && !this._isVoiceModeEnabled()"]],
  ["his words are not written down", CONTROLLER, ["if (isPartial) { return; }", "if (!isCheckpointNarration && e.isFinal && e.transcript) { this._persistTurn('assistant', e.transcript); }"]],
  ["messages of Voice Mode", CLIENT, ["type: 'start_session', session_context: sessionContext", "type: 'resume_session', session_id: this._lastSessionId", "type: 'ptt_start', turn_id: turnId", "type: 'ptt_audio_chunk', audio", "type: 'ptt_end'", "type: 'tool_result', call_id: callId, result", "type: 'request_narration', coding_session_id: codingSessionId", "type: 'narration_playback_complete'", "type: 'session_context', mode: 'delta'",
    ...["session_init", "session_resumed", "speech_started", "barge_in", "narration_ack", "narration_unblocked", "narration_interrupted", "transcription", "audio_response", "tool_call", "turn_auto_ended", "error", "pong"].map(m => `case '${m}':`)]],
  ["the yes counts after the whole question", CONTROLLER, ["if (narration?.kind === 'checkpoint' && narration.playbackId) { this.voiceClientService.sendNarrationPlaybackComplete("]],
  ["passing on", CONTROLLER, ["'send_to_chat', 'get_session_info', 'get_session_changes', 'get_session_thread',", "'focus_session',", "this._sendTranscriptionToChat(text, explicitSessionId ? URI.parse(explicitSessionId) : undefined)"]],
  ["sound", `${CHAT}/browser/voiceClient/ttsPlaybackService.ts`, ["await ctx.decodeAudioData(arrayBuf)"]],
  ["sound", `${CHAT}/browser/voiceClient/micCaptureService.ts`, ["new window.AudioContext({ sampleRate: 16000 })", "encodeRawPcm16Base64(samples"]],
  ["closing", `${CHAT}/common/voiceClient/voiceCloseCodes.ts`, ["SessionReplaced = 4008", "[1001, { kind: 'expected' }]", "[1013, { kind: 'transient' }]"]],
  ["dictation", DICTATION, ["this._send({ type: 'start_session' })", "type: 'ptt_start', turn_id: turnId", "type: 'ptt_audio_chunk', turn_id: turnId, audio", "type: 'ptt_end', turn_id: turnId", "revision <= lastRevision", "case 'session_init':"]],
  ["who may use it", CONTROLLER, ["return isProUser(chatEntitlementService.entitlement) && (chatEntitlementService.isInternal"]],
];
/** Faults of VS Code that PKM works around: gone, the way around can go too. */
const FAULTS = [["words for a chat that is not in front go to VS Code's default agent", CONTROLLER, "sendRequest(sessionResource, text, { isVoiceModeInput: this._isVoiceProgressEnabled(), ...(this.chatService.getSession(sessionResource)?.requestInProgress.get() ? { queue: ChatRequestQueueKind.Steering } : {}), })"]];

const bare = text => text.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, m => m.startsWith("//") && /["'`:]\/\/$/.test(m) ? m : "").replace(/\s+/g, "");
const get = async url => { const r = await fetch(url, { signal: AbortSignal.timeout(30_000) }); return r.ok ? r.text() : null; };
const number = v => v.split(".").map(Number).reduce((n, x) => n * 1000 + x, 0);
let versions = process.argv.slice(2);
if (!versions.length) versions = JSON.parse(await get("https://update.code.visualstudio.com/api/releases/stable") ?? "[]").filter(v => number(v) > Math.max(...CHECKED.map(number)));
if (!versions.length) console.log(`Nothing new: the newest VS Code is ${CHECKED.at(-1)} or older, and that is checked.`);
let look = 0;
for (const v of versions) {
  const files = new Map(await Promise.all([...new Set(RELIES.map(r => r[1]))].map(async f => [f, await get(`https://raw.githubusercontent.com/microsoft/vscode/${v}/${f}`)])));
  if ([...files.values()].every(t => t === null)) { console.log(`${v}: no such version, or no internet`); look++; continue; }
  const lost = RELIES.flatMap(([what, file, pieces]) => { const text = files.get(file); return text === null ? [[what, file, "the file is gone"]] : pieces.filter(p => !bare(text).includes(bare(p))).map(p => [what, file, p]); });
  const fixed = FAULTS.filter(([, file, piece]) => files.get(file) && !bare(files.get(file)).includes(bare(piece)));
  console.log(lost.length ? `${v}: look (${lost.length})` : `${v}: unchanged`);
  for (const [what, file, piece] of lost) console.log(`  ${what}: ${file.split("/").pop()}: ${piece}`);
  for (const [what] of fixed) console.log(`  perhaps repaired in VS Code: ${what}`);
  if (lost.length) look++;
}
process.exitCode = look ? 1 : 0;
