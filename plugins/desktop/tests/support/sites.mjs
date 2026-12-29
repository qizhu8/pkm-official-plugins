// Made-up web tools, as different from each other as they come, for tables of which only the goal is told. Each posts what it was sent.
import { fakeRealBrowser } from "./realbrowser.mjs";

/** What Real Browser tells of a page, with the signs of each element (runs in the page). */
export function signed(limit) {
  const flat = t => (t ?? "").replace(/\s+/g, " ").trim(), shown = e => e.getClientRects().length > 0;
  const own = n => n.nodeType === 3 ? n.data : n.nodeType !== 1 || /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(n.tagName) ? " " : [...n.childNodes].map(own).join(" ");
  const role = e => e.getAttribute("role") ?? ({ A: "link", BUTTON: "button", SELECT: "combobox", TEXTAREA: "textbox", H1: "heading", H2: "heading", H3: "heading", DIALOG: "dialog", DIV: "clickable", SPAN: "clickable", LI: "clickable" })[e.tagName] ?? ({ checkbox: "checkbox", radio: "radio", file: "file" })[e.type] ?? "textbox";
  const field = e => /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName);
  const near = e => { if (e.matches(".click")) return flat(e.previousElementSibling?.innerText); if (!field(e)) return ""; for (let c = e.closest("td, th, .f") , p = c?.previousElementSibling; p; p = p.previousElementSibling) if (flat(p.innerText) && !p.querySelector("input, select")) return flat(p.innerText).replace(/\s*[:：]$/, ""); return ""; };
  const name = e => flat(e.getAttribute("aria-label") || [...e.labels ?? []].map(own).join(" ") || (field(e) ? "" : e.innerText) || e.placeholder || "") || near(e) || (field(e) ? e.name : "");
  window.refs ??= 0;
  const seen = {};
  const elements = [...document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, h1, h2, h3, [role], .click")].filter(e => shown(e) && !["row", "table", "listbox", "form"].includes(e.getAttribute("role"))).slice(0, limit).map(e => {
    e.dataset.ref ??= `r${++window.refs}`;
    const around = [];
    for (let p = e.parentElement; p; p = p.parentElement) { const r = p.getAttribute("role") ?? { TR: "row", DIALOG: "dialog", FORM: "form" }[p.tagName]; if (["dialog", "row", "menu", "form", "group"].includes(r)) around.push({ role: r, name: r === "row" ? flat([...p.cells ?? p.children].map(c => c.innerText).join(" ")) : flat(p.getAttribute("aria-label") ?? p.querySelector("h2, h3")?.innerText) }); }
    const key = `${role(e)}|${around[0]?.role}|${around[0]?.name}`; seen[key] = (seen[key] ?? -1) + 1;
    return { ref: e.dataset.ref, role: role(e), name: name(e), ...(e.name && field(e) ? { field: e.name } : {}), ...(near(e) ? { near: near(e) } : {}), at: seen[key], ...(["checkbox", "radio"].includes(e.type) ? { checked: e.checked } : e.type === "file" ? { files: [...e.files].map(f => f.name) } : e.tagName === "SELECT" ? { value: flat(e.selectedOptions[0]?.text) } : field(e) ? { value: e.value } : e.dataset.value !== undefined ? { value: e.dataset.value } : {}), ...(e.disabled ? { disabled: true } : {}), ...(around.length ? { in: around } : {}) };
  });
  return { url: location.href, title: document.title, elements, text: document.body.innerText.slice(0, 20000), truncated: false };
}
export const site = (t, html) => fakeRealBrowser(t, { html, look: signed });

const page = (title, body, script) => `<!doctype html><meta charset="utf-8"><title>${title}</title><style>body{font:14px sans-serif;margin:20px}td{padding:4px 10px}.click{cursor:pointer;padding:3px;border:1px solid #ccc;display:inline-block}</style>${body}<script>const $ = s => document.querySelector(s), send = o => fetch("/sent", { method: "POST", body: JSON.stringify(o) }), later = (ms, f) => setTimeout(f, ms);${script}</script>`;

