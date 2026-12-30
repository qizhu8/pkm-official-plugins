# Changelog

## 0.4.3

- **A push as a step of a Recipe** (PKM 5.1.56 and later, page Automation): *Notify my phone*. Only ever to your own phone.

## 0.4.2

- What you muted in Needs You no longer comes to your phone, also not in the count of *PKM needs you* and not as an approval
  pushed by itself. It still waits in PKM, under Muted. Needs PKM 5.1.42; with an older PKM nothing changes.

## 0.4.1

- *PKM needs you* and approvals no longer link to Teams: Teams 0.3.0 has no cards. They say where to answer, as before 0.4.0.

## 0.4.0

- **A tap on "PKM needs you" opens your Teams chat**, where the cards with the buttons come, when the Teams plugin (0.2.0) is
  on. The same for approvals pushed by themselves, and for another computer that sends through the first one. The text says
  that a card can take a few minutes, and what you can answer only at your computer (then there is no link).
- Without Teams, or when it cannot be reached, these pushes have no link and say to open PKM. Approvals had a link to PKM in
  VS Code before, which does nothing on a phone.
- Desktop Control asking for permission or handing a step to you is part of "PKM needs you" and no longer comes twice.
- Built with SDK 1.102; current UI kit.

## 0.3.0

- **PKM needs you** (on by default): whatever waits on PKM's Needs You page for more than two minutes reaches your phone:
  a goal to confirm, a question, an approval, a sync conflict. It is one notification for all of it and says only how many
  things wait. What they are is not sent through Bark's and Apple's servers.
- Sync conflicts and Chat tasks that wait for you are part of it, so they no longer arrive twice.

## 0.2.6

- Texts name the page where you decide by its new name, Needs You (待办), as in PKM 5.1.29.

## 0.2.5

- Sharing your phones with another of your machines that can't take them (for example, this plugin isn't installed
  there) no longer tries again several times a second. It tries when that machine comes online, then less and less often.

## 0.2.4

- Connect a phone by scanning one code, from any network, with nothing to copy. The phone registers with Bark's server
  under a key PKM put in the code; PKM sees that and adds it. It no longer connects to this computer, so PKM opens no
  port for it (the local-network permission is gone), and people you invite can be anywhere.
- The first notification arrives by itself, also when you allow the device keys only afterwards; it completes setup.
- Pasting is still there under "Other way" and takes the whole command Bark's first page copies (`curl …`). An address
  without a key (`YOUR_KEY`) is refused with what to copy instead.

## 0.2.3

- Setup no longer says "failed" before you did anything: adding your phone is a step to do, and it completes by itself
  once a device is there. The page opens with the QR code already shown while you have no device.
- Waiting for your permission to use the device keys shows Allow / Deny right on the setup step.

## 0.2.2

- Adding a phone starts with a QR code and link to the right app in the App Store ("Bark - Custom Notifications"):
  several apps are called Bark. Pasting the address comes first, since it works from any network.

## 0.2.1

- Installs next to other plugins with a setup wizard (Real Browser, Dense retrieval). 0.2.0 was refused there:
  "capability pkm.setup is already provided by … and is single-provider".

## 0.2.0

- Your own Bark server: the address is asked as one global approval ("Phone notifications wants to send phone
  notifications through <host>"), with Allow / Deny right under the address (`PKM.approvalBanner`); allowed, it is
  saved. Before, the toast sent you to Activity › Approvals.
- UI kit 1.4 (PKM SDK 1.91).

## 0.1.0

- First version (Preview): phone notifications through the Bark app (iPhone, iPad). Settings › Phone notifications:
  My devices (QR code or pasted Bark address; on/off, quiet hours, optional end-to-end encryption), People you invite
  (they only install Bark and open the invite; highest level and who may notify them), Rules for PKM events (approvals
  waiting — off by default —, GitHub Sync, plugin health, Portal peers, Actions, agent job status, PKM Chat results you
  ask for per Chat, Desktop Control) and every program, agent, plugin or machine that notifies you (it appears on first
  use and waits until you allow it; mute, level, critical, group, quiet hours, devices, people, revoke), each with its
  last activity; Activity; Settings (server, new sources, critical alerts, machine name, links, language).
- `phone_notify` / `pkm.notify.phone` v1 for agents (MCP), programs (`pkm call phone_notify`), plugins and your other
  machines over the Portal, provider-neutral; `phone_watch` ("notify my phone when this Chat's result is ready");
  `bark_push` for your own devices. Delivered / refused / failed receipts,
  dedupe by request_id, rate limits per caller, device and rule; critical alerts from callers ask you by default.
- Keys only in PKM's credential broker (one consent); My devices shared with your Mine machines end to end encrypted
  over the Portal (`plugin.call`, PKM 5.1.23); one push per event across your machines.
