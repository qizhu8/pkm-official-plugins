# VS Code's own Voice Mode and dictation, with PKM behind them

Not published. 2026-12-29. Read from VS Code's source at tag **1.151.1** (`5333c1dd678`, MIT) and tried in that version. VS Code calls none of this an
interface: it can change with every release. The user's decision: his voice goes to no cloud; only a backend on his own computer counts.

```
VS Code window (his computer)                         PKM on the same computer
 microphone button ── sound, sessions, state ──▶ 127.0.0.1:47885 ─▶ recognizer ─▶ rules (src/vscode/brain.ts), PKM's Manager
 loudspeaker, words in the input ◀── voice, words ──┘                              │
 any agent session ◀── focus_session, send_to_chat ◀── only after his spoken yes ◀─┘
```

`src/vscode/service.ts` the messages, `brain.ts` who and what, `door.ts` the switch and the settings, `ui/vscode-card.js` the row in Settings › Voice. Off until he
switches it on there. In PKM's extension (repository `personal-knowledge-vscode`): `framework/hosts/vscode/src/vscode-voice.ts` watches VS Code's settings.

**Who answers.** An instruction for a session by name, or for the one in front ("this chat"), stays with the rules. All else goes to PKM's Manager (PKM 5.1.49 or newer,
`manager.*` of `pkm.chat`), whose own questions go through the same spoken yes. Without the Manager the rules answer: what runs, what waits, what was said last.

## What must be true

| | |
| --- | --- |
| Voice Mode | `agents.voice.enabled`; signed in at GitHub; a **paid personal plan** (Pro, Pro+, Max, Education). Business and Enterprise are refused, except accounts of GitHub/Microsoft staff (`isVoiceEntitled`). An own address does not lift this. No plan known: no button. `chat_preview_features_enabled: false` or the policy `AgentsVoice` switches it off |
| Dictation, `dictation.model: "mai"` | signed in; any plan but Enterprise. Policies `DictationEnabled`, `DictationModel`. The address must be loopback and end in `/realtime/voice`; VS Code puts `/realtime/transcription` there |
| Window | any: local, Remote-SSH, the Agents window. The connection is made by the window, so 127.0.0.1 is the computer with the screen |
| Sessions | all in VS Code's list, whoever provides them: local chats, Copilot CLI, agent host (Copilot, Claude, Codex), cloud, extensions. Not PKM's own Chats |

## Does the voice ever go to the hosted service?

Its name is in `product.json` (`voiceWsUrl`). Measured with a trap at that name, in a network without a way out:

| | Voice Mode | Dictation (`mai`) |
| --- | --- | --- |
| address on 127.0.0.1, PKM on | PKM | PKM |
| address on 127.0.0.1, **PKM off or crashed** | **never**: tries for a minute, then says so | **never**: an error at once |
| 127.0.0.1 without `/realtime/voice` | never | never: no button |
| address of **another computer** | that computer | **hosted service, silently** |
| **no address** | **hosted service** | **hosted service** |
| `agents.voice.useBYOKVoiceModel` not empty | OpenAI, before the address is looked at | |

VS Code has no setting "never the hosted service". What excludes it is the address itself, and PKM's extension:

- **`personalKnowledge.voice.neverCloud`** (PKM's setting, on by itself as soon as PKM's address was there once, and it stays on). While it is on, Voice Mode without
  PKM's address is switched off, `dictation.model: "mai"` goes back to the model on the device, also from a project or a server, and he gets one sentence why. A dictation that
  just began is dropped. Who never set PKM there keeps what he has.
- Measured in VS Code 1.151.1, with a trap at the hosted name: closed 0.3 to 0.4 s after the address was lost, 2.4 s with a click just then; at VS Code's start before the button can
  be clicked. In the last series 5 losses, 4 of them with a click at the same moment: 0 connections. In the first version one click at 0.4 s got through, before a running dictation was dropped.
- The same line may stand in the file twice: the last one counts, but an extension changes the first. So the extension writes until only one is left.
- PKM's extension or PKM is off or removed: the lines stay, with the address on 127.0.0.1, so nothing goes out. The plugin Voice is removed: its lines go after a minute.

**Still open:**

- **Another VS Code profile he made himself: Voice Mode is on there too, but VS Code ignores the address there, even in that profile's own file: hosted service.** With PKM's extension in that
  profile, it is closed; without, only the `hosts` line helps. The page warns when there are such profiles. Dictation has not this hole: its model is per profile.
