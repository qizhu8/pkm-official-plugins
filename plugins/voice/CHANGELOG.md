# Changelog

## 0.4.0-beta.16

- **Talk opens also where the first port does not get through** (VS Code connected to another computer): when the page never reaches PKM, the card says so and the next
  one opens on another port. Before, the page stayed empty.
- **Models can be brought by hand** where this computer may not download them: Voice says which files are missing and into which folder they
  belong (a list lies in it). What they are called does not matter; only the published file is taken.

## 0.4.0-beta.15

- **When the models of your other computer still have to load, PKM says how long**: "getting ready… 5 s", on the call page and in the bar of a recording. What you say before that is not lost, it only takes longer.
- **A download is never begun again from nothing.** When it breaks off, or PKM ends, *Try again* fetches only the rest. When a virus scanner holds the new files, Voice waits about half a minute for it, and
  what is downloaded stays.

## 0.4.0-beta.14

- **Test your microphone where you use it.** Voice now tells other parts of PKM which link is broken: the microphone, this computer, the computer that listens, or the text. *Test the microphone* in Settings › Voice
  also says which computer heard you.
- Your first sentence comes sooner: the models get ready when you turn the microphone on, or open a page where you talk.
- Beside a recording, Voice says after six seconds that no sound comes from the microphone.

## 0.4.0-beta.13

**Another computer of yours can listen for this one, with nothing downloaded here**
- **Settings › Voice › Listen and speak with …** now also works when this computer has no model at all, for example because your administrator blocks the source. For dictation, calls, Talk, and beside a
  recording. It finds the pauses here with a small part that comes with Voice, and shows the words while you speak.
- Before you switch it on, PKM says where your voice goes. While it listens, the call page always shows it beside the microphone (“→ name”), and says at once when it changes. Details when you point at it.
- When that computer is away, a sentence waits up to 25 seconds for it. If it does not come back, PKM says so.
- If it is connected but cannot help yet, Settings says what is missing, for example that it is not marked Mine.
- When a source is blocked, PKM says who can allow it, instead of “check the internet”.

## 0.4.0-beta.12

- **Talk while you show PKM a program** (Desktop Control 0.7.0-beta.17): as beside a recording in Real Browser, only while you have the microphone on, and the sound is not kept.

## 0.4.0-beta.11

- **Beside a recording in Real Browser (0.10.0-beta.13), names of the page are heard better.** Voice listens to the sentence a second time with these names in mind, and takes one over only where it sounds like what it heard
  first. Singular and plural stay as you said them. This needs the recognizer that PKM gets by default (X-ASR) and about 500 MB more memory while the microphone is on.

## 0.4.0-beta.10

- **Talk while you record your steps in Real Browser** (0.10.0-beta.12): Voice writes down what you say, on your own computers, only while you have the microphone on in the bar of the recording. The sound is not kept.

## 0.4.0-beta.9

**Voice as steps of a Recipe** (PKM 5.1.56 and later, page Automation)
- *Write down a recording* turns a WAV file of your PKM folder into text. No microphone is used.
- *Make a sound file of a text* writes a sound file. You play it when you like; a Recipe never plays it, also not at its end or on a schedule.
- The models run only while the step runs, on your own computers. An agent or a schedule that wants a sound file asks you first, unless you allowed it.

## 0.4.0-beta.8

**PKM speaks and listens only in a call**
- By itself it says nothing any more: no "needs you", no "finished", no reports outside of a call. "Let PKM speak", quiet hours and the rest of it are gone from Settings › Voice, and what was
  switched on is switched off with this update. All of it is still on the screen, as before.
- It listens only in a call and while you have clicked a microphone. A reply or a note is read aloud only when you click its loudspeaker.
- Outside of that nothing runs: the models end about 15 seconds after a call. Other plugins and agents get no voice without your click.

**Your short answers**
- While PKM waits for your yes or no, it listens for exactly that: "发送" is no longer "Psome.". Of 300 recorded yeses 252 count at once instead of 210, and 6 instead of 40 are lost. If it is
  not sure, it says so to PKM instead of a wrong word.

**Fixed**
- Voice started `nvidia-smi` many times a second. Now once in ten seconds at most, only while somebody talks.

## 0.4.0-beta.7

**Your other computer listens and speaks for this one**
- **Settings › Voice › Listen and speak with …**: when another computer of yours has a graphics card and the better models, one click lets it hear you and speak for this one. In
  dictation, in calls, and in VS Code's own Chat. Both computers must be marked Mine in Portal.
- When the connection is gone, this computer goes on at once with its own recognizer and voice. No sentence is lost.
- Your voice goes only to that computer, encrypted all the way. The call page and the dictation line say where you are heard.
- The computer with the card can say no: **More settings › My other computers may use this graphics card**.

**Think on this computer** (computers with a very big graphics card: 23 GB of its memory free; 35 GB to fetch)
- **Settings › Voice › Think on this computer**: a language model on your graphics card answers when you talk with PKM, instead of one in the cloud. Only what PKM passes on for
  you leaves the computer. It makes a few more mistakes. PKM still reads back everything before it sends it.
