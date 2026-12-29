# Changelog

## 0.3.0-beta.6

- **Choose who speaks.** Every voice has a few persons with fixed names, each with a play button. Without any new download there are four for Chinese and
  English: Mei, Lan, Bo and Xi. The other languages have Ada, Eva, Leo and Max. A name always sounds the same.
- **Natural voices, if the computer has a graphics card**: Qwen3-TTS (3 GB) or VoxCPM2 (3 GB), each with five persons and ten languages, free, on your own
  computer. You can hear a sample before the download. If the card is missing, too small or busy, PKM says so and downloads nothing.
- When the card is busy or too slow while PKM speaks, the voice from before goes on without a gap. The card's memory is free again 90 seconds after the
  last sentence, or a few seconds after another program begins to use it.
- **For other plugins**: `pkm.speech voices` lists everybody with name, languages and how they sound, and `synthesize` takes a `voice`. So several
  agents in one conversation can each have their own.
- A large download that breaks off goes on where it stopped.
- **PKM asks for one more permission with this update**: to start programs through PKM's own process service. The graphics card is only visible to
  such a program, and only after your click on a natural voice.

## 0.3.0-beta.5

- **The model behind the call**, at the top right of the call page: which one answers, its effort, and its context (how much of the conversation it
  sees, and how full that is). One click changes model or context, also in the middle of a call, from the next answer on. The menu says what costs
  more, where that is known. It is the Chat's own setting, and the next new Chat of a call begins with it. In a room you see who answers.
- **What the call used**: tokens and Copilot credits, after each answer. Point at them for in, out, cached and the whole Chat. Credits that nobody
  reported are not shown. Talk shows the credits of the last call instead of its tokens.
- **The microphone test shows the words while you speak**, as the call does.
- **One model for 28 languages**, among them Arabic, Hindi, Turkish, Vietnamese and Norwegian, which PKM did not understand before: Nemotron 3.5 by
  NVIDIA, 682 MB. In the languages PKM already had, it makes more mistakes than what is there, so nothing changes by itself.

## 0.3.0-beta.4

- **Talk with a Chat that has Allow All**: PKM offers to ask you first, with one click, before the call opens. Until now the page opened and then refused.
- A new call closes the tab of the one before, where the browser allows it.

## 0.3.0-beta.3

- The progress of a download is in the row of the language you get, not in the one in use. A second one that fails says so.
- The sentences on the pages are plainer.

## 0.3.0-beta.2

- **Not so loud.** The volume begins at 60 % (also for you, if you never changed it), and all voices are about equally loud now: before, one could
  be 10 dB louder than the next. The volume counts in calls too.
- **Hear what you change**: after moving the volume or the speed, or choosing a voice, PKM says one short sentence.
- **Test the microphone**, in Settings › Voice and before a call: choose it, see how loud you are, say a sentence, read what PKM understood, hear
  yourself once. When nothing arrives, it says why and where to change it. In a call a small bar shows that PKM hears you.
- PKM offers once, in one sentence, to tell you when something needs you or is finished.
- **Downloads start on Windows and macOS** from PKM's Set up too: it could show the size for another kind of computer, and then nothing began.
  A size that is about right needs no new question. When the network or the company blocks the download, PKM says so.

## 0.3.0

- **More languages.** Listening: Japanese, Korean and Cantonese, or 25 languages of Europe. Speaking: 31 languages, among them Japanese, Korean,
  French, Spanish, German and Russian. Chinese and English stay the default; what you have installed stays.
- **Two lists in Settings › Voice and in Talk**: choose by language, see the size, get, use, remove. Also during a call.
- **Each sentence gets a voice that speaks its language**, also from the voices of Windows and macOS. Before, Japanese was read by the Chinese
  voice and French by the English one. Without such a voice PKM says so.
- "Say something" speaks the language of the page.

## 0.2.0

- **Talk**: a voice call with a Chat or a Chatroom room, on a page in your browser. Hold a button, or hands-free. PKM answers sentence by
  sentence, and stops when you talk over it.
- **Listening** for Chinese, English and both in one sentence, on your own machine: a download of about 180 MB.
- A voice approves nothing: what needs your click waits in Needs You. The microphone is open only on the call page.
- Announcements wait while you are in a call with PKM.
- `pkm.speech` can also turn sound into text for other plugins.

## 0.1.0

- **PKM speaks**: when something needs you, when a long Chat or a job finished or failed. Off until you switch it on; with quiet
  hours, Silence, and a pause while you are in a call (Windows).
- **On the computer where you are**: with the voice of Windows or macOS and without a window; for PKM on a server through PKM on
  your computer, or through an open PKM window.
- **A local voice** for Chinese, English and both in one sentence, if you want it.
- **Reads aloud**: a reply, a note, or every reply of a Chat you choose, with Pause, Stop and speed.
- Other plugins and agents may announce something after your yes.
