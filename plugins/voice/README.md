# Voice (`pkm.voice`, Preview)

PKM speaks. In one short sentence it tells you that something needs you, or that a long Chat or a job finished or failed. It also
reads a reply or a note aloud. And you can **dictate**: click the microphone, and your words appear in the input.

There is no cloud: speaking and listening run on your own machines and cost nothing. The microphone opens only when you click it, and you
see that it is open.

## Set up

1. Install **Voice** (Settings › Plugins). Nothing is said until you switch it on.
2. Settings › Voice › **Let PKM speak**, then **Say something**. When you change the volume, the speed or the voice, you hear a short sentence at once.

| PKM runs on | Who speaks |
| --- | --- |
| your Windows or macOS computer | the computer's own voice, also when no PKM or VS Code window is open. No download |
| a server, and Voice is also on in PKM on your computer | your computer. The server sends only the words. Both machines must be marked **Mine** in Portal Connections |
| a server only | an open PKM window in VS Code or the browser (needs a PKM version with this part). Click in it once after opening it; then it may be in the background |

A sentence is never said by two computers.

## Languages

Settings › Voice has two short lists, **What PKM speaks** and **What PKM understands**. Choose by language; **Get it** shows the size and
uses the model at once.

| Speaks | Download | |
| --- | --- | --- |
| the languages of your computer's own voices (Windows, macOS) | none | more languages: add a voice in the system's settings |
| Chinese, English, both in one sentence | 137 MB | Matcha |
| Japanese, Korean, French, Spanish, German, English, Italian, Portuguese, Russian and 22 more; **no Chinese** | 145 MB | Supertonic 3; it has [rules for its use](https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE) |

| Understands | Download | Memory in a call |
| --- | --- | --- |
| Chinese, English, both in one sentence | 176 MB | 0.6 GB | 
| Japanese, Korean, Cantonese, Chinese, English | 240 MB | 0.5 GB |
| English, French, Spanish, German, Italian, Portuguese, Russian and 18 more languages of Europe | 672 MB | 1.2 GB |

(The first download of each kind brings 12 to 14 MB more that all share.)

- **Speaking**: you can have several. Each sentence goes to a voice that speaks its language: first the one in use, else another one that is there.
  A Chinese sentence with English words stays with one voice. If nobody speaks the language, the page says so and the sentence is only shown.
- **Understanding**: one is used at a time. Changing it works during a call.
- Languages are recognized by script and by frequent words. Two or three words alone can be taken for English.

## Dictate

Needs PKM with the microphone in the input (after 5.1.45), and a model of **What PKM understands**.

1. Click the microphone in PKM Chat or in a room (or press Ctrl+Alt+V, on a Mac ⌥⌘V), and speak. The words appear where the cursor is, grey
   until they are final. Pauses do not matter: it stays one text.
2. Click again, or press Enter or Esc, to stop. Correct the text if you like. **Enter** then sends it, as always. Dictation never sends.

- **Auto · 中 · EN**, beside the microphone while it listens: the language you speak. You can change it in the middle; what is written stays. The model for
  Chinese and English understands both in any case: there it only chooses the voice for answers. The model for Japanese, Korean, Cantonese, Chinese and
  English listens for the language you choose, and then understands the others less well.
- **VS Code with PKM on another computer (Remote-SSH)**: the first time, PKM offers a small extension for the VS Code in front of you, PKM
  Microphone. It asks you once for each server. What you say goes over VS Code's connection to PKM there and becomes text.
- **VS Code on this computer** needs nothing more. macOS is not supported in VS Code yet.
- **PKM in a browser**: the browser asks once. It works at localhost and over HTTPS.
- It stops by itself after a minute of silence, when you leave the window or the Chat, and when the connection breaks.
- **Test the microphone** in Settings › Voice uses your browser's microphone.

## Talk with the Manager

The **Manager** is the first row of PKM Chat. Needs a PKM that has it. Click **Talk** there: a page opens in your browser, because
only that may use the microphone. Click **Start talking**, then there is nothing more to press.

