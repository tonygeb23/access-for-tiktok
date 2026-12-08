// Access for TikTok: page-world listener.
// Runs inside TikTok's own page before TikTok's code starts. It copies the JSON
// replies TikTok already asks for (videos, comments, analytics) and hands them
// to the extension. It never changes a request and never adds one of its own,
// except a "refresh", which repeats a request TikTok itself just made.
(() => {
  'use strict';
  if (window.__ttaHookInstalled) return;
  Object.defineProperty(window, '__ttaHookInstalled', { value: true });

  const WANT = /\/(api|tiktok|aweme|tiktokstudio|webcast|creator_studio)\//;
  const SKIP = /\.(js|css|png|jpe?g|webp|gif|svg|woff2?|mp4|m3u8|vtt)(\?|$)/i;
  const nativeFetch = window.fetch;
  const lastUrlFor = new Map(); // path -> last full URL TikTok used

  const send = (url, text) => {
    try {
      document.dispatchEvent(new CustomEvent('tta:json', { detail: url + '\n' + text }));
    } catch (_) { /* never break TikTok */ }
  };

  const wanted = (url) => {
    try {
      const u = new URL(url, location.href);
      if (!/(^|\.)tiktok\.com$/.test(u.hostname)) return false;
      if (SKIP.test(u.pathname)) return false;
      return WANT.test(u.pathname);
    } catch (_) { return false; }
  };

  const remember = (url) => {
    try { const u = new URL(url, location.href); lastUrlFor.set(u.pathname, u.href); } catch (_) {}
  };
  // A request TikTok sent with POST keeps its method, text body and headers,
  // so a refresh repeats it as it was, not as a plain GET.
  const lastHowFor = new Map(); // path -> { method, body, headers }
  const rememberHow = (url, method, body, headers) => {
    try {
      const path = new URL(url, location.href).pathname;
      method = String(method || 'GET').toUpperCase();
      if (method === 'GET' || method === 'HEAD') { lastHowFor.delete(path); return; }
      const text = typeof body === 'string' ? body : body instanceof URLSearchParams ? body.toString() : null;
      lastHowFor.set(path, { method, body: text, headers: headers || [] });
    } catch (_) {}
  };
  const headerList = (h) => { try { return h ? [...new Headers(h)] : []; } catch (_) { return []; } };

  // fetch
  window.fetch = new Proxy(nativeFetch, {
    apply(target, thisArg, args) {
      // A Request's own body can be read only before fetch takes it: a copy is kept.
      let copy = null;
      try {
        const req = args[0], init = args[1] || {};
        if (req instanceof Request && init.body == null && !/^(GET|HEAD)$/i.test(init.method || req.method) && wanted(req.url)) copy = req.clone();
      } catch (_) {}
      const p = Reflect.apply(target, thisArg, args);
      try {
        const req = args[0];
        const url = typeof req === 'string' ? req : (req && req.url) || String(req);
        if (wanted(url)) {
          remember(url);
          const init = args[1] || {};
          const obj = req && typeof req === 'object' ? req : {};
          const method = init.method || obj.method || 'GET';
          const headers = headerList(init.headers || obj.headers);
          if (copy) copy.text().then((b) => rememberHow(url, method, b, headers)).catch(() => {});
          else rememberHow(url, method, init.body, headers);
          p.then((res) => {
            try {
              const type = res.headers.get('content-type') || '';
              if (!/json|text\/plain/.test(type)) return;
              res.clone().text().then((t) => send(res.url || url, t)).catch(() => {});
            } catch (_) {}
          }).catch(() => {});
        }
      } catch (_) {}
      return p;
    },
  });

  // XMLHttpRequest
  const XHR = XMLHttpRequest.prototype;
  const nativeOpen = XHR.open;
  const nativeSend = XHR.send;
  const nativeSetHeader = XHR.setRequestHeader;
  XHR.open = new Proxy(nativeOpen, {
    apply(target, xhr, args) {
      try { xhr.__ttaUrl = String(args[1]); xhr.__ttaMethod = String(args[0] || 'GET'); xhr.__ttaHeaders = []; } catch (_) {}
      return Reflect.apply(target, xhr, args);
    },
  });
  XHR.setRequestHeader = new Proxy(nativeSetHeader, {
    apply(target, xhr, args) {
      try { if (xhr.__ttaHeaders) xhr.__ttaHeaders.push([String(args[0]), String(args[1])]); } catch (_) {}
      return Reflect.apply(target, xhr, args);
    },
  });
  XHR.send = new Proxy(nativeSend, {
    apply(target, xhr, args) {
      try {
        const url = xhr.__ttaUrl;
        if (url && wanted(url)) {
          remember(url);
          rememberHow(url, xhr.__ttaMethod, args[0], xhr.__ttaHeaders);
          xhr.addEventListener('load', () => {
            try {
              const rt = xhr.responseType;
              if (rt === '' || rt === 'text') send(xhr.responseURL || url, xhr.responseText);
              else if (rt === 'json' && xhr.response) send(xhr.responseURL || url, JSON.stringify(xhr.response));
            } catch (_) {}
          });
        }
      } catch (_) {}
      return Reflect.apply(target, xhr, args);
    },
  });

  // The data TikTok bakes into the page itself on first load. TikTok never
  // rewrites it when it moves to another page without reloading, so it is
  // labeled with the page it was made for, not the page shown now: the address
  // once the page has loaded (TikTok may tidy it while loading), or, when this
  // starts in a page already open, the address the page was opened at.
  let loadPath = null;
  const openedAt = () => {
    try { const n = performance.getEntriesByType('navigation')[0]; if (n && n.name) return new URL(n.name).pathname; } catch (_) {}
    return location.pathname;
  };
  const sendHydration = () => {
    for (const id of ['__UNIVERSAL_DATA_FOR_REHYDRATION__', 'SIGI_STATE', '__NEXT_DATA__']) {
      const el = document.getElementById(id);
      if (el && el.textContent) send('hydration:' + id + ':' + (loadPath || openedAt()), el.textContent);
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { loadPath = location.pathname; sendHydration(); }, { once: true });
  else { loadPath = openedAt(); sendHydration(); }

  // Requests from the extension: repeat a request TikTok already made.
  document.addEventListener('tta:cmd', (e) => {
    let cmd;
    try { cmd = JSON.parse(e.detail); } catch (_) { return; }
    if (cmd.type === 'replay') {
      // tta:replay-done says when the reply is in (or that there was nothing to repeat).
      const done = (d) => document.dispatchEvent(new CustomEvent('tta:replay-done', { detail: JSON.stringify(Object.assign({ id: cmd.id }, d)) }));
      let url = null, how = null;
      try {
        const rx = new RegExp(cmd.pattern);
        for (const [path, full] of lastUrlFor) if (rx.test(path)) { url = full; how = lastHowFor.get(path) || null; }
      } catch (_) {}
      if (!url) { document.dispatchEvent(new CustomEvent('tta:replay-missing', { detail: cmd.pattern })); done({ ok: false, missing: true }); return; }
      const init = { credentials: 'include' };
      if (how) { init.method = how.method; init.headers = how.headers; if (how.body != null) init.body = how.body; }
      nativeFetch.call(window, url, init)
        .then((r) => r.text().then((t) => { send(url, t); done({ ok: r.ok && t.length > 0, status: r.status }); }))
        .catch(() => done({ ok: false, status: 0 }));
    } else if (cmd.type === 'hydration') {
      sendHydration();
    } else if (cmd.type === 'get') {
      // Ask through the page's own fetch: TikTok's wrapper adds its signature,
      // and the reply comes back through the listener above like any other.
      let base = null;
      for (const [path, full] of lastUrlFor) if (path.startsWith('/api/')) base = full;
      const url = new URL(cmd.path, location.origin);
      if (base) {
        const b = new URL(base);
        for (const k of cmd.keep || []) if (b.searchParams.has(k) && !url.searchParams.has(k)) url.searchParams.set(k, b.searchParams.get(k));
      }
      const done = (ok, status) => document.dispatchEvent(new CustomEvent('tta:done', { detail: JSON.stringify({ id: cmd.id, ok, status }) }));
      window.fetch(url.pathname + url.search, { credentials: 'include' })
        .then((r) => r.text().then((t) => { send(r.url || url.href, t); done(r.ok && t.length > 0, r.status); }))
        .catch(() => done(false, 0));
    }
  });
})();
