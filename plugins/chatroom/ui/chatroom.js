/* Tools › Chatroom: the Chatrooms of this PKM (port of legacy/src/webview/panel/10-chatroom.js). Rooms hosted here,
   Rooms joined elsewhere and stored Rooms in the navigation panel; the selected Room's messages, composer (recipients,
   Announce / Ask / Discuss, quotes), members and managed agents, and its Meeting Summary. Everything goes through
   pkm.chatroom (this plugin). */
(() => {
  const { dyn, esc, t, api, toast, errorText, time, dateTime, ago, initials, md, dialog, confirm, menu, copy } = Chatroom;
  const $ = id => document.getElementById(id);
  const PKMX = "\u2b1b\u2b1bPKMX\u2b1b";      // agent-to-agent protocol frames (never shown as messages)
  const STATUS_DOT = { connected: "ok", connecting: "info", reconnecting: "warn", disconnected: "idle", closed: "idle", error: "err" };
  const statusText = status => dyn("chatroom.status.", STATUS_DOT[status] ? status : "disconnected");
  const STATE_DOT = { standby: "ok", thinking: "info", working: "info", sending: "info", engaged: "warn", reconnecting: "warn", idle: "idle" };
  const S = {
    ov: null, sel: null, stored: null, messages: [], ids: new Set(), members: [], meetings: null, meetingSel: {},
    mode: "ask", lead: "", quote: null, manual: [], removed: [], body: [], drafts: {}, seen: {}, follow: true,
    showMembers: true, meetingOpen: false, inactiveOpen: false, open: { hosted: true, joined: true }, proto: {},
    find: { case: false, regex: false, hits: [], i: -1 }, want: null, busy: false,
  };

  // ── Overview: Hub, Rooms, agents ────────────────────────────────────────────────────────────────────────────
  const conn = () => S.ov?.connections.find(c => c.connection === S.sel) ?? null;
  const isHost = () => conn()?.kind === "hosted";
  async function refresh() {
    try { S.ov = await api("rooms.overview"); } catch (e) { $("navBody").innerHTML = `<p class="pkm-error cr-pad">${esc(errorText(e))}</p>`; return; }
    if (S.want) applyWant();
    if (S.sel && !conn()) { S.sel = null; }
    if (S.stored && !S.ov.stored.some(r => r.roomId === S.stored)) S.stored = null;
    renderNav(); renderHub();
    if (S.sel) await refreshRoom(); else renderMain();
  }
  // A pkm:// link (pkm.navigate) or the Overview asked for a Room.
  function applyWant() {
    const { roomId, connection } = S.want;
    const found = S.ov.connections.find(c => (connection && c.connection === connection) || (roomId && c.roomId === roomId));
    if (found) { select(found.connection); S.want = null; return; }
    if (roomId && S.ov.stored.some(r => r.roomId === roomId)) { selectStored(roomId); S.want = null; }
  }

  function renderHub() {
    const hub = S.ov.hub;
    $("hubDot").className = `pkm-dot ${hub.running ? "ok" : "idle"}`;
    $("hubText").textContent = hub.running ? PKM.t('chatroom.hub.running', { port: hub.port }) : PKM.t('chatroom.hub.stopped');
    $("hubText").title = hub.url ?? "";
    $("stopHub").hidden = !hub.running;
    $("closeAll").hidden = !hub.running || !S.ov.hosted.length;
    $("hostPortWrap").hidden = hub.running;
    $("hostToggle").title = PKM.t(hub.running ? "chatroom.host.another" : "chatroom.host.toggle");
  }

  function renderNav() {
    const ov = S.ov;
    const byRoom = new Map(ov.connections.filter(c => c.kind === "hosted").map(c => [c.roomId, c]));
    const hosted = ov.hosted.map(room => ({ room, c: byRoom.get(room.roomId) }));
    const elsewhere = ov.stored.filter(r => r.activeElsewhere);
    const inactive = ov.stored.filter(r => !r.activeElsewhere).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    const joined = ov.connections.filter(c => c.kind === "joined");
    $("roomCount").textContent = String(hosted.length + elsewhere.length + inactive.length + joined.length);
    const unread = c => { const n = Math.max(0, c.messageCount - (S.seen[c.connection] ?? c.messageCount)); return c.connection === S.sel ? 0 : n; };
    const badge = n => n ? `<span class="pkm-count cr-unread">${n}</span>` : "";
    const rows = [];
    const group = (id, key, count) => { const open = S.open[id] !== false, label = t(key), n = count; return `<li class="pkm-tree-group" data-group="${id}" aria-expanded="${open}" tabindex="0"><span>${label}</span><span class="pkm-count">${n}</span></li>`; };
    rows.push(group("hosted", "chatroom.nav.hosted", hosted.length + elsewhere.length + inactive.length));
    if (S.open.hosted !== false) {
      for (const { room, c } of hosted) {
        const active = c && c.connection === S.sel ? " active" : "", name = esc(room.room), meta = t('chatroom.nav.activeMeta', { n: room.members }), id = esc(c?.connection ?? ""), rid = esc(room.roomId);
        rows.push(`<li class="pkm-tree-item${active}" data-conn="${id}" data-room="${rid}" tabindex="0"><span class="pkm-dot ok"></span><span class="pkm-title">${name}</span>${badge(c ? unread(c) : 0)}<span class="pkm-meta">${meta}</span></li>`);
      }
      for (const r of elsewhere) {
        const name = esc(r.roomName), meta = t('chatroom.nav.elsewhereMeta', { n: r.messageCount ?? 0 }), rid = esc(r.roomId), title = esc(r.unavailableReason ?? "");
        rows.push(`<li class="pkm-tree-item" data-elsewhere="${rid}" tabindex="0" title="${title}"><span class="pkm-dot warn"></span><span class="pkm-title">${name}</span><span></span><span class="pkm-meta">${meta}</span></li>`);
      }
      if (inactive.length) {
        const open = S.inactiveOpen, label = t('chatroom.nav.inactive'), n = inactive.length;
        rows.push(`<li class="pkm-tree-group" data-group="inactive" aria-expanded="${open}" tabindex="0" style="--d: 1"><span>${label}</span><span class="pkm-count">${n}</span></li>`);
        if (open) for (const r of inactive) {
          const active = S.stored === r.roomId && !S.sel ? " active" : "", name = esc(r.roomName), rid = esc(r.roomId), title = esc(r.unavailableReason ?? "");
          const meta = t('chatroom.nav.storedMeta', { n: r.messageCount ?? 0, when: r.updatedAt ? ago(r.updatedAt) : "" });
          const resume = t('chatroom.stored.rehost'), off = r.canRehost ? "" : "disabled";
          rows.push(`<li class="pkm-tree-item${active}" data-stored="${rid}" tabindex="0" title="${title}" style="--d: 1"><span class="pkm-dot idle"></span><span class="pkm-title">${name}</span><button class="pkm-btn icon" data-rehost="${rid}" ${off} title="${resume}"><span class="codicon codicon-play"></span></button><span class="pkm-meta">${meta}</span></li>`);
        }
      }
      if (!hosted.length && !elsewhere.length && !inactive.length) { const none = t('chatroom.nav.noHosted'); rows.push(`<li class="cr-none pkm-muted">${none}</li>`); }
    }
    rows.push(group("joined", "chatroom.nav.joined", joined.length));
    if (S.open.joined !== false) {
      for (const c of joined) {
        const active = c.connection === S.sel ? " active" : "", name = esc(c.room), id = esc(c.connection), dot = STATUS_DOT[c.status] ?? "idle";
        const meta = t('chatroom.nav.joinedMeta', { status: statusText(c.status), user: c.user });
        rows.push(`<li class="pkm-tree-item${active}" data-conn="${id}" tabindex="0" title="${esc(c.url)}"><span class="pkm-dot ${dot}"></span><span class="pkm-title">${name}</span>${badge(unread(c))}<span class="pkm-meta">${meta}</span></li>`);
      }
      if (!joined.length) { const none = t('chatroom.nav.noJoined'); rows.push(`<li class="cr-none pkm-muted">${none}</li>`); }
    }
    const list = rows.join("");
    $("navBody").innerHTML = `<ul class="pkm-tree">${list}</ul>`;
  }

  function onNav(event) {
    const rehost = event.target.closest("[data-rehost]");
    if (rehost) { event.stopPropagation(); rehostRoom(rehost.dataset.rehost); return; }
    const group = event.target.closest("[data-group]");
    if (group) {
      const id = group.dataset.group;
      if (id === "inactive") S.inactiveOpen = !S.inactiveOpen; else S.open[id] = S.open[id] === false;
      renderNav(); return;
    }
    const item = event.target.closest(".pkm-tree-item");
    if (!item) return;
    if (item.dataset.conn) select(item.dataset.conn);
    else if (item.dataset.stored) selectStored(item.dataset.stored);
    else if (item.dataset.elsewhere) PKM.menu.context(item, roomItems(item), event.clientX ? event : undefined);
  }
  $("navBody").addEventListener("click", onNav);
  $("navBody").addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onNav(e); } });
  PKM.menu.bind($("navBody"), ".pkm-tree-item", roomItems);

  // Legacy room card actions (Open, Copy magic link, Refresh Key, Close; Rehost, Repair, Rename, Delete; Force Close).
  function roomItems(item) {
    if (item.dataset.conn) {
      const c = S.ov.connections.find(x => x.connection === item.dataset.conn);
      if (!c) return null;
      const items = [{ icon: "comment-discussion", label: PKM.t('chatroom.menu.open'), run: () => select(c.connection) }];
      if (c.kind === "hosted") items.push(
        { icon: "link", label: PKM.t('chatroom.room.copyLink'), run: () => copyInvite(c.roomId, "magicLink") },
        { icon: "copy", label: PKM.t('chatroom.room.copyInvite'), run: () => copyInvite(c.roomId, "message") },
        { icon: "copy", label: PKM.t('chatroom.menu.copyPath'), run: () => copyPath(c.roomId) },
        { icon: "edit", label: PKM.t('chatroom.menu.rename'), run: () => renameRoom(c.roomId, c.room) },
        { icon: "key", label: PKM.t('chatroom.menu.rotate'), run: () => rotate(c.roomId, c.room) },
        { separator: true },
        { icon: "close", label: PKM.t('chatroom.room.close'), danger: true, run: () => closeRoom(c) });
      else items.push({ separator: true }, { icon: "sign-out", label: PKM.t('chatroom.room.leave'), danger: true, run: () => leave(c) });
      return items;
    } else if (item.dataset.stored) {
      const r = S.ov.stored.find(x => x.roomId === item.dataset.stored);
      if (!r) return null;
      return [
        { icon: "play", label: PKM.t('chatroom.stored.rehost'), disabled: !r.canRehost, run: () => rehostRoom(r.roomId) },
        { icon: "copy", label: PKM.t('chatroom.menu.copyPath'), run: () => copyPath(r.roomId) },
        { icon: "tools", label: PKM.t('chatroom.stored.repair'), run: () => repair(r) },
        { icon: "edit", label: PKM.t('chatroom.menu.rename'), disabled: !r.canRehost, run: () => renameRoom(r.roomId, r.roomName) },
        { separator: true },
        { icon: "trash", label: PKM.t('chatroom.stored.delete'), danger: true, disabled: !r.canRehost, run: () => deleteStored(r) },
      ];
    } else if (item.dataset.elsewhere) {
      const r = S.ov.stored.find(x => x.roomId === item.dataset.elsewhere);
      if (!r) return null;
      return [
        { icon: "copy", label: PKM.t('chatroom.menu.copyPath'), run: () => copyPath(r.roomId) },
        { icon: "debug-disconnect", label: PKM.t('chatroom.stored.forceClose'), danger: true, disabled: !r.canForceClose, run: () => forceClose(r) },
      ];
    }
    return null;
  }

  // ── Actions on Rooms ──────────────────────────────────────────────────────────────────────────────────────────
  async function run(action, done) {
    if (S.busy) return;
    S.busy = true; document.body.classList.add("cr-busy");
    try { const result = await action(); if (done) toast(done); return result; }
    catch (e) { toast(errorText(e), true); }
    finally { S.busy = false; document.body.classList.remove("cr-busy"); await refresh(); }
  }
  async function copyInvite(roomId, part) {
    try { const invite = await api("rooms.invite", { roomId }); if (await copy(invite[part])) toast(PKM.t(part === "magicLink" ? "chatroom.copied.link" : "chatroom.copied.invite")); }
    catch (e) { toast(errorText(e), true); }
  }
  async function copyPath(roomId) { if (await copy(`pkm://chatroom/rooms/${encodeURIComponent(roomId)}`)) toast(PKM.t('chatroom.copied.path')); }
  async function renameRoom(roomId, current) {
    const answer = await dialog({ title: PKM.t('chatroom.rename.title'), fields: [{ id: "name", label: "chatroom.rename.label", value: current }], ok: "chatroom.rename.ok" });
    if (answer?.name?.trim() && answer.name.trim() !== current) await run(() => api("rooms.rename", { roomId, name: answer.name.trim() }));
  }
  async function rotate(roomId, name) {
    if (await confirm(PKM.t('chatroom.rotate.title', { room: name }), PKM.t('chatroom.rotate.text'), "chatroom.menu.rotate"))
      await run(() => api("rooms.rotateSecret", { roomId }), PKM.t('chatroom.rotate.done'));
  }
  async function closeRoom(c) {
    if (await confirm(PKM.t('chatroom.close.title', { room: c.room }), PKM.t('chatroom.close.text'), "chatroom.room.close"))
      await run(() => api("rooms.close", { roomId: c.roomId }));
  }
  async function leave(c) {
    if (c.kind === "hosted") return closeRoom(c);
    if (await confirm(PKM.t('chatroom.leave.title', { room: c.room }), PKM.t('chatroom.leave.text'), "chatroom.room.leave", true))
      await run(() => api("rooms.leave", { connection: c.connection }));
  }
  async function rehostRoom(roomId) {
    const result = await run(() => api("rooms.rehost", { roomId }));
    if (result?.connection) { S.want = { connection: result.connection }; await refresh(); }
  }
  async function repair(r) {
    if (await confirm(PKM.t('chatroom.repair.title', { room: r.roomName }), PKM.t('chatroom.repair.text'), "chatroom.stored.repair"))
      await run(() => api("rooms.repair", { roomId: r.roomId }), PKM.t('chatroom.repair.done'));
  }
  async function deleteStored(r) {
    if (await confirm(PKM.t('chatroom.delete.title', { room: r.roomName }), PKM.t('chatroom.delete.text'), "chatroom.stored.delete", true))
      await run(() => api("rooms.delete", { roomId: r.roomId }));
  }
  async function forceClose(r) {
    if (await confirm(PKM.t('chatroom.force.title', { room: r.roomName }), PKM.t('chatroom.force.text'), "chatroom.stored.forceClose", true))
      await run(() => api("rooms.forceClose", { roomId: r.roomId }));
  }

  // Host and join forms (legacy "Host a Room" / "Join room").
  const toggleForm = (id, button) => {
    const form = $(id), open = form.hidden;
    for (const [f, b] of [["hostForm", "hostToggle"], ["joinForm", "joinToggle"]]) { $(f).hidden = true; $(b).setAttribute("aria-expanded", "false"); }
    form.hidden = !open; $(button).setAttribute("aria-expanded", String(open));
    if (open) form.querySelector("input").focus();
  };
  $("hostToggle").addEventListener("click", () => {
    toggleForm("hostForm", "hostToggle");
    if (!$("hostRoom").value) $("hostRoom").value = S.ov?.defaults.room ?? "general";
    if (!$("hostName").value) $("hostName").value = S.ov?.defaults.user ?? "";
  });
  $("joinToggle").addEventListener("click", () => {
    toggleForm("joinForm", "joinToggle");
    if (!$("joinName").value) $("joinName").value = S.ov?.defaults.user ?? "";
  });
  $("genSecret").addEventListener("click", () => {
    const a = new Uint8Array(9); crypto.getRandomValues(a);
    $("hostSecret").value = [...a].map(b => b.toString(16).padStart(2, "0")).join("");
  });
  $("hostForm").addEventListener("submit", async e => {
    e.preventDefault();
    const port = Number.parseInt($("hostPort").value.trim(), 10);
    const args = { name: $("hostRoom").value.trim() || S.ov?.defaults.room || "general", user: $("hostName").value.trim() || undefined,
      secret: $("hostSecret").value.trim() || undefined, ...(Number.isInteger(port) && port > 0 ? { port } : {}), ...($("hostLocal").checked ? { host: "127.0.0.1" } : {}) };
    const created = await run(() => api("rooms.create", args));
    if (created?.connection) {
      $("hostForm").hidden = true; $("hostToggle").setAttribute("aria-expanded", "false"); $("hostSecret").value = "";
      S.want = { connection: created.connection }; await refresh();
    }
  });
  $("joinUrl").addEventListener("input", () => {
    const raw = $("joinUrl").value.trim();
    $("joinSecretWrap").hidden = raw.startsWith("pkchat:");
    const m = raw.match(/^wss?:\/\/[^/]+\/(.+)$/i);
    if (m && !$("joinRoom").value.trim()) { try { $("joinRoom").value = decodeURIComponent(m[1]); } catch { $("joinRoom").value = m[1]; } }
  });
  $("joinForm").addEventListener("submit", async e => {
    e.preventDefault();
    const raw = $("joinUrl").value.trim(), user = $("joinName").value.trim() || undefined;
    let args;
    if (raw.startsWith("pkchat:")) args = { magicLink: raw, user };
    else {
      const m = raw.match(/^(wss?:\/\/[^/]+)(?:\/(.+))?$/i);
      if (!m) { toast(PKM.t('chatroom.join.needUrl'), true); return; }
      const secret = $("joinSecret").value.trim();
      if (!secret) { toast(PKM.t('chatroom.join.needSecret'), true); return; }
      let room = $("joinRoom").value.trim();
      if (!room && m[2]) { try { room = decodeURIComponent(m[2]); } catch { room = m[2]; } }
      args = { url: m[1], room: room || S.ov?.defaults.room || "general", secret, user };
    }
    const joined = await run(() => api("rooms.join", args));
    if (joined?.connection) {
      $("joinSecret").value = ""; $("joinForm").hidden = true; $("joinToggle").setAttribute("aria-expanded", "false");
      S.want = { connection: joined.connection }; await refresh();
    }
  });
  $("refresh").addEventListener("click", refresh);
  $("stopHub").addEventListener("click", async () => {
    if (await confirm(PKM.t('chatroom.hub.stopTitle'), PKM.t('chatroom.hub.stopText'), "chatroom.hub.stop", true)) await run(() => api("hub.stop"));
  });
  $("closeAll").addEventListener("click", async () => {
    if (!(await confirm(PKM.t('chatroom.hub.closeAllTitle'), PKM.t('chatroom.hub.closeAllText'), "chatroom.hub.closeAll", true))) return;
    await run(async () => { for (const room of S.ov.hosted) await api("rooms.close", { roomId: room.roomId }); });
  });

  // ── Selection ─────────────────────────────────────────────────────────────────────────────────────────────────
  function select(id) {
    if (S.sel && S.sel !== id) saveDraft();
    const changed = S.sel !== id;
    S.sel = id; S.stored = null;
    if (changed) {
      S.messages = []; S.ids = new Set(); S.members = []; S.meetings = null; S.quote = null; S.proto = {}; S.follow = true;
      $("log").innerHTML = "";
      restoreDraft();
    }
    renderNav(); renderMain(); void refreshRoom();
  }
  function selectStored(roomId) {
    if (S.sel) saveDraft();
    S.sel = null; S.stored = roomId; S.inactiveOpen = true;
    renderNav(); renderMain();
  }

  function renderMain() {
    const c = conn();
    $("emptyPane").hidden = !!c || !!S.stored;
    $("roomPane").hidden = !c;
    $("storedPane").hidden = !S.stored || !!c;
    if (S.stored && !c) renderStored();
    if (!c) return;
    const connected = c.status === "connected";
    $("roomDot").className = `pkm-dot ${STATUS_DOT[c.status] ?? "idle"}`;
    $("roomDot").title = statusText(c.status);
    $("roomTitle").textContent = c.detail ? PKM.t('chatroom.room.titleDetail', { room: c.room, detail: c.detail }) : c.room;
    $("roomKind").textContent = PKM.t(c.kind === "hosted" ? "chatroom.room.hosted" : "chatroom.room.joinedAs", { user: c.user });
    $("addAgent").hidden = !isHost(); $("copyLink").hidden = !isHost();
    $("leave").title = PKM.t(isHost() ? "chatroom.room.closeTitle" : "chatroom.room.leave");
    $("leave").firstElementChild.className = `codicon codicon-${isHost() ? "close" : "sign-out"}`;
    $("modeSeg").hidden = !isHost();
    $("leadWrap").hidden = !isHost() || S.mode !== "discuss";
    const muted = c.selfMuted;
    $("input").disabled = !connected || muted;
    $("recipientInput").disabled = !connected || muted;
    $("input").placeholder = PKM.t(muted ? "chatroom.input.muted" : "chatroom.input.placeholder");
    updateSend();
    $("roomBody").classList.toggle("no-side", !S.showMembers);
    $("membersToggle").setAttribute("aria-pressed", String(S.showMembers));
  }

  function renderStored() {
    const r = S.ov.stored.find(x => x.roomId === S.stored);
    if (!r) { $("storedPane").innerHTML = ""; return; }
    const name = esc(r.roomName), msgs = t('chatroom.stored.messages', { n: r.messageCount ?? 0 }), when = r.updatedAt ? t('chatroom.stored.updated', { when: dateTime(r.updatedAt) }) : "";
    const reason = r.unavailableReason ? `<p class="pkm-error">${esc(r.unavailableReason)}</p>` : "";
    const off = r.canRehost ? "" : "disabled", rid = esc(r.roomId);
    const rehost = t('chatroom.stored.rehost'), repairText = t('chatroom.stored.repair'), renameText = t('chatroom.menu.rename'), del = t('chatroom.stored.delete'), path = t('chatroom.menu.copyPath');
    const head = t('chatroom.stored.title'), hint = t('chatroom.stored.hint');
    $("storedPane").innerHTML = `<div class="pkm-card cr-stored-card"><div class="pkm-section-head"><span class="pkm-dot idle"></span><h2>${name}</h2><span class="pkm-chip">${head}</span></div>
      <p class="pkm-muted">${msgs} · ${when}</p><p class="pkm-muted">${hint}</p>${reason}
      <div class="pkm-toolbar"><button class="pkm-btn primary" data-act="rehost" data-room="${rid}" ${off}><span class="codicon codicon-play"></span><span>${rehost}</span></button>
      <button class="pkm-btn" data-act="rename" ${off}><span class="codicon codicon-edit"></span><span>${renameText}</span></button>
      <button class="pkm-btn" data-act="repair"><span class="codicon codicon-tools"></span><span>${repairText}</span></button>
      <button class="pkm-btn" data-act="path"><span class="codicon codicon-copy"></span><span>${path}</span></button>
      <button class="pkm-btn danger" data-act="delete" ${off}><span class="codicon codicon-trash"></span><span>${del}</span></button></div></div>`;
  }
  $("storedPane").addEventListener("click", e => {
    const b = e.target.closest("[data-act]"), r = S.ov?.stored.find(x => x.roomId === S.stored);
    if (!b || !r) return;
    ({ rehost: () => rehostRoom(r.roomId), rename: () => renameRoom(r.roomId, r.roomName), repair: () => repair(r), path: () => copyPath(r.roomId), delete: () => deleteStored(r) })[b.dataset.act]?.();
  });

  // ── The selected Room: messages, members, meetings ──────────────────────────────────────────────────────────
  let roomToken = 0;
  async function refreshRoom() {
    const c = conn(), mine = ++roomToken;
    if (!c) return;
    try {
      const last = S.messages.at(-1)?.id;
      const [list, members] = await Promise.all([
        api("messages.list", { connection: c.connection, limit: 1000, ...(last ? { after: last } : {}) }),
        api("members.list", { connection: c.connection }),
      ]);
      if (mine !== roomToken || S.sel !== c.connection) return;
      const fresh = list.messages.filter(m => !S.ids.has(m.id));
      S.members = members.members;
      Chatroom.setMentionNames({ me: c.user.toLocaleLowerCase(), names: S.members.map(m => m.user.toLocaleLowerCase()) });
      for (const m of fresh) { S.ids.add(m.id); if (!m.system && typeof m.text === "string" && m.text.startsWith(PKMX)) trackProto(m.text); else S.messages.push(m); }
      if (S.messages.length > 5000) S.messages.splice(0, S.messages.length - 5000);
      updateReceipts(list.messages);
      appendMessages(fresh.filter(m => m.system || !String(m.text).startsWith(PKMX)));
      S.seen[c.connection] = c.messageCount;
      if (isHost() || S.meetingOpen) { const m = await api("meetings.get", { roomId: c.roomId }).catch(() => null); if (mine === roomToken) S.meetings = m; }
      renderMembers(); updateRecipients(); renderLead();
      if (S.meetingOpen) renderMeeting();
    } catch (e) { if (mine === roomToken) toast(errorText(e), true); }
  }
  function trackProto(text) {
    let f; try { f = JSON.parse(text.slice(PKMX.length)); } catch { return; }
    if (!f?.t) return;
    const who = f.from;
    if (f.t === "open") S.proto = who ? { [who]: "engaged" } : {};
    else if (f.t === "start") for (const n of Object.keys(f.meta?.roster ?? {})) S.proto[n] = "standby";
    else if (f.t === "turn") S.proto[who] = f.kind === "ack" ? "working" : f.kind === "result" ? "standby" : "engaged";
    else if (f.t === "state") { const st = f.meta?.state; if (st === "idle" || st === "left") delete S.proto[who]; else if (st) S.proto[who] = st; }
    else if (["end", "end_ack", "rst"].includes(f.t)) S.proto = {};
  }

  // Messages
  const log = $("log");
  const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight <= 40;
  log.addEventListener("scroll", () => { S.follow = nearBottom(); $("jumpLatest").hidden = S.follow; }, { passive: true });
  $("jumpLatest").addEventListener("click", () => { S.follow = true; log.scrollTop = log.scrollHeight; $("jumpLatest").hidden = true; });
  const byId = id => S.messages.find(m => m.id === id);
  function messageHtml(m) {
    const c = conn();
    if (m.system) { const text = esc(m.text); return `<div class="pkm-message system" data-id="${esc(m.id)}">${text}</div>`; }
    const me = c?.user ?? "", mine = m.from === me, agent = m.kind === "agent";
    const atMe = !mine && (m.recipients ?? []).some(r => ["all", "everyone", me.toLocaleLowerCase()].includes(String(r).toLocaleLowerCase()));
    const cls = `pkm-message room${mine ? " mine" : ""}${atMe ? " mention" : ""}`;
    const member = S.members.find(x => x.user === m.from);
    const avatar = agent ? `<span class="pkm-avatar agent"><span class="codicon codicon-hubot"></span></span>` : `<span class="pkm-avatar${member?.host ? " host" : ""}">${esc(initials(m.from))}</span>`;
    const role = agent ? `<span class="pkm-chip">${t('chatroom.member.agent')}</span>` : member?.host ? `<span class="pkm-chip">${t('chatroom.member.host')}</span>` : "";
    const to = (m.recipients ?? []).length ? `<span>${t('chatroom.msg.to', { names: m.recipients.join(", ") })}</span>` : "";
    const modeText = m.mode && m.mode !== "ask" ? esc(dyn("chatroom.mode.", m.mode)) : "";
    const mode = modeText ? `<span>${modeText}</span>` : "";
    const policy = m.replyPolicy === "none" ? `<span>${t('chatroom.msg.noReply')}</span>` : "";
    const receipt = mine && m.receipt ? `<span data-receipt="${esc(m.id)}" title="${t('chatroom.msg.receiptTitle')}">✓ ${Number(m.receipt.read)}/${Number(m.receipt.total)}</span>` : "";
    const quoted = m.replyToMessageId ? byId(m.replyToMessageId) : null;
    const quotedText = quoted ? esc(String(quoted.text).replace(/\s+/g, " ").slice(0, 80)) : "", jumpTitle = t('chatroom.msg.jumpQuoted'), replyTo = t('chatroom.msg.replyTo', { name: quoted?.from ?? "…" }), refId = esc(m.replyToMessageId ?? "");
    const ref = m.replyToMessageId ? `<button type="button" class="pkm-message-ref" data-jump="${refId}" title="${jumpTitle}"><span class="codicon codicon-reply"></span><span>${replyTo}</span><span>${quotedText}</span></button>` : "";
    const actions = `<span class="pkm-message-actions"><button class="pkm-btn icon" data-act="quote" title="${t('chatroom.msg.quote')}"><span class="codicon codicon-reply"></span></button><button class="pkm-btn icon" data-act="open" title="${t('chatroom.msg.open')}"><span class="codicon codicon-screen-full"></span></button><button class="pkm-btn icon" data-act="copy" title="${t('chatroom.msg.copy')}"><span class="codicon codicon-copy"></span></button></span>`;
    const from = esc(m.from), when = time(m.ts), full = esc(dateTime(m.ts)), body = md(m.text), id = esc(m.id);
    return `<div class="${cls}" data-id="${id}" tabindex="-1">${avatar}<div class="pkm-message-head"><strong>${from}</strong>${role}<time title="${full}">${when}</time>${to}${mode}${policy}${receipt}${actions}</div>${ref}<div class="pkm-message-body pkm-prose">${body}</div></div>`;
  }
  function appendMessages(list) {
    if (!list.length) return;
    const follow = S.follow;
    log.insertAdjacentHTML("beforeend", list.map(messageHtml).join(""));
    while (log.children.length > 1000) log.firstElementChild.remove();
    if (follow) log.scrollTop = log.scrollHeight; else $("jumpLatest").hidden = false;
    if ($("findInput").value) runFind(true);
  }
  function repaintMessages() { log.innerHTML = S.messages.slice(-1000).map(messageHtml).join(""); if (S.follow) log.scrollTop = log.scrollHeight; }
  function updateReceipts(list) {
    for (const m of list) {
      if (!m.receipt) continue;
      const known = byId(m.id); if (known) known.receipt = m.receipt;
      const el = log.querySelector(`[data-receipt="${CSS.escape(m.id)}"]`);
      if (el) el.textContent = `✓ ${Number(m.receipt.read)}/${Number(m.receipt.total)}`;
    }
  }
  log.addEventListener("click", e => {
    const jump = e.target.closest("[data-jump]");
    if (jump) { jumpTo(jump.dataset.jump); return; }
    const b = e.target.closest("[data-act]"), row = e.target.closest(".pkm-message[data-id]");
    if (!b || !row) return;
    const m = byId(row.dataset.id);
    if (!m) return;
    if (b.dataset.act === "quote") quote(m); else if (b.dataset.act === "open") viewMessage(m); else copyMessage(m);
  });
  log.addEventListener("dblclick", e => { const row = e.target.closest(".pkm-message[data-id]"); if (row && !e.target.closest("button,a")) { const m = byId(row.dataset.id); if (m && !m.system) viewMessage(m); } });
  PKM.menu.bind(log, ".pkm-message[data-id]", row => {
    const m = byId(row.dataset.id);
    if (!m || m.system) return null;
    return [
      { icon: "reply", label: PKM.t('chatroom.msg.quote'), run: () => quote(m) },
      { icon: "screen-full", label: PKM.t('chatroom.msg.open'), run: () => viewMessage(m) },
      { icon: "copy", label: PKM.t('chatroom.msg.copy'), run: () => copyMessage(m) },
    ];
  });
  // Meetings (Meeting history, its Trash) and Agents in the room: their row buttons as a context menu.
  PKM.menu.bind(document.body, "[data-meeting], [data-agent], .pkm-list > li", row => row.querySelector(".pkm-row-actions") ? PKM.menu.buttons(row) : null);
  function jumpTo(id) {
    const el = log.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("focus"); setTimeout(() => el.classList.remove("focus"), 1800);
  }
  async function copyMessage(m) { if (await copy(m.text ?? "")) toast(PKM.t('chatroom.copied.message')); }
  async function viewMessage(m) {
    const title = PKM.t('chatroom.viewer.title', { from: m.from, when: dateTime(m.ts) }), body = md(m.text);
    const box = await dialog({ title, wide: true, ok: "chatroom.msg.copy", body: `<div class="pkm-prose cr-viewer">${body}</div>` });
    if (box) copyMessage(m);
  }

  // Find (legacy find control: case, regex, previous / next)
  function runFind(keep) {
    const q = $("findInput").value, f = S.find;
    log.querySelectorAll(".cr-hit").forEach(el => el.classList.remove("cr-hit", "focus"));
    let test = () => false;
    if (q) {
      try { const re = f.regex ? new RegExp(q, f.case ? "" : "i") : null; test = text => re ? re.test(text) : (f.case ? text.includes(q) : text.toLocaleLowerCase().includes(q.toLocaleLowerCase())); $("findInput").removeAttribute("aria-invalid"); }
      catch { $("findInput").setAttribute("aria-invalid", "true"); }
    }
    f.hits = q ? [...log.querySelectorAll(".pkm-message[data-id]")].filter(el => { const m = byId(el.dataset.id); return m && !m.system && test(String(m.text)); }) : [];
    f.hits.forEach(el => el.classList.add("cr-hit"));
    f.i = f.hits.length ? (keep && f.i >= 0 ? Math.min(f.i, f.hits.length - 1) : f.hits.length - 1) : -1;
    showHit(!keep);
  }
  function showHit(scroll) {
    const f = S.find;
    $("findCount").textContent = `${f.hits.length ? f.i + 1 : 0}/${f.hits.length}`;
    f.hits.forEach((el, i) => el.classList.toggle("focus", i === f.i));
    if (scroll && f.hits[f.i]) { S.follow = false; f.hits[f.i].scrollIntoView({ block: "center" }); }
  }
  const step = d => { const f = S.find; if (!f.hits.length) return; f.i = (f.i + d + f.hits.length) % f.hits.length; showHit(true); };
  $("findInput").addEventListener("input", () => runFind(false));
  $("findInput").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); } if (e.key === "Escape") closeFind(); });
  $("findPrev").addEventListener("click", () => step(-1));
  $("findNext").addEventListener("click", () => step(1));
  for (const [id, key] of [["findCase", "case"], ["findRegex", "regex"]]) $(id).addEventListener("click", () => { S.find[key] = !S.find[key]; $(id).setAttribute("aria-pressed", String(S.find[key])); runFind(false); });
  function closeFind() { $("findBar").hidden = true; $("findToggle").setAttribute("aria-pressed", "false"); $("findInput").value = ""; runFind(false); }
  $("findClose").addEventListener("click", closeFind);
  $("findToggle").addEventListener("click", () => { if (!$("findBar").hidden) return closeFind(); $("findBar").hidden = false; $("findToggle").setAttribute("aria-pressed", "true"); $("findInput").focus(); });

  // ── Members and managed agents ────────────────────────────────────────────────────────────────────────────────
  function renderMembers() {
    const c = conn(); if (!c) return;
    const host = isHost();
    const managed = (S.ov.agents ?? []).filter(a => a.roomId === c.roomId && host);
    const managedNames = new Set(managed.map(a => a.name.toLocaleLowerCase()));
    const visible = host ? S.members.filter(m => !managedNames.has(m.user.toLocaleLowerCase())) : S.members;
    const lead = S.meetings?.current?.status === "active" ? String(S.meetings.current.lead ?? "").toLocaleLowerCase() : "";
    const here = visible.filter(m => m.present !== false), gone = visible.filter(m => m.present === false);
    $("memberCount").textContent = String(here.length + managed.length);
    const leadIcon = name => lead && name.toLocaleLowerCase() === lead ? `<span class="codicon codicon-notebook cr-lead-icon" title="${t('chatroom.member.leadTitle')}"></span>` : "";
    const stateChip = state => {
      if (!state || state === "idle") return "";
      const tone = STATE_DOT[state] === "ok" || STATE_DOT[state] === "warn" ? STATE_DOT[state] : "info", label = esc(dyn("chatroom.state.", state));
      return `<span class="pkm-chip cr-nowrap ${tone}">${label}</span>`;
    };
    const row = m => {
      const present = m.present !== false, agent = m.kind === "agent";
      const state = present && agent ? (S.proto[m.user] ?? m.runtimeState ?? "idle") : "";
      const dot = !present ? "idle" : agent ? STATE_DOT[state] ?? "idle" : "ok";
      const kind = m.host ? "chatroom.member.hostVia" : agent ? "chatroom.member.agentVia" : m.kind === "browser" ? "chatroom.member.browserVia" : "chatroom.member.humanVia";
      const tip = [PKM.t('chatroom.member.fullName', { name: m.user }), PKM.t(kind), m.participantId ? PKM.t('chatroom.member.participant', { id: m.participantId }) : "",
        m.sid ? PKM.t('chatroom.member.identity', { id: m.sid }) : "", present ? PKM.t('chatroom.member.present') : PKM.t('chatroom.member.lastSeen', { when: m.lastSeen ? ago(m.lastSeen) : "?" }),
        state ? dyn("chatroom.state.", state + "Title") : "", m.role ? PKM.t('chatroom.member.roleIs', { role: m.role }) : ""].filter(Boolean).join("\n");
      const avatar = agent ? `<span class="pkm-avatar small agent"><span class="codicon codicon-hubot"></span></span>` : `<span class="pkm-avatar small${m.host ? " host" : ""}">${esc(initials(m.user))}</span>`;
      const badges = [m.host ? `<span class="codicon codicon-home" title="${t('chatroom.member.host')}"></span>` : "", m.muted ? `<span class="codicon codicon-mute" title="${t('chatroom.member.mutedTitle')}"></span>` : "",
        m.verified === false ? `<span class="codicon codicon-warning" title="${t('chatroom.member.unverified')}"></span>` : ""].join("");
      const role = m.role ? `<span class="pkm-chip">${esc(m.role)}</span>` : "";
      let actions = "";
      if (host && !m.host) {
        const mute = !present ? "" : m.muted ? `<button class="pkm-btn icon" data-mod="unmute" title="${t('chatroom.mod.unmute')}"><span class="codicon codicon-unmute"></span></button>` : `<button class="pkm-btn icon" data-mod="mute" title="${t('chatroom.mod.mute')}"><span class="codicon codicon-mute"></span></button>`;
        actions = `<span class="pkm-row-actions">${mute}<button class="pkm-btn icon" data-mod="edit" title="${t('chatroom.mod.edit')}"><span class="codicon codicon-edit"></span></button><button class="pkm-btn icon" data-mod="kick" title="${t('chatroom.mod.kick')}"><span class="codicon codicon-circle-slash"></span></button></span>`;
      }
      const user = esc(m.user), pid = esc(m.participantId ?? ""), title = esc(tip), cls = present ? "" : "cr-gone";
      return `<li class="${cls}" data-user="${user}" data-pid="${pid}" title="${title}"><span class="pkm-dot ${dot}"></span>${avatar}<span class="pkm-title">${user}</span>${leadIcon(m.user)}${badges}${role}${stateChip(state)}${actions}</li>`;
    };
    const agentRow = a => {
      const status = String(a.status ?? ""), state = status.startsWith("error") ? "error" : a.current || status.startsWith("queued") || status.startsWith("working") ? "thinking" : status.startsWith("reply") ? "sending" : "standby";
      const dot = state === "error" ? "err" : STATE_DOT[state];
      const chip = state === "error" ? `<span class="pkm-chip err" title="${esc(status)}">${t('chatroom.state.error')}</span>` : stateChip(state);
      const waiting = status.includes("awaiting-approval") ? `<span class="pkm-chip warn" title="${t('chatroom.agent.approvalTitle')}">${t('chatroom.agent.approval')}</span>` : "";
      const role = a.role ? `<span class="pkm-chip">${esc(a.role)}</span>` : "", name = esc(a.name), id = esc(a.id), title = esc(status);
      return `<li data-agent="${id}" title="${title}"><span class="pkm-dot ${dot}"></span><span class="pkm-avatar small agent"><span class="codicon codicon-hubot"></span></span><span class="pkm-title">${name}</span>${leadIcon(a.name)}${role}${waiting}${chip}
        <span class="pkm-row-actions"><button class="pkm-btn icon" data-agent-remove="${id}" title="${t('chatroom.agent.remove')}"><span class="codicon codicon-circle-slash"></span></button></span></li>`;
    };
    const parts = [];
    if (managed.length) { const head = t('chatroom.members.managed'), list = managed.map(agentRow).join(""); parts.push(`<h4 class="cr-sub">${head}</h4><ul class="pkm-list">${list}</ul>`); }
    if (here.length) { const list = here.map(row).join(""); parts.push(`<ul class="pkm-list">${list}</ul>`); }
    if (gone.length) { const head = t('chatroom.earlier'), list = gone.map(row).join(""); parts.push(`<h4 class="cr-sub">${head}</h4><ul class="pkm-list">${list}</ul>`); }
    $("members").innerHTML = parts.join("") || `<p class="pkm-muted">${t('chatroom.members.none')}</p>`;
  }
  $("members").addEventListener("click", async e => {
    const c = conn(); if (!c) return;
    const remove = e.target.closest("[data-agent-remove]");
    if (remove) {
      const agent = S.ov.agents.find(a => a.id === remove.dataset.agentRemove);
      if (agent && await confirm(PKM.t('chatroom.agent.removeTitle', { name: agent.name }), PKM.t('chatroom.agent.removeText'), "chatroom.agent.remove", true))
        await run(() => api("agents.remove", { id: agent.id }));
      return;
    }
    const b = e.target.closest("[data-mod]"), row = e.target.closest("li[data-user]");
    if (!b || !row) return;
    const member = S.members.find(m => m.user === row.dataset.user && (m.participantId ?? "") === row.dataset.pid);
    if (!member) return;
    const target = member.participantId ? `participant:${member.participantId}` : member.user;
    const action = b.dataset.mod;
    if (action === "edit") {
      const answer = await dialog({ title: PKM.t('chatroom.mod.editTitle', { name: member.user }), ok: "chatroom.save",
        fields: [{ id: "name", label: "chatroom.mod.name", value: member.user }, { id: "role", label: "chatroom.mod.role", value: member.role ?? "", placeholder: "chatroom.mod.roleHint" }] });
      if (answer) await run(() => api("admin", { connection: c.connection, action: "edit", target, name: answer.name.trim() || member.user, role: answer.role.trim() }));
      return;
    }
    if (action === "kick" && !(await confirm(PKM.t('chatroom.mod.kickTitle', { name: member.user }), PKM.t('chatroom.mod.kickText'), "chatroom.mod.kick", true))) return;
    await run(() => api("admin", { connection: c.connection, action, target }));
  });
  $("membersToggle").addEventListener("click", () => { S.showMembers = !S.showMembers; renderMain(); });
  $("renameSelf").addEventListener("click", async () => {
    const c = conn(); if (!c) return;
    const answer = await dialog({ title: PKM.t('chatroom.room.renameSelf'), fields: [{ id: "name", label: "chatroom.mod.name", value: c.user }], ok: "chatroom.rename.ok" });
    const name = answer?.name?.trim();
    if (name && name !== c.user && c.participantId) await run(() => api("admin", { connection: c.connection, action: "rename", target: `participant:${c.participantId}`, name }));
  });
  $("addAgent").addEventListener("click", async () => {
    const c = conn(); if (!c) return;
    let models;
    try { models = await api("agents.models"); } catch (e) { toast(errorText(e), true); return; }
    const options = models.providers.flatMap(p => p.models.map(m => ({ value: JSON.stringify({ provider: p.provider, id: m.id }), label: `${p.label} · ${m.label}` })));
    if (!models.available || !options.length) { toast(PKM.t('chatroom.agent.noModels'), true); return; }
    const answer = await dialog({ title: PKM.t('chatroom.agent.addTitle'), text: PKM.t('chatroom.agent.addText'), ok: "chatroom.agent.addOk", fields: [
      { id: "model", label: "chatroom.agent.model", type: "select", options, value: options[0].value },
      { id: "name", label: "chatroom.agent.name", placeholder: "chatroom.agent.nameHint" },
      { id: "role", label: "chatroom.mod.role", placeholder: "chatroom.mod.roleHint" }] });
    if (!answer) return;
    const name = answer.name.trim();
    if (!name) { toast(PKM.t('chatroom.agent.needName'), true); return; }
    if (S.members.some(m => m.user.toLocaleLowerCase() === name.toLocaleLowerCase())) { toast(PKM.t('chatroom.agent.duplicate', { name }), true); return; }
    await run(() => api("agents.add", { connection: c.connection, name, role: answer.role.trim() || undefined, model: JSON.parse(answer.model) }), PKM.t('chatroom.agent.added', { name }));
  });
  $("copyLink").addEventListener("click", () => { const c = conn(); if (c) copyInvite(c.roomId, "magicLink"); });
  $("leave").addEventListener("click", () => { const c = conn(); if (c) leave(c); });
  $("roomMenu").addEventListener("click", e => {
    const c = conn(); if (!c) return;
    const host = c.kind === "hosted";
    menu(undefined, undefined, [
      { icon: "copy", label: PKM.t('chatroom.menu.copyPath'), run: () => copyPath(c.roomId ?? c.room) },
      ...(host ? [
        { icon: "copy", label: PKM.t('chatroom.room.copyInvite'), run: () => copyInvite(c.roomId, "message") },
        { icon: "edit", label: PKM.t('chatroom.menu.rename'), run: () => renameRoom(c.roomId, c.room) },
        { icon: "key", label: PKM.t('chatroom.menu.rotate'), run: () => rotate(c.roomId, c.room) },
      ] : []),
      { separator: true },
      host ? { icon: "close", label: PKM.t('chatroom.room.close'), danger: true, run: () => closeRoom(c) } : { icon: "sign-out", label: PKM.t('chatroom.room.leave'), danger: true, run: () => leave(c) },
    ], e.currentTarget);
  });
  // Legacy "Chat History" export: the loaded messages as Markdown, copied (sandboxed views cannot save files).
  $("exportHistory").addEventListener("click", async () => {
    const c = conn(); if (!c) return;
    const lines = [`# ${c.room}`, ""];
    for (const m of S.messages) lines.push(m.system ? `> ${m.text}` : `**${m.from}** · ${new Date(m.ts).toISOString()}${m.recipients?.length ? ` → ${m.recipients.join(", ")}` : ""}\n\n${m.text}`, "");
    if (await copy(lines.join("\n"))) toast(PKM.t('chatroom.copied.history', { n: S.messages.length }));
  });

  // ── Composer: recipients, mode, quote, draft, send ────────────────────────────────────────────────────────────
  const input = $("input"), rInput = $("recipientInput"), pop = $("mentionPop");
  const low = s => String(s ?? "").toLocaleLowerCase();
  const validNames = () => {
    const map = new Map(S.members.map(m => [low(m.user), m.user]));
    if (isHost()) { map.set("all", "all"); map.set("everyone", "all"); }
    return map;
  };
  /** @names written in the body (outside code and quotes), resolved to members (legacy chatStructuredRecipientNames). */
  function bodyNames(text) {
    const valid = validNames(), names = [];
    const source = String(text ?? "").replace(/```[\s\S]*?```|`[^`]*`/g, m => " ".repeat(m.length)).split("\n").map(l => /^\s*>/.test(l) ? "" : l).join("\n");
    const aliases = [...new Set(valid.values())].filter(n => !/\s/.test(n)).sort((a, b) => b.length - a.length);
    for (let i = 0; i < source.length; i++) {
      if (source[i] !== "@" || (i > 0 && /[\p{L}\p{N}_@]/u.test(source[i - 1]))) continue;
      let found = "";
      if (source[i + 1] === '"') { const close = source.indexOf('"', i + 2); if (close > i + 2) found = valid.get(low(source.slice(i + 2, close))) ?? ""; }
      else found = aliases.find(n => low(source.slice(i + 1, i + 1 + n.length)) === low(n) && !/[\p{L}\p{N}_-]/u.test(source[i + 1 + n.length] ?? "")) ?? "";
      if (found && !names.some(x => low(x) === low(found))) names.push(found);
    }
    return names;
  }
  /** Legacy default recipients: the Host keeps addressing whom they addressed last (else everyone); a guest the Host. */
  function defaultNames() {
    const c = conn(); if (!c) return [];
    if (!isHost()) { const host = S.members.find(m => m.host && m.present !== false); return host ? [host.user] : []; }
    const valid = new Map(S.members.filter(m => m.present !== false && m.user !== c.user).map(m => [low(m.user), m.user]));
    const previous = [...S.messages].reverse().find(m => !m.system && m.from === c.user && (m.recipients ?? []).length);
    if (previous) {
      if (previous.recipients.some(n => ["all", "everyone"].includes(low(n)))) return ["all"];
      const carried = [...new Set(previous.recipients.map(n => valid.get(low(n))).filter(Boolean))];
      if (carried.length) return carried;
    }
    return ["all"];
  }
  function recipients() {
    const c = conn(); if (!c || input.value.trimStart().startsWith("/")) return [];
    const explicit = bodyNames(input.value), inherited = defaultNames();
    const base = explicit.length && inherited.includes("all") ? [] : inherited;
    const removed = new Set(S.removed.map(low));
    const names = [...base, ...S.manual, ...explicit].filter(n => !removed.has(low(n))).filter((n, i, all) => all.findIndex(x => low(x) === low(n)) === i);
    if (!isHost()) return names;
    if (names.includes("all")) return ["all"];
    const audience = S.members.filter(m => m.user !== c.user).map(m => low(m.user));
    return audience.length && audience.every(n => names.some(x => low(x) === n)) ? ["all"] : names;
  }
  const token = name => name === "all" || /^[\p{L}\p{N}_][\p{L}\p{N}_-]{0,59}$/u.test(name) ? `@${name}` : `@"${name.replace(/"/g, "")}"`;
  function updateRecipients() {
    const names = recipients();
    $("recipientRow").classList.toggle("cr-slash", input.value.trimStart().startsWith("/"));
    const chips = names.map(n => { const label = esc(token(n)), name = esc(n), remove = t('chatroom.recipient.remove', { name: n }); return `<span class="pkm-chip on" data-name="${name}">${label}<button type="button" class="cr-chip-x" data-remove="${name}" title="${remove}" aria-label="${remove}"><span class="codicon codicon-close"></span></button></span>`; }).join("");
    if ($("recipientChips").innerHTML !== chips) $("recipientChips").innerHTML = chips;
    updateSend();
  }
  $("recipientChips").addEventListener("click", e => {
    const b = e.target.closest("[data-remove]"); if (!b) return;
    const name = b.dataset.remove;
    S.manual = S.manual.filter(n => low(n) !== low(name));
    if (!S.removed.some(n => low(n) === low(name))) S.removed.push(name);
    updateRecipients(); saveDraft();
  });
  function candidates(filter) {
    const c = conn(), f = low(filter);
    const list = isHost() ? [{ name: "all", icon: "broadcast", sub: PKM.t('chatroom.recipient.everyone') }] : [];
    const seen = new Set();
    for (const m of [...S.members].sort((a, b) => (a.present === false) - (b.present === false))) {
      if (m.user === c?.user || seen.has(low(m.user))) continue;
      seen.add(low(m.user));
      const away = m.present === false, role = m.host ? PKM.t('chatroom.member.host') : m.kind === "agent" ? PKM.t('chatroom.member.agent') : m.kind === "browser" ? PKM.t('chatroom.member.browser') : "";
      list.push({ name: m.user, icon: away ? "circle-slash" : m.host ? "home" : m.kind === "agent" ? "hubot" : m.kind === "browser" ? "globe" : "account",
        sub: away ? (role ? PKM.t('chatroom.recipient.awayRole', { role }) : PKM.t('chatroom.recipient.away')) : role });
    }
    return list.filter(x => !f || low(x.name).startsWith(f));
  }
  const COMMANDS = [{ cmd: "/stop", args: " ", sub: "chatroom.cmd.stop" }, { cmd: "/leave", args: "", sub: "chatroom.cmd.leave" }];
  let popState = null;   // { mode: "body" | "recipient" | "command", start, end, items, sel }
  function showPop(state) {
    if (!state.items.length) return hidePop();
    popState = { ...state, sel: 0 };
    pop.innerHTML = state.items.map((x, i) => {
      const icon = esc(x.icon), label = esc(x.label), sub = esc(x.sub ?? ""), sel = i ? "" : "sel";
      return `<button type="button" class="${sel}" data-i="${i}"><span class="codicon codicon-${icon}"></span><span>${label}</span><span class="pkm-muted cr-pop-sub">${sub}</span></button>`;
    }).join("");
    pop.hidden = false;
  }
  function hidePop() { pop.hidden = true; pop.innerHTML = ""; popState = null; }
  function movePop(d) {
    if (!popState) return;
    popState.sel = (popState.sel + d + popState.items.length) % popState.items.length;
    pop.querySelectorAll("button").forEach((b, i) => b.classList.toggle("sel", i === popState.sel));
    pop.querySelectorAll("button")[popState.sel]?.scrollIntoView({ block: "nearest" });
  }
  function pickPop(i = popState?.sel ?? 0) {
    const st = popState, item = st?.items[i]; if (!item) return;
    hidePop();
    if (st.mode === "recipient") {
      if (!S.manual.some(n => low(n) === low(item.name))) S.manual.push(item.name);
      S.removed = S.removed.filter(n => low(n) !== low(item.name));
      rInput.value = ""; updateRecipients(); saveDraft(); input.focus(); return;
    }
    const insert = st.mode === "command" ? item.label + item.args : `${token(item.name)} `;
    const lead = st.mode === "body" && st.start > 0 && !/\s/.test(input.value[st.start - 1]) ? " " : "";
    input.value = input.value.slice(0, st.start) + lead + insert + input.value.slice(st.end);
    const pos = st.start + lead.length + insert.length;
    input.setSelectionRange(pos, pos); input.focus(); onBody();
  }
  pop.addEventListener("mousedown", e => e.preventDefault());
  pop.addEventListener("click", e => { const b = e.target.closest("button[data-i]"); if (b) pickPop(Number(b.dataset.i)); });
  const mentionItems = f => candidates(f).map(x => ({ ...x, label: `@${x.name}` }));
  function suggest() {
    const caret = input.selectionStart, upto = input.value.slice(0, caret);
    const cmd = upto.match(/^\/([a-z_]*)$/i);
    if (cmd) return showPop({ mode: "command", start: 0, end: caret, items: COMMANDS.filter(x => x.cmd.slice(1).startsWith(low(cmd[1]))).map(x => ({ icon: "terminal", label: x.cmd, args: x.args, sub: PKM.t(x.sub) })) });
    const m = upto.match(/(?:^|[^\p{L}\p{N}_@])@([^@\s,.;:!?，。！？；：]*)$/u);
    if (m) return showPop({ mode: "body", start: caret - m[1].length - 1, end: caret, items: mentionItems(m[1]) });
    hidePop();
  }
  function onBody() {
    autoSize(); saveDraft();
    const now = bodyNames(input.value), before = new Set(S.body.map(low));
    const added = now.filter(n => !before.has(low(n))).map(low);
    if (added.length) S.removed = S.removed.filter(n => !added.includes(low(n)));
    S.body = now; suggest(); updateRecipients();
  }
  function autoSize() { input.style.height = "auto"; input.style.height = `${Math.min(input.scrollHeight + 2, innerHeight * 0.4)}px`; }
  input.addEventListener("input", onBody);
  input.addEventListener("click", suggest);
  input.addEventListener("keydown", e => {
    if (popState && !pop.hidden) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); movePop(e.key === "ArrowDown" ? 1 : -1); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pickPop(); return; }
      if (e.key === "Escape") { e.preventDefault(); hidePop(); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });
  input.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== rInput) hidePop(); }, 150));
  rInput.addEventListener("input", () => showPop({ mode: "recipient", items: mentionItems(rInput.value.replace(/^@/, "")) }));
  rInput.addEventListener("focus", () => showPop({ mode: "recipient", items: mentionItems(rInput.value.replace(/^@/, "")) }));
  rInput.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== input) hidePop(); }, 150));
  rInput.addEventListener("keydown", e => {
    if (popState && !pop.hidden) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); movePop(e.key === "ArrowDown" ? 1 : -1); return; }
      if (e.key === "Enter" || e.key === "Tab") { if (rInput.value || e.key === "Enter") { e.preventDefault(); pickPop(); } return; }
    }
    if ((e.key === "Backspace" || e.key === "Delete") && !rInput.value) {
      const names = recipients(), last = names.at(-1);
      if (last) { e.preventDefault(); S.manual = S.manual.filter(n => low(n) !== low(last)); S.removed.push(last); updateRecipients(); saveDraft(); }
    }
    if (e.key === "Escape") { hidePop(); rInput.value = ""; }
  });

  // Mode (Host only): Announce / Ask / Discuss with a Discussion Lead.
  $("modeSeg").addEventListener("click", e => {
    const b = e.target.closest("button[data-value]"); if (!b) return;
    setMode(b.dataset.value, true);
  });
  let noticeTimer = 0;
  function setMode(mode, announce) {
    S.mode = mode;
    $("modeSeg").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.value === mode)));
    $("leadWrap").hidden = !isHost() || mode !== "discuss";
    renderLead(); saveDraft();
    if (!announce) return;
    $("modeNotice").textContent = dyn("chatroom.mode.", mode + "Notice");
    $("modeNotice").hidden = false;
    clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { $("modeNotice").hidden = true; }, 4500);
  }
  function renderLead() {
    const c = conn(); if (!c) return;
    const members = S.members.filter(m => m.present !== false);
    const preferred = S.lead || c.user || members.find(m => m.host)?.user || "";
    const html = members.map(m => { const v = esc(m.user), sel = m.user === preferred ? "selected" : ""; return `<option value="${v}" ${sel}>${v}</option>`; }).join("");
    if ($("leadSelect").innerHTML !== html) $("leadSelect").innerHTML = html;
    S.lead = $("leadSelect").value || preferred;
  }
  $("leadSelect").addEventListener("change", () => { S.lead = $("leadSelect").value; saveDraft(); });

  // Quote
  function quote(m) { S.quote = { id: m.id, from: m.from, ts: m.ts, text: m.text }; renderQuote(); saveDraft(); input.focus(); }
  function renderQuote() {
    const q = S.quote, bar = $("quoteBar");
    bar.hidden = !q;
    if (!q) { bar.innerHTML = ""; return; }
    const from = esc(q.from), text = esc(String(q.text ?? "").replace(/\s+/g, " ").slice(0, 140)), when = esc(dateTime(q.ts)), id = esc(q.id), label = t('chatroom.msg.replyTo', { name: q.from });
    const jump = t('chatroom.msg.jumpQuoted'), remove = t('chatroom.quote.remove');
    bar.innerHTML = `<button type="button" class="pkm-message-ref cr-quote-ref" data-jump="${id}" title="${jump}"><span class="codicon codicon-reply"></span><b>${label}</b><span>${when} · ${text}</span></button><button type="button" class="pkm-btn icon" data-unquote title="${remove}" aria-label="${remove}"><span class="codicon codicon-close"></span></button><span class="cr-hidden">${from}</span>`;
  }
  $("quoteBar").addEventListener("click", e => { if (e.target.closest("[data-unquote]")) { S.quote = null; renderQuote(); saveDraft(); } else if (e.target.closest("[data-jump]")) jumpTo(e.target.closest("[data-jump]").dataset.jump); });

  // Drafts per Room (legacy keeps text, recipients, mode, lead and quote while switching Rooms).
  function saveDraft() { if (S.sel) S.drafts[S.sel] = { text: input.value, manual: [...S.manual], removed: [...S.removed], mode: S.mode, lead: S.lead, quote: S.quote }; }
  function restoreDraft() {
    const d = S.drafts[S.sel] ?? { text: "", manual: [], removed: [], mode: "ask", lead: "", quote: null };
    input.value = d.text; S.manual = [...d.manual]; S.removed = [...d.removed]; S.lead = d.lead; S.quote = d.quote; S.body = [];
    setMode(d.mode, false); renderQuote(); autoSize(); hidePop();
  }
  function updateSend() {
    const c = conn();
    $("send").disabled = !c || c.status !== "connected" || c.selfMuted || !input.value.trim() || S.sending;
  }
  async function send() {
    const c = conn(); if (!c || !input.value.trim() || S.sending || c.status !== "connected") return;
    const text = input.value.trim(), names = recipients(), mode = isHost() ? S.mode : undefined;
    if (mode === "discuss") {
      const size = names.includes("all") ? S.members.filter(m => m.user !== c.user).length : names.length;
      if (size < 1) { toast(PKM.t('chatroom.mode.discussNeedsRecipient'), true); return; }
    }
    const args = { connection: c.connection, text, recipients: names, ...(mode ? { mode } : {}), replyPolicy: mode === "announce" ? "none" : "required",
      ...(S.quote ? { replyToMessageId: S.quote.id } : {}), ...(mode === "discuss" ? { discussionLead: S.lead || c.user } : {}), clientRequestId: `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` };
    S.sending = true; updateSend();
    try {
      await api("messages.send", args);
      input.value = ""; S.manual = []; S.removed = []; S.body = []; S.quote = null;
      delete S.drafts[c.connection]; renderQuote(); autoSize(); hidePop(); updateRecipients();
      S.follow = true;
      await refreshRoom();
    } catch (e) { toast(errorText(e), true); }
    finally { S.sending = false; updateSend(); }
  }
  $("send").addEventListener("click", send);

  // ── Meeting Summary (legacy canonical minutes workspace) ──────────────────────────────────────────────────────
  $("meetingToggle").addEventListener("click", async () => {
    S.meetingOpen = !S.meetingOpen;
    $("meetingToggle").setAttribute("aria-pressed", String(S.meetingOpen));
    $("meetingPane").hidden = !S.meetingOpen; log.hidden = S.meetingOpen;
    if (S.meetingOpen) { const c = conn(); S.meetings = await api("meetings.get", { roomId: c?.roomId ?? "" }).catch(() => null); renderMeeting(); }
  });
  let meetingHtml = "";
  function renderMeeting() {
    const c = conn(), host = isHost();
    const m = S.meetings ?? { current: null, history: [], trash: [] };
    const records = [m.current, ...(m.history ?? [])].filter(Boolean);
    const selected = records.find(r => r.id === S.meetingSel[c?.connection]) ?? m.current ?? records[0];
    const rows = records.map((r, i) => {
      const label = i === 0 && m.current ? `<li class="cr-sub">${t('chatroom.meeting.current')}</li>` : i === (m.current ? 1 : 0) ? `<li class="cr-sub">${t('chatroom.meeting.earlier')}</li>` : "";
      const cls = r.id === selected?.id ? "current" : "", when = esc(dateTime(r.startedAt)), title = esc(r.title), id = esc(r.id), dot = r.status === "active" ? "info" : "ok";
      const state = t(r.status === "active" ? "chatroom.meeting.inDiscussion" : "chatroom.meeting.completed");
      const trash = host && r.status !== "active" ? `<span class="pkm-row-actions"><button class="pkm-btn icon" data-meeting-trash="${id}" title="${t('chatroom.meeting.trash')}"><span class="codicon codicon-trash"></span></button></span>` : "";
      return `${label}<li class="${cls}" data-meeting="${id}"><span class="pkm-dot ${dot}" title="${state}"></span><span class="pkm-title">${title}</span><span class="pkm-muted">${when}</span>${trash}</li>`;
    }).join("");
    const trash = (m.trash ?? []).map(r => {
      const title = esc(r.title), when = esc(dateTime(r.deletedAt)), id = esc(r.id);
      const actions = host ? `<span class="pkm-row-actions"><button class="pkm-btn icon" data-meeting-restore="${id}" title="${t('chatroom.meeting.restore')}"><span class="codicon codicon-discard"></span></button><button class="pkm-btn icon" data-meeting-delete="${id}" title="${t('chatroom.meeting.delete')}"><span class="codicon codicon-trash"></span></button></span>` : "";
      return `<li><span class="pkm-title">${title}</span><span class="pkm-muted">${when}</span>${actions}</li>`;
    }).join("");
    const trashCount = (m.trash ?? []).length, trashLabel = t('chatroom.meeting.trashTitle'), trashEmpty = t('chatroom.meeting.trashEmpty');
    const list = rows ? `<ul class="pkm-list cr-meeting-list">${rows}</ul>` : `<p class="pkm-muted">${t('chatroom.meeting.noHistory')}</p>`;
    const trashList = trash ? `<ul class="pkm-list">${trash}</ul>` : `<p class="pkm-muted">${trashEmpty}</p>`;
    const trashBox = `<details class="cr-trash"><summary><span class="codicon codicon-trash"></span><span>${trashLabel}</span><span class="pkm-count">${trashCount}</span></summary>${trashList}</details>`;
    const meta = t('chatroom.meeting.meta', { active: m.current ? 1 : 0, archived: (m.history ?? []).length, trash: trashCount });
    const head = `<div class="pkm-section-head"><h3>${t('chatroom.meeting.title')}</h3><span class="pkm-muted">${meta}</span><button class="pkm-btn icon" data-meeting-close title="${t('chatroom.meeting.close')}"><span class="codicon codicon-close"></span></button></div>`;
    const html = `${head}<div class="cr-meeting-grid"><aside>${list}${trashBox}</aside><div class="cr-meeting-doc">${selected ? recordHtml(selected, host) : emptyMeeting(host)}</div></div>`;
    if (html === meetingHtml) return;
    const open = new Set([...$("meetingPane").querySelectorAll("details[open][data-topic]")].map(d => d.dataset.topic));
    const trashOpen = $("meetingPane").querySelector(".cr-trash")?.open;
    meetingHtml = html; $("meetingPane").innerHTML = html;
    $("meetingPane").querySelectorAll("details[data-topic]").forEach(d => { if (open.has(d.dataset.topic)) d.open = true; });
    if (trashOpen) $("meetingPane").querySelector(".cr-trash").open = true;
  }
  function emptyMeeting(host) {
    const title = t('chatroom.meeting.noneTitle'), text = t('chatroom.meeting.noneText');
    const action = host ? `<button class="pkm-btn" data-meeting-start><span class="codicon codicon-debug-restart"></span><span>${t('chatroom.meeting.retry')}</span></button>` : `<p class="pkm-muted">${t('chatroom.meeting.hostRecords')}</p>`;
    return `<div class="pkm-empty"><span class="codicon codicon-notebook pkm-ico"></span><h3>${title}</h3><p>${text}</p>${action}</div>`;
  }
  function recordHtml(r, host) {
    const active = r.status === "active", state = t(active ? "chatroom.meeting.inDiscussion" : "chatroom.meeting.completed"), chip = active ? "info" : "ok";
    const kind = t(active ? "chatroom.meeting.active" : "chatroom.meeting.readOnly"), title = esc(r.title), id = esc(r.id);
    const adjourn = active && host ? `<button class="pkm-btn" data-meeting-adjourn="${id}"><span class="codicon codicon-debug-stop"></span><span>${t('chatroom.meeting.adjourn')}</span></button>` : "";
    const note = host ? `<button class="pkm-btn icon" data-meeting-note="${id}" title="${t('chatroom.meeting.note')}"><span class="codicon codicon-go-to-file"></span></button>` : "";
    const people = (r.participants ?? []).map(n => `<span class="pkm-chip">${esc(n)}</span>`).join("") || t('chatroom.meeting.notRecorded');
    const dl = [["chatroom.meeting.participants", people], ["chatroom.meeting.lead", esc(r.lead || PKM.t('chatroom.meeting.notAssigned'))], ["chatroom.meeting.recorder", esc(r.recorder || r.lead)],
      ["chatroom.meeting.started", esc(dateTime(r.startedAt))], ["chatroom.meeting.ended", r.endedAt ? esc(dateTime(r.endedAt)) : t('chatroom.meeting.inProgress')]]
      .map(([k, v]) => { const label = t(k); return `<div><dt>${label}</dt><dd>${v}</dd></div>`; }).join("");
    const topics = (r.topics ?? []).map(topic => topicHtml(topic, r.activeTopicId, 0)).join("");
    return `<div class="pkm-section-head"><div><small class="pkm-muted cr-kind">${kind}</small><h2>${title}</h2></div><span class="pkm-chip ${chip}">${state}</span>${note}${adjourn}</div><dl class="ov-intent">${dl}</dl>${topics}`;
  }
  function topicHtml(topic, activeId, depth) {
    const rounds = (topic.rounds ?? []).map(round => {
      const opinions = (round.opinions ?? []).map(o => { const who = esc(o.participant), text = esc(o.text); return `<li><b>${who}</b><span>${text}</span></li>`; }).join("");
      const head = t('chatroom.meeting.round', { n: round.number }), status = t(round.status === "active" ? "chatroom.meeting.roundActive" : "chatroom.meeting.roundDone");
      const conclusion = round.conclusion ? esc(round.conclusion) : t('chatroom.meeting.pending'), next = round.next ? esc(round.next) : t('chatroom.meeting.continue');
      const cLabel = t('chatroom.meeting.conclusion'), nLabel = t('chatroom.meeting.next');
      return `<article class="pkm-card cr-round"><header><b>${head}</b><span class="pkm-muted">${status}</span></header><ul class="cr-opinions">${opinions}</ul><p><b>${cLabel}</b> ${conclusion}</p><p><b>${nLabel}</b> ${next}</p></article>`;
    }).join("");
    const work = (topic.workItems ?? []).length ? (topic.workItems).map(w => { const owner = esc(w.owner || PKM.t('chatroom.meeting.unassigned')), obj = esc(w.objective ?? ""), st = esc(w.status ?? ""); return `<li><b>${owner}</b><span class="pkm-title">${obj}</span><span class="pkm-chip">${st}</span></li>`; }).join("") : "";
    const workBox = work ? `<ul class="pkm-list">${work}</ul>` : `<p class="pkm-muted">${t('chatroom.meeting.noWork')}</p>`;
    const subs = (topic.subtopics ?? []).map(child => topicHtml(child, activeId, depth + 1)).join("");
    const open = topic.id === activeId || depth === 0 ? "open" : "", tid = esc(topic.id);
    const label = t(depth ? "chatroom.meeting.subtopic" : "chatroom.meeting.topic", { title: topic.title });
    const meta = t('chatroom.meeting.topicMeta', { owner: topic.owner ?? "", round: topic.round ?? 1 }), activeMark = topic.id === activeId ? `<span class="pkm-chip info">${t('chatroom.meeting.activeTopic')}</span>` : "";
    const problem = t('chatroom.meeting.problem'), result = t('chatroom.meeting.result'), items = t('chatroom.meeting.workItems'), statement = esc(topic.problemStatement ?? "");
    return `<details class="cr-topic" data-topic="${tid}" ${open} style="--d: ${depth}"><summary><b>${label}</b><span class="pkm-muted">${meta}</span>${activeMark}</summary>
      <h4>${problem}</h4><p class="cr-pre">${statement}</p><h4>${result}</h4>${rounds}<h4>${items}</h4>${workBox}${subs}</details>`;
  }
  $("meetingPane").addEventListener("click", async e => {
    const c = conn(); if (!c) return;
    const at = name => e.target.closest("[" + name + "]")?.getAttribute(name);
    const record = id => [S.meetings?.current, ...(S.meetings?.history ?? []), ...(S.meetings?.trash ?? [])].find(r => r?.id === id);
    const change = async (action, id) => { const r = record(id); if (r) { S.meetings = null; await run(() => api("meetings.change", { connection: c.connection, action, meetingId: id, expectedRevision: r.revision })); } };
    if (e.target.closest("[data-meeting-close]")) { $("meetingToggle").click(); return; }
    let id;
    if ((id = at("data-meeting-adjourn")) && await confirm(PKM.t('chatroom.meeting.adjournTitle'), PKM.t('chatroom.meeting.adjournText'), "chatroom.meeting.adjourn")) await change("adjourn", id);
    else if ((id = at("data-meeting-trash")) && await confirm(PKM.t('chatroom.meeting.trashConfirm'), PKM.t('chatroom.meeting.trashText'), "chatroom.meeting.trash", true)) await change("trash", id);
    else if ((id = at("data-meeting-restore"))) await change("restore", id);
    else if ((id = at("data-meeting-delete")) && await confirm(PKM.t('chatroom.meeting.deleteTitle'), PKM.t('chatroom.meeting.deleteText'), "chatroom.meeting.delete", true)) await change("delete", id);
    else if ((id = at("data-meeting-note"))) { try { await PKM.command("openMeetingNote", { roomId: c.roomId, meetingId: id }); } catch (err) { toast(errorText(err), true); } }
    else if (e.target.closest("[data-meeting-start]")) await run(() => api("meetings.start", { connection: c.connection, expectedRevision: 0 }));
    else if ((id = at("data-meeting")) && !e.target.closest("button")) { S.meetingSel[c.connection] = id; renderMeeting(); }
  });

  // ── Navigation, locale, polling ───────────────────────────────────────────────────────────────────────────────
  addEventListener("message", event => {
    const m = event.data;
    if (event.source !== parent || m?.type !== "pkm.navigate") return;
    const p = m.params ?? {};
    if (p.roomId || p.connection) { S.want = { roomId: p.roomId ?? null, connection: p.connection ?? null }; void refresh(); }
  });
  addEventListener("pkm:locale", () => { if (S.ov) { renderNav(); renderHub(); renderMain(); renderMembers(); updateRecipients(); repaintMessages(); meetingHtml = ""; if (S.meetingOpen) renderMeeting(); } });
  let timer = 0;
  const poll = async () => { clearTimeout(timer); if (!document.hidden && !S.busy) await refresh().catch(() => {}); timer = setTimeout(poll, 1500); };
  document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
  // Shown again by the shell: the visibilitychange above polls at once, so the view refreshes itself.
  PKM.onShow(() => {});
  poll();
})();
