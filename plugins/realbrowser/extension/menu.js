// Behind the eye: one click changes what agents may do. It decides nothing. PKM hears it in two ways: over the worker, and by the address of this
// page, which PKM sees by itself (the worker may be asleep, or an older one). PKM answers here (pkmHeard, pkmRefused).
const buttons = [...document.querySelectorAll("[data-what]")], said = document.getElementById("said"), tell = words => { said.textContent = words; said.hidden = !words; };
let words = { busy: "Opening again…", deaf: "PKM does not answer. Close this browser and open it again in PKM: then the eye works." }, now = null, tab = null, heard = 0, count = 0;
const known = m => {
  if (!m) return;
  if (m.now) now = m.now;
  if (m.menu) {
    words = { ...words, ...Object.fromEntries(Object.entries(m.menu).filter(([, v]) => v)) };
    for (const b of buttons) { if (m.menu[b.dataset.what]) b.querySelector("span").textContent = m.menu[b.dataset.what]; b.hidden = m.menu[b.dataset.what] === null; }
    if (m.menu.again) document.getElementById("again").textContent = m.menu.again;
  }
  for (const b of buttons) b.setAttribute("aria-checked", String(b.dataset.what === now));
};
const active = chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => { tab = t?.id ?? null; return tab; }, () => null);
const ask = async () => known(await chrome.runtime.sendMessage({ menu: await active }));
// What the browser itself still knows, when the worker does not answer.
const look = async () => { const id = await active; if (now || id === null) return; known({ now: /^(Agents blind|智能体看不到)/.test(await chrome.action.getTitle({ tabId: id })) ? "blind" : "help" }); };
void ask().catch(() => {}); setTimeout(() => void look().catch(() => {}), 300);

for (const b of buttons) b.onclick = async () => {
  const what = b.dataset.what, n = ++count;
  if (what === now) { close(); return; }
  for (const x of buttons) x.disabled = true;
  tell(what === "hand" ? words.busy : "");
  const id = await active;
  location.hash = `${what}.${id ?? ""}.${Date.now()}`;
  void chrome.runtime.sendMessage({ choose: what, tab: id, at: location.hash.slice(1) }).catch(() => {});
  setTimeout(() => { if (heard < n) { for (const x of buttons) x.disabled = false; tell(words.deaf); } }, 2500);
};
globalThis.pkmHeard = what => { heard = count; if (what !== "hand") close(); };
globalThis.pkmRefused = why => { heard = count; for (const x of buttons) x.disabled = false; tell(why); };
