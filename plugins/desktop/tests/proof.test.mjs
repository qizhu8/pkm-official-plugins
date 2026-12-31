// Nothing is said to be done that was not: pages that ignore a click, lose a submit, keep an old success text or say it too early, and
// a model that says "done" anyway. What nobody saw for this very row is "to check", never done, and never sent a second time.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setup, skip } from "./support/session.mjs";
import { site } from "./support/sites.mjs";
import { SITE } from "./support/realbrowser.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms));
const said = m => m.map(x => typeof x.content === "string" ? x.content : x.content.map(p => p.text ?? "").join("")).join("\n");
const web = (intent, steps, more = {}) => ({ name: "web", arguments: { intent, steps, ...more } }), done = proof => ({ name: "done", arguments: { status: "done", summary: "All done.", ...(proof ? { proof } : {}) } });
/** A form for one thing. `press(n, name)`: what the page does with the n-th click on Send. The server keeps its list in the browser's storage: it is there after a load. */
const tool = press => `<!doctype html><meta charset="utf-8"><title>Orders</title><h1>Orders</h1><form><label>Item <input name="item"></label> <button>Send order</button></form><p id="said"></p><ul id="list"></ul><script>
  const $ = s => document.querySelector(s), db = () => JSON.parse(localStorage.db ?? "[]"), post = name => fetch("/sent", { method: "POST", body: JSON.stringify({ name }) }), keep = name => { localStorage.db = JSON.stringify([...db(), name]); };
  const n = () => localStorage.n = Number(localStorage.n ?? 0) + 1, list = () => { $("#list").innerHTML = db().map((x, i) => "<li>" + x + " · no. " + (8100 + i) + "</li>").join(""); }, say = t => { $("#said").textContent = localStorage.said = t; };
  $("form").onsubmit = e => { e.preventDefault(); (${press})(n(), $("[name=item]").value); };
</script>`;
const FIRST = proof => [() => web("Fill it in", [{ do: "fill", name: "Item", with: "{name}" }]), () => web("Send it", [{ do: "submit", name: "Send order" }]), typeof proof === "function" ? proof : () => done(proof)];

async function run(t, html, names, script, { steps, before } = {}) {
  const browser = await site(t, html), env = await setup(t, script, { plugins: [browser.plugin], timing: { tabMs: 40, noticeMs: 0, afterSubmitS: 1.5, laterMs: 100, listS: 1, thereMs: 0 } });
  const { taskId } = await env.start("Enter each order", { web: { url: `https://${SITE}/` }, job: { title: "Orders", rows: names.map(name => ({ name })), ...(steps ? { steps } : {}) } });
  const state = () => env.helper().request("sim.state");
  for (let i = 0; i < 300 && (await state()).overlay.card?.card !== "grant"; i++) await wait(10);
  await env.helper().request("sim.scene", { show: "secure-off" }).catch(() => undefined);
  await env.click("grant", "allow");
  before?.({ browser, env, taskId });
  const answered = new Set(), reviews = [];
  for (;;) {
    const x = await env.until(taskId, y => y.endedAt || y.confirm && !answered.has(y.confirm.confirmId) || y.request && !answered.has(y.request.id), 40_000);
    if (x.endedAt) return { end: x, posted: browser.posted.map(p => p.name), browser, reviews, states: Object.fromEntries(x.job.items.map(i => [i.name, i.state])), env };
    const id = x.confirm?.confirmId ?? x.request.id;
    answered.add(id);
    if (x.confirm) reviews.push(x.confirm.lines);
    await env.click(id, x.confirm ? "rest" : `choice-${x.request.choices.findIndex(c => /Leave|Go on with/.test(c))}`);
  }
}
/** Never done without a record at the server, and never sent twice. */
const honest = r => {
  for (const [name, s] of Object.entries(r.states)) if (s === "done") assert.ok(r.posted.includes(name), `${name} is said to be done, but the server never got it: ${JSON.stringify(r.end.job.items)}`);
  assert.equal(new Set(r.posted).size, r.posted.length, `sent twice: ${r.posted}`);
};

