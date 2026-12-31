# Voice: design

Since 0.4.0-beta.8 PKM speaks and listens only in a call. The first step, announcements outside of a call, was built and taken out again: the user does not want a program that
reads things out. What is below about it is history.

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

In a call the sound comes from the call's own page. A text he clicked is read in the window where he clicked, else by this computer itself.

**Never twice.** The ways are tried in order, and the next one only after the answer "nothing was heard here". "Not known" ends the search. A window must ask for the words by an
id that is given out once.

**VS Code's own Voice Mode and dictation** can use PKM as their backend on the same computer (prototype, off): [docs/VSCODE-VOICE.md](docs/VSCODE-VOICE.md).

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

## When something runs

- **No event leads to a sound.** The plugin subscribes only to what a call needs (the reply of the manager, a room's messages) and is not woken by it. A test sends the other
  events of PKM and counts the sounds: none.
- **Models** start with a call, a dictation, a microphone test or a click on a loudspeaker. Each program asks itself whether somebody talks (`wanted`, `needed`); if not, it ends after 15 s.
- **A step of a Recipe** makes or reads a file, whoever began the Recipe: `automations.*` accept the caller `pkm.workflows` (the kernel's word, after it decided by the card's effects),
  everybody else goes through `started` like `synthesize`. No path leads from there to a loudspeaker. The models end after 15 s here too.
- **The graphics card** is asked by one `nvidia-smi` for all programs, whose answer counts for ten seconds (`natural/card.ts`), and never because a page is looked at. beta.7 asked
  once for each time a window repainted Settings.

## A download

It is built up in a folder with `.new` at its end, which gets its name when every checksum is right. On Windows a scanner can hold new files for a while: the name is tried for about half a minute. After
an error what came stays, and the next try goes on from there (`Range`; a server that cannot do that sends it all again). It is removed when he presses Stop, when it is not the published file, and when the
disk is full.

## Nothing downloaded here

- When the source of the models is blocked, or nothing was fetched, another computer of his can listen alone. Here runs only the part that finds the pauses: Silero VAD 5 (MIT, from the maker's
  repository) in plain JavaScript, 0.6 MB with the plugin, 0.7 ms for 32 ms of sound, no native library. 99 % of its answers are those of sherpa-onnx (120 clips, half with noise).
- While he speaks the growing sentence is read there about once a second. At the pause it is read once more and put right. It works with beta.12 on the other computer.
- Real models, 14 sentences spoken in real time (`bench/alone.mjs`): the text comes 0.54 s after the last word (p90 0.63 s), with a round trip of 0 or 60 ms. The first words show 2.1 s after he begins.
  The very first sentence waits for the models: 5 to 9 s; after a rest, or with the page opened 5 s before, 0.6 to 4 s.
- The models there are not kept loaded while nobody talks: they would hold 6 GB of a card that he also uses for other work, and nothing of Voice runs without his click. Instead he is told how long to wait. That
  computer says it; for one before beta.15 it is taken as 7 s after a rest. Real models, twice after a rest: it said 9 s and 4 s, and a
  sentence begun when it said ready was there 0.56 and 0.62 s after its end.
- A sentence waits up to 25 s for that computer. After that it is lost, and PKM says so.

## Measured

Real kernel with its sandbox, real download, Chromium window, 4 threads, local voice:

| | |
| --- | --- |
| from the event to the first sound, voice not running | about 2.1 s, of which 1.5 s wait for other news |
| the same, voice running | about 1.6 s |
| text to sound (`synthesize`), warm | 87 to 162 ms for 1.6 to 3.6 s of sound |
| memory of the voice | 306 to 329 MB; no process at rest |
| ends without use | after 15 s (local voice), 60 s (Windows voice) |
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

**What is said.** Two or three sentences (about 150 characters), then "The rest is on the screen". No code, tables, links or markup. After 2 s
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

## Languages and models (0.3)

**The user chooses by language, not by model.** Two lists, one row each. The default (Chinese and English) did not change, and its folders have the
same names, so an update from 0.2 fetches nothing.

| | Chosen | Why |
| --- | --- | --- |
| Listening, East Asia | SenseVoice Small int8, **2024-07-17** | not the newer package 2025-09-09: that one is a Cantonese training of the model and has lost the others (table) |
| Listening, Europe | Parakeet TDT 0.6B v3 int8 | 25 languages, tells them apart by itself |
| Speaking | Supertonic 3 int8, 5 steps | 31 languages, small. 8 steps were no better by this measure and took 1.5 times as long |

All load with the runtime we ship (sherpa-onnx 2.0.4), in our own engine process.

**Listening, measured.** The first 40 different sentences of each FLEURS test set (Google, CC-BY 4.0; read, 4 to 20 s), 4 threads of a Threadripper
3960X, `bench/models.mjs`. Errors: characters for zh, yue, ja, ko; words for the rest. No sign counts, but "15" for "fifteen" counts as wrong.

| | X-ASR | SenseVoice 2024 | SenseVoice 2025 | Parakeet v3 |
| --- | --- | --- | --- | --- |
| zh | 11.3 % | 8.9 % | 12.3 % | |
| en | 8.3 % | 6.8 % | 31.6 % | 5.3 % |
| ja | | **8.2 %** | 77.6 % | |
| ko | | **8.7 %** | 79.6 % | |
| yue (both written in simplified characters) | | 7.0 % | 7.2 % | |
| fr / es / de | | | | **6.8 / 3.2 / 5.0 %** |
| it / pt / ru / pl | | | | 3.0 / 3.9 / 7.4 / 9.0 % |
| 5 s of speech read in, p50 / p90 | 169 / 342 ms | 168 / 194 ms | 160 / 187 ms | 283 / 737 ms |
| memory in a call | about 0.6 GB | 0.45 GB | | 1.1 to 1.2 GB (1.8 GB at most, 20 s sentences) |

Other languages that these models name (18 more of Parakeet's) were not measured. Two languages in one sentence: only X-ASR was measured (12.5 %).

**Nemotron 3.5 ASR Streaming 0.6B** (0.3.0-beta.5). Same clips, same rules, the int8 files for
sherpa-onnx, language "auto". It loads with the runtime we ship. Two of the five exports: 560 ms and 1120 ms of sound at once.

| Errors, % (in brackets: only sentences where nobody writes a digit) | best of the others | Nemotron 560 ms | Nemotron 1120 ms |
| --- | --- | --- | --- |
| zh | 8.9 (9.6) SenseVoice | 26.2 (22.2) | 23.6 (20.3) |
| en | 5.3 (4.2) Parakeet | 10.9 (8.7) | 9.1 (6.8) |
| ja / ko | 8.2 (5.7) / 8.7 (5.6) SenseVoice | 15.8 (12.6) / 9.5 (5.8) | 15.8 (12.2) / 9.2 (5.3) |
| fr / de / es | 6.8 (6.2) / 5.0 (4.7) / 3.2 (2.0) Parakeet | 14.3 (11.3) / 12.7 (10.1) / 6.0 (3.2) | 13.6 (10.8) / 12.8 (10.2) / 5.7 (2.9) |
| it / pt / ru / pl | 3.0 / 3.9 / 7.4 / 9.0 Parakeet | | 6.8 / 9.6 / 15.1 / 19.1 |
| Chinese and English mixed (ASCEND) | 12.5 X-ASR, 18.5 SenseVoice | 31.5 | 29.3 |
| the same with "GitHub", "pull request", "merge" | 5.9 X-ASR, 12.1 SenseVoice | 24.6 | 22.0 |
| of 132 such English words, right | 111 X-ASR, 71 SenseVoice | 44 | 44 |
| ar / hi / tr / vi | nobody has them | 12.4 / 14.5 / 15.6 / 15.4 | 12.8 / 14.4 / 13.6 / 15.5 |

The technical sentences are 20 of our own, spoken by three **synthetic** voices (Matcha, two of Kokoro), because no recording has such words: they compare the
recognizers and say little about people. Numbers are not the reason: it writes "fünfzehn" and "十五" where others write 15, which costs about 2 to 4
points. Naming the language instead of "auto", or silence before the first word, changed nothing that matters.

| On 4 threads, sound given as a microphone gives it, 12 sentences, computer busy with other work | X-ASR | SenseVoice | Parakeet | Nemotron 560 | Nemotron 1120 |
| --- | --- | --- | --- | --- | --- |
| last word to text, with the button, p50 / p90 (160 ms of it the last syllable) | 483 / 635 ms | 447 / 659 | 765 / 1003 | 547 / 761 | 548 / 617 |
| the same, hands-free (with the pause) | 847 / 1267 ms | 853 / 1610 | 867 / 1054 | 1262 / 1365 | 1364 / 2485 |
| processors in use while one speaks | 1.0 | 0.9 | 1.6 | 1.5 | 1.0 |
| memory at most | 724 MB | 493 MB | 1317 MB | 1051 MB | 1040 MB |

On the same busy computer 10 s of sound took 3.3 s of computing with 560 ms, 2.1 s with 1120 ms, 5.5 s with 320 ms and 9 s with 160 ms: the short ones are too slow for ordinary
computers.

*So:* it is not better where PKM already understands. Not in errors; not in delay, because the others read during the pause anyway; and words while one
speaks are there with every model (each sentence is read again every 0.7 s). Hands-free it is 0.4 s slower, because it often leaves out the full stop that
ends a turn early. What it has alone is languages: Arabic, Hindi, Turkish, Vietnamese, Norwegian, and many in one model. For those it is
in the list, with a sentence that says the rest. Of the 40 "language-locales" only those are named that NVIDIA calls usable without more training; not
measured: nl, uk, sv, cs, nb, da, bg, fi, hr, sk, hu, ro, et. 560 ms, because hands-free the 1120 ms export is at times a second later.

A model that streams gets each piece of sound once (`Along` in `listen.ts`). Its last word comes only with 0.6 s of silence behind it, so at the first
look into a pause, and when the button goes up, that silence is put there. Its first words are often lost
or wrong when it starts cold ("Apia" became nothing, "The cabbage" became "Cabece"). So hands-free it also gets the second and a half before the first
word, except while PKM speaks. In 64 sentences of eight languages, given like a microphone, that brought the errors from 15.7 to 11.3 %, and the first two
words were right in 47 instead of 40. Made-up silence or hiss before a clip brought nothing. With the button there is nothing before it to give.

**Speaking, measured.** 20 of the same sentences spoken and written down again by a recognizer (Parakeet; SenseVoice for ja, ko, zh). This counts the
recognizer's mistakes too, so it says only: the words are there. **Nobody has listened.**

| | Errors | |
| --- | --- | --- |
| Supertonic ja / ko | 4.6 / 4.2 % | sound is made in 0.2 of its own length; first sound in a call 0.3 to 0.66 s |
| Supertonic en / fr / es / de | 2.7 / 7.3 / 2.5 / 5.1 % | 430 to 460 MB at most, 0.32 GB in a call |
| Supertonic it / pt / ru | 3.3 / 3.7 / 8.0 % | |
| Matcha zh / en | 6.4 / 7.3 % | 0.05 of its own length, 0.39 GB at most |

**Which language is it?** `core/language.ts`, without a model: the script decides for Japanese, Korean, Greek, Arabic, Hindi and others; for Latin and
Cyrillic the 50 most frequent words and the special letters of 28 languages. On 9,417 sentences of the FLEURS test sets (the words come from the
training sets):

| | whole sentence | first 6 words | first 3 words |
| --- | --- | --- | --- |
| nothing known around it | 97.1 % | 79 % | 45 % |
| the text around it is in that language | 99.9 % | 99.9 % | 99.8 % |
| English, nothing known | 100 % | 100 % | 100 % |

So every short text has a context: what the user just said, the rest of the text, the page's language. In doubt it is English, as before. Danish and
Norwegian, Czech and Slovak are the usual mix-ups; there the other one's voice is used when the right one is missing.

**The rules.** One voice for one sentence. Han, kana or hangul in it decide, because their voices read English words and not the other way round;
except when the rest is clearly in a third language. Kanji alone are Chinese unless Japanese is around them. The voice in use is asked first, then
the others. Numbers become words only for Matcha (zh, en); the other voices get the text as it is ("800 000" is joined, or it was read as 800).
PKM's own sentences exist in ten languages, only zh and en were read by somebody who speaks them; elsewhere they are English.

**A PKM window** uses its computer's own voices for other languages only when its shell can name a local one (newer PKM). The older shell would let
the browser choose, and that can be a voice that sends the text away.

**Changing the model in a call**: the old recognizer is let go, the new one is opened, the page stays. What was half said is lost. Removing: first the
call moves on, then the process ends, then the files go (Windows locks open files).

**Licences, read on 2026-12-28.** PKM ships none of the models and links to the publisher's files.

- *FunASR Model License 1.1* (SenseVoice): use, copy, modify and share freely; name source, author and model. It says in its part on liability that the
  model is "for reference and learning purposes only". The grant itself has no such limit, so it is offered, with author and link in Details. A lawyer
  may see that differently.
- *OpenRAIL-M* (Supertonic): free, also commercially; forbidden uses in its Attachment A, and whoever passes the model on must bind the users to them
  (5). So **Get it** first shows the main rules and the link, and the user agrees. Rule (e) matters for step 4: speech for others must be marked as made
  by a machine. The converted files we link to carry the MIT licence of Supertone's code; we go by the stricter one of the model.
- *OpenMDW 1.1* (Nemotron): free for every use. Whoever passes the model on must keep a copy of the licence and the notices of origin; who sues over
  the model loses the rights. PKM passes nothing on, it links to the files; name, author and licence are in Details and in the README.
- *CC-BY-4.0* (Parakeet): name NVIDIA, link the licence. *Apache-2.0*, *MIT*: the rest.

**The whole way** (`bench/walk.mjs`): real kernel, PKM's real pages in Chromium, real downloads by clicks, 16 sentences in seven languages in five calls,
Parakeet fetched and chosen during a call, and removed during another. End of speech to the first sound, without the chat model's own time: 1.1 to 1.4 s
with SenseVoice and Supertonic, 1.2 to 2.0 s with Parakeet and Supertonic.

## The model behind a call (0.3.0-beta.5)

`brain.ts` reads `pkm.chat` `models`, `get`, `performance` and `usage`, and writes with `configure` { model, contextWindow }. The page has no setting of
its own: it shows and changes the Chat's.

- **Only the page's own message changes it** (`choose`, on the WebSocket that needs the one-time secret). What is heard goes to the Chat as a message
  and never comes here; there is no capability for agents or plugins.
- **Effort** can be chosen where PKM Chat offers levels for the model (`models[].effort`); with an older one the model's own is shown. It belongs to one
  model: another one begins with its own.
- **How full**: what the last round of the last answer sent to the model, divided by the context in use. An answer with tools has several rounds; their sum
  would say too much.
- **"All this model can"** stays that when the model changes, and a context larger than the new model's becomes its largest. `configure` cannot take
  a size back to "the model's own", so the size is written.
- **"Costs more"** is said only where two prices can be compared: multiplier with multiplier, price with price. A larger context says that a long
  conversation can cost more.
- **Credits** are shown only when the provider reports them. Tokens that nobody counted are PKM Chat's estimate and are called "about".

## Natural voices on a graphics card (0.3.0-beta.6)

"Let the user choose." Two models were good enough and may be offered: **Qwen3-TTS 1.7B** with its own speakers and **VoxCPM2** with voices designed once by
us. Not offered: CosyVoice 3 and LongCat (it is not clear whether the people in their sample recordings agreed), and the 4-bit file of Qwen3 (it did not
stop: 35 s for a sentence of 7 s).

### One program for both, built by us

| | audio.cpp 0.9.9 | speech.cpp 0.20.3 |
| --- | --- | --- |
| speaks | Qwen3-TTS **and** VoxCPM2 | Qwen3-TTS only |
| licence | Apache-2.0 | MIT |
| kept up by | about ten people regularly, a release every one to two weeks | one person |
| ready-made for Linux | needs glibc 2.38 (Ubuntu 24.04) | needs glibc 2.34 (22.04) |
| how one talks to it | an HTTP server, a C library, or one process a sentence | lines on stdin and stdout |
| signed or attested releases | no | no |

audio.cpp, because one program is enough for both. Not its ready-made files: they have no proof of where they come from, the Linux ones do not start on many
servers, the server would open a port without a password, and it brings some 200 models. `native/` builds **`pkm-natural`** instead: the two models, Vulkan,
and 200 lines of our own that take messages on stdin. 45 MB, 14 MB to download, for Linux (glibc 2.28) and Windows.

**How far it can be trusted.** The source is one commit of audio.cpp (488cdc6). We did not read all of it. The finished programs import no
function for the network (checked in both files). Compiler (Zig 0.17.1), container and Ubuntu packages are fixed by checksum or date. Two builds in different folders gave the same
bytes, so anybody can check the files in `binaries/`. What remains is trust in audio.cpp's source itself and in the files of the models: GGUF is data,
but a flaw in reading it would be a way in. So the program runs where it can do little: see below. The weights are the 8-bit files that the audio.cpp
project publishes, fixed by revision, size and SHA-256; Qwen and OpenBMB publish no GGUF themselves.

**Vulkan, not CUDA.** Vulkan comes with every graphics driver, for NVIDIA, AMD and Intel. CUDA would be a third faster here (0.15 against 0.21 of the length of
the sound) but brings 600 to 790 MB. The program opens the driver at run time: a computer without one gives an empty list. The driver compiles small
programs for the card, about 10 s the first time; `loader.cpp` keeps the result in one file of 1.4 MB, whatever the driver does by itself.

### In PKM's sandbox

PKM's kernel already has what is needed (since 5.1.24): the right to use the graphics card, given only by the user's click, and only to processes that the
kernel itself starts for the plugin (`pkm.process`), never to the plugin. **No change of PKM is needed**, on kernel 0.3 and 0.4. On Linux such a process sees the
plugin's own data, the system's libraries and the card's devices, and it has no network. `pkm.process` is a privilege, so this update asks for it once.
The click on *Get it* is the click for the card. On Windows the process is in an AppContainer like all of PKM's; the kernel hides no card there.

### When it is offered, and when it steps back

- **Before the download**: NVIDIA's own tool says what is free and how busy the card is. A card needs the memory of the model and 0.4 GB more, and less than 40 %
  of work by others. If not: one sentence, no download. For other cards the small program is fetched first (14 MB) and looks itself; the large file
  comes only after that. AMD's and Intel's cards do not tell how busy they are.
- **After the download** it speaks two sentences. Slower than 0.85 of real time: it is not chosen.
- **While it speaks**, the first sound leaves when 0.24 s of it are there: by then its speed is known. If it is too slow, does not come within 1.7 s, or stops,
  the voice from before says the sentence, or its rest from the comma before. After a failure it is left alone for a minute. In a call and in Settings that is said once.
- **It leaves the card** 15 s after the call; in a call it looks every 10 s at most and leaves when somebody else works on the card.
- Without another voice on the computer, Matcha is fetched with it, so there is always one that can take over.

**Running away.** A sentence may last 1.9 times as long as expected from its text, and 1.2 s more. Longer, or two seconds of silence: it is stopped. An
announcement that ran away is made once more with another seed before anybody hears it. In 1,000 sentences
(400 different ones in ten languages, 20 by ten persons, three times) nothing ran away; the slowest, by Ryan, took 1.9 times what is expected.

**What the text needs.** Both models read digits, dates and abbreviations themselves, so nothing of Matcha's rules is used, only "800 000" is joined. VoxCPM2
takes brackets at the beginning as a wish how to speak: they become commas. The speed of Settings is made by us (WSOLA, the pitch stays). Loudness goes through the
same leveler.

### Measured

NVIDIA RTX A6000, driver 580, Vulkan, on a shared server. The first 20 sentences of each FLEURS test set, written down by the recognizers used above
(SenseVoice for zh, ja, ko; Parakeet for the rest), whose own mistakes are in the numbers.

| errors | Qwen3-TTS (Serena) | VoxCPM2 (Lin) | the voices without a card |
| --- | --- | --- | --- |
| zh / en | 2.4 / 4.3 % | 2.7 / 2.5 % | Matcha 6.4 / 7.3 % |
| ja / ko | 5.0 / 4.1 % | 6.2 / 9.5 % | Supertonic 4.6 / 4.2 % |
| fr / es / de | 6.1 / 1.9 / 5.3 % | 4.4 / 0.8 / 4.0 % | Supertonic 7.3 / 2.5 / 5.1 % |
| it / pt / ru | 2.7 / 5.1 / 5.9 % | 2.9 / 2.6 / 7.5 % | Supertonic 3.3 / 3.7 / 8.0 % |

| | Qwen3-TTS | VoxCPM2 |
| --- | --- | --- |
| time to make, against its length | 0.21 | 0.38 |
| first sound, sentences one after another, p50 / p90 | 179 / 183 ms | 444 / 448 ms |
| the same after 7 s of rest | 411 / 503 ms | 654 / 742 ms |
| memory of the card while speaking | 2.4 GB | 2.9 GB, 3.5 GB with long sentences |
| awake after a rest / for the first time ever | 4 s / 12 to 17 s | 5 s / 13 to 17 s |
| memory of the card 1 s after the end | none | none |

A card with nothing to do for two or three seconds slows down. So while somebody talks in a call, and for ten seconds after, it gets a task of 40 ms every 1.3 s.

**A whole call** (`VOICE=qwen3-tts bench/call.mjs`): real kernel in its sandbox, the weights fetched through PKM by a click (85 s), 12 recorded sentences, a scripted
chat model that answers at once. Our program was put there by hand, because it is not published yet.

| ms, p50 / p90 | Matcha (measured for 0.2) | Qwen3-TTS | VoxCPM2 |
| --- | --- | --- | --- |
| voice, first sentence | 128 / 151 | 413 / 478 | 441 / 569 |
| **end of speech → first sound** | **878 / 917** | **1164 / 1264** | **1223 / 1384** |

So a natural voice begins about 0.3 s later than Matcha. When the machine was very busy (load over 70 on 48 threads), a few sentences went to the other voice.

**Not known:** how they sound to a person; other cards; Windows. Under Wine 10 the Windows program ran on this card, with a Chinese folder name (that found a real
mistake: it hung there). Whether an AppContainer lets it reach Vulkan and NVIDIA's tool can only be tried on a Windows PC. If not, PKM says that there is no card.

## Persons: a fixed list (0.3.0-beta.6)

In a conversation with several agents each needs a voice of its own, and it must stay the same. So `speakers.ts` is **a fixed list with fixed ids**: a preset of a model,
a recording in `assets/`, or fixed numbers of a filter. No descriptions, no random choice at run time, one seed. The recordings for VoxCPM2 were made
once with its own voice design (`bench/natural.mjs design`; no real person is behind them), chosen among four of each description.

| | without a graphics card | with one |
| --- | --- | --- |
| Chinese and English | Matcha: Mei, Lan, Bo, Xi | Qwen3: Serena, Vivian, Uncle Fu, Ryan, Aiden · VoxCPM2: Lin, Hua, Chen, Yu, Qin |
| other languages, no Chinese | Supertonic's own: Ada, Eva, Leo, Max | the same ten |

**Four persons out of one voice.** Matcha has one. `timbre.ts` makes the others: pitch (single periods laid closer or further apart, TD-PSOLA) and formants (the size of the
speaker) change separately, then a little more or less of the low tones. Own code, no download.

| | pitch | formants | errors zh / en / mixed | quality, guessed (DNSMOS) |
| --- | --- | --- | --- | --- |
| Mei, Matcha as it is | 1 | 1 | 4.6 / 14 / 11 % | 3.5 |
| Lan | 0.68 | 0.94 | 4.6 / 12 / 14 % | 3.3 |
| Bo | 0.48 | 0.84 | 7.5 / 16 / 11 % | 3.5 |
| Xi | 1.05 | 1.16 | 5.2 / 13 / 12 % | 3.2 |
| Kokoro v1.1-zh, four speakers | | | 6.4 / 11 / 20 % | 3.5 to 4.0 |

28 sentences, SenseVoice. Matcha varies from run to run by 2 to 3 points. The filter takes 12 to 15 ms for each second of sound. Further away (formants 0.80)
Chinese gets 10 to 11 % errors.

**Why not Kokoro.** Its speakers are really different persons and the guess about quality is higher. But a sentence takes 1.3 s instead of 0.2 s, on 4 threads of a fast server,
mixed sentences have twice the errors, and it needs 385 MB and twice the memory. For a conversation that is too slow on a normal PC.

**How different, how constant.** Cosine of speaker embeddings (3D-Speaker CAM++, zh and en), 1 is the same. For each person 20 sentences, Chinese, English and mixed, after each of
three starts:

| | the same person | another person |
| --- | --- | --- |
| Matcha's four | 0.78 to 0.81 | 0.24 to 0.49 |
| Supertonic's four | 0.78 to 0.86 | 0.11 to 0.26 |
| Qwen3's five | 0.59 to 0.72 | 0.13 to 0.38 |
| VoxCPM2's five | 0.63 to 0.74 | 0.03 to 0.34 |

Every one of the 936 sentences is nearest to its own person, so nobody was dropped. With a graphics card the three starts gave the same bytes for all 200 sentences.
Another card may round differently; the recording and the seed stay. Matcha and Qwen3 vary most between Chinese and English. Closest are Mei and Lan (0.48), and Lan and Bo (0.49).

The computer's own voices are in the list too (Windows tells whether they are male or female). While the card is not free, each natural person has a fixed
stand-in among Matcha's. If Matcha is not there, a voice of the computer takes over, and then two persons can sound alike.

## Loudness, both ways (0.3.0-beta.2)

**PKM's voices.** "Too loud" was the first thing the user said. Every sound is brought to -20 LUFS where the voice makes it (`level.ts`), so
loudspeaker, PKM window, call page and `pkm.speech` all have it; the volume of Settings (60 % at first, -4.4 dB) comes after. Loudness is measured
as in ITU-R BS.1770. A voice is judged by its last ten seconds together, not by each sentence: a short "Yes." alone would be pulled up or down. A
limiter with a ceiling of -1.5 dB turns peaks down instead of cutting them. It takes 13 ms for 5 s of sound at 44.1 kHz.

| Sentences over a second, LUFS (pyloudnorm) | before | after |
| --- | --- | --- |
| Matcha, zh and en | -16.0 to -18.5 | -19.8 to -20.8 |
| Supertonic, en ja ko fr de es | -24.4 to -26.5 | -19.2 to -20.6 |
| from the loudest to the quietest | 10.5 dB | 1.6 dB |

Single words are within about 2 dB. The highest peak was -2.0 dBFS. Not measured: the voices of Windows and macOS (levelled by the same code), and
the voices a browser speaks itself when a server has no voice: PKM never gets their sound, only the volume reaches them.

Who had 100 % stored gets 60 %: until then that was the default, and nobody can tell a chosen 100 % from an untouched one. Later choices stay.

**The user's microphone.** 25 Chinese and 25 English clips (FLEURS) turned to a level, with the hiss of a microphone at -75 dBFS, X-ASR, errors:

| Level of speech, dBFS | zh | en | with a gain to -20: zh | en |
| --- | --- | --- | --- | --- |
| -3 (squashed) to -30 | 10.6 to 10.8 % | 8.7 to 9.3 % | 10.5 to 10.6 % | 8.9 to 9.5 % |
| -40 | 10.9 % | 9.3 % | 10.8 % | 9.1 % |
| -50 | 10.6 % | 13.0 % | 10.9 % | 9.7 % |
| -60 | 12.2 % | 17.8 % | 11.2 % | 15.4 % |
| -50, hiss at -60 | 12.3 % | 20.6 % | 12.8 % | 16.4 % |

Level matters only below about -50. There a gain helps, but Chromium's own automatic gain is there first: speech at -50 comes out of it at -23,
at -60 at -37. So PKM adds **no gain of its own**. The word is "too quiet" below -45 (after the browser's gain), "too loud" only above -8 with
full peaks: a normal voice at -20 has full peaks too, because the browser lifts them. A word is shown only while somebody talks: speech must stand
out from the room by 12 dB. Exact silence for two seconds means a muted or wrong device.

The test keeps the sentence (at most 12 s) in the memory of the page until it was played or the page closes; PKM reads it while it is spoken, as in
a call, and keeps nothing. The page gives the way out for each refusal: the site is blocked, the system blocks the browser, another program has the device, there is none.

**No raw errors.** The call page gets a reason, never a text; Settings and Talk know a sentence for what is known and one for the rest. The exact
error is in the plugin's log and the browser's console. *Get it* reads the size again before it starts, because the page can be older than what is
there (both models share the runtime); it asks only when the size grew by more than 20 MB and a tenth.

## Chinese with English technical words

A first real call: "agent" became "A片", "PKM" became "PPM", "37010" became "3系010". Measured with 60 new sentences full of such words (`bench/ear/sents.py`), each by two of nine
voices, one clean, one 1.2 times as fast, in a room, with people and a fan 12 dB below; and 120 recordings of people (40 mixed, 40 Chinese, 40 English). Errors in %; a character,
an English word or a number each count once; "terms" are the 131 technical words, 81 of them known to PKM.

| | clean: words, terms | noise: words, terms | people: mixed, zh, en | per sentence | memory | licence |
| --- | --- | --- | --- | --- | --- | --- |
| SenseVoice (what he had) | 13.6, 40.5 | 19.4, 55.7 | 17.8, 4.5, 5.5 | 0.17 s, processor | 0.4 GB | FunASR 1.1 |
| X-ASR (PKM's default) | 8.0, 16.8 | 13.0, 34.4 | 11.9, 4.4, 5.3 | 0.13 s, processor | 0.5 GB | Apache-2.0 |
| the same with hot words | 7.4, 16.0 | 12.2, 30.5 | 12.3, 4.5, 5.2 | 0.17 s | 0.5 GB | |
| FireRedASR2 AED | 9.1, 26.0 | 15.0, 38.2 | 12.6, 3.8, 6.1 | 2.0 s, processor | 1.8 GB | Apache-2.0 |
| Fun-ASR-Nano | 8.0, 16.8 | 13.7, 35.9 | 15.2, 3.1, 3.7 | 0.17 s | 1.5 GB card | Apache-2.0 |
| Whisper large-v3-turbo, with the words as prompt | 7.9, 17.6 | 28.0, 30.5 | 13.7, 4.8, 3.0 | 0.11 s | 2.1 GB card | MIT |
| Cohere Transcribe 2.0 (takes no words) | 7.4, 15.3 | 10.2, 26.0 | 10.0, 3.2, 2.5 | 0.07 s | 2.4 GB card | Apache-2.0 |
| Qwen3-ASR 0.6B, told the words as a list | 5.9, 9.2 | 23.8, 33.6 | 15.4, 3.5, 3.9 | 0.16 s | 1.9 GB card | Apache-2.0 |
| Qwen3-ASR 1.7B | 6.5, 9.2 | 10.5, 23.7 | 11.9, 2.7, 2.4 | 0.21 s | 3.1 GB card | Apache-2.0 |
| the same, told the words as a sentence | 3.6, 5.3 | 6.3, 14.5 | 11.8, 3.0, 3.0 | 0.25 s | 3.3 GB card | |
| **PKM with it, through the kernel, with the rules below** | **2.9, 3.8** | **5.4, 14.5** | 11.8, 2.9, 2.5 | none after the pause | | |

Not measured: FireRedAudio and Ming 3.0 Audio (14 GB), dots.scribe-mini (writes meetings with speakers), VibeVoice ASR 1.5B (32 % wrong this way), Confucius4-R2T2 (its licence has conditions).
The voices are synthetic, and some words are said wrongly by them: every recognizer has the same clips, but the numbers of a person will differ.

- **Two together.** The light recognizer finds the pauses and shows the words. The finished sentence goes to the card early in the pause (after 220 ms), so its text is there when the
  pause is long enough. It has 1.5 s; then, or when the card is busy or gone, the light one's text counts (`src/natural/ear.ts`).
- **The words as a sentence**, not as a list: from a bare list the model once wrote the whole list instead of what was said. That is also noticed, and read again without.
- **Told that it is Chinese** when the light one heard Chinese: else it sometimes translated a sentence with many English words.
- **A yes** counts only when both read the same: 78 of 85 short answers, 79 with X-ASR alone.
- **Rules after every recognizer**: `core/digits.ts` (numbers), `core/terms.ts` (known words). A word is changed only to a known one and only where what stands there is no
  word (`neighbours.ts` has the real words that look alike) or is in a short list of what was really heard.
- The program warms up with a recorded sentence: with silence the card's driver translated only a part, and the first thing he said waited four seconds.

### A yes is one syllable

His "发送" was heard as "Psome.". While PKM waits for a yes or a no, the better ear is told the short answers instead of the usual words, and that he speaks Chinese; there is no clean-up. A yes
counts as sure when the light recognizer read one too, or the better ear reads it twice (told the answers, and in the usual way). Else PKM gets `sure: false` and the two best readings
(`core/answers.ts`). 84 short answers, each by two of seven synthetic voices, clean, with noise (8 dB) and fast: 300 yes, 204 no; 84 other short remarks; 150 pieces of people's speech.

| | yes: counts | asked again | lost | no: stops | taken for a yes that was none |
| --- | --- | --- | --- | --- | --- |
| beta.7, X-ASR with it | 210 | 50 | 40 | 173 | 2 |
| **beta.8, X-ASR with it** | **252** | 42 | 6 | 190 | 0 |
| beta.7, SenseVoice with it | 184 | 68 | 48 | 169 | 2 |
| **beta.8, SenseVoice with it** | **248** | 48 | 4 | 194 | 0 |

Told only a few examples, the model heard a yes in 27 of the 150 pieces; told the question too, it wrote the question down when there was only noise.

### Names of the page beside a recording

He says "Jobs" while he shows a job in Real Browser, and "jokes" was written. What he can mean stands on the page (`core/named.ts`):

1. The sentence is read again by the same model, told the names of the page (hot words, a strength of 1 per piece). A name is taken over only where this reading has it and the first one has something that sounds like it.
2. What he pressed within ten seconds counts without a second reading; everyday words stay then ("let me look" beside *Logs*), and so does "job" beside *Jobs*.

What was heard well stays: another name of the page, a part of a name ("pull request" beside *New pull request*), and the same word in singular or plural, also inside a name: "poll request" becomes "Pull request" where the page has
*Pull requests*. 昨夜 and 作业 are one sound: only what he presses can tell them apart.

Measured with 54 sentences (Chinese, English, mixed; 20 of them without a name or with a near word such as "joke", "knots", 昨夜), each by four synthetic voices, 18 to 24 names on a page. The first rules were made with 98 others; the
rule of the preceding paragraph and the limit of likeness came after these 54 had been seen, so the numbers of both are given.

| | 54 sentences: clean, noise 10 dB below | the 98 others: clean, noise |
| --- | --- | --- |
| names right as heard | 117 of 144, 96 | 229 of 292, 199 |
| with 1 | 125, 103 | 250, 222 |
| with 1 and 2 | 128, 107 | 260, 233 |
| changes, wrong ones among them | 10: 0, 9: 0 | 23: 0, 23: 0 |
| 2, when he pressed something he did not name: wrong | 16 of 4812, 16 | 28 of 8472, 24 |

Singular for plural counts as not right in the first rows, and not as a wrong change. A second reading alone found more, but wrote names nobody said when the strength was 2 or more. How sure the model was of a word did not tell the wrong
ones from the right ones. Not solved: what neither reading comes near ("keywords" for *Key vaults*, "ripples" for *Repos*), and names written apart ("hand over").

X-ASR needs its list of word pieces for that; it is made once from its own `tokens.txt`, beside it. A second recognizer is loaded meanwhile: about 500 MB, and a few seconds before the first sentence. It ends with the engine.

### A small language model puts it right

As VS Code's dictation does: live words first, then a small model cleans the text, and the raw text counts when it is late or odd. There a model in the cloud does it; here nothing said leaves
the computer, so it is a local model or none. Errors in %, clean / with noise, terms in brackets; each after the rules above:

| | before | Qwen3.5 2B | MiniCPM5 2B | Qwen3.5 4B | **Gemma 4 E4B** |
| --- | --- | --- | --- | --- | --- |
| after Qwen3-ASR | 3.4 (5.3) / 5.4 (14.5) | 3.4 (5.3) / 5.4 (14.5) | 3.5 (5.3) / 5.9 (16.0) | 2.9 (3.8) / 5.1 (13.0) | 2.8 (3.8) / 4.8 (13.7) |
| after X-ASR | 7.1 (16.8) / 11.3 (34.4) | 6.9 (16.0) / 10.9 (32.1) | 6.4 (13.0) / 10.4 (29.0) | 6.2 (12.2) / 9.9 (26.0) | 5.2 (8.4) / 9.8 (26.7) |
| per sentence, card memory | | 0.10 s, 2.1 GB | 0.09 s, 2.5 GB | 0.24 s, 4.6 GB | 0.15 s, 3.0 GB |

With the 4.2 GB file, and only words that sound alike, on what PKM itself heard: **2.9 (3.8) / 5.4 (14.5) before, 2.5 (3.1) / 5.1 (13.7) after**. Plain Chinese of people: 2.9 before and after.
On the processor alone (8 threads) Gemma takes 1.5 to 1.8 s a sentence, a 2B model 0.9 s and helps little: without a card there is no clean-up, only the rules.

- **The model proposes, `core/cleanup.ts` decides**, change by change. Without that it wrote "潮湿" for "终年", "issue" for "Work Item" and dropped "那个" in "那个 agent".
- **Sounds alike** (`core/sound.ts`): pinyin and English reduced to consonants in groups. "偷坑" may become "token", "D套" not "Docker".
- A change of the words makes a yes unsure; a sentence of one or two words is not touched.

### With the graphics card of his other computer

His PC has no strong card, his Linux server has two. `src/far/`: `lend.ts` on the computer with the card, `far.ts` on the one he talks at, `seal.ts` between them.

- **The way**: Portal's `plugin.call` to the own tool `voice_far`, which only runs on computers marked Mine on both sides. Portal can hand messages through a third computer, so all of
  it is sealed (X25519, HKDF, AES-256-GCM). The key of the other computer is kept at his click; with another key nothing is sent until he clicks again. What that cannot see:
  somebody who already sat in the middle at the first click.
- **What goes there**: the finished sentence as 4-bit sound (a quarter of the size), how the light recognizer read it, the words PKM knows here and his wishes. Back come the
  text, or the natural voice piece by piece.
- **What stays here**: the pauses, the live words, the rules, and a voice. No answer in time (1.5 s in a call, 3 s in dictation): the sentence counts as it was read here, and the next
  ones do not ask. While he talks it is tried again every 5 s. A voice that breaks off is finished by the one here, from the clause where it stopped.

Two real kernels with Portal between them, both on this server, a line in between that delays every byte (`bench/far.mjs`, 288 clips; the 0 ms row 36):

| round trip | added per sentence, p50 / p90 | errors, clean (terms) / with noise (terms) |
| --- | --- | --- |
| on the computer itself | | 2.5 (3.1) / 5.1 (13.7) |
| 0 ms | 66 / 416 ms | |
| 20 ms | 45 / 93 ms | 2.9 (3.1) / 5.0 (13.7) |
| 50 ms | 65 / 87 ms | 2.9 (3.1) / 5.0 (13.7) |
| 100 ms | 113 / 153 ms | |

Cut without a word: the first sentence waited 3.2 s (dictation), the next ones 0.2 s, and all four were there. The delay of the natural voice over the line was not measured.

### Could the manager's model be local too?

Asked with PKM's own 30 spoken instructions (`framework/bench/chat-tasks/manager-says.mjs`), llama.cpp with Vulkan on an RTX A6000, without thinking, through `pkm.model-openai`:

| | right, of 30 | passed on something wrong | first word p50 / p90 | whole answer p50 / p90 | card memory | licence |
| --- | --- | --- | --- | --- | --- | --- |
| **Qwen4-35B-A3B**, 4 bit | **21** | 0 | 0.5 / 0.8 s | 2.6 / 6.3 s | 22.7 GB | Apache-2.0 |
| Qwen3.8-27B, 4 bit | 19 | 1 | 1.2 / 1.7 s | 5.9 / 11.8 s | 18.2 GB | Apache-2.0 |
| Gemma 4 26B-A4B, 4 bit | 18 | 0 | 0.7 / 1.0 s | 2.1 / 4.2 s | 14.9 GB | Apache-2.0 |
| Gemma 4 E4B, 4 bit | 12 | 0 | 0.1 / 1.1 s | 0.5 / 1.4 s | 3.4 GB | Apache-2.0 |

Most misses were an English name for a Chat with a Chinese title ("the upload" for 三月上传): the model asked back instead of finding it. 

**Later, with PKM 5.1.51's rules for the manager** (`manager-call.mjs`, 16 cases of a call that once went wrong; Copilot's small models get 14 to 16), Qwen4-35B-A3B:

| | right, of 16 | what was wrong | first word p50 / p90 |
| --- | --- | --- | --- |
| as it comes | 9 | four times it said "Send it?" or "I passed it on" and had called nothing | 1.4 / 2.0 s |
| always the likeliest word | 13 | the same once, tool syntax once, once a wrong number | 1.1 / 2.2 s |
| and every step has to be a tool call | 14, 15 | once a wrong number (47011 became 49011) | 1.4 to 1.7 / 2.8 to 4.0 s |
| and PKM Chat refuses a changed number | 15 | "How far is my tax return?" not looked up | 1.2 / 7.3 s |
| the same, up to 400 tokens of thinking first | 15 | a new task not started | 2.2 / 3.8 s |
| **the plugin itself, through the kernel** | **14, 15** | a new task offered instead of the session that fits | 1.9 / 3.7 s |

The other 30 instructions, which nothing was tuned on: 21 before, **23** with the plugin. Of the 7 misses one was plainly wrong (words not meant for PKM offered as a message), two left out the
second of two messages, one was a translated word, three asked back or could not stop a Chat. Nothing is ever sent without his yes. So it is offered, not recommended.

- **The next step is always one of the tools** (`src/think/form.ts`): a grammar made of their schemas; what is only said is a tool (`answer`) too, and is spoken while it is written.
- What others wrote (titles, results) is given to the model as plain text: it can hold no sign for it.
- `pkm-writer` keeps the state after the instructions, so that a turn reads about 1,000 new tokens instead of 2,800 (0.7 s instead of 1.8 s).
- It is one of PKM's models (`pkm.model`), marked as on this computer. Nobody takes over when it cannot.

## The call with the manager

*Since 0.4.0-beta.4 the user knows it only as PKM (Chinese: PKM 管家); "manager" is the word of the code.*

PKM's Manager (PKM Chat, `docs/manager.md`) is who he talks to. It is a Chat, so the call stays as it is; `src/manager.ts`, `src/core/readback.ts` and
`ui/call-ask.js` add what only it does. With a PKM without a manager nothing changes.

**Where Talk is.** PKM's shell hides the page Talk when `call.manager` answers `there: true`: then the Manager's row has the button. PKM 5.1.45 hides it wherever
there is a microphone, also without a Manager. There Settings › Voice shows the same card (`ui/talk-card.js`). It asks the shell, not the version number.

- **One message.** With PKM 5.1.50 (`config.get` › `spokenJoins`) a plain sentence or a question goes as soon as the ear takes it as ended (0.7 to 1.1 s), a
  short beginning ("Well.") after 1.8 s, an unfinished one ("and", a comma) after 3 s (`goesAfter`). What he adds stops the answer, and PKM Chat reads both
  together. Before, and with an older PKM, phrases are joined until 3 s after his last word, with a countdown on the page. "That is all" or a click ends it at once. An answer to a
  question is joined for 1 s: "yes" and then "but row 13" is no yes. A room's 1.5 s to take words back use the same code (`gather`), dictation the same `join`.
- **Read back.** PKM Chat (code, no model) writes the question from what would be sent. It is cut off the answer and said whole, as a sentence of its own. When the
  page has played its last sample, `manager.read` starts his 20 s. What he says then goes to `manager.answer`, which compares it with a fixed list.
- **Not PKM's own voice.** While PKM speaks and 0.5 s after, a sound 12 dB quieter than he usually is does not count as his (`core/echo-gate.ts`). "Send it" is also
  what PKM says: from him it counts only when PKM had been silent for 0.7 s. The browser cancels echo besides.
- **In between.** Results of tasks (`pkm.chat.reply.end`), reports on what he passed on (`chat.manager.say` with `report`, PKM 5.1.51) and failures (`chat.manager.say`) wait until nobody talks and no question is open; failures come first.

**Measured** (`bench/manager.mjs`): real kernel, PKM Chat, recognizer, voice and page; a scripted model; his voice is another synthetic one, and once two human
recordings. Nine steps: no, yes-but, silence, a click, a failure, a new task and its result, how things stand, pauses of 1.5 s.

| | Steps right | |
| --- | --- | --- |
| kernel 0.4, two runs · 0.3, two runs | 8, 8 · 8, 9 of 9 | first sound 2 s after his yes (1 s waits for a "but"), 3.0 s after his last word |
| PKM's voice in the microphone, 20 dB quieter, nothing cancels it | 9 of 9 | without the gate 3 of 9: PKM answered itself, but never sent anything |

The three misses were the recognizer's, with the synthetic voice: "发送" read as nothing, "发送" read rightly but doubted (both are read twice since), and "Tell the
upload" heard as "The upload". Each time nothing was sent.

**How certain a yes must be** (`bench/sure.mjs`; the certainty of the least certain word, X-ASR). "Yes" and "no" in 69 forms by four voices, and 5,760 pieces
(0.3 to 1.5 s) of 480 recorded sentences of people in twelve languages:

| at least | 0 | 0.3 | **0.5** | 0.7 | 0.9 |
| --- | --- | --- | --- | --- | --- |
| clean yes that counts, of 144 | 133 | 133 | **130** | 75 | 35 |
| noise 5 dB below him, of 144 | 107 | 105 | **96** | 52 | 24 |
| other people's talk taken for a yes, of 5,760 | 39 | 32 | **17** | 10 | 5 |

No "no" was taken for a yes, in any noise (660 tries). What was missed was misheard ("发吧" as "爸爸"), not doubted. Certainty changes with the silence
around a short word, so a doubtful answer is read twice, with other silence around it, and the higher one counts only if both readings are the same: still 17 of
5,760. The yes rows above are from one reading. A recognizer that tells no certainty is taken as not sure. Nemotron tells one for each word piece; its yes was not measured.

**Without a page** (not built). Dictation's sound source could carry the call in VS Code. Missing: a call that lives in PKM's shell instead of the page (sound in pieces up,
PKM's voice and messages down), a small bar with the countdown, the pending message and Hang up, an end when the window goes, and tests in the browser and real
VS Code. The echo gate is ready for it: nothing cancels echo there. Size: L, about as much as dictation was.

## Dictation: where the sound comes from

He clicks the microphone in an input and it listens at once: no page, no dialog. Lines are of VS Code 1.143.0, commit `2d0b7506`.

**a) A view in VS Code cannot have the microphone.** Tried in the real 1.90.0 and 1.143.0, with a fake device and automatic consent, also in a
remote window: `NotAllowedError` in the webview, `SecurityError` in a sandboxed frame inside it with `allow="microphone *"`. Three links are missing, each enough:

| Link | Where |
| --- | --- |
| the main process refuses `media` to every webview; only VS Code's own window has it | `src/vs/code/electron-main/app.ts` 261-299 |
| the outer frame's `allow` has no microphone | `src/vs/workbench/contrib/webview/browser/webviewElement.ts` 428-432 |
| the inner frame's neither | `src/vs/workbench/contrib/webview/browser/pre/index.html` 1047-1051 |

**PKM in a browser: it works in the shell page.** PKM's real kernel and shell in Chrome for Testing 153: `getUserMedia` works there after the browser's one
question (answered by the test); the kernel sends no Permissions-Policy. A plugin's view (sandboxed, no `allow`) gets `SecurityError`. That is what we want: the shell has the
microphone, views only ask for it. Needs 127.0.0.1, localhost or HTTPS.

**b) VS Code's own dictation gives nothing away.** It exists (`chat.speechToText`, `localTranscription`, a Nemotron model), but the only API is the *proposed*
`speech.registerSpeechProvider` (`src/vscode-dts/vscode.proposed.speech.d.ts`): it brings speech *to* VS Code, only for extensions named in its
product.json. `workbench.action.chat.toggleSpeechToText` writes into VS Code's Chat and returns nothing (`chatSpeechToTextActions.ts` 176-191);
`workbench.action.editorDictation.start` writes into a text editor. Neither is a documented command. Not used.

**c) A small part of PKM where he sits: yes.** VS Code's guide for remote extensions names exactly this: a companion extension with `extensionKind: ["ui"]`
that has the device and offers commands. `clients/caffeinate-host` is one already. Tried with a real VS Code connected to a real VS Code server of the same
build (both on this Linux machine):

| | |
| --- | --- |
| the extension on the server installs the companion from its own folder with the documented `workbench.extensions.installExtension` | it lands on the *local* side, no dialog, no reload; usable after 1.9 and 4.8 s (machine busy). `extensionManagementService.ts` 327-337 and its electron-browser part, `installVSIXInServer` |
| sound from the companion to the extension on the server, pieces of 30 ms | 1 to 2 ms p50, 5 to 151 ms p95; his network comes on top |
| amount | 32 KB/s, 43 KB/s as base64 |
| stop until the capture process is gone | 28 to 46 ms, once 268 ms |
| from the start to the first sound | 0.8 to 2.0 s with `parec` and the test's sound server; not looked into, 0.03 to 0.16 s with the Windows library below |

*Windows.* A library of 140 KB (Rust, WASAPI, 16 kHz mono from Windows' own converter) is loaded by a child process of `Code.exe` running as Node, which
VS Code allows. Under Wine with a tone as the microphone, 3 runs each, the tone arrived right:

| | open | first sound |
| --- | --- | --- |
| Node 22 for Windows | 16 to 20 ms | 27 to 31 ms |
| the real Windows `Code.exe` 1.143.0 | 58 to 71 ms | 95 to 162 ms |

*Why not a program of our own.* Today desktop programs share one switch in Windows and are not asked. Microsoft announced on 2026-12-17 that in the next
months each will be asked for once, by the name of its signature, and that an unsigned helper is shown as "Unsigned App" and can be blocked by an
administrator as a group. Nothing PKM ships is signed. In `Code.exe` the question should name Visual Studio Code, the program he clicked in; Microsoft writes
that the program making the request counts, for a library inside it **this is concluded, not seen**. PowerShell would work too, but would ask as "Windows
PowerShell" and must compile first. **A refusal is a refusal:** PKM says so with a button to Windows' settings (`ms-settings:privacy-microphone`) and never tries
another way by itself.

*While it is open* Windows shows a microphone in the taskbar. The companion also shows "Listening" in VS Code's status bar.
*Linux:* `parec`, `pw-record` or `arecord`, the first that is there (`parec` tried). *macOS:* VS Code has the text for the question and the entitlement, so a child
process should be asked for as Visual Studio Code. Not tried, nothing built: until then way d.

*Through Portal ("Mine")* it would also work, but PKM and this plugin must run on the PC, be connected, and know at which PC he sits. The companion belongs to
the window he clicked in.

**d) One browser tab that stays: the last resort.** Chrome 153 without a debugger, fake device, another tab in front (`visibilityState: hidden`):
60 s and, after six minutes hidden, 20 s and 10 s more were captured without a gap over 0.36 s, each start and stop sent from outside. So a tab need not be in
front, and later clicks need no new one. The first sound came after 2.3 s (in front too), 0.1 s when started again soon; this machine has no sound card, so
the 2.3 s have to be looked at on a real one. Chrome's Memory Saver may discard a tab that has rested for long; then a click must open it again. Edge was not tried.

### The choice

| Case | Way | First time | Later |
| --- | --- | --- | --- |
| VS Code on Windows, local | PKM's extension opens the microphone itself, the same library | nothing (later Windows' own question) | one click |
| **VS Code on Windows, PKM on a server by Remote-SSH** | companion on the PC, sound through VS Code's connection to the recognizer on the server | one click on "Get it" in the input, then it listens | one click |
| PKM in a browser | the shell page | the browser's question | one click |
| the companion is forbidden (`extensions.allowed`), macOS for now | the tab of d | one click, the browser's question | one click while the tab is there |

