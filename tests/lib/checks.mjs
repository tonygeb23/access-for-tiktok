// Page-side probes shared by e2e.mjs and health.mjs. Every selector comes from
// the extension's own recipes.js (passed in as R), never from a second copy.
import { sleep } from './harness.mjs';

const J = (x) => JSON.stringify(x);

// The extension's view lives in a shadow root on #tta-host.
export const SHADOW = `const host = document.getElementById('tta-host'); const r = host && host.isConnected ? host.shadowRoot : null;`;

// What the extension holds, read from its own world.
export function extState(page) {
  return page.evalExt(`const d = globalThis.__TTA_DEBUG; if (!d) return null; const st = d.state;
    return { me: st.me, profile: st.profile, health: st.health, routeItems: st.routeItems,
      collections: [...st.collections.values()].map((c) => ({ name: c.name, count: c.order.length, ids: c.order.slice(0, 40) })),
      comments: [...st.comments.entries()].map(([k, m]) => ({ video: k, count: m.size })),
      seen: [...st.seen.entries()].map(([path, v]) => ({ path, ...v })),
      recipes: globalThis.TTA_RECIPES && globalThis.TTA_RECIPES.version, viewOpen: d.ui.open, view: d.ui.view };`);
}

// Items the extension holds, with the facts a test needs.
export function extItems(page, collection) {
  return page.evalExt(`const st = globalThis.__TTA_DEBUG.state; const out = [];
    for (const c of st.collections.values()) { if (${J(collection || null)} && c.name !== ${J(collection || null)}) continue;
      for (const id of c.order) { const it = c.items.get(id); out.push({ id, list: c.name, url: it.url, title: it.desc.slice(0, 80), likes: it.stats.likes, comments: it.stats.comments, captions: it.captions.length, playAddr: !!it.playAddr, isPhoto: it.isPhoto, author: it.author.uniqueId }); } }
    return out;`);
}

// Page fixes: the jump button, controls with no name, junk image descriptions.
export function pageFixState(page, R) {
  return page.evalMain(`
    const emptyRx = new RegExp(${J(R.emptyAlt || '^$')}, 'i');
    const meaningful = (t) => { t = (t || '').trim(); return !!t && !emptyRx.test(t); };
    // aria-hidden on a small wrapper hides a control; signed out, TikTok also puts
    // aria-hidden on its whole app behind the login dialog, which hides nothing for good.
    // (TikTok may use inert for the same). A big hidden container is a modal backdrop.
    const hiddenBy = (el) => { const ah = el.closest('[aria-hidden="true"], [inert]'); return !!ah && ah.querySelectorAll('a[href], button').length < 25; };
    const visible = (el) => el.getClientRects().length > 0 && !hiddenBy(el);
    // A description like "photo" on an image says nothing, but a tab whose visible
    // words are "Photo" is named: NVDA reads the words. So text only needs to be there.
    const named = (el) => meaningful(el.getAttribute('aria-label')) || !!el.getAttribute('aria-labelledby') || meaningful(el.getAttribute('title'))
      || !!(el.textContent || '').trim() || [...el.querySelectorAll('img, [role="img"]')].some((i) => meaningful(i.getAttribute('alt') ?? i.getAttribute('aria-label')));
    const jump = document.getElementById('tta-jump');
    const jumpBtn = jump && jump.shadowRoot && jump.shadowRoot.querySelector('button');
    const controls = [...document.querySelectorAll('button, [role="button"], a[href]')].filter((el) => !el.closest('#tta-jump, #tta-host') && visible(el));
    const unnamed = controls.filter((el) => !named(el));
    const junk = [...document.querySelectorAll('img[alt]')].filter((i) => { const a = i.getAttribute('alt').trim(); return a && emptyRx.test(a); });
    return { path: location.pathname, jumpFirst: document.body.firstElementChild === jump, jumpText: jumpBtn ? jumpBtn.textContent : null,
      controls: controls.length, labeled: document.querySelectorAll('[data-tta-label="1"]').length,
      unnamed: unnamed.length, unnamedSamples: unnamed.slice(0, 5).map((e) => e.outerHTML.replace(/\\s(class|style|src|d)="[^"]*"/g, '').slice(0, 220)),
      junkAlt: junk.length, junkSamples: junk.slice(0, 5).map((i) => i.alt), quieted: document.querySelectorAll('[data-tta-q]').length };`);
}

