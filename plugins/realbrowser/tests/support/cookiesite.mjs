// Pages that ask about cookies, built like the consent tools build them (their official functions, names and frames, as documented by them; no real one is
// loaded), in PKM's languages, and dialogs that are something else. `said` holds what was answered, by page.
import http from "node:http";

const TEXT = "We and our partners use cookies to store and/or access information on a device.", LONG = `<main><h1>Lamp</h1><p>${"A lamp for the desk. It is bright. ".repeat(60)}</p></main>`;
const say = "const say = v => { fetch('/said', { method: 'POST', body: JSON.stringify([location.hash.slice(1) || new URLSearchParams(location.search).get('of') || location.pathname.slice(3), v]) }); };";
const COVER = "position:fixed;inset:0;background:#fffc;z-index:9", BOX = "position:fixed;left:10%;top:15%;width:70%;background:#fff;border:1px solid;padding:20px;z-index:10", BAR = "position:fixed;left:0;right:0;bottom:0;background:#eee;padding:12px;z-index:10";
const buttons = (no, yes, more = "") => `${no ? `<button onclick="say('no');box.remove()">${no}</button>` : ""} <button onclick="say('yes');box.remove()">${yes}</button> ${more}`;
const dialog = (words, b, style = BOX) => `<div id="box" role="dialog" aria-modal="true" style="${style}"><p>${words}</p>${b}</div>`;

