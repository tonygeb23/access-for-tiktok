// Access for TikTok: weekly health check.
//
// Has TikTok changed its site under the extension? Loads the real extension in
// a separate, headless, muted, SILENT Chrome (signed out, public pages only),
// visits For You, a public profile, a search, a video page from the For You
// data, Explore, and a LIVE room when asked, and checks that:
//   * every selector the extension relies on (read from extension/recipes.js
//     at run time, never copied here) still matches where it should;
//   * TikTok's replies still deliver videos through the request names the
//     recipes expect (and none arrive through a name the recipes do not know);
//   * the For You swipe still works.
// Writes tests/health-report.json: every check with PASS / FAIL / WARN / SKIP,
// counts, and for each failure the recipe key that most likely needs updating.
// Exit code 1 when anything FAILs. WARN never fails the run: it marks things
// TikTok legitimately varies (signed-out limits, quiet chats, optional buttons).
//
// Usage: node tests/health.mjs [--live=<handle>|--live=auto] [--profile=tiktok] [--search=cooking]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Browser, Report, parseArgs, loadRecipes, loadModel, sleep, watchdog, extPath, testsDir } from './lib/harness.mjs';
import { extState, extItems, pageFixState, feedState, removeDialogs, compact, swipe, discoverLive, liveLog, ROBOT_REASON, ROBOT_GRACE_MS, watchRobot } from './lib/checks.mjs';

const J = (x) => JSON.stringify(x);
const args = parseArgs();
const profile = String(args.profile || 'tiktok').replace(/^@/, '');
const term = String(args.search || 'cooking');
const liveArg = args.live === true ? 'auto' : args.live ? String(args.live).replace(/^@/, '') : null;
const R = loadRecipes();
const M = loadModel();
const manifest = JSON.parse(readFileSync(join(extPath, 'manifest.json'), 'utf8'));
const reportPath = join(testsDir, 'health-report.json');
const rep = new Report('Access for TikTok weekly health check');
const pages = [];
let browser, page, sw;

watchdog(15 * 60 * 1000, async () => { writeReport('stopped by the watchdog'); if (browser) await browser.close(); });

// TikTok's robot check (a slider puzzle it may show signed-out visitors after
// many loads) is only noticed, never touched (watchRobot in lib/checks.mjs).
// A check that fails on a page where it showed is a WARN with the reason: TikTok
// kept the page from the check, so no recipe needs changing for it.
let robot = null;
const robotDetails = (r, details) => `${ROBOT_REASON} (${r.what}); the check saw: ${details}`;

// One check. status: PASS, FAIL, WARN or SKIP.
function add(where, name, status, { recipeKey = null, selector = null, count = null, details = '' } = {}) {
  // The recipes' own checks and the whole-run checks do not depend on a page: they always count.
  const url = where !== 'whole run' && where !== 'recipes.js' && page ? page.url : null;
  const r = status === 'FAIL' && robot && url ? robot.on(url) : null;
  if (r) { status = 'WARN'; details = robotDetails(r, details); }
  return rep.add(`${where}: ${name}`, status, details, { page: where, check: name, recipeKey, selector, count, url });
}
// A FAIL that came just before the robot check was noticed on the same page is a WARN
// too; each page where it showed gets a WARN line of its own.
function settleRobot() {
  if (!robot) return;
  for (const row of rep.rows) {
    const r = row.status === 'FAIL' && row.url ? robot.on(row.url) : null;
    if (!r || row.at < r.at - ROBOT_GRACE_MS) continue;
    row.status = 'WARN'; row.details = robotDetails(r, row.details);
    console.log(`WARN  ${row.name}  |  (was FAIL) ${row.details}`);
  }
  for (const p of robot.pages()) {
    const rows = rep.rows.filter((x) => x.url === p.url);
    const n = rows.filter((x) => x.status === 'WARN' && x.details.startsWith(ROBOT_REASON)).length;
    const where = (rows[0] && rows[0].page) || p.href.replace('https://www.tiktok.com', '');
    rep.add(`${where}: ${ROBOT_REASON}`, 'WARN', `${p.what} on ${p.href.replace('https://www.tiktok.com', '')}; ${n} check(s) there not counted. The test never touches it; run again later.`, { page: where, check: ROBOT_REASON, url: p.url });
  }
}
const passFail = (ok) => (ok ? 'PASS' : 'FAIL');