// The For You feed as the extension and TikTok see it.
export function feedState(page, R) {
  return page.evalMain(`
    const R = ${J({ feed: R.feed, feedBar: R.feedBar, cards: R.cards })};
    const first = (sels, root) => { for (const s of sels || []) { const n = (root || document).querySelector(s); if (n) return n; } return null; };
    const sc = first(R.feed.scroller);
    const feedSel = R.cards.filter((c) => c.feed).map((c) => c.selector).join(', ');
    const boxTop = sc ? sc.getBoundingClientRect().top : 0;
    const arts = [...document.querySelectorAll('[data-tta-feed]')];
    const info = arts.map((a, i) => {
      const v = a.querySelector('video');
      const cards = a.querySelectorAll(':scope > [data-tta-card]');
      const ours = cards[0];
      const otherHeadings = [...a.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')].filter((h) => !h.closest('[data-tta-card]'));
      return { i, id: a.getAttribute('data-tta-feed'), off: Math.round(a.getBoundingClientRect().top - boxTop),
        video: v ? { paused: v.paused, t: +v.currentTime.toFixed(2), muted: v.muted } : null,
        cards: cards.length, headingTags: ours ? [...ours.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((h) => h.tagName) : [],
        headingLink: !!(ours && ours.querySelector('h2 > a, h3 > a')), title: ours ? ((ours.querySelector('h2, h3') || {}).textContent || '').slice(0, 70) : null,
        otherHeadings: otherHeadings.length, otherHeadingSamples: otherHeadings.slice(0, 2).map((h) => h.tagName + ' ' + (h.textContent || '').slice(0, 40)) };
    });
    const top = info.find((x) => Math.abs(x.off) < 40) || null;
    const bar = first(R.feedBar.bar);
    const like = first(R.feedBar.likeCount, bar || document);
    return { path: location.pathname, scroller: !!sc, scrollerSel: R.feed.scroller.find((s) => document.querySelector(s)) || null, snap: sc ? getComputedStyle(sc).scrollSnapType : null,
      scrollTop: sc ? sc.scrollTop : null, articles: feedSel ? document.querySelectorAll(feedSel).length : 0, feed: info, top,
      bar: !!bar, like: like ? like.textContent.trim() : null, swipe: document.documentElement.getAttribute('data-tta-swipe'),
      dialogs: document.querySelectorAll('[role="dialog"]').length };`);
}

// Signed out, TikTok puts login and birthday dialogs over the feed. The test
// (only the test) takes them away so the feed can be driven.
export function removeDialogs(page) {
  return page.evalMain(`let n = 0; for (const d of document.querySelectorAll('[role="dialog"]')) { if (d.closest('#tta-host')) continue; d.remove(); n++; } return n;`);
}

// TikTok's own short form of a number, the way its like counter shows it.
export function compact(n) {
  if (n == null) return null;
  const f = (x, s) => { const v = Math.floor(x * 10) / 10; return (v % 1 === 0 ? String(v) : v.toFixed(1)) + s; };
  if (n < 1000) return String(n);
  if (n < 1e6) return f(n / 1e3, 'K');
  if (n < 1e9) return f(n / 1e6, 'M');
  return f(n / 1e9, 'B');
}

