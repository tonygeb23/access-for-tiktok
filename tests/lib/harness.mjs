// Shared plumbing for the Access for TikTok browser tests (e2e.mjs, health.mjs).
//
// A separate, headless, branded Chrome with its own throwaway profile, driven
// over --remote-debugging-pipe. Signed out of TikTok, muted, and SILENT:
//   * --mute-audio silences video and LIVE sound;
//   * computer voices ignore Chrome's mute, so on every page, before TikTok
//     or the extension runs, speechSynthesis.speak is replaced by a recorder
//     (window.__spoken) and data-tta-silent="1" is set on <html>, which makes
//     the extension write what it would say into data-tta-said instead;
//   * the extension's own world gets a second recorder (__ttaIsoSpoken) as
//     soon as it exists, so even a bug that ignores data-tta-silent is
//     caught and recorded, never heard.
// Nothing here signs in anywhere or touches the user's own Chrome profile.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

export const testsDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const extPath = resolve(testsDir, '..', 'extension');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --name=value and --flag arguments; anything else is positional.
export function parseArgs(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (const a of argv) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    if (m) out[m[1]] = m[2] === undefined ? true : m[2];
    else out._.push(a);
  }
  return out;
}

// The extension's own recipes.js, loaded fresh, so tests never keep a second copy.
export function loadRecipes() {
  const req = createRequire(import.meta.url);
  const p = join(extPath, 'recipes.js');
  delete req.cache[req.resolve(p)];
  return req(p);
}
export function loadModel() {
  const req = createRequire(import.meta.url);
  return req(join(extPath, 'model.js'));
}

// ---------- silence ----------
export const SILENT_MAIN = `(() => {
  const mark = () => {
    const d = document.documentElement;
    if (!d) { setTimeout(mark, 5); return; }
    if (d.getAttribute('data-tta-silent') !== '1') d.setAttribute('data-tta-silent', '1');
    if (!window.__ttaSilentWatch) {
      window.__ttaSilentWatch = new MutationObserver(mark);
      window.__ttaSilentWatch.observe(d, { attributes: true, attributeFilter: ['data-tta-silent'] });
    }
  };
  mark();
  document.addEventListener('DOMContentLoaded', mark);
  window.__spoken = [];
  const rec = (u) => { window.__spoken.push(String(u && u.text)); };
  try { if (window.SpeechSynthesis) SpeechSynthesis.prototype.speak = function (u) { rec(u); }; } catch (_) {}
  try { const ss = window.speechSynthesis; if (ss) { ss.speak = rec; ss.cancel = () => {}; } } catch (_) {}
})();
// Test instrument: every text the extension puts in its page live region
// (#tta-live, what NVDA would announce), with the time it appeared.
(() => {
  window.__ttaLiveLog = [];
  let last = '';
  const look = () => {
    const r = document.getElementById('tta-live');
    const t = r ? (r.textContent || '').trim() : '';
    if (t && t !== last) window.__ttaLiveLog.push({ t: Date.now(), text: t, role: r.getAttribute('role'), live: r.getAttribute('aria-live') });
    last = t;
  };
  new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true });
})();`;

const SILENT_ISOLATED = `(() => {
  if (globalThis.__ttaIsoStub) return 'already';
  globalThis.__ttaIsoStub = true;
  globalThis.__ttaIsoSpoken = [];
  const rec = (u) => { globalThis.__ttaIsoSpoken.push(String(u && u.text)); setTimeout(() => { try { u && u.onend && u.onend(); } catch (_) {} }, 50); };
  try { if (globalThis.SpeechSynthesis) SpeechSynthesis.prototype.speak = function (u) { rec(u); }; } catch (_) {}
  try { if (globalThis.speechSynthesis) speechSynthesis.speak = rec; } catch (_) {}
  return 'stubbed';
})()`;

// ---------- Chrome (and Brave, which is built on it) ----------
export const BRAVE = 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe';
export function findChrome() {
  return [
    process.env.TTA_CHROME,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
  ].filter(Boolean).find(existsSync);
}

