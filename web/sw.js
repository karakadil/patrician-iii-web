const cacheName = 'p3:' + self.registration.scope + ':__BUILD_ID__';
const files = __PRECACHE__;
const intros = __INTROS__;
const cover = 'cover-1280.webp';
const base = self.registration.scope;
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache = await caches.open(cacheName);
    await cache.addAll(files.map(name=>new Request(new URL(name,base),{cache:'reload'})));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for (const name of await caches.keys()) {
      if (name.startsWith('p3:'+base+':') && name!==cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  if (event.request.method!=='GET') return;
  const url = new URL(event.request.url);
  if (!url.href.startsWith(base)) return;
  const relative = url.pathname.slice(new URL(base).pathname.length) || 'index.html';
  if (event.request.mode === 'navigate' && relative === 'index.html' &&
      /^(en|eng)$/i.test(url.searchParams.get('lang') ?? '')) {
    event.respondWith(Response.redirect(new URL('eng',base),301));
    return;
  }
  const largeCover = relative === 'cover.png' || relative === 'cover.webp';
  if (intros.includes(relative) || largeCover) {
    event.respondWith((async()=>{
      const cache = await caches.open(cacheName);
      const saved = await cache.match(event.request);
      if (saved) return saved;
      try {
        const response = await fetch(event.request);
        if (response.status === 200) await cache.put(event.request,response.clone()).catch(()=>{});
        return response;
      } catch (error) {
        const fallback = largeCover && await cache.match(new URL(cover,base));
        if (fallback) return fallback;
        throw error;
      }
    })());
    return;
  }
  if (!files.includes(relative)) return;
  event.respondWith((async()=>{
    const cache = await caches.open(cacheName);
    const response = await cache.match(new URL(relative,base)) || await fetch(event.request);
    const headers = new Headers(response.headers);
    if (/\.m?js$/.test(relative)) headers.set('Content-Type','application/javascript');
    if (relative.endsWith('.wasm')) headers.set('Content-Type','application/wasm');
    headers.set('Cross-Origin-Opener-Policy','same-origin');
    headers.set('Cross-Origin-Embedder-Policy','require-corp');
    headers.set('Cross-Origin-Resource-Policy','same-origin');
    return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
  })());
});