// One swipe the way NVDA does it: the browse cursor reaches the next (or
// previous) video's heading and Chrome scrolls it into view.
export async function swipe(page, R, { dir = 'next', block = 'nearest', timeout = 9000 } = {}) {
  let before = await feedState(page, R);
  if (!before.top && dir === 'next' && before.feed.length) {
    // Signed out, TikTok may put an empty photo post first: it has no video, so the
    // extension gives it no heading. NVDA's H goes to the first real video: do the same.
    const first = before.feed[0];
    await page.evalMain(`const a = document.querySelector('[data-tta-feed="${first.id}"]'); const m = a && a.querySelector(':scope > [data-tta-card]'); if (m) m.scrollIntoView({ block: ${J(block)} }); return !!m;`);
    for (let i = 0; i < 20; i++) {
      await sleep(400);
      before = await feedState(page, R);
      const t = before.top && before.feed.find((a) => a.id === before.top.id);
      if (t && t.video && !t.video.paused) break;
    }
  }
  if (!before.top) return { ok: false, why: 'no video is at the top of the feed', before };
  let idx = before.feed.findIndex((a) => a.id === before.top.id);
  let target = before.feed[dir === 'next' ? idx + 1 : idx - 1];
  if (!target && dir === 'next') {
    // TikTok draws the next video a moment after the current one settles.
    for (let i = 0; i < 20 && !target; i++) {
      await sleep(500);
      before = await feedState(page, R);
      idx = before.feed.findIndex((a) => a.id === (before.top && before.top.id));
      target = idx >= 0 ? before.feed[idx + 1] : null;
    }
  }
  if (!target) return { ok: false, why: `no ${dir} video with a heading to move to`, before };
  const moved = await page.evalMain(`const a = document.querySelector('[data-tta-feed="${target.id}"]'); const m = a && a.querySelector(':scope > [data-tta-card]'); if (!m) return false; m.scrollIntoView({ block: ${J(block)} }); return true;`);
  if (!moved) return { ok: false, why: 'the heading disappeared before it could be reached', before, target };
  let after = null;
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    await sleep(400);
    const s = await feedState(page, R).catch(() => null);
    if (!s) continue;
    after = s;
    const t = s.feed.find((a) => a.id === target.id);
    if (s.top && s.top.id === target.id && t && t.video && !t.video.paused && t.video.t > 0.15) return { ok: true, before, after: s, target, ms: Date.now() - t0 };
  }
  const t = after && after.feed.find((a) => a.id === target.id);
  const why = !after ? 'feed unreadable' : !after.top ? 'no video ended up at the top' : after.top.id !== target.id ? `the video at the top is ${after.top.id}, not ${target.id}` : !t.video ? 'the video has no player' : t.video.paused ? 'its video is paused' : 'its video did not start';
  return { ok: false, why, before, after, target };
}

// Who is LIVE right now: TikTok's own LIVE search, read from a TikTok page
// (signed out, read only). Busiest rooms first, so the chat moves.
export async function discoverLive(page, keyword = 'live') {
  return page.evalMain(`const r = await window.fetch('/api/search/live/full/?keyword=${encodeURIComponent(keyword)}&offset=0&count=20&aid=1988', { credentials: 'include' });
    const j = await r.json().catch(() => ({}));
    return (j.data || []).map((d) => { try { const x = JSON.parse(d.live_info.raw_data); return { handle: x.owner && (x.owner.display_id || x.owner.unique_id), users: x.user_count || 0, status: x.status }; } catch (_) { return null; } })
      .filter((x) => x && x.handle && x.status === 2).sort((a, b) => b.users - a.users);`);
}

// Everything the extension has announced through #tta-live on this page.
export function liveLog(page) {
  return page.evalMain(`return window.__ttaLiveLog || [];`);
}

// ---------- TikTok's robot check ----------
// After many page loads TikTok may show signed-out visitors its robot check
// (a slider puzzle) instead of the page. The tests only notice it and say so:
// they never click, drag, type into or close it. Checks on a page where it
// showed are not counted as failures (SKIP in e2e.mjs, WARN in health.mjs).
export const ROBOT_REASON = 'TikTok showed its robot check';
// The watcher looks every 2 s: a failure up to this long before a sighting may
// already have been the robot check's doing. Earlier failures still count.
export const ROBOT_GRACE_MS = 6000;
const ROBOT_SELECTORS = ['#captcha_slide_button', '#captcha_refresh_button', '#captcha_close_button', '#captcha_feedback_button',
  '#captcha-verify-container-main-page', '#captcha_container', '.captcha-verify-container', '.captcha_verify_container',
  '[id*="captcha" i]', '[class*="captcha" i]', 'iframe[src*="captcha" i]', 'iframe[src*="verifycenter" i]'];
const ROBOT_PROBE = `(() => {
  const sels = ${J(ROBOT_SELECTORS)}, hits = [];
  for (const s of sels) {
    let n = null; try { n = [...document.querySelectorAll(s)].find((x) => { const b = x.getBoundingClientRect(); return b.width > 0 && b.height > 0; }); } catch (_) {}
    if (n) { const name = n.id ? '#' + n.id : s; if (!hits.includes(name)) hits.push(name); }
    if (hits.length >= 3) break;
  }
  const verifyPage = /captcha|verifycenter/i.test(location.host + location.pathname) || location.pathname.toLowerCase().split('/').includes('verify');
  return hits.length || verifyPage ? { href: location.href, what: hits.join(', ') || 'a verify page (' + location.pathname + ')' } : null;
})()`;

