// The Firefox side of the test plumbing: the same Browser / Page interface as
// harness.mjs, so e2e.mjs runs unchanged with --browser=firefox.
//
// A separate, headless Firefox with its own throwaway profile, driven over
// WebDriver BiDi. Signed out of TikTok, muted, and SILENT:
//   * media.volume_scale 0 silences video and LIVE sound;
//   * on every page, before TikTok or the extension runs, the page's
//     speechSynthesis.speak is replaced by a recorder (window.__spoken) and
//     data-tta-silent="1" is set on <html>, which makes the extension write
//     what it would say into data-tta-said instead;
//   * the test copy of the extension carries one more content script, run
//     before its own, that replaces speechSynthesis.speak inside the
//     extension's world with a recorder (__ttaIsoSpoken). In Firefox that
//     world sees its own copy of the page's objects, so the page-side
//     recorder does not reach it; this one does, from the very start.
// The test copy is made fresh in a temporary folder by tools/build_firefox.py
// plus three test-only files; the real Firefox build has none of them.
//
// Firefox lets a test run code neither in an extension's own world nor in its
// pages, so the test copy carries a small bridge (tta-test-bridge.js) in its
// content scripts. It hands the page a copy of what the extension holds
// (__ttaTestSnapshot), and passes a few fixed questions to the background
// (its keys, that it runs). The code e2e.mjs runs "in the extension" then runs
// in the page against that copy: it only reads, so a copy answers the same.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { testsDir, sleep } from './harness.mjs';

const projectDir = resolve(testsDir, '..');
const GECKO_ID = 'access-for-tiktok@tgstudios.app';

export function findFirefox() {
  return [
    process.env.TTA_FIREFOX,
    'C:/Program Files/Mozilla Firefox/firefox.exe',
    'C:/Program Files (x86)/Mozilla Firefox/firefox.exe',
  ].filter(Boolean).find(existsSync);
}

// ---------- the test copy of the extension ----------
const TEST_SILENCE = `// Test copy only: silence inside the extension's own world, before it starts.
(() => {
  if (globalThis.__ttaIsoStub) return;
  globalThis.__ttaIsoStub = true;
  globalThis.__ttaIsoSpoken = [];
  const rec = (u) => { globalThis.__ttaIsoSpoken.push(String(u && u.text)); setTimeout(() => { try { u && u.onend && u.onend(); } catch (_) {} }, 50); };
  rec.__ttaRecorder = true;
  const protoRec = function (u) { rec(u); };
  protoRec.__ttaRecorder = true;
  try { if (globalThis.SpeechSynthesis) SpeechSynthesis.prototype.speak = protoRec; } catch (_) {}
  try { if (globalThis.speechSynthesis) speechSynthesis.speak = rec; } catch (_) {}
})();
`;

const TEST_BG = `// Test copy only: keep the daily update check from replacing the local
// recipes during a test, write down the background's errors, and answer the
// bridge's fixed questions.
(() => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (u, o) => String(u && u.url || u).includes('tgstudios.app') ? Promise.reject(new Error('update feed blocked by the test')) : realFetch(u, o);
  let chain = Promise.resolve();
  const note = (kind, text) => {
    chain = chain.then(() => chrome.storage.local.get('ttaTestErrors')).then((r) => chrome.storage.local.set({ ttaTestErrors: [...((r && r.ttaTestErrors) || []), { kind, text: String(text).slice(0, 600) }].slice(-50) })).catch(() => {});
  };
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!msg || !msg.ttaTest) return;
    const answer = (p) => p.then((v) => reply({ v }), (e) => reply({ e: String(e && e.message || e) }));
    if (msg.ttaTest === 'ping') answer(Promise.resolve({ url: location.href, page: typeof document !== 'undefined' }));
    else if (msg.ttaTest === 'commands') answer(chrome.commands.getAll());
    else if (msg.ttaTest === 'access') answer(chrome.permissions.contains({ origins: ['https://www.tiktok.com/*', 'https://livecenter.tiktok.com/*'] }));
    else if (msg.ttaTest === 'errors') answer(chrome.storage.local.get('ttaTestErrors').then((r) => r.ttaTestErrors || []));
    else reply({ e: 'unknown question ' + msg.ttaTest });
    return true;
  });
  self.addEventListener('error', (e) => note('exception', (e.message || 'error') + (e.filename ? ' @ ' + e.filename + ':' + e.lineno : '')));
  self.addEventListener('unhandledrejection', (e) => { const r = e.reason; if (/update feed blocked by the test/.test(String(r && r.message || r))) return; note('exception', 'unhandled rejection: ' + String(r && (r.stack || r.message) || r)); });
  const ce = console.error.bind(console);
  console.error = (...a) => { note('error', a.map((x) => (x && x.message) || String(x)).join(' ')); ce(...a); };
})();
`;