- When the card is busy, PKM says so. No model in the cloud takes over.
- Best with PKM after 5.1.51: the manager then never passes on a number you did not say.

**With PKM after 5.1.51**: dictation has a moving line that shows how loud you are heard, and a choice of the microphone.

## 0.4.0-beta.6

**PKM understands Chinese with English technical words far better**
- **Settings › Voice › Better at Chinese with English words** (computers with a graphics card, 4 GB of its memory free; 2.5 GB to fetch). Technical words were wrong in
  4 of 100 instead of 41, all words in 3 of 100 instead of 14 (60 test sentences; with noise 15 instead of 56, and 5 instead of 19). It knows the names of your Chats, their
  folders and rooms. It works together with the recognizer you have: that one shows the words at once and takes over when the card is busy, so no sentence is lost.
- **Put right what was heard** (second row, 4.2 GB to fetch, 3 GB of the card's memory): a small language model on your graphics card takes out "um" and words said twice, and
  puts misheard words and punctuation right, in a call and in dictation. PKM checks each of its changes: only words PKM knows, that sound alike; never another number.
  **More settings** has a field for how things are to be written. After at most 1.5 seconds in a call and 3 in dictation the text is taken as it was heard.
- **Numbers are digits**: "端口三七零一零" is 端口37010, "五点一点四六" is 5.1.46, "百分之三十五" is 35%. With every recognizer.
- Known words are put right with every recognizer: "coppi" is Copilot, "dbu" is debug, "P P M" is PKM. Never an absurd word where a known one sounds the same.
- What a model writes for the machine by mistake (tool-call syntax) is not read aloud any more, and not shown on the call page.
- Nothing you say leaves your computer, as before.

**In a call** (with PKM 5.1.51)
- When somebody you told something is done, asks or failed, PKM says it in the call, between two sentences.
- If you chose no model, the call page names the small, quick one that PKM takes for itself.

**VS Code's own Chat, with PKM behind its microphone** (preview, off until you switch it on)
- Voice Mode and dictation of VS Code's Chat can use PKM on this computer: **Settings › Voice** has one line to paste. They understand as well as PKM does. What you say goes
  to no cloud: PKM hears and speaks here.

## 0.4.0-beta.5

**PKM answers sooner** (with PKM 5.1.50)
- A finished sentence goes to PKM at once; before, it waited three seconds. Only a sentence that is plainly not over is waited for. If you go on,
  PKM stops and takes both parts as one.
- "One moment" comes after two seconds instead of two and a half, and only when there is no answer yet.
- When PKM put a misheard word right before passing it on, the page shows both: what goes out and what was heard.

**You see where your words go**
- The call page says it before and during a call: "Your voice stays here. The text goes to …", with the name of the model.
- A model on your own computer can be chosen for calls and is marked in the list. Then the text does not leave it either.

**Fixed**
- On a narrow page the title no longer stands letter below letter.

## 0.4.0-beta.4

- You talk with **PKM** itself: what was called "PKM's Manager" is now simply PKM, in Chinese "PKM 管家". It has the same small icon as in PKM.

## 0.4.0-beta.3

**Speak instead of type**
- Click the microphone in PKM Chat's or a room's input and speak. The words appear at the cursor while you speak, grey until final. Enter, Esc or another
  click stops; nothing is sent by it. Needs PKM 5.1.45.
- **Auto · 中 · EN** beside the microphone, also in the middle of a sentence. It is remembered.
- No sentence is lost when the model is slow or still loading. A quiet microphone is made louder.

**Talk with PKM's Manager** (PKM 5.1.46)
- One click, no choice of Chats. What you say in one go is one message, also with pauses. PKM reads back to whom and what it would send, and only your
  clear yes, or a click, sends it. Failures are said at once, results in between.
- With a PKM that has no Manager you call a Chat or a room as before. Where such a PKM does not list the page Talk, the same is in Settings › Voice.
- The model's effort can be chosen in a call too, where PKM Chat offers it.
- When the call page is loaded again or the connection changes in the middle of an answer, the call no longer stays at "Speaking".
- PKM no longer takes its own voice from the loudspeaker for you. A single short word that was read as nothing is read once more.

**Choose who speaks**
- Every voice has a few persons with fixed names, each with a play button: Mei, Lan, Bo and Xi for Chinese and English, Ada, Eva, Leo and Max for the
  other languages. A name always sounds the same. Nothing new has to be fetched for it.
- **Natural voices, if the computer has a graphics card**: Qwen3-TTS or VoxCPM2 (3 GB each), each with five persons and ten languages, free, on your own
  computer. They are only offered. You can hear a sample first. If the card is missing, too small or busy, PKM says so and downloads nothing.
- When the card is busy or too slow while PKM speaks, the voice from before goes on without a gap. The card's memory is free again 90 seconds after the
  last sentence, or a few seconds after another program begins to use it.
- A download that breaks off goes on where it stopped. One that gets no answer is asked for again after 30 seconds; before, it could wait for minutes.
- **Settings › Voice is shorter**: what you have, the rest behind More voices, More languages and More settings.
- **For other plugins**: `pkm.speech voices` lists everybody with name, languages and how they sound, and `synthesize` takes a `voice`.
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
