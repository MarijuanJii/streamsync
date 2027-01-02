const CACHE_NAME = "streamsync-v2.4.4";
const ASSETS = ["/", "/index.html", "/style.css", "/app.js", "/app-core.js", "/app-packet.js", "/app-media.js", "/app-reactions.js", "/app-controls.js", "/app-embed.js", "/app-studio.js", "/app-host.js", "/app-host-studio.js", "/app-host-parity.js", "/app-playlist-import.js", "/app-vod-recorder.js", "/app-saved-rooms.js", "/app-tabs.js", "/app-theme.js", "/app-theme-custom.js", "/theme-backdrops.js", "/mod-studio.js", "/app-lyrics.js", "/emote-catalog.js", "/chat-ux.js", "/chat-popover.js", "/chat-emote-picker.js", "/app-chat.js", "/i18n.js", "/vod-theme.js", "/overlay.html", "/overlay.js", "/overlay-lyrics.js", "/overlay-reactions.js", "/vod.html", "/vod.js", "/vod-player.js", "/vod-sync.js", "/manifest.webmanifest", "/icon-32.png", "/icon-128.png", "/hero-waveform.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== "GET") return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
