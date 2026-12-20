/* Shared by the Chatroom views (Threads, Projects › Overview): escaping, Markdown, dialogs, popup menus, dates.
   Colors, fonts and sizes come from the PKM UI kit only. */
window.Chatroom = (() => {
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // Markup templates interpolate plain values only: t() is the escaped translation.
  const t = (key, vars) => esc(PKM.t(key, vars));
  const api = (method, args = {}) => PKM.capability("pkm.chatroom", method, args);
  const toast = (text, bad) => PKM.toast(text, { icon: bad ? "error" : "info", ms: bad ? 8000 : 3000 });
  const errorText = e => String(e?.message ?? e).replace(/^(rejected|failed|approval-required):\s*/i, "");

  const locale = () => PKM.i18n.locale;
  const time = ts => { const d = new Date(ts); return Number.isFinite(d.valueOf()) ? d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" }) : ""; };
  const dateTime = ts => { const d = new Date(ts); return Number.isFinite(d.valueOf()) ? d.toLocaleString(locale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : String(ts ?? ""); };
  /** "3 min ago" in the user's language. */
  function ago(ts) {
    const s = Math.round((Number(ts) - Date.now()) / 1000);
    if (!Number.isFinite(s)) return "";
    const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: "auto" });
    const a = Math.abs(s);
    return a < 60 ? rtf.format(s, "second") : a < 3600 ? rtf.format(Math.round(s / 60), "minute") : a < 86400 ? rtf.format(Math.round(s / 3600), "hour") : rtf.format(Math.round(s / 86400), "day");
  }
  const initials = name => {
    const parts = String(name ?? "").trim().split(/[\s._-]+/).filter(Boolean);
    return (parts.length > 1 ? parts[0][0] + parts[1][0] : String(name ?? "?").slice(0, 2)) || "?";
  };

  // ---- Markdown (subset: headings, lists, code, quotes, tables, emphasis, links) with @mentions ----
  let mentionNames = { me: "", names: [] };
  function mentions(html) {
    // On escaped text: @name or @"quoted name"; known names (and me / all) are highlighted.
    return html.replace(/(^|[^\p{L}\p{N}_@&])@(&quot;([^&]{1,60})&quot;|[\p{L}\p{N}_][\p{L}\p{N}_-]{0,59})/gu, (m, lead, raw, quoted) => {
      const name = quoted ?? raw, low = name.toLocaleLowerCase();
      const me = low === mentionNames.me || low === "all" || low === "everyone";
      if (!me && !mentionNames.names.includes(low)) return m;
      const shown = quoted ? "&quot;" + quoted + "&quot;" : raw, cls = me ? "pkm-mention me" : "pkm-mention";
      return `${lead}<span class="${cls}">@${shown}</span>`;
    });
  }
  function inline(text) {
    const codes = [];
    const out = esc(text).replace(/`([^`]+)`/g, (m, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; })
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, a, h) => /^(https?:|pkm:)/i.test(h.replace(/&amp;/g, "&")) ? `<a href="${h}" target="_blank" rel="noopener">${a}</a>` : a);
    return mentions(out).replace(/\u0000(\d+)\u0000/g, (m, i) => `<code>${codes[Number(i)]}</code>`);
  }
  function md(src) {
    const lines = String(src ?? "").replace(/\r/g, "").split("\n"); const out = []; let i = 0;
    while (i < lines.length) {
      const l = lines[i];
      if (/^\s*(```|~~~)/.test(l)) { const fence = l.trim().slice(0, 3), code = []; i++; while (i < lines.length && !lines[i].trim().startsWith(fence)) code.push(lines[i++]); i++; out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`); continue; }
      const h = l.match(/^(#{1,6})\s+(.*)/); if (h) { const n = Math.min(h[1].length + 1, 4); out.push(`<h${n}>${inline(h[2])}</h${n}>`); i++; continue; }
      if (/^\s*>/.test(l)) { const q = []; while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, "")); out.push(`<blockquote>${md(q.join("\n"))}</blockquote>`); continue; }
      if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? "")) {
        const row = r => r.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim()); const head = row(l); i += 2; const rows = [];
        while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(row(lines[i++]));
        const cells = (r, tag) => r.map(c => "<" + tag + ">" + inline(c) + "</" + tag + ">").join("");
        const body = rows.map(r => "<tr>" + cells(r, "td") + "</tr>").join("");
        out.push(`<table><thead><tr>${cells(head, "th")}</tr></thead><tbody>${body}</tbody></table>`); continue;
      }
      if (/^\s*([-*+]|\d+\.)\s+/.test(l)) {
        const ordered = /^\s*\d+\./.test(l); const items = [];
        while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*+]|\d+\.)\s+/, ""));
        const list = items.map(x => "<li>" + inline(x) + "</li>").join("");
        out.push(ordered ? `<ol>${list}</ol>` : `<ul>${list}</ul>`); continue;
      }
      if (!l.trim()) { i++; continue; }
      const p = []; while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|~~~|\s*>|\s*([-*+]|\d+\.)\s)/.test(lines[i])) p.push(lines[i++]);
      const para = p.map(inline).join("<br>");
      out.push(`<p>${para}</p>`);
    }
    return out.join("\n");
  }

  // ---- Dialogs (sandboxed views have no confirm / prompt) ----
  /**
   * fields: [{ id, label (key), value?, placeholder? (key), type?: "text"|"select"|"textarea"|"check", options?: [{value, label}] }]
   * Resolves with { id: value } or null when cancelled.
   */
  function dialog({ title, text, fields = [], ok = "chatroom.ok", danger = false, wide = false, body = "" }) {
    const box = document.getElementById("dialog");
    const field = f => {
      const label = t(f.label), value = esc(f.value ?? ""), id = esc(f.id), hint = f.placeholder ? t(f.placeholder) : "";
      if (f.type === "check") { const checked = f.value ? "checked" : ""; return `<label class="pkm-check"><input type="checkbox" data-field="${id}" ${checked}><span>${label}</span></label>`; }
      if (f.type === "select") {
        const options = f.options.map(o => { const v = esc(o.value), l = esc(o.label), sel = o.value === f.value ? "selected" : ""; return `<option value="${v}" ${sel}>${l}</option>`; }).join("");
        return `<label class="cr-dialog-field"><span>${label}</span><select class="pkm-select" data-field="${id}">${options}</select></label>`;
      }
      if (f.type === "textarea") return `<label class="cr-dialog-field"><span>${label}</span><textarea class="pkm-textarea" rows="4" data-field="${id}" placeholder="${hint}">${value}</textarea></label>`;
      return `<label class="cr-dialog-field"><span>${label}</span><input class="pkm-input" data-field="${id}" value="${value}" placeholder="${hint}"></label>`;
    };
    const heading = esc(title), message = text ? `<p>${esc(text)}</p>` : "", inputs = fields.map(field).join(""), cls = wide ? " wide" : "";
    const okLabel = t(ok), cancel = t('chatroom.cancel'), okClass = danger ? "danger" : "primary";
    box.innerHTML = `<form class="pkm-dialog-box${cls}" role="dialog" aria-modal="true"><h3>${heading}</h3>${message}${body}${inputs}
      <div class="pkm-dialog-actions"><button type="button" class="pkm-btn" data-act="cancel">${cancel}</button><button type="submit" class="pkm-btn ${okClass}" data-act="ok">${okLabel}</button></div></form>`;
    box.hidden = false;
    const form = box.firstElementChild;
    (form.querySelector("[data-field]") ?? form.querySelector("[data-act=ok]")).focus();
    return new Promise(resolve => {
      const close = value => { box.hidden = true; box.innerHTML = ""; removeEventListener("keydown", key, true); resolve(value); };
      const key = e => { if (e.key === "Escape") { e.preventDefault(); close(null); } };
      addEventListener("keydown", key, true);
      form.addEventListener("submit", e => {
        e.preventDefault();
        close(Object.fromEntries([...form.querySelectorAll("[data-field]")].map(el => [el.dataset.field, el.type === "checkbox" ? el.checked : el.value])));
      });
      form.querySelector("[data-act=cancel]").addEventListener("click", () => close(null));
      box.addEventListener("click", e => { if (e.target === box) close(null); }, { once: true });
    });
  }
  const confirm = (title, text, ok, danger) => dialog({ title, text, ok, danger }).then(Boolean);

  // ---- Popup menu at a point (legacy context menus) on the kit's PKM.menu: items [{ icon, label, run, danger?, disabled?, separator? }];
  // without a point (an anchor button, the keyboard) it opens under `target` ----
  function menu(x, y, items, target = document.activeElement ?? document.body) {
    return PKM.menu.context(target, items, x === undefined ? undefined : { clientX: x, clientY: y });
  }
  const closeMenu = () => PKM.menu.close();

  // Through the shell (PKM.copy); the caller says what was copied.
  const copy = text => PKM.copy(text, { toast: false });

  /** A translation whose key is built at run time (prefix + name); the keys are listed in the catalogs. */
  const dyn = (prefix, name, vars) => PKM.t(prefix + name, vars);
  return { dyn, esc, t, api, toast, errorText, time, dateTime, ago, initials, md, inline, setMentionNames: v => { mentionNames = v; }, dialog, confirm, menu, closeMenu, copy };
})();
