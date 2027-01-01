# Voice (`pkm.voice`, Preview)

**Talk** with PKM itself, a Chat or a room, as on the phone. **Dictate**: click the microphone, and your words appear in the input.

PKM speaks and listens **only in a call**. By itself it says nothing: what needs you or is finished stays on the screen (Needs You, the dot, the notification). Outside of a call
it listens only while you have clicked a microphone, and reads a text only when you click its loudspeaker. Otherwise no model of it runs.

There is no cloud: speaking and listening run on your own machines and cost nothing. You always see that the microphone is open.

## Set up

1. Install **Voice** (Settings › Plugins).
2. Settings › Voice: get a model that understands you. Windows and macOS have voices of their own; elsewhere get one, too.
3. In PKM Chat, click the phone beside the microphone and speak.

## Languages

Settings › Voice has two short lists, **What PKM speaks** and **What PKM understands**. They show what you have; **More voices** and **More
languages** open the rest. **Get it** shows the size and uses the model at once. How loud and how fast PKM speaks is under **More settings**.

| Speaks | Download | |
| --- | --- | --- |
| the languages of your computer's own voices (Windows, macOS) | none | more languages: add a voice in the system's settings |
| Chinese, English, both in one sentence | 137 MB | Matcha |
| Japanese, Korean, French, Spanish, German, English, Italian, Portuguese, Russian and 22 more; **no Chinese** | 145 MB | Supertonic 3; it has [rules for its use](https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE) |
| Chinese, English, Japanese, Korean, French, German, Spanish, Italian, Portuguese, Russian: **natural voices** | 2.8 to 3 GB | Qwen3-TTS or VoxCPM2. Need a graphics card with 3 or 5 GB of free memory; VoxCPM2 has [rules for its use](https://huggingface.co/openbmb/VoxCPM2) |

**Who speaks.** Each of these has a few persons (Mei, Lan, Bo and Xi for Chinese and English); press the play button to hear one, and choose. A name always
sounds the same. The persons of Matcha are one voice changed by fixed filters, the others are different voices.

**Natural voices** can be heard before the download. PKM looks at the graphics card first and downloads nothing if it is missing, too small or in use. While
it is busy or too slow, the voice from before speaks. The memory of the card is free again about 15 seconds after the call.

| Understands | Download | Memory in a call |
| --- | --- | --- |
| **Chinese with English technical words: much better** (Qwen3-ASR) | 2.5 GB | 3.3 GB of the graphics card, and one of the next |
| Chinese, English, both in one sentence | 176 MB | 0.6 GB | 
| Japanese, Korean, Cantonese, Chinese, English | 240 MB | 0.5 GB |
| English, French, Spanish, German, Italian, Portuguese, Russian and 18 more languages of Europe | 672 MB | 1.2 GB |
| Arabic, Hindi, Turkish, Vietnamese, Norwegian and 23 more, one model for all | 682 MB | 1.1 GB |

Take the last one for a language the others do not have. For the rest it makes more mistakes than they do, most of all in Chinese and where Chinese
and English mix (numbers in [DESIGN.md](DESIGN.md)).

(The first download of each kind brings 12 to 14 MB more that all share.)

**When your company blocks a download**, the page names a folder. In it, *what belongs here.txt* lists the files with their addresses. Get them from a source your company
allows, put them into that folder and click **Get it** again. PKM takes only files that are exactly the published ones (size and SHA-256); their names do not matter.

- **Speaking**: you can have several. Each sentence goes to a voice that speaks its language: first the one in use, else another one that is there.
  A Chinese sentence with English words stays with one voice. If nobody speaks the language, the page says so and the sentence is only shown.
- **Better at Chinese with English words** needs a graphics card with 4 GB of free memory. It reads each finished sentence again and is told the words PKM knows:
  technical words, and the names of your Chats, their folders and rooms. One of the others shows the words at once, and its text counts when the card is
  busy or too slow. The memory of the card is free again about 15 seconds after the call.
- **Put right what was heard** also needs a graphics card (4 GB free). A small language model takes out "um" and words said twice, and puts misheard words and
  punctuation right. It may only put in words PKM knows and that sound like what was heard, and it cannot change a number. **More settings › How your words are written**
  takes your wishes ("write pkm as PKM"). If it is late, the text stays as it was heard. Both rows together need about 7 GB of the card's memory. No model outside your computer is ever asked.
- **Numbers** you say become digits (ports, versions, counts), and known technical words are put right, with every recognizer.
- **Understanding**: one is used at a time. Changing it works during a call.
- Languages are recognized by script and by frequent words. Two or three words alone can be taken for English.

## Listen and speak with your other computer

This computer has no strong graphics card, but another one of yours has: it can listen and speak for this one.

1. On the computer with the card: get **Better at Chinese with English words** in Settings › Voice, and what else you like of **Put right what was heard** and the natural voices.
2. Both computers are connected in Portal, and each has the other one marked **Mine**.
3. On this computer: Settings › Voice › **Listen and speak with …**. One click; it stays.

- It works in dictation, in calls and in VS Code's own Chat. Where you are heard is said there: "Heard on …".
- This computer still finds the pauses and shows the words at once. When the other one does not answer, the sentence counts as it was heard here and the next ones do not
  wait. It is asked again every few seconds while you speak. So this computer needs a model that listens and a voice, too.
- What you say and what comes back is encrypted from one computer to the other, also when Portal's connection passes a third one. Nothing is kept there.
- **Speak with its voice** can be off: then it only listens. Which voice it is, you choose there.
- On the computer with the card, **More settings › My other computers may use this graphics card** switches it off for all.

## Dictate

Needs a PKM that has the microphone in its inputs (after 5.1.44), and a model of **What PKM understands**.

1. Click the microphone in PKM Chat or in a room (or press Ctrl+Alt+V, on a Mac ⌥⌘V), and speak. The words appear where the cursor is, grey
   until they are final. Pauses do not matter: it stays one text.
2. Click again, or press Enter or Esc, to stop. Correct the text if you like. **Enter** then sends it, as always. Dictation never sends.

- **The moving line** shows how loud you are heard. With several microphones you choose one beside it, also in the middle (PKM after 5.1.51).
- **Auto · 中 · EN**, beside the microphone while it listens: the language you speak. You can change it in the middle; what is written stays. The model for
  Chinese and English understands both in any case: there it only chooses the voice for answers. The model for Japanese, Korean, Cantonese, Chinese and
  English listens for the language you choose, and then understands the others less well.
- **VS Code with PKM on another computer (Remote-SSH)**: the first time, PKM offers a small extension for the VS Code in front of you, PKM
  Microphone. It asks you once for each server. What you say goes over VS Code's connection to PKM there and becomes text.
- **VS Code on this computer** needs nothing more. macOS is not supported in VS Code yet.
- **PKM in a browser**: the browser asks once. It works at localhost and over HTTPS.
- It stops by itself after a minute of silence, when you leave the window or the Chat, and when the connection breaks.
- With the model for many languages (Nemotron) the words come every half second. With the others the sentence is read again while it grows.
- **Test the microphone** in Settings › Voice uses your browser's microphone.

## Talk with PKM

**PKM** itself (in Chinese PKM 管家) is the first row of PKM Chat. Needs a PKM that has it. Click the phone there, or right-click its button at the top: a page opens in your browser, because
only that may use the microphone. Click **Start talking**, then there is nothing more to press.

- **Say everything in one go.** Pauses do not matter: it is one message. It goes three seconds after your last word (you see them count), or at once when
  you say "that is all" or click the button.
- **PKM reads back what it would send**: *To "Upload": "skip row 12". Send it?* Only a clear "yes" or "send it" sends it. "Yes, but …", another topic, words
  it did not hear clearly, or 20 seconds of silence: nothing is sent, and it says so. The page has **Send** and **Do not send** too.
- What cannot be sent is said at once. A result is told between two sentences.
- **Your voice decides nothing else.** To allow, submit, pay, delete or sign in, you click.

### Think on this computer

With a graphics card that has 23 GB of free memory, **Settings › Voice › Think on this computer** fetches a language model (35 GB) that answers in these calls instead of one in
the cloud. What you say, your Chats' names and what PKM looks up for you then stay on the computer. What it passes on goes to that Chat or agent, and to the model it works with.

- It hands your words to the right one a little less often than the models of Copilot, and asks back more. PKM reads back before it sends, as always.
- The first answer after a pause of some minutes takes about 20 seconds: the model has to be loaded. In a call it stays.
- When another program uses the card, PKM says that it cannot think now. No model in the cloud takes over.
- **Stop using it** goes back to the model PKM takes by itself. In PKM Chat the model is in the list as **This computer**, for other Chats too. Its context is small (31k tokens).

## Talk with a Chat or a room

| Your PKM | Where Talk is |
| --- | --- |
| lets you talk with PKM itself (from 5.1.46; there it was called Manager) | only there, the first row of PKM Chat. In other Chats and rooms you dictate |
| 5.1.45 | the card **Talk** in Settings › Voice |
| 5.1.44 and older | the page **Talk**, and the microphone button in a Chat or a room if your PKM has one |

1. **Talk**. Choose a new Chat, a Chat or a room.
2. **Talk** opens a page in your normal browser. VS Code gives no microphone to its own pages. With PKM on a server, VS Code forwards
   the page to your computer.
3. **Start talking.** The browser asks for the microphone once.
4. Hold the button (or the space bar) and talk. Or switch on **Hands-free**: then PKM notices when you have finished.
5. PKM answers aloud, in two or three sentences. The rest is on the screen. Talk over it and it stops at once.

- **To be heard**, PKM needs a speech model: *Get it* in Settings › Voice (176 MB or more, by language). Without it you type and hear the answers. PKM on a
  server also needs a downloaded voice.
- **Test the microphone** (before the call, or in Settings › Voice): choose it, see whether you are loud enough, say one sentence, and read what PKM
  understood. You can play your sentence once; it is not stored. If nothing arrives, the page says what to do. In a call a small bar shows your level.
- **A Chat**: what you say becomes your message in it, marked with a microphone. It uses its tools as always.
- **A room**: what you say is posted as your message. The answer of the member you chose, or whose name you say first, is read aloud.
  Without the button you see for a moment what will be posted, and can take it back.
- **Where it goes.** Your voice stays on your own computers and is not stored. The text goes to one model, the one behind the call; the page names
  it before and during the call. If that model runs on your own computer (an address like `http://127.0.0.1…` in Settings › Models), nothing leaves it.
- **Your spoken yes** only confirms words that PKM passes on for you. What needs your click in a Chat needs it in a call too, and waits in Needs
  You. Spoken words do not use *Allow All*. What you allowed for good before ("do not ask again") stays allowed.
- **Hands-free** is off at first: others in the room are heard too.
- **At the top right** is the model behind the call, its effort (to be chosen with a PKM that offers it) and its context: how much of the conversation it sees. Click to
  change model or context. It counts from the next answer and stays in this Chat; new Chats of a call begin with your last choice. Only your click
  changes it, never a word that is said. In a room each member has its own model, so there you see the member's name.
- Beside it: the length of the call, its tokens, and its Copilot credits when the model reports them. Point at them for the details. Closing the page hangs up after 20 seconds.

## Read aloud

The loudspeaker under a reply in PKM Chat, and the one above a note, paper or skill in Knowledge, reads that text in the window where you clicked. The bar at the bottom pauses and stops it. Code, tables and formulas are named, not
read. Links and markup are left out.

## What you should know

- Sound is never stored. What you dictate is text in the input until you send or delete it; what you say in a call is stored as text, in the Chat or the room. What is read aloud is not stored. Sentences that look like they contain a key or a password are not said.
- Anyone near your loudspeaker hears it.
- Agents and other plugins cannot start a call, open the microphone, make PKM say or read something, or use its voices and its hearing outside of a call without your click.
- The models start with a call, a dictation or a click, and end about 15 seconds after it. In a call the graphics card is looked at every ten seconds at most.
- Settings › Voice › **Remove** deletes a model.
- The call page is served on this computer only (127.0.0.1). Its address works once.

## For developers

`pkm.speech` v1, for any plugin: `synthesize { text, lang?, format?: "wav", voice?, speed? }` → `{ blob, mime, rate, ms, voice }`, `transcribe { blob | base64 }`
(WAV, 16 bit) → `{ text, lang?, ms, tookMs }`, or as a duplex call: 16 kHz mono sound in, lines `{ ev: "start" | "partial" | "final", text? }` out;
`put { text, done, known? }` → `{ text, fixed: [{ was, now }] }` compares a sentence with the names of what the user pressed beside it, by their sound only;
`voices` → `{ voices: [{ id, name, languages, sounds?: { en, "zh-hans" }, kind }] }`, and `status` → `{ ready, languages, local, transcribe, listens }`
(`languages` can be spoken, `listens` can be understood; codes like `fr`).

Where he is heard: `status` also has `listensOn: { at: "here" | "server", name?, lines? }`, and `transcribe` is true only when it works now. When nobody listens yet but another
computer of his would: `offer: { at: "server", id, name, text, lines }`. Show `text` (where his voice goes) with a yes and a no, and after his yes call `listenAt { at: "server", id }`.
Only Real Browser and Desktop Control can, and their `record` capability must answer `listening` with `asked: true` for a few seconds after that click. While it listens there, the
stream of `transcribe` begins with `{ ev: "where", at, name, lines, ms? }` and repeats it at every change: show it beside the microphone. `at: "nowhere"`: that computer is away. If
it stays away, the call fails with `server-gone`. `lines` and `text` are `{ en, "zh-hans" }`.

Before he talks: `warm {}` gets the models ready when he opens a page where he will talk. `try` (duplex, the same sound in) is the test of a microphone, with the very microphone that is
used afterwards. Out come `{ ev: "say", text }` (what he is asked to say), `where`, `{ ev: "level", level }` (0 to 1), `partial`, and at the end `{ ev: "verdict", ok, text, heard?, trouble?, broken? }`:
`broken` is `microphone`, `computer`, `server` or `text`, and `text` says it in one sentence. It ends with his first sentence, or after 15 s. Before a recording, `listening` answers
`asked: true` while the test runs. Whether the microphone may be opened at all is known only to whoever opens it. In both, `{ ev: "preparing", ms }` comes about once a second while the models of the other computer load, then `{ ev: "prepared" }`:
show the seconds, so that he waits. During `transcribe`, `{ ev: "silent", text }` says that not one sound came
in the first six seconds, or that none arrives any more.

Several speakers in one conversation: take ids from `voices` and give one as `voice` with each text. The list is fixed: an id is the same person in every
sentence, after every start and update, on every computer. Changing between persons of one model loads nothing. The answer's `voice` says who really
spoke: another one while the graphics card is busy (each person of a natural voice has a fixed stand-in among Matcha's), or when that person does not
speak the language.

`synthesize` and `transcribe` work only for what the user started: his click behind the call (also a recipe he ran), or a call he is in. Else they fail with `not-asked`: an
agent, a schedule or a plugin by itself gets no sound. One more: live sound from Real Browser while the user records his steps there and has the microphone on (`pkm.realbrowser.record` › `listening` says so). `pkm.voice` is for the user and PKM's windows; its old `announce` says nothing and answers `off`.

**In a Recipe** (PKM 5.1.56 and later): *Write down a recording* (`transcribe_audio`: a WAV file of the PKM folder → text) and *Make a sound file of a text*
(`speak_text`: → a WAV file in `automations/.files/`). The file is never played by itself and no microphone is used. PKM decides before each step, as for every Action: his click
on the Recipe covers it; an agent or a schedule asks him, unless he allowed it. The two methods behind them take calls only from there.

What is downloaded, by whom, and its licence (also in **Details** of each row): sherpa-onnx (Apache-2.0) with ONNX Runtime (MIT); X-ASR zh-en
(Apache-2.0); SenseVoice Small by FunAudioLLM, Alibaba Group (FunASR Model License 1.1); Parakeet TDT 0.6B v3 by NVIDIA (CC-BY-4.0);
Nemotron 3.5 ASR Streaming 0.6B by NVIDIA ([OpenMDW-1.1](https://openmdw.ai/license/1-1/)), converted for sherpa-onnx by csukuangfj;
Qwen4 35B-A3B by Qwen, Alibaba Group (Apache-2.0), converted by Unsloth; Silero VAD (MIT); Matcha-TTS zh-en by dengcunqin and its vocoder (Apache-2.0); the English word list of Kokoro (Apache-2.0); Supertonic 3 by
Supertone (OpenRAIL-M). PKM ships none of these files; they come from their publishers' pages on your click.
Better understanding: Qwen3-ASR 1.7B by Qwen, Alibaba Group (Apache-2.0), as an 8-bit file of the audio.cpp project; it runs in the same program as the natural voices.
Clean-up: Gemma 4 E4B by Google (Apache-2.0), as a 4-bit file made by Unsloth. It runs in `pkm-writer`, which is llama.cpp b13793 (MIT) built by us from source with [native/](native/build.sh).
Natural voices: Qwen3-TTS 1.7B CustomVoice by Qwen, Alibaba Group (Apache-2.0) and VoxCPM2 by OpenBMB (Apache-2.0; no impersonation, fraud or
disinformation, and what it says for others is to be labelled as made by a machine), both as 8-bit files of the audio.cpp project. The program that runs them,
`pkm-natural`, is audio.cpp 0.9.9 (Apache-2.0) built by us from source with [native/](native/build.sh); it lies in this repository under `binaries/`.
`bench/manager.mjs` a call with PKM itself, `bench/sure.mjs` how certain a yes must be, `bench/call.mjs` a call,
`bench/models.mjs` the models, `bench/walk.mjs` the pages, `bench/loudness.mjs` how loud the voices are,
`bench/microphone.mjs` how loud a speaker must be, `bench/natural.mjs` the natural voices, `bench/persons.py` how alike the persons are, `bench/ear/` how well technical words are understood.
[DESIGN.md](DESIGN.md) has the decisions.
