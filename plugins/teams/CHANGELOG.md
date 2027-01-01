# Changelog

## 0.5.0

- **Nothing private in automatic answers, checked up to the last moment.** An answer that waits is held when a note it was written from became private
  meanwhile, or when PKM cannot say what is private. PKM's memory of you is never used, also without a mark, and each note is checked by where it really is.
- **You are always told when PKM answered for you.** This can no longer be switched off; if you had, it is on again, and PKM says so once. You choose
  when: at once, once an hour or once a day.
- **"Answer by PKM" has an end**: 3 days, shown at the chat. Then PKM writes drafts there and tells you. Only your click gives it more time, 7 days at
  most. What you had allowed without an end got one.
- **One rule for a whole section of your chat list**, also for chats that come into it later: tell me, or write drafts. A chat's own choice goes first.
- **Pictures in messages** can go to your model for drafts and summaries, when you switch that on (Settings; needs Real Browser 0.10.0). A
  message with a picture is never answered without you.
- After you sign in the page says that Teams is starting, until your chats are there. It no longer looks empty or signed out.
- Fixed: after your "Allow" PKM could wait a minute. When Teams had to be loaded again, only your own chat could be opened.
- **Your own chat answers again.** Write `pkm` to yourself in Teams, from your phone: PKM answers there how your computers are and what waits,
  and takes your answer (`pkm 2 yes`). `pkm sent` tells what it answered for you. Permissions, money and the like stay at the computer.
- **Choose chats, channels or threads**, and per line what PKM does: only tell you who wrote, draft an answer that you send, or **Answer by PKM**
  what you allowed. In busy places only when you are mentioned. "Answered for you" lists all that was written in your name, and what was not answered.
- They are found as in Teams: pinned, your sections, by name, by the first words of a thread, or by a pasted link.
- **Summaries** with one button on each line, or of all of them, a part for each chat, with a link to each message; once a day if you like.
- **Mark as read or unread** from PKM. Reading changes nothing, and a chat that was unread stays unread after PKM sent something.
- Everything is read from Teams' own data; no screenshots. The model and its Copilot credits are shown, with a limit for the day.
- *Saves memory*: opens Teams only every few minutes. The hidden page loads no pictures, sound or fonts.
- Sending is a permission of its own. Passing on your answers is a new right of this plugin: PKM asks for it at the update.

## 0.4.0

- **PKM no longer uses your Teams window.** It opens Teams on the web in a hidden browser of its own (Real Browser 0.9.0), so you can
  go on working. One button: Connect Teams. A window appears only when Teams asks for something.
- Settings show the account it is connected with, and **Check what PKM can read**: counts and field names to copy, no names or
  messages. The next version is built on its result.
- **`pkm status` in your own chat is gone for now**, with the permission for Desktop Control. After the update Teams is off.

## 0.3.1

- Teams can be installed on computers without Desktop Control again (Linux, macOS), so that they are in the answer with
  their tasks and problems. The Windows computer that answers still needs Desktop Control 0.5.0 or later.

## 0.3.0

- **Ask PKM in your own Teams chat.** Write `pkm status` there from your phone; PKM answers there how your computers are and what
  waits for you. View only, off until you turn it on, allowed once.
- Nothing to configure: no OneDrive folder, no Power Automate flow, no address. PKM uses the Teams app you are signed in to, on a
  Windows computer with Desktop Control 0.5.0.
- **The cards of 0.2.0 are gone**, and with them answering from the phone for now. After the update Teams is off; its folder
  permission and records are removed. You can delete the folder and the flow.
- Needs a newer PKM (kernel 0.3.0) for the permission that allows exactly this chat and nothing else.

## 0.2.0

- **A Bark notification can open the chat your cards come to** (Phone notifications 0.4.0). PKM learns the chat from your
  answer to the test card, or from the next answer if you paired before. No change to the flow.

## 0.1.0

First version (Preview). What needs you comes as a card to your chat in Microsoft Teams, through your work OneDrive and a
Power Automate flow of your own; a tap on the phone answers it. Set-up by Desktop Control or by hand, a test card that
pairs your account, other computers of yours send through the first. Tested with a fake flow, not yet with the real one.
