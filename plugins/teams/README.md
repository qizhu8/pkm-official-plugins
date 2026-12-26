# Teams (`pkm.teams`, Preview)

Answer PKM on your phone in Microsoft Teams. What needs you becomes a card with buttons in your own chat with the Flow
bot. One tap answers it.

Nothing is installed and nothing connects to your computer. PKM writes a small file into a folder of your work OneDrive.
A Power Automate flow of your own posts it as a card, waits for your tap and writes the answer into a second folder.
There is no bot, no app password and no open port.

## What you should know

- **It takes a minute or more.** Power Automate looks for new files about once a minute (more slowly with some licences),
  and OneDrive needs time to sync. Bark stays the fast alert.
- **The text on a card goes to Microsoft 365**: OneDrive, the run history of your flow (30 days) and the Teams chat. It is
  who asks, what, and the details you need to decide. File contents, passwords, tokens and results are not sent. PKM deletes the files after
  use, but OneDrive keeps deleted files in its recycle bin for some time (93 days by default).
- **Some things stay on the computer.** Lasting permissions, installing, and anything that did not fit on the
  card have no Allow button. The card says so.
- **A card cannot be changed from outside.** If you answer at the computer, the card in Teams stays as it was. A tap on it
  then changes nothing. What you answer within 30 seconds never becomes a card.
- **A card works for 7 days.** After that a request that still waits gets a new one.
- **One computer sends.** Your other computers can send through it (PKM Portal, marked as your own).

## Set up

You need: Windows, your work OneDrive running, Teams with the *Workflows* app.

1. Make an empty folder in your work OneDrive, for example `PKM cards`. Right-click it and choose
   *Always keep on this device*.
2. In PKM, open Settings › Teams. Enter the folder's full path and your own work e-mail address. Press **Set up**.
3. Allow PKM to use this folder.
4. Desktop Control asks on your screen, then makes the flow in your browser while you watch. It asks you to confirm the
   signed-in account and, before Save, the address the cards go to. Every sign-in or consent prompt is yours.
5. A test card comes to Teams. Tap **It works** on your phone. If it does not show up on the phone, restart the Teams app.

PKM pairs with the account that answered the test card. If its address is not the one you entered, PKM asks whether that
is you. Only this account's answers count.

If you refuse, press Stop or stop it half-way, Teams stays off and no card is sent. A half-made flow does
nothing without PKM's files, and the next set-up finds it. Without Desktop Control, or with an old one, the page shows the steps by hand.

On another computer (for example Linux), open the same page and choose **Use** and the name of the first one.

### By hand

Press **Do it by hand**. PKM puts `PKM cards flow.zip` into the folder.

1. Open <https://make.powerautomate.com> › My flows › Import › Import Package (Legacy). Upload the file, *Create as new*,
   and choose your own OneDrive for Business and Microsoft Teams connections.
2. Open the flow, Edit. In *When a file is created* choose the folder `…/Requests`. (PKM cannot know its id.)
3. Check the recipient: only your own address. Save, turn on, and send a test card from PKM.

If your organization does not offer Import Package, build it: an automated cloud flow with three steps.

| Step | Values |
|---|---|
| OneDrive for Business: *When a file is created* | Folder `…/Requests`; Infer Content Type: No |
| Teams: *Post adaptive card and wait for a response*, renamed to `Ask` | Post as Flow bot; Post in Chat with Flow bot; Recipient: you; Message, expression: `base64ToString(triggerBody()?['$content'])`; Update message: `Sent to PKM. If this was already answered or has changed, nothing happens.`; Settings › Action timeout: `P7D` |
| OneDrive for Business: *Create file* | Folder Path `…/Answers`; File Name, expression: `concat(workflow()?['run']?['name'], '.json')`; File Content, expression: `string(body('Ask'))` |

## The link in a notification

With Phone notifications (Bark), a tap on "PKM needs you" opens your chat with the cards. The flow already sends the link to
the card's message with every answer (`messageLink`); PKM takes the chat's id from it, for the first time from the test card.
It accepts only a chat of two that you are part of, so a forged answer file cannot point the link elsewhere. The id consists of
your account's and the bot's object ids; it goes through Bark's and Apple's servers with the push.

| Link | Used when | How sure |
|---|---|---|
| `https://teams.microsoft.com/l/chat/<chat id>/conversations` | the chat is known | The form is [documented](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/build-and-test/deep-link-teams). iOS gives `https://teams.microsoft.com/l/*` to the Teams app (Microsoft's `apple-app-site-association`), and Bark asks for exactly that first. Not proven: that the link opens a chat with a bot on the iPhone, and that the flow gives the id in this form |
| `msteams://` | paired, but no usable chat id yet | Opens the Teams app only. Microsoft documents it for the desktop app; for iOS it is a guess, though other iPhone apps use it |
| none | Teams is off, or its folder or computer is not there; or only the computer can answer | |

PKM cannot see whether the flow itself is on. Teams shows its own notification when the card arrives; mute the chat in Teams if
one is enough.

## If something does not work

| | |
|---|---|
| No card | Is the file still in `Requests`? OneDrive must have synced it (green check). Then look at the flow's run history. Microsoft may turn off a flow that did nothing for 90 days: turn it on again. |
| The tap does nothing in PKM | Is there a file in `Answers` on the computer? If not, look at the flow's last step. |
| "… already sends the cards" | Two computers use the same folder. Choose **Send from this computer** on the one that should. |

## Who can answer

An answer must name the random id of an open card (128 bit, used once), one of that card's choices, and the paired account
(tenant and object id, as Teams reports them to your flow). PKM remembers itself what the card was about, so an answer
cannot reach another request or a newer version of it. Files with any other form are deleted and change nothing.

The folder is the trust boundary: whoever can write into it can also read the ids there and could write an answer in your
name. That is programs running as you on this computer, apps and flows with access to your OneDrive, your
administrators, and people you share the folder with. **Do not share it.** They still could not get a lasting
permission: PKM itself refuses those from here (`pkm.needs`), and it records every answer in the audit log.

## How it works

| File | |
|---|---|
| `src/requests.ts` | Which requests are sent and what of each. Knows nothing of Teams |
| `src/answers.ts` | One card per request and version, an answer applied once, restart-safe. Knows nothing of Teams |
| `src/card.ts` | The Adaptive Card (1.4) |
| `src/folder.ts`, `src/folder-helper.ts` | Cards and answers as files. The helper is a child program in PKM's sandbox: only it sees the folder, and only this one |
| `src/flow.ts` | The flow package, in the form Power Automate exports. Standard connectors only |
| `src/setup-task.ts` | The fixed instructions for Desktop Control |
| `src/service.ts` | State, set-up, the loop, sending for your other computers |

It needs PKM with `pkm.needs` (kernel 0.2.0, SDK 1.102) and, for **Set up**, Desktop Control 0.4.1 (`tasks.start`). Its
permissions: `process` (the folder helper), `needs.answer` (pass on your answers) and `desktop.tasks` (ask Desktop Control
for the set-up; you allow it on the screen).

```sh
npm run build
npm test                                # with a fake flow that watches the folder
                                        # (set-up runs with ../desktop on its fake desktop, if that is built; needs cargo)
PKM_REPO=/path/to/pkm npm test          # + the real kernel and its sandbox
```
