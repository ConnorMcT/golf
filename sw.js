// Keeps the app itself on the phone so it opens with no signal. Bump VERSION with every release.
const VERSION = 'golf-13';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'logic.js', 'course.js', 'map.js', 'elevation.js', 'store.js', 'device.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
  'fonts/barlow-latin-400-normal.woff2', 'fonts/barlow-latin-600-normal.woff2', 'fonts/barlow-condensed-latin-600-normal.woff2', 'fonts/barlow-condensed-latin-700-normal.woff2'];
// Golf courses have patchy signal, and one failed file used to throw the whole update away. So each file gets
// several tries, what has arrived is kept for the next attempt, and fonts and icons come from the copy already here.
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function store(cache, f) {
  if (await cache.match(f)) return;
  if (/\.(woff2|png)$/.test(f)) {
    const old = await caches.match(f);
    if (old) return cache.put(f, old);
  }
  for (let n = 0; ; n++) {
    try {
      const r = await fetch(new Request(f, { cache: 'reload' }));
      if (!r.ok) throw new Error(`${f}: ${r.status}`);
      return await cache.put(f, r);
    } catch (err) {
      if (n >= 4) throw err;
      await pause(1000 * 2 ** n);
    }
  }
}
self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => Promise.all(FILES.map((f) => store(c, f)))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('golf-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then((c) => c.match(e.request, { ignoreSearch: true })).then((hit) => hit || fetch(e.request)));
});