const TEST_BRIDGE = `// Test copy only: what the extension holds, copied for the test in the page.
(() => {
  if (globalThis.__ttaTestBridge) return;
  globalThis.__ttaTestBridge = true;
  // A plain copy: Maps, Sets, arrays and objects (getters read); page nodes
  // and observers stay themselves; functions and promises are left out.
  const copyOf = (root) => {
    const seen = new Map();
    const copy = (v, d) => {
      if (v === null || (typeof v !== 'object' && typeof v !== 'function')) return v;
      if (typeof v === 'function') return undefined;
      if (seen.has(v)) return seen.get(v);
      if (v instanceof Node || v instanceof MutationObserver) return v;
      if (d > 14 || v instanceof Promise || v instanceof WeakMap || v instanceof WeakSet) return undefined;
      if (v instanceof Date) return new Date(v.getTime());
      if (v instanceof RegExp) return new RegExp(v.source, v.flags);
      if (v instanceof Map) { const m = new Map(); seen.set(v, m); for (const [k, x] of v) { const c = copy(x, d + 1); m.set(copy(k, d + 1), c === undefined ? null : c); } return m; }
      if (v instanceof Set) { const m = new Set(); seen.set(v, m); for (const x of v) { const c = copy(x, d + 1); if (c !== undefined) m.add(c); } return m; }
      if (Array.isArray(v)) { const a = []; seen.set(v, a); for (const x of v) { const c = copy(x, d + 1); a.push(c === undefined ? null : c); } return a; }
      const o = {}; seen.set(v, o);
      for (const k of Object.keys(v)) { let x; try { x = v[k]; } catch (_) { continue; } const c = copy(x, d + 1); if (c !== undefined) o[k] = c; }
      return o;
    };
    return copy(root, 0);
  };
  exportFunction(() => cloneInto(copyOf({
    __TTA_DEBUG: globalThis.__TTA_DEBUG || null, TTA_RECIPES: globalThis.TTA_RECIPES || null,
    __ttaIsoStub: !!globalThis.__ttaIsoStub, __ttaIsoSpoken: globalThis.__ttaIsoSpoken || [],
    // Whether the extension's own speak really is the recorder (no voice can be heard).
    __ttaIsoGuard: typeof speechSynthesis === 'undefined' ? 'no voices' : (speechSynthesis.speak && speechSynthesis.speak.__ttaRecorder === true ? 'recorder' : 'REAL'),
  }), window, { wrapReflectors: true }), window, { defineAs: '__ttaTestSnapshot' });
  // The background's answers: the page asks with tta-test:ask, the answer comes back as tta-test:answer.
  document.addEventListener('tta-test:ask', (e) => {
    let q; try { q = JSON.parse(e.detail); } catch (_) { return; }
    const back = (a) => document.dispatchEvent(new CustomEvent('tta-test:answer', { detail: JSON.stringify(Object.assign({ id: q.id }, a)) }));
    chrome.runtime.sendMessage({ ttaTest: q.op }).then((a) => back(a || { e: 'no answer' }), (err) => back({ e: String(err && err.message || err) }));
  });
})();
`;

function buildTestCopy() {
  const dir = mkdtempSync(join(tmpdir(), 'tta-ff-ext-'));
  execFileSync('python', [join(projectDir, 'tools', 'build_firefox.py'), '--dir', dir], { stdio: 'ignore' });
  const mf = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  mf.background.scripts.unshift('tta-test-bg.js');
  const iso = mf.content_scripts.find((c) => !c.world || c.world === 'ISOLATED');
  iso.js.unshift('tta-test-silence.js');
  iso.js.push('tta-test-bridge.js');
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(mf, null, 2));
  writeFileSync(join(dir, 'tta-test-silence.js'), TEST_SILENCE);
  writeFileSync(join(dir, 'tta-test-bg.js'), TEST_BG);
  writeFileSync(join(dir, 'tta-test-bridge.js'), TEST_BRIDGE);
  return dir;
}

