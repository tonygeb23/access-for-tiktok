// Probe: node tests/probe.mjs <url> <script-file> [waitMs]. Loads the extension, runs the script in the page.
// Signed out of TikTok, so it covers public pages only (profile, For You, video, search).
// Never speaks aloud: --mute-audio silences video, and a stand-in replaces speechSynthesis.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const extPath = resolve(here, '..', 'extension');
const [purl, pscript, pwait] = process.argv.slice(2);
import { readFileSync } from 'node:fs';
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(existsSync);
const prof = mkdtempSync(join(tmpdir(), 'tta-e2e-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(exe, [
  '--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
  `--user-data-dir=${prof}`, '--mute-audio', '--autoplay-policy=no-user-gesture-required',
  '--window-size=1366,900', '--no-first-run', '--no-default-browser-check', 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const toChrome = chrome.stdio[3], fromChrome = chrome.stdio[4];

let id = 0; const pend = new Map(); const events = []; let buf = '';
fromChrome.on('data', (d) => {
  buf += d.toString('utf8');
  let i;
  while ((i = buf.indexOf('\0')) >= 0) {
    const msg = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (msg.id && pend.has(msg.id)) { pend.get(msg.id)(msg); pend.delete(msg.id); }
    else events.push(msg);
  }
});
const send = (method, params = {}, sessionId) => new Promise((r) => {
  const i = ++id; pend.set(i, r);
  toChrome.write(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
});

const results = {};
const log = (k, v) => { results[k] = v; console.log(`--- ${k}\n${JSON.stringify(v, null, 1)}`); };

try {
  const load = await send('Extensions.loadUnpacked', { path: extPath });
  if (load.error) throw new Error('load extension: ' + JSON.stringify(load.error));
  const extId = load.result.id;
  const { result: { targetId } } = await send('Target.createTarget', { url: 'about:blank' });
  const { result: { sessionId: s } } = await send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => send(m, p, s);
  await S('Runtime.enable'); await S('Page.enable');
  const ua = (await S('Runtime.evaluate', { expression: 'navigator.userAgent', returnByValue: true })).result.result.value.replace('HeadlessChrome', 'Chrome');
  await S('Emulation.setUserAgentOverride', { userAgent: ua });
  await S('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const ss = window.speechSynthesis; if (!ss) return; window.__spoken = []; ss.speak = (u) => { window.__spoken.push(u.text); }; ss.cancel = () => {}; })(); (() => { const set = () => { if (document.documentElement) document.documentElement.setAttribute('data-tta-silent', '1'); else setTimeout(set, 5); }; set(); document.addEventListener('DOMContentLoaded', set); })();` });

  const contexts = new Map();
  const isolatedCtx = () => {
    for (const e of events) if (e.method === 'Runtime.executionContextCreated' && e.sessionId === s) {
      const c = e.params.context;
      if (c.auxData && c.auxData.type === 'isolated' && c.origin === `chrome-extension://${extId}` || (c.auxData && c.auxData.type === 'isolated' && /Access for TikTok/.test(c.name))) contexts.set(c.auxData.frameId, c.id);
    }
    const ids = [...contexts.values()]; return ids[ids.length - 1];
  };
  const evalMain = async (expr) => { const r = await S('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true, userGesture: true }); return r.result.result ? r.result.result.value ?? r.result.exceptionDetails : r; };
  const evalExt = async (expr) => { const ctx = isolatedCtx(); if (!ctx) return 'no extension context'; const r = await S('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, contextId: ctx, awaitPromise: true, returnByValue: true }); return r.result.result ? r.result.result.value ?? r.result.exceptionDetails : r; };
  const go = async (url, wait = 9000) => { events.length = 0; contexts.clear(); await S('Page.navigate', { url }); await sleep(wait); };
  const key = async (k, code, mods = 0, vk) => {
    await S('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, modifiers: mods, windowsVirtualKeyCode: vk });
    await S('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers: mods, windowsVirtualKeyCode: vk });
  };
  const summary = `const d = globalThis.__TTA_DEBUG; if (!d) return 'content script not running';
    const st = d.state;
    return { me: st.me, profile: st.profile, health: st.health,
      collections: [...st.collections.values()].map(c => c.name + ': ' + c.order.length),
      comments: [...st.comments.entries()].map(([k, m]) => k + ': ' + m.size),
      seen: [...st.seen.entries()].filter(([, v]) => v.items || v.comments).map(([k, v]) => k.slice(0, 70) + ' items=' + v.items + ' comments=' + v.comments) };`;
  const shadow = `const r = document.getElementById('tta-host') && document.getElementById('tta-host').shadowRoot;`;

  await go(purl, Number(pwait || 12000));
  console.log(JSON.stringify(await evalMain(readFileSync(pscript, 'utf8')), null, 1));
} catch (e) { console.error('PROBE FAILED:', e); process.exitCode = 1; }
finally { try { toChrome.end(); } catch {} chrome.kill(); await sleep(500); try { rmSync(prof, { recursive: true, force: true }); } catch {} }
