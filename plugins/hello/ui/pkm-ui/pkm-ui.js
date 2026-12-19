/* PKM UI kit 1.0 runtime — theme bridge, calls to the view's own plugin, i18n and the few behaviours the kit's
   components need (collapsible navigation panel, tabs, toasts, chart colors). See framework/ui-kit/README.md. */
(() => {
  const VERSION = "1.0.0";
  const root = document.documentElement;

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
    let width = 0, auto = false;
    // A narrow view (e.g. in the side panel) collapses its navigation panel, and opens it again when it is wide
    // enough — unless the user chose otherwise with the divider button.
    const fit = () => {
      if (end || !split.clientWidth) return;
      const narrow = split.clientWidth < 600, collapsed = split.classList.contains("collapsed");
      if (narrow && !collapsed) { split.classList.add("collapsed"); auto = true; paint(); }
      else if (!narrow && collapsed && auto) { split.classList.remove("collapsed"); auto = false; paint(); }
    };
    const paint = () => {
      const collapsed = split.classList.contains("collapsed");
      split.style.gridTemplateColumns = !collapsed && width ? (end ? `minmax(0, 1fr) 14px ${width}px` : `${width}px 14px minmax(0, 1fr)`) : "";
      // Points the way the panel moves: toward its edge to collapse, away from it to expand (mirrored in RTL).
      button.innerHTML = `<span class="codicon codicon-chevron-${collapsed !== (root.dir === "rtl") !== end ? "right" : "left"}"></span>`;
      button.title = t(collapsed ? "pkm.ui.expand" : "pkm.ui.collapse");
      button.setAttribute("aria-label", button.title);
      button.setAttribute("aria-expanded", String(!collapsed));
    };
    button.addEventListener("click", () => { split.classList.toggle("collapsed"); auto = false; paint(); });
    button.parentElement.addEventListener("pointerdown", event => {
      if (event.target.closest("button") || split.classList.contains("collapsed")) return;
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
  };

  window.PKM = Object.freeze({
    uiKit: VERSION, t, i18n, toast, chart, nav, tabs, tree, multiSelect, flow,
    call,
    command: (name, args) => call("command", name, args),
    tool: (name, args) => call("tool", name, args),
    capability: (name, method, args) => call("capability", name, args, { method }),
    // A secret the view's own plugin issues (e.g. a worker token), straight to the host clipboard: the shell asks the
    // user with `confirm` ({ title, message, ok, cancel }, already translated), calls the capability, copies `field` of
    // the result and resolves with the rest ({ …, copied: true }). The view never sees the secret. Rejects "cancelled".
    copySecret: (name, method, args, { field = "token", confirm } = {}) => call("clipboard", name, args, { method, field, confirm }),
  });

  const init = () => { apply(); document.querySelectorAll(".pkm-split").forEach(nav); document.querySelectorAll(".pkm-tree").forEach(tree); };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", init); else init();
})();