// ---------- Firefox ----------
const PREFS = (uuid) => ({
  'browser.shell.checkDefaultBrowser': false,
  'browser.startup.homepage_override.mstone': 'ignore',
  'browser.aboutwelcome.enabled': false,
  'browser.newtabpage.enabled': false,
  'browser.tabs.warnOnClose': false,
  'browser.translations.automaticallyPopup': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'datareporting.healthreport.uploadEnabled': false,
  'toolkit.telemetry.reportingpolicy.firstRun': false,
  'app.update.disabledForTesting': true,
  'intl.accept_languages': 'en-US, en',
  'media.autoplay.default': 0,
  'media.autoplay.blocking_policy': 0,
  'media.volume_scale': '0.0',
  'focusmanager.testmode': true,
  'signon.rememberSignons': false,
  'extensions.autoDisableScopes': 0,
  // A fixed address for the test copy's pages: moz-extension://<uuid>/.
  'extensions.webextensions.uuids': JSON.stringify({ [GECKO_ID]: uuid }),
});

export class FirefoxBrowser {
  static async launch({ width = 1366, height = 900, log = () => {} } = {}) {
    const exe = findFirefox();
    if (!exe) throw new Error('Firefox was not found');
    const prof = mkdtempSync(join(tmpdir(), 'tta-ff-test-'));
    const uuid = randomUUID();
    writeFileSync(join(prof, 'user.js'), Object.entries(PREFS(uuid)).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n') + '\n');
    const proc = spawn(exe, ['--headless', '--no-remote', '--profile', prof, '--remote-debugging-port=0', `--width=${width}`, `--height=${height}`],
      { stdio: ['ignore', 'pipe', 'pipe'] });
    const b = new FirefoxBrowser(proc, prof, log, exe, uuid, { width, height });
    const url = await new Promise((res, rej) => {
      let buf = '';
      const t = setTimeout(() => rej(new Error('Firefox did not open its WebDriver BiDi port within 60 s')), 60000);
      const look = (d) => { buf += d.toString(); b.stdLines(d); const m = /WebDriver BiDi listening on (ws:\/\/\S+)/.exec(buf); if (m) { clearTimeout(t); res(m[1]); } };
      proc.stderr.on('data', look); proc.stdout.on('data', look);
      proc.on('exit', () => { clearTimeout(t); rej(new Error('Firefox exited before it was ready')); });
    });
    await b.connect(url.replace(/\/$/, '') + '/session');
    const s = await b.send('session.new', { capabilities: { alwaysMatch: { acceptInsecureCerts: false, unhandledPromptBehavior: { default: 'ignore' } } } }, 90000);
    b.version = `Firefox/${s.capabilities.browserVersion}`;
    await b.send('session.subscribe', { events: ['log.entryAdded', 'browsingContext.load', 'browsingContext.domContentLoaded', 'network.responseCompleted', 'network.fetchError', 'network.beforeRequestSent'] });
    return b;
  }

  constructor(proc, prof, log, exe, uuid, size) {
    this.proc = proc; this.prof = prof; this.log = log; this.exe = exe; this.uuid = uuid; this.size = size;
    this.name = 'Firefox';
    this.id = 0; this.pend = new Map(); this.listeners = new Set(); this.closed = false;
    this.stdout = []; // lines Firefox printed that came from the extension
    proc.on('exit', () => { this.closed = true; for (const p of this.pend.values()) { clearTimeout(p.timer); p.resolve({ type: 'error', error: 'closed', message: 'Firefox exited' }); } this.pend.clear(); });
  }

  stdLines(d) {
    for (const line of d.toString().split(/\r?\n/)) if (line.includes('moz-extension://') && /error/i.test(line)) this.stdout.push(line.slice(0, 600));
  }

  connect(url) {
    return new Promise((res, rej) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => res();
      ws.onerror = (e) => rej(new Error('could not reach Firefox over WebDriver BiDi: ' + (e.message || 'error')));
      ws.onclose = () => { this.closed = true; };
      ws.onmessage = (ev) => {
        let msg; try { msg = JSON.parse(ev.data); } catch (_) { return; }
        if (msg.id != null && this.pend.has(msg.id)) { const p = this.pend.get(msg.id); this.pend.delete(msg.id); clearTimeout(p.timer); p.resolve(msg); return; }
        if (msg.type === 'event') for (const fn of this.listeners) { try { fn(msg); } catch (_) {} }
      };
    });
  }

