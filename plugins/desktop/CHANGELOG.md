# Changelog

## 0.1.0

- First version (Preview, Windows): Desktop Control — PKM Chat does a task on your Windows computer with its screen,
  mouse and keyboard while you watch. You allow each session (15 / 30 / 120 minutes) on the screen or on the card in
  PKM Chat; moving the mouse or typing pauses it at once, Esc twice or Ctrl+Alt+Space stops it. Sending, posting and
  deleting wait for a countdown you can stop; permanent deletes, payments, installs and anything the agent did not
  explain wait for your approval. Password fields, admin prompts and blocked apps are always handed to you. Screen
  images go only to the model you chose, as memory-only frames, and are never stored; the task history keeps words.
- The desktop helper (pkm-desktop-helper.exe) captures the screen (GDI, changed tiles), reads the window's UI
  Automation tree, sends input with SendInput, watches your physical mouse and keyboard with Raw Input and draws the
  overlay (status bar, cards, cursor halo, target highlight), all excluded from screen capture.
- Provides `pkm.computer` v2 (environment `local-desktop`) for other agents and `pkm.desktop` v1 for PKM's UI.
