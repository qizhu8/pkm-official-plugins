# Voice (`pkm.voice`, Preview)

PKM speaks. In one short sentence it tells you that something needs you, or that a long Chat or a job finished or failed. It also
reads a reply or a note aloud.

It uses no microphone, no cloud and no tokens. Everything is spoken on your own machines.

## Set up

1. Install **Voice** (Settings › Plugins). Nothing is said until you switch it on.
2. Settings › Voice › **Let PKM speak**, then **Say something**.

| PKM runs on | Who speaks |
| --- | --- |
| your Windows or macOS computer | the computer's own voice, also when no PKM or VS Code window is open. No download |
| a server, and Voice is also on in PKM on your computer | your computer. The server sends only the words. Both machines must be marked **Mine** in Portal Connections |
| a server only | an open PKM window in VS Code or the browser (needs a PKM version with this part). Click in it once after opening it; then it may be in the background |

A sentence is never said by two computers.

**Local voice** (optional, about 150 MB): one voice for Chinese, English and both in one sentence. Get it if the computer has no voice
for your language, or if you like it better.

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

- What is said is not stored. Sentences that look like they contain a key or a password are not said.
- Anyone near your loudspeaker hears it.
- Agents cannot make PKM read a text, switch the voice on, or lift the silence.
- The voice runs only while it is needed and ends one to two minutes later.
- Settings › Voice › **Remove it** deletes the local voice.

## For developers

`pkm.speech` v1, for any plugin: `synthesize { text, format?: "wav", voice?, speed? }` → `{ blob, mime, rate, ms }`, `voices`, and
`status` → `{ ready, languages, local, transcribe: false }`.

`pkm.voice` v1 `announce { text, kind?: "needs" | "failed" | "done" | "say", key? }` → `{ state }`: `queued`, `waiting-for-you` (the user is
asked, once), `blocked`, `off`, `silent`, `quiet`, `limited`, or `known` (the same `key` within ten minutes). Everything else in
`pkm.voice` is for the user and PKM's windows.

What is downloaded, and its licence: sherpa-onnx (Apache-2.0) with ONNX Runtime (MIT); the voice Matcha-TTS zh-en by dengcunqin and its
vocoder (Apache-2.0); the English word list of Kokoro (Apache-2.0). `node bench/measure.mjs <folder>` measures the whole way.
[DESIGN.md](DESIGN.md) has the decisions.