### How it is built

```
 input of a view ◀─words─ shell (ui-shell/speech.js) ◀─sound─ host: this window, or the companion on the PC
 PKM.dictation   ─click─▶        │  ▲                          browser: this page (speech-browser.js)
                          dictate.push / words
                                 ▼  │
                          pkm.voice: Dictation ─▶ the recognizer's process
```

- **Two extensions, not one with two kinds.** VS Code picks one place for an extension in a window: `pickExtensionHostKind` returns a single one
  (`src/vs/workbench/services/extensions/electron-browser/nativeExtensionService.ts` 709-746). Both sides are needed at once. The code that records is
  one file for both.
- **Who can open it** is in `clients/microphone-host/README.md` of the PKM repository. In short: the window in front and just used, as VS Code on
  the PC says; a token of the click that counts once; the user's yes for each server. Limit: PKM's extension on the server is trusted.
- **Nothing is published.** The words are in the answers to `dictate.push`, so no other plugin hears of them. One request at a time keeps the order.
- **No word is lost**: sound is kept from the click on while the model loads, and new sound waits while a sentence is being finished. Before, a
  slow recognizer mixed two sentences and one disappeared; that could happen in a call too.
- **Gain.** A microphone opened without a browser has no automatic gain. `core/gain.ts` follows the voice, at most 30 dB. Characters that differ from
  the text at -30 dBFS (12 clips, hiss at -75, X-ASR): at -50 1.1 % without and 0.5 % with it, at -60 5.0 and 1.5 %. At -30 it changes 1.2 %.