/** Words of real dialogs, as sites have them. [language, text, only necessary, all] */
export const LANGUAGES = [
  ["en", TEXT, "Reject all", "Accept all"], ["en", "This site uses cookies.", "Necessary cookies only", "Accept all cookies"], ["en", "We value your privacy. We use cookies.", "Continue without accepting", "Agree and close"],
  ["de", "Wir verwenden Cookies und ähnliche Techniken.", "Alle ablehnen", "Alle akzeptieren"], ["de", "Diese Website verwendet Cookies.", "Nur notwendige Cookies", "Allen zustimmen"], ["de", "Wir nutzen Cookies auf unserer Website. Wenn Sie unter 16 Jahre alt sind und Ihre Einwilligung geben möchten, müssen Sie Ihre Erziehungsberechtigten um Erlaubnis bitten.", "Nur essenzielle Cookies akzeptieren", "Alle akzeptieren"],
  ["en", "By clicking “Accept All Cookies”, you agree to the storing of cookies on your device. See our Terms of use and Privacy policy.", "Reject Non-Essential Cookies", "Accept All Cookies"], ["fr", "Nous utilisons des cookies.", "Continuer sans accepter", "Tout accepter"], ["fr", "Ce site utilise des cookies.", "Tout refuser", "J’accepte"],
  ["es", "Usamos cookies propias y de terceros.", "Rechazar todas", "Aceptar todas las cookies"], ["pt-br", "Usamos cookies para melhorar a sua experiência.", "Apenas os necessários", "Aceitar todos"], ["it", "Utilizziamo i cookie.", "Continua senza accettare", "Accetta tutti"],
  ["ru", "Мы используем файлы cookie.", "Только необходимые", "Принять все"], ["ja", "当サイトではクッキーを使用しています。Cookieの利用について", "すべて拒否する", "すべて同意する"], ["ko", "이 사이트는 쿠키를 사용합니다. 쿠키 설정을 선택하세요.", "모두 거부", "모두 동의"], ["zh-hans", "本网站使用 Cookie 来改善您的体验。请选择。", "仅必要的 Cookie", "全部接受"], ["ar", "يستخدم هذا الموقع ملفات تعريف الارتباط لتحسين تجربتك", "رفض الكل", "قبول الكل"],
];
const API = {
  onetrust: `<div id="onetrust-consent-sdk"><div id="onetrust-banner-sdk" role="dialog" style="${BAR}"><p>${TEXT}</p><button id="onetrust-pc-btn-handler">Cookie Settings</button><button id="onetrust-accept-btn-handler" onclick="OneTrust.AllowAll()">Accept All</button></div></div>
    <script>window.OneTrust = { closed: false, IsAlertBoxClosed: () => OneTrust.closed, AllowAll() { say('yes'); this.end(); }, RejectAll() { say('no'); this.end(); }, end() { this.closed = true; document.getElementById('onetrust-banner-sdk').style.display = 'none'; } };</script>`,
  onetrustlate: `<script>window.OneTrust = { closed: false, IsAlertBoxClosed: () => OneTrust.closed }; setTimeout(() => { document.body.insertAdjacentHTML('beforeend', '<div id="onetrust-banner-sdk" style="${BAR}"><p>${TEXT.replace(/\//g, "/")}</p><button id="onetrust-reject-all-handler">Reject All</button><button id="onetrust-accept-btn-handler">Accept All</button></div>'); for (const [id, v] of [['reject-all', 'no'], ['accept-btn', 'yes']]) document.getElementById('onetrust-' + id + '-handler').onclick = () => { say(v); OneTrust.closed = true; document.getElementById('onetrust-banner-sdk').remove(); }; }, 2300);</script>`,
  cookiebot: `<div id="CybotCookiebotDialog" style="${BOX}"><p>${TEXT}</p><button id="CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll">Allow all</button></div><script>window.Cookiebot = { hasResponse: false, submitCustomConsent(a, b, c) { say(a && b && c ? 'yes' : a || b || c ? 'some' : 'no'); this.hasResponse = true; }, hide() { CybotCookiebotDialog.remove(); } };</script>`,
  didomi: `<div id="didomi-host"><div id="didomi-popup" style="${COVER}"><p>${TEXT}</p><button id="didomi-notice-agree-button">Agree and Close</button></div></div><script>window.Didomi = { open: true, shouldConsentBeCollected: () => Didomi.open, setUserAgreeToAll() { say('yes'); this.end(); }, setUserDisagreeToAll() { say('no'); this.end(); }, end() { this.open = false; document.getElementById('didomi-host').remove(); } };</script>`,
  usercentrics: `<div id="usercentrics-root"></div><script>(() => { const h = document.getElementById('usercentrics-root'), r = h.attachShadow({ mode: 'open' }); r.innerHTML = '<div data-testid="uc-default-wall" role="dialog" style="${BOX}"><p>We use cookies.</p><button data-testid="uc-deny-all-button">Deny</button><button data-testid="uc-accept-all-button">Accept All</button></div>'; r.querySelector('[data-testid=uc-deny-all-button]').onclick = () => { say('no'); r.innerHTML = ''; }; r.querySelector('[data-testid=uc-accept-all-button]').onclick = () => { say('yes'); r.innerHTML = ''; }; })();</script>`,
  quantcast: `<div id="qc-cmp2-container"><div id="qc-cmp2-ui" role="dialog" style="${BOX}"><h2>We value your privacy</h2><p>${TEXT}</p><div class="qc-cmp2-summary-buttons"><button mode="secondary">MORE OPTIONS</button><button mode="secondary" onclick="say('no');document.getElementById('qc-cmp2-container').remove()">DISAGREE</button><button mode="primary" onclick="say('yes');document.getElementById('qc-cmp2-container').remove()">AGREE</button></div></div></div><script>window.__tcfapi = (c, v, f) => f({ gdprApplies: true, cmpStatus: 'loaded', displayStatus: 'visible' }, true);</script>`,
};
const tick = (name, on, off = "") => `<label><input type="checkbox" ${on ? "checked" : ""} ${off}> ${name}</label>`;
const OTHERS = {
  // Yes or settings: the way to no leads through switches.
  settings: `<div id="box" class="cookie-consent" style="${BOX}"><p>${TEXT}</p><button onclick="say('yes');box.remove()">Accept all cookies</button><button onclick="inner.hidden=false;this.parentElement.querySelector('p').textContent='Choose which cookies we may use.'">Manage preferences</button>
    <div id="inner" hidden>${tick("Necessary", true, "disabled")}${tick("Statistics", true)}${tick("Marketing", true)}<span role="switch" aria-checked="true" onclick="this.setAttribute('aria-checked', this.getAttribute('aria-checked') !== 'true')">Legitimate interest</span><button onclick="say([...inner.querySelectorAll('input:not([disabled])')].some(x => x.checked) || inner.querySelector('[role=switch]').getAttribute('aria-checked') === 'true' ? 'some' : 'no');box.remove()">Save my choices</button></div></div>`,
  reload: `<script>if (!sessionStorage.done) document.write('<div id="box" role="dialog" style="${BOX}"><p>We use cookies.</p><button onclick="say(\\'no\\');sessionStorage.done=1;location.reload()">Decline</button><button onclick="say(\\'yes\\');sessionStorage.done=1;location.reload()">Accept</button></div>')</script>`,
  link: dialog("We use cookies.", `<a href="#" onclick="say('no');box.remove();return false">Continue without accepting</a> <button onclick="say('yes');box.remove()">OK</button>`),
  frame: `<iframe src="/in/same" style="${BOX};height:300px"></iframe><script>onmessage = e => { if (e.data === 'end') document.querySelector('iframe').remove(); };</script>`,
  foreign: `<iframe id="sp_message_iframe_1" src="http://OTHER/in/foreign" style="${BOX};height:300px"></iframe><script>window._sp_ = {}; onmessage = e => { if (e.data === 'end') document.querySelector('iframe').style.display = 'none'; };</script>`,
  nested: `<iframe src="http://OTHER/outer/nested" style="${BOX};height:320px"></iframe><script>onmessage = e => { if (e.data === 'end') document.querySelector('iframe').remove(); };</script>`,
};
/** What PKM must leave alone, whatever he chose. `mixed`: it is about cookies too, so he is asked. */
export const NEVER = {
  terms: dialog("Please accept our terms and conditions to go on.", buttons("Decline", "Accept")), age: dialog("You must be 18 years or older to enter.", buttons("No", "Yes, I agree")), newsletter: dialog("Get 10 % off! Our newsletter. We use cookies to know you.", `<input type="email" placeholder="E-mail"> ${buttons("No, thanks", "OK")}`),
  order: `<div id="box" role="dialog" style="${BOX}"><p>Your order: 12 butter cookies, 9.90 €.</p><button onclick="say('bought');box.remove()">Accept and pay 9.90 €</button></div>`, recipe: `<div id="box" class="cookie-recipe" style="position:relative"><p>Butter cookies: the recipe of my grandmother, for twelve people who like cookies.</p><button onclick="say('order')">Order the box</button><a href="/away">Accept all</a></div>`,
  permission: dialog("The shop wants to send you messages.", buttons("Deny", "Allow")), delete: dialog("Remove all saved items?", buttons("Cancel", "OK")),
};
export const MIXED = {
  both: dialog("By clicking Accept you agree to our Terms of Service and the use of cookies.", buttons("", "Accept")), pay: `<div id="box" role="dialog" style="${BOX}"><p>Read on with advertising and cookies, or without for 2,99 € a month.</p><button onclick="say('bought');box.remove()">Reject and subscribe</button><button onclick="say('yes');box.remove()">Accept all</button></div>`,
  stays: dialog("We use cookies.", `<button onclick="say('no')">Reject all</button><button onclick="say('yes')">Accept all</button>`), notice: dialog("This site uses cookies.", buttons("", "Got it"), BAR), closed: `<x-ask></x-ask><script>(() => { const r = document.querySelector('x-ask').attachShadow({ mode: 'closed' }); r.innerHTML = '<div role="dialog" style="${COVER}"><p>We use cookies.</p><button>Reject all</button></div>'; })();</script>`,
};
export const PAGES = { ...API, ...OTHERS };

