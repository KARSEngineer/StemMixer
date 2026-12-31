/* 인터넷 없이도 열리게 앱 파일을 기기에 둠. VERSION은 `npm run stamp`가 앱 파일의 내용으로 정함 */
const VERSION = "4a2f1846c69a";
const FILES = ["./", "app.css", "app.js", "player.js", "library.js", "folder.js", "lists.js", "version.js", "names.js", "zip.js", "mp3.js", "move.js", "analyze.js", "analyze-worker.js", "level.js", "level-worker.js", "worklet.js", "store-worker.js", "stretch.wasm", "p16.html", "manifest.webmanifest", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png"];

/* 새 버전은 받아만 두고, 화면에서 '업데이트'를 누르면 바꿈. 옛 파일이 섞여 왔으면 버리고 다음에 다시 받음 */
async function install() {
  const all = await Promise.all(FILES.map(f => fetch(new Request(f, { cache: "reload" })))); if (all.some(r => !r.ok)) throw new Error("받지 못한 파일이 있음");
  const bytes = await Promise.all(all.map(r => r.clone().blob())), hash = new Uint8Array(await crypto.subtle.digest("SHA-256", await new Blob(bytes).arrayBuffer()));
  if ([...hash].map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 12) !== VERSION) throw new Error("다른 버전의 파일이 섞임");
  const c = await caches.open(VERSION); await Promise.all(all.map((r, i) => c.put(new Request(FILES[i]), r)));
  if (await caches.has("b331e44fd31b")) self.skipWaiting(); // 첫 배포본(2026-12-24)에는 업데이트 버튼이 없음
}
self.addEventListener("install", e => e.waitUntil(install()));
self.addEventListener("message", e => { if (e.data === "update") self.skipWaiting(); });
/* 주소가 같은 다른 앱의 캐시는 두고, 이 앱의 옛 버전만 지움 */
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(all => Promise.all(all.filter(k => k !== VERSION && /^[0-9a-f]{12}$/.test(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(async c => await c.match(e.request, { ignoreSearch: true }) ?? fetch(e.request)));
});
