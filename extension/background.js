// Access for TikTok: background.
// 1. Passes the hotkey to the TikTok tab.
// 2. Once a day, and whenever a page reports trouble, checks the update feed:
//    new site recipes are applied at once, in open tabs too (data only,
//    signature checked); a new version of the extension itself is announced in the view.
// 3. Each time it starts (installed, updated, turned back on), starts the new
//    copy in TikTok tabs already open, so their keys keep working without
//    reloading the page.

// Where the update feed lives. tools/feed.py signs and publishes it; the key is
// ~/.tgstudios/tiktok-access-feed-key.pem on the maintainer's computer and never leaves it.
const FEED_URL = 'https://tgstudios.app/updates/access-for-tiktok-feed.json';
// Ed25519 public key (raw, base64) that signs the feed. Empty means unsigned feeds are refused.
const FEED_PUBLIC_KEY = 'gqHje+cPDzEvuKKJkdBiKMtS27lH0tXdIk99rHC5wU0=';

const TIKTOK = /^https:\/\/(www|livecenter)\.tiktok\.com\//;
const SITES = ['https://www.tiktok.com/*', 'https://livecenter.tiktok.com/*'];
// Firefox installs from its add-ons site, which updates it by itself.
const FIREFOX = typeof browser !== 'undefined' && !!(browser.runtime && browser.runtime.getBrowserInfo);

// Firefox (about:addons, Permissions) and Chrome ("Site access") let people
// turn off the extension's access to TikTok. Without it nothing works there,
// so a key or the toolbar button asks for it again. The ask must come straight
// from the key press, so whether access is on is kept here, ready.
let siteAccess = true;
const checkAccess = () => chrome.permissions.contains({ origins: SITES }).then((ok) => { siteAccess = ok; }, () => {});
checkAccess();
chrome.permissions.onAdded.addListener(checkAccess);
chrome.permissions.onRemoved.addListener(checkAccess);
function askAccess() {
  chrome.permissions.request({ origins: SITES }).then((ok) => { siteAccess = ok; if (ok) injectIntoOpenTabs(); }, () => {});
}

// Places a key can open even from a page that is not TikTok.
const PLACES = {
  f: 'https://www.tiktok.com/foryou', p: 'https://www.tiktok.com/profile', s: 'https://www.tiktok.com/tiktokstudio',
  u: 'https://www.tiktok.com/tiktokstudio/upload',
  m: 'https://www.tiktok.com/messages', t: 'https://www.tiktok.com/setting',
};

// The content scripts and the order they run in (see manifest.json).
const PAGE_HOOK = ['hook.js'];
const PAGE_SCRIPTS = ['recipes.js', 'model.js', 'content.js'];

// Start Access for TikTok in a tab that is already open. hook.js guards itself, so
// a page that already has it keeps the one it has; the new content.js asks any
// older copy in the tab to stop first (and leaves if a current one runs there).
async function injectInto(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: PAGE_HOOK, world: 'MAIN' }).catch(() => {});
    await chrome.scripting.executeScript({ target: { tabId }, files: PAGE_SCRIPTS });
    return true;
  } catch (_) { return false; }
}

const missingReceiver = (e) => /Receiving end does not exist|Could not establish connection/i.test(String(e && e.message || e));

// Whether Access for TikTok already runs in this tab: a copy there answers.
async function runsIn(tabId) {
  try { await chrome.tabs.sendMessage(tabId, { type: 'ping' }); return true; } catch (e) { return !missingReceiver(e); }
}

async function injectIntoOpenTabs() {
  let tabs = [];
  try { tabs = await chrome.tabs.query({ url: ['https://www.tiktok.com/*', 'https://livecenter.tiktok.com/*'] }); } catch (_) {}
  for (const t of tabs) if (t.id && !t.discarded && !(await runsIn(t.id))) await injectInto(t.id);
}

