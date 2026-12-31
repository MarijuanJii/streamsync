/* StreamSync — app-embed.js (Modularization Pass 4)
 * Extracted verbatim from app.js: live-stream embed listeners, copy-for-
 * Discord/OBS (+ copyWithFeedback), notify/snap/mute/follow/volume/wake/
 * unlock toggles and the lobby controls wiring. Loaded after app-core.js;
 * load-time wiring uses bindings defined in app-core.js or earlier modules
 * (toggleWakeLock from app-media.js, loadDirectory from directory-ui.js).
 */
"use strict";

/* ------------------------------------- live stream embed listeners (v1.6) */

if (el.streamMobileDismiss) {
  el.streamMobileDismiss.addEventListener("click", () => { el.streamMobileBanner.hidden = true; });
}

el.btnStreamOpen.addEventListener("click", () => {
  el.streamCard.hidden = false;
  setStreamBodyVisible(true);
});

el.btnStreamTheater.addEventListener("click", () => {
  const on = !document.body.classList.contains("theater-mode");
  document.body.classList.toggle("theater-mode", on);
  el.btnStreamTheater.classList.toggle("active", on);
  el.btnStreamTheater.setAttribute("aria-pressed", on ? "true" : "false");
  if (on && !el.streamChatRow.hidden && !el.chkStreamChat.checked) {
    el.chkStreamChat.checked = true;
    setStreamChatVisible(true);
  }
});

el.btnStreamCollapse.addEventListener("click", () => {
  setStreamBodyVisible(el.streamBody.hidden);
});

el.streamForm.addEventListener("submit", (e) => {
  e.preventDefault();
  loadStream(el.streamUrlInput.value, true);
});

el.chkStreamChat.addEventListener("change", () => {
  setStreamChatVisible(el.chkStreamChat.checked);
});

/* ------------------------- v2.3 cookie-hint pill + Kick popout card ---- */

const COOKIE_HINT_DISMISS_KEY = "ss_cookie_hint_dismissed";
let cookieHintFadeTimer = 0;

/** Persist the dismissal so the pill never returns on this device. */
function dismissCookieHint() {
  try { localStorage.setItem(COOKIE_HINT_DISMISS_KEY, "1"); } catch { /* storage blocked */ }
  clearTimeout(cookieHintFadeTimer);
  if (el.streamChatCookieHint) el.streamChatCookieHint.hidden = true;
}

/** Show the pill docked at the chat top; auto-fade after 12s unless dismissed. */
function armCookieHintPill() {
  const hint = el.streamChatCookieHint;
  if (!hint) return;
  let dismissed = false;
  try { dismissed = localStorage.getItem(COOKIE_HINT_DISMISS_KEY) === "1"; } catch { /* blocked */ }
  clearTimeout(cookieHintFadeTimer);
  if (dismissed) { hint.hidden = true; return; }
  hint.classList.remove("fading");
  hint.hidden = false;
  cookieHintFadeTimer = setTimeout(() => {
    hint.classList.add("fading");
    cookieHintFadeTimer = setTimeout(() => { hint.hidden = true; }, 1000);
  }, 12000);
}

if (el.streamChatCookieDismiss) {
  el.streamChatCookieDismiss.addEventListener("click", dismissCookieHint);
}

// Re-arm the pill whenever the chat wrap becomes visible again.
if (el.streamChatWrap && "MutationObserver" in window) {
  new MutationObserver(() => {
    if (!el.streamChatWrap.hidden) armCookieHintPill();
  }).observe(el.streamChatWrap, { attributes: true, attributeFilter: ["hidden"] });
}

// Kick popout card: open a compact 380×650 popup instead of a full tab.
el.streamKickChat.addEventListener("click", (e) => {
  const href = el.streamKickChat.getAttribute("href");
  if (!href || href === "#") { e.preventDefault(); return; }
  e.preventDefault();
  if (!window.open(href, "ss-kick-chat", "width=380,height=650")) location.href = href;
});

el.btnShare.addEventListener("click", async () => {
  const shareUrl = new URL(buildRoomUrl(app.room || "", app.relayOrigin));
  try {
    if (navigator.share) {
      await navigator.share({ title: "StreamSync room " + app.room, url: shareUrl.toString() });
    } else {
      await navigator.clipboard.writeText(shareUrl.toString());
      el.btnShare.textContent = "Copied!";
      setTimeout(() => { el.btnShare.textContent = "Share"; }, 1500);
    }
  } catch { /* user cancelled */ }
});

/* ------------------------------------------- copy for Discord / OBS (v1.7) */

/** Copy text to the clipboard with brief "Copied!" button feedback. */
async function copyWithFeedback(button, originalLabel, text, failMessage) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied!";
    setTimeout(() => { button.textContent = originalLabel; }, 1500);
  } catch {
    button.textContent = failMessage;
    setTimeout(() => { button.textContent = originalLabel; }, 1500);
  }
}

