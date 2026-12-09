// Access for TikTok: end-to-end test of the real extension.
//
// Runs the extension in a separate, headless, muted, SILENT Chrome (or Brave, or
// Firefox with --browser) with its own
// throwaway profile, signed out of TikTok (public pages only). Every check is
// an assertion with a name, PASS / FAIL / SKIP and details; a summary table is
// printed at the end and the exit code is 1 if anything FAILed.
//
// Usage:
//   node tests/e2e.mjs                      all checks; LIVE checks SKIP
//   node tests/e2e.mjs --live=<handle>      also test the LIVE chat reader on tiktok.com/@<handle>/live
//   node tests/e2e.mjs --live=auto          find a busy LIVE room through TikTok's LIVE search
//   options: --browser=chrome|brave|firefox (default chrome),
//            --handle=<profile> (default tiktok), --search=<term> (default cooking),
//            --only=profile,view,goto,foryou,search,video,healthwarn,live (run just those sections)
// Takes about 3 minutes (4 with LIVE). Signed out, TikTok hides profile grids,
// comments and video search: those checks SKIP with TikTok's reply as the reason,
// and FAIL only if TikTok did send data that the extension then lost.
//
// Never speaks: see tests/lib/harness.mjs (speech recorders + data-tta-silent).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchBrowser, sameKeys, Report, parseArgs, loadRecipes, sleep, watchdog, extPath } from './lib/harness.mjs';
import { SHADOW, extState, extItems, pageFixState, feedState, removeDialogs, compact, swipe, discoverLive, liveLog,
  ROBOT_REASON, ROBOT_GRACE_MS, watchRobot, traceFocus, focusTrace, sayTrace, signInState, watchFocusLock, tiktokTookFocus, clearSignIn } from './lib/checks.mjs';

const J = (x) => JSON.stringify(x);
const args = parseArgs();
const handle = String(args.handle || args._[0] || 'tiktok').replace(/^@/, '');
const liveArg = args.live === true ? 'auto' : args.live ? String(args.live).replace(/^@/, '') : null;
const term = String(args.search || 'cooking');
const R = loadRecipes();
const manifest = JSON.parse(readFileSync(join(extPath, 'manifest.json'), 'utf8'));
const rep = new Report('Access for TikTok end-to-end');
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cardSel = (rx) => R.cards.filter((c) => rx.test(c.selector)).map((c) => c.selector);
let browser, page, sw;

watchdog(25 * 60 * 1000, () => browser && browser.close());

// ---------- TikTok's robot check (any page) ----------
// After many loads TikTok may put its robot check (a slider puzzle) over a
// page. The test only notices it (watchRobot in lib/checks.mjs) and never
// touches it. A check that fails on a page where it showed is a SKIP with the
// reason: TikTok kept the page from the test, so it says nothing about the
// extension. The whole-run checks at the end are not page checks: they count.
let robot = null, focusLock = [], robotScope = true;
const addRow = rep.add.bind(rep);
const robotDetails = (r, details) => `${ROBOT_REASON} (${r.what}); the check saw: ${typeof details === 'string' ? details : J(details)}`;
rep.add = (name, status, details = '', extra = {}) => {
  const url = robotScope && page ? page.url : null;
  const r = status === 'FAIL' && robot && url ? robot.on(url) : null;
  if (r) return addRow(name, 'SKIP', robotDetails(r, details), { url, ...extra });
  return addRow(name, status, details, url ? { url, ...extra } : extra);
};
// A FAIL that came just before the robot check was noticed on the same page is a SKIP too.
function settleRobot() {
  if (!robot) return;
  for (const row of rep.rows) {
    const r = row.status === 'FAIL' && row.url ? robot.on(row.url) : null;
    if (!r || row.at < r.at - ROBOT_GRACE_MS) continue;
    row.status = 'SKIP'; row.details = robotDetails(r, row.details);
    console.log(`SKIP  ${row.name}  |  (was FAIL) ${row.details}`);
  }
  for (const p of robot.pages()) {
    const n = rep.rows.filter((x) => x.url === p.url && x.status === 'SKIP' && x.details.startsWith(ROBOT_REASON)).length;
    rep.warn(ROBOT_REASON, `on ${p.href.replace('https://www.tiktok.com', '')}: ${p.what}; ${n} check(s) there skipped. The test never touches it; run again later.`);
  }
}

// Where focus went, for a failed focus check: TikTok's sign-in window, its
// FocusLock messages and every focus move since t0 (lib/checks.mjs).
async function focusStory(t0, lockFrom, before) {
  const trace = await focusTrace(page);
  const now = await signInState(page, R);
  const lock = focusLock.slice(lockFrom);
  return `TikTok's sign-in window before: ${J(before)}, now: ${J(now)}; FocusLock messages: ${lock.length}; focus moves: ${sayTrace(trace, t0)}`;
}

// ---------- page fixes (any page) ----------
async function pageFixChecks(label, { jump = true } = {}) {
  if (robot) await robot.look();
  let s = await pageFixState(page, R);
  // The extension repairs the page 0.6 s after TikTok changes it: allow a few rounds.
  for (let i = 0; i < 4 && (s.unnamed || s.junkAlt || (jump && !s.jumpFirst)); i++) { await sleep(1500); s = await pageFixState(page, R); }
  if (jump) rep.ok(`${label}: the jump button is the first thing on the page`, s.jumpFirst && /open the accessible view \(Alt\+Shift\+V\)/.test(s.jumpText || ''), s.jumpText || 'no jump button');
  rep.ok(`${label}: no unnamed buttons or links left`, s.unnamed === 0,
    s.unnamed ? `${s.unnamed} of ${s.controls} have no name: ${s.unnamedSamples.join(' || ')}` : `${s.controls} visible controls, ${s.labeled} named by the extension`);
  rep.ok(`${label}: junk image descriptions gone`, s.junkAlt === 0, s.junkAlt ? `still there: ${s.junkSamples.join(', ')}` : `${s.quieted} images and icons quieted`);
}

// Cards of one kind on the page, and how many have the extension's heading.
function cardHeadings(selectors, level) {
  return page.evalMain(`
    const sels = ${J(selectors)}, idFrom = ${J(R.cardIdFrom)};
    const idOf = (card) => { for (const s of idFrom) { const n = card.matches(s) ? card : card.querySelector(s); if (!n) continue; const m = (n.getAttribute('href') || n.id || '').match(/(\\d{15,})/); if (m) return m[1]; } return null; };
    const cards = sels.length ? [...document.querySelectorAll(sels.join(', '))] : [];
    const withId = cards.filter(idOf);
    const tag = 'H' + (${level} <= 2 ? 2 : 3);
    const good = withId.filter((c) => { const m = c.querySelector(':scope > [data-tta-card]'); const h = m && m.firstElementChild; return h && h.tagName === tag && h.querySelector('a[href]') && h.textContent.trim(); });
    return { cards: cards.length, withId: withId.length, good: good.length, sample: good.slice(0, 2).map((c) => c.querySelector(':scope > [data-tta-card]').innerText.split(String.fromCharCode(10)).filter(Boolean).slice(0, 2).join(' / ').slice(0, 120)) };`);
}

