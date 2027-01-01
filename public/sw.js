// Offline support: hashed assets come from cache, the page itself from the network first.
const C = 'tipan-v1'
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => c.add('/'))) })
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin) return
  const put = r => { if (r.ok) { const k = r.clone(); caches.open(C).then(c => c.put(e.request, k)) } return r }
  if (u.pathname.startsWith('/assets/')) e.respondWith(caches.match(e.request).then(h => h || fetch(e.request).then(put)))
  else e.respondWith(fetch(e.request).then(put).catch(() => caches.match(e.request).then(h => h || caches.match('/'))))
})
