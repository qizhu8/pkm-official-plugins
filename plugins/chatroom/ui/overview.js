/* Projects › Overview (port of the legacy Projects overview, legacy/src/webview/panel/15-projects.js): Projects in the
   navigation panel; the selected Project's intent, execution summary, Story / Work Item progress from Todo Boards and
   its Threads with their Chatrooms. Read-only except opening a Thread's Chatroom (hosted for the Thread when it has
   none, as legacy did). Data from pkm.chatroom `projects.overview` (pkm.workflows, pkm.board). */
(() => {
  const { dyn, esc, t, api, toast, errorText, dateTime, ago, copy } = Chatroom;
  const $ = id => document.getElementById(id);
  const STATUS_DOT = { planned: "idle", active: "info", completed: "ok" };
  const STATE_TONE = { Planning: "idle", WIP: "info", Blocked: "err", OnHold: "warn", Done: "ok" };
  const ROOM_TONE = { active: "ok", elsewhere: "warn", stored: "idle", missing: "err" };
  const S = { data: null, selected: null, archivedOpen: false, busy: false };

  async function load() {
    try { S.data = await api("projects.overview", S.selected ? { projectId: S.selected } : {}); }
    catch (e) { $("main").innerHTML = `<p class="pkm-error">${esc(errorText(e))}</p>`; return; }
    S.selected = S.data.selected;
    const key = JSON.stringify([S.data, S.archivedOpen, PKM.i18n.locale]);
    if (key === shown) return;
    shown = key; renderNav(); renderMain();
  }
  let shown = "";

  const threadsOf = id => (S.data?.threads ?? []).filter(th => th.projectId === id);
  function renderNav() {
    const d = S.data;
    if (!d.workflows) { $("projectCount").textContent = "0"; $("navBody").innerHTML = ""; return; }
    const live = d.projects.filter(p => !p.archivedAt && !p.deletedAt), old = d.projects.filter(p => p.archivedAt || p.deletedAt);
    $("projectCount").textContent = String(live.length);
    const item = (p, depth) => {
      const active = p.projectId === S.selected ? " active" : "", id = esc(p.projectId), name = esc(p.name), dot = STATUS_DOT[p.status] ?? "idle", style = depth ? `style="--d: ${depth}"` : "";
      const meta = p.systemKind === "default-project" ? t("chatroom.overview.systemDefault") : p.deletedAt ? t("chatroom.overview.removed") : p.archivedAt ? t("chatroom.overview.archived")
        : t("chatroom.overview.threadCount", { n: threadsOf(p.projectId).length });
      return `<li class="pkm-tree-item${active}" data-project="${id}" tabindex="0" ${style}><span class="pkm-dot ${dot}"></span><span class="pkm-title">${name}</span><span></span><span class="pkm-meta">${meta}</span></li>`;
    };
    const rows = live.map(p => item(p, 0));
    if (old.length) {
      const label = t("chatroom.overview.archivedGroup"), open = S.archivedOpen, n = old.length;
      rows.push(`<li class="pkm-tree-group" data-group="archived" aria-expanded="${open}" tabindex="0"><span>${label}</span><span class="pkm-count">${n}</span></li>`);
      if (open) rows.push(...old.map(p => item(p, 1)));
    }
    const list = rows.join("");
    $("navBody").innerHTML = `<ul class="pkm-tree">${list}</ul>`;
  }
  const onNav = e => {
    if (e.target.closest("[data-group]")) { S.archivedOpen = !S.archivedOpen; shown = ""; renderNav(); return; }
    const item = e.target.closest("[data-project]");
    if (item && item.dataset.project !== S.selected) { S.selected = item.dataset.project; renderNav(); void load(); }
  };
  $("navBody").addEventListener("click", onNav);
  $("navBody").addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onNav(e); } });

  function renderMain() {
    const d = S.data, main = $("main");
    if (!d.workflows) {
      const text = t("chatroom.overview.noWorkflows"), reason = esc(d.reason ?? "");
      main.innerHTML = `<div class="pkm-empty"><span class="codicon codicon-project pkm-ico"></span><p>${text}</p><p class="pkm-muted">${reason}</p></div>`; return;
    }
    const p = d.projects.find(x => x.projectId === S.selected);
    if (!p) { const text = t("chatroom.overview.none"); main.innerHTML = `<div class="pkm-empty"><span class="codicon codicon-project pkm-ico"></span><p>${text}</p></div>`; return; }
    const threads = threadsOf(p.projectId), c = d.cockpit;
    const kind = t(p.systemKind === "default-project" ? "chatroom.overview.systemProject" : "chatroom.overview.cockpit"), name = esc(p.name);
    const summary = t("chatroom.overview.summary", { threads: threads.length, items: c?.items ?? 0, status: dyn("chatroom.overview.status.", STATUS_DOT[p.status] ? p.status : "planned") });
    const copyTitle = t("chatroom.overview.copyPath"), refresh = t("chatroom.refresh");
    const head = `<div class="ov-head"><div><small>${kind}</small><h1>${name}</h1><p>${summary}</p></div>
      <div class="pkm-toolbar"><button class="pkm-btn icon" data-act="path" title="${copyTitle}"><span class="codicon codicon-copy"></span></button><button class="pkm-btn icon" data-act="refresh" title="${refresh}"><span class="codicon codicon-refresh"></span></button></div></div>`;
    main.innerHTML = `${head}<div class="ov-bands">${intentCard(p, c)}${progressCard(d)}${threadsCard(threads)}</div>`;
  }

  function intentCard(p, c) {
    const none = t("chatroom.overview.notSet");
    const field = (key, value, wide) => { const label = t(key), cls = wide ? "ov-wide" : ""; return `<div class="${cls}"><dt>${label}</dt><dd>${value || none}</dd></div>`; };
    const items = (p.successCriteria ?? []).map(x => "<li>" + esc(x) + "</li>").join("");
    const criteria = items ? `<ul>${items}</ul>` : "";
    const statusText = esc(dyn("chatroom.overview.status.", STATUS_DOT[p.status] ? p.status : "planned")), dot = STATUS_DOT[p.status] ?? "idle";
    const status = `<span class="pkm-dot ${dot}"></span> ${statusText}`;
    const fields = [field("chatroom.overview.goal", esc(p.goal ?? ""), true), field("chatroom.overview.success", criteria, true), field("chatroom.overview.statusLabel", status),
      field("chatroom.overview.milestone", esc(p.currentMilestone ?? "")), field("chatroom.overview.owner", esc(p.owner ?? "")), field("chatroom.overview.deadline", esc(p.deadline ?? ""))].join("");
    const groups = [["running", "info"], ["waiting", "warn"], ["review", "warn"], ["blocked", "err"]];
    const now = c ? groups.map(([g, tone]) => { const n = c.now[g] ?? 0, label = esc(dyn("chatroom.overview.now.", g, { n })), cls = n ? tone : ""; return `<span class="pkm-chip ${cls}">${label}</span>`; }).join("") : "";
    const state = p.deletedAt ? t("chatroom.overview.removedNote") : p.archivedAt ? t("chatroom.overview.archivedNote") : t("chatroom.overview.readOnlyNote");
    const title = t("chatroom.overview.intent");
    return `<section class="pkm-card"><div class="pkm-section-head"><h3>${title}</h3></div><dl class="ov-intent">${fields}</dl><div class="ov-now">${now}</div><p class="pkm-muted">${state}</p></section>`;
  }

  function progressCard(d) {
    const title = t("chatroom.overview.progress");
    if (!d.board) { const text = t("chatroom.overview.noBoard"); return `<section class="pkm-card"><div class="pkm-section-head"><h3>${title}</h3></div><p class="pkm-muted">${text}</p></section>`; }
    const items = d.development?.items ?? [];
    if (!items.length) { const text = t("chatroom.overview.noItems"); return `<section class="pkm-card"><div class="pkm-section-head"><h3>${title}</h3></div><p class="pkm-muted">${text}</p></section>`; }
    const counts = {};
    for (const item of items) counts[item.state] = (counts[item.state] ?? 0) + 1;
    const order = ["Done", "WIP", "OnHold", "Blocked", "Planning"];
    const bar = order.filter(s => counts[s]).map(s => { const tone = STATE_TONE[s] === "warn" ? "idle" : STATE_TONE[s]; return `<i class="${tone}" style="flex: ${counts[s]}"></i>`; }).join("");
    const legend = order.filter(s => counts[s]).map(s => { const label = esc(dyn("chatroom.overview.state.", s)), n = counts[s], tone = STATE_TONE[s]; return `<span><i class="pkm-dot ${tone}"></i>${label} · ${n}</span>`; }).join("");
    const done = t("chatroom.overview.done", { done: counts.Done ?? 0, total: items.length });
    // Development tree (parentId), depth-first; items whose parent is elsewhere start at the top.
    const ids = new Set(items.map(i => i.id)), rows = [];
    const walk = (parent, depth) => {
      for (const item of items.filter(i => (i.parentId && ids.has(i.parentId) ? i.parentId : null) === parent)) {
        const tone = STATE_TONE[item.state] ?? "idle", label = esc(dyn("chatroom.overview.state.", STATE_TONE[item.state] ? item.state : "Planning")), name = esc(item.title || item.id);
        const owner = item.ownerId ? `<span class="ov-owner">${esc(item.ownerId)}</span>` : "", kind = esc(item.developmentKind ?? ""), cls = depth ? "" : "root", tip = esc(item.board_slug);
        rows.push(`<li class="${cls}" style="--d: ${depth}" title="${tip}"><span class="pkm-dot ${tone}" title="${label}"></span><span class="pkm-title">${name}</span><span class="pkm-chip">${kind}</span>${owner}</li>`);
        if (depth < 12) walk(item.id, depth + 1);
      }
    };
    walk(null, 0);
    const boards = esc((d.development.boards ?? []).join(", ")), list = rows.join("");
    return `<section class="pkm-card"><div class="pkm-section-head"><h3>${title}</h3><span class="pkm-muted" title="${boards}">${done}</span></div>
      <div class="ov-progress"><div class="pkm-progress">${bar}</div><span class="pkm-legend">${legend}</span></div><ul class="pkm-outline">${list}</ul></section>`;
  }

  function threadsCard(threads) {
    const title = t("chatroom.overview.threads"), n = threads.length;
    if (!threads.length) { const text = t("chatroom.overview.noThreads"); return `<section class="pkm-card"><div class="pkm-section-head"><h3>${title}</h3><span class="pkm-count">${n}</span></div><p class="pkm-muted">${text}</p></section>`; }
    const rows = threads.map(th => {
      const kind = t(th.systemKind === "general-thread" ? "chatroom.overview.systemThread" : th.archived ? "chatroom.overview.archivedThread" : th.room ? "chatroom.overview.linked" : "chatroom.overview.unlinked");
      const room = th.room, tone = room ? ROOM_TONE[room.state] ?? "idle" : "idle";
      const roomText = room ? esc(dyn("chatroom.overview.room.", room.state, { n: room.members, messages: room.messageCount })) : "";
      const when = room?.updatedAt ? esc(ago(room.updatedAt)) : "", whenTitle = room?.updatedAt ? esc(dateTime(room.updatedAt)) : "";
      const open = t(room ? "chatroom.overview.openRoom" : "chatroom.overview.startRoom"), icon = room ? "comment-discussion" : "add", id = esc(th.threadId), name = esc(th.name);
      const chip = room ? `<span class="pkm-chip ${tone === "idle" ? "" : tone}">${roomText}</span>` : "";
      return `<li data-thread="${id}" tabindex="0"><span class="pkm-dot ${tone}"></span><span class="pkm-title">${name}</span><span class="pkm-muted ov-small">${kind}</span>${chip}<span class="pkm-muted ov-small" title="${whenTitle}">${when}</span>
        <button class="pkm-btn icon" data-open="${id}" title="${open}" aria-label="${open}"><span class="codicon codicon-${icon}"></span></button></li>`;
    }).join("");
    return `<section class="pkm-card"><div class="pkm-section-head"><h3>${title}</h3><span class="pkm-count">${n}</span></div><ul class="pkm-list ov-threads">${rows}</ul></section>`;
  }

  // Legacy threadOpenChatroom: the Thread's Room (rehosted when stored); a Thread without one gets a Room of its own.
  async function openThread(threadId) {
    if (S.busy) return;
    const th = S.data.threads.find(x => x.threadId === threadId), project = S.data.projects.find(p => p.projectId === th?.projectId);
    if (!th || !project) return;
    S.busy = true;
    try {
      let roomId = th.room?.roomId;
      if (th.room?.state === "stored" && th.room.canRehost) await api("rooms.rehost", { roomId });
      if (!roomId) roomId = (await api("rooms.create", { name: `${project.name} · ${th.name}`.slice(0, 80), projectId: project.projectId, threadId: th.threadId })).roomId;
      await PKM.command("open", { roomId });
    } catch (e) { toast(errorText(e), true); }
    finally { S.busy = false; void load(); }
  }
  $("main").addEventListener("click", async e => {
    const b = e.target.closest("[data-open]"), row = e.target.closest("[data-thread]"), act = e.target.closest("[data-act]");
    if (b || row) { openThread((b ?? row).dataset.open ?? row.dataset.thread); return; }
    if (act?.dataset.act === "refresh") void load();
    if (act?.dataset.act === "path" && S.selected && await copy(`pkm://projects/${encodeURIComponent(S.selected)}`)) toast(PKM.t("chatroom.copied.path"));
  });
  $("main").addEventListener("keydown", e => { const row = e.target.closest("[data-thread]"); if (row && e.key === "Enter" && !e.target.closest("button")) openThread(row.dataset.thread); });
  $("refresh").addEventListener("click", load);
  // Context menus: a Project (open, copy path), a Thread (open its Room, copy the Room path).
  const copyPathOf = async url => { if (await copy(url)) toast(PKM.t("chatroom.copied.path")); };
  PKM.menu.bind($("navBody"), "[data-project]", el => [
    { icon: "go-to-file", label: PKM.t("chatroom.menu.open"), run: () => el.click() },
    { icon: "copy", label: PKM.t("chatroom.menu.copyPath"), run: () => copyPathOf(`pkm://projects/${encodeURIComponent(el.dataset.project)}`) },
  ]);
  PKM.menu.bind($("main"), "[data-thread]", el => {
    const th = S.data?.threads.find(x => x.threadId === el.dataset.thread);
    return th && [
      { icon: "comment-discussion", label: PKM.t("chatroom.menu.open"), run: () => openThread(th.threadId) },
      th.room?.roomId && { icon: "copy", label: PKM.t("chatroom.menu.copyPath"), run: () => copyPathOf(`pkm://chatroom/rooms/${encodeURIComponent(th.room.roomId)}`) },
    ];
  });
  addEventListener("message", event => {
    const m = event.data;
    if (event.source === parent && m?.type === "pkm.navigate" && m.params?.projectId) { S.selected = m.params.projectId; void load(); }
  });
  addEventListener("pkm:locale", () => { if (S.data) { shown = ""; renderNav(); renderMain(); } });
  let timer = 0;
  const poll = async () => { clearTimeout(timer); if (!document.hidden && !S.busy) await load().catch(() => {}); timer = setTimeout(poll, 5000); };
  document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
  // Shown again by the shell: the visibilitychange above polls at once, so the view refreshes itself.
  PKM.onShow(() => {});
  poll();
})();
