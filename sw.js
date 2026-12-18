// Service worker : appli utilisable hors ligne + réception de vidéos via « Partager ».
const VERSION = "v2";
const APP_CACHE = `cut4status-app-${VERSION}`;
const SHARE_CACHE = "cut4status-share";

const SHELL = [
  "./",
  "index.html",
  "css/style.css",
  "js/app.js",
  "manifest.json",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "vendor/ffmpeg/index.js",
  "vendor/ffmpeg/classes.js",
  "vendor/ffmpeg/const.js",
  "vendor/ffmpeg/errors.js",
  "vendor/ffmpeg/types.js",
  "vendor/ffmpeg/utils.js",
  "vendor/ffmpeg/worker.js",
  "vendor/core/ffmpeg-core.js",
  // ffmpeg-core.wasm (32 Mo) est mis en cache au premier usage.
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(APP_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith("cut4status-app-") && k !== APP_CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  if (req.method === "POST" && url.pathname.endsWith("/share-target")) {
    event.respondWith(receiveShare(req));
    return;
  }
  if (req.method !== "GET") return;

  // Le moteur ffmpeg ne change pas : cache d'abord.
  if (url.pathname.includes("/vendor/")) {
    event.respondWith(cacheFirst(req));
    return;
  }
  // Le reste : réseau d'abord (pour recevoir les mises à jour), cache si hors ligne.
  event.respondWith(networkFirst(req));
});

async function cacheFirst(req) {
  const cache = await caches.open(APP_CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

async function networkFirst(req) {
  const cache = await caches.open(APP_CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === "navigate") return (await cache.match("index.html")) || Response.error();
    return Response.error();
  }
}

async function receiveShare(req) {
  const appUrl = new URL("./", self.registration.scope);
  try {
    const form = await req.formData();
    const file = form.getAll("video").find((f) => f && typeof f !== "string");
    if (!file) throw new Error("no file");
    const cache = await caches.open(SHARE_CACHE);
    await cache.put(
      "shared-video",
      new Response(file, {
        headers: {
          "content-type": file.type || "video/mp4",
          "x-file-name": encodeURIComponent(file.name || "video.mp4"),
        },
      })
    );
    appUrl.searchParams.set("shared", "1");
  } catch {
    appUrl.searchParams.set("shared", "error");
  }
  return Response.redirect(appUrl.href, 303);
}