el.btnCopyDiscord.addEventListener("click", () => {
  if (!app.room) return;
  copyWithFeedback(el.btnCopyDiscord, "📋 Discord", buildDiscordMessage(app.room, app.relayOrigin), "Failed");
});

el.btnCopyOverlay?.addEventListener("click", () => {
  if (!app.room) return;
  copyWithFeedback(el.btnCopyOverlay, "🎥 OBS URL", buildOverlayUrl(app.room, app.relayOrigin), "Failed");
});

/* ------------------------------------------------- notify toggle (v1.7) */

el.chkNotifyLive.addEventListener("change", () => {
  if (!app.room) return;
  const room = app.room;
  if (el.chkNotifyLive.checked) {
    try { localStorage.setItem(notifyStorageKey(room), "1"); } catch { /* storage blocked */ }
    // Ask for permission on first opt-in so the idle->live notification works.
    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().catch(() => { /* denied or unsupported */ });
    }
  } else {
    try { localStorage.removeItem(notifyStorageKey(room)); } catch { /* ignore */ }
  }
});

el.btnSnap.addEventListener("click", () => {
  app.snapRequested = true;
  if (app.lastPacket && app.player && app.ytReady) {
    const t = targetPosFor(app.lastPacket);
    if (t !== null) { try { app.player.seekTo(t, true); } catch {} }
    syncToPacket(app.lastPacket, true);
  }
});

el.btnMute.addEventListener("click", () => {
  if (!app.player || !app.ytReady) return;
  app.muted = !app.muted;
  try { app.muted ? app.player.mute() : app.player.unMute(); } catch { /* ignore */ }
  el.btnMute.classList.toggle("active", app.muted);
  el.btnMute.textContent = app.muted ? "Unmute" : "Mute";
});

el.chkFollowHost.addEventListener("change", () => {
  app.followHostVolume = el.chkFollowHost.checked;
  // Force re-application: back to the ceiling when off, host-scaled when on.
  app.lastFollowTarget = null;
  applyHostVolume(app.lastPacket);
});

el.maxVolSlider.addEventListener("input", () => {
  const v = Number(el.maxVolSlider.value);
  app.maxVolumePct = Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 100;
  el.maxVolLabel.textContent = app.maxVolumePct + "%";
  applyHostVolume(app.lastPacket);
});

el.btnWake.addEventListener("click", toggleWakeLock);

/* ------------------------------------------------------------ unlock */

el.btnUnlock.addEventListener("click", async () => {
  if (app.unlocked) return;
  app.unlocked = true;
  el.unlockOverlay.hidden = true;
  if (!app.ytReady) {
    try {
      await loadYouTubeApi();
      await createPlayer();
    } catch { /* surfaced via onError / drift status */ }
  }
  if (app.player && app.ytReady) {
    try {
      app.player.unMute();
      app.muted = false;
      el.btnMute.classList.remove("active");
      el.btnMute.textContent = "Mute";
      app.player.playVideo(); // user gesture satisfies autoplay policy
    } catch { /* ignore */ }
    // Re-apply the latest packet so a track that arrived pre-unlock loads.
    if (app.lastPacket) {
      const vid = app.lastPacket.video_id;
      app.currentVideoId = null;
      applyStatePacket(app.lastPacket);
      if (vid && app.currentVideoId === vid) syncToPacket(app.lastPacket, true);
    }
  }
});

/* ------------------------------------------------------ lobby controls */

el.directorySearch.addEventListener("input", () => { app.searchQuery = el.directorySearch.value; renderDirectory(); });
el.btnRefresh.addEventListener("click", loadDirectory);

el.btnRoomRandom.addEventListener("click", () => joinRandomRoom(true));
el.btnRandom.addEventListener("click", () => {
  const live = app.directoryRooms.filter((r) => r.status === "live");
  const pool = live.length ? live : app.directoryRooms;
  if (!pool.length) {
    el.directoryMsg.textContent = "No rooms to join right now.";
    return;
  }
  const pick = pool[Math.floor(Math.random() * pool.length)];
  const origin = pick.relay_url ? validateRelayOrigin(pick.relay_url) : null;
  enterRoom(pick.room, origin || app.relayOrigin);
});

el.sortPopular.addEventListener("click", () => {
  app.sortBy = "popular";
  el.sortPopular.classList.add("active");
  el.sortNew.classList.remove("active");
  renderDirectory();
});

el.sortNew.addEventListener("click", () => {
  app.sortBy = "new";
  el.sortNew.classList.add("active");
  el.sortPopular.classList.remove("active");
  renderDirectory();
});
