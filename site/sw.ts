declare const __KEEP__: string[];
declare const __BUILD__: string;
const sw = self as any, NAME = `chesslab-${__BUILD__}`, keep = new Set(__KEEP__), PAGE = '/index.html';

sw.addEventListener('install', () => { void sw.skipWaiting(); });
sw.addEventListener('activate', (e: any) => e.waitUntil((async () => {
  const now = await caches.open(NAME);
  for (const old of await caches.keys()) {
    if (!old.startsWith('chesslab-') || old === NAME) continue;
    const c = await caches.open(old);
    for (const r of await c.keys()) { const p = new URL(r.url).pathname; if (/^\/(assets|site)\//.test(p) && keep.has(p) && !(await now.match(p))) { const hit = await c.match(r); if (hit) await now.put(p, hit); } }
    await caches.delete(old);
  }
  await now.add(new Request(PAGE, { cache: 'no-cache' })).catch(() => {  });
  await sw.clients.claim();
})()));

let filling = false;
sw.addEventListener('message', (e: any) => {
  if (e.data !== 'fill' || filling) return;
  filling = true;
  e.waitUntil((async () => {
    const c = await caches.open(NAME);
    for (const p of keep) { if (await c.match(p)) continue; try { const res = await fetch(p); if (res.status === 200) await c.put(p, res); } catch { break; } }
    filling = false;
  })());
});

sw.addEventListener('fetch', (e: any) => {
  const r: Request = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== sw.location.origin || r.headers.has('range')) return;
  if (r.mode === 'navigate') {
    if (/\.\w+$/.test(u.pathname)) return;
    e.respondWith((async () => {
      const c = await caches.open(NAME);
      try {
        const res = await fetch(PAGE, { cache: 'no-cache', signal: AbortSignal.timeout(4000) });
        if (!res.ok) throw new Error(String(res.status));
        await c.put(PAGE, res.clone());
        return res;
      } catch { return (await c.match(PAGE)) ?? fetch(r); }
    })());
    return;
  }
  if (!keep.has(u.pathname)) return;
  e.respondWith((async () => {
    const c = await caches.open(NAME), hit = await c.match(u.pathname);
    if (hit) return hit;
    const res = await fetch(r);
    if (res.status === 200) { const copy = res.clone(); e.waitUntil(c.put(u.pathname, copy).catch(() => {  })); }
    return res;
  })());
});
export {};