- **Say everything in one go.** Pauses do not matter: it is one message. It goes three seconds after your last word (you see them count), or at once when
  you say "that is all" or click the button.
- **PKM reads back what it would send**: *To "Upload": "skip row 12". Send it?* Only a clear "yes" or "send it" sends it. "Yes, but …", another topic, words
  it did not hear clearly, or 20 seconds of silence: nothing is sent, and it says so. The page has **Send** and **Do not send** too.
- What cannot be sent is said at once. A result is told between two sentences.
- **Your voice decides nothing else.** To allow, submit, pay, delete or sign in, you click.

With an older PKM there is no Talk button.

## What PKM says

- **Something needs you**: who asks and what. For an approval only its title.
- **A Chat or a job finished or failed**: Chats that took longer than a minute, and everything that failed.
- **Every reply of a Chat you choose.** None until you add one.
- **Other plugins and agents**, after your yes, once for each. At most six sentences a minute.

Several things at once become one sentence: "Three tasks are finished."

**Read aloud** is the loudspeaker button at a reply in PKM Chat and at a note, paper or skill in Knowledge (needs a PKM version with
that button). Code, tables and formulas are named, not read. Links and markup are left out.

## When it is quiet

- In quiet hours (22:00 to 08:00 at first). Nothing is said later; it is on the screen.
- While another program uses the microphone, for example in a call. PKM can tell this only on Windows. Elsewhere use **Silence**.
- After **Silence**, until you switch it back. **Stop** ends only what is being said. Both are also commands (Ctrl+K).

## What you should know

- Sound is never stored. What you dictate is text in the input until you send or delete it. Announcements are not stored. Sentences that look like they contain a key or a password are not said.
- Anyone near your loudspeaker hears it.
- Agents and other plugins cannot open the microphone, make PKM read a text, switch the voice on, or lift the silence.
- The voice runs only while it is needed and ends one to two minutes later.
- Settings › Voice › **Remove** deletes a model.
- The call page is served on this computer only (127.0.0.1). Its address works once.

## For developers

`pkm.speech` v1, for any plugin: `synthesize { text, lang?, format?: "wav", voice?, speed? }` → `{ blob, mime, rate, ms }`, `transcribe { blob | base64 }`
(WAV, 16 bit) → `{ text, lang?, ms, tookMs }`, or as a duplex call: 16 kHz mono sound in, lines `{ ev: "start" | "partial" | "final", text? }` out;
`voices`, and `status` → `{ ready, languages, local, transcribe, listens }`
(`languages` can be spoken, `listens` can be understood; codes like `fr`).

`pkm.voice` v1 `announce { text, kind?: "needs" | "failed" | "done" | "say", key? }` → `{ state }`: `queued`, `waiting-for-you` (the user is
asked, once), `blocked`, `off`, `silent`, `quiet`, `limited`, or `known` (the same `key` within ten minutes). Everything else in
`pkm.voice` is for the user and PKM's windows.

What is downloaded, by whom, and its licence (also in **Details** of each row): sherpa-onnx (Apache-2.0) with ONNX Runtime (MIT); X-ASR zh-en
(Apache-2.0); SenseVoice Small by FunAudioLLM, Alibaba Group (FunASR Model License 1.1); Parakeet TDT 0.6B v3 by NVIDIA (CC-BY-4.0);
Silero VAD (MIT); Matcha-TTS zh-en by dengcunqin and its vocoder (Apache-2.0); the English word list of Kokoro (Apache-2.0); Supertonic 3 by
Supertone (OpenRAIL-M). PKM ships none of these files; they come from their publishers' pages on your click.
`bench/manager.mjs` a call with the Manager, `bench/sure.mjs` how certain a yes must be, `node bench/measure.mjs <folder>` measures announcements, `bench/call.mjs` a call,
`bench/models.mjs` the models, `bench/walk.mjs` the pages, `bench/loudness.mjs` how loud the voices are,
`bench/microphone.mjs` how loud a speaker must be.
[DESIGN.md](DESIGN.md) has the decisions.
