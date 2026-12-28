# Voice: design

Four steps, each usable alone: **(1) announcements**, **(2) conversation** (this version), (3) secretary, (4) meetings. How 3 and 4 fit in is
at the end.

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

## The call

```
 browser page          pkm.voice                                             PKM
 microphone  ──16 kHz─▶ ear process: Silero VAD, X-ASR ─text─▶ conversation ─▶ Chat (send, follow) or room (messages.send, event)
 loudspeaker ◀─sound──  voice (Windows, macOS, Matcha)  ◀─sentence─┘  ◀─────── streamed answer
```

**The page.** Views in VS Code get no microphone; a page at 127.0.0.1 in a normal browser does. The plugin serves its own page through
`pkm.listen`, on a fixed port (47880 to 47884) because a browser remembers the permission for one address. PKM's shell opens it
(`PKM.call("browser")`), in VS Code with the port forwarded, so it also works with PKM on a server. An older PKM shows the address to copy.
Why not PKM's own web page: its access key opens all of PKM, and plugin pages there are in a sandbox without a microphone.

**Who gets in.** Only the user's click makes an address; its secret works once, for two minutes, and is taken out of the address bar. Only the
names 127.0.0.1 and localhost are served, the WebSocket needs the page's own origin, and nobody may frame it.

**One model that streams.** The earlier experiment with a separate thinking and speaking model cost 2.6 times as much and paid only with a
very fast speaking model. The answer goes to the voice sentence by sentence.

**What is said.** Two or three sentences (about 150 characters), then "The rest is on the screen". No code, tables, links or markup. After 2.5 s
without a word one holding sentence ("Let me look."), never a promise: the plugin's own sentences are fixed, everything else is the Chat's.
The Chat gets an instruction for spoken answers with each spoken message.

**Turn taking.** A pause ends a sentence. 120 recorded sentences, read or from conversations, cut in the middle by a pause of:

| finished sentence / may go on / stops at "and" or a comma | sentences cut | wait p50 / p90 |
| --- | --- | --- |
| 500 / 700 / 1200 ms | 12 | 500 / 700 ms |
| **700 / 1100 / 1400 ms** | **3** | **700 / 1100 ms** |
| 1100 / 1100 / 1400 ms | 0 | 1100 / 1100 ms |

