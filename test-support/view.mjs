// A plugin's view in Chromium without a kernel: its real page, with capability calls answered by the test (usually the
// SDK test host). For layout checks. Playwright: PKM_PLAYWRIGHT (a module URL, set by PKM's official.mjs) or installed.
import fs from "node:fs";
import path from "node:path";

const playwright = await import(process.env.PKM_PLAYWRIGHT ?? "playwright").catch(() => null);
if (!playwright && process.env.PKM_TEST_STRICT) throw new Error("PKM_TEST_STRICT: Playwright is needed (PKM_PLAYWRIGHT)");
export const needsBrowser = playwright ? false : "needs Playwright (PKM_PLAYWRIGHT)";

/** Open `<dir>/<file>` (index.html) in a pane of `width` pixels; `capability(name, method, args)` answers the view, `call(kind)` stands for the shell (none without it). */
export async function openView(t, dir, { width, locale = "en-US", capability, call, file: name = "index.html" }) {
  const browser = await playwright.chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 900 }, locale });
  await page.exposeFunction("testCapability", capability);
  if (call) await page.exposeFunction("testCall", call);
  await page.route("http://view.test/**", async route => {
    const file = path.join(dir, new URL(route.request().url()).pathname);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404 });
    if (path.basename(file) !== name) return route.fulfill({ path: file });
    const bridge = "<script>window.PKM = { ...PKM, capability: (...args) => window.testCapability(...args), call: (...args) => window.testCall ? window.testCall(...args) : Promise.reject(new Error('no shell here')) };</script>";
    return route.fulfill({ contentType: "text/html", body: fs.readFileSync(file, "utf8").replace("</head>", `${bridge}</head>`) });
  });
  await page.goto(`http://view.test/${name}`);
  return page;
}

/** How many pixels the page is wider than its pane (0: neither the document nor the view's own scroller moves sideways). */
export const overflow = page => page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".pkm-view, .pkm-content")]
  .map(e => e.scrollWidth - e.clientWidth)));
