# Voice: design

Four steps, each usable alone: **(1) announcements** (this version), (2) conversation, (3) secretary, (4) meetings. Steps 2 to 4 are not in
this version; what exists of step 2 is on the branch `work/voice-calls`.

## Where the sound comes out

The user sits at a Windows computer. One PKM runs there, another on a Linux server through Remote-SSH.

| Way | Without a window in front | Without any window | Found out |
| --- | --- | --- | --- |
| the plugin's own process (Windows, macOS) | yes | yes | code and its line protocol tested; **real Windows sound is not tested** |
| Portal: the server gives the words to PKM on the user's computer | yes | yes | with a pretend Portal answer; not with two real machines |
| a PKM window (VS Code webview or browser) | yes, after one click in it | no | real VS Code 1.143, real Chromium |

What a webview may do, measured in VS Code 1.143 on Linux (Electron, `autoplayPolicy: user-gesture-required`):

| | AudioContext | `speechSynthesis` |
| --- | --- | --- |
| never clicked | suspended | not blocked (Linux has no voice, so nothing was heard) |
| clicked elsewhere in VS Code | suspended | not blocked |
| clicked in the webview | runs | not blocked |
| later, tab hidden: a **new** context | suspended | not blocked |
| later, tab hidden: the **same** context | runs | not blocked |

So a window keeps the one context it made at the first click.

**Main way:** this computer itself when it has a voice (Windows, macOS); on a server the user's own computer through Portal.
**Fallback:** a PKM window. The user can fix one way in Settings.

**Never twice.** One announcer owns each sentence. It tries the ways in order and goes on only after the answer "nothing was heard here".
"Not known" (no answer in time, a window that went away) ends the search: silence is better than an echo. A window must ask for the words by
an id that is given out once. The same event told by two machines has the same key and is said once in ten minutes.

## The voices

Compared on 4 threads of a Threadripper 3960X. Errors: 24 sentences spoken, then written down by another model (Qwen3-ASR 0.6B). This measures
whether words are understood, not whether the voice is pleasant; nobody has listened yet.

| Voice | Short sentence | Speed (1 = real time) | Memory | Download | Errors zh / en / mixed | Licence |
| --- | --- | --- | --- | --- | --- | --- |
| **Matcha zh-en, own pronunciation** | 75 to 137 ms | 0.08 | 228 MB | 137 MB | **0 / 1.1 / 4.1 %** | Apache-2.0 |
| Matcha zh-en as it comes | the same | 0.08 | 228 MB | 131 MB | 0.7 / 100 / 31 % | Apache-2.0 |
| Kokoro 1.1 zh | 500 ms | 0.30 | 736 MB | 390 MB | 0 / 7 to 11 / 8 to 14 % | Apache-2.0 |
| Kokoro int8 | 1.8 to 2.3 s | 1.29 | 584 MB | 180 MB | not measured | Apache-2.0 |
| MeloTTS zh-en | 320 to 380 ms | 0.22 | 403 MB | 180 MB | 2.6 / 71 / 32 % | MIT |
| Windows, macOS | not measurable here | | | none | | part of the system |

**Default:** the system's voice where there is one, because it needs no download; else Matcha.

**Own pronunciation.** sherpa-onnx 2 dropped eSpeak NG, and with it the GPL. Words in no list are left out silently since then: "Kubernetes 的
deployment 失败了" became "的失败了". `engine/front.ts` turns text into sounds itself: word lists, letters of abbreviations, two words in one,
then spelling rules. Numbers, dates and money become words first (`core/numbers.ts`).

**One voice for one sentence.** A sentence with any Chinese gets the Chinese voice, which can read English words. An English voice cannot read
Chinese, and a change inside the sentence would sound like two people.

**Not used:** voices of the browser that send text to a server (`localService: false`).

## What is said

By rules, without a model (`core/brief.ts`). Wait 1.5 s for other news, then one sentence for each kind. Finished tasks are no news after five
minutes, questions after fifteen. Not told: Chats under a minute (the user is there), workers of other Chats, what was open before the switch was
turned on. Stored are only the settings, who may speak, and the ids of the questions already told.

An agent that comes through a plugin counts as that agent and needs its own yes.

## Measured

Real kernel with its sandbox, real download, Chromium window, 4 threads, local voice:

| | |
| --- | --- |
| from the event to the first sound, voice not running | about 2.1 s, of which 1.5 s wait for other news |
| the same, voice running | about 1.6 s |
| text to sound (`synthesize`), warm | 87 to 162 ms for 1.6 to 3.6 s of sound |
| memory of the voice | 306 to 329 MB; no process at rest |
| ends without use | after 90 s (local voice), 60 s (Windows voice) |
| processor time | 5 s for 9 sentences and the start |
| download and check | 149 MB in 5 s on this server |

The local voice also runs in VS Code's own Node (Electron as Node, Linux, VS Code 1.90 and 1.143): start 2.1 s here, then as above.

## Open

- Whether the processes of PKM's Windows sandbox may play sound and ask PowerShell for the voice. If not, the page says so and a window speaks.
- How the voices sound to a person.
- Microphone in use: read from Windows' own list of programs that use it. macOS and Linux do not tell; the page says that.
- A PC with PKM that speaks by itself and a server that speaks through a window could talk at the same time. With Portal there is one line.