- The address is deleted by hand while PKM's extension is off or removed.
- The moment (up to half a second, or 2.4 s) between the loss and the repair.
- A window in the browser (vscode.dev) always dictates with `mai`; PKM's address does not count there.

An optional lock outside VS Code for the first three: `0.0.0.0 falcon-caas.mai.microsoft.com` in the `hosts` file. The page shows it, PKM never does it.
Settings Sync carries the lines together (read in the source, not tried); on a computer without PKM 127.0.0.1 leads nowhere.

`dictation.experimental.llmCleanup` is **on** by default: the *text* of a dictation goes to a Copilot model. Not voice, his choice; off here.

**The GitHub token** goes to every address, ours too: `?token=…`, the access token of the first GitHub session. PKM cuts the address at `?` before anything looks at
it. An address on another computer would get it without encryption.

## The settings (User `settings.json`)

He switches "Talk in VS Code's own Chat" on in Settings › Voice, and pastes one line right after the first `{`:

```jsonc
"agents.voice.backendUrl": "ws://127.0.0.1:47885/<secret>/realtime/voice",
```

An extension can read and remove this one, not write it (VS Code: "not a registered configuration"). When it is there, PKM's extension sets the others, once; what he
changes later stays:

```jsonc
"dictation.model": "mai",
"dictation.experimental.llmCleanup": false,
// only with "Also talk with the agents (Voice Mode)":
"agents.voice.enabled": true,
"agents.voice.useBYOKVoiceModel": "",
"agents.voice.showTranscript": true,
"agents.voice.liveTranscript": true,
"agents.voice.agentProgress": false
```

Dictation needs no Voice Mode. "Off" takes all of them out and puts back what stood there before, but never a value that leads to the cloud. Without PKM's extension
(an older PKM) the page gives no line: nothing would protect him.

The secret cannot work only once: VS Code uses the same address for every connection. It is random, stays, and is replaced by `{ renew: true }`. It is in the path, because
VS Code puts `?token=` behind whatever stands there. Besides it the `Origin` must be `vscode-file://vscode-app`, so no web page gets in.

## The messages

JSON text frames. `/realtime/voice`:

| from VS Code | |
| --- | --- |
| `start_session` | `session_context { sessions[], display_locale }`, `machine_id`, `turn_config`, `voice`, `auto_narrate: false`, `prior_timeline?`, `voice_instructions?` |
| `resume_session` | the same with `session_id`, after a lost connection |
| `session_context` | `mode: "delta"`, `upserts[]` (merge patch, null removes), `removes[]` |
| `session_state_change` | `session_id`, `new_state` (`thinking`, `idle`, `waiting_for_confirmation`, `unknown`), `detail?`, `last_response_summary?` |
| `ptt_start` | `turn_id`, `has_active_session`, `passive?` (hands-free, not pressed) |
| `ptt_audio_chunk` | `audio`: base64, PCM 16 bit, 16 kHz, mono, 512 samples (32 ms) |
| `ptt_end` | he ended it; half a second of sound follows his release before it. Without `turn_id` |
| `tool_result` | `call_id`, `result`: text, or `{ ok, reason? }` |
| `request_narration` | `coding_session_id`, `kind` (`response`, `confirmation`, `question`, `checkpoint`), `text`, `narration_id`, `pending_id?`, `confirmation_type?` |
| `narration_playback_complete` | `coding_session_id`, `narration_id`, `playback_id` |
| `set_turn_config`, `set_voice`, `set_language`, `ptt_diagnostic`, `ping` | `ping` every 25 s; no `pong` in 10 s: closed with 4000 |

A session: `id` (a URI), `label?`, `session_type`, `is_active`, `agent_state`, `agent_state_detail?`, `pending?` (`type`, `pending_id`, `request_id`, `questions?`, `message?`), `last_response_summary?`,
`selected_model?`, `attachment_names?`. Only those at work, waiting, or finished within the hour; `get_session_info` gives up to 20 of all.

