// Keeps a copy of the app's own files, so it opens without a network.
// The last scorecard is saved by the page itself (see useLiveMatch.ts).
const CACHE = "krikbuzz-v1";

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(saveApp());
});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api")) return;
  event.respondWith(fromNetworkOrCache(event.request));
});

async function fromNetworkOrCache(request) {
  const cache = await caches.open(CACHE);
  const key = request.mode === "navigate" ? "/" : request;
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(key, response.clone());
    return response;
  } catch (error) {
    const saved = await cache.match(key);
    if (saved) return saved;
    throw error;
  }
}

// Saves the page and the files it links to, so even the first visit is enough.
async function saveApp() {
  const cache = await caches.open(CACHE);
  const html = await (await fetch("/")).text();
  const files = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((match) => match[1]);
  await cache.addAll(["/", ...files]);
}
