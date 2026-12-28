// Browser chrome for PKM views (shared by pkm.realbrowser "My browser" and pkm.browser "Agent activity"; copy this file
// and bc-strip.css as they are): a tab strip, a bookmarks bar, the star in the address field and the browser's
// keyboard shortcuts. Built on the UI kit (tokens, codicons, PKM.menu); strings come through opts.t with keys bc.*.
// bc-viewport.js (the page canvas with input forwarding) attaches to the same window.BrowserChrome.
(() => {
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    for (const c of children) if (c !== undefined && c !== null && c !== false) node.append(c);
    return node;
  };
  const codicon = (name, extra = "") => el("span", { className: `codicon codicon-${name} ${extra}`.trim() });
  /** Page icons only as data: images (fetched by the browser itself): the view never loads anything from the web. */
  const safeIcon = src => typeof src === "string" && /^data:image\/(png|x-icon|vnd\.microsoft\.icon|svg\+xml|gif|jpeg|webp);base64,/.test(src) ? src : null;
  const rtl = () => document.documentElement.dir === "rtl";

  // ---- tab strip ----------------------------------------------------------------------------------------------------
  /**
   * tabStrip(el, { t, onActivate(id), onClose(id), onNew(), onMove(id, index), onRestore(), onDuplicate(id), onCloseOthers(id), canRestore() })
   * set(items): items [{ id, title, url, favicon, loading, audible, muted, agent: { actor, op, busy } | null, hidden (from agents), active }]
   */
  function tabStrip(root, opts) {
    const t = opts.t;
    root.classList.add("bc-tabs");
    root.setAttribute("role", "tablist");
    const list = el("div", { className: "bc-tab-list" });
    const add = el("button", { type: "button", className: "bc-tab-new" }, codicon("add"));
    add.onclick = () => opts.onNew?.();
    root.replaceChildren(list, add);
    const nodes = new Map();
    let items = [];
    let dragId = null;

    const title = item => item.title || item.url || t("bc.tab.blank");
    function render(node, item) {
      node.dataset.id = item.id;
      node.setAttribute("aria-selected", String(!!item.active));
      node.tabIndex = item.active ? 0 : -1;
      node.title = `${title(item)}${item.url && item.url !== item.title ? `\n${item.url}` : ""}${item.agent ? `\n${t(item.agent.busy ? "bc.tab.agentBusy" : "bc.tab.agentRecent", { actor: item.agent.actor })}` : ""}`;
      node.classList.toggle("bc-agent", !!item.agent?.busy);
      const icon = item.loading ? codicon("loading", "codicon-modifier-spin bc-tab-icon")
        : safeIcon(item.favicon) ? el("img", { className: "bc-tab-icon", src: safeIcon(item.favicon), alt: "" }) : codicon("globe", "bc-tab-icon");
      const label = el("span", { className: "bc-tab-title", textContent: title(item) });
      const badges = el("span", { className: "bc-tab-badges" },
        item.hidden ? el("span", { className: "codicon codicon-eye-closed bc-badge", title: t("bc.tab.hidden") }) : null,
        item.agent ? el("span", { className: `codicon codicon-robot bc-badge${item.agent.busy ? " bc-busy" : ""}`, title: t(item.agent.busy ? "bc.tab.agentBusy" : "bc.tab.agentRecent", { actor: item.agent.actor }) }) : null,
        item.audible ? el("span", { className: `codicon codicon-${item.muted ? "mute" : "unmute"} bc-badge`, title: t(item.muted ? "bc.tab.muted" : "bc.tab.audible") }) : null);
      const close = el("button", { type: "button", className: "bc-tab-close", tabIndex: -1, title: t("bc.tab.close") }, codicon("close"));
      close.setAttribute("aria-label", t("bc.tab.close"));
      close.onclick = e => { e.stopPropagation(); opts.onClose?.(item.id); };
      node.replaceChildren(icon, label, badges, close);
      node.setAttribute("aria-label", title(item));
    }
    function set(next) {
      items = next;
      const keep = new Set(next.map(i => i.id));
      for (const [id, node] of nodes) if (!keep.has(id)) { node.remove(); nodes.delete(id); }
      next.forEach((item, index) => {
        let node = nodes.get(item.id);
        if (!node) {
          node = el("div", { className: "bc-tab", draggable: true });
          node.setAttribute("role", "tab");
          nodes.set(item.id, node);
        }
        render(node, item);
        if (list.children[index] !== node) list.insertBefore(node, list.children[index] ?? null);
      });
      add.title = t("bc.tab.new");
      add.setAttribute("aria-label", add.title);
      list.querySelector('.bc-tab[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
    const idOf = e => e.target.closest?.(".bc-tab")?.dataset.id;
    list.addEventListener("click", e => { const id = idOf(e); if (id) opts.onActivate?.(id); });
    list.addEventListener("auxclick", e => { const id = idOf(e); if (id && e.button === 1) { e.preventDefault(); opts.onClose?.(id); } });
    list.addEventListener("mousedown", e => { if (e.button === 1) e.preventDefault(); });
    list.addEventListener("dblclick", e => { if (e.target === list) opts.onNew?.(); });
    list.addEventListener("keydown", e => {
      const id = idOf(e);
      if (!id) return;
      const i = items.findIndex(x => x.id === id);
      const fwd = rtl() ? "ArrowLeft" : "ArrowRight", back = rtl() ? "ArrowRight" : "ArrowLeft";
      const focus = n => { const target = items[(n + items.length) % items.length]; nodes.get(target?.id)?.focus(); };
      if ((e.key === fwd || e.key === back) && (e.ctrlKey || e.metaKey) && e.shiftKey) { opts.onMove?.(id, Math.max(0, i + (e.key === fwd ? 1 : -1))); }
      else if (e.key === fwd) focus(i + 1);
      else if (e.key === back) focus(i - 1);
      else if (e.key === "Home") focus(0);
      else if (e.key === "End") focus(items.length - 1);
      else if (e.key === "Enter" || e.key === " ") opts.onActivate?.(id);
      else if (e.key === "Delete") opts.onClose?.(id);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    // Drag to reorder: the drop lands before or after the tab under the pointer.
    const clearDrop = () => list.querySelectorAll(".bc-drop-before, .bc-drop-after").forEach(n => n.classList.remove("bc-drop-before", "bc-drop-after"));
    list.addEventListener("dragstart", e => {
      dragId = idOf(e);
      if (!dragId) return;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("application/x-pkm-tab", dragId);
      nodes.get(dragId)?.classList.add("bc-dragging");
    });
    list.addEventListener("dragend", () => { nodes.get(dragId)?.classList.remove("bc-dragging"); dragId = null; clearDrop(); });
    const dropAt = e => {
      const node = e.target.closest?.(".bc-tab");
      if (!node) return null;
      const r = node.getBoundingClientRect();
      const after = (e.clientX > r.left + r.width / 2) !== rtl();
      return { node, after };
    };
    list.addEventListener("dragover", e => {
      if (!dragId) return;
      e.preventDefault();
      clearDrop();
      const at = dropAt(e);
      if (at && at.node.dataset.id !== dragId) at.node.classList.add(at.after ? "bc-drop-after" : "bc-drop-before");
    });
    list.addEventListener("drop", e => {
      if (!dragId) return;
      e.preventDefault();
      const at = dropAt(e);
      clearDrop();
      if (!at || at.node.dataset.id === dragId) return;
      const order = items.map(x => x.id).filter(x => x !== dragId);
      let index = order.indexOf(at.node.dataset.id) + (at.after ? 1 : 0);
      opts.onMove?.(dragId, index);
    });
    if (window.PKM?.menu) PKM.menu.bind(list, ".bc-tab", node => {
      const id = node.dataset.id;
      return [
        { label: t("bc.tab.new"), icon: "add", keys: "Ctrl+T", run: () => opts.onNew?.() },
        opts.onDuplicate ? { label: t("bc.tab.duplicate"), icon: "copy", run: () => opts.onDuplicate(id) } : null,
        "-",
        { label: t("bc.tab.close"), icon: "close", keys: "Ctrl+W", run: () => opts.onClose?.(id) },
        opts.onCloseOthers ? { label: t("bc.tab.closeOthers"), icon: "close-all", disabled: items.length < 2, run: () => opts.onCloseOthers(id) } : null,
        opts.onRestore ? { label: t("bc.tab.restore"), icon: "history", keys: "Ctrl+Shift+T", disabled: opts.canRestore ? !opts.canRestore() : false, run: () => opts.onRestore() } : null,
      ];
    });
    return { set, element: root, focusActive: () => list.querySelector('.bc-tab[aria-selected="true"]')?.focus() };
  }

  // ---- bookmarks bar ------------------------------------------------------------------------------------------------
  /**
   * bookmarksBar(el, { t, onOpen(item, { newTab }), onEdit(item), onDelete(item), onMove(id, parentId, index), onAddFolder(parentId), onManage() })
   * set(items): [{ id, title, url, favicon?, children?: [...] }] (a folder has children). Folders open as menus; what
   * does not fit goes into the » menu at the end.
   */
  function bookmarksBar(root, opts) {
    const t = opts.t;
    root.classList.add("bc-marks");
    root.setAttribute("role", "toolbar");
    const list = el("div", { className: "bc-mark-list" });
    const more = el("button", { type: "button", className: "bc-mark bc-mark-more", textContent: "»", hidden: true }); // i18n-ok: the overflow chevron
    root.replaceChildren(list, more);
    let items = [];
    let dragId = null;
    const byId = id => { const walk = l => { for (const b of l) { if (b.id === id) return b; const f = b.children && walk(b.children); if (f) return f; } return null; }; return walk(items); };
    const open = (item, e) => opts.onOpen?.(item, { newTab: !!(e && (e.ctrlKey || e.metaKey || e.button === 1)) });
    const menuItems = list => list.length ? list.map(b => b.children
      ? { label: b.title || t("bc.mark.folder"), icon: "folder", items: menuItems(b.children) }
      : { label: b.title || b.url, icon: "globe", run: () => opts.onOpen?.(b, { newTab: false }) })
      : [{ label: t("bc.mark.empty"), disabled: true }];
    const openFolder = (button, folder) => { const r = button.getBoundingClientRect(); PKM.menu.context(button, menuItems(folder.children), { x: rtl() ? r.right : r.left, y: r.bottom }); };

    function set(next) {
      items = next;
      if (!next.length) { list.replaceChildren(el("span", { className: "bc-mark-hint", textContent: t("bc.mark.hint") })); more.hidden = true; return; }
      list.replaceChildren(...next.map(b => {
        const button = el("button", { type: "button", className: "bc-mark", draggable: true, title: b.children ? b.title : `${b.title}\n${b.url}` },
          b.children ? codicon("folder") : safeIcon(b.favicon) ? el("img", { className: "bc-mark-icon", src: safeIcon(b.favicon), alt: "" }) : codicon("globe"),
          el("span", { className: "bc-mark-title", textContent: b.title || (b.children ? t("bc.mark.folder") : b.url) }));
        button.dataset.id = b.id;
        if (b.children) { button.setAttribute("aria-haspopup", "menu"); button.dataset.folder = "1"; }
        return button;
      }));
      more.title = t("bc.mark.more");
      more.setAttribute("aria-label", more.title);
      layout();
    }
    // Items that do not fit move into the » menu.
    function layout() {
      const buttons = [...list.children];
      buttons.forEach(b => { b.hidden = false; });
      more.hidden = true;
      if (!list.clientWidth) return;
      const limit = root.clientWidth - 36;
      let hiddenFrom = -1;
      buttons.forEach((b, i) => {
        const end = rtl() ? root.getBoundingClientRect().right - b.getBoundingClientRect().left : b.getBoundingClientRect().right - root.getBoundingClientRect().left;
        if (hiddenFrom < 0 && end > limit) hiddenFrom = i;
      });
      if (hiddenFrom < 0) return;
      buttons.slice(hiddenFrom).forEach(b => { b.hidden = true; });
      more.hidden = false;
      more.dataset.from = String(hiddenFrom);
    }
    more.onclick = () => openFolder(more, { children: items.slice(Number(more.dataset.from) || 0) });
    list.addEventListener("click", e => {
      const button = e.target.closest?.(".bc-mark");
      if (!button) return;
      const b = byId(button.dataset.id);
      if (!b) return;
      if (b.children) openFolder(button, b); else open(b, e);
    });
    list.addEventListener("auxclick", e => { const button = e.target.closest?.(".bc-mark"); const b = button && byId(button.dataset.id); if (b && !b.children && e.button === 1) { e.preventDefault(); open(b, e); } });
    if (window.PKM?.menu) PKM.menu.bind(root, null, (_root, e) => {
      const button = e.target?.closest?.(".bc-mark:not(.bc-mark-more)");
      const b = button && byId(button.dataset.id);
      if (!b) return [
        opts.onAddFolder ? { label: t("bc.mark.addFolder"), icon: "new-folder", run: () => opts.onAddFolder(null) } : null,
        opts.onManage ? { label: t("bc.mark.manage"), icon: "bookmark", run: () => opts.onManage() } : null,
      ];
      return [
        ...(b.children ? [] : [{ label: t("bc.mark.open"), icon: "globe", run: () => opts.onOpen?.(b, { newTab: false }) },
          { label: t("bc.mark.openNewTab"), icon: "add", run: () => opts.onOpen?.(b, { newTab: true }) }, "-"]),
        { label: t("bc.mark.edit"), icon: "edit", run: () => opts.onEdit?.(b) },
        opts.onAddFolder ? { label: t("bc.mark.addFolder"), icon: "new-folder", run: () => opts.onAddFolder(b.children ? b.id : null) } : null,
        opts.onManage ? { label: t("bc.mark.manage"), icon: "bookmark", run: () => opts.onManage() } : null,
        "-",
        { label: t("bc.mark.delete"), icon: "trash", danger: true, run: () => opts.onDelete?.(b) },
      ];
    });
    // Drag to reorder; dropped on the middle of a folder it goes inside.
    const clearDrop = () => list.querySelectorAll(".bc-drop-before, .bc-drop-after, .bc-drop-into").forEach(n => n.classList.remove("bc-drop-before", "bc-drop-after", "bc-drop-into"));
    const dropAt = e => {
      const node = e.target.closest?.(".bc-mark");
      if (!node || node === more) return null;
      const r = node.getBoundingClientRect();
      const x = rtl() ? r.right - e.clientX : e.clientX - r.left;
      if (node.dataset.folder && x > r.width * 0.25 && x < r.width * 0.75) return { node, into: true };
      return { node, after: x > r.width / 2 };
    };
    list.addEventListener("dragstart", e => { dragId = e.target.closest?.(".bc-mark")?.dataset.id ?? null; if (dragId) { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("application/x-pkm-bookmark", dragId); } });
    list.addEventListener("dragend", () => { dragId = null; clearDrop(); });
    list.addEventListener("dragover", e => {
      if (!dragId) return;
      e.preventDefault();
      clearDrop();
      const at = dropAt(e);
      if (at && at.node.dataset.id !== dragId) at.node.classList.add(at.into ? "bc-drop-into" : at.after ? "bc-drop-after" : "bc-drop-before");
    });
    list.addEventListener("drop", e => {
      if (!dragId) return;
      e.preventDefault();
      const at = dropAt(e);
      clearDrop();
      if (!at || at.node.dataset.id === dragId) return;
      if (at.into) return opts.onMove?.(dragId, at.node.dataset.id, -1);
      const order = items.map(x => x.id).filter(x => x !== dragId);
      opts.onMove?.(dragId, null, order.indexOf(at.node.dataset.id) + (at.after ? 1 : 0));
    });
    if (typeof ResizeObserver === "function") new ResizeObserver(() => layout()).observe(root);
    return { set, element: root, layout };
  }

  // ---- the star in the address field --------------------------------------------------------------------------------
  function starButton(button, { t }) {
    button.classList.add("bc-star");
    let on = false;
    const paint = () => {
      button.replaceChildren(codicon(on ? "star-full" : "star-empty"));
      button.title = t(on ? "bc.star.edit" : "bc.star.add");
      button.setAttribute("aria-label", button.title);
      button.setAttribute("aria-pressed", String(on));
    };
    paint();
    return { set(value) { on = !!value; paint(); }, get on() { return on; } };
  }

  // ---- keyboard shortcuts -------------------------------------------------------------------------------------------
  /**
   * shortcuts(root, handlers): the browser's keys while focus is inside root (capture phase; a handled key is
   * preventDefault()ed and goes no further, so bc-viewport does not forward it to the page). Handlers: newTab,
   * closeTab, nextTab, prevTab, selectTab(n | "last"), restoreTab, bookmark, toggleBookmarks, focusAddress, back,
   * forward, reload. Browsers keep some keys for themselves (Ctrl+T / W / N in Chrome's own window): use the buttons there.
   */
  function shortcuts(root, h) {
    const run = (name, ...args) => { if (!h[name]) return false; h[name](...args); return true; };
    root.addEventListener("keydown", e => {
      if (e.defaultPrevented || e.isComposing) return;
      const mod = e.ctrlKey || e.metaKey, k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      let done = false;
      if (mod && !e.altKey) {
        if (k === "t" && e.shiftKey) done = run("restoreTab");
        else if (k === "t") done = run("newTab");
        else if (k === "w" && !e.shiftKey) done = run("closeTab");
        else if (k === "Tab" || k === "PageDown" || k === "PageUp") done = run(e.shiftKey || k === "PageUp" ? "prevTab" : "nextTab");
        else if (/^[1-8]$/.test(k) && !e.shiftKey) done = run("selectTab", Number(k) - 1);
        else if (k === "9" && !e.shiftKey) done = run("selectTab", "last");
        else if (k === "d" && !e.shiftKey) done = run("bookmark");
        else if (k === "b" && e.shiftKey) done = run("toggleBookmarks");
        else if (k === "l" && !e.shiftKey) done = run("focusAddress");
        else if (k === "r" && !e.shiftKey) done = run("reload");
      } else if (e.altKey && !mod && (k === "ArrowLeft" || k === "ArrowRight")) done = run((k === "ArrowLeft") !== rtl() ? "back" : "forward");
      else if (!mod && !e.altKey && k === "F5") done = run("reload");
      else if (!mod && !e.altKey && k === "F6") done = run("focusAddress");
      if (done) { e.preventDefault(); e.stopPropagation(); }
    }, true);
  }

  window.BrowserChrome = Object.assign(window.BrowserChrome || {}, { tabStrip, bookmarksBar, starButton, shortcuts, safeIcon });
})();
