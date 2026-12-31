// A stand-in for Real Browser's `pkm.realbrowser.job` v1 (realbrowser-job-interface.md) with a real page in Chromium: what is
// found, what is pressed and what the page then has is real; who may ask and what the user does in the tab is scripted.
import fs from "node:fs";
import { createRequire } from "node:module";

const { chromium } = await import(process.env.PKM_PLAYWRIGHT ?? createRequire(import.meta.url).resolve("playwright"));
export const HTML = fs.readFileSync(new URL("./upload-tool.html", import.meta.url), "utf8");
export const SITE = "tasks.example";

/** Runs in the page. */
function snapshot(limit) {
  const flat = t => (t ?? "").replace(/\s+/g, " ").trim(), shown = e => e.getClientRects().length > 0;
  const role = e => e.getAttribute("role") ?? ({ A: "link", BUTTON: "button", SELECT: "combobox", TEXTAREA: "textbox", H1: "heading", H2: "heading", DIALOG: "dialog" })[e.tagName] ?? ({ checkbox: "checkbox", radio: "radio", file: "file", number: "textbox" })[e.type] ?? "textbox";
  const name = e => flat(e.getAttribute("aria-label") || [...e.labels ?? []].map(l => [...l.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join(" ")).join(" ") || (e.tagName !== "SELECT" && e.innerText) || e.placeholder || (/^(INPUT|SELECT)$/.test(e.tagName) && e.closest("td")?.previousElementSibling?.innerText.replace(/:$/, "")) || "");
  window.refs ??= 0;
  const elements = [...document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, h1, h2, [role]")].filter(shown).slice(0, limit).map(e => {
    e.dataset.ref ??= `r${++window.refs}`;
    const around = [];
    for (let p = e.parentElement; p; p = p.parentElement) { const r = p.getAttribute("role") ?? { TR: "row", DIALOG: "dialog", FORM: "form" }[p.tagName]; if (["dialog", "row", "menu", "form", "group"].includes(r)) around.push({ role: r, name: r === "row" ? flat([...p.cells ?? []].map(c => c.innerText).join(" ")) : flat(p.getAttribute("aria-label")) }); }
    return { ref: e.dataset.ref, role: role(e), name: name(e), ...(e.type === "password" ? { type: "password" } : ["checkbox", "radio"].includes(e.type) ? { checked: e.checked } : e.type === "file" ? { files: [...e.files].map(f => f.name) } : "value" in e && e.tagName !== "BUTTON" ? { value: e.tagName === "SELECT" ? e.selectedOptions[0]?.text ?? "" : e.value } : {}), ...(e.disabled ? { disabled: true } : {}), ...(around.length ? { in: around } : {}) };
  });
  return { url: location.href, title: document.title, elements, text: document.body.innerText.slice(0, 20000), truncated: false };
}