// Count matches for a list of selectors ("any of" semantics, like the extension).
function counts(sels, within) {
  return page.evalMain(`const sels = ${J(sels)}, within = ${J(within || null)};
    let root = document; if (within) { root = null; for (const s of within) { const n = document.querySelector(s); if (n) { root = n; break; } } }
    if (!root) return { total: 0, each: sels.map(() => 0), noRoot: true };
    const each = sels.map((s) => { try { return root.querySelectorAll(s).length; } catch (_) { return -1; } });
    return { total: each.filter((n) => n > 0).reduce((a, b) => a + b, 0), each, invalid: sels.filter((s, i) => each[i] < 0) };`);
}

// A recipe selector (or list) must match something here. Retries while TikTok is slow.
async function selectorCheck(where, recipeKey, sels, { required = true, within = null, wait = 12000, why = '' } = {}) {
  sels = [].concat(sels);
  let c = await page.waitFor(async () => { const x = await counts(sels, within); return x.total ? x : null; }, { timeout: wait, interval: 700 });
  if (!c) c = await counts(sels, within);
  const each = sels.map((s, i) => `${s}=${c.each[i]}`).join(', ');
  let status = c.total ? 'PASS' : (required ? 'FAIL' : 'WARN');
  if (c.invalid && c.invalid.length) status = 'FAIL';
  const details = c.invalid && c.invalid.length ? `invalid selector: ${c.invalid.join(', ')}`
    : c.total ? each
      : c.noRoot ? `its container (${within.join(' | ')}) is not on the page${why ? '; ' + why : ''}`
        : required ? `no match (${each}): TikTok probably changed this; update recipes.${recipeKey}` : `no match (${each})${why ? ': ' + why : ''}`;
  add(where, `recipes.${recipeKey} matches`, status, { recipeKey, selector: sels.join(' | '), count: c.total, details });
  return c.total;
}

// Load a page; reload if the extension never appears or TikTok sends nothing at all.
async function open(where, url, { settle = 1500 } = {}) {
  for (let i = 1; i <= 3; i++) {
    const t0 = Date.now();
    await page.go(url, { settle });
    const running = await page.waitFor(() => page.evalExt('return !!globalThis.__TTA_DEBUG;', { wait: 3000 }), { timeout: 20000 });
    const data = running && await page.waitFor(async () => { const s = await extState(page); return s && s.routeItems > 0 ? s : null; }, { timeout: 20000 });
    // Behind its robot check TikTok sends nothing: loading again only makes it more likely.
    const blocked = robot && await robot.look();
    if (running && (data || blocked || i === 3)) { pages.push({ page: where, url, attempts: i, data: !!data, seconds: Math.round((Date.now() - t0) / 1000), ...(blocked ? { robotCheck: blocked.what } : {}) }); return { t0, data }; }
    console.log(`${where}: ${running ? 'no data from TikTok yet' : 'the extension did not start'} on attempt ${i}, loading again`);
  }
  add(where, 'page loads with the extension running', 'FAIL', { recipeKey: null, details: `${url}: the content script never started (manifest content_scripts / a crash in content.js)` });
  pages.push({ page: where, url, attempts: 3, failed: true });
  return null;
}

// Which recipe source each reply with videos came through.
function sourcesSeen(st) {
  return st.seen.filter((s) => s.items > 0).map((s) => { const src = M.sourceName(s.path, R); return { path: s.path, items: s.items, source: src ? src.name : null }; });
}

// Ask TikTok's page for one of recipes.api, the way the view does (TikTok signs it).
async function askApi(key, params) {
  let path = R.api[key];
  for (const [k, v] of Object.entries(params || {})) path = path.replace('{' + k + '}', encodeURIComponent(v));
  path = path.replace(/\{[a-zA-Z]+\}/g, '0');
  const res = await page.evalExt(`return await new Promise((res) => {
      const id = 800000 + Math.floor(Math.random() * 100000);
      const on = (e) => { let d; try { d = JSON.parse(e.detail); } catch (_) { return; } if (d.id === id) { document.removeEventListener('tta:done', on); res(d); } };
      document.addEventListener('tta:done', on);
      document.dispatchEvent(new CustomEvent('tta:cmd', { detail: JSON.stringify({ type: 'get', id, path: ${J(path)}, keep: globalThis.TTA_RECIPES.apiKeep }) }));
      setTimeout(() => res({ timeout: true }), 15000); });`);
  await sleep(600);
  const p = path.split('?')[0];
  const st = await extState(page);
  const seen = st.seen.find((s) => s.path === p);
  const net = page.apiReplies(p).pop();
  return { path: p, ok: !!res.ok, status: res.status ?? (net && net.status), bytes: net ? net.bytes : null, items: seen ? seen.items : 0, comments: seen ? seen.comments : 0, timeout: !!res.timeout };
}
function apiCheck(where, key, r, { wantComments = false } = {}) {
  const got = wantComments ? r.comments : r.items;
  const what = `${r.path}: HTTP ${r.status}, ${r.bytes} bytes, ${r.items} videos, ${r.comments} comments`;
  const status = got > 0 ? 'PASS' : r.status === 404 ? 'FAIL' : (r.bytes > 500 ? 'FAIL' : 'WARN');
  add(where, `recipes.api.${key} answered by TikTok`, status, { recipeKey: `api.${key}`, selector: R.api[key], count: got,
    details: status === 'PASS' ? what : status === 'FAIL' ? `${what}: TikTok ${r.status === 404 ? 'no longer has this request' : 'sent data the model did not understand'}` : `${what}: TikTok answers this only when signed in` });
}

