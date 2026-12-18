/* Elite Studio service worker.
   The installed build keeps running until the user presses "تنزيل" in the update bar.
   Navigation and index.html are cache-first from the shell cache; the update path is
   FETCH_UPDATE (download into a pending cache) + APPLY_UPDATE (promote it). */

const VERSION = 'v1.10.10';
const SHELL = 'elite-studio-shell';
const PENDING = 'elite-studio-pending';
const ASSETS = ['./manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './icon.svg', './apple-touch-icon.png', './favicon.ico', './favicon-32.png', './favicon-16.png', './vendor/fonts/cairo-arabic.woff2', './vendor/fonts/cairo-latin.woff2', './vendor/fonts/cairo-latin-ext.woff2'];
const NET_TIMEOUT = 5000;

function verOf(html) {
  const m = String(html || '').match(/__APP_VERSION\s*=\s*'([^']+)'/);
  return m ? m[1] : '';
}

async function shellHit() {
  const c = await caches.open(SHELL);
  return (await c.match('./index.html', { ignoreSearch: true })) ||
    (await c.match('index.html', { ignoreSearch: true })) || null;
}

async function readCachedVersion() {
  try {
    const hit = await shellHit();
    if (!hit) return '';
    return verOf(await hit.clone().text());
  } catch (e) {
    return '';
  }
}

async function adoptShell() {
  const c = await caches.open(SHELL);
  if (await shellHit()) return;
  const keys = await caches.keys();
  for (const k of keys) {
    if (k === SHELL || k === PENDING) continue;
    try {
      const old = await caches.open(k);
      const hit = (await old.match('./index.html', { ignoreSearch: true })) ||
        (await old.match('index.html', { ignoreSearch: true }));
      if (hit) {
        await c.put('index.html', hit.clone());
        return;
      }
    } catch (e) {}
  }
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    try {
      const c = await caches.open(SHELL);
      await Promise.all(ASSETS.map(async (u) => {
        try {
          if (!(await c.match(u))) await c.add(u);
        } catch (err) {}
      }));
      await adoptShell();
    } catch (err) {}
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    try {
      await self.clients.claim();
    } catch (err) {}
  })());
});

self.addEventListener('message', (e) => {
  const d = e.data || {};
  const port = e.ports && e.ports[0];
  const reply = (o) => {
    if (!port) return;
    try {
      port.postMessage(o);
    } catch (err) {}
  };
  if (d.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (d.type === 'GET_VERSION') {
    e.waitUntil(readCachedVersion().then((v) => reply({ version: v })));
    return;
  }
  if (d.type === 'CHECK_UPDATE') {
    e.waitUntil((async () => {
      const current = await readCachedVersion();
      let latest = '';
      try {
        const r = await fetch('version.txt?t=' + Date.now(), { cache: 'no-store' });
        if (r && r.ok) latest = (await r.text()).trim();
      } catch (err) {}
      reply({ current, latest, hasUpdate: !!(latest && latest !== current) });
    })());
    return;
  }
  if (d.type === 'SEED_SHELL') {
    e.waitUntil((async () => {
      try {
        if (await shellHit()) return reply({ ok: true, skipped: true });
        const r = await fetch('index.html?t=' + Date.now(), { cache: 'no-store' });
        if (!r || !r.ok) return reply({ ok: false });
        const txt = await r.text();
        if (d.version && verOf(txt) !== d.version) return reply({ ok: false, mismatch: verOf(txt) });
        const c = await caches.open(SHELL);
        await c.put('index.html', new Response(txt, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' }
        }));
        reply({ ok: true, version: verOf(txt) });
      } catch (err) {
        reply({ ok: false });
      }
    })());
    return;
  }
  if (d.type === 'FETCH_UPDATE') {
    e.waitUntil((async () => {
      const send = (o) => {
        try { e.ports[0].postMessage(o); } catch (err) {}
      };
      try {
        const r = await fetch('index.html?t=' + Date.now(), { cache: 'no-store' });
        if (!r || !r.ok) return reply({ ok: false });
        const total = Number(r.headers.get('content-length') || 0) || 0;
        let got = 0;
        const chunks = [];
        if (r.body && r.body.getReader) {
          const rd = r.body.getReader();
          for (;;) {
            const step = await rd.read();
            if (step.done) break;
            chunks.push(step.value);
            got += step.value.length;
            send({ __progress: 1, stage: 'download', got: got, total: total });
          }
        } else {
          const buf = await r.arrayBuffer();
          chunks.push(new Uint8Array(buf));
          got = buf.byteLength;
          send({ __progress: 1, stage: 'download', got: got, total: total || got });
        }
        send({ __progress: 1, stage: 'verify', got: got, total: total });
        const all = new Uint8Array(got);
        let off = 0;
        for (const ch of chunks) {
          all.set(ch, off);
          off += ch.length;
        }
        const txt = new TextDecoder().decode(all);
        send({ __progress: 1, stage: 'apply', got: got, total: total });
        const c = await caches.open(PENDING);
        await c.put('index.html', new Response(txt, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' }
        }));
        reply({ ok: true, version: verOf(txt) });
      } catch (err) {
        reply({ ok: false });
      }
    })());
    return;
  }
  if (d.type === 'APPLY_UPDATE') {
    e.waitUntil((async () => {
      try {
        const p = await caches.open(PENDING);
        const hit = await p.match('index.html', { ignoreSearch: true });
        if (!hit) return reply({ ok: false });
        const c = await caches.open(SHELL);
        await c.put('index.html', hit.clone());
        await caches.delete(PENDING);
        reply({ ok: true, version: verOf(await hit.clone().text()) });
      } catch (err) {
        reply({ ok: false });
      }
    })());
    return;
  }
});

function isStatic(url) {
  return url.pathname.includes('/vendor/') ||
    /\.(png|jpg|jpeg|webp|svg|woff2?|ttf|otf|wasm|gz|mp4)$/i.test(url.pathname);
}

function serveShell(req) {
  return (async () => {
    try {
      const hit = await shellHit();
      if (hit) return hit;
      const res = await fetch(req, { cache: 'no-store' });
      if (res && res.ok) {
        try {
          const c = await caches.open(SHELL);
          await c.put('index.html', res.clone());
        } catch (err) {}
      }
      return res;
    } catch (err) {
      try {
        const hit = await shellHit();
        if (hit) return hit;
      } catch (e) {}
      return new Response('offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
    }
  })();
}

function cacheFirst(req) {
  return caches.match(req, { ignoreSearch: true }).then((hit) => {
    if (hit) {
      fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put(req, copy)).catch(() => {});
        }
      }).catch(() => {});
      return hit;
    }
    return fetch(req).then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(SHELL).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    });
  });
}

function networkFirst(req) {
  return fetch(req, { cache: 'no-store' }).catch(() =>
    caches.match(req, { ignoreSearch: true }).then((hit) =>
      hit || new Response('offline', { status: 503, headers: { 'Content-Type': 'text/plain' } })));
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try {
    url = new URL(req.url);
  } catch (err) {
    return;
  }
  if (url.origin !== self.location.origin) return;
  // the version probe always goes to the network: it is how a newer build is noticed
  if (url.pathname.endsWith('/version.txt')) {
    e.respondWith(networkFirst(req));
    return;
  }
  // the app shell never changes on its own
  if (req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html')) {
    e.respondWith(serveShell(req));
    return;
  }
  if (isStatic(url)) {
    e.respondWith(cacheFirst(req));
    return;
  }
  e.respondWith(networkFirst(req));
});
