# Voice (`pkm.voice`, Preview)

PKM speaks. In one short sentence it tells you that something needs you, or that a long Chat or a job finished or failed. It also
reads a reply or a note aloud. And you can **call** a Chat or a Chatroom room and talk, as on the phone.

There is no cloud: speaking and listening run on your own machines and cost no tokens. The microphone is used only on the call page,
during a call you started.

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

## Talk: a call

1. **Talk** (or the microphone button in a Chat or a room, with a PKM version that has it). Choose a new Chat, a Chat or a room.
2. **Talk** opens a page in your normal browser. VS Code gives no microphone to its own pages. With PKM on a server, VS Code forwards
   the page to your computer.
3. **Start talking.** The browser asks for the microphone once.
4. Hold the button (or the space bar) and talk. Or switch on **Hands-free**: then PKM notices when you have finished.
5. PKM answers aloud, in two or three sentences. The rest is on the screen. Talk over it and it stops at once.

- **To be heard**, PKM needs a speech model: *Get it* in Talk (about 180 to 190 MB). Without it you type and hear the answers. PKM on a
  server also needs the local voice.
- **A Chat**: what you say becomes your message in it, marked with a microphone. It uses its tools as always.
- **A room**: what you say is posted as your message. The answer of the member you chose, or whose name you say first, is read aloud.
  Without the button you see for a moment what will be posted, and can take it back.
- **A voice approves nothing.** What needs your click in a Chat needs it in a call too, and waits in Needs You. A Chat set to
  *Allow All* cannot be called. What you allowed for good before ("do not ask again") stays allowed.
- **Hands-free** is off at first: others in the room are heard too.
- The page shows the length of the call and its tokens. Closing the page hangs up after 20 seconds.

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

- Sound is never stored. What you say in a call is stored as text, in the Chat or the room. Announcements are not stored. Sentences that look like they contain a key or a password are not said.
- Anyone near your loudspeaker hears it.
- Agents and other plugins cannot start a call, open the microphone, make PKM read a text, switch the voice on, or lift the silence.
- The voice runs only while it is needed and ends one to two minutes later.
- Settings › Voice › **Remove it** deletes the local voice, or listening.
- The call page is served on this computer only (127.0.0.1). Its address works once.

## For developers

`pkm.speech` v1, for any plugin: `synthesize { text, format?: "wav", voice?, speed? }` → `{ blob, mime, rate, ms }`, `transcribe { blob | base64 }`
(WAV, 16 bit) → `{ text, ms, tookMs }`, or as a duplex call: 16 kHz mono sound in, lines `{ ev: "start" | "partial" | "final", text? }` out;
`voices`, and `status` → `{ ready, languages, local, transcribe }`.

`pkm.voice` v1 `announce { text, kind?: "needs" | "failed" | "done" | "say", key? }` → `{ state }`: `queued`, `waiting-for-you` (the user is
asked, once), `blocked`, `off`, `silent`, `quiet`, `limited`, or `known` (the same `key` within ten minutes). Everything else in
`pkm.voice` is for the user and PKM's windows.

What is downloaded, and its licence: sherpa-onnx (Apache-2.0) with ONNX Runtime (MIT); for listening X-ASR zh-en (Apache-2.0) and Silero VAD (MIT); the voice Matcha-TTS zh-en by dengcunqin and its
vocoder (Apache-2.0); the English word list of Kokoro (Apache-2.0). `node bench/measure.mjs <folder>` measures announcements, `bench/call.mjs` a call.
[DESIGN.md](DESIGN.md) has the decisions.