export class Browser {
  static async launch({ width = 1366, height = 900, log = () => {} } = {}) {
    const exe = findChrome();
    if (!exe) throw new Error('Google Chrome was not found');
    const prof = mkdtempSync(join(tmpdir(), 'tta-test-'));
    const proc = spawn(exe, [
      '--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
      `--user-data-dir=${prof}`, '--mute-audio', '--autoplay-policy=no-user-gesture-required',
      `--window-size=${width},${height}`, '--no-first-run', '--no-default-browser-check',
      '--lang=en-US', '--disable-search-engine-choice-screen', 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    const b = new Browser(proc, prof, log, exe);
    const v = await b.send('Browser.getVersion');
    b.version = v.product;
    b.name = /brave/i.test(exe) ? 'Brave' : /msedge/i.test(exe) ? 'Edge' : 'Chrome';
    return b;
  }

  constructor(proc, prof, log, exe) {
    this.proc = proc; this.prof = prof; this.log = log; this.exe = exe;
    this.id = 0; this.pend = new Map(); this.listeners = new Set(); this.closed = false;
    this.to = proc.stdio[3]; this.from = proc.stdio[4];
    let buf = '';
    this.from.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\0')) >= 0) {
        let msg; try { msg = JSON.parse(buf.slice(0, i)); } catch (_) { msg = null; }
        buf = buf.slice(i + 1);
        if (!msg) continue;
        if (msg.id && this.pend.has(msg.id)) { const p = this.pend.get(msg.id); this.pend.delete(msg.id); clearTimeout(p.timer); p.resolve(msg); }
        else for (const fn of this.listeners) { try { fn(msg); } catch (_) {} }
      }
    });
    proc.on('exit', () => { this.closed = true; for (const p of this.pend.values()) { clearTimeout(p.timer); p.resolve({ error: { message: 'Chrome exited' } }); } this.pend.clear(); });
  }

  // Raw send: resolves with the whole reply ({result} or {error}).
  raw(method, params = {}, sessionId, timeout = 30000) {
    if (this.closed) return Promise.resolve({ error: { message: 'Chrome is closed' } });
    return new Promise((resolve) => {
      const i = ++this.id;
      const timer = setTimeout(() => { if (this.pend.has(i)) { this.pend.delete(i); resolve({ error: { message: `timeout after ${timeout} ms: ${method}` } }); } }, timeout);
      this.pend.set(i, { resolve, timer });
      this.to.write(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
    });
  }

  async send(method, params, sessionId, timeout) {
    const r = await this.raw(method, params, sessionId, timeout);
    if (r.error) throw new Error(`${method}: ${r.error.message}${r.error.data ? ' (' + r.error.data + ')' : ''}`);
    return r.result;
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  async loadExtension(path = extPath) {
    const r = await this.send('Extensions.loadUnpacked', { path });
    this.extId = r.id;
    return r.id;
  }

  // The extension's service worker: attach, collect its errors, and keep the
  // daily update check from replacing the local recipes.js during a test.
  async attachServiceWorker({ blockFeed = true, timeout = 15000 } = {}) {
    const t0 = Date.now();
    let target = null;
    while (Date.now() - t0 < timeout) {
      const { targetInfos } = await this.send('Target.getTargets');
      target = targetInfos.find((t) => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${this.extId}/`));
      if (target) break;
      await sleep(300);
    }
    if (!target) return null;
    const { sessionId } = await this.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    const sw = { sessionId, url: target.url, exceptions: [], errors: [] };
    this.on((msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === 'Runtime.exceptionThrown') sw.exceptions.push(exceptionText(msg.params.exceptionDetails));
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') sw.errors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    });
    await this.send('Runtime.enable', {}, sessionId);
    sw.eval = async (expr) => {
      const r = await this.send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(exceptionText(r.exceptionDetails));
      return r.result.value;
    };
    if (blockFeed) {
      sw.feedBlocked = await sw.eval(`
        await chrome.alarms.clear('tta-update');
        if (!globalThis.__ttaFeedBlocked) {
          const real = globalThis.fetch;
          globalThis.fetch = (u, o) => String(u && u.url || u).includes('tgstudios.app') ? Promise.reject(new Error('update feed blocked by the test')) : real(u, o);
          globalThis.__ttaFeedBlocked = true;
        }
        return true;`).catch((e) => 'could not block: ' + e.message);
    }
    this.sw = sw;
    return sw;
  }

  async newPage() {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const p = new Page(this, targetId, sessionId);
    await p.init();
    return p;
  }

  async close() {
    try { await this.raw('Browser.close', {}, undefined, 5000); } catch (_) {}
    await sleep(500);
    try { this.to.end(); } catch (_) {}
    try { this.proc.kill(); } catch (_) {}
    for (let i = 0; i < 10; i++) {
      try { rmSync(this.prof, { recursive: true, force: true }); break; } catch (_) { await sleep(400); }
    }
  }
}

export function exceptionText(d) {
  if (!d) return '';
  const ex = d.exception;
  const text = (ex && (ex.description || ex.value)) || d.text || 'exception';
  return `${text}${d.url ? ' @ ' + d.url + ':' + (d.lineNumber + 1) : ''}`.slice(0, 600);
}

export class Page {
  constructor(browser, targetId, sessionId) {
    this.b = browser; this.targetId = targetId; this.sessionId = sessionId;
    this.contexts = new Map(); // ctxId -> context description
    this.isoCtx = null; this.mainFrameId = null;
    this.exceptions = []; // every exception on the page: { text, ext, page }
    this.extConsoleErrors = [];
    this.loads = 0;
    this.net = new Map(); // requestId -> { url, path, status, bytes, done, page }
    this.speechLog = []; // speech found on pages already left: { page, spoken, iso, said, silent }
    browser.on((msg) => this.onEvent(msg));
  }

  // Record TikTok's API replies (status and body size), so a test can tell
  // "TikTok sent nothing" apart from "the extension lost what TikTok sent".
  async enableNetwork() {
    await this.S('Network.enable', { maxPostDataSize: 0 });
  }
  apiReplies(pathPart) {
    return [...this.net.values()].filter((r) => r.path.includes(pathPart));
  }

  S(method, params, timeout) { return this.b.send(method, params, this.sessionId, timeout); }

  async init() {
    await this.S('Runtime.enable');
    await this.S('Page.enable');
    const ft = await this.S('Page.getFrameTree');
    this.mainFrameId = ft.frameTree.frame.id;
    const ua = (await this.S('Runtime.evaluate', { expression: 'navigator.userAgent', returnByValue: true })).result.value.replace('HeadlessChrome', 'Chrome');
    await this.S('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: 'en-US,en' });
    await this.S('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    await this.S('Page.addScriptToEvaluateOnNewDocument', { source: SILENT_MAIN });
  }

  isExtensionContext(c) {
    const a = c.auxData || {};
    return a.type === 'isolated' && (c.origin === `chrome-extension://${this.b.extId}` || /Access for TikTok/.test(c.name || ''));
  }

  onEvent(msg) {
    if (msg.sessionId !== this.sessionId) return;
    const p = msg.params || {};
    switch (msg.method) {
      case 'Runtime.executionContextCreated': {
        const c = p.context;
        this.contexts.set(c.id, c);
        if (this.isExtensionContext(c) && (!this.mainFrameId || (c.auxData && c.auxData.frameId === this.mainFrameId))) {
          this.isoCtx = c.id;
          // Second layer of silence, inside the extension's own world.
          this.b.raw('Runtime.evaluate', { expression: SILENT_ISOLATED, contextId: c.id, returnByValue: true }, this.sessionId).catch(() => {});
        }
        break;
      }
      case 'Runtime.executionContextDestroyed':
        this.contexts.delete(p.executionContextId);
        if (p.executionContextId === this.isoCtx) this.isoCtx = null;
        break;
      case 'Runtime.executionContextsCleared':
        this.contexts.clear(); this.isoCtx = null;
        break;
      case 'Runtime.exceptionThrown': {
        const d = p.exceptionDetails;
        const text = exceptionText(d);
        const ctx = this.contexts.get(d.executionContextId);
        const ext = !!(this.b.extId && (text.includes(this.b.extId) || (d.url || '').includes(this.b.extId) || (ctx && this.isExtensionContext(ctx))));
        this.exceptions.push({ text, ext, page: this.url });
        break;
      }
      case 'Runtime.consoleAPICalled': {
        const ctx = this.contexts.get(p.executionContextId);
        if (p.type === 'error' && ctx && this.isExtensionContext(ctx)) this.extConsoleErrors.push(p.args.map((a) => a.value ?? a.description ?? '').join(' '));
        break;
      }
      case 'Network.responseReceived': {
        const u = p.response.url || '';
        if (/^https:\/\/[^/]*tiktok\.com\/(api|webcast|tiktok)\//.test(u)) {
          let path = u; try { path = new URL(u).pathname; } catch (_) {}
          this.net.set(p.requestId, { url: u.slice(0, 300), path, status: p.response.status, bytes: 0, done: false, page: this.url, t: Date.now() });
        }
        break;
      }
      case 'Network.dataReceived': { const r = this.net.get(p.requestId); if (r) r.bytes += p.dataLength || 0; break; }
      case 'Network.loadingFinished': { const r = this.net.get(p.requestId); if (r) r.done = true; break; }
      case 'Network.loadingFailed': { const r = this.net.get(p.requestId); if (r) { r.done = true; r.failed = p.errorText; } break; }
      case 'Page.loadEventFired': this.loads++; break;
      case 'Page.frameNavigated':
        if (!p.frame.parentId) { this.mainFrameId = p.frame.id; this.url = p.frame.url; }
        break;
      default:
    }
  }

  // Evaluate in TikTok's page (main world). The expression is the body of an
  // async function: use return. Throws when the page throws.
  async evalMain(body, { timeout = 60000 } = {}) {
    const r = await this.S('Runtime.evaluate', { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true, userGesture: true }, timeout);
    if (r.exceptionDetails) throw new Error('page: ' + exceptionText(r.exceptionDetails));
    return r.result.value;
  }

  // Evaluate in the extension's content-script world (where __TTA_DEBUG lives).
  async evalExt(body, { timeout = 60000, wait = 15000 } = {}) {
    const t0 = Date.now();
    while (!this.isoCtx && Date.now() - t0 < wait) await sleep(200);
    if (!this.isoCtx) throw new Error('the extension\'s content script world never appeared on this page');
    const r = await this.S('Runtime.evaluate', { expression: `(async () => { ${body} })()`, contextId: this.isoCtx, awaitPromise: true, returnByValue: true }, timeout);
    if (r.exceptionDetails) throw new Error('extension world: ' + exceptionText(r.exceptionDetails));
    return r.result.value;
  }

  // Poll until fn() returns something truthy; returns the last value (falsy on timeout).
  async waitFor(fn, { timeout = 20000, interval = 500 } = {}) {
    const t0 = Date.now();
    let v;
    for (;;) {
      try { v = await fn(); } catch (_) { v = undefined; }
      if (v) return v;
      if (Date.now() - t0 > timeout) return v;
      await sleep(interval);
    }
  }
  waitMain(body, opts) { return this.waitFor(() => this.evalMain(body, { timeout: 15000 }), opts); }
  waitExt(body, opts) { return this.waitFor(() => this.evalExt(body, { timeout: 15000, wait: 2000 }), opts); }

  // Keep what the page we are leaving said (or would have said).
  async noteSpeech() {
    const rec = await this.speechRecord().catch(() => null);
    if (rec) this.speechLog.push({ page: this.url, ...rec });
    return rec;
  }

  async go(url, { settle = 4000, timeout = 45000 } = {}) {
    if (this.url && this.url !== 'about:blank') await this.noteSpeech();
    const before = this.loads;
    this.isoCtx = null;
    const r = await this.S('Page.navigate', { url });
    if (r.errorText) throw new Error(`navigate ${url}: ${r.errorText}`);
    const t0 = Date.now();
    while (this.loads === before && Date.now() - t0 < timeout) await sleep(200);
    await sleep(settle);
    return this.loads > before;
  }

  async href() { try { return await this.evalMain('return location.href;', { timeout: 5000 }); } catch (_) { return null; } }

  // A real key press through Chrome's input pipeline (Input.dispatchKeyEvent).
  // mods: 1 Alt, 2 Ctrl, 4 Meta, 8 Shift.
  async key(key, { code, vk, mods = 0, text } = {}) {
    const single = key.length === 1;
    code = code || (single ? (/[a-z]/i.test(key) ? 'Key' + key.toUpperCase() : /\d/.test(key) ? 'Digit' + key : '') : key);
    vk = vk || (single ? key.toUpperCase().charCodeAt(0) : ({ Escape: 27, Enter: 13, Tab: 9, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, ' ': 32 })[key]);
    const base = { key, code, modifiers: mods, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
    await this.S('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    if (text !== undefined || (single && !(mods & 7))) await this.S('Input.dispatchKeyEvent', { type: 'char', ...base, text: text ?? key, unmodifiedText: text ?? key });
    await this.S('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }
  altShift(letter) { return this.key(letter.toUpperCase(), { code: 'Key' + letter.toUpperCase(), vk: letter.toUpperCase().charCodeAt(0), mods: 1 | 8 }); }

  // What was spoken or would have been: all three must stay empty or silent.
  async speechRecord() {
    const main = await this.evalMain(`return { spoken: window.__spoken || null, silent: document.documentElement.getAttribute('data-tta-silent'), said: JSON.parse(document.documentElement.getAttribute('data-tta-said') || '[]') };`).catch((e) => ({ error: e.message }));
    const iso = this.isoCtx ? await this.evalExt('return { stub: !!globalThis.__ttaIsoStub, spoken: globalThis.__ttaIsoSpoken || [] };', { wait: 1000 }).catch((e) => ({ error: e.message })) : { error: 'no extension world' };
    return { ...main, iso };
  }

  extExceptions() { return this.exceptions.filter((e) => e.ext || /Access for TikTok|__TTA|tta-|content\.js|hook\.js|model\.js|recipes\.js/.test(e.text)); }
}

// ---------- results ----------
export class Report {
  constructor(title) { this.title = title; this.rows = []; this.started = Date.now(); }

  add(name, status, details = '', extra = {}) {
    const d = typeof details === 'string' ? details : JSON.stringify(details);
    const row = { name, status, details: d, at: Date.now(), ...extra };
    this.rows.push(row);
    console.log(`${status.padEnd(4)}  ${name}${d ? '  |  ' + d : ''}`);
    return status === 'PASS';
  }
  ok(name, cond, details, extra) { return this.add(name, cond ? 'PASS' : 'FAIL', details, extra); }
  skip(name, why, extra) { return this.add(name, 'SKIP', why, extra); }
  warn(name, details, extra) { return this.add(name, 'WARN', details, extra); }

  // A group of checks; if it throws, that is a FAIL with the reason.
  async step(name, fn) {
    try { return await fn(); }
    catch (e) { this.add(name, 'FAIL', 'stopped: ' + String(e && e.message || e).split('\n')[0].slice(0, 400)); return undefined; }
  }

  get failed() { return this.rows.filter((r) => r.status === 'FAIL'); }

  printSummary() {
    const counts = {};
    for (const r of this.rows) counts[r.status] = (counts[r.status] || 0) + 1;
    const w = Math.min(60, Math.max(5, ...this.rows.map((r) => r.name.length)));
    console.log(`\n=== ${this.title}: summary ===`);
    console.log(`${'#'.padStart(3)}  ${'Result'.padEnd(6)}  ${'Check'.padEnd(w)}  Details`);
    this.rows.forEach((r, i) => {
      const name = r.name.length > w ? r.name.slice(0, w - 1) + '…' : r.name.padEnd(w);
      const det = r.details.length > 140 ? r.details.slice(0, 139) + '…' : r.details;
      console.log(`${String(i + 1).padStart(3)}  ${r.status.padEnd(6)}  ${name}  ${det}`);
    });
    const secs = Math.round((Date.now() - this.started) / 1000);
    console.log(`\n${this.rows.length} checks: ${['PASS', 'FAIL', 'WARN', 'SKIP'].map((s) => `${counts[s] || 0} ${s}`).join(', ')}. ${secs} seconds.`);
    if (this.failed.length) {
      console.log('\nFailures:');
      for (const r of this.failed) console.log(`- ${r.name}: ${r.details}`);
    }
    console.log(this.failed.length ? 'RESULT: FAIL' : 'RESULT: PASS');
    return this.failed.length;
  }
}

// A hard stop so a hung Chrome never leaves a test running forever.
export function watchdog(ms, onFire) {
  const t = setTimeout(async () => {
    console.error(`\nWATCHDOG: the run took longer than ${Math.round(ms / 1000)} s; stopping.`);
    try { await onFire(); } catch (_) {}
    process.exit(1);
  }, ms);
  t.unref();
  return t;
}

// --browser=chrome (the default), brave or firefox. Brave runs the Chrome
// plumbing with Brave's own program; Firefox has its own (lib/firefox.mjs).
export async function launchBrowser(kind = 'chrome', opts = {}) {
  kind = String(kind || 'chrome').toLowerCase();
  if (kind === 'firefox') { const { FirefoxBrowser } = await import('./firefox.mjs'); return FirefoxBrowser.launch(opts); }
  if (kind === 'brave') { if (!process.env.TTA_CHROME) process.env.TTA_CHROME = BRAVE; if (!existsSync(process.env.TTA_CHROME)) throw new Error('Brave was not found'); }
  return Browser.launch(opts);
}

// The same keys, whichever order a browser names them in ("Shift+Alt+V" in Brave).
export const sameKeys = (a, b) => !!a && !!b && String(a).split('+').sort().join('+') === String(b).split('+').sort().join('+');
