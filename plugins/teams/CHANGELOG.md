# Changelog

## 0.5.0

- **Choose your chats, and PKM tells you what is new in them**: who wrote and where, on this computer and on your phone with Phone
  notifications. All chats are off until you switch one on. No message text is shown, sent or kept.
- Teams' page is really hidden now: it draws nothing, leaves the chat that Teams opens by itself, and does not tell others "Seen".
- Details show since when it is allowed, and the memory without what processes share.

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