async function pageFixes(where) {
  if (robot) await robot.look();
  let s = await pageFixState(page, R);
  for (let i = 0; i < 4 && (s.unnamed || s.junkAlt || !s.jumpFirst); i++) { await sleep(1500); s = await pageFixState(page, R); }
  add(where, 'jump button first on the page', passFail(s.jumpFirst), { recipeKey: null, count: s.jumpFirst ? 1 : 0, details: s.jumpText || 'missing' });
  add(where, 'no unnamed buttons or links (recipes.labels)', passFail(!s.unnamed), { recipeKey: 'labels', count: s.unnamed,
    details: s.unnamed ? `${s.unnamed} of ${s.controls} have no name; add their data-e2e to recipes.labels: ${s.unnamedSamples.join(' || ')}` : `${s.controls} controls, ${s.labeled} named by the extension` });
  add(where, 'junk image descriptions hidden (recipes.emptyAlt)', passFail(!s.junkAlt), { recipeKey: 'emptyAlt', count: s.junkAlt, details: s.junkAlt ? s.junkSamples.join(', ') : `${s.quieted} quieted` });
}

async function healthAfter(where, t0) {
  await sleep(Math.max(0, 13500 - (Date.now() - t0)));
  const st = await extState(page);
  add(where, 'the extension\'s own health check is fine (recipes.expectVideos)', passFail(st.health.ok), { recipeKey: 'sources', count: st.routeItems, details: st.health.ok ? `${st.routeItems} videos on this page` : st.health.message });
}

function cardCheck(where, recipeKey, selectors, level, { required = true, why = '' } = {}) {
  return page.evalMain(`
    const sels = ${J(selectors)}, idFrom = ${J(R.cardIdFrom)};
    const idOf = (card) => { for (const s of idFrom) { const n = card.matches(s) ? card : card.querySelector(s); if (!n) continue; const m = (n.getAttribute('href') || n.id || '').match(/(\\d{15,})/); if (m) return m[1]; } return null; };
    const cards = [...document.querySelectorAll(sels.join(', '))]; const withId = cards.filter(idOf);
    const good = withId.filter((c) => { const m = c.querySelector(':scope > [data-tta-card]'); return m && m.querySelector('h2 > a[href], h3 > a[href]'); });
    return { cards: cards.length, withId: withId.length, good: good.length };`).then((c) => {
    if (!c.cards) { add(where, `cards get headings (recipes.${recipeKey})`, required ? 'FAIL' : 'WARN', { recipeKey, selector: selectors.join(' | '), count: 0, details: required ? 'no cards on the page' : why }); return c; }
    add(where, `cards get headings (recipes.${recipeKey})`, c.withId && c.good === c.withId ? 'PASS' : 'FAIL', { recipeKey: c.withId ? recipeKey : 'cardIdFrom', selector: selectors.join(' | '), count: c.good,
      details: `${c.cards} cards, ${c.withId} with a video id (recipes.cardIdFrom), ${c.good} with a heading` });
    return c;
  });
}
const cardsLike = (rx) => R.cards.map((c, i) => ({ ...c, key: `cards[${i}].selector` })).filter((c) => rx.test(c.selector));

