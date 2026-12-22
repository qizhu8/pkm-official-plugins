/* PKM UI kit 1.2 runtime — theme bridge, calls to the view's own plugin, i18n and the few behaviours the kit's
   components need (collapsible navigation panel, tabs, toasts, chart colors). See framework/ui-kit/README.md. */
(() => {
  const VERSION = "1.2.0";
  const root = document.documentElement;
  // The shell loads the kit only for its components (context menus, confirm): it owns the language, so the kit leaves
  // <html lang/dir> and the page alone there.
  const embedded = !!document.currentScript?.hasAttribute("data-pkm-shell");

  /* ── i18n ── Catalogs register themselves (ui/locales/<lang>.js: PKM.i18n.register("<lang>", {...})). Lookup:
     exact locale → base language → en → the key itself. {name} placeholders are replaced from vars. */
  const catalogs = Object.create(null);
  const normalize = tag => {
    const t = String(tag || "en").toLowerCase().replace(/_/g, "-");
    if (t === "zh" || t === "zh-cn" || t === "zh-sg" || t.startsWith("zh-hans")) return "zh-hans";
    if (t === "zh-tw" || t === "zh-hk" || t.startsWith("zh-hant")) return "zh-hant";
    return t;
  };
  let locale = normalize(navigator.language);   // until the shell posts the Settings › Language choice
  const chain = () => [...new Set([locale, locale.split("-")[0], "en"])];
  function t(key, vars) {
    let text;
    for (const lang of chain()) if (catalogs[lang] && Object.hasOwn(catalogs[lang], key)) { text = catalogs[lang][key]; break; }
    if (text === undefined) text = key;
    return vars ? String(text).replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : m)) : String(text);
  }
  const ATTRS = [["data-i18n-title", "title"], ["data-i18n-placeholder", "placeholder"], ["data-i18n-aria-label", "aria-label"]];
  function apply(scope = document) {
    const vars = el => (el.dataset.i18nVars ? JSON.parse(el.dataset.i18nVars) : undefined);
    scope.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n, vars(el)); });
    for (const [data, attr] of ATTRS) scope.querySelectorAll(`[${data}]`).forEach(el => el.setAttribute(attr, t(el.getAttribute(data), vars(el))));
    if (embedded) return;
    root.lang = locale;
    root.dir = /^(ar|he|fa|ur)(-|$)/.test(locale) ? "rtl" : "ltr";
  }
  function setLocale(tag) {
    const next = normalize(tag);
    if (next === locale) return;
    locale = next; apply(); dispatchEvent(new CustomEvent("pkm:locale", { detail: { locale } }));
  }
  const i18n = {
    register(lang, dict) { catalogs[normalize(lang)] = { ...(catalogs[normalize(lang)] || {}), ...dict }; if (document.readyState !== "loading") apply(); },
    apply, t, setLocale,
    get locale() { return locale; },
  };

  // The kit's own strings.
  i18n.register("en", { "pkm.ui.collapse": "Collapse navigation", "pkm.ui.expand": "Expand navigation", "pkm.ui.close": "Close" });
  i18n.register("zh-hans", { "pkm.ui.collapse": "折叠导航", "pkm.ui.expand": "展开导航", "pkm.ui.close": "关闭" });
  i18n.register("es", { "pkm.ui.collapse": "Contraer la navegación", "pkm.ui.expand": "Expandir la navegación", "pkm.ui.close": "Cerrar" });
  i18n.register("ja", { "pkm.ui.collapse": "ナビゲーションを折りたたむ", "pkm.ui.expand": "ナビゲーションを展開", "pkm.ui.close": "閉じる" });
  i18n.register("ko", { "pkm.ui.collapse": "탐색 접기", "pkm.ui.expand": "탐색 펼치기", "pkm.ui.close": "닫기" });
  i18n.register("fr", { "pkm.ui.collapse": "Réduire la navigation", "pkm.ui.expand": "Développer la navigation", "pkm.ui.close": "Fermer" });
  i18n.register("de", { "pkm.ui.collapse": "Navigation einklappen", "pkm.ui.expand": "Navigation ausklappen", "pkm.ui.close": "Schließen" });
  i18n.register("pt-br", { "pkm.ui.collapse": "Recolher a navegação", "pkm.ui.expand": "Expandir a navegação", "pkm.ui.close": "Fechar" });
  i18n.register("it", { "pkm.ui.collapse": "Comprimi la navigazione", "pkm.ui.expand": "Espandi la navigazione", "pkm.ui.close": "Chiudi" });
  i18n.register("ru", { "pkm.ui.collapse": "Свернуть навигацию", "pkm.ui.expand": "Развернуть навигацию", "pkm.ui.close": "Закрыть" });
  i18n.register("ar", { "pkm.ui.collapse": "طي التنقل", "pkm.ui.expand": "توسيع التنقل", "pkm.ui.close": "إغلاق" });
  for (const [lang, more] of [["en", "More actions"], ["zh-hans", "更多操作"], ["es", "Más acciones"], ["ja", "その他の操作"], ["ko", "추가 작업"],
    ["fr", "Plus d’actions"], ["de", "Weitere Aktionen"], ["pt-br", "Mais ações"], ["it", "Altre azioni"], ["ru", "Другие действия"], ["ar", "مزيد من الإجراءات"]])
    i18n.register(lang, { "pkm.ui.more": more });
  for (const [lang, ok, cancel] of [["en", "OK", "Cancel"], ["zh-hans", "确定", "取消"], ["es", "Aceptar", "Cancelar"], ["ja", "OK", "キャンセル"],
    ["ko", "확인", "취소"], ["fr", "OK", "Annuler"], ["de", "OK", "Abbrechen"], ["pt-br", "OK", "Cancelar"], ["it", "OK", "Annulla"],
    ["ru", "ОК", "Отмена"], ["ar", "موافق", "إلغاء"]])
    i18n.register(lang, { "pkm.ui.ok": ok, "pkm.ui.cancel": cancel });
  for (const [lang, copied, title, hand, handMac] of [
    ["en", "Copied to the clipboard.", "Copy", "This page cannot reach the clipboard. Press Ctrl+C to copy the selected text.", "This page cannot reach the clipboard. Press ⌘C to copy the selected text."],
    ["zh-hans", "已复制到剪贴板。", "复制", "此页面无法访问剪贴板。请按 Ctrl+C 复制选中的文本。", "此页面无法访问剪贴板。请按 ⌘C 复制选中的文本。"],
    ["es", "Copiado al portapapeles.", "Copiar", "Esta página no puede acceder al portapapeles. Pulse Ctrl+C para copiar el texto seleccionado.", "Esta página no puede acceder al portapapeles. Pulse ⌘C para copiar el texto seleccionado."],
    ["ja", "クリップボードにコピーしました。", "コピー", "このページからクリップボードにアクセスできません。Ctrl+C を押して選択したテキストをコピーしてください。", "このページからクリップボードにアクセスできません。⌘C を押して選択したテキストをコピーしてください。"],
    ["ko", "클립보드에 복사했습니다.", "복사", "이 페이지에서 클립보드에 접근할 수 없습니다. Ctrl+C를 눌러 선택한 텍스트를 복사하세요.", "이 페이지에서 클립보드에 접근할 수 없습니다. ⌘C를 눌러 선택한 텍스트를 복사하세요."],
    ["fr", "Copié dans le presse-papiers.", "Copier", "Cette page n’a pas accès au presse-papiers. Appuyez sur Ctrl+C pour copier le texte sélectionné.", "Cette page n’a pas accès au presse-papiers. Appuyez sur ⌘C pour copier le texte sélectionné."],
    ["de", "In die Zwischenablage kopiert.", "Kopieren", "Diese Seite kann nicht auf die Zwischenablage zugreifen. Drücken Sie Strg+C, um den markierten Text zu kopieren.", "Diese Seite kann nicht auf die Zwischenablage zugreifen. Drücken Sie ⌘C, um den markierten Text zu kopieren."],
    ["pt-br", "Copiado para a área de transferência.", "Copiar", "Esta página não consegue acessar a área de transferência. Pressione Ctrl+C para copiar o texto selecionado.", "Esta página não consegue acessar a área de transferência. Pressione ⌘C para copiar o texto selecionado."],
    ["it", "Copiato negli appunti.", "Copia", "Questa pagina non può accedere agli appunti. Premi Ctrl+C per copiare il testo selezionato.", "Questa pagina non può accedere agli appunti. Premi ⌘C per copiare il testo selezionato."],
    ["ru", "Скопировано в буфер обмена.", "Копировать", "Эта страница не может обратиться к буферу обмена. Нажмите Ctrl+C, чтобы скопировать выделенный текст.", "Эта страница не может обратиться к буферу обмена. Нажмите ⌘C, чтобы скопировать выделенный текст."],
    ["ar", "تم النسخ إلى الحافظة.", "نسخ", "لا يمكن لهذه الصفحة الوصول إلى الحافظة. اضغط Ctrl+C لنسخ النص المحدد.", "لا يمكن لهذه الصفحة الوصول إلى الحافظة. اضغط ⌘C لنسخ النص المحدد."]])
    i18n.register(lang, { "pkm.ui.copied": copied, "pkm.ui.copyTitle": title, "pkm.ui.copyHand": hand, "pkm.ui.copyHandMac": handMac });

  /* ── Theme ── Sandboxed views inherit nothing: the shell posts { type: "pkm.theme", kind, vars, locale? }. */
  addEventListener("message", event => {
    const m = event.data;
    if (event.source !== parent || m?.type !== "pkm.theme") return;
    for (const [k, v] of Object.entries(m.vars ?? {})) if (/^--(vscode|pkm)-[\w-]+$/.test(k)) root.style.setProperty(k, String(v));
    // The shell may post before <body> exists (the kit loads in <head>).
    const kind = () => {
      document.body.classList.remove("vscode-dark", "vscode-light", "vscode-high-contrast", "vscode-high-contrast-light");
      if (/^vscode-[a-z-]+$/.test(m.kind ?? "")) document.body.classList.add(m.kind);
    };
    document.body ? kind() : addEventListener("DOMContentLoaded", kind, { once: true });
    if (m.locale) setLocale(m.locale);
  });

  /* ── Visibility ── The shell keeps a visited view's frame, hidden, while another tab is shown, and posts
     { type: "pkm.visibility", visible, hiddenMs }. document.hidden / visibilityState then say so (polling that checks
     them pauses) and `visibilitychange` fires. PKM.onShow(fn) runs fn({ hiddenMs }) each time the view is shown
     again; a view that registers it refreshes its data itself, and the shell never reloads it for staleness. */
  let shellHidden = false;
  const proto = Document.prototype, nativeHidden = Object.getOwnPropertyDescriptor(proto, "hidden"),
    nativeState = Object.getOwnPropertyDescriptor(proto, "visibilityState");
  if (nativeHidden?.get && nativeState?.get) {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => shellHidden || nativeHidden.get.call(document) });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (shellHidden ? "hidden" : nativeState.get.call(document)) });
  }
  const showListeners = new Set();
  addEventListener("message", event => {
    const m = event.data;
    if (event.source !== parent || m?.type !== "pkm.visibility" || !m.visible === shellHidden) return;
    shellHidden = !m.visible;
    document.dispatchEvent(new Event("visibilitychange"));
    if (shellHidden) return;
    for (const fn of showListeners) { try { fn({ hiddenMs: Number(m.hiddenMs) || 0 }); } catch (error) { console.error(error); } }
  });
  function onShow(fn) {
    if (!showListeners.size) parent.postMessage({ type: "pkm.view.live" }, "*");
    showListeners.add(fn);
    return () => showListeners.delete(fn);
  }

  /* ── Calls ── A view talks only to its own plugin, through the shell. */
  let next = 1;
  const waiting = new Map();
  addEventListener("message", event => {
    const r = event.data;
    if (event.source !== parent || r?.type !== "pkm.reply" || !waiting.has(r.id)) return;
    const { resolve, reject } = waiting.get(r.id);
    waiting.delete(r.id);
    r.error ? reject(new Error(r.error)) : resolve(r.result);
  });
  function call(kind, name, args, extra) {
    return new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      parent.postMessage({ type: "pkm.call", id, kind, name, args, ...extra }, "*");
    });
  }

  /* ── Components ── */
  // .pkm-split: the .pkm-divider button collapses / restores the .pkm-nav panel; dragging the divider resizes it.
  function nav(split) {
    const button = split.querySelector(":scope > .pkm-divider > button");
    if (!button) return;
    // .end: the panel (.pkm-side) sits at the inline end, so it grows when the divider moves toward the start.
    const end = split.classList.contains("end");
    let width = 0, auto = false, wasNarrow = null;
    // A narrow view (e.g. in the side panel; below `data-narrow` px, default 600) collapses its navigation panel, which
    // then opens as a drawer over the content (.narrow), and opens it again beside the content when it is wide enough —
    // unless the user chose otherwise with the divider button.
    const fit = () => {
      if (end || !split.clientWidth) return;
      const narrow = split.clientWidth < (Number(split.dataset.narrow) || 600), collapsed = split.classList.contains("collapsed");
      if (narrow === wasNarrow) return;
      wasNarrow = narrow;
      split.classList.toggle("narrow", narrow);
      if (narrow && !collapsed) { split.classList.add("collapsed"); auto = true; }
      else if (!narrow && collapsed && auto) { split.classList.remove("collapsed"); auto = false; }
      paint();
    };
    const paint = () => {
      const collapsed = split.classList.contains("collapsed"), narrow = split.classList.contains("narrow");
      split.style.gridTemplateColumns = !collapsed && !narrow && width ? (end ? `minmax(0, 1fr) 14px ${width}px` : `${width}px 14px minmax(0, 1fr)`) : "";
      // Points the way the panel moves: toward its edge to collapse, away from it to expand (mirrored in RTL).
      button.innerHTML = `<span class="codicon codicon-chevron-${collapsed !== (root.dir === "rtl") !== end ? "right" : "left"}"></span>`;
      button.title = t(collapsed ? "pkm.ui.expand" : "pkm.ui.collapse");
      button.setAttribute("aria-label", button.title);
      button.setAttribute("aria-expanded", String(!collapsed));
    };
    button.addEventListener("click", () => { split.classList.toggle("collapsed"); auto = false; paint(); });
    // The drawer closes on Escape and on a click beside it.
    const drawer = () => split.classList.contains("narrow") && !split.classList.contains("collapsed");
    const shut = () => { split.classList.add("collapsed"); auto = false; paint(); };
    split.addEventListener("pointerdown", event => {
      const own = [...split.children].filter(c => c.matches(".pkm-nav, .pkm-divider"));
      if (drawer() && !own.some(c => c.contains(event.target)) && !event.target.closest?.(".pkm-menu, .pkm-dialog")) shut();
    });
    split.addEventListener("keydown", event => { if (event.key === "Escape" && drawer() && !event.defaultPrevented) { shut(); button.focus(); } });
    button.parentElement.addEventListener("pointerdown", event => {
      if (event.target.closest("button") || split.classList.contains("collapsed") || split.classList.contains("narrow")) return;
      const panel = split.querySelector(end ? ":scope > .pkm-side" : ":scope > .pkm-nav"), start = event.clientX, from = panel.offsetWidth;
      const max = Math.max(180, split.clientWidth - 240);
      const move = m => { width = Math.round(Math.max(180, Math.min(max, from + ((root.dir === "rtl") !== end ? start - m.clientX : m.clientX - start)))); paint(); };
      addEventListener("pointermove", move);
      addEventListener("pointerup", () => removeEventListener("pointermove", move), { once: true });
      event.preventDefault();
    });
    addEventListener("pkm:locale", paint);
    paint();
    fit();
    if (typeof ResizeObserver === "function") new ResizeObserver(fit).observe(split);
  }
  // .pkm-tabs / .pkm-icon-tabs / .pkm-seg: one selected button; onChange(value) with the button's data-value.
  function tabs(container, onChange) {
    const pressed = container.classList.contains("pkm-seg") ? "aria-pressed" : "aria-selected";
    container.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!button || !container.contains(button) || button.getAttribute(pressed) === "true") return;
      container.querySelectorAll(":scope > button").forEach(b => b.setAttribute(pressed, String(b === button)));
      onChange?.(button.dataset.value);
    });
  }
  // .pkm-tree-group headers toggle the following siblings up to the next group of the same depth.
  function tree(list) {
    list.addEventListener("click", event => {
      const group = event.target.closest(".pkm-tree-group");
      if (!group || !list.contains(group)) return;
      const open = group.getAttribute("aria-expanded") !== "true";
      group.setAttribute("aria-expanded", String(open));
      const depth = Number(getComputedStyle(group).getPropertyValue("--d") || 0);
      for (let el = group.nextElementSibling; el; el = el.nextElementSibling) {
        if (el.classList.contains("pkm-tree-group") && Number(getComputedStyle(el).getPropertyValue("--d") || 0) <= depth) break;
        el.hidden = !open;
      }
    });
  }
  /* A .pkm-nav-dock (e.g. Trash at the bottom of a tree pane): its .pkm-dock-row opens and closes the .pkm-dock-panel
     above it (click, Enter, Space; Escape closes and returns focus to the row). Buttons inside the row act on their own.
     onToggle(open) follows every change, so the view renders the panel's content when it opens.
     Returns { open(value = toggle), get isOpen }. */
  function dock(el, { onToggle } = {}) {
    const row = el.querySelector(".pkm-dock-row"), panel = el.querySelector(".pkm-dock-panel");
    let isOpen = row?.getAttribute("aria-expanded") === "true";
    const open = (value = !isOpen) => {
      isOpen = !!value;
      row?.setAttribute("aria-expanded", String(isOpen));
      if (panel) panel.hidden = !isOpen;
      onToggle?.(isOpen);
    };
    row?.addEventListener("click", event => { if (!event.target.closest("button, a, input, select")) open(); });
    row?.addEventListener("keydown", event => { if ((event.key === "Enter" || event.key === " ") && event.target === row) { event.preventDefault(); open(); } });
    el.addEventListener("keydown", event => { if (event.key === "Escape" && isOpen) { event.stopPropagation(); open(false); row?.focus(); } });
    return { open, get isOpen() { return isOpen; } };
  }
  /* Multi-selection of the rows of a .pkm-tree / .pkm-list (`rows` selector, `key(row)` its identity). Ctrl/Cmd+click
     toggles a row, Shift+click selects the visible range from the last clicked row (Ctrl+Shift adds it); in select mode
     (the list gets .selecting and its .pkm-select-check boxes show) a plain click toggles. A .pkm-select-check in a
     .pkm-tree-group header selects every row of that group (tri-state). Keys: Space / Ctrl+Space toggle the focused
     row, Shift+Space and Shift+Arrow extend, Arrows move, Ctrl+A selects all visible rows, Escape leaves select mode.
     Handled clicks and keys stop in the capture phase, so the view's own row handlers (open, collapse) do not run.
     A non-empty selection is always in select mode; leaving it clears the selection. Call sync() after re-rendering
     the rows; onChange(keys, mode) follows every change. */
  function multiSelect(list, { rows = "[data-key]", key = row => row.dataset.key, onChange } = {}) {
    const selected = new Set();
    let mode = false, anchor = null;
    const all = () => [...list.querySelectorAll(rows)];
    const visible = () => all().filter(row => !row.hidden);
    const groupRows = group => {
      const out = [];
      for (let el = group.nextElementSibling; el && !el.classList.contains("pkm-tree-group"); el = el.nextElementSibling) if (el.matches(rows)) out.push(el);
      return out;
    };
    function sync() {
      const present = new Set(all().map(key));
      for (const k of selected) if (!present.has(k)) selected.delete(k);
      if (!selected.size && !mode) anchor = null;
      list.classList.toggle("selecting", mode);
      for (const row of all()) {
        const on = selected.has(key(row)), box = row.querySelector(":scope > .pkm-select-check");
        row.setAttribute("aria-selected", String(on));
        if (box) box.checked = on;
      }
      for (const group of list.querySelectorAll(".pkm-tree-group")) {
        const box = group.querySelector(":scope > .pkm-select-check");
        if (!box) continue;
        const keys = groupRows(group).map(key), n = keys.filter(k => selected.has(k)).length;
        box.checked = !!keys.length && n === keys.length; box.indeterminate = n > 0 && n < keys.length; box.disabled = !keys.length;
      }
    }
    const changed = () => { if (selected.size) mode = true; sync(); onChange?.([...selected], mode); };
    const toggle = row => { const k = key(row); selected.has(k) ? selected.delete(k) : selected.add(k); anchor = k; };
    function extend(row, add) {
      const keys = visible().map(key), to = keys.indexOf(key(row));
      let from = keys.indexOf(anchor);
      if (from < 0) { from = to; anchor = key(row); }
      if (!add) selected.clear();
      for (const k of keys.slice(Math.min(from, to), Math.max(from, to) + 1)) selected.add(k);
    }
    const api = {
      get mode() { return mode; },
      get keys() { return [...selected]; },
      has: k => selected.has(k),
      /** Enter or leave select mode (leaving clears the selection). */
      setMode(on) { mode = !!on; if (!mode) { selected.clear(); anchor = null; } changed(); },
      /** Select (or unselect) these keys. */
      set(keys, on = true) { for (const k of keys) on ? selected.add(k) : selected.delete(k); mode = mode || on; changed(); },
      /** Keys of the rows under a .pkm-tree-group header. */
      groupKeys: group => groupRows(group).map(key),
      sync,
    };
    list.addEventListener("click", event => {
      const box = event.target.closest(".pkm-select-check"), row = event.target.closest(rows), group = event.target.closest(".pkm-tree-group");
      if (box && group && !row) {
        event.stopPropagation();
        const keys = api.groupKeys(group);
        return api.set(keys, !keys.every(k => selected.has(k)));
      }
      if (!row || !list.contains(row) || (!box && event.target.closest("button, a, input, select, textarea"))) return;
      const add = event.ctrlKey || event.metaKey;
      if (!box && !add && !event.shiftKey && !mode) return;
      event.stopPropagation();
      if (!box) event.preventDefault();
      if (event.shiftKey) extend(row, add); else toggle(row);
      mode = true; changed();
    }, true);
    list.addEventListener("keydown", event => {
      if (event.key === "Escape" && mode) { event.stopPropagation(); return api.setMode(false); }
      const row = event.target.closest(rows);
      if (!row || event.target !== row) return;
      const add = event.ctrlKey || event.metaKey;
      if ((event.key === "a" || event.key === "A") && add && mode) {
        event.preventDefault(); event.stopPropagation();
        return api.set(visible().map(key));
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const shown = visible(), next = shown[shown.indexOf(row) + (event.key === "ArrowDown" ? 1 : -1)];
        if (!next) return;
        event.preventDefault(); next.focus();
        if (event.shiftKey) { if (anchor === null) anchor = key(row); extend(next, add); mode = true; changed(); }
        return;
      }
      if (event.key !== " " || (!mode && !add && !event.shiftKey)) return;
      event.preventDefault(); event.stopPropagation();
      if (event.shiftKey) extend(row, add); else toggle(row);
      mode = true; changed();
    }, true);
    return api;
  }
  // .pkm-flow: draw the links of a layered graph. edges = [{ from, to, loop? }] by the nodes' data-node; call after layout.
  function flow(container, edges) {
    let svg = container.querySelector(":scope > svg");
    if (!svg) { svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); container.prepend(svg); }
    const box = container.getBoundingClientRect(), rtl = root.dir === "rtl";
    const at = id => container.querySelector(`[data-node="${CSS.escape(id)}"]`)?.getBoundingClientRect();
    const x = (r, end) => (end !== rtl ? r.right : r.left) - box.left + container.scrollLeft;
    const y = r => r.top + r.height / 2 - box.top + container.scrollTop;
    svg.setAttribute("width", String(container.scrollWidth)); svg.setAttribute("height", String(container.scrollHeight));
    svg.innerHTML = edges.map(e => {
      const a = at(e.from), b = at(e.to);
      if (!a || !b) return "";
      const x1 = x(a, true), y1 = y(a), x2 = x(b, false), y2 = y(b), bend = (x2 - x1) / 2;
      return `<path class="${e.loop ? "loop" : ""}" d="M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}"/>`;
    }).join("");
  }
  function toast(text, { icon = "info", ms = 5000 } = {}) {
    document.querySelector(".pkm-toast")?.remove();
    const el = document.createElement("div");
    el.className = "pkm-toast"; el.setAttribute("role", "status");
    el.innerHTML = `<span class="codicon codicon-${icon}"></span><span></span>`;
    el.lastChild.textContent = text;
    document.body.append(el);
    setTimeout(() => el.remove(), ms);
    return el;
  }
  // Chart colors for any library (SVG, canvas, ForceGraph…): series palette, axis, grid, font.
  const chart = {
    theme() {
      const cs = getComputedStyle(root), v = n => cs.getPropertyValue(n).trim();
      return {
        palette: [1, 2, 3, 4, 5, 6, 7, 8].map(i => v(`--pkm-chart-${i}`)),
        status: { ok: v("--pkm-ok"), info: v("--pkm-info"), warn: v("--pkm-warn"), err: v("--pkm-err"), idle: v("--pkm-idle") },
        tiers: { short: v("--pkm-tier-short"), mid: v("--pkm-tier-mid"), long: v("--pkm-tier-long") },
        axis: v("--pkm-chart-axis"), grid: v("--pkm-chart-grid"), fg: v("--pkm-fg"), bg: v("--pkm-bg"),
        font: v("--pkm-font"), fontSize: v("--pkm-fs-xs"),
      };
    },
    /* Shares of a whole as a ring (.pkm-donut): segments [{ value, status, label }] (status: ok info warn err idle accent)
       and an optional centre figure { value, label }; each segment's title is its label (already translated). */
    donut(el, segments, center = {}) {
      const NS = "http://www.w3.org/2000/svg", total = segments.reduce((s, x) => s + Math.max(0, +x.value || 0), 0);
      el.classList.add("pkm-donut");
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", "0 0 42 42");
      svg.setAttribute("aria-hidden", "true");
      const ring = cls => { const c = document.createElementNS(NS, "circle"); c.setAttribute("cx", "21"); c.setAttribute("cy", "21"); c.setAttribute("r", "15.915"); if (cls) c.setAttribute("class", cls); return c; };
      svg.append(ring(""));
      let at = 0;
      for (const x of segments) {
        const share = total ? Math.max(0, +x.value || 0) / total * 100 : 0;
        if (!share) continue;
        const c = ring(x.status ?? "accent");
        c.setAttribute("stroke-dasharray", `${share} ${100 - share}`);
        c.setAttribute("stroke-dashoffset", String(-at));
        if (x.label) { const title = document.createElementNS(NS, "title"); title.textContent = x.label; c.append(title); }
        svg.append(c);
        at += share;
      }
      const label = document.createElement("span"), b = document.createElement("b"), small = document.createElement("small");
      b.textContent = center.value ?? "";
      small.textContent = center.label ?? "";
      label.append(b, small);
      el.replaceChildren(svg, label);
      return el;
    },
    /* A trend in a line (.pkm-spark): values oldest first (null = a gap), scaled to [0, max ?? the largest value]. Returns
       an <svg> to place anywhere; `status` colors it, `label` (translated) is its accessible name. */
    spark(values, { max, status, label } = {}) {
      const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg");
      svg.setAttribute("class", `pkm-spark${status ? ` ${status}` : ""}`);
      svg.setAttribute("viewBox", "0 0 100 24");
      svg.setAttribute("preserveAspectRatio", "none");
      if (label) { svg.setAttribute("role", "img"); svg.setAttribute("aria-label", label); } else svg.setAttribute("aria-hidden", "true");
      const nums = values.filter(v => Number.isFinite(v));
      // Without a fixed maximum, leave headroom so a flat series is a line, not a filled block.
      const top = Number.isFinite(max) && max > 0 ? Math.max(max, ...nums) : Math.max(...nums, 1e-9) * 1.25;
      const n = Math.max(values.length - 1, 1);
      const rtl = document.documentElement.dir === "rtl";
      let line = "", area = "", run = [];
      const flush = () => {
        if (!run.length) return;
        line += run.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" ") + " ";
        area += `M${run[0][0]} 24 ` + run.map(([x, y]) => `L${x} ${y}`).join(" ") + ` L${run[run.length - 1][0]} 24 Z `;
        run = [];
      };
      values.forEach((v, i) => {
        if (!Number.isFinite(v)) return flush();
        const x = +((rtl ? n - i : i) / n * 100).toFixed(2), y = +(23 - Math.min(v, top) / top * 21).toFixed(2);
        run.push([x, y]);
      });
      flush();
      for (const [cls, d] of [["area", area], ["line", line]]) {
        if (!d) continue;
        const path = document.createElementNS(NS, "path");
        path.setAttribute("class", cls);
        path.setAttribute("d", d.trim());
        svg.append(path);
      }
      return svg;
    },
  };

  /* ── 3D point cloud ── PKM.pointCloud(canvas, options) draws points in 3D on a 2D canvas inside a .pkm-cloud frame
     (the User Profile's memory cloud, the Research map). Drag rotates, Shift/right/middle drag pans, the wheel zooms;
     with the canvas focused, arrows rotate, + / − zoom, 0 resets and Escape clears the selection. A click selects
     (onSelect(id | null)). Colors come from PKM.chart.theme(); with prefers-reduced-motion nothing spins or animates.
     options: points [{ id, x, y, z, group }], look(point, theme) → { color, alpha, r, ring } | null (hidden),
     tooltip(point) → HTML | null, onSelect, links: "group" (faint lines inside a group), edges [[id, id]], spin,
     glow (default: up to 800 points). Returns { setPoints, setEdges, paint, select, fit, reset, setSpin, theme, projected },
     also kept as canvas.pkmCloud. */
  function pointCloud(canvas, o = {}) {
    const ctx = canvas.getContext("2d"), frame = canvas.parentElement;
    let points = [], edges = [], yaw = 0.6, pitch = -0.25, zoom = 1, pan = [0, 0], center = [0, 0, 0], unit = 1;
    let theme = chart.theme(), drag = null, raf = 0, hover = null, selected = null, spin = !!o.spin, tween = null, drawn = [];
    const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
    let tip = null;
    if (o.tooltip) { tip = document.createElement("div"); tip.className = "pkm-cloud-tip"; tip.hidden = true; frame.append(tip); }
    if (!canvas.hasAttribute("tabindex")) canvas.tabIndex = 0;
    if (o.points) points = o.points;
    if (o.edges) edges = o.edges;
    function project(n, w, h) {
      const px = (n.x - center[0]) * unit, py = (n.y - center[1]) * unit, pz = (n.z - center[2]) * unit;
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
      const x = px * cy - pz * sy, z1 = px * sy + pz * cy, y = py * cp - z1 * sp, z = py * sp + z1 * cp;
      const s = 600 / (600 + z) * zoom * Math.min(w, h) / 460;
      return { x: w / 2 + pan[0] + x * s, y: h / 2 + pan[1] + y * s, z, s };
    }
    const look = n => (o.look ? o.look(n, theme) : { color: theme.palette[0], alpha: 1, r: 3 });
    function paint() {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(draw);
    }
    function draw() {
      const dpr = devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      let moving = false;
      if (tween) {
        const k = Math.min(1, (performance.now() - tween.start) / 350), e = 1 - (1 - k) ** 3;
        center = tween.from.center.map((v, i) => v + (tween.to.center[i] - v) * e); unit = tween.from.unit + (tween.to.unit - tween.from.unit) * e;
        if (k >= 1) tween = null; else moving = true;
      }
      const pts = [], byId = new Map();
      for (const n of points) {
        const l = look(n);
        if (!l) continue;
        const q = { n, l, ...project(n, w, h) };
        if (q.z < -540) continue; // behind the viewer (a close-up fit)
        pts.push(q); byId.set(n.id, q);
      }
      ctx.strokeStyle = theme.grid; ctx.lineWidth = 1; ctx.globalAlpha = .5;
      if (o.links === "group") {
        const last = new Map();
        for (const q of pts) { const prev = last.get(q.n.group); if (prev) { ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(q.x, q.y); ctx.stroke(); } last.set(q.n.group, q); }
      }
      for (const [a, b] of edges) {
        const p = byId.get(a), q = byId.get(b);
        if (p && q) { ctx.globalAlpha = .5 * Math.min(p.l.alpha, q.l.alpha); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); }
      }
      pts.sort((a, b) => b.z - a.z);
      const glow = o.glow ?? pts.length <= 800;
      for (const q of pts) {
        const l = q.l, r = l.r * q.s * 1.4;
        q.r = r;
        ctx.globalAlpha = l.alpha; ctx.fillStyle = l.color; ctx.shadowColor = l.color; ctx.shadowBlur = glow ? r * 3 : 0;
        ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2); ctx.fill();
        ctx.shadowBlur = 0;
        if (l.ring) { ctx.globalAlpha = Math.max(.3, l.alpha); ctx.strokeStyle = l.ring; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(q.x, q.y, r + 3, 0, Math.PI * 2); ctx.stroke(); }
        if (selected === q.n.id || hover === q.n.id) { ctx.globalAlpha = 1; ctx.strokeStyle = theme.fg; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(q.x, q.y, r + 6, 0, Math.PI * 2); ctx.stroke(); }
      }
      ctx.globalAlpha = 1;
      drawn = pts;
      const spinning = spin && !drag && !reduced();
      if (spinning) yaw += .0025;
      if (spinning || moving) raf = requestAnimationFrame(draw);
    }
    function pick(event) {
      const rect = canvas.getBoundingClientRect(), x = event.clientX - rect.left, y = event.clientY - rect.top;
      let best = null, dist = Infinity;
      for (const q of drawn) { const d = Math.hypot(q.x - x, q.y - y); if (d < Math.max(8, q.r + 4) && d < dist) { best = q; dist = d; } }
      return best && { point: best.n, mx: x, my: y };
    }
    const choose = id => { selected = id; o.onSelect?.(id); paint(); };
    canvas.addEventListener("pointerdown", e => {
      drag = { x: e.clientX, y: e.clientY, moved: false, pan: e.shiftKey || e.button === 1 || e.button === 2 };
      canvas.setPointerCapture(e.pointerId); canvas.classList.add("dragging");
    });
    canvas.addEventListener("contextmenu", e => e.preventDefault());
    canvas.addEventListener("pointermove", e => {
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
        if (drag.pan) { pan[0] += dx; pan[1] += dy; }
        else { yaw += dx * .008; pitch = Math.max(-1.4, Math.min(1.4, pitch + dy * .008)); }
        drag.x = e.clientX; drag.y = e.clientY; paint();
        return;
      }
      const q = pick(e);
      hover = q?.point.id ?? null;
      if (tip) {
        const html = q ? o.tooltip(q.point) : null;
        tip.hidden = !html;
        if (html) {
          tip.innerHTML = html;
          // Pointer coordinates are physical (left/top) in either direction.
          tip.style.left = `${Math.max(4, Math.min(q.mx + 14, canvas.clientWidth - 290))}px`;
          tip.style.top = `${q.my + 14}px`;
        }
      }
      if (!spin || reduced()) paint();
    });
    canvas.addEventListener("pointerup", e => {
      const moved = drag?.moved; drag = null; canvas.classList.remove("dragging");
      if (!moved && e.button === 0) { const q = pick(e); choose(q ? q.point.id : null); }
      paint();
    });
    canvas.addEventListener("pointerleave", () => { hover = null; if (tip) tip.hidden = true; paint(); });
    canvas.addEventListener("wheel", e => { e.preventDefault(); zoom = Math.max(.2, Math.min(8, zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1))); paint(); }, { passive: false });
    canvas.addEventListener("keydown", e => {
      const step = { ArrowLeft: [-.1, 0], ArrowRight: [.1, 0], ArrowUp: [0, -.1], ArrowDown: [0, .1] }[e.key];
      if (step) { yaw += step[0]; pitch = Math.max(-1.4, Math.min(1.4, pitch + step[1])); }
      else if (e.key === "+" || e.key === "=") zoom = Math.min(8, zoom * 1.1);
      else if (e.key === "-") zoom = Math.max(.2, zoom / 1.1);
      else if (e.key === "0") api.reset();
      else if (e.key === "Escape" && selected !== null) choose(null);
      else return;
      e.preventDefault(); paint();
    });
    new ResizeObserver(paint).observe(canvas);
    addEventListener("message", e => { if (e.data?.type === "pkm.theme") setTimeout(() => { theme = chart.theme(); paint(); }); });
    const api = {
      setPoints(list) { points = list ?? []; paint(); },
      setEdges(list) { edges = list ?? []; paint(); },
      paint,
      select(id) { selected = id ?? null; paint(); },
      setSpin(on) { spin = !!on; paint(); },
      get theme() { return theme; },
      /** Center and scale the view on the points with these ids (all when omitted); animated unless reduced motion. */
      fit(ids) {
        const set = ids ? new Set(ids) : null, chosen = points.filter(n => !set || set.has(n.id));
        if (!chosen.length) return;
        const c = [0, 1, 2].map(i => chosen.reduce((s, n) => s + [n.x, n.y, n.z][i], 0) / chosen.length);
        const radius = Math.max(1e-6, ...chosen.map(n => Math.hypot(n.x - c[0], n.y - c[1], n.z - c[2])));
        const to = { center: c, unit: 190 / radius };
        zoom = 1; pan = [0, 0];
        if (reduced()) { center = to.center; unit = to.unit; tween = null; } else tween = { start: performance.now(), from: { center, unit }, to };
        paint();
      },
      reset() { yaw = .6; pitch = -.25; zoom = 1; pan = [0, 0]; paint(); },
      /** Where the points were drawn last (back to front): [{ id, x, y, r }] in CSS pixels of the canvas. */
      projected: () => drawn.map(q => ({ id: q.n.id, x: q.x, y: q.y, r: q.r })),
    };
    canvas.pkmCloud = api;
    return api;
  }

  /* ── Context menu ── PKM.menu.context(target, items, at?) opens a .pkm-menu.pkm-context at the pointer (or under the
     target for the keyboard); PKM.menu.bind(container, selector, build) wires right-click, Shift+F10 and the ContextMenu
     key for the elements matching selector. items: [{ label, icon, run, disabled, danger, checked, keys, items }, "-"].
     Labels are already translated. The browser's own menu stays wherever build returns nothing and in text fields. */
  const textField = el => el?.closest?.("input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, select, [contenteditable]:not([contenteditable=false])");
  let openMenus = [], menuOrigin = null, closeListeners = null;
  function closeMenus(level = 0, { focus = false } = {}) {
    for (const m of openMenus.splice(level)) m.remove();
    if (level) openMenus[level - 1]?.querySelector('[aria-expanded="true"]')?.setAttribute("aria-expanded", "false");
    if (!openMenus.length) {
      if (closeListeners) { closeListeners(); closeListeners = null; }
      if (focus && menuOrigin?.isConnected) menuOrigin.focus({ preventScroll: true });
      menuOrigin = null;
    }
  }
  const menuButtons = menu => [...menu.querySelectorAll(":scope > button:not(:disabled)")];
  function place(menu, x, y, flip) {
    // Mirror in RTL: the menu grows toward the start side (left) of the pointer. Clamp to the viewport.
    const r = menu.getBoundingClientRect(), w = innerWidth, h = innerHeight, rtl = root.dir === "rtl";
    let left = rtl ? x - r.width : x;
    if (left + r.width > w - 4) left = flip != null ? flip - r.width : w - 4 - r.width;
    if (left < 4) left = flip != null && rtl ? flip : 4;
    let top = y;
    if (top + r.height > h - 4) top = Math.max(4, h - 4 - r.height);
    menu.style.left = `${Math.round(Math.max(4, Math.min(left, w - 4 - r.width)))}px`;
    menu.style.top = `${Math.round(top)}px`;
  }
  function buildMenu(items, level) {
    const menu = document.createElement("div");
    menu.className = "pkm-menu pkm-context";
    menu.setAttribute("role", "menu");
    menu.tabIndex = -1;
    const visible = items.filter(Boolean).filter((it, i, all) => it !== "-" || (i > 0 && i < all.length - 1 && all[i - 1] !== "-"));
    for (const it of visible) {
      if (it === "-" || it.separator) { const hr = document.createElement("hr"); hr.setAttribute("role", "separator"); menu.append(hr); continue; }
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", it.checked !== undefined ? "menuitemcheckbox" : "menuitem");
      if (it.checked !== undefined) b.setAttribute("aria-checked", String(!!it.checked));
      if (it.danger) b.classList.add("danger");
      if (it.id) b.dataset.id = it.id;
      b.disabled = !!it.disabled;
      const icon = document.createElement("span");
      icon.className = `codicon codicon-${it.checked ? "check" : it.icon || "blank"}`;
      icon.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.className = "pkm-title"; label.textContent = it.label;
      b.append(icon, label);
      if (it.keys) { const k = document.createElement("kbd"); k.textContent = it.keys; b.append(k); }
      if (it.items?.length) {
        b.setAttribute("aria-haspopup", "menu"); b.setAttribute("aria-expanded", "false");
        const chevron = document.createElement("span");
        chevron.className = "codicon codicon-chevron-right pkm-sub"; chevron.setAttribute("aria-hidden", "true");
        b.append(chevron);
        const sub = () => openSub(b, it.items, level + 1);
        b.addEventListener("click", sub);
        b.addEventListener("pointerenter", sub);
      } else {
        b.addEventListener("pointerenter", () => closeMenus(level + 1));
        b.addEventListener("click", () => {
          closeMenus(0, { focus: true });
          Promise.resolve().then(() => it.run?.()).catch(error => toast(error?.message ?? String(error), { icon: "error" }));
        });
      }
      menu.append(b);
    }
    menu.addEventListener("keydown", event => menuKey(event, menu, level));
    menu.addEventListener("contextmenu", event => event.preventDefault());
    return menu;
  }
  function openSub(button, items, level) {
    button.dataset.subId ||= String(Math.random()).slice(2);
    if (openMenus[level] && openMenus[level].dataset.owner === button.dataset.subId) return openMenus[level];
    closeMenus(level);
    const sub = buildMenu(items, level);
    sub.dataset.owner = button.dataset.subId;
    document.body.append(sub);
    openMenus.push(sub);
    button.setAttribute("aria-expanded", "true");
    const r = button.getBoundingClientRect(), rtl = root.dir === "rtl";
    place(sub, rtl ? r.left + 2 : r.right - 2, r.top - 4, rtl ? r.right - 2 : r.left + 2);
    return sub;
  }
  function menuKey(event, menu, level) {
    const buttons = menuButtons(menu), i = buttons.indexOf(document.activeElement), rtl = root.dir === "rtl";
    const go = n => buttons[(n + buttons.length) % buttons.length]?.focus();
    const into = rtl ? "ArrowLeft" : "ArrowRight", back = rtl ? "ArrowRight" : "ArrowLeft";
    if (event.key === "ArrowDown") go(i + 1);
    else if (event.key === "ArrowUp") go(i < 0 ? -1 : i - 1);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(-1);
    else if (event.key === into && buttons[i]?.getAttribute("aria-haspopup")) { buttons[i].click(); menuButtons(openMenus[level + 1])[0]?.focus(); }
    else if ((event.key === back || event.key === "Escape") && level > 0) { const owner = openMenus[level - 1].querySelector('[aria-expanded="true"]'); closeMenus(level); owner?.focus(); }
    else if (event.key === "Escape" || event.key === "Tab") closeMenus(0, { focus: true });
    else if (event.key.length === 1 && /\S/.test(event.key)) {
      // Type-ahead: the next item whose label starts with the letter.
      const k = event.key.toLocaleLowerCase(), order = [...buttons.slice(i + 1), ...buttons.slice(0, i + 1)];
      order.find(b => b.textContent.trim().toLocaleLowerCase().startsWith(k))?.focus();
    } else return;
    event.preventDefault(); event.stopPropagation();
  }
  function contextMenu(target, items, at) {
    closeMenus();
    const list = (items ?? []).filter(Boolean);
    if (!list.some(it => it !== "-")) return null;
    menuOrigin = document.activeElement && document.activeElement !== document.body ? document.activeElement : target;
    const menu = buildMenu(list, 0);
    document.body.append(menu);
    openMenus.push(menu);
    let x = at?.clientX ?? at?.x, y = at?.clientY ?? at?.y;
    const keyboard = x == null;
    if (keyboard) { const r = target.getBoundingClientRect(); x = root.dir === "rtl" ? r.right - 8 : r.left + 8; y = Math.min(r.bottom, r.top + 24); }
    place(menu, x, y);
    (keyboard ? menuButtons(menu)[0] : menu).focus({ preventScroll: true });
    const inside = event => event.target instanceof Node && openMenus.some(m => m.contains(event.target));
    const outside = event => { if (!inside(event)) closeMenus(); };
    const blur = () => closeMenus();
    addEventListener("pointerdown", outside, true);
    addEventListener("scroll", outside, true);
    addEventListener("blur", blur);
    addEventListener("resize", blur);
    closeListeners = () => {
      removeEventListener("pointerdown", outside, true); removeEventListener("scroll", outside, true);
      removeEventListener("blur", blur); removeEventListener("resize", blur);
    };
    return { element: menu, close: () => closeMenus() };
  }
  function bindMenu(container, selector, build) {
    const open = (el, event) => {
      const items = build(el, event);
      if (!items || !items.filter(Boolean).some(it => it !== "-")) return false;
      contextMenu(el, items, event.type === "contextmenu" ? event : undefined);
      return true;
    };
    const find = event => (selector ? event.target.closest?.(selector) : container);
    let byKey = 0;
    container.addEventListener("contextmenu", event => {
      // The ContextMenu key / Shift+F10 also fire a contextmenu event after the keydown that opened the menu.
      if (Date.now() - byKey < 400 && openMenus.length) { event.preventDefault(); return; }
      if (textField(event.target) || event.defaultPrevented) return;
      const el = find(event);
      if (!el || !container.contains(el)) return;
      if (open(el, event)) { event.preventDefault(); event.stopPropagation(); }
    });
    container.addEventListener("keydown", event => {
      if (!(event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) || textField(event.target)) return;
      const el = find(event);
      if (!el || !container.contains(el)) return;
      if (open(el, { type: "keydown" })) { byKey = Date.now(); event.preventDefault(); event.stopPropagation(); }
    });
    return container;
  }
  // The items of a row's own buttons (e.g. its .pkm-row-actions): label = visible text, else title / aria-label; the codicon,
  // disabled state; danger for .danger or a trash / close icon. Running an item clicks the button.
  function buttonItems(scope, selector = ".pkm-row-actions button, .pkm-btn") {
    return [...scope.querySelectorAll(selector)].filter(b => !b.hidden && b.closest("[hidden]") === null).map(b => {
      const icon = /codicon-([\w-]+)/.exec(b.querySelector(".codicon")?.className ?? "")?.[1];
      return { label: b.textContent.trim() || b.title || b.getAttribute("aria-label"), icon, disabled: b.disabled,
        danger: b.classList.contains("danger") || icon === "trash", run: () => b.click() };
    }).filter(it => it.label);
  }
  const menu = Object.freeze({ context: contextMenu, bind: bindMenu, buttons: buttonItems, close: () => closeMenus() });

  /* ── Toolbar overflow ── PKM.overflow(bar): buttons that do not fit on one line move, from the end, into a "…" button's
     menu (VS Code's toolbar). The bar keeps one line (`.pkm-overflow-bar`); its other items shrink first. */
  function overflow(bar, selector = ".pkm-btn") {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "pkm-btn icon pkm-overflow";
    more.hidden = true;
    more.setAttribute("aria-haspopup", "menu");
    more.innerHTML = '<span class="codicon codicon-ellipsis"></span>';
    bar.classList.add("pkm-overflow-bar");
    bar.append(more);
    const label = () => { more.title = t("pkm.ui.more"); more.setAttribute("aria-label", more.title); };
    const fits = () => bar.scrollWidth <= bar.clientWidth + 1;
    const fit = () => {
      if (!bar.clientWidth) return;
      const list = [...bar.querySelectorAll(selector)].filter(b => b !== more);
      for (const b of list) b.classList.remove("pkm-overflowed");
      more.hidden = true;
      if (fits()) return;
      more.hidden = false;
      for (const b of list.reverse()) { if (fits()) break; b.classList.add("pkm-overflowed"); }
    };
    let queued = 0;
    const later = () => { cancelAnimationFrame(queued); queued = requestAnimationFrame(fit); };
    more.addEventListener("click", () => contextMenu(more, buttonItems(bar, `${selector}.pkm-overflowed`)));
    if (typeof ResizeObserver === "function") new ResizeObserver(later).observe(bar);
    new MutationObserver(records => { if (records.some(r => r.target !== more)) later(); })
      .observe(bar, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
    addEventListener("pkm:locale", () => { label(); later(); });
    label(); fit();
    return { fit, more };
  }

  /* ── Shared context ── PKM.share(value): what this view shows now (e.g. { chatId }), for the other side-panel views of
     the same plugin; PKM.onShared(fn) gets what they share (the last value at once, if any). Through the shell. */
  const sharedListeners = new Set();
  let sharedValue;
  addEventListener("message", event => {
    if (event.source !== parent || event.data?.type !== "pkm.context") return;
    sharedValue = event.data.context;
    for (const fn of sharedListeners) fn(sharedValue);
  });
  const share = value => parent.postMessage({ type: "pkm.context", context: value }, "*");
  const onShared = fn => { sharedListeners.add(fn); if (sharedValue !== undefined) fn(sharedValue); return () => sharedListeners.delete(fn); };

  /* ── Confirm / prompt ── PKM.confirm({ title, message, ok, cancel, danger }) → Promise<boolean> and
     PKM.prompt({ title, message, value, placeholder, ok }) → Promise<string | null> on a .pkm-dialog (views cannot use
     window.confirm / prompt). Texts are already translated; ok / cancel default to the kit's "OK" / "Cancel". */
  function ask({ title, message = "", ok, cancel, danger = false, input = null } = {}) {
    return new Promise(resolve => {
      const back = document.createElement("div");
      back.className = "pkm-dialog";
      back.innerHTML = `<form class="pkm-dialog-box" role="${input ? "dialog" : "alertdialog"}" aria-modal="true"><h3></h3><p></p>${input ? '<input class="pkm-input">' : ""}<div class="pkm-dialog-actions"><button type="button" class="pkm-btn" data-r="0"></button><button type="submit" class="pkm-btn ${danger ? "danger" : "primary"}" data-r="1"></button></div></form>`;
      const form = back.firstChild, field = back.querySelector("input");
      form.setAttribute("aria-label", title ?? "");
      back.querySelector("h3").textContent = title ?? "";
      back.querySelector("p").textContent = message;
      if (!message) back.querySelector("p").remove();
      if (field) { field.value = input.value ?? ""; field.placeholder = input.placeholder ?? ""; field.setAttribute("aria-label", title ?? ""); }
      back.querySelector('[data-r="0"]').textContent = cancel ?? t("pkm.ui.cancel");
      back.querySelector('[data-r="1"]').textContent = ok ?? t("pkm.ui.ok");
      const origin = document.activeElement;
      const done = value => { back.remove(); origin?.focus?.({ preventScroll: true }); resolve(value); };
      form.addEventListener("submit", event => { event.preventDefault(); done(field ? field.value.trim() || null : true); });
      back.addEventListener("click", event => { if (event.target.closest('[data-r="0"]') || event.target === back) done(field ? null : false); });
      back.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); done(field ? null : false); } });
      document.body.append(back);
      if (field) { field.focus(); field.select(); } else back.querySelector(danger ? '[data-r="0"]' : '[data-r="1"]').focus();
    });
  }
  const confirmDialog = options => ask({ ...options, input: null });
  const promptDialog = ({ value, placeholder, ...options } = {}) => ask({ ...options, input: { value, placeholder } });

  /* ── Clipboard ── PKM.copy(text, { toast }) → Promise<boolean>. A view's frame is sandboxed, and a page served over plain
     HTTP on a LAN name is not a secure context (no navigator.clipboard), so a view never copies itself: it asks the shell,
     which copies with the host's clipboard (VS Code), else navigator.clipboard, else document.execCommand("copy") on a
     hidden text area while the click's user activation lasts, else shows the text selected in a dialog ("Press Ctrl+C").
     On success the view shows `toast` (already translated; default "Copied to the clipboard."; false: none);
     `manual: false` skips the dialog (when the view shows the text itself anyway). */
  const MAX_COPY = 1 << 20;
  function copyByCommand(text) {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.setAttribute("aria-hidden", "true");
    area.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;pointer-events:none";
    const origin = document.activeElement, selection = document.getSelection(), ranges = [];
    for (let i = 0; i < (selection?.rangeCount ?? 0); i++) ranges.push(selection.getRangeAt(i));
    document.body.append(area);
    area.focus({ preventScroll: true });
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    area.remove();
    origin?.focus?.({ preventScroll: true });
    if (ranges.length) { selection.removeAllRanges(); for (const range of ranges) selection.addRange(range); }
    return ok;
  }
  // The last resort: the text selected in a dialog; resolves true once the user copied it (Ctrl+C / the menu).
  function copyByHand(text) {
    return new Promise(resolve => {
      const back = document.createElement("div");
      back.className = "pkm-dialog pkm-copy-dialog";
      back.innerHTML = '<div class="pkm-dialog-box" role="dialog" aria-modal="true"><h3></h3><p></p><textarea class="pkm-textarea" readonly rows="4"></textarea><div class="pkm-dialog-actions"><button type="button" class="pkm-btn primary"></button></div></div>';
      const box = back.firstChild, area = back.querySelector("textarea");
      const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
      back.querySelector("h3").textContent = t("pkm.ui.copyTitle");
      back.querySelector("p").textContent = t(mac ? "pkm.ui.copyHandMac" : "pkm.ui.copyHand");
      box.setAttribute("aria-label", t("pkm.ui.copyTitle"));
      area.value = text;
      area.setAttribute("aria-label", t("pkm.ui.copyTitle"));
      back.querySelector("button").textContent = t("pkm.ui.close");
      const origin = document.activeElement;
      let copied = false;
      const done = () => { document.removeEventListener("copy", onCopy, true); back.remove(); origin?.focus?.({ preventScroll: true }); resolve(copied); };
      const onCopy = () => { copied = true; setTimeout(done, 0); };
      document.addEventListener("copy", onCopy, true);
      back.addEventListener("click", event => { if (event.target === back || event.target.closest("button")) done(); });
      back.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); done(); } });
      document.body.append(back);
      area.focus();
      area.select();
    });
  }
  // Copy in this document: `via` first (the host's clipboard), then the clipboard API (secure contexts only), then the
  // copy command, then by hand. The copy command runs synchronously when the clipboard API is missing, inside the gesture.
  async function copyHere(text, via, manual = true) {
    if (typeof via === "function") { try { await via(text); return true; } catch { /* next */ } }
    if (window.isSecureContext && navigator.clipboard?.writeText) { try { await navigator.clipboard.writeText(text); return true; } catch { /* next */ } }
    if (copyByCommand(text)) return true;
    return manual ? copyByHand(text) : false;
  }
  async function copy(text, { toast: message, via, manual = true } = {}) {
    text = String(text ?? "");
    if (text.length > MAX_COPY) throw new Error("text too long to copy"); // i18n-ok: programming error
    const inShell = !embedded && parent !== window;
    const copied = inShell ? (await call("copy", "", undefined, { text, manual: manual !== false }))?.copied === true : await copyHere(text, via, manual !== false);
    if (copied && message !== false) toast(message ?? t("pkm.ui.copied"), { icon: "copy" });
    return copied;
  }

  window.PKM = Object.freeze({
    uiKit: VERSION, t, i18n, toast, chart, pointCloud, nav, tabs, tree, dock, multiSelect, flow, onShow, menu, overflow, share, onShared, confirm: confirmDialog, prompt: promptDialog,
    copy,
    call,
    command: (name, args) => call("command", name, args),
    tool: (name, args) => call("tool", name, args),
    capability: (name, method, args) => call("capability", name, args, { method }),
    // A secret the view's own plugin issues (e.g. a worker token), straight to the host clipboard: the shell asks the
    // user with `confirm` ({ title, message, ok, cancel }, already translated), calls the capability, copies `field` of
    // the result and resolves with the rest ({ …, copied: true }). The view never sees the secret. Rejects "cancelled".
    copySecret: (name, method, args, { field = "token", confirm } = {}) => call("clipboard", name, args, { method, field, confirm }),
    // Stop ("stop") or restart ("restart") another plugin's process, or start it ("start"): the shell asks the user in
    // its own dialog and calls the kernel (plugins.stop / plugins.activate). A stopped plugin starts again on its next
    // call. Resolves { plugin, action } or rejects ("cancelled", or the kernel's refusal).
    lifecycle: (action, plugin) => call("lifecycle", String(plugin), null, { action: String(action) }),
  });

  const init = () => { if (embedded) return; apply(); document.querySelectorAll(".pkm-split").forEach(nav); document.querySelectorAll(".pkm-tree").forEach(tree); };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", init); else init();
})();