// Send a key's message to a TikTok tab. If nothing in the tab answers (it was
// open while Access for TikTok updated), start Access for TikTok there and send again.
async function deliver(tabId, msg) {
  try { await chrome.tabs.sendMessage(tabId, msg); return; } catch (e) { if (!missingReceiver(e)) return; }
  if (await injectInto(tabId)) {
    for (let i = 0; i < 3; i++) {
      try { await chrome.tabs.sendMessage(tabId, msg); return; } catch (e) { if (!missingReceiver(e)) return; }
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  // Could not reach the page at all: say what to do on the toolbar button.
  chrome.action.setTitle({ tabId, title: 'Access for TikTok: press F5 to reload this page so its keys work again.' }).catch(() => {});
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (!siteAccess) { askAccess(); return; }
  const t = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  const onTikTok = !!(t && t.id && TIKTOK.test(t.url || ''));
  const send = (msg) => deliver(t.id, msg);
  if (command === 'toggle-view') { if (onTikTok) send({ type: 'toggle' }); else chrome.tabs.create({ url: PLACES.f }); return; }
  if (command === 'live-read') { if (onTikTok) send({ type: 'live-read' }); return; }
  if (command === 'go-menu') { if (onTikTok) send({ type: 'goto' }); else chrome.tabs.create({ url: PLACES.f }); return; }
  const m = /^go-([a-z])$/.exec(command);
  if (m) { if (onTikTok) send({ type: 'go', place: m[1] }); else if (PLACES[m[1]]) chrome.tabs.create({ url: PLACES[m[1]] }); }
});

// Clicking the toolbar button does the same as the hotkey: on TikTok it opens
// or closes the view; anywhere else it opens For You.
chrome.action.onClicked.addListener((tab) => {
  if (!siteAccess) { askAccess(); return; }
  if (tab && tab.id && TIKTOK.test(tab.url || '')) deliver(tab.id, { type: 'toggle' });
  else chrome.tabs.create({ url: PLACES.f });
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('tta-update', { periodInMinutes: 24 * 60, delayInMinutes: 1 });
});
// Chrome does not start content scripts in tabs that were already open (Firefox
// does, and then each tab already answers). So,
// once each time Access for TikTok starts (installed, updated, turned back on, or
// Chrome started), it starts itself in TikTok tabs where it does not run yet.
// Session storage is emptied each of those times, and only then.
chrome.storage.session.get('startedInTabs').then(({ startedInTabs }) => {
  if (startedInTabs) return;
  return chrome.storage.session.set({ startedInTabs: true }).then(injectIntoOpenTabs);
}).catch(() => {});
chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.get('tta-update', (a) => { if (!a) chrome.alarms.create('tta-update', { periodInMinutes: 24 * 60, delayInMinutes: 1 }); });
});
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'tta-update') checkFeed('daily');
  if (a.name === 'tta-files') reloadIfFilesChanged();
});

// The Access for TikTok program updates this folder's files. When the copy on
// disk is newer than the one Chrome is running, reload to pick it up. Open
// TikTok tabs get the new copy right after (see startedInTabs above). The
// reload waits while a LIVE is open, so its chat reader is not cut off, and
// while you are on a TikTok tab, so nothing changes under you; but never
// more than 6 hours.
const RELOAD_WAIT_MAX = 6 * 3600 * 1000;
async function tiktokInUse() {
  try {
    const w = await chrome.windows.getLastFocused();
    if (!w || !w.focused) return false;
    const [t] = await chrome.tabs.query({ active: true, windowId: w.id });
    return !!(t && TIKTOK.test(t.url || ''));
  } catch (_) { return false; }
}
async function reloadIfFilesChanged() {
  try {
    const res = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' });
    const onDisk = (await res.json()).version;
    if (!onDisk || !newer(onDisk, chrome.runtime.getManifest().version)) return;
    const liveTabs = await chrome.tabs.query({ url: ['https://www.tiktok.com/@*/live*', 'https://livecenter.tiktok.com/*'] }).catch(() => []);
    if (liveTabs.length || await tiktokInUse()) {
      const { reloadWaitSince } = await chrome.storage.session.get('reloadWaitSince');
      if (!reloadWaitSince) { await chrome.storage.session.set({ reloadWaitSince: Date.now() }); return; }
      if (Date.now() - reloadWaitSince < RELOAD_WAIT_MAX) return;
    }
    await chrome.storage.session.remove('reloadWaitSince').catch(() => {});
    chrome.runtime.reload();
  } catch (_) { /* a half-written update: try again next time */ }
}
chrome.alarms.get('tta-files', (a) => { if (!a) chrome.alarms.create('tta-files', { periodInMinutes: 30, delayInMinutes: 2 }); });