// ---------- recipes themselves ----------
async function checkRecipes() {
  const where = 'recipes.js';
  const need = ['version', 'sources', 'comments', 'labels', 'emptyAlt', 'cards', 'cardIdFrom', 'feedBar', 'feed', 'live', 'actions', 'api', 'apiKeep', 'headings', 'expectVideos', 'places'];
  const missing = need.filter((k) => R[k] === undefined);
  add(where, 'has every key the extension reads', passFail(!missing.length), { recipeKey: missing[0] || null, count: need.length - missing.length, details: missing.length ? `missing: ${missing.join(', ')}` : `version ${R.version}` });
  const rx = [['emptyAlt', R.emptyAlt], ['feed.indexFrom', R.feed.indexFrom], ['live.room', R.live.room], ...Object.entries(R.live.kinds).map(([k, v]) => [`live.kinds.${k}`, v]), ...R.expectVideos.map((v, i) => [`expectVideos[${i}]`, v]),
    // Text patterns (a viewer count read from the page's words), wherever recipes.js keeps them.
    ...Object.entries(R).filter(([k, v]) => /Text$/.test(k) && typeof v === 'string').map(([k, v]) => [k, v]),
    ...Object.entries(R.live).filter(([k, v]) => /Text$/.test(k) && typeof v === 'string').map(([k, v]) => [`live.${k}`, v])];
  const badRx = rx.filter(([, v]) => { try { new RegExp(v); return false; } catch (_) { return true; } });
  add(where, 'every pattern is a valid regular expression', passFail(!badRx.length), { recipeKey: badRx[0] ? badRx[0][0] : null, count: rx.length - badRx.length, details: badRx.length ? badRx.map(([k]) => k).join(', ') : `${rx.length} patterns` });
  const sels = [];
  R.cards.forEach((c, i) => { sels.push([`cards[${i}].selector`, c.selector]); if (c.noisy) sels.push([`cards[${i}].noisy`, c.noisy]); });
  R.cardIdFrom.forEach((s, i) => sels.push([`cardIdFrom[${i}]`, s]));
  for (const [k, v] of Object.entries(R.feedBar)) [].concat(v).forEach((s) => sels.push([`feedBar.${k}`, s]));
  for (const k of ['scroller', 'next', 'prev']) R.feed[k].forEach((s) => sels.push([`feed.${k}`, s]));
  for (const [k, v] of Object.entries(R.live)) if (!['room', 'kinds'].includes(k) && !/Text$/.test(k)) [].concat(v).forEach((s) => sels.push([`live.${k}`, s]));
  for (const [k, v] of Object.entries(R.actions)) [].concat(v).forEach((s) => sels.push([`actions.${k}`, s]));
  R.headings.forEach((h, i) => sels.push([`headings[${i}].selector`, h.selector]));
  for (const [k, v] of Object.entries(R.studioRows || {})) sels.push([`studioRows.${k}`, v]);
  const bad = await page.evalMain(`return ${J(sels)}.filter(([, s]) => { try { document.querySelector(s); return false; } catch (_) { return true; } });`);
  add(where, 'every selector is valid CSS', passFail(!bad.length), { recipeKey: bad[0] ? bad[0][0] : null, count: sels.length - bad.length, details: bad.length ? bad.map(([k, s]) => `${k}: ${s}`).join(', ') : `${sels.length} selectors` });
}

