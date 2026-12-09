// Access for TikTok: the accessible view and the page fixes.
// Runs in the extension's own world on every tiktok.com page.
(() => {
  'use strict';
  if (window.top !== window) return;

  // ---------- one copy at a time ----------
  // When Access for TikTok is updated, Chrome leaves the old copy running in open
  // tabs, cut off from the extension, and the background starts the new copy
  // beside it. The new copy asks older ones to stop (see retire); each one
  // that stops answers, and hands over what it knew (see handOver). A copy
  // still joined to the extension is the current one: it stays, and this one
  // leaves. A copy from before this existed cannot stop: then this one only
  // says to reload the page, so two copies never read the same page.
  const RELOAD_SAY = 'Access for TikTok was updated or turned off. Press F5 to reload this page.';
  let stoppedOld = 0, oldStillRuns = false, currentRuns = false, handed = '';
  const onStopped = (e) => {
    if (e.detail === 'stay') { currentRuns = true; return; }
    stoppedOld++;
    if (e.detail === 'legacy') oldStillRuns = true;
    else if (typeof e.detail === 'string' && e.detail) handed = e.detail;
  };
  document.addEventListener('tta:retired', onStopped);
  document.dispatchEvent(new CustomEvent('tta:takeover'));
  document.removeEventListener('tta:retired', onStopped);
  if (currentRuns) return;
  if (oldStillRuns || (!stoppedOld && document.querySelector('#tta-jump, #tta-host, #tta-page-style, #tta-live, [data-tta-card], [data-tta-label], [data-tta-q]'))) {
    const sayReload = () => {
      let r = document.getElementById('tta-live');
      if (!r) {
        r = document.createElement('div'); r.id = 'tta-live'; r.setAttribute('role', 'status'); r.setAttribute('aria-live', 'polite');
        r.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap';
        (document.body || document.documentElement).append(r);
      }
      r.textContent = '';
      setTimeout(() => { r.textContent = RELOAD_SAY; }, 60);
    };
    if (document.hasFocus()) sayReload(); else window.addEventListener('focus', sayReload, { once: true });
    const KEYS = ['toggle', 'goto', 'go', 'live-read'];
    if (globalThis.chrome && chrome.runtime && chrome.runtime.onMessage) chrome.runtime.onMessage.addListener((msg) => { if (msg && KEYS.includes(msg.type)) sayReload(); });
    document.addEventListener('tta:takeover', () => document.dispatchEvent(new CustomEvent('tta:retired', { detail: 'legacy' })));
    return;
  }
  let alive = true;               // false once this copy has stopped (see retire)
  let replacedByNewer = false;
  const timers = [];              // this copy's setIntervals, cleared when it stops
  const hadRuntime = !!(globalThis.chrome && chrome.runtime && chrome.runtime.id);
  // Still joined to the extension (an update or turning it off cuts a copy off).
  const connected = () => hadRuntime && !!(globalThis.chrome && chrome.runtime && chrome.runtime.id);
  const lateStart = document.readyState !== 'loading'; // started in a page that was already open

  const M = globalThis.TTA_MODEL;
  let R = globalThis.TTA_RECIPES;
  const VERSION = (globalThis.chrome && chrome.runtime && chrome.runtime.getManifest) ? chrome.runtime.getManifest().version : 'dev';
  const HOTKEY = 'Alt+Shift+V';
  const GOKEY = 'Alt+Shift+G';
  const LIVEKEY = 'Alt+Shift+L';
  // On a LIVE page: say the viewer and like counts, and say the last chat message again.
  const LIVE_COUNT_KEY = 'Alt+Shift+N';
  const LIVE_LAST_KEY = 'Alt+Shift+M';
  // The browser this runs in, for the words that name it and its keys page.
  const UA = navigator.userAgent || '';
  const BROWSER = /Firefox\//.test(UA) ? 'Firefox' : (navigator.brave ? 'Brave' : /Edg\//.test(UA) ? 'Edge' : /OPR\//.test(UA) ? 'Opera' : 'Chrome');
  const SHORTCUTS_HOW = BROWSER === 'Firefox'
    ? 'go to about:addons, press the "Tools for all add-ons" button, and choose Manage Extension Shortcuts'
    : `go to ${({ Brave: 'brave', Edge: 'edge', Opera: 'opera' })[BROWSER] || 'chrome'}://extensions/shortcuts`;

  // ---------- storage (chrome.storage when installed, localStorage when injected for testing) ----------
  const hasChrome = !!(globalThis.chrome && chrome.storage && chrome.storage.local);
  const store = {
    async get(key, dflt) {
      try {
        if (hasChrome) { const r = await chrome.storage.local.get(key); return r[key] ?? dflt; }
        const v = localStorage.getItem('tta:' + key); return v ? JSON.parse(v) : dflt;
      } catch (_) { return dflt; }
    },
    async set(key, val) {
      try {
        if (hasChrome) await chrome.storage.local.set({ [key]: val });
        else localStorage.setItem('tta:' + key, JSON.stringify(val));
      } catch (_) {}
    },
  };

  const DEFAULT_SETTINGS = { pausePage: true, readCaptions: false, fixPage: true, jumpButton: true, swipePlay: true,
    liveRead: 'nvda', liveLastMode: 'nvda', liveVoice: '', liveRate: 1, liveVolume: 1, liveBacklog: 6,
    liveFollows: true, liveGifts: true, liveShares: false, liveJoins: false, liveLikes: false, liveOther: true };
  let settings = { ...DEFAULT_SETTINGS };

  // ---------- state ----------
  const state = {
    me: null,                 // { uniqueId, nickname }
    meKnown: false,           // this page has said who is signed in (or that nobody is)
    signedIn: null,           // true / false as TikTok's latest request says; null until one arrives
    profile: null,            // profile header of the page we are on
    collections: new Map(),   // name -> { name, items: Map(id -> item), order: [], mine, updated }
    comments: new Map(),      // videoId or 'all' -> Map(cid -> comment)
    seen: new Map(),          // request path -> { hits, items, comments }
    routeStart: Date.now(),
    routePath: location.pathname,
    routeItems: 0,
    lastItemsAt: 0,           // when the last list of videos arrived
    loadPath: null,           // the page first loaded, that the baked-in data was made for (see ingest)
    loadProfile: null,        // profile header of the page first loaded (from its baked-in data)
    hydration: { arrived: false, profile: false }, // that baked-in data, for the page first loaded
    health: { ok: true, message: '' },
    mine: {},                 // id -> { last: {day, ...stats}, prev: {...} }
    update: null,             // { version, url, notes } when a newer version exists
    cursors: new Map(),       // 'comments:<id>' | 'replies:<cid>' | 'posts:<secUid>' -> { cursor, hasMore, total }
  };

  // ---------- asking TikTok's page for more (it signs the request itself) ----------
  let reqSeq = 0;
  const reqWaiters = new Map();
  document.addEventListener('tta:done', (e) => {
    if (!alive) return;
    let d; try { d = JSON.parse(e.detail); } catch (_) { return; }
    const w = reqWaiters.get(d.id);
    if (w) { reqWaiters.delete(d.id); w(d); }
  });
  function ask(name, params) {
    let path = (R.api || {})[name];
    if (!path) return Promise.resolve({ ok: false, status: 0 });
    for (const [k, v] of Object.entries(params || {})) path = path.replace('{' + k + '}', encodeURIComponent(v));
    path = path.replace(/\{[a-zA-Z]+\}/g, '0');
    const id = ++reqSeq;
    return new Promise((resolve) => {
      reqWaiters.set(id, resolve);
      setTimeout(() => { if (reqWaiters.has(id)) { reqWaiters.delete(id); resolve({ ok: false, status: 0, timeout: true }); } }, 15000);
      document.dispatchEvent(new CustomEvent('tta:cmd', { detail: JSON.stringify({ type: 'get', id, path, keep: R.apiKeep || [] }) }));
    });
  }

  // ---------- receiving TikTok's data ----------
  document.addEventListener('tta:json', (e) => {
    if (!alive) return;
    const detail = String(e.detail || '');
    const nl = detail.indexOf('\n');
    if (nl < 0) return;
    const url = detail.slice(0, nl);
    let json;
    try { json = JSON.parse(detail.slice(nl + 1)); } catch (_) { return; }
    ingest(url, json);
  });

  function pathOf(url) {
    if (url.startsWith('hydration:')) return url;
    try { return new URL(url).pathname; } catch (_) { return url; }
  }

  // The page this document was loaded for. TikTok bakes data for it into the
  // page and never rewrites it when it moves to another page without reloading.
  // hook.js names that page with the data (it may differ from the address
  // first asked for, when TikTok tidies the address as the page loads); until
  // the data comes, it is the address the page was opened at.
  state.loadPath = (() => {
    try { const n = performance.getEntriesByType('navigation')[0]; if (n && n.name) return new URL(n.name).pathname; } catch (_) {}
    return location.pathname;
  })();
  const samePath = (a, b) => String(a || '/').replace(/\/+$/, '').toLowerCase() === String(b || '/').replace(/\/+$/, '').toLowerCase();
  // The @name in a profile address (/@name, /@name/video/...), or null.
  function handleOf(path) {
    const m = String(path || '').match(/^\/@([^/]+)/);
    let handle = m ? m[1] : null;
    try { if (handle) handle = decodeURIComponent(handle); } catch (_) {}
    return handle;
  }
  // A profile header belongs only on the page of that same @name.
  function profileFitsPath(p, path) {
    const handle = handleOf(path);
    return !!(p && p.uniqueId && handle && handle.toLowerCase() === String(p.uniqueId).toLowerCase());
  }

  function ingest(url, json) {
    checkRoute();
    const path = pathOf(url);
    if (url.startsWith('hydration:')) {
      const p = M.profileFrom(json, R);
      if (p.me) { state.me = p.me; state.meKnown = true; state.signedIn = true; store.set('me', p.me); }
      // TikTok's own page data says nobody is signed in: forget the name kept from before.
      else if (p.signedOut && url.startsWith('hydration:__UNIVERSAL_DATA_FOR_REHYDRATION__')) forgetMe();
      // 'hydration:<id>:<page it was made for>'
      const madeFor = url.split(':').slice(2).join(':');
      if (madeFor.startsWith('/')) state.loadPath = madeFor;
      // Once TikTok has moved to another page this data is out of date: who is
      // signed in still holds, its videos and profile do not.
      if (!samePath(location.pathname, state.loadPath)) return;
      state.hydration.arrived = true;
      if (p.profile && profileFitsPath(p.profile, state.loadPath)) { state.profile = state.loadProfile = p.profile; state.hydration.profile = true; }
    } else noteSignIn(url);
    const { items, comments } = M.harvest(json);
    const seen = state.seen.get(path) || { hits: 0, items: 0, comments: 0 };
    seen.hits++; seen.items += items.length; seen.comments += comments.length;
    state.seen.set(path, seen);

    rememberCursor(url, json);
    if (items.length) addItems(url, items);
    if (comments.length) addComments(url, comments);
  }

  // Every request TikTok's page makes says whether you are signed in
  // (user_is_login). It decides what the menu says; only TikTok's page data or
  // its sign-in window (see signInShown) clears the name kept from before.
  function noteSignIn(url) {
    let v = null;
    try { v = new URL(url).searchParams.get('user_is_login'); } catch (_) {}
    if (v === 'true') state.signedIn = true;
    else if (v === 'false') state.signedIn = false;
  }
  function forgetMe() {
    state.signedIn = false; state.meKnown = true;
    if (state.me) { state.me = null; store.set('me', null); }
  }

  // Which replies keep a place for "Load more" (recipes.cursors; these are the defaults).
  const DEFAULT_CURSORS = [
    { match: '/comment/list/reply', key: 'replies', param: 'comment_id' },
    { match: '/comment/list', key: 'comments', param: 'aweme_id' },
    { match: '/post/item_list', key: 'posts', param: 'secUid' },
    { match: '/api/search/', key: 'search', param: 'keyword' },
  ];
  function rememberCursor(url, json) {
    if (url.startsWith('hydration:') || !json || typeof json !== 'object') return;
    let u; try { u = new URL(url); } catch (_) { return; }
    const rules = Array.isArray(R.cursors) && R.cursors.length ? R.cursors : DEFAULT_CURSORS;
    const rule = rules.find((c) => c && c.match && u.pathname.includes(c.match));
    const id = rule && u.searchParams.get(rule.param);
    if (!id) return;
    state.cursors.set(rule.key + ':' + id, { cursor: json.cursor ?? null, hasMore: !!(json.has_more ?? json.hasMore), total: json.total ?? null });
  }

  function collectionNameFor(url, items) {
    const src = M.sourceName(url, R);
    const route = location.pathname;
    if (url.startsWith('hydration:')) {
      if (/\/(video|photo)\//.test(route)) return 'This video';
      if (/^\/@[^/]+\/?$/.test(route)) return byAuthorName(items);
      if (route === '/' || route.startsWith('/foryou')) return 'For You';
      if (route.startsWith('/following')) return 'Following';
      if (route.startsWith('/explore')) return 'Explore';
      return 'This page';
    }
    if (!src) return 'Other videos on this page';
    if (src.byAuthor) return byAuthorName(items);
    if (src.name === 'Search results') {
      try { const k = new URL(url).searchParams.get('keyword'); if (k) return `Search: ${k}`; } catch (_) {}
    }
    return src.name;
  }

  function byAuthorName(items) {
    const a = items[0] && items[0].author;
    if (a && state.me && a.uniqueId === state.me.uniqueId) return 'My videos';
    return a && a.uniqueId ? `Videos by @${a.uniqueId}` : 'Profile videos';
  }

  function getCollection(name) {
    let c = state.collections.get(name);
    if (!c) { c = { name, items: new Map(), order: [], updated: 0 }; state.collections.set(name, c); }
    return c;
  }

  function addItems(url, items) {
    // TikTok Studio only ever shows your own videos, and leaves the author out.
    // recipes.sources marks those lists "mine".
    const src = M.sourceName(url, R);
    if (state.me && ((src && src.mine) || url.includes('/tiktokstudio/'))) {
      for (const it of items) if (!it.author.uniqueId) {
        it.author.uniqueId = state.me.uniqueId;
        it.author.nickname = state.me.nickname;
        it.url = `https://www.tiktok.com/@${state.me.uniqueId}/${it.isPhoto ? 'photo' : 'video'}/${it.id}`;
      }
    }
    const name = collectionNameFor(url, items);
    const c = getCollection(name);
    const before = c.order.length;
    for (const it of items) {
      if (!c.items.has(it.id)) c.order.push(it.id);
      c.items.set(it.id, it);
    }
    c.updated = Date.now();
    state.routeItems += items.length;
    state.lastItemsAt = Date.now();
    videosArrived();
    // Your own videos, wherever they appear, also go into "My videos".
    if (state.me) {
      const mine = items.filter((it) => it.author.uniqueId === state.me.uniqueId);
      if (mine.length && name !== 'My videos') {
        const m = getCollection('My videos');
        for (const it of mine) { if (!m.items.has(it.id)) m.order.push(it.id); m.items.set(it.id, it); }
        m.updated = Date.now();
      }
      if (mine.length) rememberMine(mine);
    }
    onCollectionGrew(name, c.order.length - before);
  }

  function addComments(url, comments) {
    for (const cm of comments) {
      const key = cm.videoId ? String(cm.videoId) : (videoIdFromRoute() || 'all');
      if (!state.comments.has(key)) state.comments.set(key, new Map());
      state.comments.get(key).set(cm.id, cm);
    }
    onCommentsGrew();
  }

  function videoIdFromRoute() {
    const m = location.pathname.match(/\/(video|photo)\/(\d+)/);
    return m ? m[2] : null;
  }

  // Day-to-day numbers for your own videos, so the view can say what changed.
  // Today's date where you are (not UTC), so "Since" lines roll over at your midnight.
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  let mineSaveTimer = null;
  // Until the saved numbers have loaded (see start), new ones wait here, so
  // loading cannot wipe them and the day-to-day comparison stays right.
  let mineLoaded = false;
  const mineEarly = [];
  function rememberMine(items) {
    if (!mineLoaded) { mineEarly.push(...items); return; }
    const d = today();
    for (const it of items) {
      const rec = state.mine[it.id] || {};
      const now = { day: d, ...it.stats };
      if (rec.last && rec.last.day !== d) rec.prev = rec.last;
      rec.last = now;
      state.mine[it.id] = rec;
    }
    clearTimeout(mineSaveTimer);
    mineSaveTimer = setTimeout(() => store.set('mine', state.mine), 1000);
  }

  function changeLine(it) {
    const rec = state.mine[it.id];
    if (!rec || !rec.prev) return '';
    const bits = [];
    for (const [k, one] of [['views', 'view'], ['likes', 'like'], ['comments', 'comment'], ['shares', 'share']]) {
      const a = rec.prev[k], b = it.stats[k];
      // A rounded number ("3.3K") cannot be compared with an exact one.
      if (a == null || b == null || a === b || (it.approx && it.approx[k])) continue;
      const diff = b - a;
      bits.push(`${diff > 0 ? 'up' : 'down'} ${M.sayCount(Math.abs(diff), one)}`);
    }
    if (!bits.length) return '';
    const since = new Date(rec.prev.day + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return ` Since ${since}: ${bits.join(', ')}.`;
  }

  // ---------- route changes (TikTok moves between pages without reloading) ----------
  // Checked once a second, and also whenever data arrives, so a reply that
  // comes in before the next tick is counted for the page it belongs to.
  // Returns true when the page has changed.
  function checkRoute() {
    if (location.pathname === state.routePath) return false;
    state.routePath = location.pathname;
    state.routeStart = Date.now();
    state.routeItems = 0;
    // The baked-in profile is for the page first loaded: it comes back only there.
    state.profile = samePath(location.pathname, state.loadPath) ? state.loadProfile : null;
    scheduleHealth();
    return true;
  }
  timers.push(setInterval(() => {
    // Cut off from the extension (it was updated or turned off): stop.
    if (hadRuntime && !(globalThis.chrome && chrome.runtime && chrome.runtime.id)) { retire('orphan'); return; }
    checkRoute();
  }, 1000));

  // ---------- health check ----------
  let healthTimer = null;
  function scheduleHealth() {
    clearTimeout(healthTimer);
    healthTimer = setTimeout(checkHealth, 12000);
  }
  function checkHealth() {
    if (!alive || checkRoute()) return; // a new page: its own check is scheduled
    const path = location.pathname;
    const expect = (R.expectVideos || []).some((rx) => new RegExp(rx).test(path));
    // Videos that arrived just before the address changed count for the new page.
    const gotVideos = state.routeItems > 0 || state.lastItemsAt >= state.routeStart - 2000;
    // On a profile page loaded directly, TikTok's baked-in data should describe
    // it. Only asked of an account whose videos came in: a page for an account
    // that does not exist, or is banned, has neither.
    const noProfile = state.hydration.arrived && !state.hydration.profile && samePath(path, state.loadPath) && /^\/@[^/]+\/?$/.test(path) && hasVideosBy(handleOf(path));
    const missing = expect && !gotVideos ? 'video data' : (noProfile ? 'profile details' : '');
    if (!missing) { state.health = { ok: true, message: '' }; return; }
    state.health = { ok: false, missing, message: `TikTok sent no ${missing} on this page (${path}). TikTok may have changed its site. Access for TikTok checks for a fix by itself and says so if one comes. If it still does not work, press F5 in a few minutes to reload the page.` };
    logHealth();
    try { chrome.runtime.sendMessage({ type: 'health', check: missing === 'video data' ? 'videos' : 'hydration', path, recipes: R.version, seen: [...state.seen.keys()].slice(-30) }); } catch (_) {}
    if (ui.open) announce(state.health.message);
  }
  // Whether any video by this @name has come in.
  function hasVideosBy(handle) {
    if (!handle) return false;
    const h = handle.toLowerCase();
    for (const c of state.collections.values()) for (const it of c.items.values()) if (it.author && it.author.uniqueId && String(it.author.uniqueId).toLowerCase() === h) return true;
    return false;
  }
  // Videos that come in after a "no video data" check (a slow page) clear that warning.
  function videosArrived() {
    if (!state.health.ok && state.health.missing === 'video data') state.health = { ok: true, message: '' };
  }
  async function logHealth() {
    const log = await store.get('healthLog', []);
    log.push({ t: new Date().toISOString(), path: location.pathname, siteRules: R.version, version: VERSION });
    store.set('healthLog', log.slice(-20));
  }

  // ---------- fixing TikTok's own page for NVDA ----------
  const DROP = new Set(['icon', 'browse', 'btn', 'button', 'container', 'wrapper', 'e2e', 'div', 'tux', 'flex', 'row', 'column', 'item', 'components', 'sidebar', 'clickable', 'a', 'span', 'svg', 'tuxtext', 'flexrow', 'flexcenter', 'flexcolumn', 'styled', 'new']);
  function humanize(name) {
    if (!name) return '';
    const words = String(name)
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .split(/[\s_\-]+/)
      .map((w) => w.toLowerCase())
      .filter((w) => w && !DROP.has(w) && !/^\d+$/.test(w));
    if (!words.length) return '';
    const s = words.join(' ');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  const emptyAltRx = () => new RegExp(R.emptyAlt || '^$', 'i');
  function meaningful(text) { const t = (text || '').trim(); return !!t && !emptyAltRx().test(t); }

  // True when node sits inside something hidden from NVDA within root. Root's
  // own aria-hidden does not count: a control TikTok hides keeps its own name
  // (and is left alone) for when TikTok shows it again.
  function hiddenWithin(node, root) {
    const h = node.closest('[aria-hidden="true"]');
    return !!h && h !== root && root.contains(h);
  }
  // The name a picture gives itself: aria-labelledby, aria-label, alt, or an svg's <title>.
  function imageName(img) {
    const by = (img.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)
      .map((id) => { const n = document.getElementById(id); return n ? n.textContent : ''; }).join(' ').trim();
    if (by) return by;
    const label = (img.getAttribute('aria-label') || '').trim();
    if (label) return label;
    if (img.tagName === 'IMG') return (img.getAttribute('alt') ?? img.getAttribute('title') ?? '').trim();
    const t = img.tagName.toLowerCase() === 'svg' ? img.querySelector(':scope > title') : null;
    return ((t && t.textContent) || img.getAttribute('title') || '').trim();
  }
  // The text a control shows NVDA: not text hidden from it, and not an svg's
  // insides (its name comes from imageName).
  function shownText(el) {
    let t = '';
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const p = n.parentElement;
      if (!p || p.closest('svg, style, script') || hiddenWithin(p, el)) continue;
      t += n.data;
    }
    return t.trim();
  }
  // Whether a control has a name NVDA can read.
  function hasName(el) {
    if (meaningful(el.getAttribute('aria-label'))) return true;
    if (el.getAttribute('aria-labelledby') || meaningful(el.getAttribute('title'))) return true;
    if (meaningful(shownText(el))) return true;
    for (const img of el.querySelectorAll('img, svg, [role="img"]')) {
      if (!hiddenWithin(img, el) && meaningful(imageName(img))) return true;
    }
    return false;
  }
  function accessibleNameEmpty(el) { return !hasName(el); }
  // A control's name, near enough to what NVDA reads, to pass on to another.
  function nameOf(el) {
    const own = imageName(el);
    const text = meaningful(own) ? own : shownText(el);
    const n = meaningful(text) ? text : ([...el.querySelectorAll('img, svg, [role="img"]')].map((i) => (hiddenWithin(i, el) ? '' : imageName(i))).find(meaningful) || '');
    return n.replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  // "Graphic, No description available": images whose description says nothing
  // are hidden from NVDA. A named icon inside a button or link is hidden only
  // when the control has its own label, so hiding it cannot change the name.
  // An icon that names the control (alone, or with its text) stays, so the
  // name keeps up when TikTok swaps the icon (Play to Pause) or adds a count.
  function quietImages() {
    for (const img of document.querySelectorAll('img:not([data-tta-q]), svg:not([data-tta-q]), [role="img"]:not([data-tta-q])')) {
      if (img.closest('#tta-host, #tta-jump')) continue;
      const desc = imageName(img);
      const named = meaningful(desc);
      if (named) {
        // A named picture TikTok has hidden (often only for now) is left alone and looked at again later.
        if (img.closest('[aria-hidden="true"]')) continue;
        if (img.tagName === 'IMG') continue;
        const control = img.parentElement && img.parentElement.closest('button, [role="button"], a[href], [role="link"], [role="tab"], [role="menuitem"]');
        if (!control) continue;
        // Part of the control's name: it stays, and is looked at again later.
        if (!meaningful(control.getAttribute('aria-label')) && !control.getAttribute('aria-labelledby')) continue;
      }
      if (img.tagName === 'IMG') img.setAttribute('alt', '');
      else img.setAttribute('aria-hidden', 'true');
      if (!named && img.getAttribute('role') === 'img' && img.tagName.toLowerCase() !== 'svg') img.setAttribute('role', 'presentation');
      img.setAttribute('data-tta-q', '1');
    }
  }

  function labelFor(el) {
    const tts = [el.getAttribute('data-tt'), ...[...el.querySelectorAll('[data-tt]')].slice(0, 3).map((n) => n.getAttribute('data-tt'))];
    for (const tt of tts) if (tt && R.labelsTT && R.labelsTT[tt]) return R.labelsTT[tt];
    const own = el.getAttribute('data-e2e');
    const inner = el.querySelector('[data-e2e]');
    const outer = el.parentElement && el.parentElement.closest('[data-e2e]');
    for (const e2e of [own, inner && inner.getAttribute('data-e2e'), outer && outer.getAttribute('data-e2e')]) {
      if (!e2e) continue;
      if (R.labels[e2e]) return R.labels[e2e];
      const h = humanize(e2e);
      if (h) return h;
    }
    const tt = el.getAttribute('data-tt') || (el.querySelector('[data-tt]') && el.querySelector('[data-tt]').getAttribute('data-tt'));
    if (tt) { const h = humanize(tt); if (h) return h; }
    if (el.tagName === 'A') {
      const href = el.getAttribute('href') || '';
      const v = href.match(/\/@([^/?]+)\/(video|photo)\/(\d+)/);
      if (v) return `Video by @${v[1]}`;
      const u = href.match(/\/@([^/?]+)/);
      if (u) return `Profile @${u[1]}`;
      if (/\/tag\//.test(href)) return 'Hashtag ' + decodeURIComponent(href.split('/tag/')[1] || '');
      if (/\/music\//.test(href)) return 'Sound';
    }
    return '';
  }

  // Our own little stylesheet for what we add to TikTok's page: hidden on
  // screen but in the page's flow (so moving to it scrolls its video into
  // view), and shown when it has keyboard focus.
  function addPageStyle() {
    if (document.getElementById('tta-page-style')) return;
    const s = document.createElement('style');
    s.id = 'tta-page-style';
    s.textContent = `[data-tta-card]{position:relative!important;display:block!important;width:1px!important;height:1px!important;margin:0 0 -1px 0!important;padding:0!important;overflow:hidden!important;clip-path:inset(50%)!important;white-space:nowrap!important;border:0!important}
[data-tta-card]:focus-within{width:auto!important;height:auto!important;margin:0!important;clip-path:none!important;white-space:normal!important;background:#000!important;color:#fff!important;padding:6px 10px!important;z-index:5!important;font:600 16px/1.4 system-ui,sans-serif!important}
[data-tta-card] a{color:inherit!important;text-decoration:underline!important}
[data-tta-card] h2,[data-tta-card] h3{font:inherit!important;margin:0!important}
[data-tta-card] p{margin:0!important;font-weight:400!important}
[data-tta-card] button{font:inherit!important;margin:2px 4px 2px 0!important;padding:2px 8px!important;background:#222!important;color:#fff!important;border:1px solid #fff!important;border-radius:4px!important}
[data-tta-feed]>[data-tta-card]{top:48px!important}
#tta-live{position:absolute!important;width:1px!important;height:1px!important;overflow:hidden!important;clip-path:inset(50%)!important;white-space:nowrap!important}`;
    (document.head || document.documentElement).append(s);
  }

  // A live region on TikTok's own page, for results of buttons pressed there.
  function pageAnnounce(text) {
    if (ui.open) { announce(text); return; }
    let r = document.getElementById('tta-live');
    if (!r) { r = document.createElement('div'); r.id = 'tta-live'; r.setAttribute('role', 'status'); r.setAttribute('aria-live', 'polite'); document.body.append(r); }
    r.textContent = '';
    setTimeout(() => { r.textContent = text; }, 60);
  }

  function cardVideoId(card) {
    for (const sel of R.cardIdFrom || []) {
      const n = card.matches(sel) ? card : card.querySelector(sel);
      if (!n) continue;
      const m = (n.getAttribute('href') || n.id || '').match(/(\d{15,})/);
      if (m) return m[1];
    }
    return null;
  }

  // Heading (caption as a link) + a line of numbers, first thing in a card or
  // row. On For You it also carries that video's own action buttons.
  function putCardHeading(container, id, level, titleText, numbers, href, feedIt) {
    let mark = container.querySelector(':scope > [data-tta-card]');
    const key = `${id}|${titleText}|${numbers}|${feedIt ? 'feed' : ''}`;
    // A heading made by the copy this one took over from (Access for TikTok was
    // just updated): the same video's heading is kept as it is and answers
    // this copy from now on, so the link or button that has focus keeps it.
    if (mark && !ownMarks.has(mark) && mark.getAttribute('data-tta-card') === id && mark.querySelector(':scope > :is(h2, h3) > a') && !!mark.querySelector(':scope > [data-tta-acts]') === !!feedIt) wireCard(mark, container, id, feedIt);
    if (mark && mark.getAttribute('data-tta-key') === key && ownMarks.has(mark)) return;
    // The same video with new words or numbers (after a Like, say): change them
    // where they are, so the button or link that has focus keeps it.
    const oldA = mark && mark.getAttribute('data-tta-card') === id ? mark.querySelector(':scope > :is(h2, h3) > a') : null;
    const oldP = oldA && mark.querySelector(':scope > p');
    if (oldA && oldP && !!mark.querySelector(':scope > [data-tta-acts]') === !!feedIt) {
      if (oldA.textContent !== titleText) oldA.textContent = titleText;
      oldA.href = href || '#';
      if (oldP.textContent !== numbers) oldP.textContent = numbers;
      if (feedIt) feedButtonWords(mark, feedIt);
      mark.setAttribute('data-tta-key', key);
      return;
    }
    if (!mark) {
      mark = document.createElement('div');
      try { container.insertBefore(mark, container.firstChild); } catch (_) { return; }
    }
    mark.setAttribute('data-tta-card', id);
    mark.setAttribute('data-tta-key', key);
    const h = document.createElement(level <= 2 ? 'h2' : 'h3');
    const a = document.createElement('a');
    a.href = href || '#';
    a.textContent = titleText;
    h.append(a);
    const p = document.createElement('p');
    p.textContent = numbers;
    const kids = [h, p];
    if (feedIt) {
      const it = feedIt;
      const b = (act, text) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = text; x.setAttribute('data-tta-act', act); return x; };
      const row = document.createElement('div');
      row.setAttribute('data-tta-acts', '1');
      row.append(
        b('like', likeWords(it)),
        b('comments', `Comments${it.stats.comments != null ? ', ' + it.stats.comments.toLocaleString('en-US') : ''}`),
        b('save', `Save${it.stats.saves != null ? ', ' + M.sayCount(it.stats.saves, 'save') : ''}`),
        b('share', 'Share: copy link'),
      );
      if (it.author.uniqueId && !(state.me && state.me.uniqueId === it.author.uniqueId)) row.append(b('follow', `Follow @${it.author.uniqueId}`));
      row.append(b('open', 'Open video page'));
      kids.push(row);
      setPressed(row.querySelector('[data-tta-act="like"]'), it.liked);
      setPressed(row.querySelector('[data-tta-act="save"]'), it.saved);
    }
    mark.replaceChildren(...kids);
    wireCard(mark, container, id, feedIt);
  }
  // What a heading's link and buttons do. Each answers only while this copy
  // runs (a newer copy that takes the heading over adds its own).
  const ownMarks = new WeakSet();
  function wireCard(mark, container, id, feedIt) {
    ownMarks.add(mark);
    const on = (n, fn) => { if (n) n.addEventListener('click', (e) => { if (!alive) return; e.preventDefault(); e.stopPropagation(); fn(); }); };
    on(mark.querySelector(':scope > :is(h2, h3) > a'), () => openView('video', findItem(id) ? { id } : { id, fetch: true }));
    if (!feedIt) return;
    const it = feedIt;
    const act = (name, fn) => on(mark.querySelector(`:scope > [data-tta-acts] > [data-tta-act="${name}"]`), fn);
    act('like', () => feedAction('like', container, it));
    act('comments', () => { openView('video', { id: it.id }); setTimeout(() => { const hh = ui.root && ui.root.getElementById('tta-cm-h'); if (hh) hh.focus(); }, 200); });
    act('save', () => feedAction('save', container, it));
    act('share', async () => { try { await navigator.clipboard.writeText(it.url); pageAnnounce('Link copied.'); } catch (_) { pageAnnounce('Could not copy the link.'); } });
    act('follow', () => feedAction('follow', container, it));
    act('open', () => openView('video', { id: it.id }));
  }
  // The words on a video's Like button, here and in the view. Its pressed
  // state says whether you like it; the words stay the same either way.
  const likeWords = (it) => `Like${it.stats.likes != null ? ', ' + M.sayCount(it.stats.likes, 'like') : ''}`;
  const saveWords = (it) => `Save to Favorites${it.stats.saves != null ? ', ' + M.sayCount(it.stats.saves, 'save') : ''}`;
  // A toggle button's state: pressed, not pressed, or (not known) neither.
  function setPressed(b, on) {
    if (!b) return;
    if (on === true || on === false) b.setAttribute('aria-pressed', on ? 'true' : 'false');
    else b.removeAttribute('aria-pressed');
  }
  function feedButtonWords(mark, it) {
    const set = (act, text) => { const b = mark.querySelector(`[data-tta-act="${act}"]`); if (b && b.textContent !== text) b.textContent = text; return b; };
    setPressed(set('like', likeWords(it)), it.liked);
    set('comments', `Comments${it.stats.comments != null ? ', ' + it.stats.comments.toLocaleString('en-US') : ''}`);
    setPressed(set('save', `Save${it.stats.saves != null ? ', ' + M.sayCount(it.stats.saves, 'save') : ''}`), it.saved);
  }

  function fixCards() {
    for (const spec of R.cards || []) {
      for (const card of document.querySelectorAll(spec.selector)) {
        const id = cardVideoId(card);
        if (!id) continue;
        const it = findItem(id);
        let t, nums;
        if (it) {
          t = M.title(it);
          const who = it.author.uniqueId && !(state.me && it.author.uniqueId === state.me.uniqueId) ? ` By @${it.author.uniqueId}.` : '';
          nums = (M.numbersLine(it) ? M.numbersLine(it) + '.' : '') + who;
        } else {
          const img = card.querySelector('img[alt]');
          const alt = img && img.getAttribute('alt');
          t = meaningful(alt) ? alt.trim().slice(0, 120) : 'Video';
          const v = card.querySelector(R.cardViews || '[data-e2e="video-views"]');
          nums = v ? `${v.textContent.trim()} views.` : '';
        }
        const link = card.querySelector('a[href*="/video/"], a[href*="/photo/"]');
        putCardHeading(card, id, spec.level || 3, t, nums, it ? it.url : (link ? link.href : `https://www.tiktok.com/video/${id}`), spec.feed && it ? it : null);
        if (spec.feed) {
          card.setAttribute('data-tta-feed', id);
          prepareScroller();
          // The video already at the top is the one playing.
          if (!activeFeedId && Math.abs(offsetInFeed(card)) < 40) activeFeedId = id;
        }
        if (spec.noisy) { const n = card.querySelector(spec.noisy); if (n && n.getAttribute('aria-label') !== spec.noisyLabel) n.setAttribute('aria-label', spec.noisyLabel); }
      }
    }
  }

  // ---------- For You as swipes ----------
  // TikTok's For You is one box (#column-list-container) holding a video per
  // screen; the video at the top of the box plays. Reaching a video's heading
  // (H, arrows, Tab, or NVDA reading on) moves the box to that video: a swipe.
  let activeFeedId = null;
  let ownScrollUntil = 0;
  let stepToken = 0;              // the latest move through TikTok's Next and Previous buttons
  function feedArticles() { return [...document.querySelectorAll('[data-tta-feed]')]; }
  function feedScroller() { return findFirst((R.feed && R.feed.scroller) || []); }
  // TikTok snaps the box to whole videos. A screen reader scrolls only far
  // enough to show a heading, and the snap would undo that before anyone saw
  // it, so snapping is off while swipes are on. We line the video up instead.
  function prepareScroller() {
    const c = feedScroller();
    if (!c) return null;
    const want = settings.swipePlay ? 'none' : '';
    if (c.style.getPropertyValue('scroll-snap-type') !== want) {
      if (want) c.style.setProperty('scroll-snap-type', want, 'important'); else c.style.removeProperty('scroll-snap-type');
    }
    return c;
  }
  function offsetInFeed(article, c) {
    c = c === undefined ? feedScroller() : c;
    return article.getBoundingClientRect().top - (c ? c.getBoundingClientRect().top : 0);
  }
  function articleAtTop() {
    let best = null, bestD = Infinity;
    for (const a of feedArticles()) { const d = Math.abs(offsetInFeed(a)); if (d < bestD) { best = a; bestD = d; } }
    return bestD < 40 ? best : null;
  }
  function feedIndex(article) { const m = ((R.feed && R.feed.indexFrom && article.id) || '').match(new RegExp(R.feed.indexFrom)); return m ? +m[1] : null; }
  // The last few swipes, for the diagnostics report (and tests).
  const swipeLog = [];
  function swipeTrace(line) {
    swipeLog.push(`${new Date().toISOString().slice(11, 19)} ${line}`);
    if (swipeLog.length > 20) swipeLog.shift();
    document.documentElement.setAttribute('data-tta-swipe', line);
  }
  function makeActive(article, why) {
    if (!article || !settings.swipePlay || ui.open || !article.isConnected) return;
    const id = article.getAttribute('data-tta-feed');
    const c = prepareScroller();
    const off = offsetInFeed(article, c);
    swipeTrace(`${why} ${id} off=${Math.round(off)} box=${c ? 'yes' : 'no'} active=${activeFeedId}`);
    if (id === activeFeedId && Math.abs(off) < 3) return;
    activeFeedId = id;
    if (c) {
      if (Math.abs(off) >= 3) {
        ownScrollUntil = Date.now() + 700;
        const top = Math.round(c.scrollTop + off);
        try { c.scrollTo({ top, behavior: 'instant' }); } catch (_) { c.scrollTop = top; }
      }
    } else {
      // No box found (TikTok changed it): fall back to TikTok's own
      // "Go to next video" and "Go to previous video" buttons.
      const cur = articleAtTop();
      const from = cur ? feedIndex(cur) : null, to = feedIndex(article);
      // A newer swipe (or a Like that brings its video up) cancels steps still waiting.
      const tok = ++stepToken;
      if (from != null && to != null && from !== to) {
        const steps = Math.min(Math.abs(to - from), 5);
        for (let i = 0; i < steps; i++) setTimeout(() => { if (tok !== stepToken) return; const b = findFirst(to > from ? R.feed.next : R.feed.prev); if (b && !b.disabled) b.click(); }, i * 700);
      } else { try { article.scrollIntoView({ block: 'start' }); } catch (_) {} }
    }
    // TikTok plays the video at the top by itself. If it has not after a
    // moment, play it ourselves and quiet the rest.
    setTimeout(() => {
      if (activeFeedId !== id || ui.open) return;
      const v = article.querySelector('video');
      if (v && v.paused) {
        for (const other of document.querySelectorAll('video')) if (other !== v && !(ui.root && ui.root.contains(other))) { try { other.pause(); } catch (_) {} }
        v.play().catch(() => {});
      }
    }, 1200);
  }
  document.addEventListener('focusin', (e) => {
    if (!alive) return;
    const card = e.target && e.target.closest && e.target.closest('[data-tta-card]');
    if (!card) return;
    const article = card.parentElement && card.parentElement.closest('[data-tta-feed]');
    if (article) makeActive(article, 'focus');
  }, true);
  // NVDA scrolls whatever its browse cursor reaches into view. When the
  // heading of a video that is not playing comes into view, play that video.
  function headingInView() {
    const c = feedScroller();
    const box = c ? c.getBoundingClientRect() : { top: 0, bottom: innerHeight };
    const mid = (box.top + box.bottom) / 2;
    let best = null, bestD = Infinity;
    for (const a of feedArticles()) {
      if (a.getAttribute('data-tta-feed') === activeFeedId) continue;
      const m = a.querySelector(':scope > [data-tta-card]');
      if (!m) continue;
      const r = m.getBoundingClientRect();
      if (r.bottom > box.top + 0.5 && r.top < box.bottom - 0.5) { const d = Math.abs((r.top + r.bottom) / 2 - mid); if (d < bestD) { best = a; bestD = d; } }
    }
    return best;
  }
  let scrollTimer = null, scrollPick = null;
  document.addEventListener('scroll', (e) => {
    if (!alive || !settings.swipePlay || ui.open || Date.now() < ownScrollUntil) return;
    const c = feedScroller();
    if (!c || (e.target !== c && e.target !== document)) return;
    // Take the heading at the first moment, before anything else moves.
    if (!scrollPick) scrollPick = headingInView();
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      const a = scrollPick; scrollPick = null;
      if (a && a.isConnected) makeActive(a, 'scroll');
      else { const top = articleAtTop(); if (top) activeFeedId = top.getAttribute('data-tta-feed'); }
    }, 250);
  }, { capture: true, passive: true });

  // The For You action bar belongs to the playing video. To act on one video,
  // bring it up whatever the swipe setting, wait until TikTok shows it (at the
  // top, no other video playing, TikTok's like count about its own), and only
  // then press TikTok's own button. If that cannot be proven, nothing is pressed.
  const feedArticle = (id) => (id ? document.querySelector(`[data-tta-feed="${cssEsc(id)}"]`) : null);
  const firstIn = (root, sels) => { for (const s of sels || []) { const n = root.querySelector(s); if (n) return n; } return null; };
  // Moves the feed box so this video is at its top (TikTok then plays it).
  function alignFeedTo(article, c) {
    const off = offsetInFeed(article, c);
    if (Math.abs(off) < 3) return;
    ownScrollUntil = Date.now() + 700;
    const top = Math.round(c.scrollTop + off);
    try { c.scrollTo({ top, behavior: 'instant' }); } catch (_) { c.scrollTop = top; }
  }
  async function bringUp(article) {
    const tok = ++stepToken; // steps still waiting from a swipe stop here
    activeFeedId = article.getAttribute('data-tta-feed');
    if (ui.open) ui.feedAt = activeFeedId;
    const c = prepareScroller();
    if (c) { alignFeedTo(article, c); return; }
    // No feed box: TikTok's Next and Previous buttons, one step at a time,
    // looking where the feed is after each.
    for (let i = 0; i < 12 && tok === stepToken; i++) {
      const cur = articleAtTop();
      if (cur === article) return;
      const from = cur ? feedIndex(cur) : null, to = feedIndex(article);
      if (from == null || to == null || from === to) { try { article.scrollIntoView({ block: 'start' }); } catch (_) {} return; }
      const b = findFirst(to > from ? R.feed.next : R.feed.prev);
      if (!b || b.disabled) return;
      b.click();
      for (let t = 0; t < 12 && articleAtTop() === cur; t++) await sleep(150);
    }
  }
  // TikTok's action bar for this video: its own, or the one shared bar (outside every video).
  function feedBarFor(article) {
    const sels = (R.feedBar && R.feedBar.bar) || [];
    for (const s of sels) { const b = article.querySelector(s); if (b) return { bar: b, own: true }; }
    for (const s of sels) for (const b of document.querySelectorAll(s)) if (!b.closest('[data-tta-feed], article')) return { bar: b, own: false };
    return null;
  }
  const otherVideoPlays = (article) => feedArticles().some((a) => a !== article && [...a.querySelectorAll('video')].some((v) => !v.paused && !v.ended));
  // "12.3K" -> 12300, and how coarse that is (100).
  function countFrom(text) {
    const m = String(text || '').replace(/,/g, '').trim().match(/^(\d+(?:\.\d+)?)\s*([KMB])?$/i);
    if (!m) return null;
    const unit = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] || '').toUpperCase()] || 1;
    return { n: Math.round(parseFloat(m[1]) * unit), step: unit / Math.pow(10, (m[1].split('.')[1] || '').length) };
  }
  // The bar's like count is about this video's own (when both are known).
  function barShowsVideo(bar, it) {
    const want = it && it.stats ? it.stats.likes : null;
    const el = firstIn(bar, R.feedBar.likeCount);
    const got = el ? countFrom(el.textContent) : null;
    if (want == null || !got) return true;
    return Math.abs(got.n - want) <= got.step + Math.max(10, want * 0.25);
  }
  // The @name a bar links to, if it shows one.
  function barAuthor(bar) {
    const a = bar.querySelector('a[href*="/@"]');
    const m = a && (a.getAttribute('href') || '').match(/\/@([^/?#]+)/);
    if (!m) return null;
    try { return decodeURIComponent(m[1]); } catch (_) { return m[1]; }
  }

  // TikTok's sign-in window, when it is showing.
  function signInShown() {
    const n = findFirst((R.actions && R.actions.loginPrompt) || (R.live && R.live.loginPrompt) || []);
    return n && n.getClientRects().length ? n : null;
  }
  // TikTok opened its sign-in window instead of doing what was asked. The view
  // would cover that window, so it closes.
  function signInNeeded() {
    forgetMe();
    if (ui.open) closeView({ forSignIn: true });
    pageAnnounce('TikTok wants you to sign in first.');
  }
  function setItemFacts(id, fn) { for (const c of state.collections.values()) { const x = c.items.get(String(id)); if (x) fn(x); } }
  // Presses TikTok's Like, Save or Follow button and works out what happened:
  // on or off (null when TikTok does not say), the new count, or TikTok's
  // sign-in window. The stored video is updated to match.
  async function pressAndCheck(kind, clickable, countEl, it) {
    const was = findItem(it.id) || it;
    const wasOn = kind === 'like' ? !!was.liked : kind === 'save' ? was.saved : null;
    const known = kind === 'like' ? was.stats.likes : kind === 'save' ? was.stats.saves : null;
    const pressedBefore = clickable.getAttribute('aria-pressed');
    const textBefore = (clickable.textContent || '').trim();
    const countBefore = countEl ? countEl.textContent.trim() : null;
    clickable.click();
    // Up to 3 seconds for TikTok to answer: the button, the count, its words,
    // or its sign-in window (that can take over a second to appear).
    const read = () => [clickable.isConnected ? clickable.getAttribute('aria-pressed') : null, countEl && countEl.isConnected ? countEl.textContent.trim() : null, clickable.isConnected ? (clickable.textContent || '').trim() : textBefore];
    for (const t0 = Date.now(); Date.now() - t0 < 3000;) {
      await sleep(250);
      const [p, c, t] = read();
      if ((p && p !== pressedBefore) || (c != null && c !== countBefore) || (kind === 'follow' && t !== textBefore) || signInShown()) break;
    }
    await sleep(300); // the count can follow the button a moment later
    const [pressedAfter, countAfter] = read();
    let on = null;
    if (pressedAfter && pressedBefore !== pressedAfter) on = pressedAfter === 'true';
    else if (countBefore != null && countAfter != null && countBefore !== countAfter) {
      const a = countFrom(countBefore), b = countFrom(countAfter);
      if (a && b && a.n !== b.n) on = b.n > a.n;
    } else if (kind === 'follow' && clickable.isConnected) {
      const t = (clickable.textContent || '').trim();
      if (t !== textBefore) { if (/following|friends/i.test(t)) on = true; else if (/^follow$/i.test(t)) on = false; }
    }
    if (on === null && signInShown()) return { signIn: true, on: null, count: null };
    // A big count ("12.3K") does not move for one like: ask TikTok about this video.
    if (on === null && kind === 'like') {
      const r = await ask('itemDetail', { id: it.id });
      const c = state.collections.get('This video');
      const fresh = r.ok && c && c.items.get(String(it.id));
      if (fresh && fresh.liked !== wasOn) on = fresh.liked;
    }
    if (on === null && signInShown()) return { signIn: true, on: null, count: null };
    let count = null;
    if (on !== null && (kind === 'like' || kind === 'save')) {
      const exact = countAfter && /^[\d,]+$/.test(countAfter) ? Number(countAfter.replace(/,/g, '')) : null;
      count = exact != null ? exact : known != null ? Math.max(0, known + (on === wasOn ? 0 : on ? 1 : -1)) : null;
      setItemFacts(it.id, (x) => {
        if (kind === 'like') { x.liked = on; if (count != null) x.stats.likes = count; } else { x.saved = on; if (count != null) x.stats.saves = count; }
      });
    }
    return { on, count };
  }
  function pressedWords(kind, res, it) {
    const who = it.author && it.author.uniqueId ? '@' + it.author.uniqueId : 'this account';
    const n = (one) => (res.count != null ? ' ' + M.sayCount(res.count, one) + '.' : '');
    const unsure = (what) => `Pressed ${what}, but TikTok did not confirm it. Check before pressing again.`;
    if (kind === 'like') return res.on === true ? `Liked.${n('like')}` : res.on === false ? `Like removed.${n('like')}` : unsure('Like');
    if (kind === 'save') return res.on === true ? `Saved to Favorites.${n('save')}` : res.on === false ? `Removed from Favorites.${n('save')}` : unsure('Save to Favorites');
    return res.on === true ? `Now following ${who}.` : res.on === false ? `No longer following ${who}.` : unsure(`Follow for ${who}`);
  }
  // The view's own Like, Save and Follow buttons follow what TikTok said.
  function viewActionButtons(it, kind, res) {
    if (!ui.open || ui.view !== 'video' || !ui.root || String(ui.ctx.id) !== String(it.id)) return;
    const like = ui.root.getElementById('tta-like');
    if (like) { const t = likeWords(it); if (like.textContent !== t) like.textContent = t; setPressed(like, it.liked); }
    const save = ui.root.getElementById('tta-save');
    if (save) { const t = saveWords(it); if (save.textContent !== t) save.textContent = t; setPressed(save, it.saved); }
    const follow = ui.root.getElementById('tta-follow');
    if (follow && kind === 'follow' && res && res.on !== null) setPressed(follow, res.on);
  }
  let acting = false; // one Like, Save, Follow or comment at a time
  async function feedAction(kind, article, it, say = pageAnnounce) {
    if (acting) { say('Still working on the last button. Try again in a moment.'); return; }
    acting = true;
    try { await feedPress(kind, article, it, say); } finally { acting = false; }
  }
  async function feedPress(kind, article, it, say) {
    const words = { like: 'Like', save: 'Save to Favorites', follow: 'Follow' }[kind];
    const notUp = 'Could not bring that video up. Nothing was pressed.';
    if (!article || !article.isConnected) { say('That video is no longer loaded. Nothing was pressed.'); return; }
    it = findItem(it.id) || it;
    await bringUp(article);
    let found = null, steady = 0;
    for (const t0 = Date.now(); Date.now() - t0 < 5000;) {
      const fb = feedBarFor(article);
      const ready = fb && (fb.own || (articleAtTop() === article && !otherVideoPlays(article) && barShowsVideo(fb.bar, it)));
      if (ready && ++steady >= 2) { found = fb; break; }
      if (!ready) steady = 0;
      await sleep(150);
    }
    if (!found) { say(feedBarFor(article) ? notUp : `TikTok's ${words} button was not found. Nothing was pressed.`); return; }
    const bar = found.bar;
    // Follow: when the bar names its account, it must be this video's.
    const shown = kind === 'follow' ? barAuthor(bar) : null;
    if (shown && it.author.uniqueId && shown.toLowerCase() !== String(it.author.uniqueId).toLowerCase()) { say(notUp); return; }
    const target = firstIn(bar, R.feedBar[kind]);
    if (!target) { say(`TikTok's ${words} button was not found. Nothing was pressed.`); return; }
    const outer = target.closest('button, [role="button"]');
    const clickable = outer && bar.contains(outer) ? outer : target;
    // Once more, right before pressing: the feed may have moved meanwhile.
    if (!found.own && (articleAtTop() !== article || otherVideoPlays(article))) { say(notUp); return; }
    const countEl = firstIn(bar, kind === 'like' ? R.feedBar.likeCount : kind === 'save' ? R.feedBar.saveCount : []);
    const res = await pressAndCheck(kind, clickable, countEl, it);
    if (res.signIn) { signInNeeded(); return; }
    const fresh = findItem(it.id) || it;
    const mark = article.querySelector(':scope > [data-tta-card]');
    if (mark) feedButtonWords(mark, fresh);
    viewActionButtons(fresh, kind, res);
    say(pressedWords(kind, res, it));
  }

  // TikTok Studio's posts table: a heading per post, numbers under it, and a
  // named "More actions" button. The posts also become a list in the view.
  function fixStudioRows() {
    const S = R.studioRows;
    if (!S || !location.pathname.startsWith('/tiktokstudio')) return;
    const cols = [...document.querySelectorAll(S.columns)].map((e) => e.textContent.trim().toLowerCase());
    const col = (name) => cols.findIndex((c) => c.startsWith(name)) - 1; // position inside the numbers cell
    // "3.3K" is a rounded number: kept for sorting and sums, and said as "about 3.3 thousand".
    const parse = (s) => String(s || '').replace(/,/g, '').match(/^([\d.]+)\s*([KMB])?$/i);
    const toN = (s) => { const x = parse(s); return x ? Math.round(parseFloat(x[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[(x[2] || '').toUpperCase()] || 1)) : null; };
    const rounded = (s) => { const x = parse(s); return !!(x && x[2]); };
    const items = [];
    for (const row of document.querySelectorAll(S.row)) {
      const more = row.querySelector(S.mustHave);
      const link = row.querySelector(S.link);
      if (!more || !link) continue;
      const m = (link.getAttribute('href') || '').match(/@([^/]+)\/(video|photo)\/(\d+)/);
      if (!m) continue;
      const cells = [...row.children].filter((c) => !c.hasAttribute('data-tta-card'));
      const lines = cells.map((c) => (c.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean));
      const firstCell = lines[0] || [];
      const dur = firstCell.find((s) => /^\d{1,2}:\d{2}$/.test(s));
      const caption = firstCell.filter((s) => s !== dur).join(' ');
      const nums = lines[1] || [];
      const privacy = nums[Math.max(0, col('privacy'))] || '';
      const it = {
        id: m[3], desc: caption, author: { uniqueId: m[1], nickname: null, verified: false, secUid: null }, hashtags: [],
        createTime: null, duration: dur ? (+dur.split(':')[0] * 60 + +dur.split(':')[1]) : null, isPhoto: m[2] === 'photo',
        stats: { views: toN(nums[col('views')]), likes: toN(nums[col('likes')]), comments: toN(nums[col('comments')]), shares: null, saves: null, reposts: null },
        approx: { views: rounded(nums[col('views')]), likes: rounded(nums[col('likes')]), comments: rounded(nums[col('comments')]) },
        playAddr: null, captions: [], music: {}, pinned: false, private: !!privacy && !/everyone/i.test(privacy), privacy, underReview: false, liked: false,
        url: `https://www.tiktok.com/@${m[1]}/${m[2]}/${m[3]}`, partial: true,
      };
      items.push(it);
      // TikTok's own data for this post, when we have it, gives the exact numbers.
      const exact = findItem(it.id);
      putCardHeading(row, it.id, 3, M.title(it), `${privacy ? privacy + '. ' : ''}${M.numbersLine(exact && !exact.partial ? exact : it)}.`, it.url);
      const label = `More actions: ${M.title(it, 60)}`;
      if (more.getAttribute('aria-label') !== label) { more.setAttribute('aria-label', label); more.setAttribute('data-tta-label', '1'); }
    }
    if (items.length) mergeStudio(items);
  }

  function mergeStudio(items) {
    checkRoute();
    const c = getCollection('My posts (Studio)');
    let added = 0;
    const credited = [];
    for (const it of items) {
      let full = null;
      for (const x of state.collections.values()) if (x.name !== 'My posts (Studio)' && x.items.has(it.id)) { full = x.items.get(it.id); break; }
      const stored = c.items.get(it.id);
      // TikTok's reply can leave the author out; the table's link names it.
      for (const x of [full, stored && !stored.partial ? stored : null]) {
        if (x && !x.author.uniqueId && it.author.uniqueId) { x.author = { ...x.author, uniqueId: it.author.uniqueId }; x.url = it.url; if (!credited.includes(x)) credited.push(x); }
      }
      const val = full ? { ...full, privacy: it.privacy, private: it.private } : (stored && !stored.partial ? stored : it);
      if (!c.items.has(it.id)) { c.order.push(it.id); added++; }
      c.items.set(it.id, val);
    }
    // Posts that now carry your name join "My videos" and its day-to-day numbers.
    const mine = state.me ? credited.filter((x) => x.author.uniqueId === state.me.uniqueId) : [];
    if (mine.length) {
      const m = getCollection('My videos');
      let more = 0;
      for (const x of mine) { if (!m.items.has(x.id)) { m.order.push(x.id); more++; } m.items.set(x.id, x); }
      m.updated = Date.now();
      rememberMine(mine);
      if (more) onCollectionGrew('My videos', more);
    }
    if (added) { c.updated = Date.now(); state.routeItems += added; videosArrived(); onCollectionGrew('My posts (Studio)', added); }
  }

  function fixPage() {
    if (!settings.fixPage) return;
    addPageStyle();
    try { quietImages(); } catch (_) {}
    try { fixCards(); } catch (_) {}
    try { fixStudioRows(); } catch (_) {}
    const els = document.querySelectorAll('button, [role="button"], a[href], [tabindex="0"]');
    for (const el of els) {
      if (el.closest('#tta-host, #tta-jump, [data-tta-card]')) continue;
      if (el.hasAttribute('data-tta-label')) continue;
      if (!accessibleNameEmpty(el)) continue;
      // An unnamed button inside a named one that Tab reaches is just its icon:
      // one stop, not two. It leaves the Tab order too, so Tab never lands on
      // something NVDA cannot read. When the named one cannot take focus, the
      // inner one is the way in: it keeps its place and gets the outer's name.
      // An inner one TikTok marks as its own (data-e2e, like a More menu inside
      // a video's link) does something of its own: Tab keeps it, with that name.
      const outer = el.parentElement && el.parentElement.closest('button, [role="button"], a[href]');
      const outerNamed = !!outer && !accessibleNameEmpty(outer);
      const outerTab = outerNamed && outer.tabIndex >= 0;
      const outerMark = outer && outer.getAttribute('data-e2e');
      const ownMark = outerTab && el.tabIndex >= 0 && [el, ...el.querySelectorAll('[data-e2e]')].some((n) => { const m = n.getAttribute('data-e2e'); return !!m && m !== outerMark; });
      const ownName = ownMark ? labelFor(el) : '';
      if (outerTab && !ownName) {
        el.setAttribute('aria-hidden', 'true');
        if (el.tabIndex >= 0) el.setAttribute('tabindex', '-1');
        el.setAttribute('data-tta-label', 'hidden');
        continue;
      }
      const label = ownName || (outerNamed && nameOf(outer)) || labelFor(el);
      if (label) { el.setAttribute('aria-label', label); el.setAttribute('data-tta-label', '1'); }
    }
    // Headings for NVDA's H key. A part that also matches its entry's "except"
    // stays as it is (on For You, TikTok repeats the playing video's caption
    // outside the videos: each video already has its one heading, ours).
    const feedHere = !!document.querySelector('[data-tta-feed]');
    for (const h of R.headings || []) {
      for (const el of document.querySelectorAll(h.selector)) {
        const ours = el.hasAttribute('data-tta-heading');
        let skip = !!el.closest('[data-tta-feed]'); // For You: one heading per video, ours
        if (!skip && h.except && feedHere) { try { skip = !!el.closest(h.except); } catch (_) {} }
        if (skip) {
          // Undo our heading, giving back the role and level it had before.
          if (ours) {
            let was = null; try { was = JSON.parse(el.getAttribute('data-tta-heading')); } catch (_) {}
            if (!Array.isArray(was)) was = [null, null];
            if (was[0] === null) el.removeAttribute('role'); else el.setAttribute('role', was[0]);
            if (was[1] === null) el.removeAttribute('aria-level'); else el.setAttribute('aria-level', was[1]);
            el.removeAttribute('data-tta-heading');
          }
          continue;
        }
        if (ours || el.getAttribute('role') === 'heading' || /^H[1-6]$/.test(el.tagName)) continue;
        const was = [el.getAttribute('role'), el.getAttribute('aria-level')];
        el.setAttribute('role', 'heading');
        el.setAttribute('aria-level', String(h.level));
        el.setAttribute('data-tta-heading', was[0] === null && was[1] === null ? '1' : JSON.stringify(was));
      }
    }
  }
  let fixTimer = null;
  const observer = new MutationObserver(() => {
    if (fixTimer) return;
    fixTimer = setTimeout(() => { fixTimer = null; try { fixPage(); } catch (_) {} }, 600);
  });

  // A jump button at the very top of every TikTok page, hidden until it has focus.
  function addJumpButton() {
    if (!settings.jumpButton || document.getElementById('tta-jump')) return;
    const host = document.createElement('div');
    host.id = 'tta-jump';
    const sr = host.attachShadow({ mode: 'open' });
    const css = document.createElement('style');
    css.textContent = `
      button{position:fixed;left:-10000px;top:0;z-index:2147483646;font:600 18px/1.3 system-ui,sans-serif;padding:10px 16px;background:#000;color:#fff;border:3px solid #ffd400;border-radius:6px}
      button:focus{left:8px;top:8px;outline:3px solid #ffd400;outline-offset:2px}`;
    const jb = document.createElement('button');
    jb.type = 'button';
    jb.textContent = `Access for TikTok: open the accessible view (${HOTKEY})`;
    sr.append(css, jb);
    // Opens what Alt+Shift+V opens (a LIVE page's chat). While the view is open
    // the button is set aside with the rest of the page; if it is reached anyway,
    // it only takes you back into the view, never replacing the screen you are on.
    sr.querySelector('button').addEventListener('click', () => { if (ui.open) { try { ui.title.focus(); } catch (_) {} return; } openView(startView()); });
    document.body.insertBefore(host, document.body.firstChild);
  }

  // ---------- the accessible view ----------
  const ui = { open: false, host: null, root: null, main: null, live: null, view: 'home', ctx: {}, lastFocus: null, inerted: [], player: null, history: [], resume: null, feedAt: null, aside: false };

  const CSS = `
    :host{all:initial}
    .wrap{position:fixed;inset:0;z-index:2147483647;background:#fff;color:#111;overflow:auto;font:18px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
    .inner{max-width:900px;margin:0 auto;padding:24px}
    h1{font-size:28px;margin:0 0 8px}
    h2{font-size:23px;margin:24px 0 8px}
    h3{font-size:20px;margin:20px 0 6px}
    p{margin:6px 0}
    ul{list-style:none;padding:0;margin:8px 0}
    li{margin:6px 0}
    li.text{padding:8px 10px;border-left:4px solid #ddd}
    button,.btn{font:inherit;display:block;width:100%;text-align:left;padding:10px 14px;border:2px solid #444;border-radius:8px;background:#f6f6f6;color:#111;cursor:pointer}
    button.inline{display:inline-block;width:auto;margin:4px 6px 4px 0}
    button:hover{background:#eaeaea}
    button:focus-visible,[tabindex]:focus-visible,input:focus-visible,video:focus-visible{outline:4px solid #0a58ca;outline-offset:2px}
    ul.menu{list-style:none;padding:0;margin:0}
    ul.menu li{padding:8px 12px;margin:2px 0;border:1px solid #888;border-radius:6px;cursor:pointer}
    ul.menu li:focus{outline:4px solid #0a58ca;outline-offset:1px}
    input[type=text],input[type=search]{font:inherit;padding:8px 10px;border:2px solid #444;border-radius:6px;width:60%}
    label{display:block;margin:8px 0}
    .warn{background:#fff3cd;border:2px solid #8a6d00;padding:10px;border-radius:8px}
    .player{margin:12px 0;padding:12px;border:2px solid #444;border-radius:8px}
    video{width:100%;max-height:60vh;background:#000;border-radius:6px}
    .keys{padding:10px;border:2px dashed #666;border-radius:8px;margin-top:8px}
    .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
    .row{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}
    .row button{width:auto}
    .item{padding:10px 0;border-bottom:1px solid #ccc}
    .item h3{margin:0 0 4px;font-size:20px}
    .item a,h3 a{color:#0b3d91;text-decoration:underline}
    .det{color:#444;font-size:16px}
    .comment{padding:8px 0 8px 12px;border-left:4px solid #ddd;margin:8px 0}
    .comment h4,.comment h5{margin:0;font-size:18px}
    .replies{margin-left:20px}
    textarea{font:inherit;width:100%;padding:8px;border:2px solid #444;border-radius:6px;box-sizing:border-box}
    @media (prefers-color-scheme: dark){
      .wrap{background:#111;color:#f2f2f2}
      button,.btn{background:#222;color:#f2f2f2;border-color:#bbb}
      button:hover{background:#333}
      li.text{border-left-color:#555}
      .warn{background:#3a3000;color:#fff;border-color:#e0c000}
      input[type=text],input[type=search],textarea{background:#222;color:#f2f2f2;border-color:#bbb}
      .item a,h3 a{color:#9cc3ff}
      .det{color:#bbb}
      .item{border-bottom-color:#444}
      .comment{border-left-color:#555}
    }`;

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'on') { for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn); }
      else if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) n.append(k.nodeType ? k : document.createTextNode(String(k)));
    return n;
  }
  const btn = (text, onClick, extra) => el('button', { type: 'button', on: { click: onClick }, ...(extra || {}) }, text);

  function announce(text) {
    if (!ui.live) return;
    ui.live.textContent = '';
    setTimeout(() => { ui.live.textContent = text; }, 60);
  }

  function ensureHost() {
    if (ui.host) return;
    const host = document.createElement('div');
    host.id = 'tta-host';
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;
    const wrap = el('div', { class: 'wrap', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tta-title' });
    const inner = el('div', { class: 'inner' });
    const title = el('h1', { id: 'tta-title', tabindex: '-1' }, 'Access for TikTok');
    const live = el('div', { role: 'status', 'aria-live': 'polite', class: 'sr' });
    const main = el('div');
    inner.append(title, main, live);
    wrap.append(inner);
    root.append(style, wrap);
    wrap.addEventListener('keydown', onViewKey);
    wrap.addEventListener('focusin', (e) => { ui.lastIn = e.target; });
    // TikTok's page can drop focus while the view is open (its sign-in window
    // clears focus as it opens): focus comes back to where it was. A mouse
    // click on plain text also drops focus; that is left alone.
    let pointerAt = 0;
    wrap.addEventListener('pointerdown', () => { pointerAt = Date.now(); }, true);
    wrap.addEventListener('focusout', (e) => {
      if (e.relatedTarget || Date.now() - pointerAt < 1000) return;
      const from = e.target;
      setTimeout(() => {
        if (!alive || !ui.open || !ui.aside || ui.root.activeElement || !from.isConnected || !ui.root.contains(from)) return;
        const a = document.activeElement;
        if (a && a !== document.body && a !== document.documentElement) return;
        try { from.focus(); } catch (_) {}
      }, 0);
    });
    ui.host = host; ui.root = root; ui.main = main; ui.live = live; ui.title = title;
  }

  function onViewKey(e) {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault(); e.stopPropagation();
      goBack();
      return;
    }
    // Keep TikTok's own keyboard shortcuts from firing underneath the view.
    e.stopPropagation();
  }

  // TikTok's page (the jump button too) is set aside while the view is open,
  // so Tab and NVDA's browse mode stay in the view. Called again while set
  // aside, it only adds what TikTok has added since, and never loses track.
  function setInert(on) {
    ui.aside = on;
    if (on) {
      for (const child of document.body.children) {
        if (child === ui.host) continue;
        if (!child.inert) { child.inert = true; ui.inerted.push(child); }
      }
    } else {
      for (const c of ui.inerted) c.inert = false;
      ui.inerted = [];
    }
  }

  // TikTok adds windows of its own while the view is open (its sign-in window
  // that pops up by itself, say): they are set aside too, so they cannot take
  // focus out of the view. One that took focus as it opened gives it back.
  const bodyWatch = new MutationObserver((recs) => {
    if (!alive || !ui.open || !ui.aside) return;
    const a = document.activeElement;
    const took = !!a && a !== document.body && recs.some((r) => [...r.addedNodes].some((n) => n.contains && n.contains(a)));
    setInert(true);
    if (!took) return;
    const t = [ui.lastIn, ui.main.querySelector('h2'), ui.title].find((x) => x && x.isConnected && ui.root.contains(x));
    try { if (t) t.focus(); } catch (_) {}
  });

  // While the view is open, TikTok's own videos stay quiet: paused, or on a
  // LIVE only muted, so the stream stays live. Closing the view puts back
  // what opening it quieted (ui.resume).
  function quietVideo(v, note) {
    const list = note ? ui.resume : null;
    const noted = () => list && list.some((x) => x.v === v);
    if (onLiveRoom()) {
      if (v.muted) return;
      if (list && !noted()) list.push({ v, mode: 'mute' });
      v.muted = true;
      return;
    }
    if (v.paused) return;
    if (list && !noted()) list.push({ v, mode: 'play' });
    try { v.pause(); } catch (_) {}
  }
  function guardPagePlay(e) {
    if (!alive || !ui.open || !settings.pausePage) return;
    const v = e.target;
    // A LIVE that starts while the view is open is heard again when it closes.
    if (v && v.tagName === 'VIDEO' && !(ui.root && ui.root.contains(v))) quietVideo(v, onLiveRoom());
  }
  document.addEventListener('play', guardPagePlay, true);
  // note: remember what was playing, to start it again on close (only when the view opens).
  function pausePageVideos(note) {
    if (!settings.pausePage) return;
    for (const v of document.querySelectorAll('video')) if (!(ui.root && ui.root.contains(v))) quietVideo(v, note);
  }
  function resumePage() {
    const list = ui.resume || [];
    ui.resume = null;
    const h = onLiveRoom() && liveHost();
    const ownLive = !!(h && state.me && h.toLowerCase() === String(state.me.uniqueId).toLowerCase());
    // On For You the video at the top plays, even when the feed moved meanwhile.
    const top = feedArticle(ui.feedAt);
    let feed = false;
    for (const x of list) {
      if (!x.v.isConnected) continue;
      if (x.mode === 'mute') { if (!ownLive) x.v.muted = false; continue; }
      if (top && x.v.closest('[data-tta-feed]')) { feed = true; continue; }
      x.v.play().catch(() => {});
    }
    const v = feed && top.querySelector('video');
    if (v && v.paused) v.play().catch(() => {});
  }

  // The element that has focus, inside shadow roots too (the jump button's own button).
  function deepActive() {
    let a = document.activeElement;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    return a && a !== document.body && a !== document.documentElement ? a : null;
  }

  function openView(view, ctx) {
    ensureHost();
    const wasOpen = ui.open;
    if (!wasOpen) {
      ui.lastFocus = deepActive();
      const top = articleAtTop();
      ui.feedAt = top ? top.getAttribute('data-tta-feed') : activeFeedId; // the For You video you are on
      ui.resume = [];
      document.body.append(ui.host);
      ui.open = true;
      setInert(true);
      try { bodyWatch.observe(document.body, { childList: true }); } catch (_) {}
      pausePageVideos(true);
    }
    // A screen opened from another (Alt+Shift+G, say) goes in the history, so
    // Escape comes back to it. The Go to menu itself is not kept: what you pick
    // there replaces it.
    show(view || 'home', ctx || {}, wasOpen && ui.view !== 'goto');
  }

  // forSignIn: TikTok's sign-in window has opened, and keeps focus.
  // quiet: the tab is in the background: nothing starts playing, focus is left alone.
  function closeView(opts) {
    if (!ui.open) return;
    stopPlayer();
    ui.open = false;
    bodyWatch.disconnect();
    setInert(false);
    ui.host.remove();
    ui.history = [];
    const back = ui.lastFocus;
    ui.lastFocus = null;
    if (opts && (opts.forSignIn || opts.quiet)) { ui.resume = null; ui.feedAt = null; return; }
    // For You: the feed goes back to the video you were on, if anything moved it (Load more, say).
    const article = feedArticle(ui.feedAt);
    const box = article && feedScroller();
    if (box) alignFeedTo(article, box);
    if (article && settings.swipePlay) activeFeedId = ui.feedAt;
    resumePage();
    ui.feedAt = null;
    // Focus goes back where you were: the control you came from, or on For
    // You the heading of the video you were on (with swipes on, never another
    // video's, which would move the feed).
    const otherVideo = (n) => { if (!settings.swipePlay) return false; const a = n.closest && n.closest('[data-tta-feed]'); return !!(a && article && a !== article); };
    const heading = article && article.querySelector(':scope > [data-tta-card] a');
    for (const t of [back && back.isConnected && !otherVideo(back) ? back : null, heading]) {
      if (!t) continue;
      try { t.focus({ preventScroll: true }); } catch (_) {}
      if (deepActive() === t) break;
    }
  }

  // The screen the view opens on: a LIVE page's chat, else the menu.
  function startView() { return onLiveRoom() ? 'livechat' : 'home'; }
  function toggleView() { ui.open ? closeView() : openView(startView()); }

  function show(view, ctx, push = true) {
    if (push && ui.open && ui.view) ui.history.push({ view: ui.view, ctx: ui.ctx });
    stopPlayer();
    ui.view = view; ui.ctx = ctx || {};
    ui.main.replaceChildren();
    const render = VIEWS[view] || VIEWS.home;
    const focusTarget = render(ui.main, ui.ctx);
    const target = focusTarget || ui.main.querySelector('h2') || ui.title;
    if (target && !target.hasAttribute('tabindex') && !/^(BUTTON|INPUT|A)$/.test(target.tagName)) target.setAttribute('tabindex', '-1');
    setTimeout(() => { try { target.focus(); } catch (_) {} }, 30);
  }

  function goBack() {
    const prev = ui.history.pop();
    if (prev) show(prev.view, prev.ctx, false);
    else closeView();
  }

  // Go to another TikTok page and open a view there once its data arrives.
  function goTo(url, pending, say) {
    announce(say || 'Opening TikTok page…');
    keepPending(url, pending || { view: 'home' }).then(() => location.assign(url));
  }
  // What to do on arrival is kept in this site's sessionStorage. LIVE Center
  // is another site with its own storage, so for it the background holds the
  // request for this tab until the new page asks for it.
  async function keepPending(url, pending) {
    const p = { ...pending, ts: Date.now() };
    let origin = location.origin;
    try { origin = new URL(url, location.href).origin; } catch (_) {}
    if (origin === location.origin || !hasChrome) { try { sessionStorage.setItem('tta-pending', JSON.stringify(p)); } catch (_) {} return; }
    try { sessionStorage.removeItem('tta-pending'); } catch (_) {}
    await new Promise((done) => {
      const t = setTimeout(done, 1500);
      try { chrome.runtime.sendMessage({ type: 'pending-set', origin, pending: p }, () => { void chrome.runtime.lastError; clearTimeout(t); done(); }); } catch (_) { clearTimeout(t); done(); }
    });
  }

  // ---------- views ----------
  const VIEWS = {};

  VIEWS.home = (main) => {
    const h2 = el('h2', null, 'Menu');
    main.append(h2);
    if (state.update) {
      main.append(el('p', { class: 'warn' }, `Version ${state.update.version} of Access for TikTok is ready. ${state.update.notes || ''}`),
        btn('Get the new version', () => window.open(state.update.url, '_blank', 'noopener')));
    }
    if (!state.health.ok) main.append(el('p', { class: 'warn' }, state.health.message));
    const who = state.signedIn === false ? 'Not signed in to TikTok.' : state.me ? `Signed in as @${state.me.uniqueId}.` : 'Not signed in, or TikTok has not said who you are yet.';
    main.append(el('p', null, `${describePage()} ${who}`));

    // What this page holds
    main.append(el('h3', null, 'On this page'));
    const here = el('ul');
    if (state.profile) {
      const p = state.profile;
      const bits = [p.nickname && p.nickname !== p.uniqueId ? `${p.nickname}, @${p.uniqueId}` : `@${p.uniqueId}`,
        M.sayCount(p.followers, 'follower'), `following ${(p.following ?? 0).toLocaleString('en-US')}`, M.sayCount(p.likes, 'like'), M.sayCount(p.videos, 'video')].filter(Boolean);
      here.append(el('li', { class: 'text' }, `Profile: ${bits.join(', ')}.${p.bio ? ' Bio: ' + p.bio : ''}`));
    }
    const cols = [...state.collections.values()].filter((c) => c.order.length).sort((a, b) => b.updated - a.updated);
    for (const c of cols) here.append(el('li', null, btn(`${c.name}: ${M.sayCount(c.order.length, 'video')}`, () => show('list', { name: c.name }))));
    const cmCount = [...state.comments.values()].reduce((n, m) => n + m.size, 0);
    if (cmCount) here.append(el('li', null, btn(`Comments: ${cmCount.toLocaleString('en-US')}`, () => show('comments', { videoId: videoIdFromRoute() }))));
    if (onLiveRoom()) here.append(el('li', null, btn('This LIVE: chat, reading aloud, write a message', () => show('livechat'))));
    here.append(el('li', null, btn('Read this page as text', () => show('reader'))));
    main.append(here);

    // Search
    main.append(el('h3', null, 'Search TikTok'));
    const q = el('input', { type: 'search', id: 'tta-q', 'aria-label': 'Search TikTok' });
    const doSearch = async () => {
      const term = q.value.trim();
      if (!term) return;
      announce(`Searching for ${term}…`);
      const r = await ask('search', { q: term, offset: 0 });
      const c = state.collections.get(`Search: ${term}`);
      if (r.ok && c && c.order.length) show('list', { name: `Search: ${term}` });
      else goTo(R.places.search + encodeURIComponent(term), { view: 'list', name: `Search: ${term}` });
    };
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
    main.append(el('div', { class: 'row' }, q, btn('Search', doSearch, { class: 'inline' })));

    // Places
    main.append(el('h3', null, 'Go to'));
    const go = el('ul');
    go.append(el('li', null, btn(`Every place on TikTok, by letter (${GOKEY})`, () => show('goto'))));
    const myUrl = state.me ? `https://www.tiktok.com/@${state.me.uniqueId}` : 'https://www.tiktok.com/profile';
    go.append(
      el('li', null, btn('My videos', () => (location.pathname.startsWith('/@' + (state.me && state.me.uniqueId)) && state.collections.get('My videos')) ? show('list', { name: 'My videos' }) : goTo(myUrl, { view: 'list', name: 'My videos' }))),
      el('li', null, btn('For You', () => goTo(R.places.forYou, { view: 'list', name: 'For You' }))),
      el('li', null, btn('Following', () => goTo(R.places.following, { view: 'list', name: 'Following' }))),
      el('li', null, btn('Explore', () => goTo(R.places.explore, { view: 'list', name: 'Explore' }))),
      el('li', null, btn('Studio: analytics', () => goTo(R.places.studioAnalytics, { view: 'reader' }))),
      el('li', null, btn('Studio: all comments on my videos', () => goTo(R.places.studioComments, { view: 'comments', videoId: null }))),
      el('li', null, btn('Studio: my posts', () => goTo(R.places.studioPosts, { view: 'list', name: 'My posts (Studio)' }))),
      el('li', null, btn('Post a video', () => show('post'))),
      el('li', null, btn('Go LIVE', () => show('live'))),
    );
    main.append(go);
    main.append(el('h3', null, 'This view'));
    main.append(el('div', { class: 'row' }, btn('Help and settings', () => show('help'), { class: 'inline' }), btn(`Close (Escape or ${HOTKEY})`, closeView, { class: 'inline' })));
    return h2;
  };

  // ---------- Go to: a letter for each part of TikTok ----------
  // Alt+Shift+G opens this menu on any TikTok page. A letter goes straight
  // there; arrows and Enter work too. The same places can get their own keys
  // on the browser's extension shortcuts page (SHORTCUTS_HOW).
  function placeList() {
    const me = state.me && state.me.uniqueId;
    const P = R.places;
    return [
      { key: 'f', name: 'For You', url: P.forYou },
      { key: 'o', name: 'Following', url: P.following },
      { key: 'r', name: 'Friends', url: P.friends },
      { key: 'e', name: 'Explore', url: P.explore },
      { key: 'p', name: me ? `My profile, @${me}` : 'My profile', url: me ? `https://www.tiktok.com/@${me}` : P.profile },
      { key: 'm', name: 'Messages', url: P.messages },
      { key: 'l', name: 'Watch LIVE', url: P.live },
      { key: 's', name: 'TikTok Studio home', url: P.studioHome },
      { key: 'v', name: 'Studio: my posts', url: P.studioPosts },
      { key: 'a', name: 'Studio: analytics', url: P.studioAnalytics },
      { key: 'c', name: 'Studio: comments on my videos', url: P.studioComments },
      { key: 'u', name: 'Upload a video', url: P.studioUpload },
      { key: 'g', name: 'LIVE: going LIVE, LIVE Center, my LIVE chat', live: true },
      { key: 't', name: 'Settings for my account', url: P.settings },
      { key: 'k', name: 'Search TikTok', search: true },
    ].filter((p) => p.search || p.live || p.url);
  }
  function goPlace(key) {
    const p = placeList().find((x) => x.key === key);
    if (!p) return false;
    if (p.live) { openView('live'); return true; }
    if (p.search) { openView('home'); setTimeout(() => { const q = ui.root && ui.root.getElementById('tta-q'); if (q) q.focus(); }, 80); return true; }
    const here = location.href.split(/[?#]/)[0].replace(/\/$/, '');
    if (here === p.url.split(/[?#]/)[0].replace(/\/$/, '')) {
      closeView();
      pageAnnounce(`Already on ${p.name}.`);
      return true;
    }
    if (ui.open) announce(`Going to ${p.name}…`); else pageAnnounce(`Going to ${p.name}…`);
    keepPending(p.url, { arrive: p.name }).then(() => location.assign(p.url));
    return true;
  }
  VIEWS.goto = (main) => {
    const h2 = el('h2', null, 'Go to');
    const menu = el('ul', { role: 'menu', 'aria-label': 'Places on TikTok', class: 'menu' });
    const items = placeList().map((p, i) => {
      const li = el('li', { role: 'menuitem', tabindex: i === 0 ? '0' : '-1', 'aria-keyshortcuts': p.key.toUpperCase(), 'data-key': p.key }, `${p.name} (${p.key.toUpperCase()})`);
      li.addEventListener('click', () => goPlace(p.key));
      return li;
    });
    menu.append(...items);
    const move = (to) => { const i = (to + items.length) % items.length; items.forEach((x, j) => x.setAttribute('tabindex', j === i ? '0' : '-1')); items[i].focus(); };
    menu.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const at = items.indexOf(e.target);
      if (e.key === 'ArrowDown') { e.preventDefault(); move(at + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(at - 1); }
      else if (e.key === 'Home') { e.preventDefault(); move(0); }
      else if (e.key === 'End') { e.preventDefault(); move(items.length - 1); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (at >= 0) goPlace(items[at].getAttribute('data-key')); }
      else if (/^[a-z]$/i.test(e.key)) { e.preventDefault(); if (!goPlace(e.key.toLowerCase())) announce(`Nothing on ${e.key.toUpperCase()}.`); }
    });
    main.append(h2, el('p', null, 'Press a letter to go there, or use the arrow keys and Enter. Escape goes back.'), menu);
    return items[0];
  };

  // After a Go to, say where we landed once TikTok has drawn the page.
  function sayArrival(name) {
    const tips = {
      'For You': 'Each video is a heading. H moves video to video, and the video you reach plays.',
      'Following': 'Each video is a heading. H moves video to video.',
      'Studio: my posts': 'Each post is a heading, with its numbers under it.',
    };
    setTimeout(() => pageAnnounce(`${name}. ${tips[name] || ''} ${HOTKEY} opens the accessible view.`.replace(/\s+/g, ' ').trim()), 2500);
  }

  function describePage() {
    const p = location.pathname;
    if (p === '/' || p.startsWith('/foryou')) return 'You are on For You.';
    if (p.startsWith('/following')) return 'You are on Following.';
    if (p.startsWith('/explore')) return 'You are on Explore.';
    if (p.startsWith('/search')) return `You are on search results for "${new URLSearchParams(location.search).get('q') || ''}".`;
    if (/\/(video|photo)\//.test(p)) return 'You are on a video page.';
    if (p.startsWith('/tiktokstudio/analytics')) return 'You are on TikTok Studio analytics.';
    if (p.startsWith('/tiktokstudio/comment')) return 'You are on TikTok Studio comments.';
    if (p.startsWith('/tiktokstudio/upload')) return 'You are on TikTok Studio upload.';
    if (p.startsWith('/tiktokstudio')) return 'You are in TikTok Studio.';
    if (onLiveRoom()) { const h = liveHost(); return h ? `You are on @${h}'s LIVE.` : 'You are on a TikTok LIVE.'; }
    if (p.startsWith('/@')) return `You are on @${p.slice(2).split('/')[0]}'s profile.`;
    if (p.startsWith('/live')) return 'You are on TikTok LIVE.';
    return `You are on ${p}.`;
  }

  const isMineList = (name) => name === 'My videos' || name === 'My posts (Studio)';

  VIEWS.list = (main, ctx) => {
    const c = state.collections.get(ctx.name);
    const items = c ? c.order.map((id) => c.items.get(id)) : [];
    const mine = isMineList(ctx.name);
    const h2 = el('h2', { id: 'tta-list-h' }, `${ctx.name}: ${M.sayCount(items.length, 'video')}`);
    main.append(h2);
    if (!items.length) main.append(el('p', null, state.health.ok ? 'Nothing yet. TikTok is still loading, or this page has no videos. Try Load more in a moment.' : state.health.message));
    if (mine && items.length) main.append(el('p', { id: 'tta-list-totals' }, totalsWords(items)));
    main.append(el('p', null, 'Each video is a heading: H moves between them, Enter opens one.'));
    const box = el('div', { id: 'tta-list' });
    items.forEach((it, i) => box.append(itemBlock(it, i, items.length, mine)));
    main.append(box);
    const row = el('div', { class: 'row' });
    row.append(btn('Load more', () => loadMore(ctx.name), { class: 'inline' }));
    if (refreshWay(ctx.name)) row.append(btn('Refresh numbers', () => refresh(ctx.name), { class: 'inline' }));
    row.append(btn('Back to menu', () => show('home'), { class: 'inline' }));
    main.append(row);
    ui.ctx.rendered = items.length;
    return h2;
  };

  // One video in a list: the caption as a heading (a link, so Enter opens it),
  // then views, likes and comments, then who, when and how long.
  function itemBlock(it, i, total, mine) {
    const a = el('a', { href: it.url }, M.title(it));
    a.addEventListener('click', (e) => { e.preventDefault(); show('video', { id: it.id, from: ui.ctx.name }); });
    const nums = M.numbersLine(it);
    return el('div', { class: 'item', 'data-id': it.id },
      el('h3', null, a),
      nums ? el('p', { class: 'nums' }, nums + '.') : null,
      el('p', { class: 'det' }, detWords(it, i, total, mine)));
  }
  const detWords = (it, i, total, mine) => `${M.detailsLine(it, { mine }) + (mine ? changeLine(it) : '')} Video ${i + 1} of ${total}.`.trim();
  function totalsWords(items) {
    // A number no video here has (Studio's table shows no shares or saves) is left out, not said as 0.
    const sum = (k) => (items.some((it) => it.stats[k] != null) ? items.reduce((n, it) => n + (it.stats[k] || 0), 0) : null);
    // A total that adds up any rounded number is itself only "about".
    const about = (k) => items.some((it) => it.approx && it.approx[k] && it.stats[k]);
    const keys = ['views', 'likes', 'comments', 'shares', 'saves'];
    return `Totals for these ${items.length}: ${M.sayStats(Object.fromEntries(keys.map((k) => [k, sum(k)])), Object.fromEntries(keys.map((k) => [k, about(k)])))}.`;
  }
  // New numbers for the videos already listed, changed where they are, so
  // focus and NVDA's place stay put.
  function updateListNumbers(name) {
    const c = state.collections.get(name);
    const box = ui.root && ui.root.getElementById('tta-list');
    if (!c || !box) return;
    const mine = isMineList(name);
    const total = c.order.length;
    c.order.forEach((id, i) => {
      const row = box.querySelector(`.item[data-id="${cssEsc(id)}"]`);
      const it = c.items.get(id);
      if (!row || !it) return;
      const nums = row.querySelector(':scope > p.nums');
      const t = M.numbersLine(it);
      if (nums && t && nums.textContent !== t + '.') nums.textContent = t + '.';
      else if (!nums && t) row.querySelector(':scope > h3').after(el('p', { class: 'nums' }, t + '.'));
      const det = row.querySelector(':scope > p.det');
      const d = detWords(it, i, total, mine);
      if (det && det.textContent !== d) det.textContent = d;
    });
    const tot = ui.root.getElementById('tta-list-totals');
    if (tot) tot.textContent = totalsWords(c.order.map((id) => c.items.get(id)).filter(Boolean));
  }

  function onCollectionGrew(name, added) {
    if (ui.open && ui.view === 'list' && ui.ctx.name === name && added > 0) {
      const c = state.collections.get(name);
      const box = ui.root.getElementById('tta-list');
      const h = ui.root.getElementById('tta-list-h');
      if (box) {
        const mine = isMineList(name);
        const total = c.order.length;
        for (let i = ui.ctx.rendered || 0; i < total; i++) box.append(itemBlock(c.items.get(c.order[i]), i, total, mine));
        ui.ctx.rendered = total;
        if (h) h.textContent = `${name}: ${M.sayCount(total, 'video')}`;
        announce(`${M.sayCount(added, 'more video')}. ${M.sayCount(total, 'video')} in the list now.`);
      }
    }
    checkPending();
  }

  // The fullest copy of a video we hold (Studio's table gives only a short one).
  function findItem(id) {
    let partial = null;
    for (const c of state.collections.values()) {
      const it = c.items.get(String(id));
      if (it && !it.partial) return it;
      if (it) partial = it;
    }
    return partial;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const findFirst = (sels) => { for (const s of sels || []) { const n = document.querySelector(s); if (n) return n; } return null; };
  // For an id inside a selector ("CSS" here is the view's stylesheet, so the browser's CSS.escape is reached through window).
  const cssEsc = (s) => (window.CSS && window.CSS.escape ? window.CSS.escape(String(s)) : String(s).replace(/["\\]/g, '\\$&'));

  // A video page laid out like YouTube's: title, player, actions, description, comments.
  VIEWS.video = (main, ctx) => {
    const it = findItem(ctx.id);
    if (!it || (it.partial && !ctx.fetched)) {
      const h = el('h2', null, it ? M.title(it) : 'Loading the video');
      main.append(h, el('p', null, 'Getting the details from TikTok…'), btn('Back', goBack));
      ask('itemDetail', { id: ctx.id }).then((r) => {
        if (ui.view !== 'video' || ui.ctx.id !== ctx.id) return;
        if (findItem(ctx.id) && !findItem(ctx.id).partial) show('video', { ...ctx, fetched: true }, false);
        else announce(r.ok ? 'TikTok sent no details for this video.' : 'Could not reach TikTok for this video.');
      });
      return h;
    }
    const mineVideo = state.me && it.author.uniqueId === state.me.uniqueId;
    const h2 = el('h2', null, M.title(it));
    main.append(h2);
    const by = it.author.uniqueId ? `By ${it.author.nickname && it.author.nickname !== it.author.uniqueId ? it.author.nickname + ', ' : ''}@${it.author.uniqueId}${it.author.verified ? ', verified' : ''}.` : '';
    main.append(el('p', null, [by, M.numbersLine(it) + '.', it.createTime ? `Posted ${M.sayDate(it.createTime)}.` : ''].filter(Boolean).join(' ')));
    const ch = changeLine(it).trim();
    if (ch) main.append(el('p', null, ch));

    // Player
    main.append(el('h3', null, 'Player'));
    if (it.isPhoto || !it.playAddr) {
      main.append(el('p', null, it.isPhoto ? 'This is a photo post. Open it on TikTok to hear its sound.' : 'TikTok did not send a playable address for this video. Use Open on TikTok.'));
    } else {
      const wrap = el('div', { class: 'player' });
      const video = el('video', { preload: 'metadata', playsinline: true, 'aria-label': 'Video' });
      video.src = it.playAddr;
      const keys = el('div', { class: 'keys', tabindex: '0', role: 'application', 'aria-label': 'Player keys. Space or K plays or pauses. Left or J, and Right or L, skip 5 seconds. Up and Down change the volume. Home goes back to the start. T says the time. C reads the current caption. Escape goes back.' }, 'Player keys: Tab here, then use Space, the arrows, J, K, L, Home, T and C.');
      const playBtn = btn('Play', () => togglePlay(), { class: 'inline' });
      wrap.append(video, el('div', { class: 'row' },
        playBtn,
        btn('Back 5 seconds', () => seek(-5), { class: 'inline' }),
        btn('Forward 5 seconds', () => seek(5), { class: 'inline' }),
        btn('Volume down', () => vol(-0.1), { class: 'inline' }),
        btn('Volume up', () => vol(0.1), { class: 'inline' }),
        btn('Say time', sayTime, { class: 'inline' })), keys);
      main.append(wrap);
      ui.player = { video, playBtn, cues: null, lastCue: -1 };
      video.addEventListener('play', () => { playBtn.textContent = 'Pause'; });
      video.addEventListener('pause', () => { playBtn.textContent = 'Play'; });
      video.addEventListener('ended', () => announce('Finished.'));
      video.addEventListener('error', () => announce('This video would not play here. Use Open on TikTok.'));
      video.addEventListener('timeupdate', speakCaptionIfOn);
      keys.addEventListener('keydown', (e) => {
        const k = e.key;
        if (k === ' ' || k === 'k') { e.preventDefault(); togglePlay(); }
        else if (k === 'ArrowLeft' || k === 'j') { e.preventDefault(); seek(-5); }
        else if (k === 'ArrowRight' || k === 'l') { e.preventDefault(); seek(5); }
        else if (k === 'ArrowUp') { e.preventDefault(); vol(0.1); }
        else if (k === 'ArrowDown') { e.preventDefault(); vol(-0.1); }
        else if (k === 't') { e.preventDefault(); sayTime(); }
        else if (k === 'c') { e.preventDefault(); sayCurrentCaption(); }
        else if (k === 'Home') { e.preventDefault(); video.currentTime = 0; announce('Start.'); }
      });
    }

    // Actions, like the row under a YouTube video
    main.append(el('h3', null, 'Actions'));
    const acts = el('div', { class: 'row' });
    const cmHeadingId = 'tta-cm-h';
    acts.append(
      btn(likeWords(it), () => doAction('like', it), { class: 'inline', id: 'tta-like', 'aria-pressed': it.liked ? 'true' : 'false' }),
      btn(`Comments${it.stats.comments != null ? ', ' + it.stats.comments.toLocaleString('en-US') : ''}`, () => { const h = ui.root.getElementById(cmHeadingId); if (h) h.focus(); }, { class: 'inline' }),
      btn('Share: copy link', async () => { try { await navigator.clipboard.writeText(it.url); announce('Link copied.'); } catch (_) { announce('Could not copy. The link is ' + it.url); } }, { class: 'inline' }),
      btn(saveWords(it), () => doAction('save', it), { class: 'inline', id: 'tta-save', 'aria-pressed': it.saved === true || it.saved === false ? String(it.saved) : null }),
    );
    if (!mineVideo && it.author.uniqueId) acts.append(btn(`Follow @${it.author.uniqueId}`, () => doAction('follow', it), { class: 'inline', id: 'tta-follow' }));
    if (it.author.secUid) acts.append(btn(mineVideo ? 'More of my videos' : `More videos by @${it.author.uniqueId}`, () => moreByAuthor(it), { class: 'inline' }));
    acts.append(btn('Open on TikTok', () => { closeView(); location.assign(it.url); }, { class: 'inline' }));
    main.append(acts);

    // Description
    main.append(el('h3', null, 'Description'));
    main.append(el('p', null, it.desc || 'No caption.'));
    const facts = el('ul');
    const add = (t) => t && facts.append(el('li', { class: 'text' }, t));
    add([M.sayCount(it.stats.shares, 'share'), M.sayCount(it.stats.saves, 'save')].filter(Boolean).join(', '));
    if (it.duration && !it.isPhoto) add(`Length ${M.sayDuration(it.duration)}`);
    if (it.music && it.music.title) add(`Sound: ${it.music.title}${it.music.author ? ' by ' + it.music.author : ''}`);
    if (it.hashtags && it.hashtags.length) add(`Hashtags: ${it.hashtags.map((t) => '#' + t).join(', ')}`);
    if (it.privacy) add(`Who can watch: ${it.privacy}`);
    main.append(facts);

    // Captions
    if (it.captions && it.captions.length) {
      main.append(el('h3', null, 'Captions'));
      const capOut = el('div');
      const readBox = el('input', { type: 'checkbox', id: 'tta-readcap' });
      readBox.checked = settings.readCaptions;
      readBox.addEventListener('change', () => { settings.readCaptions = readBox.checked; store.set('settings', settings); if (readBox.checked) loadCues(it); });
      main.append(
        el('label', null, readBox, ' Read captions aloud as the video plays'),
        btn('Show the captions as text', async () => {
          const cues = await loadCues(it);
          if (!cues) { capOut.replaceChildren(el('p', null, 'Could not load the captions.')); return; }
          const ul = el('ul');
          for (const c of cues) ul.append(el('li', { class: 'text' }, `${fmtTime(c.start)}: ${c.text}`));
          const h = el('h4', { tabindex: '-1' }, `${cues.length} caption lines (${it.captions[0].source === 'ASR' ? 'made automatically by TikTok' : 'from the creator'})`);
          capOut.replaceChildren(h, ul);
          h.focus();
        }),
        capOut);
      if (settings.readCaptions) loadCues(it);
    }

    // Comments
    const cmH = el('h3', { id: cmHeadingId, tabindex: '-1' }, 'Comments');
    const cmBox = el('div', { id: 'tta-cm' });
    main.append(cmH, cmBox);
    const write = el('textarea', { id: 'tta-write', rows: '3', 'aria-label': 'Write a comment' });
    main.append(el('h4', null, 'Write a comment'), write,
      el('div', { class: 'row' },
        btn('Post comment', () => { const t = write.value.trim(); if (!t) { announce('Write something first.'); write.focus(); return; } doAction('comment', it, t); }, { class: 'inline' }),
        btn('Load more comments', () => loadComments(it.id, true), { class: 'inline' }),
        btn('Back', goBack, { class: 'inline' })));
    renderComments(it.id);
    const have = state.comments.get(it.id);
    if (!have || !have.size) loadComments(it.id, false);
    return h2;
  };

  // Comments: the author's name is a heading (H jumps comment to comment),
  // then what they said, then likes, replies and when. Comments and replies
  // that arrive are added where they belong, and nothing already shown is
  // drawn again, so focus and NVDA's place stay where they are.
  function renderComments(videoId) {
    const none = { top: [], replies: [] };
    if (!ui.root) return none;
    const box = ui.root.getElementById('tta-cm');
    const h = ui.root.getElementById('tta-cm-h');
    if (!box) return none;
    const it = findItem(videoId);
    const map = state.comments.get(String(videoId));
    const { top } = commentTree(map);
    const cur = state.cursors.get('comments:' + videoId);
    const total = cur && cur.total != null ? cur.total : (it && it.stats.comments);
    const t = `Comments: ${top.length.toLocaleString('en-US')} loaded${total != null ? ' of ' + Number(total).toLocaleString('en-US') : ''}`;
    if (h && h.textContent !== t) h.textContent = t;
    if (!top.length) { if (!box.firstChild) box.append(el('p', { 'data-empty': '1' }, 'No comments loaded yet.')); return none; }
    for (const p of box.querySelectorAll(':scope > p[data-empty]')) p.remove();
    return syncComments(box, map, it);
  }

  function commentTree(map) {
    const all = map ? [...map.values()] : [];
    const kids = new Map();
    for (const c of all) if (c.parentId) { if (!kids.has(c.parentId)) kids.set(c.parentId, []); kids.get(c.parentId).push(c); }
    return { top: all.filter((c) => !c.parentId), kids };
  }
  const commentHeading = (blk) => (blk ? blk.querySelector(':scope > h4, :scope > h5') : null);
  // Adds to box the comments not shown yet: new ones at the end, replies under
  // their comment. Returns the blocks added.
  function syncComments(box, map, it) {
    const { top, kids } = commentTree(map);
    const added = { top: [], replies: [] };
    for (const c of top) {
      const blk = box.querySelector(`:scope > .comment[data-cid="${cssEsc(c.id)}"]`);
      if (!blk) { const b = commentBlock(c, it, kids.get(c.id) || [], 4); box.append(b); added.top.push(b); continue; }
      added.replies.push(...syncReplies(blk, c, it, kids.get(c.id) || []));
    }
    return added;
  }
  function syncReplies(blk, c, it, replies) {
    const out = [];
    let inner = blk.querySelector(':scope > .replies');
    const more = blk.querySelector(':scope > button[data-replies-for]');
    for (const r of replies) {
      if (inner && inner.querySelector(`:scope > .comment[data-cid="${cssEsc(r.id)}"]`)) continue;
      if (!inner) { inner = el('div', { class: 'replies' }); blk.insertBefore(inner, more); }
      const rb = commentBlock(r, it, [], 5);
      inner.append(rb); out.push(rb);
    }
    // "Show N replies" says how many are left, and goes once all are here.
    const left = c.replies ? c.replies - replies.length : 0;
    if (left > 0) {
      const t = repliesWords(c, left);
      if (!more) blk.append(repliesButton(c, it, left));
      else if (more.textContent !== t) more.textContent = t;
    } else if (more) {
      // Focus on it moves to the first new reply (or the comment) before it goes.
      if (ui.root && ui.root.activeElement === more) { try { (commentHeading(out[0]) || commentHeading(blk)).focus(); } catch (_) {} }
      more.remove();
    }
    return out;
  }

  const commentWho = (c) => c.author.nickname || (c.author.uniqueId ? '@' + c.author.uniqueId : 'Someone');
  function commentBlock(c, it, replies, level) {
    const who = commentWho(c);
    const tags = [];
    if (it && c.author.uniqueId && c.author.uniqueId === it.author.uniqueId) tags.push('creator');
    if (c.pinned) tags.push('pinned');
    if (c.likedByCreator) tags.push('liked by creator');
    const meta = [M.sayCount(c.likes || 0, 'like'), c.replies ? M.sayCount(c.replies, 'reply', 'replies') : null, M.sayDate(c.createTime)].filter(Boolean).join('. ');
    const block = el('div', { class: 'comment', 'data-cid': c.id },
      el(level === 4 ? 'h4' : 'h5', { tabindex: '-1' }, who + (tags.length ? ` (${tags.join(', ')})` : '')),
      el('p', null, c.text),
      el('p', { class: 'det' }, meta + '.'));
    if (replies.length) {
      const inner = el('div', { class: 'replies' });
      for (const r of replies) inner.append(commentBlock(r, it, [], 5));
      block.append(inner);
    }
    if (c.replies && replies.length < c.replies && level === 4) block.append(repliesButton(c, it, c.replies - replies.length));
    return block;
  }
  const repliesWords = (c, left) => `Show ${M.sayCount(left, 'reply', 'replies')} to ${commentWho(c)}`;
  let loadingReplies = 0; // replies asked for with the button: they announce themselves
  function repliesButton(c, it, left) {
    const b = btn(repliesWords(c, left), async () => {
      const blk = b.closest('.comment');
      const had = new Set([...blk.querySelectorAll(':scope > .replies > .comment')].map((x) => x.getAttribute('data-cid')));
      announce('Loading replies…');
      const curR = state.cursors.get('replies:' + c.id);
      loadingReplies++;
      let r;
      try { r = await ask('replies', { id: c.videoId || (it && it.id), cid: c.id, cursor: curR && curR.cursor || 0 }); } finally { loadingReplies--; }
      if (!blk.isConnected) return;
      const fresh = [...blk.querySelectorAll(':scope > .replies > .comment')].filter((x) => !had.has(x.getAttribute('data-cid')));
      // Focus moves to the first new reply, unless you have moved on meanwhile.
      const ae = ui.root && ui.root.activeElement;
      if (fresh.length && (!ae || ae === b)) { try { commentHeading(fresh[0]).focus(); } catch (_) {} }
      else if (!ae) { try { commentHeading(blk).focus(); } catch (_) {} }
      announce(!r.ok ? 'Could not load the replies.' : fresh.length ? `${M.sayCount(fresh.length, 'reply', 'replies')} loaded.` : 'No more replies came.');
    }, { class: 'inline', 'data-replies-for': c.id });
    return b;
  }

  // more: Load more comments was pressed; focus then goes to the first new one.
  async function loadComments(videoId, more) {
    const cur = state.cursors.get('comments:' + videoId);
    if (more && cur && !cur.hasMore) { announce('That is all the comments.'); return; }
    announce(more ? 'Loading more comments…' : 'Loading comments…');
    const box = ui.root && ui.root.getElementById('tta-cm');
    const had = new Set(box ? [...box.querySelectorAll(':scope > .comment')].map((x) => x.getAttribute('data-cid')) : []);
    const size = () => (state.comments.get(String(videoId)) ? state.comments.get(String(videoId)).size : 0);
    const before = size();
    const r = await ask('comments', { id: videoId, cursor: more && cur ? cur.cursor || 0 : 0 });
    if (!ui.open || ui.view !== 'video' || String(ui.ctx.id) !== String(videoId)) return;
    renderComments(videoId);
    const after = size();
    if (!r.ok) { announce('Could not load comments from TikTok.'); return; }
    if (more && box && box.isConnected) {
      const first = [...box.querySelectorAll(':scope > .comment')].find((x) => !had.has(x.getAttribute('data-cid')));
      if (first) { try { commentHeading(first).focus(); } catch (_) {} }
    }
    announce(after > before ? `${M.sayCount(after - before, more ? 'more comment' : 'comment')}${more ? '.' : ' loaded.'}` : 'No more comments.');
  }

  async function moreByAuthor(it) {
    const name = state.me && it.author.uniqueId === state.me.uniqueId ? 'My videos' : `Videos by @${it.author.uniqueId}`;
    const cur = state.cursors.get('posts:' + it.author.secUid);
    announce('Loading videos…');
    await ask('userPosts', { secUid: it.author.secUid, cursor: cur && cur.cursor || 0 });
    show('list', { name });
  }

  // Like, Save, Follow and Comment press TikTok's own buttons, then check what
  // changed and say so. Nothing is pressed without you. On For You the video
  // is right there in the feed, so Like, Save and Follow happen in place and
  // the feed keeps your place; otherwise they happen on the video's own page.
  async function doAction(kind, it, text) {
    if (acting) { announce('Still working on the last button. Try again in a moment.'); return; }
    const here = videoIdFromRoute() === it.id;
    const article = !here && kind !== 'comment' ? feedArticle(it.id) : null;
    if (article && article.isConnected) {
      acting = true;
      try { await feedPress(kind, article, it, announce); } finally { acting = false; }
      return;
    }
    if (!here) {
      const why = kind === 'comment' && feedArticles().length ? 'Posting a comment opens this video\'s own page. For You starts over when you come back.' : null;
      goTo(it.url, { view: 'video', id: it.id, action: kind, text: text || null }, why);
      return;
    }
    const words = { like: 'Like', save: 'Save to Favorites', follow: 'Follow', comment: 'Post comment' }[kind];
    // Where focus goes back to in the view when TikTok's page is set aside again.
    const back = ui.root && ui.root.activeElement;
    let focusTo = null, placed = back;
    const home = () => {
      if (!ui.open) return;
      setInert(true);
      // Moved on while TikTok answered (Tab, or Escape to another screen)? Focus stays where you are.
      const now = ui.root.activeElement;
      if (now && now !== placed) return;
      const t = [focusTo, back, ui.root.getElementById(kind === 'comment' ? 'tta-write' : 'tta-cm-h'), ui.main.querySelector('h2'), ui.title].find((x) => x && x.isConnected && ui.root.contains(x));
      if (t && now !== t) { try { t.focus(); } catch (_) {} }
      if (t && ui.root.activeElement === t) placed = t;
    };
    acting = true;
    setInert(false);
    try {
      if (kind === 'comment') {
        let box = findFirst(R.actions.commentBox);
        if (box && !box.isContentEditable && !/^(TEXTAREA|INPUT)$/.test(box.tagName)) box = box.querySelector('[contenteditable="true"], textarea') || box;
        if (!box && signInShown()) { signInNeeded(); return; }
        if (!box && state.signedIn === false) { announce('TikTok wants you to sign in before you can comment. Nothing was posted.'); return; }
        if (!box) { announce('TikTok\'s comment box was not found on this page. Nothing was posted.'); return; }
        try { box.focus(); } catch (_) {}
        if (document.activeElement !== box && !box.contains(document.activeElement)) { announce('TikTok\'s comment box would not take your text. Nothing was posted.'); return; }
        // Replace whatever is in TikTok's box (an earlier try may have left text there), never add to it.
        const boxText = () => normText(box.isContentEditable ? (box.innerText || box.textContent) : box.value);
        const selectAll = () => { if (box.isContentEditable) { const r = document.createRange(); r.selectNodeContents(box); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); } else box.select(); };
        const clearBox = () => { try { box.focus(); selectAll(); document.execCommand('delete', false, null); } catch (_) {} };
        selectAll();
        document.execCommand('insertText', false, text);
        await sleep(400);
        if (boxText() !== normText(text)) { clearBox(); announce('Could not put your comment in TikTok\'s comment box. Nothing was posted. Your text is still in Write a comment.'); return; }
        const post = findFirst((R.actions && R.actions.commentPost) || ['[data-e2e="comment-post"]']);
        if (!post) { clearBox(); announce('TikTok\'s Post button was not found. Nothing was posted. Your text is still in Write a comment.'); return; }
        const same = (c) => normText(c.text) === normText(text) && (!state.me || c.author.uniqueId === state.me.uniqueId);
        const had = new Set([...(state.comments.get(String(it.id)) || new Map()).values()].filter(same).map((c) => c.id));
        (post.closest('button, [role="button"]') || post).click();
        // Back to the view at once, while TikTok posts: its box is set aside again.
        try { box.blur(); } catch (_) {}
        home();
        await sleep(2500);
        if (signInShown()) { signInNeeded(); return; }
        await ask('comments', { id: it.id, cursor: 0 });
        const mine = [...(state.comments.get(String(it.id)) || new Map()).values()].find((c) => same(c) && !had.has(c.id));
        if (!mine && signInShown()) { signInNeeded(); return; }
        renderComments(it.id);
        if (!ui.open) return;
        if (mine) {
          const w = ui.root.getElementById('tta-write');
          if (w && normText(w.value) === normText(text)) w.value = '';
          const blk = ui.root.querySelector(`#tta-cm .comment[data-cid="${cssEsc(mine.id)}"]`);
          focusTo = commentHeading(blk) || ui.root.getElementById('tta-cm-h');
          home();
          announce('Comment posted.');
        } else announce('Pressed Post, but your comment is not in the list yet. Check before posting again.');
        return;
      }
      const target = findFirst(R.actions[kind]);
      if (!target) { announce(`TikTok's ${words} button was not found on this page. Nothing was pressed.`); return; }
      const clickable = target.closest('button, [role="button"]') || target;
      const countEl = kind === 'like' ? findFirst(R.actions.likeCount) : kind === 'save' ? findFirst(R.actions.saveCount || []) : null;
      const res = await pressAndCheck(kind, clickable, countEl, it);
      if (res.signIn) { signInNeeded(); return; }
      viewActionButtons(findItem(it.id) || it, kind, res);
      announce(pressedWords(kind, res, it));
    } finally {
      acting = false;
      home();
    }
  }

  async function loadCues(it) {
    if (ui.player && ui.player.cues) return ui.player.cues;
    const cap = it.captions.find((c) => /eng/i.test(c.lang || '')) || it.captions[0];
    try {
      const r = await fetch(cap.url);
      const cues = M.parseVtt(await r.text());
      if (ui.player) ui.player.cues = cues;
      return cues;
    } catch (_) { return null; }
  }
  function fmtTime(s) { s = Math.max(0, Math.floor(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
  function togglePlay() {
    const p = ui.player; if (!p) return;
    if (p.video.paused) p.video.play().catch(() => announce('This video would not play here. Use Open on TikTok.'));
    else { p.video.pause(); announce('Paused at ' + fmtTime(p.video.currentTime) + '.'); }
  }
  function seek(d) { const p = ui.player; if (!p) return; p.video.currentTime = Math.max(0, Math.min((p.video.duration || 0), p.video.currentTime + d)); announce(fmtTime(p.video.currentTime)); }
  function vol(d) { const p = ui.player; if (!p) return; p.video.volume = Math.max(0, Math.min(1, Math.round((p.video.volume + d) * 10) / 10)); p.video.muted = false; announce(`Volume ${Math.round(p.video.volume * 100)} percent`); }
  function sayTime() { const p = ui.player; if (!p) return; announce(`${fmtTime(p.video.currentTime)} of ${fmtTime(p.video.duration || 0)}`); }
  function cueAt(t) { const p = ui.player; if (!p || !p.cues) return -1; return p.cues.findIndex((c) => t >= c.start && t <= c.end); }
  function sayCurrentCaption() { const p = ui.player; if (!p) return; if (!p.cues) { announce('Captions are loading.'); return; } const i = cueAt(p.video.currentTime); announce(i >= 0 ? p.cues[i].text : 'No caption right now.'); }
  function speakCaptionIfOn() {
    const p = ui.player; if (!p || !settings.readCaptions || !p.cues) return;
    const i = cueAt(p.video.currentTime);
    if (i >= 0 && i !== p.lastCue) { p.lastCue = i; announce(p.cues[i].text); }
  }
  function stopPlayer() {
    if (ui.player) { try { ui.player.video.pause(); ui.player.video.removeAttribute('src'); ui.player.video.load(); } catch (_) {} }
    ui.player = null;
  }

  // All the comments that have arrived, grouped by video (TikTok Studio's
  // comments page fills this with comments on every one of your videos).
  // Comments that arrive later are added in place (see onCommentsGrew).
  const commentKeys = (ctx) => (ctx.videoId ? [String(ctx.videoId)] : [...state.comments.keys()]);
  const shownCommentCount = (ctx) => commentKeys(ctx).reduce((n, k) => n + (state.comments.get(k) || new Map()).size, 0);
  VIEWS.comments = (main, ctx) => {
    const count = shownCommentCount(ctx);
    const h2 = el('h2', { id: 'tta-cms-h' }, `Comments: ${count.toLocaleString('en-US')} loaded`);
    const list = el('div', { id: 'tta-cms' });
    if (!count) list.append(el('p', { 'data-empty': '1' }, 'No comments have arrived yet. TikTok may still be loading them; try Load more.'));
    main.append(h2, list);
    syncCommentsView(list, ctx);
    ctx.rendered = count;
    ctx.wantNew = false;
    main.append(el('div', { class: 'row' }, btn('Load more comments', () => moreComments(ctx), { class: 'inline' }), btn('Back', goBack, { class: 'inline' })));
    return h2;
  };
  // One group per video: "On: <video>", then its comments.
  function syncCommentsView(list, ctx) {
    const added = { top: [], replies: [] };
    for (const k of commentKeys(ctx)) {
      const map = state.comments.get(k);
      if (!map || !map.size) continue;
      const it = findItem(k);
      let g = list.querySelector(`:scope > [data-vid="${cssEsc(k)}"]`);
      if (!g) {
        const a = el('a', { href: it ? it.url : '#' }, it ? M.title(it, 90) : (k === 'all' ? 'this page' : 'a video'));
        a.addEventListener('click', (e) => { e.preventDefault(); if (k !== 'all') show('video', { id: k }); });
        g = el('div', { 'data-vid': k }, el('h3', null, 'On: ', a));
        list.append(g);
      }
      const r = syncComments(g, map, it);
      added.top.push(...r.top); added.replies.push(...r.replies);
    }
    if (added.top.length || added.replies.length) for (const p of list.querySelectorAll(':scope > p[data-empty]')) p.remove();
    return added;
  }
  // Load more on the comments screen. Focus goes to the first new comment.
  async function moreComments(ctx) {
    const before = shownCommentCount(ctx);
    ctx.wantNew = true;
    const nothing = (say) => { if (ui.open && ui.ctx === ctx && shownCommentCount(ctx) === before) { ctx.wantNew = false; announce(say); } };
    if (ctx.videoId) {
      const cur = state.cursors.get('comments:' + ctx.videoId);
      if (cur && !cur.hasMore) { ctx.wantNew = false; announce('That is all the comments.'); return; }
      announce('Loading more comments…');
      const r = await ask('comments', { id: ctx.videoId, cursor: cur ? cur.cursor || 0 : 0 });
      nothing(r.ok ? 'No more comments.' : 'Could not load comments from TikTok.');
      return;
    }
    loadMore(null);
    setTimeout(() => nothing('No more comments came. TikTok may have no more, or try again.'), 5000);
  }

  function onCommentsGrew() {
    if (ui.open && ui.view === 'video') renderComments(ui.ctx.id);
    else if (ui.open && ui.view === 'comments' && ui.root) {
      const list = ui.root.getElementById('tta-cms');
      if (list) {
        const added = syncCommentsView(list, ui.ctx);
        const count = shownCommentCount(ui.ctx);
        const h = ui.root.getElementById('tta-cms-h');
        const t = `Comments: ${count.toLocaleString('en-US')} loaded`;
        if (h && h.textContent !== t) h.textContent = t;
        const n = count - (ui.ctx.rendered || 0);
        ui.ctx.rendered = count;
        // After Load more, focus goes to the first new comment. Comments TikTok
        // sends by itself never move focus; they are only counted.
        // (Replies count too, unless "Show replies" asked for them: it moves focus itself.)
        const first = added.top[0] || (!loadingReplies && added.replies[0]);
        if (ui.ctx.wantNew && first) { ui.ctx.wantNew = false; try { commentHeading(first).focus(); } catch (_) {} }
        if (n > 0 && !loadingReplies) announce(`${M.sayCount(n, 'more comment')}.`);
      }
    }
    checkPending();
  }

  VIEWS.reader = (main) => {
    const h2 = el('h2', null, 'This page as text');
    main.append(h2);
    const text = document.body.innerText || '';
    const lines = M.readerLines(text).slice(0, 600);
    main.append(el('p', null, `${lines.length} lines. Labels and their numbers are joined, so "Video views: 3.3K" is one line.`));
    const ul = el('ul');
    for (const l of lines) ul.append(el('li', { class: 'text' }, l));
    main.append(ul, el('div', { class: 'row' }, btn('Read it again (after the page changes)', () => show('reader', {}, false), { class: 'inline' }), btn('Back', goBack, { class: 'inline' })));
    return h2;
  };

  VIEWS.post = (main) => {
    const h2 = el('h2', null, 'Post a video');
    main.append(h2);
    const onUpload = location.pathname.startsWith('/tiktokstudio/upload');
    if (!onUpload) {
      main.append(el('p', null, 'Posting happens on TikTok Studio\'s upload page.'), btn('Go to the upload page', () => goTo(R.places.studioUpload, { view: 'post' })));
    } else {
      main.append(
        el('p', null, 'Step 1: choose the video file. Windows\' own file window opens.'),
        btn('Choose video file', () => {
          const input = document.querySelector('input[type=file][accept*="video"]') || document.querySelector('input[type=file]');
          if (!input) { announce('TikTok\'s file picker was not found on this page.'); return; }
          setInert(false);
          input.addEventListener('change', () => {
            const f = input.files && input.files[0];
            announce(f ? `Chosen: ${f.name}. TikTok is uploading it. Close this view to finish the caption and settings in TikTok's form; its buttons are labeled now.` : 'No file chosen.');
          }, { once: true });
          input.click();
          setInert(true);
        }),
        el('p', null, 'Step 2: after the file uploads, press Escape to close this view, then fill in TikTok\'s form: caption, who can watch, then Post.'),
      );
    }
    main.append(btn('Back', goBack));
    return h2;
  };

  // Every use of a computer voice goes through here. Test runs set
  // data-tta-silent on the page: then nothing is spoken, only written down.
  function voiceSpeak(u) {
    if (document.documentElement.getAttribute('data-tta-silent') === '1') {
      const log = JSON.parse(document.documentElement.getAttribute('data-tta-said') || '[]');
      log.push(u.text); document.documentElement.setAttribute('data-tta-said', JSON.stringify(log.slice(-50)));
      setTimeout(() => { try { u.onend && u.onend(); } catch (_) {} }, 50);
      return;
    }
    speechSynthesis.speak(u);
  }

  // ---------- LIVE: chat reader ----------
  // On any LIVE room page (tiktok.com/@name/live) new chat messages, follows
  // and gifts are read out: through NVDA, or with a voice installed on this
  // computer, at a pace that keeps up without flooding. Alt+Shift+L turns
  // reading on and off. The accessible view's LIVE screen holds the whole
  // chat as a list, a box to write in, and the reading settings.
  const live = { node: null, observer: null, seen: new WeakSet(), log: [], queue: [], busy: false, room: null, lastSpoke: 0, dropped: 0, gifts: new Map(), giftTimer: null, giftFirst: 0,
    holdUntil: 0,          // the reader waits while a status line is being said
    roomAt: 0,             // when this room was first seen
    boundAt: 0, added: 0, matched: 0, unknown: new Set(), // since the chat box was found: unknown items with text (each text once), and messages read
    health: { ok: true, message: '' }, warned: '',
    sending: null, sendBusy: false };
  function onLiveRoom() { return !!(R.live && new RegExp(R.live.room).test(location.pathname)); }
  // The room's @name, from the address (recipes.liveHostFrom, group 1).
  function liveHost() {
    let m = null;
    try { m = new RegExp((typeof R.liveHostFrom === 'string' && R.liveHostFrom) || '^/@([^/]+)/live').exec(location.pathname); } catch (_) {}
    if (!m || !m[1]) return null;
    try { return decodeURIComponent(m[1]); } catch (_) { return m[1]; }
  }
  function liveKind(text) {
    const k = R.live.kinds || {};
    for (const [kind, re] of Object.entries(k)) if (new RegExp(re, 'i').test(text)) return kind;
    return 'event';
  }
  // The words of a node with a space between each piece of text, so a name and
  // what they did never run together ("Sam followed", not "Samfollowed").
  function spacedText(n) {
    const parts = [];
    const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) { const s = t.nodeValue.replace(/\s+/g, ' ').trim(); if (s) parts.push(s); }
    return parts.join(' ').replace(/\s+([,.!?;:])/g, '$1').trim();
  }
  function parseLiveNode(n) {
    const L = R.live;
    const c = n.cloneNode(true);
    // Level and fan badges sit just before a viewer's name: they are not part of the message.
    for (const nm of c.querySelectorAll(L.name)) { for (let b = nm.previousElementSibling; b; b = nm.previousElementSibling) b.remove(); }
    if (n.matches(L.chat)) {
      const nm = n.querySelector(L.name);
      const name = nm ? (nm.getAttribute('title') || nm.textContent || '').trim() : '';
      for (const x of c.querySelectorAll(`${L.name}, ${L.messageMenu}, img, svg`)) x.remove();
      const text = (c.textContent || '').replace(/\s+/g, ' ').trim();
      return text ? { kind: 'chat', name, text } : null;
    }
    for (const x of c.querySelectorAll(`${L.messageMenu}, img, svg`)) x.remove();
    const text = spacedText(c);
    if (!text) return null;
    return { kind: n.matches(L.gift) ? 'gift' : liveKind(text), text };
  }
  function liveLine(m) { return m.kind === 'chat' ? `${m.name}: ${m.text}` : m.text; }
  const liveKey = (m) => `${m.kind}|${m.name || ''}|${m.text}`;
  const normText = (s) => String(s || '').replace(/[\s​]+/g, ' ').trim();
  // Which setting reads each kind of notice; anything else is "other LIVE notices".
  const LIVE_SETTING = { follow: 'liveFollows', join: 'liveJoins', share: 'liveShares', like: 'liveLikes', gift: 'liveGifts' };
  // Joins come by the dozen on a busy LIVE: they go in the chat list only while they are read.
  const keepInLog = (m) => m.kind !== 'join' || !!settings.liveJoins;
  function onLiveMessage(m) {
    m.at = Date.now();
    if (m.kind !== 'join') live.matched++;
    // Your own message, just sent from the LIVE screen, confirms the send; it is not read back to you.
    const mine = m.kind === 'chat' && live.sending && !live.sending.seen && Date.now() - live.sending.at < 20000 && normText(m.text) === live.sending.text;
    if (mine) live.sending.seen = true;
    if (live.health.ok === false && m.kind === 'chat') live.health = { ok: true, message: '' };
    if (keepInLog(m)) {
      live.log.push(m);
      if (live.log.length > 300) live.log.shift();
      if (ui.open && ui.view === 'livechat') appendChatRow(m);
    }
    const want = m.kind === 'chat' ? true : !!settings[LIVE_SETTING[m.kind] || 'liveOther'];
    if (mine || !want || settings.liveRead === 'off') return;
    if (m.kind === 'gift') { bundleGift(m); return; }
    liveSay(liveLine(m));
  }
  // Gifts come in bursts: "12 roses from 4 people", read once the burst
  // pauses for 4 seconds, and at least every 8 seconds while gifts keep coming.
  function bundleGift(m) {
    const key = m.text.replace(/^.*?\bsent\b/i, '').replace(/[x×]\s*\d+\b/gi, '').replace(/\b\d+\b/g, '').trim() || m.text;
    const g = live.gifts.get(key) || { count: 0, people: new Set(), sample: m.text };
    g.count++; g.people.add(m.text.split(/\s+sent\b/i)[0]);
    live.gifts.set(key, g);
    const now = Date.now();
    if (!live.giftFirst) live.giftFirst = now;
    clearTimeout(live.giftTimer);
    if (live.gifts.size >= 5 || now - live.giftFirst >= 8000) flushGifts();
    else live.giftTimer = setTimeout(flushGifts, Math.min(4000, 8000 - (now - live.giftFirst)));
  }
  function flushGifts() {
    clearTimeout(live.giftTimer); live.giftTimer = null; live.giftFirst = 0;
    const all = [...live.gifts.values()];
    live.gifts.clear();
    // Reading was turned off, or this LIVE was left, while the gifts waited: say nothing.
    if (settings.liveRead === 'off' || !settings.liveGifts || !onLiveRoom()) return;
    for (const g2 of all) liveSay(g2.count === 1 ? g2.sample : `${g2.count} gifts like "${g2.sample}", from ${g2.people.size} ${g2.people.size === 1 ? 'person' : 'people'}.`);
  }
  function liveSay(text) {
    if (!alive) return;
    live.queue.push(text);
    // Keep up: when far behind, skip ahead and say how many were skipped.
    const max = settings.liveBacklog || 6;
    if (live.queue.length > max) { live.dropped += live.queue.length - max; live.queue.splice(0, live.queue.length - max); }
    pumpLive();
  }
  function pumpLive() {
    if (settings.liveRead === 'off') { live.queue.length = 0; live.dropped = 0; return; }
    if (live.busy || !live.queue.length) return;
    // A count or last message asked for with a key is being said: wait for it.
    const wait = live.holdUntil - Date.now();
    if (wait > 0) { clearTimeout(live.holdTimer); live.holdTimer = setTimeout(pumpLive, wait); return; }
    live.busy = true;
    let text = live.queue.shift();
    if (live.dropped) { text = `${live.dropped} skipped. ${text}`; live.dropped = 0; }
    const done = () => { live.busy = false; live.lastSpoke = Date.now(); setTimeout(pumpLive, 150); };
    if (settings.liveRead === 'voice' && 'speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(text);
      const v = speechSynthesis.getVoices().find((x) => x.name === settings.liveVoice);
      if (v) u.voice = v;
      u.rate = settings.liveRate || 1; u.volume = settings.liveVolume == null ? 1 : settings.liveVolume;
      let finished = false;
      const fin = () => { if (!finished) { finished = true; done(); } };
      u.onend = fin; u.onerror = fin;
      setTimeout(fin, 4000 + text.length * 120); // some voices never say they finished
      voiceSpeak(u);
    } else {
      // Through NVDA: one message at a time, spaced by its length.
      if (ui.open) announce(text); else pageAnnounce(text);
      setTimeout(done, Math.min(6000, 900 + text.length * 55 / (settings.liveRate || 1)));
    }
  }
  // Stops reading now: what is waiting, gifts not yet said, and the computer
  // voice mid-sentence (whatever the reading mode is by now).
  function stopLiveSpeech() {
    live.queue.length = 0; live.dropped = 0;
    clearTimeout(live.giftTimer); live.giftTimer = null; live.giftFirst = 0; live.gifts.clear();
    try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch (_) {}
  }
  // A new room (or none): start its chat afresh, so rooms never mix.
  function resetLiveRoom(room) {
    const had = live.room;
    if (live.observer) live.observer.disconnect();
    live.observer = null; live.node = null;
    live.room = room; live.roomAt = room ? Date.now() : 0;
    live.log.length = 0; live.boundAt = 0; live.added = 0; live.matched = 0; live.handed = null; live.unknown = new Set();
    live.health = { ok: true, message: '' }; live.warned = '';
    // Coming back to a LIVE (this one or another) says "LIVE chat found" again.
    live.announced = null;
    stopLiveSpeech();
    // A LIVE screen that is open shows the room you are in now.
    if (had && ui.open && ui.view === 'livechat') show('livechat', ui.ctx, false);
  }
  // Said once per room when the chat cannot be read, and sent to the update check.
  function liveTrouble(kind, message) {
    if (live.warned === kind) return;
    live.warned = kind;
    live.health = { ok: false, message };
    pageAnnounce(message);
    const ph = ui.open && ui.view === 'livechat' && ui.root && ui.root.querySelector('#tta-chat li[data-empty]');
    if (ph) ph.textContent = message;
    logHealth();
    try { chrome.runtime.sendMessage({ type: 'health', check: 'live-chat', path: location.pathname, recipes: R.version }); } catch (_) {}
  }
  function liveTick() {
    if (!onLiveRoom()) { if (live.room !== null) resetLiveRoom(null); return; }
    const host = liveHost();
    const room = host || location.pathname;
    if (room !== live.room) resetLiveRoom(room);
    // Your own LIVE playing in this tab would echo into your stream: keep it muted.
    if (state.me && host && host.toLowerCase() === String(state.me.uniqueId).toLowerCase()) for (const v of document.querySelectorAll('video')) if (!v.muted && !(ui.root && ui.root.contains(v))) v.muted = true;
    if (ui.open && ui.view === 'livechat') refreshLiveFacts();
    if (live.node && !live.node.isConnected) { if (live.observer) live.observer.disconnect(); live.observer = null; live.node = null; live.roomAt = Date.now(); }
    const box = findFirst(R.live.container);
    if (!box) {
      if (Date.now() - live.roomAt > 15000) liveTrouble('nobox', 'No LIVE chat on this page. The LIVE may have ended, or TikTok has changed its page.');
      return;
    }
    if (box === live.node) {
      // Items with text keep arriving but none is a message Access for TikTok knows: its chat changed.
      if (!live.matched && live.added >= 8 && Date.now() - live.boundAt > 30000) liveTrouble('unread', 'LIVE chat messages are arriving, but Access for TikTok cannot read them. TikTok may have changed its chat. Access for TikTok checks for a fix by itself.');
      return;
    }
    if (live.observer) live.observer.disconnect();
    live.node = box; live.boundAt = Date.now(); live.added = 0; live.matched = 0; live.unknown = new Set();
    if (live.warned === 'nobox') { live.warned = ''; live.health = { ok: true, message: '' }; }
    const sel = `${R.live.chat}, ${R.live.social}, ${R.live.gift}`;
    // What is already on screen counts as read; only new messages are spoken.
    // Messages the copy before this one already listed are not listed twice.
    const handedLines = live.handed;
    live.handed = null;
    for (const n of box.querySelectorAll(sel)) {
      if (live.seen.has(n)) continue;
      live.seen.add(n);
      const m = parseLiveNode(n);
      if (m && handedLines && handedLines.has(liveKey(m))) continue;
      if (m && keepInLog(m)) { m.at = Date.now(); live.log.push(m); if (ui.open && ui.view === 'livechat') appendChatRow(m); }
    }
    while (live.log.length > 300) live.log.shift();
    live.observer = new MutationObserver((muts) => {
      // The address moved to another room (or off LIVE) before the next check:
      // nothing more is read or listed from here; that check starts the new room now.
      if (!onLiveRoom() || (liveHost() || location.pathname) !== live.room) { try { liveTick(); } catch (_) {} return; }
      for (const mu of muts) for (const n of mu.addedNodes) {
        if (n.nodeType !== 1) continue;
        const found = n.matches(sel) ? [n] : [...n.querySelectorAll(sel)];
        // An unknown item: new text that is not part of a message already known
        // (a badge or picture filling in), and not the same text again.
        if (!found.length) {
          const t = normText(n.textContent);
          if (t.length >= 2 && !(n.parentElement && n.parentElement.closest(sel)) && !n.closest('[contenteditable]') && !live.unknown.has(t) && live.unknown.size < 100) { live.unknown.add(t); live.added++; }
        }
        for (const f of found) { if (live.seen.has(f)) continue; live.seen.add(f); const m = parseLiveNode(f); if (m) onLiveMessage(m); }
      }
    });
    live.observer.observe(box, { childList: true, subtree: true });
    const ph = ui.open && ui.view === 'livechat' && ui.root && ui.root.querySelector('#tta-chat li[data-empty]');
    if (ph && live.health.ok) ph.textContent = 'No messages yet.';
    if (live.announced !== live.room) {
      live.announced = live.room;
      pageAnnounce(`LIVE chat found. ${settings.liveRead === 'off' ? 'Reading is off.' : 'Waiting for new messages.'} ${LIVEKEY} turns reading on or off.`);
    }
    // "My LIVE page" opens its chat screen as soon as the chat is there.
    if (pending && pending.view === 'livechat') checkPending();
  }
  timers.push(setInterval(() => { try { liveTick(); } catch (_) {} }, 1500));
  // The LIVE screen's "Read new messages" choice follows the setting, however it changed.
  function syncLiveRadios() {
    if (!ui.open || ui.view !== 'livechat' || !ui.root) return;
    for (const r of ui.root.querySelectorAll('input[name="tta-liveread"]')) r.checked = r.value === settings.liveRead;
  }
  async function toggleLiveReading() {
    // Start from the saved settings: another tab may have changed them.
    const s = await store.get('settings', null);
    if (s) settings = { ...DEFAULT_SETTINGS, ...s };
    if (settings.liveRead === 'off') settings.liveRead = settings.liveLastMode || 'nvda';
    else { settings.liveLastMode = settings.liveRead; settings.liveRead = 'off'; stopLiveSpeech(); }
    store.set('settings', settings);
    syncLiveRadios();
    let said = settings.liveRead === 'off' ? 'Chat reading off.' : `Chat reading on, ${settings.liveRead === 'voice' ? 'with ' + (settings.liveVoice || 'the default voice') : 'through NVDA'}.`;
    if (!onLiveRoom()) said += ' This applies to every LIVE page, in every tab.';
    if (ui.open) announce(said); else pageAnnounce(said);
  }
  // Settings changed in another tab (Alt+Shift+L there, or its LIVE screen):
  // this tab follows at once, so a LIVE in the background stops reading too.
  if (hasChrome && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (!alive || area !== 'local' || !ch.settings || !ch.settings.newValue) return;
      const was = settings.liveRead;
      settings = { ...DEFAULT_SETTINGS, ...ch.settings.newValue };
      if (was === settings.liveRead) return;
      if (settings.liveRead === 'off') stopLiveSpeech();
      else if (was === 'voice') { try { speechSynthesis.cancel(); } catch (_) {} }
      syncLiveRadios();
    });
  }
  // Said now, on request, through NVDA; the chat reader waits a moment so it is not talked over.
  function liveStatusSay(text) {
    live.holdUntil = Date.now() + 2500;
    if (ui.open) announce(text); else pageAnnounce(text);
  }
  // Alt+Shift+N on a LIVE page: the viewer and like counts right now.
  function sayLiveCounts() {
    if (!onLiveRoom()) { liveStatusSay('Open a LIVE first.'); return; }
    const f = liveFacts();
    liveStatusSay(liveFactsLine(f, 'TikTok is not showing the numbers yet.'));
    refreshLiveFacts(f);
  }
  // Alt+Shift+M on a LIVE page: the last chat message again.
  function sayLastLiveMessage() {
    if (!onLiveRoom()) { liveStatusSay('Open a LIVE first.'); return; }
    const m = [...live.log].reverse().find((x) => x.kind === 'chat') || live.log[live.log.length - 1];
    liveStatusSay(m ? `Last message: ${liveLine(m)}` : (live.health.ok ? 'No messages yet.' : live.health.message));
  }
  function liveFacts() {
    const L = R.live;
    const t = (sel) => { const n = document.querySelector(sel); return n ? n.textContent.replace(/\s+/g, ' ').trim() : ''; };
    // A selector list in recipes when TikTok gives the count its own element; else the page's text.
    const vEl = findFirst(L.viewers);
    let viewersRx = null;
    try { viewersRx = new RegExp(R.liveViewersText || 'Viewers\\s*\\u00b7\\s*([\\d.,]+[KMB]?)'); } catch (_) {}
    const viewers = vEl ? vEl.textContent.replace(/\s+/g, ' ').trim() : ((viewersRx && document.body.innerText.match(viewersRx)) || [])[1];
    return { host: t(L.hostName) || liveHost() || '', likes: t(L.likes), viewers: viewers || '' };
  }
  function liveFactsLine(f, empty = 'Numbers not shown yet.') {
    const t = [f.viewers && `${f.viewers} viewers`, f.likes && `${f.likes} likes`].filter(Boolean).join(', ');
    return t ? t + '.' : empty;
  }
  // The LIVE screen's numbers line follows TikTok's counts while it is open (quietly: NVDA reads it when you reach it).
  function refreshLiveFacts(f) {
    const p = ui.open && ui.view === 'livechat' && ui.root && ui.root.getElementById('tta-livefacts');
    if (!p) return;
    const t = liveFactsLine(f || liveFacts());
    if (p.textContent !== t) p.textContent = t;
  }
  function appendChatRow(m) {
    const list = ui.root && ui.root.getElementById('tta-chat');
    if (!list) return;
    for (const ph of list.querySelectorAll('li[data-empty]')) ph.remove();
    list.append(el('li', { class: 'text' }, liveLine(m)));
    while (list.children.length > 200) list.firstElementChild.remove();
  }
  // TikTok's chat box: the editable part, even when the recipe finds its wrapper.
  function liveChatBox() {
    const b = findFirst(R.live.input);
    if (!b || b.isContentEditable || /^(TEXTAREA|INPUT)$/.test(b.tagName)) return b;
    return b.querySelector('[contenteditable]:not([contenteditable="false"]), textarea, input') || null;
  }
  const liveBoxText = (box) => normText(box.isContentEditable ? (box.innerText || box.textContent) : box.value);
  // Puts the text in TikTok's box the way typing or pasting would, so TikTok's
  // own page sees it. True when the box then holds exactly that text.
  function fillLiveBox(box, text) {
    try { box.focus(); } catch (_) {}
    if (box.isContentEditable) {
      const selectAll = () => { const r = document.createRange(); r.selectNodeContents(box); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
      selectAll();
      try { document.execCommand('insertText', false, text); } catch (_) {}
      if (liveBoxText(box) !== text) {
        selectAll();
        try { const dt = new DataTransfer(); dt.setData('text/plain', text); box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); } catch (_) {}
      }
    } else {
      const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'value');
      if (d && d.set) d.set.call(box, text); else box.value = text;
      box.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return liveBoxText(box) === text;
  }
  const pressEnter = (box) => box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
  // Writes the message in TikTok's own chat box and presses its Send button.
  // "Sent." is said only when TikTok has taken it (its box empties, and the
  // message shows in the chat). Otherwise the reason is said, and the message
  // stays in the LIVE screen's box (true means it went and the box may be cleared).
  async function sendLiveMessage(raw) {
    const text = normText(raw);
    if (!text) return false;
    if (live.sendBusy) { announce('Still sending your last message.'); return false; }
    if (!onLiveRoom()) { announce('Open a LIVE first. Your message is still here.'); return false; }
    live.sendBusy = true;
    // While the view is open TikTok's page is set aside, and its box cannot take
    // focus; it is brought back just while writing and pressing Send.
    const back = ui.open && ui.root ? ui.root.activeElement : null;
    let isOut = false, moved = false;
    const out = () => { moved = true; if (ui.open && !isOut && ui.inerted.length) { setInert(false); isOut = true; } };
    // Focus goes back to the LIVE screen in the same step that took it to
    // TikTok's box, so the screen reader stays on your box and never reads TikTok's.
    const focusBack = () => { if (moved && ui.open) { moved = false; const t = back && back.isConnected ? back : ui.root.getElementById('tta-livewrite'); try { if (t) t.focus(); } catch (_) {} } };
    const home = () => {
      if (isOut) { isOut = false; if (ui.open) setInert(true); }
      focusBack();
    };
    // TikTok's sign-in window, only when it is really showing.
    const signInAsked = () => { const n = findFirst(R.live.loginPrompt || []); return !!((n && n.getClientRects().length) || signInShown()); };
    let said = '', ok = false;
    try {
      announce('Sending…');
      out();
      const box = liveChatBox();
      if (!box) { said = 'TikTok\'s chat box is not on this page, so nothing was sent. The host may have turned chat off. Your message is still here.'; return false; }
      const max = parseInt(box.getAttribute('maxlength'), 10);
      const len = [...text].length;
      if (max > 0 && len > max) { said = `A LIVE message can be ${max} characters long. Yours is ${len}. Shorten it, then send again.`; return false; }
      const filled = fillLiveBox(box, text);
      focusBack();
      const notPut = 'Could not put your message in TikTok\'s chat box, so nothing was sent. Your message is still here.';
      if (!filled) { said = notPut; return false; }
      await sleep(300);
      // TikTok kept the text once focus left its box: otherwise nothing is sent.
      if (!box.isConnected || liveBoxText(box) !== text) { said = notPut; return false; }
      live.sending = { text, at: Date.now(), seen: false };
      const send = findFirst(R.live.send);
      if (send && !send.disabled && send.getAttribute('aria-disabled') !== 'true') send.click();
      else {
        // Enter in TikTok's box: in it just for that key, the caret at the end.
        moved = true;
        try {
          box.focus();
          if (box.isContentEditable) { const r = document.createRange(); r.selectNodeContents(box); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
        } catch (_) {}
        pressEnter(box);
        focusBack();
      }
      home();
      // Wait for TikTok's answer: its box empties (then a moment for the message
      // to show in the chat), or it asks you to sign in, or nothing happens.
      const t0 = Date.now();
      // Send is pressed once only, so a slow answer never sends the message twice.
      let emptied = 0, result = 'kept';
      while (Date.now() - t0 < 6000) {
        await sleep(250);
        // TikTok's box went away: wait a moment to see if your message shows in the chat.
        if (!box.isConnected) { if (result !== 'taken') result = 'gone'; emptied = emptied || Date.now(); if (live.sending.seen || Date.now() - emptied > 2500) break; continue; }
        if (!liveBoxText(box)) { emptied = emptied || Date.now(); result = 'taken'; if (live.sending.seen || Date.now() - emptied > 2500) break; continue; }
        result = 'kept';
        if (signInAsked()) { result = 'login'; break; }
      }
      // TikTok swapped its box after sending, and your message is in the chat: it went.
      if (result === 'gone' && live.sending.seen) result = 'taken';
      if (result === 'taken') { ok = true; said = live.sending.seen ? 'Sent.' : 'TikTok took your message. It has not shown in the chat yet.'; return true; }
      if (result === 'login') said = 'TikTok asks you to sign in before you can write in a LIVE chat. Sign in to TikTok, then send again. Your message is still here.';
      else if (result === 'gone') said = 'TikTok\'s chat box went away, so your message may not have been sent. Your message is still here.';
      else said = 'TikTok did not take the message, so it was not sent. Your message is still here.';
      return false;
    } catch (_) {
      said = 'Something went wrong, so nothing was sent. Your message is still here.';
      return false;
    } finally {
      home();
      if (!ok) live.sending = null;
      live.sendBusy = false;
      // TikTok may have opened a box of its own meanwhile (its sign-in box), which
      // takes focus: it is set aside like the rest of the page, and focus comes back here.
      const hold = () => {
        if (!ui.open || isOut || live.sendBusy) return;
        for (const c of document.body.children) if (c !== ui.host && !c.inert) { c.inert = true; ui.inerted.push(c); }
        if (document.activeElement !== ui.host) { const t = back && back.isConnected ? back : ui.root.getElementById('tta-livewrite'); try { if (t) t.focus(); } catch (_) {} }
      };
      hold(); setTimeout(hold, 500); setTimeout(hold, 1500);
      if (said) announce(said);
    }
  }
  // The LIVE screen's Like and Follow: press TikTok's button, then say only
  // what TikTok showed (its like count moved, its button now says Following),
  // or that it opened its sign-in window.
  async function liveButton(kind) {
    const b = findFirst(R.live[kind]);
    if (!b) { announce(kind === 'like' ? 'TikTok\'s like button was not found.' : 'TikTok\'s Follow button was not found.'); return; }
    const likes = liveFacts().likes;
    const text = (b.textContent || '').trim();
    b.click();
    // TikTok's sign-in window can take over a second to appear.
    for (const t0 = Date.now(); Date.now() - t0 < 2500;) {
      await sleep(250);
      if (signInShown()) break;
      if (kind === 'follow' && b.isConnected && (b.textContent || '').trim() !== text) break;
    }
    if (signInShown()) { signInNeeded(); return; }
    if (kind === 'like') { const now = liveFacts().likes; announce(now && now !== likes ? 'Liked.' : 'Pressed Like.'); return; }
    const t = b.isConnected ? (b.textContent || '').trim() : '';
    announce(t !== text && /following|friends/i.test(t) ? 'Now following.' : 'Pressed Follow.');
  }
  VIEWS.livechat = (main) => {
    const f = liveFacts();
    const h2 = el('h2', null, f.host ? `LIVE: ${f.host}` : 'LIVE chat');
    main.append(h2, el('p', { id: 'tta-livefacts' }, liveFactsLine(f)));
    if (onLiveRoom()) main.append(el('div', { class: 'row' },
      btn(`Say viewers and likes (${LIVE_COUNT_KEY})`, sayLiveCounts, { class: 'inline' }),
      btn(`Say the last message again (${LIVE_LAST_KEY})`, sayLastLiveMessage, { class: 'inline' })));
    // Chat
    main.append(el('h3', null, 'Chat'));
    const list = el('ul', { id: 'tta-chat', 'aria-label': 'Chat, newest last' });
    for (const m of live.log.slice(-200)) list.append(el('li', { class: 'text' }, liveLine(m)));
    if (!live.log.length) list.append(el('li', { class: 'text', 'data-empty': '1' }, !onLiveRoom() ? 'Open a LIVE first: this screen works on any tiktok.com/@name/live page.' : !live.health.ok ? live.health.message : live.node ? 'No messages yet.' : 'Waiting for the chat to appear.'));
    main.append(list);
    // Write
    main.append(el('h3', null, 'Write a message'));
    const ta = el('textarea', { id: 'tta-livewrite', rows: '2', 'aria-label': 'Message to the LIVE chat' });
    // The box is cleared only when TikTok took the message (and nothing new was typed meanwhile).
    const sendNow = async () => { const v = ta.value; if (v.trim() && await sendLiveMessage(v) && ta.value === v) ta.value = ''; };
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendNow(); } });
    main.append(ta, el('div', { class: 'row' },
      btn('Send', sendNow, { class: 'inline' }),
      btn('Like the LIVE', () => liveButton('like'), { class: 'inline' }),
      btn(f.host ? `Follow ${f.host}` : 'Follow', () => liveButton('follow'), { class: 'inline' })));
    // Reading aloud
    main.append(el('h3', null, 'Reading the chat aloud'));
    const modes = [['off', 'Off'], ['nvda', 'Through NVDA'], ['voice', 'With a voice on this computer']];
    const fs = el('fieldset', null, el('legend', null, 'Read new messages'));
    for (const [val, label] of modes) {
      const r = el('input', { type: 'radio', name: 'tta-liveread', value: val });
      r.checked = settings.liveRead === val;
      r.addEventListener('change', () => {
        if (!r.checked) return;
        const prev = settings.liveRead;
        if (val !== 'off') settings.liveLastMode = val;
        settings.liveRead = val; store.set('settings', settings);
        // Off stops what is being said now; leaving the computer voice stops it too.
        if (val === 'off') stopLiveSpeech();
        else if (prev === 'voice' && val !== 'voice') { try { speechSynthesis.cancel(); } catch (_) {} }
        // NVDA says the radio button it lands on; nothing more is said here.
      });
      fs.append(el('label', null, r, ' ' + label));
    }
    main.append(fs);
    const sel = el('select', { id: 'tta-voice', 'aria-label': 'Voice' });
    const fill = () => {
      const vs = ('speechSynthesis' in window) ? speechSynthesis.getVoices() : [];
      const sorted = [...vs].sort((a, b) => (b.localService - a.localService) || (/natural|neural/i.test(b.name) - /natural|neural/i.test(a.name)) || a.name.localeCompare(b.name));
      sel.replaceChildren(el('option', { value: '' }, 'Default voice'), ...sorted.map((v) => { const o = el('option', { value: v.name }, `${v.name} (${v.lang}${v.localService ? '' : ', online'})`); if (v.name === settings.liveVoice) o.selected = true; return o; }));
    };
    fill();
    if ('speechSynthesis' in window) speechSynthesis.addEventListener('voiceschanged', fill, { once: true });
    sel.addEventListener('change', () => { settings.liveVoice = sel.value; store.set('settings', settings); });
    // NVDA says a slider's new value and a check box's new state itself, so
    // they are not announced again. The sliders give their value in words.
    const rate = el('input', { type: 'range', min: '0.5', max: '3', step: '0.1', value: String(settings.liveRate || 1), 'aria-label': 'Speed' });
    const rateWords = () => rate.setAttribute('aria-valuetext', `${(+rate.value).toFixed(1)} times`);
    rateWords();
    rate.addEventListener('input', rateWords);
    rate.addEventListener('change', () => { settings.liveRate = +rate.value; store.set('settings', settings); });
    const vol = el('input', { type: 'range', min: '0', max: '1', step: '0.1', value: String(settings.liveVolume == null ? 1 : settings.liveVolume), 'aria-label': 'Voice volume' });
    const volWords = () => vol.setAttribute('aria-valuetext', `${Math.round(vol.value * 100)} percent`);
    volWords();
    vol.addEventListener('input', volWords);
    vol.addEventListener('change', () => { settings.liveVolume = +vol.value; store.set('settings', settings); });
    const box = (key, text) => { const i = el('input', { type: 'checkbox' }); i.checked = !!settings[key]; i.addEventListener('change', () => { settings[key] = i.checked; store.set('settings', settings); }); return el('label', null, i, ' ' + text); };
    main.append(el('label', null, 'Voice ', sel), el('label', null, 'Speed ', rate), el('label', null, 'Volume ', vol),
      btn('Test the voice', () => { if (!('speechSynthesis' in window)) { announce('This browser has no voices.'); return; } const u = new SpeechSynthesisUtterance('This is how LIVE chat will sound.'); const v = speechSynthesis.getVoices().find((x) => x.name === settings.liveVoice); if (v) u.voice = v; u.rate = settings.liveRate || 1; u.volume = settings.liveVolume == null ? 1 : settings.liveVolume; speechSynthesis.cancel(); voiceSpeak(u); }),
      box('liveFollows', 'Read new followers'), box('liveGifts', 'Read gifts, bundled'), box('liveShares', 'Read shares'), box('liveJoins', 'Read who joins (busy LIVEs get noisy)'), box('liveLikes', 'Read likes'), box('liveOther', 'Read other LIVE notices'),
      el('p', null, `${LIVEKEY} turns reading on or off from anywhere on the LIVE page. ${LIVE_COUNT_KEY} says the viewers and likes, ${LIVE_LAST_KEY} says the last message again. If reading falls far behind, older messages are skipped and you hear how many.`),
      btn('Back', goBack));
    return h2;
  };

  VIEWS.live = (main) => {
    const h2 = el('h2', null, 'LIVE');
    main.append(h2);
    if (onLiveRoom()) main.append(el('p', null, btn('Open this LIVE\'s chat', () => show('livechat'))));
    main.append(
      el('h3', null, 'Going LIVE'),
      el('ul', null,
        el('li', { class: 'text' }, 'TikTok\'s website cannot broadcast by itself. You go LIVE from TikTok LIVE Studio, TikTok\'s desktop app (no stream key needed), from the phone app, or from OBS with a stream key if TikTok has given your account one.'),
        el('li', { class: 'text' }, `While you are LIVE, open your own LIVE page in ${BROWSER} to hear and answer your chat here. Its sound stays muted so it does not echo into your stream.`),
        el('li', { class: 'text' }, 'You must be 18 or over to go LIVE.'),
      ),
      el('ul', null,
        el('li', null, btn('My LIVE page (for my chat)', () => { if (state.me) goTo((R.places.myLive || 'https://www.tiktok.com/@{me}/live').replace('{me}', state.me.uniqueId), { view: 'livechat' }); else announce('Sign in first, so I know your name.'); })),
        el('li', null, btn('LIVE Center: real-time numbers while LIVE', () => goTo(R.places.liveRealtime, { view: 'reader' }))),
        el('li', null, btn('LIVE Center: home, recordings and rewards', () => goTo(R.places.liveCenter, { view: 'reader' }))),
        el('li', null, btn('Download TikTok LIVE Studio', () => window.open(R.places.liveStudioDownload, '_blank', 'noopener'))),
        el('li', null, btn('Watch other LIVEs', () => goTo(R.places.live, { view: 'home' }))),
      ),
      btn('Back', goBack));
    return h2;
  };

  VIEWS.help = (main) => {
    const h2 = el('h2', null, 'Help and settings');
    main.append(h2,
      el('h3', null, 'Keys'),
      el('ol', null,
        el('li', { class: 'text' }, `${HOTKEY} opens or closes this view on any TikTok page. To change the key, ${SHORTCUTS_HOW}.`),
        el('li', { class: 'text' }, `${GOKEY} opens the Go to menu. Press a letter to go there: F For You, O Following, R Friends, E Explore, P my profile, M messages, L watch LIVE, S Studio, V my posts, A analytics, C comments, U upload, G LIVE, T settings, K search. Or use the Up and Down arrows, then Enter.`),
        el('li', { class: 'text' }, 'Escape goes back one step. From the menu, it closes this view.'),
        el('li', { class: 'text' }, 'Each video is a heading, with its caption as a link. Press H to move from video to video, and Enter to open one. On TikTok\'s For You page, the video you reach plays.'),
        el('li', { class: 'text' }, 'On TikTok\'s For You page, each video\'s Like, Comments, Save, Share, Follow and Open video page buttons are just under its heading. B and Tab reach them.'),
        el('li', { class: 'text' }, 'The choices in this view\'s menu are buttons, so B and Tab reach them.'),
        el('li', { class: 'text' }, 'In the player, Tab to "Player keys" and NVDA switches to focus mode. Space or K plays and pauses. Left or J, and Right or L, skip 5 seconds. Up and Down change the volume. Home goes back to the start. T says the time. C reads the current caption.'),
        el('li', { class: 'text' }, 'In LIVE chat, Enter sends and Shift+Enter starts a new line. In Write a comment, Enter starts a new line, so press Tab to reach Post comment.'),
        el('li', { class: 'text' }, `${LIVEKEY} turns reading the chat aloud on or off on a LIVE page. On a LIVE page, ${HOTKEY} opens its chat.`),
        el('li', { class: 'text' }, `${LIVE_COUNT_KEY} says a LIVE's viewers and likes. ${LIVE_LAST_KEY} says the last chat message again.`),
        el('li', { class: 'text' }, 'Every TikTok page starts with a hidden button that opens this view. It is the first thing Tab reaches.'),
      ),
      el('h3', null, 'Settings'));
    const box = (key, text) => {
      const i = el('input', { type: 'checkbox' });
      i.checked = !!settings[key];
      // NVDA says "checked" or "not checked" itself.
      i.addEventListener('change', () => { settings[key] = i.checked; store.set('settings', settings); });
      return el('label', null, i, ' ' + text);
    };
    main.append(
      box('pausePage', 'Pause TikTok\'s own videos while this view is open (a LIVE is only muted)'),
      box('readCaptions', 'Read captions aloud as a video plays'),
      box('fixPage', 'Name TikTok\'s unlabeled buttons and add headings to its pages'),
      box('swipePlay', 'On For You, moving to a video\'s heading plays that video, like a swipe'),
      box('jumpButton', 'Put an "open the accessible view" button at the top of every TikTok page'),
      el('h3', null, 'Status'),
      el('ul', null,
        el('li', { class: 'text' }, `Access for TikTok ${VERSION}. TikTok page details: ${R.version}.`),
        el('li', { class: 'text' }, state.health.ok ? 'Health: fine on this page.' : 'Health: ' + state.health.message),
        onLiveRoom() && !live.health.ok ? el('li', { class: 'text' }, 'LIVE chat: ' + live.health.message) : null,
      ),
      el('h3', null, 'About'),
      el('ul', null,
        el('li', { class: 'text' }, 'Access for TikTok is not made by, endorsed by or connected with TikTok or ByteDance. TikTok is a trademark of ByteDance.'),
      ),
      el('h3', null, 'What TikTok sent on this visit'),
    );
    const ul = el('ul');
    // By the name of the list each came in (For You, Comments...), not TikTok's addresses.
    const sent = new Map();
    for (const [path, s] of state.seen) {
      if (!s.items && !s.comments) continue;
      const src = M.sourceName(path, R);
      const name = src ? src.name : M.isCommentUrl(path, R) ? 'Comments' : 'Other';
      const t = sent.get(name) || { items: 0, comments: 0 };
      t.items += s.items; t.comments += s.comments;
      sent.set(name, t);
    }
    if (!sent.size) ul.append(el('li', { class: 'text' }, 'No videos or comments yet.'));
    for (const [name, s] of sent) ul.append(el('li', { class: 'text' }, `${name}: ${[s.items ? M.sayCount(s.items, 'video') : '', s.comments ? M.sayCount(s.comments, 'comment') : ''].filter(Boolean).join(', ')}.`));
    main.append(ul,
      btn('Copy a problem report', async () => {
        const rep = { version: VERSION, siteRules: R.version, signedIn: state.signedIn, page: location.pathname, health: state.health, live: onLiveRoom() ? { health: live.health, read: live.matched, unknown: live.added } : undefined, seen: Object.fromEntries(state.seen), swipes: swipeLog.slice(), log: await store.get('healthLog', []) };
        // A report may be posted in public: the signed-in person's own @name becomes @me.
        let text = JSON.stringify(rep, null, 2);
        if (state.me && state.me.uniqueId) text = text.replace(new RegExp('@' + String(state.me.uniqueId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w.])', 'gi'), '@me');
        try { await navigator.clipboard.writeText(text); announce('Problem report copied.'); } catch (_) { announce('Could not copy.'); }
      }),
      btn('Back', goBack));
    return h2;
  };

  // ---------- load more and refresh ----------
  async function loadMore(name) {
    // Lists we can page through by asking TikTok directly.
    const c = name ? state.collections.get(name) : null;
    if (c && c.order.length) {
      const sample = c.items.get(c.order[0]);
      if (name.startsWith('Search: ')) {
        const term = name.slice(8);
        const cur = state.cursors.get('search:' + term);
        if (cur && !cur.hasMore) { announce('That is all TikTok has for this search.'); return; }
        announce('Loading more…');
        const before = c.order.length;
        await ask('search', { q: term, offset: cur && cur.cursor != null ? cur.cursor : c.order.length });
        if (c.order.length === before) announce('No more results came back.');
        return;
      }
      if ((name === 'My videos' || name.startsWith('Videos by @')) && sample && sample.author.secUid) {
        const cur = state.cursors.get('posts:' + sample.author.secUid);
        if (cur && !cur.hasMore) { announce('That is every video.'); return; }
        announce('Loading more videos…');
        const before = c.order.length;
        await ask('userPosts', { secUid: sample.author.secUid, cursor: cur && cur.cursor || 0 });
        if (c.order.length === before) announce('No more videos came back.');
        return;
      }
    }
    if (ui.view === 'video' && ui.ctx.id) { loadComments(ui.ctx.id, true); return; }
    // Everything else: scroll TikTok's page so it loads more by itself.
    announce('Asking TikTok for more…');
    // For You: the feed box goes to its last video for this. Once more has
    // come (or after 5 seconds), it goes back to the video you were on.
    const atTop = articleAtTop();
    const keep = feedScroller() ? (ui.feedAt || activeFeedId || (atTop && atTop.getAttribute('data-tta-feed'))) : null;
    const wasInert = ui.inerted.length > 0;
    if (wasInert) setInert(false);
    const cands = [document.scrollingElement];
    for (const n of document.querySelectorAll('div, main, section, ul')) {
      if (n.scrollHeight > n.clientHeight + 80) {
        const oy = getComputedStyle(n).overflowY;
        if (oy === 'auto' || oy === 'scroll') cands.push(n);
      }
    }
    for (const n of cands) { try { n.scrollTop = n.scrollHeight; n.dispatchEvent(new Event('scroll')); } catch (_) {} }
    try { window.scrollTo(0, document.documentElement.scrollHeight); } catch (_) {}
    if (wasInert) setInert(true);
    pausePageVideos();
    const before = name && state.collections.get(name) ? state.collections.get(name).order.length : -1;
    if (keep) {
      (async () => {
        for (const t0 = Date.now(); Date.now() - t0 < 5000;) {
          const now = name && state.collections.get(name);
          if (now && now.order.length !== before) break;
          await sleep(250);
        }
        await sleep(400);
        const a = feedArticle(keep), box = feedScroller();
        if (ui.open && a && box) alignFeedTo(a, box);
      })();
    }
    setTimeout(() => {
      if (name && state.collections.get(name) && state.collections.get(name).order.length === before) announce('Nothing more came yet. TikTok may have no more, or try again.');
    }, 5000);
  }

  // Which way a list's numbers can be asked for again. A profile's videos
  // ("My videos", "Videos by @name"): its first page, asked for directly.
  // Others: the request TikTok made for that list (recipes.refresh). For You
  // and Following have no such way: asking again brings other videos, which
  // Load more already does.
  function refreshWay(name) {
    const c = state.collections.get(name);
    if (!c || !c.order.length || name === 'For You' || name === 'Following') return null;
    if (name === 'My videos' || name.startsWith('Videos by @')) {
      for (const id of c.order) { const it = c.items.get(id); if (it && it.author.secUid) return { secUid: it.author.secUid }; }
      // My videos from TikTok Studio carry no account id: use your own.
      if (name === 'My videos' && state.me && state.me.secUid) return { secUid: state.me.secUid };
    }
    const pattern = R.refresh && R.refresh[name];
    return pattern ? { pattern } : null;
  }
  // Repeats a request TikTok made (see hook.js), and says when its reply is in.
  let replaySeq = 0;
  const replayWaiters = new Map();
  document.addEventListener('tta:replay-done', (e) => {
    if (!alive) return;
    let d; try { d = JSON.parse(e.detail); } catch (_) { return; }
    const w = replayWaiters.get(d.id);
    if (w) { replayWaiters.delete(d.id); w(d); }
  });
  function replay(pattern) {
    const id = ++replaySeq;
    const rx = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new Promise((resolve) => {
      // In a page opened before Access for TikTok was updated, the page listener
      // can be an older one that does not say when it is done: then the reply
      // itself, or its "nothing to repeat", says so.
      let match = null;
      try { match = new RegExp(rx); } catch (_) {}
      const onJson = (e) => {
        const s = String(e.detail || '');
        let p = '';
        try { p = new URL(s.slice(0, s.indexOf('\n'))).pathname; } catch (_) {}
        if (match && match.test(p)) setTimeout(() => finish({ ok: true }), 0); // tta:replay-done, when it comes, comes first
      };
      const onMissing = (e) => { if (e.detail === rx) finish({ ok: false, missing: true }); };
      const finish = (d) => {
        if (!replayWaiters.has(id)) return;
        replayWaiters.delete(id);
        document.removeEventListener('tta:json', onJson);
        document.removeEventListener('tta:replay-missing', onMissing);
        resolve(d);
      };
      replayWaiters.set(id, finish);
      document.addEventListener('tta:json', onJson);
      document.addEventListener('tta:replay-missing', onMissing);
      setTimeout(() => finish({ ok: false, timeout: true }), 15000);
      document.dispatchEvent(new CustomEvent('tta:cmd', { detail: JSON.stringify({ type: 'replay', id, pattern: rx }) }));
    });
  }
  // Refresh numbers: asks TikTok again, changes the numbers in the list where
  // they are (focus stays put), and says how many videos changed.
  let refreshing = false;
  async function refresh(name) {
    const way = refreshWay(name);
    if (!way) return;
    if (refreshing) { announce('Still refreshing the numbers.'); return; }
    const c = state.collections.get(name);
    const sig = (it) => (it ? [it.stats.views, it.stats.likes, it.stats.comments, it.stats.shares, it.stats.saves].join('|') : '');
    const was = new Map(c.order.map((id) => [id, c.items.get(id)]));
    refreshing = true;
    announce('Refreshing the numbers…');
    let r;
    try {
      if (way.secUid) {
        // Load more carries on from where it was, not from the first page again.
        const key = 'posts:' + way.secUid;
        const kept = state.cursors.get(key);
        r = await ask('userPosts', { secUid: way.secUid, cursor: 0 });
        if (kept) state.cursors.set(key, kept);
      } else r = await replay(way.pattern);
    } finally { refreshing = false; }
    if (!r.ok) {
      announce(r.missing ? 'TikTok has not loaded this list on this page yet, so there is nothing to refresh.' : 'TikTok did not answer. Try Refresh numbers again in a moment.');
      return;
    }
    // A video TikTok sent again is stored afresh; count those, and those whose numbers moved.
    let back = 0, changed = 0;
    for (const id of c.order) {
      const it = c.items.get(id);
      if (!was.has(id) || it === was.get(id)) continue;
      back++;
      if (sig(it) !== sig(was.get(id))) changed++;
    }
    if (ui.open && ui.view === 'list' && ui.ctx.name === name) updateListNumbers(name);
    // TikTok may send only some of them again (the last page it loaded): say how many.
    const total = c.order.length;
    if (!back) announce('TikTok sent no new numbers for these videos.');
    else announce(`Numbers checked for ${back < total ? `${back} of ${total} videos` : M.sayCount(back, 'video')}. ${changed ? `${changed} changed.` : 'No change.'}`);
  }

  // ---------- opening a view after moving to another page ----------
  let pending = null;
  try { pending = JSON.parse(sessionStorage.getItem('tta-pending') || 'null'); } catch (_) {}
  if (pending && Date.now() - pending.ts > 60000) pending = null;
  // Keep the new page quiet until the view opens.
  function quietUntilOpen() {
    const quiet = (e) => { if (pending && e.target && e.target.tagName === 'VIDEO') { try { e.target.pause(); } catch (_) {} } };
    document.addEventListener('play', quiet, true);
    setTimeout(() => document.removeEventListener('play', quiet, true), 20000);
  }
  if (pending) quietUntilOpen();
  // A request kept by the background, for a page on another site (LIVE Center).
  function takePending() {
    if (!hasChrome || !chrome.runtime || !chrome.runtime.sendMessage) return Promise.resolve(null);
    return new Promise((done) => {
      const t = setTimeout(() => done(null), 1500);
      try { chrome.runtime.sendMessage({ type: 'pending-take' }, (r) => { void chrome.runtime.lastError; clearTimeout(t); done(r && r.pending && typeof r.pending === 'object' ? r.pending : null); }); } catch (_) { clearTimeout(t); done(null); }
    });
  }
  // Done with it: forget it here, and in the background when it came from there.
  function pendingDone(p) {
    try { sessionStorage.removeItem('tta-pending'); } catch (_) {}
    if (p && p.viaBg) try { chrome.runtime.sendMessage({ type: 'pending-done' }, () => void chrome.runtime.lastError); } catch (_) {}
  }
  function checkPending(force) {
    if (!pending || !document.body) return;
    const p = pending;
    if (p.arrive) {
      pending = null;
      pendingDone(p);
      sayArrival(p.arrive);
      return;
    }
    let ready = false;
    if (p.view === 'list') {
      if (p.name === 'My videos') ready = !!(state.collections.get('My videos') && state.collections.get('My videos').order.length);
      else ready = !!(state.collections.get(p.name) && state.collections.get(p.name).order.length);
    } else if (p.view === 'comments') {
      ready = p.videoId ? !!(state.comments.get(String(p.videoId)) && state.comments.get(String(p.videoId)).size) : state.comments.size > 0;
    } else if (p.view === 'post') {
      ready = !!document.querySelector('input[type=file]');
    } else if (p.view === 'video') {
      const it = findItem(p.id);
      ready = !!(it && !it.partial) && (!p.action || !!findFirst(p.action === 'comment' ? R.actions.commentBox : R.actions[p.action]));
    } else if (p.view === 'livechat') {
      ready = onLiveRoom() && !!(live.node || findFirst(R.live.container));
    } else ready = false; // reader and home wait for the timer so the page can draw
    if (!ready && !force) return;
    pending = null;
    pendingDone(p);
    openView(p.view, p);
    if (p.view === 'video' && p.action) {
      const it = findItem(p.id);
      if (it) setTimeout(() => doAction(p.action, it, p.text), 800);
      else announce('The video did not load, so nothing was pressed.');
    } else if (!ready) {
      // Said only where it is true, with what to do on that screen.
      const wait = {
        list: 'TikTok is still loading this list. Use Load more in a moment.',
        comments: 'TikTok is still loading the comments. Use Load more comments in a moment.',
        video: 'TikTok is still loading this video.',
        livechat: onLiveRoom() ? 'The chat has not appeared yet. If this account is not LIVE now, there is no chat to read.' : 'This account is not LIVE now, so there is no chat to read.',
      }[p.view];
      if (wait) setTimeout(() => announce(wait), 400);
    }
  }

  // ---------- messages from the extension's background ----------
  if (globalThis.chrome && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, sender, reply) => {
      if (!alive) return;
      // The background asks whether Access for TikTok runs in this tab, before starting it here.
      if (msg && msg.type === 'ping') { reply({ ok: true }); return; }
      if (msg && msg.type === 'toggle') toggleView();
      if (msg && msg.type === 'goto') { if (ui.open && ui.view === 'goto') goBack(); else openView('goto'); }
      if (msg && msg.type === 'go' && msg.place) goPlace(msg.place);
      if (msg && msg.type === 'live-read') toggleLiveReading();
      if (msg && msg.type === 'update-available' && msg.update && newerVersion(msg.update.version, VERSION)) state.update = msg.update;
    });
  }
  // New recipes from the update feed reach this tab as soon as the background
  // stores them, so a fix for a TikTok change works without reloading.
  if (hasChrome && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (!alive || area !== 'local' || !ch.remoteRecipes) return;
      const liveBefore = JSON.stringify(R.live || null);
      if (!applyRemote(ch.remoteRecipes.newValue)) return;
      if (JSON.stringify(R.live || null) !== liveBefore) {
        if (live.observer) { live.observer.disconnect(); live.observer = null; }
        live.node = null; // liveTick finds the chat again with the new recipes
      }
      try { fixPage(); } catch (_) {}
      const hadTrouble = !state.health.ok;
      scheduleHealth();
      if (hadTrouble) pageAnnounce('Access for TikTok got a fix for a TikTok change. If this page still does not work, press F5 to reload it.');
    });
  }
  // Fallback hotkey, for when the browser has not registered the shortcut.
  function onHotkey(e) {
    if (!alive) return;
    if (e.altKey && e.shiftKey && !e.ctrlKey && (e.key === 'V' || e.key === 'v' || e.code === 'KeyV')) {
      e.preventDefault(); e.stopPropagation(); toggleView();
    } else if (e.altKey && e.shiftKey && !e.ctrlKey && (e.key === 'G' || e.key === 'g' || e.code === 'KeyG')) {
      e.preventDefault(); e.stopPropagation();
      // A second press goes back to the screen you were on (or closes the view if Go to was opened from TikTok's page).
      if (ui.open && ui.view === 'goto') goBack(); else openView('goto');
    } else if (e.altKey && e.shiftKey && !e.ctrlKey && (e.key === 'L' || e.key === 'l' || e.code === 'KeyL')) {
      e.preventDefault(); e.stopPropagation(); toggleLiveReading();
    } else if (e.altKey && e.shiftKey && !e.ctrlKey && (onLiveRoom() || (ui.open && ui.view === 'livechat')) && (e.code === 'KeyN' || e.code === 'KeyM' || /^[nm]$/i.test(e.key))) {
      // On a LIVE page, and inside its LIVE screen: the counts, or the last message, on demand.
      e.preventDefault(); e.stopPropagation();
      if (e.code === 'KeyN' || /^n$/i.test(e.key)) sayLiveCounts(); else sayLastLiveMessage();
    } else if (e.key === 'Escape' && ui.open && !e.altKey && !e.ctrlKey && !e.metaKey && !e.composedPath().includes(ui.host)) {
      // Focus has fallen out of the view onto the page underneath: Escape still goes back.
      e.preventDefault(); e.stopPropagation(); goBack();
    }
  }
  window.addEventListener('keydown', onHotkey, true);

  // ---------- stopping this copy ----------
  // A newer copy has started in this tab, or the extension was updated or
  // turned off and this copy is cut off from it (chrome.runtime.id is gone).
  // Either way it stops at once everything it runs, so two copies never read
  // the same page or answer the same key. What it put on the page goes to the
  // newer copy ('replaced'); a copy cut off waits a moment for one, and only
  // then takes its things off the page and says what to do ('orphan').
  function retire(why) {
    if (alive) {
      alive = false;
      for (const t of timers) clearInterval(t);
      clearTimeout(fixTimer); clearTimeout(healthTimer); clearTimeout(scrollTimer);
      if (mineSaveTimer) { clearTimeout(mineSaveTimer); store.set('mine', state.mine); }
      try { observer.disconnect(); } catch (_) {}
      if (live.observer) { try { live.observer.disconnect(); } catch (_) {} live.observer = null; }
      live.node = null;
      clearTimeout(live.giftTimer); live.gifts.clear();
      stopLiveSpeech();
      try { stopPlayer(); } catch (_) {}
      window.removeEventListener('keydown', onHotkey, true);
    }
    if (why === 'replaced') { try { giveBackPage(); } catch (_) {} return; }
    // The extension was updated (a new copy comes within a second or two) or turned off.
    setTimeout(() => {
      if (replacedByNewer) return;
      try { closeView({ quiet: document.hidden }); } catch (_) {}
      for (const n of document.querySelectorAll('#tta-jump, [data-tta-card]')) n.remove();
      const sayIt = () => { if (!replacedByNewer) pageAnnounce(RELOAD_SAY); };
      if (document.hasFocus()) sayIt(); else window.addEventListener('focus', sayIt, { once: true });
    }, 4000);
  }
  // For the copy taking over: the page is given back as it is. Nothing starts
  // playing (what the view paused is marked, for the new view to play again
  // when it closes), focus stays put, and an open view stays on screen until
  // the new copy opens its own in its place. The video headings stay too:
  // the new copy takes them over.
  function giveBackPage() {
    for (const n of document.querySelectorAll('#tta-jump')) n.remove();
    if (!ui.open) return;
    for (const x of ui.resume || []) if (x.v.isConnected) x.v.setAttribute('data-tta-resume', x.mode);
    if (ui.lastFocus && ui.lastFocus.isConnected && ui.lastFocus.setAttribute) ui.lastFocus.setAttribute('data-tta-back', '');
    ui.resume = null;
    ui.open = false;
    bodyWatch.disconnect();
    setInert(false);
    const old = ui.host;
    // In case no new copy opens its view after all.
    setTimeout(() => { if (old && old.isConnected) old.remove(); }, 5000);
  }
  // What this copy knew, for the copy that takes over from it: TikTok's data
  // it caught, the screen of the view if it was open, and the LIVE chat so far.
  // HANDOVER names the shape of the data; a copy that expects another shape
  // takes only the screen.
  const HANDOVER = 1;
  function handOver() {
    const out = { format: HANDOVER, view: ui.open ? { view: ui.view, ctx: ui.ctx, history: ui.history } : null };
    out.state = {
      me: state.me, meKnown: state.meKnown, signedIn: state.signedIn, profile: state.profile, loadPath: state.loadPath,
      loadProfile: state.loadProfile, hydration: state.hydration, lastItemsAt: state.lastItemsAt,
      collections: [...state.collections.values()].map((c) => ({ ...c, items: [...c.items.values()] })),
      comments: [...state.comments].map(([k, m]) => [k, [...m.values()]]),
      cursors: [...state.cursors], seen: [...state.seen],
    };
    out.live = { room: live.room, announced: live.announced, log: live.log.slice(-300) };
    return out;
  }
  let handedView = null;
  function adoptHandover(text) {
    let h = null;
    try { h = JSON.parse(text); } catch (_) { return; }
    if (!h || typeof h !== 'object') return;
    if (h.view && typeof h.view.view === 'string') handedView = h.view;
    if (h.format !== HANDOVER || !h.state) return;
    const s = h.state;
    try {
      for (const k of ['me', 'meKnown', 'signedIn', 'profile', 'loadProfile', 'lastItemsAt']) if (k in s) state[k] = s[k];
      if (s.loadPath) state.loadPath = s.loadPath;
      if (s.hydration) state.hydration = s.hydration;
      for (const c of s.collections || []) state.collections.set(c.name, { ...c, items: new Map(c.items.map((it) => [it.id, it])) });
      for (const [k, list] of s.comments || []) state.comments.set(k, new Map(list.map((cm) => [cm.id, cm])));
      state.cursors = new Map(s.cursors || []);
      state.seen = new Map(s.seen || []);
    } catch (_) {}
    const l = h.live;
    if (l && l.room && Array.isArray(l.log)) {
      live.room = l.room; live.roomAt = Date.now(); live.announced = l.announced;
      live.log = l.log.slice(-300);
      live.handed = new Set(live.log.slice(-150).map(liveKey));
    }
  }
  // The view was open in the copy this one took over from: it opens again on
  // the same screen, in place of the old one.
  function reopenView(v) {
    openView(v.view, v.ctx || {});
    ui.history = Array.isArray(v.history) ? v.history.filter((x) => x && typeof x.view === 'string') : [];
    for (const old of document.querySelectorAll('#tta-host')) if (old !== ui.host) old.remove();
    for (const vid of document.querySelectorAll('video[data-tta-resume]')) {
      ui.resume.push({ v: vid, mode: vid.getAttribute('data-tta-resume') });
      vid.removeAttribute('data-tta-resume');
    }
    const back = document.querySelector('[data-tta-back]');
    if (back) back.removeAttribute('data-tta-back');
    ui.lastFocus = back;
    setTimeout(() => announce('Access for TikTok was updated.'), 400);
  }
  document.addEventListener('tta:takeover', () => {
    if (replacedByNewer) return; // already handed over
    // Still joined to the extension: this is the current copy, and it stays.
    if (alive && connected()) { document.dispatchEvent(new CustomEvent('tta:retired', { detail: 'stay' })); return; }
    replacedByNewer = true;
    let pass = '';
    try { pass = JSON.stringify(handOver()); } catch (_) { pass = JSON.stringify({ view: ui.open ? { view: String(ui.view) } : null }); }
    retire('replaced');
    document.dispatchEvent(new CustomEvent('tta:retired', { detail: pass }));
  });
  const checkCutOff = () => { if (alive && hadRuntime && !connected()) retire('orphan'); };
  window.addEventListener('focus', checkCutOff);
  document.addEventListener('visibilitychange', checkCutOff);

  // ---------- start ----------
  // Compares dotted versions by number, so 2026.12.07.10 is newer than 2026.12.07.9.
  function newerVersion(a, b) {
    const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const x = pa[i] || 0, y = pb[i] || 0; if (x !== y) return x > y; }
    return false;
  }
  // Newer recipes from the update feed. Each part replaces the built-in one; a
  // part that is a group (labels, live, actions...) is merged into it, so an
  // older feed copy cannot remove something this version needs. A part of the
  // wrong shape is ignored.
  function applyRemote(remote) {
    if (!remote || typeof remote !== 'object' || !remote.version || !newerVersion(remote.version, R.version)) return false;
    const kind = (v) => (Array.isArray(v) ? 'list' : v === null ? 'null' : typeof v);
    const next = { ...R };
    for (const [k, v] of Object.entries(remote)) {
      if (k in R && kind(R[k]) !== kind(v)) continue;
      next[k] = kind(v) === 'object' && kind(R[k]) === 'object' ? { ...R[k], ...v } : v;
    }
    // A heading sent without "except" keeps the one this version has for the
    // same part, so For You does not get its repeated caption heading back.
    if (next.headings !== R.headings && Array.isArray(next.headings)) {
      next.headings = next.headings.map((h) => {
        if (!h || typeof h !== 'object' || 'except' in h) return h;
        const mine = (R.headings || []).find((b) => b && b.selector === h.selector && b.except);
        return mine ? { ...h, except: mine.except } : h;
      });
    }
    R = next;
    return true;
  }
  async function start() {
    const s = await store.get('settings', null);
    if (s) settings = { ...DEFAULT_SETTINGS, ...s };
    const me = await store.get('me', null);
    // Not when this page has already said who is signed in, or that nobody is.
    if (me && !state.me && !state.meKnown) state.me = me;
    state.mine = await store.get('mine', {});
    mineLoaded = true;
    if (mineEarly.length) rememberMine(mineEarly.splice(0));
    applyRemote(await store.get('remoteRecipes', null));
    state.update = await store.get('updateAvailable', null);
    if (state.update && !newerVersion(state.update.version, VERSION)) state.update = null;
    if (!alive) return; // a newer copy took over while this one was starting
    addJumpButton();
    try { fixPage(); } catch (_) {}
    // Headings the copy before this one made that this one did not take over.
    for (const n of document.querySelectorAll('[data-tta-card]')) if (!ownMarks.has(n)) n.remove();
    if (handedView) { try { reopenView(handedView); } catch (_) {} handedView = null; }
    observer.observe(document.body, { childList: true, subtree: true });
    // Started in a page that was already open: ask for its baked-in data again
    // (ingest keeps it only if TikTok is still on the page it was made for).
    if (lateStart) document.dispatchEvent(new CustomEvent('tta:cmd', { detail: JSON.stringify({ type: 'hydration' }) }));
    // A copy started late missed this page's data, so only later pages are checked.
    if (!lateStart) scheduleHealth();
    if (!pending) {
      const p = await takePending();
      if (!alive) return;
      if (p && !pending) { pending = { ...p, viaBg: true }; quietUntilOpen(); }
    }
    if (pending) {
      const wait = pending.view === 'reader' || pending.view === 'home' ? 5000 : pending.view === 'livechat' ? 6000 : 12000;
      setTimeout(() => checkPending(true), wait);
      checkPending();
    }
  }
  if (handed) { adoptHandover(handed); handed = ''; }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();

  // For tests: a read-only window into the state.
  globalThis.__TTA_DEBUG = { state, openView, closeView, show, fixPage, humanize, get ui() { return ui; }, get alive() { return alive; }, get recipes() { return R; }, get live() { return live; }, get settings() { return settings; } };
})();