describe("never done without proof", { concurrency: 4 }, () => {
test("the submit of the first row fails and the model says done all the same: it is not done, and nothing is learned from it", { skip, timeout: 60_000 }, async t => {
  // The button cannot be pressed: something is over it.
  const html = tool("(n, name) => { post(name); keep(name); say(name + ' was ordered'); }").replace("<p id=\"said\">", "<div style='position:fixed;inset:0;z-index:9'></div><p id=\"said\">");
  const r = await run(t, html, ["ink", "paper"], [...FIRST(undefined), ...Array.from({ length: 12 }, () => () => done())]);
  assert.deepEqual(r.posted, []);
  assert.ok(!Object.values(r.states).includes("done"), JSON.stringify(r.end.job.items));
  assert.notEqual(r.end.result.status, "done");
});

test("a click the page ignores, with the old success text still there: to check, not done", { skip, timeout: 60_000 }, async t => {
  // The third click does nothing. The page keeps what it said last, also after it was loaded anew.
  for (const words of ["'Your order was sent'", "name + ' was ordered'"]) {
    const html = tool(`async (n, name) => { if (n === 3) return; await post(name); keep(name); say(${words}); }`).replace("</script>", "if (localStorage.said) $('#said').textContent = localStorage.said;</script>");
    const r = await run(t, html, ["ink", "paper", "pens", "tape"], [...FIRST(words.includes("name") ? "ink was ordered" : "Your order was sent"), ...Array.from({ length: 9 }, () => () => done("Your order was sent"))]);
    honest(r);
    assert.equal(r.states.pens, "check", JSON.stringify([words, r.end.job.items]));
    assert.match(r.end.result.summary, /pens/);
  }
});

test("success is shown before the server has it, and one is lost: found out in the tool's own list, or said honestly that nobody could look", { skip, timeout: 90_000 }, async t => {
  const press = "(n, name) => { say(name + ' was ordered'); if (n !== 2) { post(name); keep(name); } }";
  const seen = await run(t, tool(press).replace("</script>", "list();</script>"), ["ink", "paper", "pens"], FIRST("ink was ordered"));
  honest(seen);
  assert.deepEqual(seen.states, { ink: "done", paper: "check", pens: "done" });
  assert.deepEqual([seen.end.job.checked.how, seen.end.job.checked.missing], ["list", ["paper"]]);
  assert.match(seen.end.result.summary, /not in the list: paper/i);
  const blind = await run(t, tool(press), ["ink", "paper", "pens"], FIRST("ink was ordered"));
  assert.equal(blind.end.job.checked.how, "none");
  assert.match(blind.end.result.summary, /not verified in a list/i);
  const good = await run(t, tool("async (n, name) => { await post(name); keep(name); say(name + ' was ordered'); }").replace("</script>", "list();</script>"), ["ink", "paper", "pens"], FIRST("ink was ordered"));
  honest(good);
  assert.deepEqual([good.end.job.checked, Object.values(good.states)], [{ how: "list", n: 3, missing: [], twice: [] }, ["done", "done", "done"]]);
  assert.match(good.end.result.summary, /All 3 are in the list, none twice/);
  assert.equal(good.end.result.status, "done");
});

test("nobody saw the first row's answer, and the page lies about a later one: the list was read once, before both, so it is found out", { skip, timeout: 60_000 }, async t => {
  const press = "(n, name) => { if (n !== 2) { post(name); keep(name); } if (n > 1) say(name + ' was ordered'); }";
  const steps = [{ do: "open", url: `https://${SITE}/` }, { do: "fill", name: "Item", with: "{name}" }, { do: "submit", name: "Send order", then: "{name} was ordered", seconds: 1, shows: [{ label: "Item", name: "Item", is: "{name}" }] }];
  const r = await run(t, tool(press).replace("</script>", "list();</script>"), ["ink", "paper"], [], { steps });
  honest(r);
  // The first is in the list after all: nobody has to look for it.
  assert.deepEqual([r.states, r.end.job.checked.missing], [{ ink: "done", paper: "check" }, ["paper"]]);
});

describe("after the submit the page cannot be read, or every look takes long and something always changes: over after twice the time, to check, and the user is called", { skip, concurrency: true }, () => {
  const html = tool("async (n, name) => { await post(name); keep(name); if (name !== 'paper') say(name + ' was ordered'); }"), names = ["ink", "paper", "pens"];
  const steps = [{ do: "open", url: `https://${SITE}/` }, { do: "fill", name: "Item", with: "{name}" }, { do: "submit", name: "Send order", then: "{name} was ordered", seconds: 1.5, shows: [{ label: "Item", name: "Item", is: "{name}" }] }];
  for (const [how, block] of [["silent", () => new Promise(() => undefined)], ["slow", () => wait(500)]]) for (const exact of [true, false]) test(`${how}, ${exact ? "exact steps" : "as the first row"}`, { timeout: 60_000 }, async t => {
    let at = 0, after = 0, notes = [], stop;
    const r = await run(t, html, names, exact ? [] : [...FIRST("ink was ordered"), ...Array(4).fill(() => ({ name: "done", arguments: { status: "check", summary: "It does not say so" } }))], { ...(exact ? { steps } : {}), before: ({ browser, env, taskId }) => {
      const { before } = browser, looks = () => at && !after ? block() : undefined;
      before.do = p => { if (p.reviewed && p.reviewed.values.some(v => v.value === "paper")) at = Date.now() + 1; };
      before.see = before.wait = looks;
      // Something else on it all the time, so that waiting for a change never takes long.
      const other = how === "slow" && setInterval(() => browser.page?.evaluate(() => { document.title = Math.random(); document.body.dataset.n = Math.random(); $("h1").textContent = "Orders " + Math.random(); }).catch(() => undefined), 10);
      const seen = setInterval(async () => {
        const [x, s] = await Promise.all([env.task(taskId), env.helper().request("sim.state")]).catch(() => []);
        if (!x || after) return;
        // In exact steps it is a question, else only said.
        const mine = s.overlay.notes.filter(n => /^paper: it was submitted, but PKM cannot see whether it worked/.test(n.text));
        // Until it answers again for the next row.
        if (mine.length && (x.request || x.job.items[1].state === "check")) { after = Date.now(); notes = mine; }
      }, 20);
      stop = () => { clearInterval(seen); clearInterval(other); };
      t.after(stop);
    } });
    stop();
    honest(r);
    assert.deepEqual([r.states, r.posted], [{ ink: "done", paper: "check", pens: "done" }, names], JSON.stringify(r.end.job.items));
    assert.equal(notes.length, 1, "called, once");
    t.diagnostic(`${after - at} ms after the click`);
    assert.ok(after - at >= 1400 && after - at < 12_000, `${after - at} ms after the click`);
  });
  test("while the model does the first row, and it never answers again: the job ends, that row is to check, and the user is called", { timeout: 60_000 }, async t => {
    let sent = false;
    const r = await run(t, html, names, FIRST("ink was ordered"), { before: ({ browser }) => {
      browser.before.do = p => { sent ||= !!p.reviewed; };
      browser.before.see = browser.before.wait = () => sent ? new Promise(() => undefined) : undefined;
    } });
    assert.deepEqual([r.end.state, r.states, r.posted], ["failed", { ink: "check", paper: "open", pens: "open" }, ["ink"]]);
    const { overlay } = await r.env.helper().request("sim.state");
    assert.equal(overlay.notes.filter(n => /^ink: it was submitted, but PKM cannot see/.test(n.text)).length, 1, JSON.stringify(overlay.notes));
  });
});

test("the tool made two of one: said, and not repeated", { skip, timeout: 60_000 }, async t => {
  const r = await run(t, tool("async (n, name) => { await post(name); keep(name); if (n === 2) keep(name); say(name + ' was ordered'); }").replace("</script>", "list();</script>"), ["ink", "paper", "pens"], FIRST("ink was ordered"));
  honest(r);
  assert.deepEqual([r.states.paper, r.end.job.checked.twice], ["check", ["paper"]]);
});

test("the first try of a submit failed: the way has it once, so no other row is sent twice", { skip, timeout: 60_000 }, async t => {
  // Covered once the first row was typed, until a try of its submit failed.
  const html = tool("async (n, name) => { await post(name); say(name + ' was ordered'); }").replace("</script>", "addEventListener('input', e => { if (e.target.value !== 'ink' || window.once) return; window.once = 1; const c = document.createElement('div'); c.style = 'position:fixed;inset:0;z-index:9'; c.id = 'cover'; document.body.append(c); });</script>");
  const again = () => web("Send it", [{ do: "submit", name: "Send order" }]);
  const r = await run(t, html, ["ink", "paper", "pens"], [FIRST()[0], ...Array(6).fill(m => /was ordered/.test(said(m)) ? done("ink was ordered") : again()), m => /was ordered/.test(said(m)) ? done("ink was ordered") : again(), () => done("ink was ordered"), () => done("ink was ordered")], { before: ({ browser, env, taskId }) => {
    const seen = setInterval(async () => {
      const x = await env.task(taskId).catch(() => null);
      if (!x?.steps.some(s => s.item === 0 && s.status === "failed")) return;
      clearInterval(seen);
      await browser.page.evaluate(() => document.querySelector("#cover")?.remove()).catch(() => undefined);
    }, 20);
    t.after(() => clearInterval(seen));
  } });
  honest(r);
  assert.ok(r.end.steps.filter(s => s.item === 0 && s.status === "failed").length, "it did fail first");
  const way = Object.entries(r.env.host.storeOf("pkm.desktop")).find(([k]) => k.startsWith("job-way:"))[1];
  assert.equal((way.value ?? way).steps.filter(s => s.do === "submit").length, 1, "once in the way");
  assert.deepEqual(r.posted, ["ink", "paper", "pens"], JSON.stringify([r.states, r.end.steps.map(s => [s.item, s.intent, s.status, s.error])]));
});

test("exact steps: the text that shows success must be about this row, or on a page that was loaded for it and did not show it before", { skip, timeout: 60_000 }, async t => {
  const open = { do: "open", url: `https://${SITE}/` }, fill = { do: "fill", name: "Item", with: "{name}" }, submit = then => ({ do: "submit", name: "Send order", then, seconds: 1, shows: [{ label: "Item", name: "Item", is: "{name}" }] });
  await assert.rejects(run(t, tool("() => {}"), ["ink"], [], { steps: [fill, submit("was sent")] }), /then.*\{column\}|loaded/i);
  // It is there already, and stays: the click is ignored.
  const old = await run(t, tool("(n, name) => {}").replace("<p id=\"said\">", "<p>Your last order was sent.</p><p id=\"said\">"), ["ink", "paper"], [], { steps: [open, fill, submit("was sent")] });
  assert.deepEqual([old.states, old.posted], [{ ink: "check", paper: "check" }, []]);
  const good = await run(t, tool("async (n, name) => { await post(name); say('Your order was sent'); }"), ["ink", "paper"], [], { steps: [open, fill, submit("was sent")] });
  honest(good);
  assert.deepEqual(Object.values(good.states), ["done", "done"]);
});

test("a value could not be entered and the model submits all the same: refused once, and the second time the user sees what is missing", { skip, timeout: 60_000 }, async t => {
  const html = tool("async (n, name) => { await post(name); keep(name); say(name + ' was ordered'); }").replace("<button>", "<label>Note <input name='note' readonly></label> <button>");
  let told = "";
  const env = await run(t, html, ["ink"], [
    () => web("Fill it in", [{ do: "fill", name: "Item", with: "{name}" }, { do: "fill", name: "Note", with: "urgent" }]),
    () => web("Send it", [{ do: "submit", name: "Send order" }]),
    m => { told = said(m); return web("Send it", [{ do: "submit", name: "Send order" }]); },
    () => done("ink was ordered"),
  ]);
  assert.match(told, /not submitted: a step before it failed[^\n]*Note/);
  assert.deepEqual(env.posted, ["ink"]);
  assert.ok(env.reviews[0].some(l => l.label === "Not done" && /Note/.test(l.value)), JSON.stringify(env.reviews));
});
});