// ---------- For You ----------
let forYouItems = [];
async function checkForYou() {
  const where = 'For You';
  const o = await open(where, 'https://www.tiktok.com/foryou');
  if (!o) return;
  const feedCards = cardsLike(/recommend-list-item/);
  await selectorCheck(where, feedCards[0] ? feedCards[0].key : 'cards', feedCards.map((c) => c.selector), { wait: 20000 });
  const ids = await page.evalMain(`const idFrom = ${J(R.cardIdFrom)}; const arts = [...document.querySelectorAll(${J(feedCards.map((c) => c.selector).join(', ') || 'none')})];
    const used = {}; let n = 0; for (const a of arts) for (const s of idFrom) { const x = a.matches(s) ? a : a.querySelector(s); const m = x && (x.getAttribute('href') || x.id || '').match(/(\\d{15,})/); if (m) { used[s] = (used[s] || 0) + 1; n++; break; } }
    return { arts: arts.length, n, used };`);
  add(where, 'recipes.cardIdFrom finds each video\'s id', ids.n > 0 ? 'PASS' : 'FAIL', { recipeKey: 'cardIdFrom', selector: R.cardIdFrom.join(' | '), count: ids.n, details: `${ids.n} of ${ids.arts} cards: ${J(ids.used)}` });
  await cardCheck(where, feedCards[0] ? feedCards[0].key : 'cards', feedCards.map((c) => c.selector), 2);
  await selectorCheck(where, 'feed.scroller', R.feed.scroller);
  await selectorCheck(where, 'feed.next', R.feed.next, { required: false, why: 'used only if the feed box is gone' });
  await selectorCheck(where, 'feed.prev', R.feed.prev, { required: false, wait: 2000, why: 'used only if the feed box is gone; hidden at the first video' });
  const idx = await page.evalMain(`return [...document.querySelectorAll('[data-tta-feed]')].map((a) => a.id).filter((id) => new RegExp(${J(R.feed.indexFrom)}).test(id)).length;`);
  add(where, 'recipes.feed.indexFrom reads each video\'s place', idx ? 'PASS' : 'WARN', { recipeKey: 'feed.indexFrom', selector: R.feed.indexFrom, count: idx, details: idx ? `${idx} articles numbered` : 'no article id ends in a number; used only if the feed box is gone' });
  if (feedCards[0] && feedCards[0].noisy) await selectorCheck(where, feedCards[0].key.replace('selector', 'noisy'), [feedCards[0].noisy], { required: false, wait: 3000, why: 'only relabels a full-screen control' });
  await selectorCheck(where, 'feedBar.bar', R.feedBar.bar);
  for (const k of ['like', 'likeCount', 'comments', 'save', 'share']) await selectorCheck(where, `feedBar.${k}`, R.feedBar[k], { within: R.feedBar.bar, wait: 5000 });
  await selectorCheck(where, 'feedBar.follow', R.feedBar.follow, { within: R.feedBar.bar, required: false, wait: 3000, why: 'TikTok leaves Follow out for some videos' });
  const fs = await feedState(page, R);
  add(where, 'the feed box has scroll-snap-type none (swipes on)', fs.snap === 'none' ? 'PASS' : 'FAIL', { recipeKey: 'feed.scroller', selector: fs.scrollerSel, details: `scroll-snap-type: ${fs.snap}` });
  const st = await extState(page);
  const src = sourcesSeen(st);
  const fyApi = src.filter((s) => s.source === 'For You' && !s.path.startsWith('hydration:'));
  const fyAny = src.filter((s) => s.source === 'For You' || (s.path.startsWith('hydration:') && /\/foryou/.test(s.path)));
  add(where, 'TikTok\'s For You request still delivers videos (recipes.sources)', fyApi.length ? 'PASS' : fyAny.length ? 'WARN' : 'FAIL', { recipeKey: 'sources', selector: R.sources.filter((s) => s.name === 'For You').map((s) => s.match).join(' | '), count: fyApi.reduce((a, s) => a + s.items, 0),
    details: fyApi.length ? fyApi.map((s) => `${s.path}: ${s.items}`).join(', ') : fyAny.length ? 'only the page\'s own data; the For You request sent nothing yet' : `no For You videos; replies with videos: ${J(src)}` });
  const unknown = src.filter((s) => !s.source && !s.path.startsWith('hydration:'));
  add(where, 'no videos arrive through a request the recipes do not know', unknown.length ? 'WARN' : 'PASS', { recipeKey: 'sources', count: unknown.length, details: unknown.length ? `add to recipes.sources: ${unknown.map((s) => `${s.path} (${s.items})`).join(', ')}` : `${src.length} replies with videos, all known` });
  forYouItems = await extItems(page, 'For You');
  await pageFixes(where);
  await healthAfter(where, o.t0);
  await removeDialogs(page);
  const likes = new Map(forYouItems.map((i) => [i.id, i.likes]));
  for (const [label, dir, block] of [['forward', 'next', 'nearest'], ['back', 'prev', 'nearest']]) {
    await sleep(1800);
    let s = await swipe(page, R, { dir, block });
    if (!s.ok) { console.log(`swipe ${label} failed once (${s.why}); trying again`); await removeDialogs(page); await sleep(2500); s = await swipe(page, R, { dir, block }); }
    add(where, `swipe ${label}: reaching a video's heading moves it to the top and plays it`, passFail(s.ok), { recipeKey: s.ok ? null : 'feed.scroller', count: s.ok ? 1 : 0,
      details: s.ok ? `${s.before.top.id} -> ${s.target.id} in ${s.ms} ms` : `${s.why}; extension trace: ${(s.after || s.before || {}).swipe}` });
    if (!s.ok) continue;
    let after = s.after.like;
    for (let i = 0; i < 8 && after === s.before.like; i++) { await sleep(400); after = (await feedState(page, R)).like; }
    const same = compact(likes.get(s.target.id)) != null && compact(likes.get(s.target.id)) === compact(likes.get(s.before.top.id));
    add(where, `swipe ${label}: TikTok's like count follows the playing video`, after !== s.before.like || same ? 'PASS' : 'FAIL', { recipeKey: 'feedBar.likeCount', selector: R.feedBar.likeCount.join(' | '),
      details: `${s.before.like} -> ${after}${same && after === s.before.like ? ' (same count by chance)' : ''}` });
  }
}

