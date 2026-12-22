# Changelog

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
