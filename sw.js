/* 인터넷 없이도 열리게 앱 파일을 기기에 둠. VERSION은 `npm run stamp`가 앱 파일의 내용으로 정함 */
const VERSION = "b331e44fd31b";
const FILES = ["./", "app.css", "app.js", "player.js", "library.js", "names.js", "zip.js", "worklet.js", "store-worker.js", "p16.html", "manifest.webmanifest", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(all => Promise.all(all.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(async c => await c.match(e.request, { ignoreSearch: true }) ?? fetch(e.request)));
});