// Is TikTok's robot check on the page right now? null, or { href, what }.
// Reads the page only (no user gesture, nothing changed).
let robotProbeBroken = false;
export async function robotCheck(page) {
  const r = await page.S('Runtime.evaluate', { expression: ROBOT_PROBE, returnByValue: true }, 8000).catch(() => null);
  if (r && r.exceptionDetails && !robotProbeBroken) { robotProbeBroken = true; console.log(`(test) the robot check probe itself failed: ${(r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text}`); }
  return (r && !r.exceptionDetails && r.result && r.result.value) || null;
}

// Watches for the robot check during a whole run: looks every few seconds and
// whenever a test calls look(). Sightings are kept per page load (page.url).
export function watchRobot(page, { every = 2000 } = {}) {
  const seen = new Map(); // page.url -> { what, href, at }
  const note = (url, r) => {
    if (!url || !r || seen.has(url)) return;
    seen.set(url, { what: r.what, href: r.href, at: Date.now() });
    console.log(`(test) ${ROBOT_REASON} on ${String(r.href).replace('https://www.tiktok.com', '')}: ${r.what}. Checks on this page are not counted as failures; the test never touches it.`);
  };
  const look = async () => { const url = page.url; const r = await robotCheck(page); note(url, r); return r; };
  let busy = false;
  const timer = setInterval(async () => { if (busy) return; busy = true; try { await look(); } catch (_) {} finally { busy = false; } }, every);
  timer.unref();
  return {
    look,
    stop() { clearInterval(timer); },
    // The sighting for a page load (default: the page the test is on now), or null.
    on(url = page.url) { return (url && seen.get(url)) || null; },
    pages() { return [...seen.entries()].map(([url, s]) => ({ url, ...s })); },
  };
}

// ---------- focus, for the checks that test where focus goes ----------
// Records every focus move on the page, the moves inside the view's shadow
// root (the page never hears those), what TikTok adds to or takes off the
// page, and when TikTok's #app turns inert, so a focus failure can say what
// happened. Reads only: nothing is focused or changed.
export function traceFocus(page) {
  return page.evalMain(`
    if (!window.__ttaFocusTrace) {
      const tr = window.__ttaFocusTrace = [];
      const words = (n) => ((n.getAttribute('aria-label') || n.getAttribute('data-e2e') || n.textContent || '').trim().split(String.fromCharCode(10))[0].slice(0, 24));
      const topOf = (n) => { let x = n; for (let i = 0; x && i < 400; i++) { if (x.parentNode === document.body) return x; x = x.parentNode || x.host || null; } return null; };
      const name = (n) => n.tagName + (n.id ? '#' + n.id : '') + (n.getAttribute('role') ? '[' + n.getAttribute('role') + ']' : '');
      const d = (n) => { if (!n || n === window || n === document) return null; if (n === document.body) return 'body'; if (n.nodeType !== 1) return n.nodeName;
        const root = n.getRootNode(); if (root && root.host && root.host.id === 'tta-host') return 'view: ' + name(n) + ' "' + words(n) + '"';
        const top = topOf(n); return name(n) + ' "' + words(n) + '"' + (top && top !== n ? ' in ' + name(top) + (top.inert ? ' (inert)' : '') : ''); };
      const add = (x) => { if (tr.length < 300) tr.push({ t: Math.round(performance.now()), ...x }); };
      for (const type of ['focusin', 'focusout']) window.addEventListener(type, (e) => add({ type, el: d(e.composedPath()[0]), other: d(e.relatedTarget) }), true);
      // A move from one part of the view to another stays inside its shadow root.
      const watched = new WeakSet();
      const watchView = (host) => { const sr = host && host.shadowRoot; if (!sr || watched.has(sr)) return; watched.add(sr);
        sr.addEventListener('focusin', (e) => { if (e.relatedTarget && e.relatedTarget.getRootNode() === sr) add({ type: 'focus moved within', el: d(e.target), other: d(e.relatedTarget) }); }, true); };
      watchView(document.getElementById('tta-host'));
      new MutationObserver((ms) => { for (const m of ms) {
        for (const n of m.addedNodes) { if (n.nodeType !== 1) continue; if (n.id === 'tta-host') { watchView(n); add({ type: 'view put on the page' }); }
          else if (n.id !== 'tta-jump') add({ type: 'TikTok added', el: name(n) + (n.querySelector('button, input, a[href], [tabindex]') ? ' with controls' : '') + (n.querySelector('[role="dialog"]') || n.getAttribute('role') === 'dialog' ? ', a dialog' : '') }); }
        for (const n of m.removedNodes) { if (n.nodeType !== 1 || n.id === 'tta-jump') continue; add({ type: n.id === 'tta-host' ? 'view taken off the page' : 'TikTok took off', el: n.id === 'tta-host' ? null : name(n) }); }
      } }).observe(document.body, { childList: true });
      const app = document.getElementById('app');
      if (app) new MutationObserver(() => { const on = app.inert; if (on !== tr.appInert) { tr.appInert = on; add({ type: '#app inert ' + (on ? 'on' : 'off') }); } }).observe(app, { attributes: true, attributeFilter: ['inert'] });
      tr.appInert = !!(app && app.inert);
    }
    window.__ttaFocusTrace.length = 0;
    return Math.round(performance.now());`);
}
export function focusTrace(page) {
  return page.evalMain(`return (window.__ttaFocusTrace || []).slice();`).catch(() => []);
}
// A short line for a report: each move with its time after t0 (ms).
export function sayTrace(trace, t0) {
  return trace.slice(0, 24).map((x) => `${x.t - t0} ms ${x.type}${x.el ? ' ' + x.el : ''}${x.other ? ' (other: ' + x.other + ')' : ''}`).join('; ') || 'no focus moves';
}
// Did focus go to TikTok's page (outside the view) after t0?
export function tiktokTookFocus(trace, t0 = 0) {
  return trace.find((x) => x.t >= t0 && x.type === 'focusin' && x.el && x.el !== 'body' && !x.el.startsWith('view: ')) || null;
}