  raw(method, params = {}, timeout = 30000) {
    if (this.closed) return Promise.resolve({ type: 'error', error: 'closed', message: 'Firefox is closed' });
    return new Promise((resolve) => {
      const i = ++this.id;
      const timer = setTimeout(() => { if (this.pend.has(i)) { this.pend.delete(i); resolve({ type: 'error', error: 'timeout', message: `timeout after ${timeout} ms: ${method}` }); } }, timeout);
      this.pend.set(i, { resolve, timer });
      this.ws.send(JSON.stringify({ id: i, method, params }));
    });
  }

  async send(method, params, timeout) {
    const r = await this.raw(method, params, timeout);
    if (r.type === 'error') throw new Error(`${method}: ${r.error} ${r.message || ''}`.trim());
    return r.result;
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  async loadExtension() {
    this.extDir = buildTestCopy();
    const r = await this.send('webExtension.install', { extensionData: { type: 'path', path: this.extDir } });
    this.extId = r.extension;
    this.extOrigin = `moz-extension://${this.uuid}`;
    return r.extension;
  }

  // A quiet TikTok tab (a plain text file of TikTok's) where the bridge runs
  // before the test opens its own page: for the background's answers.
  async helperTab() {
    if (this.helper) return this.helper;
    const { context } = await this.send('browsingContext.create', { type: 'tab', background: true });
    await this.send('browsingContext.navigate', { context, url: 'https://www.tiktok.com/robots.txt', wait: 'complete' }, 45000);
    this.helper = context;
    return context;
  }

  // Ask the background one of the bridge's fixed questions, from a TikTok tab.
  async askBackground(op, context, timeout = 15000) {
    const ctx = context || await this.helperTab();
    const expr = `new Promise((res) => {
      const id = Math.random().toString(36).slice(2);
      const t = setTimeout(() => res(JSON.stringify({ e: 'no answer from the extension in ${timeout} ms' })), ${timeout});
      const on = (e) => { let a; try { a = JSON.parse(e.detail); } catch (_) { return; } if (a.id !== id) return; document.removeEventListener('tta-test:answer', on); clearTimeout(t); res(e.detail); };
      document.addEventListener('tta-test:answer', on);
      document.dispatchEvent(new CustomEvent('tta-test:ask', { detail: JSON.stringify({ id, op: ${JSON.stringify(op)} }) }));
    })`;
    const r = await this.send('script.evaluate', { expression: expr, target: { context: ctx }, awaitPromise: true, resultOwnership: 'none' }, timeout + 5000);
    if (r.type === 'exception') throw new Error('helper tab: ' + ((r.exceptionDetails && r.exceptionDetails.text) || 'exception'));
    const a = JSON.parse(r.result.value);
    if (a.e) throw new Error(a.e);
    return a.v;
  }

  // Firefox's background is an event page, not a service worker: the same
  // facts, asked through the bridge.
  async attachServiceWorker({ timeout = 30000 } = {}) {
    const t0 = Date.now();
    let ping = null;
    while (!ping && Date.now() - t0 < timeout) {
      ping = await this.askBackground('ping').catch(() => null);
      if (!ping) await sleep(500);
    }
    if (!ping) return null;
    const sw = { url: `${ping.url} (background page)`, exceptions: [], errors: [], feedBlocked: 'blocked from the start in the test copy' };
    // e2e.mjs asks for the keys with a line of Chrome code; here it is a fixed question.
    sw.eval = async (expr) => {
      if (/chrome\.commands\.getAll/.test(expr)) return this.askBackground('commands');
      if (/chrome\.permissions\.contains/.test(expr)) return this.askBackground('access');
      throw new Error('in Firefox the test can only ask the background fixed questions');
    };
    sw.refresh = async () => {
      const list = await this.askBackground('errors').catch(() => null);
      if (!list) return;
      sw.exceptions = list.filter((x) => x.kind === 'exception').map((x) => x.text);
      sw.errors = list.filter((x) => x.kind !== 'exception').map((x) => x.text);
    };
    this.swTimer = setInterval(() => sw.refresh().catch(() => {}), 5000);
    this.sw = sw;
    return sw;
  }

  async newPage() {
    const { context } = await this.send('browsingContext.create', { type: 'tab', background: false });
    const p = new FirefoxPage(this, context);
    await p.init();
    return p;
  }

  async close() {
    clearInterval(this.swTimer);
    if (this.sw) await this.sw.refresh().catch(() => {});
    try { await this.raw('browser.close', {}, 5000); } catch (_) {}
    await sleep(800);
    try { this.ws.close(); } catch (_) {}
    try { this.proc.kill(); } catch (_) {}
    for (const d of [this.prof, this.extDir].filter(Boolean)) {
      for (let i = 0; i < 10; i++) { try { rmSync(d, { recursive: true, force: true }); break; } catch (_) { await sleep(400); } }
    }
  }
}

// The page's own world, made silent before anything runs (the same text as
// harness.mjs uses for Chrome, wrapped as a function for BiDi).
const preloadFn = (silentMain) => `() => { ${silentMain} }`;

const KEYS = { Escape: '\uE00C', Enter: '\uE007', Tab: '\uE004', ArrowDown: '\uE015', ArrowUp: '\uE013', ArrowLeft: '\uE012', ArrowRight: '\uE014', Home: '\uE011', End: '\uE010', Backspace: '\uE003', ' ': ' ' };
const MODS = [[1, '\uE00A'], [2, '\uE009'], [4, '\uE03D'], [8, '\uE008']]; // Alt, Control, Meta, Shift

export class FirefoxPage {
  constructor(browser, context) {
    this.b = browser; this.context = context; this.sessionId = context;
    this.exceptions = []; this.extConsoleErrors = [];
    this.loads = 0; this.url = 'about:blank';
    this.net = new Map(); this.speechLog = [];
    this.blockApi = null; // the request block for the health test, when on
    browser.on((msg) => this.onEvent(msg));
  }