export async function fakeRealBrowser(t, { html = HTML, look = snapshot } = {}) {
  const browser = await chromium.launch(), context = await browser.newContext({ viewport: { width: 1100, height: 760 } });
  const posted = [];
  await context.route("**/*", r => r.request().method() === "POST" ? (posted.push(JSON.parse(r.request().postData())), r.fulfill({ contentType: "application/json", body: "{}" })) : r.fulfill({ contentType: "text/html; charset=utf-8", body: html }));
  // The user's own tab, in front.
  const own = await context.newPage();
  await own.goto(`https://${SITE}/`);
  t.after(() => browser.close());
  const calls = [], used = new Set(), jobs = new Map();
  const fake = { posted, calls, own, page: null, state: "ok", blind: null, before: {}, jobs, refuse: null,
    /** As if the user clicked or typed in the job's tab, hid it or showed it again. */
    async is(state, ctx = fake.context) { fake.state = state; await ctx.publish("realbrowser.job.changed", { job: [...jobs.keys()].at(-1), tab: "job-tab", state }, { durable: false }).catch(() => undefined); } };
  const fail = (code, words) => { throw new Error(`${code}: ${words}`); };
  const job = (p, info) => { if (info.caller !== "pkm.desktop") fail("NOT_DESKTOP", "only Desktop Control"); const j = jobs.get(p.job); if (!j) fail("NO_JOB", p.job); return j; };
  /** What is asked before anything is done. */
  const busy = p => !jobs.get(p.job)?.allowed ? { status: "ended", why: "not allowed" } : fake.page?.isClosed() ? { status: "gone" } : fake.state === "ok" ? null : ["login", "captcha", "mfa"].includes(fake.state) ? { status: "handoff", kind: fake.state } : { status: fake.state };
  const method = (name, fn) => async (p = {}, ctx, info) => { fake.context = ctx; calls.push([name, p, info.origin ?? null]); await fake.before[name]?.(p); return fn(p, info); };
  /** What was looked at last, by what it is and what stands around it. */
  const sign = e => JSON.stringify([e.role, e.name, e.type, e.field, e.near, e.in]);
  let seen = { known: new Map() };
  /** Another page comes while it is looked at. */
  const calm = async f => { for (let i = 0; ; i++) try { return await f(); } catch (error) { if (i > 20 || !/context was destroyed|navigation/.test(error.message)) throw error; await new Promise(r => setTimeout(r, 25)); } };
  const read = values => Promise.all(values.map(async v => ({ ref: v.ref, value: await fake.page.evaluate(r => { const e = document.querySelector(`[data-ref="${r}"]`); return !e ? null : e.type === "checkbox" ? String(e.checked) : e.type === "file" ? [...e.files].map(f => f.name).join(", ") : e.tagName === "SELECT" ? e.selectedOptions[0]?.text ?? "" : e.value; }, v.ref) })));
  const api = {
    pages: method("pages", () => ({ pages: fake.open ? [{ window: "w-office", browser: "Office", tab: "own", title: "Task groups", url: `https://${SITE}/`, match: "same", front: true, free: !fake.open.why, ...fake.open }] : [] })),
    windows: method("windows", () => ({ ...(fake.features ? { features: fake.features } : {}), windows: [{ window: "w-office", browser: "Office", title: "Task groups", pid: 41, tabs: [{ tab: "own", url: `https://${SITE}/`, title: "Task groups", active: true, hidden: false }] }] })),
    begin: method("begin", (p, info) => { if (info.caller !== "pkm.desktop") fail("NOT_DESKTOP", "only Desktop Control"); jobs.set(p.job, { ...p, who: info.origin ?? info.actor }); return { who: { actor: info.origin ?? info.actor }, windows: [{ window: "w-office", browser: "Office" }] }; }),
    allow: method("allow", (p, info) => { job(p, info).allowed = p.by; return { until: Date.now() + 9e4 }; }),
    renew: method("renew", (p, info) => { job(p, info); return { until: Date.now() + p.ms, tabs: fake.page ? [{ tab: "job-tab", window: "w-office", state: fake.page.isClosed() ? "closed" : fake.state }] : [] }; }),
    resume: method("resume", () => { fake.state = "ok"; const { pressed } = fake; fake.pressed = null; return { state: "ok", ...(pressed ? { pressed } : {}) }; }),
    end: method("end", p => { jobs.delete(p.job); return { ended: true }; }),
    open: method("open", async (p, info) => {
      if (!job(p, info).sites.includes(new URL(p.url).host)) return { status: "site", site: new URL(p.url).host };
      if (p.where === "open" && fake.open?.why) return { status: "protected", why: fake.open.why };
      const mine = p.where === "open" && fake.open;
      // The job's own tab by now: loaded like any other.
      const had = !!fake.page && fake.page === own && jobs.get(p.job).has;
      if (mine) { fake.page = own; jobs.get(p.job).has = true; }
      fake.page ??= await context.newPage();
      const loads = !mine || had || fake.page.url() !== p.url;
      if (loads) await fake.page.goto(p.url);
      return { status: "ok", tab: "job-tab", url: p.url, navigated: loads, title: await fake.page.title(), ...(mine ? { where: "open", pid: fake.pid ?? 77, bounds: { x: 0, y: 0, width: 1100, height: 840 } } : p.where === "window" || p.else === "window" ? { where: "window", window: "w-office", pid: fake.pid ?? 77, bounds: { x: p.place.x, y: p.place.y, width: p.place.width, height: p.place.height } } : { where: "tab" }) };
    }),
    point: method("point", async p => busy(p) ?? (p.draw === false ? { status: "ok", ref: p.ref, rect: await fake.page.locator(`[data-ref="${p.ref}"]`).boundingBox(), view: { width: 1100, height: 760 }, screen: { x: 0, y: 80, scale: 1 }, still: false } : null) ?? (await fake.page.waitForTimeout(Math.min(p.ms ?? 0, fake.most ?? 1e9)), { status: "ok" })),
    value: method("value", async p => busy(p) ?? { status: "ok", found: 1, ref: `at:${p.label}` }),
    show: method("show", p => busy(p) ?? { status: "ok", front: /^user:/.test(p.by) }),
    picture: method("picture", async p => busy(p) ?? { status: "ok", mime: "image/jpeg", width: 1100, height: 760, data: (await fake.page.screenshot({ type: "jpeg", quality: 40 })).toString("base64") }),
    see: method("see", async p => {
      const b = busy(p);
      if (b) return b;
      const s = await calm(() => fake.page.evaluate(look, p.limit)), signs = s.elements.map(sign);
      seen = { limit: p.limit, known: new Map(s.elements.flatMap((e, i) => signs.indexOf(signs[i]) === signs.lastIndexOf(signs[i]) && e.name ? [[e.ref, signs[i]]] : [])) };
      return { status: "ok", ...s };
    }),
    wait: method("wait", async p => {
      const b = busy(p);
      if (b) return b;
      const now = () => fake.page.evaluate(() => (document.body?.innerText ?? "") + document.querySelectorAll("*").length + [...document.querySelectorAll("input, select, textarea")].map(e => e.value + e.disabled).join()).catch(() => "");
      const before = await now(), until = Date.now() + p.ms;
      for (;;) { await fake.page.waitForTimeout(20); if (await now() !== before) return { status: "ok", changed: true }; if (Date.now() >= until) return { status: "ok", changed: false }; }
    }),
    upload: method("upload", async (p, info) => {
      const b = busy(p);
      if (b) return b;
      const folder = p.files[0].slice(0, p.files[0].lastIndexOf("\\"));
      if (!job(p, info).folders.includes(folder)) return { status: "folder", folder };
      await fake.page.locator(`[data-ref="${p.ref}"]`).setInputFiles(p.files.map(f => ({ name: f.split("\\").pop(), mimeType: "text/plain", buffer: Buffer.from("a\tb\n") })));
      return { status: "ok", files: p.files.map(f => ({ name: f.split("\\").pop(), size: 4 })) };
    }),
    do: method("do", async p => {
      const b = busy(p);
      if (b) return b;
      const results = [];
      for (const [index, a] of p.actions.entries()) {
        const at = fake.page.locator(`[data-ref="${a.ref}"]`);
        // As Real Browser does it: drawn anew unchanged, and the only one of its kind before and now, it is the same.
        const there = async () => {
          for (let n = 0; seen.known.has(a.ref) && n < 5 && !(await at.count()); n++) {
            const now = (await calm(() => fake.page.evaluate(look, seen.limit))).elements.filter(e => sign(e) === seen.known.get(a.ref));
            if (now.length !== 1) break;
            await fake.page.evaluate(([is, was]) => document.querySelector(`[data-ref="${is}"]`)?.setAttribute("data-ref", was), [now[0].ref, a.ref]).catch(() => undefined);
          }
          return !!await at.count();
        };
        // It may be drawn anew between any two questions. Without a limit Playwright would wait half a minute for the old one.
        const inPage = async fn => { for (let n = 0; n < 10 && await there(); n++) try { return { value: await at.evaluate(fn, undefined, { timeout: 200 }) }; } catch { /* once more */ } return null; };
        const gone = () => ({ status: "failed", results: [...results, { status: "failed", sent: "no", error: "it is not in the page any more" }] });
        const text = a.ref ? await inPage(e => e.innerText ?? "") : { value: "" };
        if (!text) return gone();
        const label = text.value;
        if (a.type === "click" && /^(submit|send|pay|delete)\b/i.test(label)) {
          if (!p.reviewed) return { status: "review", index, kind: "submit", label, results };
          if (used.has(p.reviewed.id)) fail("USED", p.reviewed.id);
          const now = await read(p.reviewed.values);
          if (label !== p.reviewed.label || JSON.stringify(now) !== JSON.stringify(p.reviewed.values)) return { status: "changed", index, now, results: [{ status: "failed", sent: "no" }] };
          used.add(p.reviewed.id);
          if (fake.refuse) return fake.refuse(async () => at.click());
        }
        try {
          const o = { timeout: 1000 };
          if (a.type === "click") { if (!await inPage(e => { e.ownerDocument.defaultView.pkmGot = false; e.addEventListener("click", () => { e.ownerDocument.defaultView.pkmGot = true; }, { capture: true, once: true }); })) return gone(); await at.click(o); } else if (a.type === "fill") await at.fill(a.text, o); else if (a.type === "choose") await at.selectOption({ label: a.option }, o); else if (a.type === "check") await at.setChecked(a.on, o); else if (a.type === "press") await fake.page.keyboard.press(a.keys[0]);
          results.push({ status: "done", sent: "yes" });
        } catch (error) {
          // A click that came too late for this side may have come all the same, or its page is gone: never "no", as Real Browser says it.
          if (a.type === "click" && await fake.page.evaluate(() => window.pkmGot ?? true).catch(() => true)) return { status: "failed", results: [...results, { status: "failed", sent: "unknown", error: "the page did not show that it got the click; look before you press again" }] };
          return { status: "failed", results: [...results, { status: "failed", sent: "no", error: !/Timeout/.test(error.message) ? error.message.split("\n")[0] : await at.count() ? "something covers it" : "it is not in the page any more" }] };
        }
      }
      return { status: "ok", results, url: fake.page.url() };
    }),
    blind: method("blind", () => { if (fake.blind === "silent") return new Promise(() => undefined); return { windows: fake.blind ?? [] }; }),
  };
  fake.plugin = { manifest: { schema: "pkm.plugin/v3", id: "pkm.realbrowser", name: "Real Browser", description: "stand-in", version: "0.9.2-beta.4", apiVersion: 3, runtime: "node", entry: "index.js", events: { publish: ["realbrowser.*"] }, provides: { capabilities: { "pkm.realbrowser.job": 1 } }, files: {} },
    definition: { capabilities: { "pkm.realbrowser.job": api } } };
  /** What the page's server got. */
  fake.sent = () => fake.page.evaluate(() => window.sent);
  return fake;
}
