/**
 * StreamSync web PWA client.
 *
 * Protocol mirrors shared/protocol.ts + relay/src/index.ts:
 *   GET  /rooms/:room/state.json          -> RoomStatePacket (v:1)
 *   GET  /rooms/:room/ws                  -> WS state packets + ping/pong clock sync
 *   POST /rooms/:room/ping                -> { ok, listeners } poll fallback
 *   GET  /directory.json                  -> { v:1, updated_at, rooms:[...] }
 *   WS   { type:"suggest", video_id, title?, sender? } (opt-in per room)
 *   WS   { type:"react", emoji, sender? } -> relay broadcasts { type:"reaction", ... }
 *
 * Split (Pass 4): shared constants/state live in app-core.js and the feature
 * clusters in app-packet/media/reactions/controls/embed/lyrics.js — all loaded
 * before this file, which keeps only boot() and the install-banner IIFE.
 */
"use strict";

/* --------------------------------------------------------------- boot */

async function boot() {
  // Service worker for the offline shell.
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => { /* non-fatal */ });
  }

  renderTagChips();
  loadDirectory();

  // Host-key guard (shared/host-key-guard.js): the web app never writes a
  // master secret itself, but one may exist in localStorage from an older
  // build or manual import — surface it with Copy/Backup when present.
  const keyGuard = globalThis.StreamSyncHostKeyGuard;
  const keySlot = document.getElementById("key-guard-slot");
  if (keyGuard && keySlot) {
    const note = document.createElement("p");
    note.className = "hint";
    await keyGuard.mount(keySlot, (msg) => { note.textContent = msg; });
    if (keySlot.style.display !== "none") keySlot.appendChild(note);
  }

  // v2.0: restore the Focus Mode preference.
  try {
    if (localStorage.getItem(FOCUS_MODE_KEY) === "1") applyFocusMode(true);
  } catch { /* ignore */ }

  // Parse /r/<room> short path or ?room= / ?relay= deep links.
  const params = new URLSearchParams(location.search);
  const pathMatch = location.pathname.match(/^\/r\/([^/]+)\/?$/i);
  const rawRoom = pathMatch ? decodeURIComponent(pathMatch[1]) : (params.get("room") || "");
  const roomParam = rawRoom.trim().toLowerCase();
  const relayParam = params.get("relay");
  const streamParam = params.get("stream"); // v2.3: ?stream=<url> deep link into the watch-along card

  // v2.5: a shared supporter-pass link (?pass=ss_sup_...) is stored locally and
  // attached to every future room WebSocket as ?pass= (the relay re-verifies it).
  const passParam = params.get("pass");
  if (passParam) {
    const api = globalThis.StreamSyncSupporterPass;
    if (api && api.parseSupporterPass(passParam)) storeSupporterPass(passParam.trim());
  }

  if (roomParam) {
    if (!ROOM_ID_RE.test(roomParam)) {
      showJoinError("That room ID isn't valid — check the link and try again.");
    } else {
      let origin = DEFAULT_RELAY_ORIGIN;
      if (relayParam) {
        const validated = validateRelayOrigin(relayParam);
        if (validated) origin = validated;
        else showJoinError("Ignored an invalid ?relay= value; using the default relay.");
      }
      enterRoom(roomParam, await resolveRelayOrigin(origin)); // dead-man's-switch probe before connecting
      // v2.3: a shared ?stream=<url> loads the watch-along embed after room entry
      // (enterRoom resets the card synchronously; loadStream re-validates the URL).
      if (streamParam) loadStream(streamParam, true);
    }
  }

  // YouTube IFrame API: load only when we're already in a room via deep link;
  // lobby-only visitors load it on the "Tap to Join & Sync" gesture instead.
  if (app.room) {
    try {
      await loadYouTubeApi();
      await createPlayer().catch(() => { /* handled via onError */ });
    } catch {
      el.driftStatus.textContent = "Could not load the YouTube player.";
    }
  }
}

boot();

/* ----------------------------------------- mobile PWA install banner */
(function initMobileInstallBanner() {
  if (!el.installBanner) return;
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  if (isStandalone) return;
  try { if (localStorage.getItem("streamsync-install-dismissed") === "1") return; } catch {}
  const ua = navigator.userAgent || "";
  const ios = isIosDevice();
  const android = /Android/i.test(ua);
  if (!ios && !android) return;
  let deferredInstall = null;
  const installText = (key, fallback) =>
    typeof t === "function" ? t(key) : fallback; // v2.4 i18n with English fallback
  if (ios) {
    el.installBannerText.textContent = installText("installBannerIos", "Install StreamSync as an app: tap Share (↑) at the bottom of Safari, then Add to Home Screen.");
    el.installBanner.hidden = false;
  } else if (/Firefox/i.test(ua)) {
    el.installBannerText.textContent = installText("installBannerFirefox", "Install StreamSync as an app: tap Menu (⋮) → More → Add app to Home screen.");
    el.installBanner.hidden = false;
  } else {
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstall = e;
      el.installBannerText.textContent = installText("installBannerAndroid", "Install StreamSync on your Home Screen (tip: use Firefox on Android for simultaneous stream + music audio).");
      el.btnInstallPwa.hidden = false;
      el.installBanner.hidden = false;
    });
  }
  if (el.btnInstallPwa) {
    el.btnInstallPwa.addEventListener("click", async () => {
      if (!deferredInstall) return;
      deferredInstall.prompt();
      try { await deferredInstall.userChoice; } catch {}
      deferredInstall = null;
      el.installBanner.hidden = true;
    });
  }
  if (el.installBannerDismiss) {
    el.installBannerDismiss.addEventListener("click", () => {
      el.installBanner.hidden = true;
      try { localStorage.setItem("streamsync-install-dismissed", "1"); } catch {}
    });
  }
  window.addEventListener("appinstalled", () => { el.installBanner.hidden = true; });
})();