  async init() {
    const { SILENT_MAIN } = await import('./harness.mjs');
    await this.b.send('browsingContext.setViewport', { context: this.context, viewport: { width: this.b.size.width, height: this.b.size.height } }).catch(() => {});
    await this.b.send('script.addPreloadScript', { functionDeclaration: preloadFn(SILENT_MAIN), contexts: [this.context] });
  }

  async enableNetwork() { /* always on: the session subscribes to network events */ }
  apiReplies(pathPart) { return [...this.net.values()].filter((r) => r.path.includes(pathPart)); }

  isExt(url) { return !!url && (url.includes(this.b.uuid) || url.startsWith('moz-extension://')); }

  onEvent(msg) {
    const p = msg.params || {};
    const ctx = p.context || (p.source && p.source.context);
    if (ctx !== this.context) return;
    switch (msg.method) {
      case 'log.entryAdded': {
        const frames = (p.stackTrace && p.stackTrace.callFrames) || [];
        const where = frames.find((f) => f.url) || {};
        const ext = frames.some((f) => this.isExt(f.url)) || this.isExt(where.url);
        if (p.type === 'javascript') this.exceptions.push({ text: `${p.text}${where.url ? ' @ ' + where.url + ':' + (where.lineNumber + 1) : ''}`.slice(0, 600), ext, page: this.url });
        else if (p.type === 'console') {
          const text = p.text || (p.args || []).map((a) => a.value ?? '').join(' ');
          if (p.level === 'error' && ext) this.extConsoleErrors.push(text);
          // For watchFocusLock (lib/checks.mjs), which listens for Chrome's console event.
          const fake = { sessionId: this.sessionId, method: 'Runtime.consoleAPICalled', params: { type: p.method || p.level, args: [{ value: text }] } };
          for (const fn of this.b.listeners) { if (fn !== this._self) { try { fn(fake); } catch (_) {} } }
        }
        break;
      }
      case 'browsingContext.domContentLoaded': if (p.url) this.url = p.url; break;
      case 'browsingContext.load': this.loads++; if (p.url) this.url = p.url; break;
      case 'network.beforeRequestSent': {
        if (!p.isBlocked || !this.blockApi || !(p.intercepts || []).includes(this.blockApi)) break;
        let path = ''; try { path = new URL(p.request.url).pathname; } catch (_) {}
        const id = p.request.request;
        if (path.startsWith('/api/')) {
          this.net.set(id, { url: p.request.url.slice(0, 300), path, status: 0, bytes: 0, done: true, failed: 'blocked by the test', page: this.url, t: Date.now() });
          this.b.raw('network.failRequest', { request: id });
        } else this.b.raw('network.continueRequest', { request: id });
        break;
      }
      case 'network.responseCompleted': {
        const u = (p.response && p.response.url) || (p.request && p.request.url) || '';
        if (!/^https:\/\/[^/]*tiktok\.com\/(api|webcast|tiktok)\//.test(u)) break;
        let path = u; try { path = new URL(u).pathname; } catch (_) {}
        const r = p.response || {};
        // The body's size (bytesReceived counts the headers too: an empty reply is not data).
        const bytes = typeof r.bodySize === 'number' ? r.bodySize : Math.max(0, (r.bytesReceived || 0) - (r.headersSize || 0));
        this.net.set(p.request.request, { url: u.slice(0, 300), path, status: r.status, bytes, done: true, page: this.url, t: Date.now() });
        break;
      }
      case 'network.fetchError': {
        const u = (p.request && p.request.url) || '';
        if (!/tiktok\.com\/(api|webcast|tiktok)\//.test(u)) break;
        const old = this.net.get(p.request.request);
        let path = u; try { path = new URL(u).pathname; } catch (_) {}
        this.net.set(p.request.request, { ...(old || { url: u.slice(0, 300), path, status: 0, bytes: 0, page: this.url, t: Date.now() }), done: true, failed: p.errorText || 'failed' });
        break;
      }
      default:
    }
  }

  async evaluate(expression, { timeout = 60000, userActivation = true } = {}) {
    const r = await this.b.send('script.evaluate', { expression, target: { context: this.context }, awaitPromise: true, resultOwnership: 'none', userActivation }, timeout);
    return r;
  }

  // Evaluate in TikTok's page (main world). The expression is the body of an
  // async function: use return. Throws when the page throws.
  async evalMain(body, { timeout = 60000 } = {}) {
    const r = await this.evaluate(`(async () => { const v = await (async () => { ${body} })(); return JSON.stringify({ v: v === undefined ? null : v }); })()`, { timeout });
    if (r.type === 'exception') throw new Error('page: ' + ((r.exceptionDetails && r.exceptionDetails.text) || 'exception'));
    return JSON.parse(r.result.value).v;
  }

  // "In the extension's world": the body runs in the page, where globalThis is
  // the bridge's copy of what the extension holds (it only reads).
  async evalExt(body, { timeout = 60000, wait = 15000 } = {}) {
    const t0 = Date.now();
    for (;;) {
      const has = await this.evalMain('return typeof window.__ttaTestSnapshot === "function";', { timeout: 10000 }).catch(() => false);
      if (has) break;
      if (Date.now() - t0 > wait) throw new Error('the extension\'s content script world never appeared on this page');
      await sleep(200);
    }
    return this.evalMain(`const __snap = window.__ttaTestSnapshot(); return await (async (globalThis) => { ${body} })(__snap);`, { timeout })
      .catch((e) => { throw new Error('extension world: ' + e.message.replace(/^page: /, '')); });
  }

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
  waitExt(body, opts) { return this.waitFor(() => this.evalExt(body, { timeout: 15000 }), opts); }

  async noteSpeech() {
    const rec = await this.speechRecord().catch(() => null);
    if (rec) this.speechLog.push({ page: this.url, ...rec });
    return rec;
  }

  async go(url, { settle = 4000, timeout = 45000 } = {}) {
    if (this.url && this.url !== 'about:blank') await this.noteSpeech();
    const before = this.loads;
    const r = await this.b.raw('browsingContext.navigate', { context: this.context, url, wait: 'complete' }, timeout);
    if (r.type === 'error' && r.error !== 'timeout') throw new Error(`navigate ${url}: ${r.error} ${r.message || ''}`);
    if (r.result && r.result.url) this.url = r.result.url;
    await sleep(settle);
    await this.guardSilence();
    return this.loads > before || r.type !== 'error';
  }

  // Hard stop: if the extension's own world could ever reach a real voice,
  // the run ends at once (nothing may be heard on this computer).
  async guardSilence() {
    if (!/^https:\/\/(www|livecenter)\.tiktok\.com\//.test(this.url || '')) return;
    const g = await this.evalExt('return globalThis.__ttaIsoGuard;', { wait: 8000 }).catch(() => null);
    if (g === 'REAL') {
      console.error('STOPPED: in Firefox the extension\'s own world could reach a real voice. Nothing more runs.');
      await this.b.close();
      process.exit(2);
    }
  }

  async href() { try { return await this.evalMain('return location.href;', { timeout: 5000 }); } catch (_) { return null; } }

  // A key press through Firefox's input (WebDriver actions). mods: 1 Alt, 2 Ctrl, 4 Meta, 8 Shift.
  async key(key, { mods = 0, text } = {}) {
    const value = KEYS[key] || (text ?? key);
    const held = MODS.filter(([bit]) => mods & bit).map(([, v]) => v);
    const actions = [...held.map((v) => ({ type: 'keyDown', value: v })), { type: 'keyDown', value }, { type: 'keyUp', value }, ...held.reverse().map((v) => ({ type: 'keyUp', value: v }))];
    await this.b.send('input.performActions', { context: this.context, actions: [{ type: 'key', id: 'keyboard', actions }] });
    await this.b.send('input.releaseActions', { context: this.context }).catch(() => {});
  }
  altShift(letter) { return this.key(letter.toUpperCase(), { mods: 1 | 8 }); }

  async speechRecord() {
    const main = await this.evalMain(`return { spoken: window.__spoken || null, silent: document.documentElement.getAttribute('data-tta-silent'), said: JSON.parse(document.documentElement.getAttribute('data-tta-said') || '[]') };`).catch((e) => ({ error: e.message }));
    const iso = await this.evalExt('return { stub: !!globalThis.__ttaIsoStub, guard: globalThis.__ttaIsoGuard, spoken: globalThis.__ttaIsoSpoken || [] };').catch((e) => ({ error: e.message }));
    return { ...main, iso };
  }

  extExceptions() {
    const fromOut = this.b.stdout.map((text) => ({ text, ext: true, page: '(Firefox output)' }));
    return [...this.exceptions.filter((e) => e.ext || /Access for TikTok|__TTA|tta-|content\.js|hook\.js|model\.js|recipes\.js/.test(e.text)), ...fromOut];
  }

  // The few Chrome protocol calls e2e.mjs and checks.mjs make, done the Firefox way.
  async S(method, params = {}, timeout) {
    if (method === 'Runtime.evaluate') {
      const r = await this.evaluate(`(async () => { const v = await (${params.expression}); return JSON.stringify({ v: v === undefined ? null : v }); })()`, { timeout, userActivation: false });
      if (r.type === 'exception') return { exceptionDetails: { text: (r.exceptionDetails && r.exceptionDetails.text) || 'exception' } };
      return { result: { value: JSON.parse(r.result.value).v } };
    }
    if (method === 'Input.insertText') {
      const actions = [];
      for (const ch of String(params.text)) actions.push({ type: 'keyDown', value: ch }, { type: 'keyUp', value: ch });
      await this.b.send('input.performActions', { context: this.context, actions: [{ type: 'key', id: 'keyboard', actions }] });
      return {};
    }
    if (method === 'Network.setBlockedURLs') {
      const on = (params.urls && params.urls.length) || (params.urlPatterns && params.urlPatterns.length);
      if (on && !this.blockApi) {
        const r = await this.b.send('network.addIntercept', { phases: ['beforeRequestSent'], urlPatterns: [{ type: 'pattern', protocol: 'https', hostname: 'www.tiktok.com' }], contexts: [this.context] });
        this.blockApi = r.intercept;
      } else if (!on && this.blockApi) {
        const id = this.blockApi; this.blockApi = null;
        await this.b.send('network.removeIntercept', { intercept: id }).catch(() => {});
      }
      return {};
    }
    throw new Error(`${method} is not done in Firefox by the test plumbing`);
  }
}