// ---------- a public profile ----------
async function checkProfile() {
  const where = `profile @${profile}`;
  const o = await open(where, `https://www.tiktok.com/@${profile}`);
  if (!o) return;
  const ut = R.headings.findIndex((h) => /user-title/.test(h.selector));
  await selectorCheck(where, `headings[${ut}].selector`, [R.headings[ut].selector]);
  const st = await page.waitFor(async () => { const s = await extState(page); return s && s.profile ? s : null; }, { timeout: 10000 }) || await extState(page);
  add(where, 'profile facts read from the page data (hydration source)', passFail(st.profile && st.profile.uniqueId === profile && Number.isFinite(st.profile.followers)), { recipeKey: 'sources', selector: 'hydration:',
    details: st.profile ? `@${st.profile.uniqueId}: ${st.profile.followers} followers, ${st.profile.videos} videos` : 'no profile in the page data (model.profileFrom)' });
  const grid = cardsLike(/user-post-item/);
  await cardCheck(where, grid[0] ? grid[0].key : 'cards', grid.map((c) => c.selector), 3, { required: false, why: 'TikTok shows signed-out visitors no video grid' });
  const secUid = await page.evalMain(`try { const d = JSON.parse(document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__').textContent); const u = d.__DEFAULT_SCOPE__['webapp.user-detail']; return u.userInfo.user.secUid; } catch (_) { return null; }`);
  if (secUid) apiCheck(where, 'userPosts', await askApi('userPosts', { secUid, cursor: 0 }));
  else add(where, 'recipes.api.userPosts answered by TikTok', 'WARN', { recipeKey: 'api.userPosts', details: 'no secUid in the page data to ask with' });
  const src = sourcesSeen(await extState(page));
  add(where, 'TikTok delivers videos on a profile (recipes.sources)', src.length ? 'PASS' : 'FAIL', { recipeKey: 'sources', count: src.reduce((a, s) => a + s.items, 0), details: src.length ? src.map((s) => `${s.path} -> ${s.source || 'UNKNOWN'}: ${s.items}`).join(', ') : 'no videos at all' });
  await pageFixes(where);
  await healthAfter(where, o.t0);
}

// ---------- search ----------
async function checkSearch() {
  const where = `search "${term}"`;
  const o = await open(where, `https://www.tiktok.com/search?q=${encodeURIComponent(term)}`);
  if (!o) return;
  await sleep(3000);
  const st = await extState(page);
  const s = st.seen.filter((x) => x.path.startsWith('/api/search/') && x.items > 0);
  const own = page.apiReplies('/api/search/').filter((x) => !/suggest|preview/.test(x.path));
  if (s.length) add(where, 'TikTok\'s search request still delivers videos (recipes.sources)', 'PASS', { recipeKey: 'sources', count: s.reduce((a, x) => a + x.items, 0), details: s.map((x) => `${x.path}: ${x.items}`).join(', ') });
  else if (!own.length) add(where, 'TikTok\'s search request still delivers videos (recipes.sources)', 'WARN', { recipeKey: 'sources', count: 0, details: 'TikTok\'s page made no video search request (signed out)' });
  else apiCheck(where, 'search', await askApi('search', { q: term, offset: 0 }));
  const sc = cardsLike(/search/);
  const c = await cardCheck(where, sc[0] ? sc[0].key : 'cards', sc.map((x) => x.selector), 3, { required: false, why: 'TikTok shows signed-out visitors no search results' });
  const hi = R.headings.findIndex((h) => /search-card-desc/.test(h.selector));
  if (c.cards) await selectorCheck(where, `headings[${hi}].selector`, [R.headings[hi].selector], { required: false, wait: 3000, why: 'not every result card has a caption' });
  else add(where, `recipes.headings[${hi}].selector matches`, 'SKIP', { recipeKey: `headings[${hi}].selector`, details: 'no result cards to look in' });
  await pageFixes(where);
  await healthAfter(where, o.t0);
}

// ---------- a video page from the For You data ----------
async function checkVideo() {
  const where = 'video page';
  const it = forYouItems.find((i) => !i.isPhoto) || forYouItems[0];
  if (!it) { add(where, 'a video from For You to open', 'FAIL', { recipeKey: 'sources', details: 'For You delivered no videos' }); return; }
  const o = await open(where, it.url);
  if (!o) return;
  const st = await page.waitFor(async () => { const s = await extState(page); const c = s.collections.find((x) => x.name === 'This video'); return c && c.ids.includes(it.id) ? s : null; }, { timeout: 15000 });
  add(where, 'this video read from the page data (hydration source)', passFail(!!st), { recipeKey: 'sources', selector: 'hydration:', details: it.url.replace('https://www.tiktok.com', '') });
  for (const k of ['like', 'likeCount', 'save']) await selectorCheck(where, `actions.${k}`, R.actions[k]);
  await selectorCheck(where, 'actions.follow', R.actions.follow, { required: false, wait: 4000, why: 'TikTok leaves Follow out for some videos' });
  await selectorCheck(where, 'actions.commentBox', R.actions.commentBox, { required: false, wait: 3000, why: 'the comment box needs a signed-in visitor' });
  const hs = R.headings.map((h, i) => ({ ...h, i })).filter((h) => /video-desc/.test(h.selector));
  await selectorCheck(where, `headings[${hs.map((h) => h.i).join(',')}].selector`, hs.map((h) => h.selector));
  apiCheck(where, 'comments', await askApi('comments', { id: it.id, cursor: 0 }), { wantComments: true });
  apiCheck(where, 'itemDetail', await askApi('itemDetail', { id: it.id }));
  await pageFixes(where);
  await healthAfter(where, o.t0);
}