| to VS Code | |
| --- | --- |
| `session_init`, `session_resumed` | `session_id`; within 10 s, or it gives up |
| `speech_started`, `barge_in` | `turn_id`, (`interrupted_turn_id`): it stops the sound |
| `turn_auto_ended` | `turn_id`, `reason` (`vad_silence`, `stop_phrase`): it stops the microphone |
| `transcription` | `text`, `status` (`partial`, `final`), `committed` (a beginning of `text`), `turn_id`, `revision` (rising) |
| `audio_response` | `audio`: base64 of a whole WAV or MP3 per piece (`decodeAudioData`, played at 24 kHz, 3 minutes at most), `is_first_chunk`, `is_final`, `transcript`, `turn_id` or `narration_id`, `coding_session_id?` (another one than the session in use: not played), `narration_kind?`, `playback_id?` |
| `tool_call` | `call_id`, `name`, `args`, `turn_id` |
| `narration_ack` | `disposition` (`accepted`, `busy`, `invalid`, `suppressed`); later `narration_unblocked`, `narration_interrupted` |
| `error`, `pong` | `detail` |

Tools: `send_to_chat { text, coding_session_id?, new_session? }` → `ok` or `error`; `focus_session`, `get_session_info`, `get_session_thread`, `get_session_changes`; `respond_to_session`,
`auto_approve_session`, `revoke_auto_approve`: **PKM never uses these three**. `set_model` answers `ok` and does nothing in this version.

Close codes: final 4001 (sign in), 4003 (no access), 4008 (another window), 1000, 1001. It tries again (3 times after 2 s, then every 10 s, one minute) after 4029, 4500, 4503, 1011, 1013, 1006 and
unknown ones. PKM: 4008 when another window takes the voice, 1013 when it starts again, 1001 when it is switched off.

`/realtime/transcription`: `start_session` → `session_init` within 4 s; `ptt_start`, `ptt_audio_chunk`, `ptt_end`, each with `turn_id`; back `transcription` with `turn_id` and
`revision` from 1, the whole text so far each time; `error { detail, terminal?, turn_id? }`.

## Found out by trying

- **Words for a chat that is not in front go to the wrong agent.** `send_to_chat` for such a session does not name the session's agent, VS Code's default agent takes it and the answer is
  still `ok`. So PKM shows the chat first (`focus_session`), and sends nothing when that fails. He also sees where it goes.
- **Was the question heard to its end?** VS Code tells it only for sound marked `narration_kind: "checkpoint"` with a `playback_id`. The read-back is marked so; without that message a yes does not count.
- "send it" is VS Code's default stop phrase and also a yes: while a question is open it is not cut off.
- The first time, an introduction covers the input, and VS Code listens only when it is closed. Its tooltip goes on saying "Uses the online real-time voice model".
- The words are shown in the Chat view, not when a chat is open as an editor tab.
- **Words on the disk.** VS Code writes final words of both sides into `globalStorage/voiceTranscripts/<GitHub name>.jsonl`, as plain text, without end and without a switch
  (`showTranscript` and `liveTranscript` are only about the screen). So PKM marks its words `partial` always, and sends no text with the end of a sound: they are shown the same and
  not written. What stays in the file: the instructions he confirmed, and which session changed its state. A dictated text stands only in VS Code's draft of that input, as if typed.
- An extension cannot see which Copilot plan he has. He sees it himself: no sound wave beside the microphone.
- Hands-free listens only while the window has the focus.

## Tried, and not

`bench/vscode-voice.mjs`: VS Code 1.151.1 for Linux, unchanged but for the addresses of GitHub's account service; a pretended account, pretended agents (an extension's sessions), speech made
by Matcha through a private sound server; X-ASR and Matcha as in PKM. In one of three runs the Chinese "是的，发送" was written down wrong and marked as unsure: nothing was sent. Local and remote window (VS Code's server of the same version), the Agents window, hands-free and with the button, English and Chinese. `bench/vscode-voice-guard.mjs`: PKM's own extension, kernel and this plugin in it.

Not tried: Windows; real SSH; real Copilot CLI or agent host sessions (they need an account and the network; by the source they go the same way); a real person's voice; echo from a real loudspeaker;
the delay.

## A new VS Code

`node bench/vscode-check.mjs [version|main]` looks in its public source for every piece PKM relies on and tells what is not there any more: messages, settings, the way to the hosted
service. Nothing changed: add the version to `CHECKED` in `src/vscode/door.ts`. Something changed: run the benches first. Until then the page says that PKM was not checked with this version.

## Missing before he could use it every day

PKM awake after the computer starts, before a PKM window is open · PKM's own Chats beside VS Code's · ordinary questions of agents answered by voice, with the same read-back · one try on
his Windows with a real account and his own voice.