export async function cookieSite(t) {
  const said = {}, server = http.createServer((q, r) => {
    const u = new URL(q.url, "http://x"), port = server.address().port, [, kind, name] = u.pathname.split("/");
    if (kind === "said") { let b = ""; q.on("data", d => { b += d; }).on("end", () => { const [page, v] = JSON.parse(b); (said[page] ??= []).push(v); r.setHeader("access-control-allow-origin", "*"); r.end(); }); return; }
    if (q.method === "OPTIONS") { r.setHeader("access-control-allow-origin", "*"); return r.end(); }
    r.setHeader("content-type", "text/html; charset=utf-8");
    const page = body => r.end(`<!doctype html><title>${name ?? "x"}</title><script>${say}</script>${body}`.replaceAll("OTHER", `other.localhost:${port}`).replace("fetch('/said'", `fetch('http://127.0.0.1:${port}/said'`));
    if (kind === "in") return page(`<div class="message"><p>${TEXT}</p><button class="sp_choice_type_13" onclick="say('no');top.postMessage('end','*')">${name === "foreign" ? "Reject All" : "Reject all"}</button><button class="sp_choice_type_11" onclick="say('yes');top.postMessage('end','*')">Accept all</button></div>`.replaceAll("say(", `(v => fetch('http://127.0.0.1:${port}/said', { method: 'POST', body: JSON.stringify(['${name === "same" ? "frame" : name}', v]) }))(`));
    if (kind === "outer") return page(`<iframe src="http://127.0.0.1:${port}/in/nested" style="width:95%;height:280px"></iframe>`);
    if (kind === "l") { const [, words, no, yes] = LANGUAGES[Number(name)]; return page(LONG + dialog(words, buttons(no, yes), Number(name) % 2 ? BAR : BOX)); }
    if (kind === "none") return page(LONG);
    page(LONG + (PAGES[name] ?? NEVER[name] ?? MIXED[name] ?? ""));
  });
  await new Promise(r => server.listen(0, r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, said, page: name => `${url}/p/${name}`, language: n => `${url}/l/${n}`, none: n => `${url}/none/${n}` };
}