// ---------- Explore ----------
async function checkExplore() {
  const where = 'Explore';
  const o = await open(where, 'https://www.tiktok.com/explore');
  if (!o) return;
  const ex = cardsLike(/explore-item/);
  await selectorCheck(where, ex[0] ? ex[0].key : 'cards', ex.map((c) => c.selector), { wait: 15000 });
  await cardCheck(where, ex[0] ? ex[0].key : 'cards', ex.map((c) => c.selector), 3);
  const src = sourcesSeen(await extState(page));
  const unknown = src.filter((s) => !s.source && !s.path.startsWith('hydration:'));
  add(where, 'TikTok delivers videos through known requests (recipes.sources)', src.length && !unknown.length ? 'PASS' : src.length ? 'WARN' : 'FAIL', { recipeKey: 'sources', count: src.reduce((a, s) => a + s.items, 0),
    details: src.map((s) => `${s.path} -> ${s.source || 'UNKNOWN: add to recipes.sources'}: ${s.items}`).join(', ') || 'no videos' });
  await pageFixes(where);
}

// ---------- LIVE ----------
async function checkLive() {
  const where = 'LIVE';
  if (!liveArg) { add(where, 'LIVE room checks', 'SKIP', { details: 'no --live=<handle> given (or --live=auto)' }); return; }
  let handles = [liveArg];
  if (liveArg === 'auto') {
    const found = await discoverLive(page).catch(() => []);
    handles = found.slice(0, 4).map((x) => x.handle);
    if (!handles.length) { add(where, 'LIVE room checks', 'SKIP', { details: 'TikTok\'s LIVE search found no room that is live now' }); return; }
  }
  let h = null;
  for (const cand of handles) {
    await page.go(`https://www.tiktok.com/@${cand}/live`, { settle: 1500 });
    if (await page.waitMain(`return ${J(R.live.container)}.some((s) => document.querySelector(s)) || null;`, { timeout: 25000 })) { h = cand; break; }
    if (await page.evalMain(`return [...document.querySelectorAll('video')].some((v) => !v.paused && v.currentTime > 1);`).catch(() => false)) { h = cand; break; }
  }
  if (!h) { add(where, 'LIVE room checks', 'SKIP', { details: `no LIVE on ${handles.map((x) => '@' + x).join(', ')} right now` }); return; }
  const w = `LIVE @${h}`;
  pages.push({ page: w, url: `https://www.tiktok.com/@${h}/live` });
  const path = await page.evalMain('return location.pathname;');
  add(w, 'recipes.live.room recognises the page', passFail(new RegExp(R.live.room).test(path)), { recipeKey: 'live.room', selector: R.live.room, details: path });
  const box = await selectorCheck(w, 'live.container', R.live.container, { wait: 5000 });
  await page.evalMain(`const sel = ${J([R.live.chat, R.live.social, R.live.gift].join(', '))}; window.__ttaChatAdded = 0;
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && (n.matches(sel) || n.querySelector(sel))) window.__ttaChatAdded++; }).observe(document.body, { childList: true, subtree: true }); return true;`);
  const chat = await selectorCheck(w, 'live.chat', [R.live.chat], { wait: 30000, required: !!box });
  if (chat) await selectorCheck(w, 'live.name', [R.live.name], { within: null, wait: 3000 });
  await selectorCheck(w, 'live.messageMenu', [R.live.messageMenu], { required: false, wait: 2000, why: 'TikTok shows it on some messages only' });
  await selectorCheck(w, 'live.social', [R.live.social], { required: false, wait: 2000, why: 'nobody followed or shared yet' });
  await selectorCheck(w, 'live.gift', [R.live.gift], { required: false, wait: 2000, why: 'no gifts sent yet' });
  await selectorCheck(w, 'live.hostName', [R.live.hostName]);
  for (const k of ['likes', 'input', 'send', 'like', 'follow']) await selectorCheck(w, `live.${k}`, [].concat(R.live[k]), { required: false, wait: 2000, why: k === 'likes' ? 'some rooms hide the count' : 'TikTok may need a signed-in visitor for this' });
  const found = await page.waitFor(async () => (await liveLog(page)).find((x) => /^LIVE chat found\./.test(x.text)) || null, { timeout: 10000 });
  add(w, 'the chat reader attaches', passFail(!!found), { recipeKey: 'live.container', details: found ? found.text : 'no "LIVE chat found" in #tta-live' });
  const msgs = await page.waitFor(async () => { const l = (await liveLog(page)).filter((x) => !/^(LIVE chat found|Chat reading)/.test(x.text)); return l.length ? l : null; }, { timeout: 30000 });
  const added = await page.evalMain('return window.__ttaChatAdded || 0;');
  add(w, 'new chat messages are read out (NVDA live region)', msgs ? 'PASS' : added ? 'FAIL' : 'WARN', { recipeKey: 'live.chat', count: msgs ? msgs.length : 0,
    details: msgs ? `${msgs.length} read while TikTok added ${added}` : added ? `TikTok added ${added} chat items but none were read: check recipes.live.chat and live.name` : 'the chat was quiet' });
}