// A page found no data: TikTok may have changed. Look for new recipes now, at
// most once an hour. The time is kept in storage, because Chrome stops this
// worker when idle and a plain variable would start again at 0.
let troubleBusy = false;
async function troubleCheck() {
  if (troubleBusy) return;
  troubleBusy = true;
  try {
    const { lastTroubleCheck = 0 } = await chrome.storage.session.get('lastTroubleCheck');
    if (Date.now() - lastTroubleCheck < 3600 * 1000) return;
    await chrome.storage.session.set({ lastTroubleCheck: Date.now() });
  } catch (_) { return; } finally { troubleBusy = false; }
  checkFeed('trouble');
}
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'health') troubleCheck();
});

// A button that leads to another TikTok site (LIVE Center) leaves what to open
// there with this worker, for that tab only. Pages of that tab ask for it as they
// start, within a minute; it is kept until one of them has opened it, because
// LIVE Center may first send you on to TikTok's sign-in page.
const PENDING_SITES = new Set(['https://www.tiktok.com', 'https://livecenter.tiktok.com']);
const senderOrigin = (sender) => { try { return sender.origin || new URL(sender.url).origin; } catch (_) { return ''; } };
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || !['pending-set', 'pending-take', 'pending-done'].includes(msg.type)) return;
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.tab.id == null || !PENDING_SITES.has(senderOrigin(sender))) { reply({}); return; }
  const key = 'pending:' + sender.tab.id;
  if (msg.type === 'pending-set') {
    if (!PENDING_SITES.has(msg.origin) || !msg.pending || typeof msg.pending !== 'object') { reply({}); return; }
    chrome.storage.session.set({ [key]: { origin: msg.origin, pending: msg.pending } }).then(() => reply({ ok: true }), () => reply({}));
    return true;
  }
  if (msg.type === 'pending-done') {
    chrome.storage.session.remove(key).then(() => reply({ ok: true }), () => reply({}));
    return true;
  }
  chrome.storage.session.get(key).then(async (r) => {
    const e = r[key];
    if (!e) { reply({}); return; }
    const age = Date.now() - (e.pending && e.pending.ts || 0);
    if (age >= 0 && age < 60000) { reply({ pending: e.pending }); return; }
    await chrome.storage.session.remove(key).catch(() => {});
    reply({});
  }, () => reply({}));
  return true;
});
chrome.tabs.onRemoved.addListener((tabId) => { chrome.storage.session.remove('pending:' + tabId).catch(() => {}); });

const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function verify(payload, sig) {
  if (!FEED_PUBLIC_KEY) return false;
  const key = await crypto.subtle.importKey('raw', b64(FEED_PUBLIC_KEY), { name: 'Ed25519' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'Ed25519' }, key, b64(sig), new TextEncoder().encode(payload));
}

const newer = (a, b) => {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const x = pa[i] || 0, y = pb[i] || 0; if (x !== y) return x > y; }
  return false;
};

async function checkFeed(reason) {
  if (!FEED_URL) return;
  try {
    const res = await fetch(FEED_URL, { cache: 'no-store' });
    if (!res.ok) return;
    const feed = await res.json();
    if (typeof feed.payload !== 'string' || typeof feed.sig !== 'string') return;
    if (!(await verify(feed.payload, feed.sig))) return;
    const data = JSON.parse(feed.payload);
    const out = { lastCheck: new Date().toISOString(), reason };
    if (data.recipes && data.recipes.version) {
      const cur = (await chrome.storage.local.get('remoteRecipes')).remoteRecipes;
      if (!cur || newer(data.recipes.version, cur.version)) {
        await chrome.storage.local.set({ remoteRecipes: data.recipes });
        out.recipes = data.recipes.version;
      }
    }
    const mine = chrome.runtime.getManifest().version;
    if (!FIREFOX && data.latest && data.latest.version && newer(data.latest.version, mine)) {
      const update = { version: data.latest.version, url: data.latest.url, notes: data.latest.notes || '' };
      await chrome.storage.local.set({ updateAvailable: update });
      const tabs = await chrome.tabs.query({ url: 'https://www.tiktok.com/*' });
      for (const t of tabs) chrome.tabs.sendMessage(t.id, { type: 'update-available', update }).catch(() => {});
    }
    await chrome.storage.local.set({ feedStatus: out });
  } catch (_) { /* try again tomorrow */ }
}
