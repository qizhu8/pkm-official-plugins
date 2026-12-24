# Changelog

## 0.1.0

- First version (Preview): phone notifications through the Bark app (iPhone, iPad). Settings › Phone notifications:
  My devices (QR code or pasted Bark address; on/off, quiet hours, optional end-to-end encryption), People you invite
  (they only install Bark and open the invite; highest level and who may notify them), Rules for PKM events (approvals
  waiting, GitHub Sync failing or in conflict, a plugin crashed, a machine offline, Actions, PKM Chat background tasks,
  Desktop Control) with level, group, quiet hours and minimum severity, Activity, and Settings (server, critical alerts,
  who may notify you, machine name, links, language).
- `phone_notify` / `pkm.notify.phone` v1 for agents (MCP), programs (`pkm call phone_notify`), plugins and your other
  machines over the Portal, provider-neutral; `bark_push` for your own devices. Delivered / refused / failed receipts,
  dedupe by request_id, rate limits per caller, device and rule; critical alerts from callers ask you by default.
- Keys only in PKM's credential broker (one consent); My devices shared with your Mine machines end to end encrypted
  over the Portal (`plugin.call`, PKM 5.1.23); one push per event across your machines.