// ---------- whole run ----------
async function checkRun() {
  const where = 'whole run';
  await page.noteSpeech();
  const exc = page.extExceptions();
  add(where, 'no exceptions from the extension', passFail(!exc.length && !page.extConsoleErrors.length), { count: exc.length, details: exc.length ? exc.slice(0, 3).map((e) => e.text).join(' || ') : `${page.exceptions.length} exceptions in total, all TikTok's` });
  add(where, 'no errors in the extension\'s service worker', passFail(sw && !sw.exceptions.length && !sw.errors.length), { details: sw ? [...sw.exceptions, ...sw.errors].slice(0, 3).join(' || ') || 'none' : 'no service worker' });
  const pagesHeard = page.speechLog.filter((x) => !x.error);
  const spoke = pagesHeard.flatMap((x) => [...(x.spoken || []), ...((x.iso && x.iso.spoken) || [])]);
  add(where, 'nothing spoken aloud (silent on every page)', passFail(!spoke.length && pagesHeard.every((x) => x.silent === '1')), { count: spoke.length, details: spoke.length ? spoke.slice(0, 3).join(' | ') : `${pagesHeard.length} pages, all silent` });
}

function writeReport(note) {
  const counts = {};
  for (const r of rep.rows) counts[r.status] = (counts[r.status] || 0) + 1;
  const out = {
    generated: new Date().toISOString(), note: note || undefined,
    result: rep.failed.length ? 'FAIL' : 'PASS',
    summary: { checks: rep.rows.length, pass: counts.PASS || 0, fail: counts.FAIL || 0, warn: counts.WARN || 0, skip: counts.SKIP || 0 },
    chrome: browser ? browser.version : null, extension: manifest.version, recipes: R.version, signedIn: false,
    args: { profile, search: term, live: liveArg },
    pages,
    // Pages where TikTok showed its robot check: their failed checks are WARNs here.
    robotCheck: robot ? robot.pages().map((p) => ({ url: p.href, what: p.what })) : [],
    failures: rep.failed.map((r) => ({ page: r.page || null, check: r.check || r.name, recipeKey: r.recipeKey, selector: r.selector, details: r.details })),
    recipeKeysToUpdate: [...new Set(rep.failed.map((r) => r.recipeKey).filter(Boolean))],
    checks: rep.rows.map((r) => ({ page: r.page || null, check: r.check || r.name, status: r.status, recipeKey: r.recipeKey, selector: r.selector, count: r.count, details: r.details })),
  };
  writeFileSync(reportPath, JSON.stringify(out, null, 2) + '\n');
  return out;
}

let fatal = null;
try {
  browser = await Browser.launch();
  console.log(`Chrome ${browser.version}; Access for TikTok ${manifest.version}; recipes ${R.version}`);
  await browser.loadExtension();
  sw = await browser.attachServiceWorker();
  page = await browser.newPage();
  await page.enableNetwork();
  robot = watchRobot(page);
  for (const [name, fn] of [['For You', checkForYou], ['recipes.js', checkRecipes], ['profile', checkProfile], ['search', checkSearch], ['video page', checkVideo], ['Explore', checkExplore], ['LIVE', checkLive], ['whole run', checkRun]]) {
    console.log(`\n--- ${name}`);
    await rep.step(`${name}: checks ran to the end`, fn);
  }
  await robot.look().catch(() => null);
} catch (e) {
  fatal = e;
  rep.add('health check run', 'FAIL', 'stopped: ' + (e && e.message || e));
} finally {
  if (robot) robot.stop();
  if (browser) await browser.close();
}
settleRobot();
const failed = rep.printSummary();
const out = writeReport();
console.log(`\nReport: ${reportPath}${out.recipeKeysToUpdate.length ? `\nRecipe keys to look at: ${out.recipeKeysToUpdate.join(', ')}` : ''}`);
process.exit(failed || fatal ? 1 : 0);