// ---------- 1. loading ----------
async function sectionLoad() {
  browser = await launchBrowser(args.browser);
  const ff = browser.name === 'Firefox';
  console.log(`${browser.name}: ${browser.version}, headless, muted, throwaway profile ${browser.prof}`);
  const how = ff ? 'a temporary add-on, test copy' : 'Extensions.loadUnpacked';
  const id = await browser.loadExtension().catch((e) => { rep.add(`extension loads (${how})`, 'FAIL', e.message); return null; });
  if (!id) throw new Error('the extension did not load');
  rep.ok(`extension loads (${how})`, true, `id ${id}, Access for TikTok ${manifest.version}, recipes ${R.version}`);
  sw = await browser.attachServiceWorker();
  rep.ok(`extension: its ${ff ? 'background page' : 'service worker'} is running`, !!sw, sw ? sw.url : 'no background appeared');
  if (sw) {
    console.log(`(test only) daily update check kept off during the run: ${sw.feedBlocked}`);
    const cmds = await sw.eval('return await chrome.commands.getAll();');
    const got = Object.fromEntries(cmds.map((c) => [c.name, c.shortcut]));
    const want = { 'toggle-view': 'Alt+Shift+V', 'go-menu': 'Alt+Shift+G', 'live-read': 'Alt+Shift+L' };
    const bad = Object.entries(want).filter(([k, v]) => !sameKeys(got[k], v));
    rep.ok(`extension: hotkeys registered with ${browser.name}`, !bad.length, Object.entries(want).map(([k]) => `${k}=${got[k] || 'none'}`).join(', '));
  }
  page = await browser.newPage();
  await page.enableNetwork();
}

// ---------- 2. a public profile ----------
async function sectionProfile() {
  await page.go(`https://www.tiktok.com/@${handle}`, { settle: 2000 });
  const running = await page.waitFor(async () => (await page.evalExt('return !!globalThis.__TTA_DEBUG;', { wait: 3000 })) && (await page.evalMain('return window.__ttaHookInstalled === true;')), { timeout: 20000 });
  rep.ok('profile page: content script and page hook are running', !!running, running ? 'content.js state readable, hook.js installed in the page' : 'one of them is missing');
  const st = await page.waitFor(async () => { const s = await extState(page); return s && s.profile && s.collections.some((c) => c.count) ? s : null; }, { timeout: 25000 }) || await extState(page);
  const p = st && st.profile;
  rep.ok(`profile page: @${handle}'s profile read from TikTok's data`, !!p && p.uniqueId === handle && Number.isFinite(p.followers),
    p ? `${p.nickname}, @${p.uniqueId}: ${p.followers} followers, ${p.likes} likes, ${p.videos} videos` : 'no profile captured');
  const cols = (st ? st.collections : []).filter((c) => c.count);
  rep.ok('profile page: videos captured from TikTok\'s replies', cols.length > 0, cols.map((c) => `${c.name}: ${c.count}`).join(', ') || 'none');
  const grid = await cardHeadings(cardSel(/user-post-item/), 3);
  if (grid.cards) rep.ok('profile page: each of the profile\'s videos has a heading with a link', grid.good === grid.withId && grid.withId > 0, `${grid.good} of ${grid.withId}: ${grid.sample.join(' | ')}`);
  else {
    const own = page.apiReplies('/api/post/item_list').map((r) => `${r.status}/${r.bytes} bytes`);
    rep.skip('profile page: each of the profile\'s videos has a heading with a link', `TikTok shows signed-out visitors no video grid (no user-post-item; /api/post/item_list replies: ${own.join(', ') || 'none'})`);
  }
  const title = await page.evalMain(`const t = document.querySelector(${J(R.headings.find((h) => /user-title/.test(h.selector)).selector)}); return t ? { tag: t.tagName, role: t.getAttribute('role'), level: t.getAttribute('aria-level'), text: t.textContent.trim() } : null;`);
  rep.ok('profile page: the profile name is a level 1 heading', !!title && (title.tag === 'H1' || (title.role === 'heading' && title.level === '1')), title ? `${title.tag} role=${title.role} level=${title.level}: ${title.text}` : 'no user-title on the page');
  await pageFixChecks('profile page');
}

