# Changelog

## 0.7.2

- Cookie values, stored site data and network exports with secrets can be shown, copied and exported only on the computer PKM runs on, not from a paired browser or phone.
- Texts name the page where you decide by its new name, Needs You (待办), as in PKM 5.1.29.

## 0.7.1

- Chromium and the small helper programs (the Linux secret service check, `pactl`) start through `@pkm/sdk/process`
  (SDK 1.94): in a Windows AppContainer Node's own pipes for a child hang `spawn` for ever (libuv before 1.53); there
  the SDK gives the child pipes in the container's own namespace. No change elsewhere. Needs PKM SDK 1.94.

## 0.7.0

- Access an agent needs (use an identity, its audio, its cookies) is asked as one global approval instead of "ask them
  to grant access in PKM › Tools › Browser": "<agent> wants to use your browser identity “Work” for 30 min". Activity ›
  Approvals, the VS Code notice and the Browser view (a banner above everything, Allow / Deny / Details) show it;
  allowed, the grant is made for that time and the agent's next call goes through; a "no" is not asked again for
  10 minutes. Tool errors carry the approval (`needs.approvalId`).
- UI kit 1.4 (PKM SDK 1.91).

## 0.6.0

- **Browse** (the live view) is a browser that fills the pane: the page is laid out at the pane's size and pixel ratio
  (Fit; headed windows keep their size, letterboxed), drawn on one canvas without flicker, resized with the pane,
  narrow or wide; **Full panel** keeps only the tabs and the page. Keys, IME text, paste, drags and double-clicks reach
  the page; Escape gives the keys back to PKM.
- **Tabs**: a tab strip with titles, icons, loading and sound indicators; new (+, Ctrl+T), close (×, Ctrl+W), switch
  (click, Ctrl+Tab, Ctrl+1…9), reorder by drag, reopen closed (Ctrl+Shift+T), duplicate, close others. Links that open
  a new window (`target=_blank`, `window.open`) open as tabs in front instead of getting lost. Only the active tab streams.
- **Bookmarks** per identity and a folder shared by all identities: the star (Ctrl+D), the bookmarks bar (Ctrl+Shift+B,
  folders, drag, right-click menu, » for the rest), and a manager (search, edit, HTML import / export, import from Chrome
  or Edge on this computer after you pick the file).
- **Inspector** of each identity, beside the page and as the part **Activity and data**: an activity timeline (agents'
  calls — who, what, which tab — next to your own browsing), cookies (masked values, reveal / copy, add / edit / delete,
  filter, import / export with a confirmation, clear site data), storage (localStorage, sessionStorage, IndexedDB per
  site), history, downloads, the network log (HAR export after a confirmation, cookies left out unless ticked),
  permissions per site (location, notifications, camera, microphone…), what websites see (the emulation in effect and
  what a page reads, compared), audio devices. Nothing leaves the machine.
- Agents: tools take `tabId`; `tab` lists each tab's place, loading and sound state and moves tabs; the tab an agent
  drives shows a robot in your tab strip. New read-only tool `bookmarks` ("open my X bookmark"; needs a grant).
- The Cookies part became part of the inspector. New strings in English and Simplified Chinese (other languages show
  English for them for now).

## 0.5.0

- One Browser tab in Tools (PKM 5.1.x with the Browser section): this view is its **My browser** sub-tab, next to
  **Agent activity** (the browser agents use for you, part of PKM). The view is titled "My browser" in every UI language;
  links to the view (`pkm.realbrowser/browser`) keep working. Texts that point to it say Tools › Browser › My browser.
- UI kit refreshed with SDK 1.82 (views follow their pane's width).

## 0.4.1

- UI kit refreshed with SDK 1.76 (status dots and flow-node states; no change in behaviour).

## 0.4.0

- Set up after install (Plugins › Set up): use Chrome, Edge or Chromium already on this computer (nothing to download) or
  download the pinned engine with its size, progress and Stop; optionally create a first identity. New identities use
  the chosen engine.
- The consent page says what you get, where the windows open, what agents may do and what happens next.

## 0.3.0

- The Browser view (live view and session lists) is final: no "Preview" badge. Asking before new sites stays the default.

## 0.2.0

- Live view: see and use a window's tabs inside PKM (screencast, mouse, keys, address field); "Inside PKM" opens an
  identity without a separate window, also on a machine without a desktop (Remote-SSH).
- Session list: each open tab with a small screenshot and the window's recent agent actions.
- New sites need you: an agent opening a site the window does not show (typed, linked, redirected) asks first; grants
  can allow any site or list sites up front; you see and remove the sites agents may open.
- Agents can sign in with a saved credential (`credential_fill` through the Credentials plugin; never shown to them).
- The agent microphone is live (heard at once while a page listens); `audio_say` speaks text through a speech plugin.
- After PKM was killed, the next start removes what windows left (private identities, microphone and upload files).

## 0.1.0

First release: an optional real browser for the user — isolated identities, proxies and country emulation, cookies,
audio — that agents may drive only while the user grants a window (`pkm.computer` environment `realbrowser`).
Listed in the Plugin Marketplace (official source); never bundled or installed by default.