/** 1. A form that is a table: words beside the fields, a file that is read and fills a field, a number in the answer, another page after it. */
export const PARCELS = page("Parcels", `<h1>Depots</h1><p id="said"></p><table id="t"></table><div id="here"></div>`, `
  const D = [["D-100", "Archive"], ["D-114", "North"], ["D-115", "South"], ["D-116", "West"]], n = new URLSearchParams(location.search).get("n");
  if (n) $("#said").textContent = "The parcel list was taken over. Order number: " + n + ". Thank you.";
  $("#t").innerHTML = D.map(d => "<tr><td>" + d[0] + "</td><td>" + d[1] + "</td><td><button data-d='" + d[0] + "'>Options</button></td></tr>").join("");
  document.addEventListener("click", e => { const d = e.target.dataset ?? {};
    if (d.d) { $("[role=menu]")?.remove(); $("#here").innerHTML = "<div role='menu'><div role='menuitem'>Delete depot</div><div role='menuitem' data-new='" + d.d + "'>New list</div></div>"; }
    else if (d.new) later(60, () => { const l = (w, f) => "<tr><td>" + w + ":</td><td>" + f + "</td></tr>";
      $("#here").innerHTML = "<div role='dialog' aria-label='New list'><form><table>" + l("Depot", "<input name='dep' readonly value='" + d.new + "'>") + l("List", "<input type='file' name='f'>") + l("Title", "<input name='ti'>") + l("Lines read", "<b id='ln'></b>") + l("Drivers", "<input name='dr' value='1'>") + l("Speed", "<input name='sp' value='50'>") + "</table><button>Submit</button></form></div>";
      const f = $("form"); f.f.onchange = () => later(120, () => { $("#ln").textContent = /bad/.test(f.f.files[0].name) ? "190" : "250"; f.ti.value = f.f.files[0].name.replace(/\\\\.csv$/, ""); });
      f.onsubmit = async e => { e.preventDefault(); await send({ depot: f.dep.value, file: f.f.files[0]?.name, title: f.ti.value, drivers: f.dr.value, speed: f.sp.value }); localStorage.no = Number(localStorage.no ?? 70100) + 7; location.search = "n=" + localStorage.no; }; }); });`);

/** The list of a tool, 60 entries in three pages; "north-2" is there twice, "south" is not, only "south-2". */
export const LISTS = page("Lists", `<h1>Lists</h1><table id="t"></table><p id="n"></p><button id="next">Next</button>`, `
  const L = ["north", "north-2", "north-2", "south-2", ...Array.from({ length: 55 }, (_, i) => "filler-" + i), "hill"].map((name, i) => [name, 51001 + i, i % 2 ? "40 %" : "100 %"]), SIZE = 25; let at = 0;
  const draw = () => { $("#t").innerHTML = L.slice(at, at + SIZE).map(r => "<tr>" + r.map(c => "<td>" + c + "</td>").join("") + "</tr>").join(""); $("#n").textContent = (at + 1) + "-" + Math.min(at + SIZE, L.length) + " of " + L.length; $("#next").disabled = at + SIZE >= L.length; };
  $("#next").onclick = () => later(60, () => { at += SIZE; draw(); }); draw();`);

/** 2. Labels, a list, a date, a tick; the answer comes into the same page, and the form is empty again. */
export const ROOMS = page("Rooms", `<h1>Book a room</h1><form><label>Who <input name="who"></label><br><label>Room <select name="room"><option>Please choose</option><option>Blue</option><option>Green</option><option>Red</option></select></label><br><label>Day <input name="day" type="date"></label><br><label><input type="checkbox" name="tea"> Tea and coffee</label><br><button>Send request</button></form><div id="log"></div>`, `
  const f = $("form"); f.onsubmit = async e => { e.preventDefault(); const o = { who: f.who.value, room: f.room.value, day: f.day.value, tea: f.tea.checked }; await send(o); later(80, () => { $("#log").insertAdjacentHTML("afterbegin", "<p>Request received for " + o.who + "</p>"); f.reset(); }); };`);

/** 3. Drop-downs that are no lists for the browser: what opens stands at the end of the page. */
export const SHIRTS = page("Shirts", `<h1>New order</h1><div role="form" aria-label="New order"><div><span class="lab">Colour</span> <span class="click" id="c" data-value="">Choose…</span></div><div><span class="lab">Size</span> <span class="click" id="s" data-value="">Choose…</span></div><div><input placeholder="Printed text"></div><button id="go">Order</button></div><p id="said"></p>`, `
  const L = { c: ["White", "Navy", "Olive"], s: ["S", "M", "L", "XL"] };
  for (const k of ["c", "s"]) $("#" + k).onclick = () => { $("[role=listbox]")?.remove(); later(50, () => { document.body.insertAdjacentHTML("beforeend", "<div role='listbox'>" + L[k].map(o => "<div role='option' data-k='" + k + "'>" + o + "</div>").join("") + "</div>"); }); };
  document.addEventListener("click", e => { const k = e.target.dataset?.k; if (!k) return; $("#" + k).textContent = $("#" + k).dataset.value = e.target.textContent; e.target.parentElement.remove(); });
  $("#go").onclick = async () => { await send({ colour: $("#c").textContent, size: $("#s").textContent, text: $("input").value }); later(50, () => { $("#said").textContent = "Your order SH-" + Math.floor(1000 + performance.now()) + " is on its way"; }); };`);