// With --only, a section may start on about:blank: put it on the profile page first.
async function ensureTikTok() {
  const h = await page.href();
  if (!h || !/^https:\/\/www\.tiktok\.com\//.test(h)) { await page.go(`https://www.tiktok.com/@${handle}`, { settle: 2000 }); await page.waitFor(async () => { const s = await extState(page); return s && s.routeItems > 0; }, { timeout: 25000 }); }
}

// ---------- 3. the accessible view, opened and closed with keys ----------
async function sectionView() {
  await ensureTikTok();
  const focused = await page.evalMain(`const a = [...document.querySelectorAll('a[href]')].find((x) => x.getClientRects().length && !x.closest('#tta-jump, [role="dialog"], [aria-hidden="true"]'));
    if (!a) return null; a.setAttribute('data-tta-test-focus', '1'); a.focus(); return document.activeElement === a ? (a.getAttribute('aria-label') || a.textContent.trim()).slice(0, 60) : null;`);
  // Signed out, TikTok's sign-in window can take focus at any moment: put it back on the link just before the key.
  await page.evalMain(`const a = document.querySelector('[data-tta-test-focus]'); if (a && document.activeElement !== a) a.focus(); return true;`).catch(() => {});
  await page.altShift('V');
  // Where the view will send focus back to: the link, unless TikTok's own window had taken it.
  const cameFrom = await page.waitExt(`const d = globalThis.__TTA_DEBUG; const f = d && d.ui.open ? d.ui.lastFocus : null;
    return d && d.ui.open ? { link: !!(f && f.hasAttribute && f.hasAttribute('data-tta-test-focus')), what: f ? f.tagName + ' ' + (f.getAttribute('aria-label') || f.textContent || '').trim().slice(0, 40) : 'nothing' } : null;`, { timeout: 6000, interval: 200 }).catch(() => null);
  const v = await page.waitMain(`${SHADOW} if (!r) return null; const d = r.querySelector('[role="dialog"]'); const ae = r.activeElement; if (!ae) return null;
    return { modal: d && d.getAttribute('aria-modal'), labelledby: d && d.getAttribute('aria-labelledby'), title: (r.getElementById('tta-title') || {}).textContent, focus: ae.tagName + ': ' + ae.textContent.trim().slice(0, 60) };`, { timeout: 6000, interval: 200 });
  rep.ok('Alt+Shift+V (a real key press) opens the view as a modal dialog', !!v && v.modal === 'true' && v.labelledby === 'tta-title' && v.title === 'Access for TikTok', v ? `role=dialog aria-modal=${v.modal} labelled by "${v.title}"` : 'the view did not open');
  rep.ok('view: focus lands on its Menu heading', !!v && v.focus === 'H2: Menu', v ? v.focus : 'no focus in the view');
  const inert = await page.evalMain(`const skip = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'NOSCRIPT', 'TEMPLATE']);
    const kids = [...document.body.children].filter((c) => c instanceof HTMLElement && !skip.has(c.tagName));
    const awake = kids.filter((c) => c.id !== 'tta-host' && c.id !== 'tta-jump' && !c.inert);
    return { inert: kids.filter((c) => c.inert).length, awake: awake.map((c) => c.tagName + '#' + c.id).slice(0, 5), app: !!(document.getElementById('app') && document.getElementById('app').inert) };`);
  rep.ok('view: TikTok\'s page underneath is inert', inert.awake.length === 0 && inert.inert > 0, inert.awake.length ? `not inert: ${inert.awake.join(', ')}` : `${inert.inert} page elements inert (TikTok's #app: ${inert.app})`);

  // A list of videos: pick one that holds a video with captions, so captions can be tested too.
  const items = await extItems(page);
  const pick = items.find((i) => i.captions && i.playAddr && !i.isPhoto) || items.find((i) => i.playAddr && !i.isPhoto) || items[0];
  if (!pick) { rep.add('video list: a heading names the list and its size, with focus', 'FAIL', 'no videos captured, so there is no list to open'); return; }
  const listName = pick.list;
  const n = items.filter((i) => i.list === listName).length;
  const list = await page.evalMain(`${SHADOW} const b = [...r.querySelectorAll('button')].find((x) => x.textContent.startsWith(${J(listName + ': ')}));
    if (!b) return { error: 'no button for ' + ${J(listName)} + ': ' + [...r.querySelectorAll('button')].map((x) => x.textContent).slice(0, 6).join(' | ') };
    b.click(); await new Promise((z) => setTimeout(z, 700));
    // The view moves focus a moment after drawing; allow up to 3 s more, and say where focus was if it never came.
    for (let i = 0; i < 30 && r.activeElement !== r.querySelector('h2'); i++) await new Promise((z) => setTimeout(z, 100));
    const h2 = r.querySelector('h2'); const its = [...r.querySelectorAll('#tta-list .item')];
    const ae = r.activeElement || document.activeElement;
    return { h2: h2.textContent, focus: r.activeElement === h2, where: ae ? ae.tagName + ' ' + (ae.id || '') + ' ' + (ae.textContent || '').trim().slice(0, 30) : 'none', links: r.querySelectorAll('#tta-list .item > h3 > a[href]').length, items: its.length,
      positions: its.filter((x) => /Video \\d+ of \\d+\\./.test(x.innerText)).length, numbers: its.filter((x) => /views/.test(x.innerText)).length,
      sample: its.slice(0, 2).map((x) => x.innerText.split(String.fromCharCode(10)).filter(Boolean).join(' / ').slice(0, 160)) };`);
  rep.ok('video list: a heading names the list and its size, with focus', !list.error && new RegExp(`^${esc(listName)}: [\\d,]+ videos?$`).test(list.h2) && list.focus,
    list.error || `"${list.h2}", focus on it: ${list.focus}${list.focus ? '' : ', focus was on ' + list.where}`);
  rep.ok('video list: every video is a level 3 heading with a link, numbers and its place', !list.error && list.items >= 1 && list.links === list.items && list.positions === list.items && list.numbers === list.items,
    list.error || `${list.links} headings for ${list.items} videos; ${list.sample.join(' | ')}`);

  // One video, laid out like YouTube.
  await page.evalMain(`${SHADOW} const a = r.querySelector('#tta-list .item[data-id="${pick.id}"] > h3 > a') || r.querySelector('#tta-list .item > h3 > a'); a.click(); return true;`);
  await page.waitMain(`${SHADOW} const h2 = r && r.querySelector('h2'); return !!h2 && h2.textContent !== 'Loading the video' && !r.getElementById('tta-list');`, { timeout: 15000, interval: 300 });
  await sleep(500); // the view moves focus to the new heading a moment after drawing it
  const vv = await page.waitMain(`${SHADOW} const h2 = r && r.querySelector('h2'); if (!h2 || h2.textContent === 'Loading the video') return null;
    const v = r.querySelector('video');
    return { h2: h2.textContent.slice(0, 80), focus: r.activeElement === h2, h3: [...r.querySelectorAll('h3')].map((x) => x.textContent.slice(0, 40)), video: v ? { src: !!v.getAttribute('src'), label: v.getAttribute('aria-label') } : null,
      keys: !!r.querySelector('.keys[role="application"][tabindex="0"]'), buttons: [...r.querySelectorAll('button')].map((b) => b.textContent) };`, { timeout: 15000 });
  rep.ok('video view: the video\'s title is the heading, with focus', !!vv && vv.focus && vv.h2 !== 'Loading the video', vv ? `"${vv.h2}", focus: ${vv.focus}` : 'the video view never finished loading');
  const want = ['Player', 'Actions', 'Description'];
  rep.ok('video view: sections Player, Actions, Description, Comments', !!vv && want.every((w) => vv.h3.includes(w)) && vv.h3.some((h) => /^Comments/.test(h)), vv ? vv.h3.join(' | ') : '');
  if (vv && vv.video) {
    rep.ok('video view: the player has a video, its buttons and a Player keys area', vv.video.src && vv.video.label === 'Video' && vv.keys && ['Play', 'Back 5 seconds', 'Forward 5 seconds', 'Say time'].every((b) => vv.buttons.includes(b)), `video src: ${vv.video.src}, keys area: ${vv.keys}`);
    const play = await page.evalMain(`${SHADOW} const v = r.querySelector('video'); const b = [...r.querySelectorAll('button')].find((x) => x.textContent === 'Play');
      if (!v || !b) return { error: 'no player or no Play button' };
      b.click(); const t0 = Date.now();
      while (Date.now() - t0 < 10000 && !(v.currentTime > 0.5 && !v.paused)) await new Promise((z) => setTimeout(z, 250));
      const res = { t: +v.currentTime.toFixed(2), paused: v.paused, error: v.error && v.error.code, button: b.textContent };
      if (!v.paused) b.click(); await new Promise((z) => setTimeout(z, 400));
      res.after = { paused: v.paused, button: b.textContent }; return res;`);
    rep.ok('video view: Play plays the video (muted browser)', !play.error && play.t > 0.5 && !play.paused && play.button === 'Pause', J(play));
    rep.ok('video view: Pause pauses and the button says Play again', !play.error && play.after.paused && play.after.button === 'Play', play.after ? J(play.after) : play.error);
  } else rep.skip('video view: the player has a video, its buttons and a Player keys area', 'this post has no playable address (photo post)');
  if (pick.captions) {
    const cap = await page.evalMain(`${SHADOW} const b = [...r.querySelectorAll('button')].find((x) => x.textContent.startsWith('Show the captions'));
      if (!b) return { error: 'no "Show the captions as text" button' };
      b.click(); const t0 = Date.now(); let h = null;
      while (Date.now() - t0 < 12000) { h = r.querySelector('h4[tabindex="-1"]'); if (h && /caption lines/.test(h.textContent)) break; h = null; await new Promise((z) => setTimeout(z, 250)); }
      if (!h) return { error: 'no captions heading', text: (b.nextElementSibling || {}).textContent };
      const ul = h.nextElementSibling; await new Promise((z) => setTimeout(z, 100));
      return { h4: h.textContent, n: Number(h.textContent.match(/^(\\d+)/)[1]), lines: ul ? ul.querySelectorAll('li').length : 0, focus: r.activeElement === h, first: ul && ul.firstElementChild ? ul.firstElementChild.textContent.slice(0, 80) : null };`);
    rep.ok('video view: captions shown as text, their heading has focus', !cap.error && cap.n >= 1 && cap.lines === cap.n && cap.focus, cap.error ? `${cap.error} ${cap.text || ''}` : `"${cap.h4}", first line "${cap.first}"`);
  } else rep.skip('video view: captions shown as text, their heading has focus', 'none of the videos TikTok sent here has captions');
  const cm = await page.evalMain(`${SHADOW} const h = r.getElementById('tta-cm-h'); const w = r.getElementById('tta-write'); const bs = [...r.querySelectorAll('button')].map((b) => b.textContent);
    return { h: h && h.textContent, box: !!r.getElementById('tta-cm'), write: w && w.getAttribute('aria-label'), post: bs.includes('Post comment'), more: bs.includes('Load more comments'), jump: bs.find((b) => /^Comments/.test(b)) || null };`);
  rep.ok('video view: comment section (heading, list, write box, Post comment)', !!cm.h && /^Comments: [\d,]+ loaded/.test(cm.h) && cm.box && cm.write === 'Write a comment' && cm.post && cm.more && !!cm.jump, J(cm));
  const shown = await page.waitMain(`${SHADOW} const c = r.querySelectorAll('#tta-cm > .comment'); return c.length ? { n: c.length, h4: r.querySelectorAll('#tta-cm > .comment > h4').length, first: c[0].innerText.split(String.fromCharCode(10)).filter(Boolean).slice(0, 2).join(' / ').slice(0, 100) } : null;`, { timeout: 12000 });
  if (shown) rep.ok('video view: TikTok\'s comments listed, each author a level 4 heading', shown.h4 === shown.n, `${shown.n} comments, e.g. ${shown.first}`);
  else {
    const replies = page.apiReplies('/api/comment/list');
    const sent = replies.filter((x) => x.bytes > 100);
    if (sent.length) rep.add('video view: TikTok\'s comments listed, each author a level 4 heading', 'FAIL', `TikTok sent ${sent.map((x) => x.bytes + ' bytes').join(', ')} of comments but the view lists none`);
    else rep.skip('video view: TikTok\'s comments listed, each author a level 4 heading', `TikTok sends no comments to signed-out visitors (replies: ${replies.map((x) => `HTTP ${x.status}, ${x.bytes} bytes`).join('; ') || 'none'})`);
  }

  // Escape, one step at a time.
  const escStep = async () => {
    await page.key('Escape'); await sleep(600);
    return page.evalMain(`${SHADOW} const ae = r ? r.activeElement : null; const h2 = r ? r.querySelector('h2') : null;
      return { open: !!r, h2: h2 ? h2.textContent : null, focusH2: !!(ae && ae === h2), inert: [...document.body.children].filter((c) => c.inert === true).length,
        pageFocus: !!(document.activeElement && document.activeElement.hasAttribute('data-tta-test-focus')), active: document.activeElement ? document.activeElement.tagName + ' ' + (document.activeElement.getAttribute('aria-label') || '').slice(0, 40) : null };`);
  };
  const e1 = await escStep();
  rep.ok('Escape 1: back to the video list, focus on its heading', e1.open && (e1.h2 || '').startsWith(listName + ':') && e1.focusH2, J(e1));
  const e2 = await escStep();
  rep.ok('Escape 2: back to the menu, focus on its heading', e2.open && e2.h2 === 'Menu' && e2.focusH2, J(e2));
  const e3 = await escStep();
  rep.ok('Escape 3: the view closes and TikTok\'s page is usable again (nothing inert)', !e3.open && e3.inert === 0, J(e3));
  const e3name = 'Escape 3: focus goes back to where it was before the view opened';
  if (!e3.pageFocus && cameFrom && !cameFrom.link) rep.skip(e3name, `TikTok's own window had taken focus (${cameFrom.what}) when the key was pressed, so the view gave it back there; now: ${e3.active}`);
  else rep.ok(e3name, e3.pageFocus, `before: "${focused}", now: ${e3.active}`);
}

// ---------- 4. Go to menu (Alt+Shift+G), arriving on Explore ----------
async function sectionGoTo() {
  await ensureTikTok();
  await robot.look();
  const signIn = await signInState(page, R);
  const t0 = await traceFocus(page), lockFrom = focusLock.length;
  await page.altShift('G');
  // The view draws a screen, then moves focus into it a moment later (30 ms),
  // as it does for every screen. Wait for focus the way a listener waits to
  // hear where it landed; a look taken between the two finds no focus yet.
  let firstLook = null;
  const menu = `${SHADOW} if (!r) return null; const m = r.querySelector('[role="menu"]'); if (!m) return null; const items = [...m.querySelectorAll('[role="menuitem"]')]; const ae = r.activeElement;
    return { now: Math.round(performance.now()), h2: r.querySelector('h2').textContent, label: m.getAttribute('aria-label'), n: items.length, keys: items.filter((i) => /^[A-Z]$/.test(i.getAttribute('aria-keyshortcuts') || '')).length,
      focus: ae ? { role: ae.getAttribute('role'), text: ae.textContent, tab: ae.getAttribute('tabindex'), index: items.indexOf(ae) } : null };`;
  const g = await page.waitFor(async () => { const s = await page.evalMain(menu, { timeout: 15000 }); if (s && !firstLook) firstLook = s; return s && s.focus ? s : null; }, { timeout: 6000, interval: 100 }) || firstLook;
  rep.ok('Alt+Shift+G (a real key press) opens the Go to menu: role=menu, a letter per item', !!g && g.h2 === 'Go to' && g.label === 'Places on TikTok' && g.n >= 10 && g.keys === g.n, g ? `"${g.h2}", menu "${g.label}", ${g.n} items, ${g.keys} with a letter` : 'no menu appeared');
  const trace = await focusTrace(page);
  const drawn = trace.find((x) => x.type === 'view put on the page');
  const landed = trace.find((x) => x.type === 'focusin' && /^view: LI\[menuitem\]/.test(x.el || ''));
  const timing = drawn && landed ? `; focus came ${landed.t - drawn.t} ms after the menu was drawn${firstLook && !firstLook.focus ? ` (a look at ${firstLook.now - drawn.t} ms found none yet)` : ''}` : '';
  const goodFocus = !!g && !!g.focus && g.focus.role === 'menuitem' && g.focus.index === 0 && g.focus.tab === '0';
  const late = goodFocus && drawn && landed && landed.t - drawn.t > 500;
  rep.add('Go to: focus is on the first item', !goodFocus ? 'FAIL' : late ? 'WARN' : 'PASS', (late ? 'focus came late (over 500 ms): ' : '') + (g && g.focus ? `${g.focus.role} "${g.focus.text}" tabindex ${g.focus.tab}${timing}` : `no focus in 6 s; ${await focusStory(t0, lockFrom, signIn)}`));
  await page.key('ArrowDown'); await sleep(300);
  const d = await page.evalMain(`${SHADOW} const items = [...r.querySelectorAll('[role="menuitem"]')]; const ae = r.activeElement; return { index: items.indexOf(ae), text: ae && ae.textContent, tabs: items.slice(0, 2).map((i) => i.getAttribute('tabindex')) };`);
  const downOk = d.index === 1 && d.tabs[0] === '-1' && d.tabs[1] === '0';
  rep.ok('Go to: ArrowDown moves focus to the next item (roving tabindex)', downOk, `"${d.text}", tabindex of the first two: ${d.tabs.join(', ')}${downOk ? '' : `; ${await focusStory(t0, lockFrom, signIn)}`}`);
  await page.noteSpeech();
  await page.key('e');
  const arrived = await page.waitFor(async () => { const h = await page.href(); return h && new URL(h).pathname.startsWith('/explore') ? h : null; }, { timeout: 25000, interval: 300 });
  rep.ok('Go to: pressing E goes to Explore', !!arrived, arrived || `still on ${await page.href()}`);
  const said = await page.waitFor(async () => (await page.evalMain('return (window.__ttaLiveLog || []).find((x) => /^Explore\\./.test(x.text)) || null;')), { timeout: 15000 });
  rep.ok('Go to: the arrival is announced in #tta-live (polite status)', !!said && said.role === 'status' && said.live === 'polite', said ? `"${said.text}" (role=${said.role}, aria-live=${said.live})` : 'nothing announced within 15 s');
  const ex = await page.waitFor(async () => { const c = await cardHeadings(cardSel(/explore-item/), 3); return c.withId && c.good === c.withId ? c : null; }, { timeout: 20000 }) || await cardHeadings(cardSel(/explore-item/), 3);
  await robot.look();
  if (ex.cards) rep.ok('Explore: every video card has a heading with a link', ex.withId > 0 && ex.good === ex.withId, `${ex.good} of ${ex.withId}: ${ex.sample.join(' | ')}`);
  else rep.add('Explore: every video card has a heading with a link', 'FAIL', 'no explore-item cards on the page');
  await pageFixChecks('Explore');
}

// ---------- 5. For You: a heading per video, and the swipe ----------
let forYouFirst = null;
async function sectionForYou() {
  await page.go('https://www.tiktok.com/foryou', { settle: 2000 });
  const st = await page.waitFor(async () => { const s = await extState(page); const c = s && s.collections.find((x) => x.name === 'For You'); return c && c.count ? s : null; }, { timeout: 25000 });
  const fy = st && st.collections.find((x) => x.name === 'For You');
  rep.ok('For You: videos captured from TikTok\'s data', !!fy, st ? `${fy.count} videos from ${st.seen.filter((x) => x.items).map((x) => x.path.replace(/^hydration:([^:]+):.*/, 'page data $1')).join(', ')}` : 'none within 25 s');
  const items = await extItems(page, 'For You');
  // Signed out, TikTok sends no data for a photo post's page: open a video instead.
  forYouFirst = items.find((i) => i.url && !/\/photo\//.test(i.url)) || items[0] || null;
  const likes = new Map(items.map((i) => [i.id, i.likes]));
  const fs = await page.waitFor(async () => { const f = await feedState(page, R); return f.feed.length >= 2 ? f : null; }, { timeout: 20000 }) || await feedState(page, R);
  const bad = fs.feed.filter((a) => a.cards !== 1 || a.headingTags.length !== 1 || a.headingTags[0] !== 'H2' || !a.headingLink);
  rep.ok('For You: exactly one heading per video (h2 with a link)', fs.feed.length >= 1 && !bad.length, `${fs.feed.length} videos with ids in ${fs.articles} articles; headings: ${fs.feed.map((a) => a.headingTags.join('+') || 'none').join(', ')}${bad.length ? '; wrong: ' + bad.map((a) => a.id).join(', ') : ''}`);
  const others = fs.feed.filter((a) => a.otherHeadings);
  rep.ok('For You: no other headings inside a video', !others.length, others.length ? others.map((a) => a.otherHeadingSamples.join(', ')).join(' | ') : 'none');
  rep.ok('For You: the feed box has scroll-snap-type none', fs.scroller && fs.snap === 'none', `${fs.scrollerSel || 'no feed box found'}: scroll-snap-type ${fs.snap}`);
  await pageFixChecks('For You');
  const removed = await removeDialogs(page);
  console.log(`(test only) removed ${removed} TikTok dialog(s) over the feed`);

  const doSwipe = async (label, dir, block) => {
    await sleep(1800);
    const s = await swipe(page, R, { dir, block });
    rep.ok(`For You swipe ${label}: that video moves to the top and plays`, s.ok,
      s.ok ? `${s.before.top.id} -> ${s.target.id} in ${s.ms} ms, playing at ${s.after.feed.find((a) => a.id === s.target.id).video.t} s; trace: ${s.after.swipe}` : `${s.why}; trace: ${(s.after || s.before || {}).swipe}`);
    if (!s.ok) return;
    let after = s.after.like;
    for (let i = 0; i < 8 && after === s.before.like; i++) { await sleep(400); after = (await feedState(page, R)).like; }
    const same = compact(likes.get(s.target.id)) != null && compact(likes.get(s.target.id)) === compact(likes.get(s.before.top.id));
    rep.ok(`For You swipe ${label}: TikTok's like count switches to that video`, after !== s.before.like || same,
      `${s.before.like} -> ${after} (TikTok's data: ${likes.get(s.before.top.id)} -> ${likes.get(s.target.id)} likes)${same && after === s.before.like ? ', the same count by chance' : ''}`);
    const left = (await feedState(page, R)).feed.find((a) => a.id === s.before.top.id);
    rep.ok(`For You swipe ${label}: the video left behind stops`, !left || !left.video || left.video.paused, left && left.video ? `paused: ${left.video.paused}` : 'its player is gone');
  };
  await doSwipe('forward (block: nearest)', 'next', 'nearest');
  await doSwipe('forward (block: center)', 'next', 'center');
  await doSwipe('back (block: nearest)', 'prev', 'nearest');
}

// ---------- 6. search, from the view's search box ----------
async function sectionSearch() {
  // Signed out, TikTok pops a login dialog over For You after a few videos; it
  // can take keyboard focus (into its own frame), where no page script hears keys.
  const whereFocus = () => page.evalMain(`const a = document.activeElement; return a ? a.tagName + (a.id ? '#' + a.id : '') + (a.closest('[role="dialog"]') ? ' in a TikTok dialog' : '') : 'none';`).catch(() => '?');
  let notes = [];
  let box = null;
  await robot.look();
  const signIn = await signInState(page, R);
  let t0 = 0, boxAt = 0, lockFrom = focusLock.length;
  for (let i = 0; i < 2 && !box; i++) {
    // Signed out, TikTok's sign-in window opens by itself, makes its #app inert
    // and takes focus. A signed-in visitor never has it: the test takes it away.
    const cleared = await clearSignIn(page, R);
    if (cleared.removed || cleared.appInert) notes.push(`(test) removed ${cleared.removed} TikTok dialog(s)${cleared.appInert ? ', cleared the inert TikTok set on #app' : ''}`);
    await page.evalMain(`if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); return true;`);
    t0 = await traceFocus(page);
    const open = await page.evalMain(`${SHADOW} return !!r;`);
    if (!open) await page.altShift('V');
    // The view puts focus on its Menu heading a moment (30 ms) after it opens.
    // Go to the search box only after that, as a person would: a box focused
    // before then loses focus to the heading while the words are typed.
    const settled = await page.waitMain(`${SHADOW} return !!(r && r.getElementById('tta-q') && (${open} || r.activeElement));`, { timeout: 5000, interval: 100 });
    if (settled) {
      boxAt = await page.evalMain('return Math.round(performance.now());');
      box = await page.evalMain(`${SHADOW} const q = r.getElementById('tta-q'); q.focus(); return r.activeElement === q;`);
      await sleep(150);
      box = box && await page.evalMain(`${SHADOW} return !!r && r.activeElement === r.getElementById('tta-q');`);
    }
    if (!box) notes.push(`attempt ${i + 1}: ${settled ? 'the search box did not keep focus' : `Alt+Shift+V did not open the view (focus was on ${await whereFocus()})`}`);
  }
  if (!box) { rep.add(`search: "${term}" typed in the view's search box, Enter opens the results list`, 'FAIL', `the view or its search box did not appear; ${notes.join('; ')}; ${await focusStory(t0, lockFrom, signIn)}`); return; }
  const typed = async () => {
    await page.S('Input.insertText', { text: term });
    await sleep(300);
    return page.evalMain(`${SHADOW} const q = r && r.getElementById('tta-q'); return { value: q && q.value, focus: !!q && r.activeElement === q, page: document.activeElement && document.activeElement.id };`);
  };
  await page.noteSpeech();
  let ready = await typed();
  // Signed out, TikTok's page can take focus while the view is open (a window
  // of its own opening by itself). When it did and the box lost focus, go back
  // to the box the way a person would and type once more; a box that lost
  // focus any other way stays a failure.
  const took = tiktokTookFocus(await focusTrace(page), boxAt);
  let retyped = false;
  if (!ready.focus || ready.value !== term) {
    notes.push(`before Enter: ${J(ready)}; ${await focusStory(t0, lockFrom, signIn)}`);
    if (took) {
      const back = await page.evalMain(`${SHADOW} const q = r && r.getElementById('tta-q'); if (!q) return false; q.value = ''; q.focus(); return r.activeElement === q;`);
      await sleep(150);
      if (back) { ready = await typed(); retyped = true; }
      notes.push(`TikTok's page took focus while the words were typed (${took.el}); the test went back to the box and typed again: ${J({ value: ready.value, focus: ready.focus })}`);
    }
  } else if (took) notes.push(`TikTok's page took focus while the words were typed (${took.el}) and the view gave it back to the box; ${await focusStory(t0, lockFrom, signIn)}`);
  await page.key('Enter');
  const res = await page.waitFor(async () => {
    const h2 = await page.evalMain(`${SHADOW} return r ? (r.querySelector('h2') || {}).textContent : null;`).catch(() => null);
    return h2 && h2.startsWith(`Search: ${term}:`) ? { h2, href: await page.href() } : null;
  }, { timeout: 45000, interval: 700 });
  rep.add(`search: "${term}" typed in the view's search box, Enter opens the results list`, !res ? 'FAIL' : retyped ? 'WARN' : 'PASS',
    (retyped && res ? 'passed only after the test typed again (focus left the box while signed out); ' : '') +
    (res ? `"${res.h2}" on ${res.href.replace('https://www.tiktok.com', '')}` : `ended on ${await page.href()}, focus on ${await whereFocus()}`) + (notes.length ? '; ' + notes.join('; ') : ''));
  const st = await extState(page);
  const col = st.collections.find((c) => c.name === `Search: ${term}`);
  const replies = page.apiReplies('/api/search/').filter((x) => !/suggest|preview/.test(x.path));
  if (col && col.count) rep.ok('search: results from TikTok are listed', true, `${col.count} videos`);
  else if (replies.some((x) => x.status === 200 && x.bytes > 500)) rep.add('search: results from TikTok are listed', 'FAIL', `TikTok replied with data (${replies.map((x) => `${x.path} HTTP ${x.status} ${x.bytes} bytes`).join('; ')}) but no videos were captured`);
  else rep.skip('search: results from TikTok are listed', `TikTok refuses video search to signed-out visitors (${replies.map((x) => `${x.path} HTTP ${x.status}, ${x.bytes} bytes`).join('; ') || 'no search reply'})`);
  const cards = await cardHeadings(cardSel(/search/), 3);
  // search-common-link also marks hashtag links inside captions: only cards with a video id count.
  if (cards.withId) rep.ok('search: each result card has a heading with a link', cards.withId > 0 && cards.good === cards.withId, `${cards.good} of ${cards.withId}`);
  else rep.skip('search: each result card has a heading with a link', 'TikTok showed no result cards (signed out)');
  await page.altShift('V'); await sleep(400);
}

// ---------- 7. a video page from the For You data; health ----------
async function sectionVideoPage() {
  if (!forYouFirst) { rep.add('video page: this video read from TikTok\'s data', 'FAIL', 'no For You video to open'); return; }
  const t0 = Date.now();
  await page.go(forYouFirst.url, { settle: 2000 });
  const st = await page.waitFor(async () => { const s = await extState(page); const c = s && s.collections.find((x) => x.name === 'This video'); return c && c.ids.includes(forYouFirst.id) ? s : null; }, { timeout: 20000 });
  rep.ok('video page: this video read from TikTok\'s data', !!st, `${forYouFirst.url.replace('https://www.tiktok.com', '')}${st ? '' : ': not in "This video"'}`);
  await pageFixChecks('video page', { jump: true });
  await sleep(Math.max(0, 14000 - (Date.now() - t0)));
  const h = await extState(page);
  rep.ok('health: fine on a page where TikTok sent videos (after the 12 s check)', h.health.ok === true && h.routeItems > 0, `${J(h.health)}, ${h.routeItems} videos on this page`);
  // The help screen reports the versions and the health.
  await page.altShift('V');
  const help = await page.waitMain(`${SHADOW} if (!r) return null; const b = [...r.querySelectorAll('button')].find((x) => x.textContent === 'Help and settings'); if (!b) return null; b.click(); await new Promise((z) => setTimeout(z, 400));
    return { h2: r.querySelector('h2').textContent, lines: [...r.querySelectorAll('li.text')].map((x) => x.textContent).filter((t) => /^Access for TikTok |^Health:/.test(t)) };`, { timeout: 6000 });
  const verLine = help && help.lines.find((t) => t.startsWith('Access for TikTok '));
  rep.ok('health: Help and settings shows the version, the recipes in use and the health', !!help && help.h2 === 'Help and settings' && verLine === `Access for TikTok ${manifest.version}. TikTok page details: ${R.version}.` && help.lines.includes('Health: fine on this page.'), help ? help.lines.join(' | ') : 'no help screen');
  await page.altShift('V'); await sleep(300);
}

// Health warns when TikTok sends no video data: the test blocks TikTok's
// replies on a profile page that has no videos of its own.
async function sectionHealthWarning() {
  const name = 'health: warns when TikTok sends no videos (test blocks TikTok\'s replies)';
  let blocked = await page.S('Network.setBlockedURLs', { urls: ['*tiktok.com/api/*'] }).then(() => 'urls').catch(() => null);
  if (!blocked) blocked = await page.S('Network.setBlockedURLs', { urlPatterns: [{ urlPattern: 'https://www.tiktok.com/api/*', block: true }] }).then(() => 'urlPatterns').catch(() => null);
  if (!blocked) { rep.skip(name, 'this browser cannot block requests for the test'); return; }
  try {
    const t0 = Date.now();
    await page.go('https://www.tiktok.com/@tta-health-test-no-such-user-0000', { settle: 1000 });
    const s = await page.waitFor(async () => { const x = await extState(page); return x && x.health && !x.health.ok ? x : null; }, { timeout: 30000 }) || await extState(page);
    const msg = s && s.health ? s.health.message : '';
    rep.ok(name, !!s && s.health.ok === false && /^TikTok sent no video data on this page \(\/@tta-health-test-no-such-user-0000\)/.test(msg), `${msg || J(s && s.health)} (${Math.round((Date.now() - t0) / 1000)} s; ${page.apiReplies('/api/').filter((x) => x.failed).length} replies blocked)`);
    await page.altShift('V');
    const warn = await page.waitMain(`${SHADOW} const w = r && r.querySelector('.warn'); return w ? w.textContent : null;`, { timeout: 5000 });
    rep.ok('health: the view\'s menu shows the warning', !!warn && /TikTok sent no video data/.test(warn), warn || 'no warning in the menu');
    await page.altShift('V'); await sleep(300);
  } finally {
    await page.S('Network.setBlockedURLs', blocked === 'urls' ? { urls: [] } : { urlPatterns: [] }).catch(() => {});
  }
}

// ---------- 8. LIVE chat ----------
const LIVE_NAMES = [
  'LIVE: the chat reader attaches and says so in #tta-live',
  'LIVE: new messages are announced through #tta-live (NVDA)',
  'LIVE: Alt+Shift+L turns reading off',
  'LIVE: while off, nothing is announced',
  'LIVE: Alt+Shift+L turns reading back on (through NVDA)',
  'LIVE: Alt+Shift+V opens the LIVE chat screen, h2 "LIVE…" with focus',
  'LIVE chat screen: the chat is a list with rows',
  'LIVE chat screen: new messages are added while it is open',
  'LIVE chat screen: lines leave out viewers\' badge numbers',
  'LIVE chat screen: a voice picker',
  'LIVE chat screen: three reading choices (Off, Through NVDA, voice)',
  'LIVE: the voice route records lines in data-tta-said (silent mode)',
  'LIVE: "Test the voice" goes through the silent route too',
  'LIVE: nothing reached real speech',
];
async function sectionLive() {
  if (!liveArg) { for (const n of LIVE_NAMES) rep.skip(n, 'no --live=<handle> given (or --live=auto)'); return; }
  let handles = [liveArg];
  if (liveArg === 'auto') {
    await ensureTikTok();
    const found = await discoverLive(page).catch((e) => { console.log('LIVE search failed: ' + e.message); return []; });
    handles = found.slice(0, 4).map((x) => x.handle);
    console.log(`LIVE rooms found by TikTok's LIVE search: ${found.slice(0, 6).map((x) => `@${x.handle} (${x.users})`).join(', ') || 'none'}`);
    if (!handles.length) { for (const n of LIVE_NAMES) rep.skip(n, 'TikTok\'s LIVE search found no room that is live now'); return; }
  }
  let h = null;
  for (const cand of handles) {
    await page.go(`https://www.tiktok.com/@${cand}/live`, { settle: 1500 });
    const box = await page.waitMain(`return ${J(R.live.container)}.some((s) => document.querySelector(s)) || null;`, { timeout: 25000 });
    if (box) { h = cand; break; }
    const playing = await page.evalMain(`return [...document.querySelectorAll('video')].some((v) => !v.paused && v.currentTime > 1);`).catch(() => false);
    if (playing) { rep.add(LIVE_NAMES[0], 'FAIL', `@${cand} is live (its video plays) but no chat box matched recipes live.container`); return; }
    console.log(`@${cand}: no LIVE chat on the page (not live now?)`);
  }
  if (!h) { for (const n of LIVE_NAMES) rep.skip(n, `no LIVE chat on ${handles.map((x) => '@' + x).join(', ')} (not live now?)`); return; }
  console.log(`LIVE room: https://www.tiktok.com/@${h}/live`);
  // Everything TikTok adds to the chat, and apart from it the chat messages
  // (inside the chat box): only those are read whatever the settings. Joins,
  // likes and shares are not read by default, and gifts wait to be bundled.
  await page.evalMain(`const L = ${J(R.live)}, sel = [L.chat, L.social, L.gift].join(', '), boxes = L.container.join(', ');
    // A message's words without the name, badges and pictures (a message of only an emote has none: nothing to read).
    const words = (c) => { const k = c.cloneNode(true); for (const nm of k.querySelectorAll(L.name)) { for (let b = nm.previousElementSibling; b; b = nm.previousElementSibling) b.remove(); nm.remove(); }
      for (const x of k.querySelectorAll(L.messageMenu + ', img, svg')) x.remove(); return (k.textContent || '').replace(/\\s+/g, ' ').trim(); };
    window.__ttaChatAdded = 0; window.__ttaChatMsgs = [];
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && (n.matches(sel) || n.querySelector(sel))) {
      window.__ttaChatAdded++;
      for (const c of n.matches(L.chat) ? [n] : n.querySelectorAll(L.chat)) { const w = c.closest(boxes) && words(c); if (w) window.__ttaChatMsgs.push({ t: Date.now(), text: w.slice(0, 60) }); }
    } }).observe(document.body, { childList: true, subtree: true }); return true;`);
  // The reader's own status lines (found, on/off, a warning) are not messages read.
  const notChat = (x) => !/^(LIVE chat found|Chat reading|No LIVE chat|LIVE chat messages are arriving|Access for TikTok)/.test(x.text);
  // What the reader holds right now: for the run log, and for a FAIL's details.
  const liveDiag = () => page.evalExt(`const d = globalThis.__TTA_DEBUG; if (!d) return null; const L = d.live, s = d.settings, LR = d.recipes.live;
    const first = LR.container.map((x) => document.querySelector(x)).find(Boolean) || null;
    return { alive: d.alive, read: s.liveRead, viewOpen: d.ui.open, queue: L.queue.length, busy: L.busy, dropped: L.dropped, holdMs: Math.max(0, L.holdUntil - Date.now()),
      matched: L.matched, unknown: L.added, log: L.log.length, sinceSpoke: L.lastSpoke ? Date.now() - L.lastSpoke : null, warned: L.warned,
      node: L.node ? { connected: L.node.isConnected, first: L.node === first, e2e: L.node.getAttribute('data-e2e'), chats: L.node.querySelectorAll(LR.chat).length } : null,
      chatsOnPage: document.querySelectorAll(LR.chat).length, boxes: LR.container.map((x) => document.querySelectorAll(x).length).join('/') };`).catch((e) => ({ error: e.message }));

  const found = await page.waitFor(async () => (await liveLog(page)).find((x) => /^LIVE chat found\./.test(x.text)) || null, { timeout: 15000 });
  rep.ok(LIVE_NAMES[0], !!found && found.role === 'status' && found.live === 'polite', found ? `"${found.text}" (role=${found.role}, aria-live=${found.live})` : 'no announcement');
  // Only what arrives after "LIVE chat found" is read: what was there already counts as read.
  const since = found ? found.t : 0;
  const saidSince = async () => (await liveLog(page)).filter((x) => x.t > since && notChat(x));
  const chatsSince = async () => ((await page.evalMain('return window.__ttaChatMsgs;')) || []).filter((x) => x.t > since);
  let msgs = await page.waitFor(async () => { const l = await saidSince(); return l.length >= 2 ? l : null; }, { timeout: 40000 });
  const chats = await chatsSince();
  // Every chat message is read (when far behind, the newest, after "N skipped"):
  // one message, one announcement; two or more, at least two.
  const need = Math.min(2, Math.max(1, chats.length));
  // Messages are read one at a time, up to 6 s apart: one that came late in
  // the wait gets that long to be read.
  if (!msgs && chats.length) msgs = await page.waitFor(async () => { const l = await saidSince(); return l.length >= need ? l : null; }, { timeout: 7000 });
  const heard = msgs || await saidSince();
  const added = await page.evalMain('return window.__ttaChatAdded;');
  const diag = await liveDiag();
  console.log(`LIVE reader after the wait: ${J(diag)}; #tta-live said: ${J((await liveLog(page)).slice(-4).map((x) => x.text.slice(0, 50)))}`);
  const tally = `${heard.length} announced; since "LIVE chat found" TikTok added ${chats.length} chat messages (${added} chat items in all, with joins, likes and shares, which are not read by default)`;
  if (heard.length >= need) rep.ok(LIVE_NAMES[1], true, `${tally}, e.g. "${heard[0].text.slice(0, 60)}"`);
  else if (!chats.length) rep.skip(LIVE_NAMES[1], `the chat was quiet: ${tally}`);
  else rep.add(LIVE_NAMES[1], 'FAIL', `${tally}; the reader: ${J(diag)}`);

  await page.altShift('L');
  const off = await page.waitFor(async () => (await liveLog(page)).filter((x) => x.text === 'Chat reading off.').pop() || null, { timeout: 5000, interval: 200 });
  rep.ok(LIVE_NAMES[2], !!off, off ? `"${off.text}"` : 'no "Chat reading off." announcement');
  const addedAtOff = await page.evalMain('return window.__ttaChatAdded;');
  await sleep(7000);
  const during = off ? (await liveLog(page)).filter((x) => x.t > off.t + 400 && notChat(x)) : [];
  const addedOff = (await page.evalMain('return window.__ttaChatAdded;')) - addedAtOff;
  rep.ok(LIVE_NAMES[3], !!off && during.length === 0, `${during.length} announced in 7 s while off, while TikTok added ${addedOff} chat items${during.length ? ': ' + during.slice(0, 3).map((x) => x.text.slice(0, 50)).join(' | ') : ''}`);
  await page.altShift('L');
  const on = await page.waitFor(async () => (await liveLog(page)).filter((x) => /^Chat reading on/.test(x.text)).pop() || null, { timeout: 5000, interval: 200 });
  rep.ok(LIVE_NAMES[4], !!on && on.text === 'Chat reading on, through NVDA.', on ? `"${on.text}"` : 'no "Chat reading on" announcement');

  await page.altShift('V');
  await page.waitMain(`${SHADOW} return !!(r && r.getElementById('tta-chat'));`, { timeout: 6000, interval: 200 });
  await sleep(500); // focus moves to the heading a moment after the screen is drawn
  const lv = await page.waitMain(`${SHADOW} if (!r) return null; const h2 = r.querySelector('h2'); const list = r.getElementById('tta-chat'); const sel = r.getElementById('tta-voice'); const fs = r.querySelector('fieldset');
    const radios = [...r.querySelectorAll('input[type="radio"]')];
    return { h2: h2 && h2.textContent, focus: r.activeElement === h2, listLabel: list && list.getAttribute('aria-label'), rows: list ? list.children.length : 0,
      placeholder: list ? [...list.children].filter((li) => /^(No messages yet|Open a LIVE first)/.test(li.textContent)).length : 0,
      voice: sel ? { label: sel.getAttribute('aria-label'), options: sel.options.length, first: sel.options[0] && sel.options[0].textContent } : null,
      legend: fs && fs.querySelector('legend') ? fs.querySelector('legend').textContent : null,
      radios: radios.map((x) => ({ v: x.value, checked: x.checked, name: x.name, label: x.parentElement.textContent.trim() })) };`, { timeout: 6000 });
  rep.ok(LIVE_NAMES[5], !!lv && /^LIVE/.test(lv.h2 || '') && lv.focus, lv ? `"${lv.h2}", focus: ${lv.focus}` : 'the view did not open');
  if (!lv) return;
  rep.ok(LIVE_NAMES[6], lv.listLabel === 'Chat, newest last' && lv.rows >= 1 && lv.rows > lv.placeholder, `list "${lv.listLabel}" with ${lv.rows} rows`);
  await sleep(8000);
  const rows2 = await page.evalMain(`${SHADOW} return r.getElementById('tta-chat').children.length;`);
  if (rows2 > lv.rows) rep.ok(LIVE_NAMES[7], true, `${lv.rows} -> ${rows2} rows in 8 s`);
  else rep.skip(LIVE_NAMES[7], `no new rows in 8 s (${rows2}); quiet chat or a full list`);
  // Viewers' level badges sit next to their name; the message is what they wrote.
  const badge = await page.evalMain(`${SHADOW} const L = ${J(R.live)}; const rows = [...r.getElementById('tta-chat').children].map((li) => li.textContent);
    const sq = (s) => (s || '').replace(/\\s+/g, ' ').trim();
    const seen = [];
    for (const n of document.querySelectorAll(L.chat)) {
      const nm = n.querySelector(L.name); if (!nm || !nm.parentElement) continue;
      const extra = sq([...nm.parentElement.childNodes].filter((c) => c !== nm).map((c) => c.textContent).join(''));
      if (!/^\\d+$/.test(extra)) continue;
      const k = n.cloneNode(true); const nm2 = k.querySelector(L.name); nm2.parentElement.remove();
      for (const x of k.querySelectorAll(L.messageMenu + ', img, svg')) x.remove();
      const name = sq(nm.getAttribute('title') || nm.textContent), body = sq(k.textContent);
      const glued = name + ': ' + sq(extra + body), clean = name + ': ' + body;
      seen.push({ glued, inGlued: rows.includes(glued), inClean: rows.includes(clean) });
    }
    const bad = seen.filter((x) => x.inGlued && !x.inClean);
    return { withBadge: seen.length, glued: bad.length, clean: seen.filter((x) => x.inClean).length, samples: bad.slice(0, 3).map((x) => x.glued.slice(0, 70)) };`);
  if (!badge.withBadge) rep.skip(LIVE_NAMES[8], 'no viewer with a numbered badge in the chat right now');
  else rep.ok(LIVE_NAMES[8], badge.glued === 0, badge.glued ? `${badge.glued} of ${badge.withBadge} lines carry the badge number glued to the message, e.g. "${badge.samples.join('" | "')}" (the level span next to the name is read as part of the message)` : `${badge.withBadge} badge holders, ${badge.clean} lines clean`);
  rep.ok(LIVE_NAMES[9], !!lv.voice && lv.voice.label === 'Voice' && lv.voice.options >= 1 && lv.voice.first === 'Default voice', lv.voice ? `select "${lv.voice.label}" with ${lv.voice.options} options` : 'no voice select');
  const vals = lv.radios.map((x) => x.v).join(',');
  rep.ok(LIVE_NAMES[10], lv.radios.length === 3 && vals === 'off,nvda,voice' && new Set(lv.radios.map((x) => x.name)).size === 1 && lv.radios.find((x) => x.v === 'nvda').checked && lv.legend === 'Read new messages',
    `"${lv.legend}": ${lv.radios.map((x) => `${x.label}${x.checked ? ' (checked)' : ''}`).join(', ')}`);

  const saidBefore = await page.evalMain(`return JSON.parse(document.documentElement.getAttribute('data-tta-said') || '[]').length;`);
  await page.evalMain(`${SHADOW} r.querySelector('input[type="radio"][value="voice"]').click(); return true;`);
  const said = await page.waitMain(`const s = JSON.parse(document.documentElement.getAttribute('data-tta-said') || '[]'); return s.length > ${saidBefore} ? s : null;`, { timeout: 40000 });
  if (said) rep.ok(LIVE_NAMES[11], true, `${said.length - saidBefore} lines written down instead of spoken, e.g. "${said[said.length - 1].slice(0, 60)}"`);
  else if (!(await page.evalMain('return window.__ttaChatAdded;'))) rep.skip(LIVE_NAMES[11], 'the chat was quiet');
  else rep.add(LIVE_NAMES[11], 'FAIL', 'TikTok added chat messages but nothing reached data-tta-said in 40 s');
  const test = await page.evalMain(`${SHADOW} const b = [...r.querySelectorAll('button')].find((x) => x.textContent === 'Test the voice'); if (!b) return null; b.click(); await new Promise((z) => setTimeout(z, 300));
    const s = JSON.parse(document.documentElement.getAttribute('data-tta-said') || '[]'); return s.includes('This is how LIVE chat will sound.');`);
  rep.ok(LIVE_NAMES[12], test === true, test === null ? 'no "Test the voice" button' : `"This is how LIVE chat will sound." in data-tta-said: ${test}`);
  const sp = await page.speechRecord();
  rep.ok(LIVE_NAMES[13], !(sp.spoken || []).length && !((sp.iso || {}).spoken || []).length && sp.silent === '1', `page recorder ${(sp.spoken || []).length}, extension-world recorder ${((sp.iso || {}).spoken || []).length}, data-tta-silent=${sp.silent}`);
  // Leave reading as it was.
  await page.evalMain(`${SHADOW} if (r) r.querySelector('input[type="radio"][value="nvda"]').click(); return true;`).catch(() => {});
  await page.altShift('V'); await sleep(300);
}

// ---------- 9. errors and silence over the whole run ----------
async function sectionFinal() {
  if (/^https?:/.test(page.url || '')) await page.noteSpeech();
  const exc = page.extExceptions();
  rep.ok('no exceptions from the extension on any page', exc.length === 0 && page.extConsoleErrors.length === 0,
    exc.length || page.extConsoleErrors.length ? [...exc.map((e) => e.text), ...page.extConsoleErrors].slice(0, 3).join(' || ') : `${page.exceptions.length} exceptions seen in total, all from TikTok's own scripts`);
  rep.ok('no errors in the extension\'s service worker', !!sw && !sw.exceptions.length && !sw.errors.length, sw ? [...sw.exceptions, ...sw.errors].slice(0, 3).join(' || ') || 'none' : 'no service worker');
  // Only real pages count: the blank start page never ran the extension.
  const pages = page.speechLog.filter((x) => !x.error && /^https?:/.test(x.page || ''));
  const spoke = pages.flatMap((x) => x.spoken || []);
  const iso = pages.flatMap((x) => (x.iso && x.iso.spoken) || []);
  const loud = pages.filter((x) => x.silent !== '1');
  rep.ok('nothing spoken aloud: window.__spoken empty on every page', spoke.length === 0, spoke.length ? spoke.slice(0, 3).join(' | ') : `${pages.length} pages checked`);
  rep.ok('the extension never called real speechSynthesis', iso.length === 0, iso.length ? iso.slice(0, 3).join(' | ') : 'its own world\'s recorder stayed empty');
  if (!pages.length) rep.skip('every page ran in silent mode (data-tta-silent=1)', 'no TikTok page was opened in this run (--only)');
  else rep.ok('every page ran in silent mode (data-tta-silent=1)', loud.length === 0, loud.length ? loud.map((x) => x.page).join(', ') : `${pages.length} pages`);
}

// ---------- run ----------
// --only=profile,view,goto,foryou,search,video,healthwarn,live runs just those sections (for debugging).
const only = args.only ? String(args.only).split(',') : null;
let fatal = null;
try {
  await sectionLoad();
  robot = watchRobot(page);
  focusLock = watchFocusLock(browser, page);
  for (const [key, name, fn] of [['profile', 'profile page', sectionProfile], ['view', 'view', sectionView], ['goto', 'Go to menu', sectionGoTo], ['foryou', 'For You', sectionForYou], ['search', 'search', sectionSearch], ['video', 'video page', sectionVideoPage], ['healthwarn', 'health warning', sectionHealthWarning], ['live', 'LIVE', sectionLive]]) {
    if (only && !only.includes(key)) continue;
    console.log(`\n--- ${name}`);
    await rep.step(`${name}: section ran to the end`, fn);
  }
  await robot.look().catch(() => null);
  robotScope = false;
  settleRobot();
  console.log('\n--- whole run');
  await rep.step('final checks', sectionFinal);
} catch (e) {
  fatal = e;
  robotScope = false;
  rep.add('test run', 'FAIL', 'stopped: ' + (e && e.message || e));
} finally {
  if (robot) robot.stop();
  if (browser) await browser.close();
}
const failed = rep.printSummary();
process.exit(failed || fatal ? 1 : 0);