// Signed out, TikTok opens its sign-in window by itself: it traps focus
// (FocusLock) and makes TikTok's #app inert. A signed-in visitor never has it.
// The test, only the test, takes both away before a focus check, the way the
// earlier smoke test did. Never while the view is open: #app is inert then
// because of the view.
export function clearSignIn(page, R) {
  const sels = [...new Set([].concat((R.actions && R.actions.loginPrompt) || [], (R.live && R.live.loginPrompt) || []))];
  return page.evalMain(`const host = document.getElementById('tta-host'); if (host && host.isConnected) return { removed: 0, appInert: false, viewOpen: true };
    let removed = 0;
    for (const d of document.querySelectorAll('[role="dialog"]')) { if (d.closest('#tta-host')) continue; d.remove(); removed++; }
    for (const s of ${J(sels)}) for (const n of document.querySelectorAll(s)) { if (!n.isConnected || n.closest('#tta-host')) continue; n.remove(); removed++; }
    const app = document.getElementById('app'); const appInert = !!(app && app.inert); if (appInert) app.inert = false;
    return { removed, appInert, viewOpen: false };`);
}

// TikTok's sign-in window (signed out it opens by itself) and what it does to
// the page: it makes TikTok's #app inert and traps focus (FocusLock). Read only.
export function signInState(page, R) {
  const sels = [...new Set([].concat((R.actions && R.actions.loginPrompt) || [], (R.live && R.live.loginPrompt) || []))];
  return page.evalMain(`const sels = ${J(sels)}; const shown = (n) => n.getClientRects().length > 0;
    const app = document.getElementById('app'); const a = document.activeElement;
    return { signIn: sels.some((s) => [...document.querySelectorAll(s)].some(shown)),
      dialogs: [...document.querySelectorAll('[role="dialog"]')].filter((d) => !d.closest('#tta-host') && shown(d)).length,
      appInert: !!(app && app.inert), active: a ? a.tagName + (a.id ? '#' + a.id : '') : null };`).catch(() => null);
}

// TikTok's FocusLock (the focus trap of its own windows) reports in the console
// when it fights over focus. Kept per page, with the time.
export function watchFocusLock(browser, page) {
  const seen = [];
  browser.on((m) => {
    if (m.sessionId !== page.sessionId || m.method !== 'Runtime.consoleAPICalled') return;
    const text = ((m.params && m.params.args) || []).map((a) => a.value ?? a.description ?? '').join(' ');
    if (/FocusLock/i.test(text)) seen.push({ at: Date.now(), url: page.url, text: text.split('\n')[0].slice(0, 100) });
  });
  return seen;
}