/** 4. A wizard over three pages; what was entered first is not in sight any more at the end. */
export const TRAVEL = page("Travel claims", `<div id="p"></div>`, `
  const v = JSON.parse(sessionStorage.v ?? "{}"), step = Number(new URLSearchParams(location.search).get("step") ?? 1), go = n => { sessionStorage.v = JSON.stringify(v); location.search = "step=" + n; }, p = $("#p");
  if (step === 1) { sessionStorage.v = "{}"; p.innerHTML = "<h1>Step 1 of 3: Who travelled</h1><label>Staff number <input name='no'></label><button>Next</button>"; $("button").onclick = () => { if ($("input").value) { v.no = $("input").value; go(2); } }; }
  if (step === 2) { p.innerHTML = "<h1>Step 2 of 3: What it cost</h1><label>Amount in euro <input name='eur'></label><label>Reason <textarea name='why'></textarea></label><button>Back</button><button>Next</button>"; $("button:last-child").onclick = () => { v.eur = $("input").value; v.why = $("textarea").value; go(3); }; }
  if (step === 3) { p.innerHTML = "<h1>Step 3 of 3: Check and send</h1><p>Amount: " + v.eur + " euro</p><button>Back</button><button>Submit claim</button>"; $("button:last-child").onclick = async () => { await send(v); sessionStorage.id = "TC" + Math.floor(10000 + Math.random() * 89999); go(4); }; }
  if (step === 4) p.innerHTML = "<h1>Thank you</h1><p>Claim " + sessionStorage.id + " was handed in.</p><a href='?step=1'>Another one</a>";`);

/** 5. An app that draws everything anew all the time: no element is the same a moment later, and its ids mean nothing. */
export const NOTES = page("Contacts", `<div id="app"></div>`, `
  const s = { open: false, name: "", mail: "", vip: false, list: [], said: "" }, r = () => Math.random().toString(36).slice(2, 8);
  const draw = () => { const a = document.activeElement?.dataset?.k; $("#app").innerHTML = "<h1>Contacts</h1><div role='group' aria-label='bar'><button id='" + r() + "' data-do='open'>Add contact</button></div>" + (s.open ? "<div role='dialog' aria-label='Add contact'><input data-k='name' placeholder='Full name' value='" + s.name + "'><input data-k='mail' placeholder='E-mail' value='" + s.mail + "'><label><input type='checkbox' data-k='vip'" + (s.vip ? " checked" : "") + "> Important</label><button data-do='save'>Save</button><button data-do='shut'>Cancel</button></div>" : "") + "<p>" + s.said + "</p><ul>" + s.list.map(x => "<li>" + x + "</li>").join("") + "</ul>"; if (a) { const e = $("[data-k=" + a + "]"); e?.focus(); try { e?.setSelectionRange(99, 99); } catch {} } };
  document.addEventListener("input", e => { const k = e.target.dataset.k; if (k) s[k] = e.target.type === "checkbox" ? e.target.checked : e.target.value; });
  document.addEventListener("click", async e => { const d = e.target.dataset?.do; if (d === "open") { s.open = true; s.name = s.mail = ""; s.vip = false; } if (d === "shut") s.open = false; if (d === "save") { await send({ name: s.name, mail: s.mail, vip: s.vip }); s.list.push(s.name); s.said = s.name + " was saved"; s.open = false; } if (d) draw(); });
  let down = false; addEventListener("mousedown", () => { down = true; }, true); addEventListener("mouseup", () => later(0, () => { down = false; }), true);
  draw(); const again = () => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => { if (!down) draw(); again(); }, 120))); again();`);

/** 6. A form that is another one from the third time on: a message in the way now and then, a field with other words, a button with another name. */
export const TICKETS = page("Tickets", `<h1>Help desk</h1><div id="here"></div>`, `
  const n = Number(localStorage.n ?? 0), later3 = n >= 2, odd = localStorage.odd ?? "";
  const form = () => { $("#here").innerHTML = "<form><label>" + (later3 ? "Short description" : "Subject") + " <input name='" + (later3 ? "summary" : "subject") + "'></label><label>Urgency <select name='u'><option>Low</option><option>High</option></select></label><label>Team <input name='team' value='" + (n >= 4 ? "Night shift" : "Day shift") + "'></label><button>" + (n >= 3 ? "Create ticket" : "Submit") + "</button></form><p id='said'></p>";
    const f = $("form"); f.onsubmit = async e => { e.preventDefault(); await send({ subject: f.elements[0].value, urgency: f.u.value, team: f.team.value }); localStorage.n = n + 1; $("#said").textContent = "Ticket #" + (4400 + n) + " created"; }; };
  if (n === 1 || n === 3) { $("#here").innerHTML = "<div role='dialog' aria-label='News'><p>We have a new look.</p><button>Got it</button></div>"; $("button").onclick = form; } else form();`);