- **The language** reaches SenseVoice in 0.1 ms, without loading. With English chosen it reads Chinese badly: it follows the user, not a guess.
- One source for the call too: 16 kHz, 16 bit, mono, with start, stop and level. Open there: PKM's own voice in the microphone. The browser removes
  it; Windows does for "communications" where the device can. Else hands-free needs headphones.
- **Hands-free joins phrases** with the Manager (above). In a call with a Chat or a room a pause still ends the sentence.

**Tried in a real VS Code 1.143 connected to its real server, on one very busy Linux machine**, with the real recognizer (PKM:
`framework/tests/real-vscode/microphone.mjs`): from "Get it" to the question 1.3 to 5.9 s, a later click listens after about 1 s, a broken connection closes
the microphone after 4.4 s. Capture on Windows: the shipped files in the real `Code.exe` under Wine, first sound 0.8 to 1.2 s after the start (once
1.9 s), with the start of the process.

### Only his PC can show

- the time to open his real microphone (a Bluetooth headset can take a second or more) and the way of the sound over his SSH connection;
- what Windows shows in the taskbar and asks, and under which name; the exact error when the microphone is switched off;
- whether his company's rules allow the companion and the library (they are not signed);
- whether Windows removes PKM's own voice from the microphone.

## Open

- Whether the processes of PKM's Windows sandbox may play sound and ask PowerShell for the voice. If not, the page says so and a window speaks.
- How the voices sound to a person.
- Microphone in use: read from Windows' own list of programs that use it. macOS and Linux do not tell; the page says that.
- A PC with PKM that speaks by itself and a server that speaks through a window could talk at the same time. With Portal there is one line.
- How much of PKM's own voice comes back through a loudspeaker without headphones on real computers, and whether 220 ms is right then.
- The member of a room answers with a message for others, so by PKM's rules each answer waits for a click until the user allows it for good.

## Step 3: a secretary

*2026-12-29: it became PKM's Manager, see "The call with the manager". What is still open below: the morning report, and the tools for Teams.*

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
- PKM's own sentences in ja, ko, fr, es, de, it, pt and ru: to be read by people who speak them.