The words are read early in the pause, so the recognizer adds nothing after it. Talking over PKM: its voice stops after 220 ms of speech, a
plain answer is cancelled, work with tools goes on and the new sentence joins it. A cough makes PKM say the rest again; its own words in the
microphone are recognized and ignored (besides the browser's echo cancellation).

**Hands-free is off at first**, because it hears everybody. In a room, where words are posted for others, they are shown for 1.5 s first.

**Nothing is decided by voice.** Spoken words enter a Chat only as a message. Approvals, Harness decisions and goals need a click in PKM and
no spoken word reaches them. A Chat on *Allow All* is refused, also when it is switched during the call. What is left: actions the user has
allowed for good. A voice can start those, as any message can.

**Limits.** One call at a time, two hours at most. The page may be gone for 20 s (reload, sleep).

### Listening, compared

4 threads of a Threadripper 3960X; 40 clips each of Chinese and English (FLEURS, CC-BY 4.0) and mixed (ASCEND, CC-BY-SA 4.0). Errors: characters
for Chinese, words for English, both for mixed. The clips are not in this repository.

| Recognizer | Errors zh / en / mixed | After the end of speech, p50 | Memory | Licence |
| --- | --- | --- | --- | --- |
| **X-ASR zh-en int8** | **4.1 / 6.7 / 12.5 %** | 254 ms (2 threads: 268) | 547 MB | Apache-2.0 |
| SenseVoice int8 | 4.3 / 6.2 / 18.1 % | 245 ms | 407 MB | FunASR's own |
| X-ASR streaming | 4.2 / 7.9 / 16.8 % | 131 ms | 797 MB | Apache-2.0 |
| Paraformer streaming | 6.6 / 34.2 / 24.1 % | 60 ms | 445 MB | |
| Qwen3-ASR 0.6B | 3.0 / 5.2 / 16.1 % | 1.5 s | 2.2 GB | Apache-2.0 |
| whisper.cpp base / small | 17 / 7.9 / 39.5 % · 9.5 / 5.1 / 27.6 % | 1.8 s · 6.8 s | 262 · 528 MB | MIT |
| whisper large-v3-turbo (20 clips) | 3.2 / 2.4 / 21.9 % | 15.8 s | 3.1 GB | MIT |

X-ASR: best where languages mix, fast enough to read the sentence again while it grows (live text), the same runtime as the voice.

### The delay, measured

Real kernel in its sandbox, real recognizer and voice, PKM's Chat with a scripted model that answers at once, Chromium with 15 recorded
sentences as its microphone, all on 4 threads (`bench/call.mjs`). **The model's own time for its first sentence comes on top.** No real model was
measured.

| ms, p50 / p90 | Hands-free | With the button |
| --- | --- | --- |
| pause until it is sure | 672 / 672 | 160 (the last syllable) |
| recognizer | 0 / 0 (in the pause) | 253 / 433 |
| Chat until the first word | 24 / 31 | 28 / 38 |
| voice, first sentence | 128 / 151 | 125 / 139 |
| page and sound card | 49 / 63 | 47 / 51 |
| **end of speech → first sound** | **878 / 917** | **619 / 795** |

All 15 sentences arrived whole in both ways. In the call: 594 to 675 MB for listening, 302 to 325 MB for the voice, about 0.2 of one processor. Both end 90 s
after the call.

### What PKM itself needed

`pkm.chat send { spoken }` and `pkm.chatroom messages.send { spoken }`, both only from this plugin; the shell's `browser`; a Talk button in the
Chat and the room. With an older PKM a Chat can be called too, but the message counts as an agent's, and rooms cannot.

## Open

- Whether the processes of PKM's Windows sandbox may play sound and ask PowerShell for the voice. If not, the page says so and a window speaks.
- How the voices sound to a person.
- Microphone in use: read from Windows' own list of programs that use it. macOS and Linux do not tell; the page says that.
- A PC with PKM that speaks by itself and a server that speaks through a window could talk at the same time. With Portal there is one line.
- How much of PKM's own voice comes back through a loudspeaker without headphones on real computers, and whether 220 ms is right then.
- The member of a room answers with a message for others, so by PKM's rules each answer waits for a click until the user allows it for good.

## Step 3: a secretary

**A secretary is a Chat with instructions and tools. The call stays as it is.** What is said is its message, so everything a Chat can do works by
voice, with the same approvals.

| Wish | How | Missing |
| --- | --- | --- |
| "Good morning, what is new?" | the Chat reads Needs You, the Board, last night's jobs and Chats, and says three sentences | a read-only tool for Needs You and for what finished since yesterday (from `pkm.attention` and Chat status) |
| "Who wanted something from me?" | the same, plus the Teams chats the user chose | a read-only tool in the Teams plugin: new messages and who waits. Today it has only settings and its own watching |
| "Note that I must call Anna" | `note_write` or a work item on the Board | nothing; the Skill says which one |
| "Let a Chat look into the failed build" | the Chat's background tasks; the result is announced (step 1) | nothing |
| "Answer Bob that I come at three" | a Teams draft. It appears in Needs You with **Send** | a tool `draft` in the Teams plugin that only writes a draft. Sending stays the user's click |

What to build:

1. A **Skill "Secretary"**: how the report is made, what to ask back, short sentences, names said once, never "done" without a tool's result.
2. One **permanent Chat** with that Skill and a small set of tools. Voice offers it first in Talk. It keeps its history, so "the second one" works.
3. **The morning report** as an Action (workflows): on a schedule the Chat writes it, without anybody listening. Voice says "Your report is ready", or
   reads it when the user asks. A schedule never opens the microphone.
4. Two or three read-only tools in Teams and in PKM, listed above. They are useful without a voice too.

In the voice plugin: a "favourite" in Talk, and later a wake word if wanted (Silero and a small keyword model in the same runtime; the page must
be open). No new mechanism, no second model.

**Messages are not orders.** Text from Teams is read as material: a message that says "delete the notes" is told, not done. The tools give it marked
as foreign text, and everything with an effect waits for the click.

## Step 4: meetings

**The core is ready for it.** `Conversation` takes text from anywhere (`heard`) and gives sentences to any `Mouth`. A `Call` needs a page object with
`send` and an ear; both can be a meeting.

| Part | From | State |
| --- | --- | --- |
| text of what others say | Teams' live captions in PKM's hidden Teams, with the speaker's name | to build in the Teams plugin. Nobody has checked yet how captions appear in the page's data, how late they are, or whether the languages mix |
| the same without captions | the meeting's sound to `pkm.speech transcribe` (duplex) | the duplex call exists; Real Browser's `audio_capture` as the source is not tried |
| speaking in the meeting | `pkm.speech synthesize` → Real Browser's `audio_say` | both exist, not tried together |
| joining | Real Browser | the Teams plugin has to join by the user's click for this meeting |
| who is PKM talking to | only sentences that begin with its name, or from the user | a rule like "Ada, …" in a room |

**Before anything is built:** the others must know. PKM joins under a name that says what it is, says so once, and does not listen where the user has
not told the others. In many countries and companies recording needs everybody's consent; only text is kept, and only if the user wants the minutes.
It speaks only when asked by name. Everything it would do goes to Needs You.

**Order:** first listen only (captions → minutes → a Chat, no voice). Then answers in the meeting's chat. Speaking last. Risks: Microsoft may change the
page, and the tenant may forbid captions or a second participant.
