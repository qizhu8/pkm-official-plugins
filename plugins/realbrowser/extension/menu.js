// Behind the eye: the three states by name, the one that is so marked. One click changes it. It decides nothing (worker.js passes it on).
const LOOK = {
  help: ["#7a7f87", "M1.8 8Q8 .6 14.2 8Q8 15.4 1.8 8ZM8 6.2a1.8 1.8 0 1 0 .01 0"],
  blind: ["#15171a", "M1.8 8Q8 .6 14.2 8Q8 15.4 1.8 8ZM3 13.4L13 2.6"],
  hand: ["#0b5cad", "M1.8 6.2Q8 13.4 14.2 6.2M3.9 9L2.5 11M8 10.2V12.7M12.1 9L13.5 11"],
};
const list = document.getElementById("list"), said = document.getElementById("said"), tell = words => { said.textContent = words; said.hidden = !words; };
const NS = "http://www.w3.org/2000/svg";
chrome.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
  const { menu, now } = await chrome.runtime.sendMessage({ menu: tab.id }), words = menu ?? { help: "Agents can help", blind: "Agents blind for this tab", hand: null };
  for (const what of ["help", "blind", "hand"]) {
    if (!words[what]) continue;
    const b = document.createElement("button"), svg = document.createElementNS(NS, "svg"), line = document.createElementNS(NS, "path"), text = document.createElement("span");
    svg.setAttribute("viewBox", "0 0 16 16"); svg.style.background = LOOK[what][0]; line.setAttribute("d", LOOK[what][1]); svg.append(line);
    text.textContent = words[what]; b.append(svg, text); b.dataset.what = what;
    b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(what === now));
    if (what === "hand") { const more = document.createElement("small"); more.textContent = words.again; b.append(more); }
    b.onclick = () => {
      if (what !== now) void chrome.runtime.sendMessage({ choose: what, tab: tab.id });
      if (what !== "hand") { close(); return; }
      // The window closes by itself. When it does not, it says here why.
      for (const x of list.children) x.disabled = true;
      tell(words.busy);
    };
    list.append(b);
  }
  list.querySelector("[aria-checked=true]")?.focus();
});
chrome.runtime.onMessage.addListener(m => { if (m.refused) { for (const x of list.children) x.disabled = false; tell(m.refused); } });
