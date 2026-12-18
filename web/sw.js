/**
 * StreamSync web PWA service worker.
 * Cache-first offline shell for local assets only. Relay API calls, the
 * YouTube IFrame API and directory/state.json traffic are cross-origin and
 * always pass through to the network (never cached here).
 */
"use strict";

const CACHE_NAME = "streamsync-web-v1";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./manifest.webmanifest",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Only cache same-origin local assets; relay/YouTube traffic is live-only.
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached; // cache-first for the offline shell
      return fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)),
            );
          }
          return response;
        })
        .catch(() => {
          // Offline: fall back to the cached app shell for navigations.
          if (request.mode === "navigate") {
            return caches.match("./index.html", { ignoreSearch: true });
          }
          return Response.error();
        });
    }),
  );
});
