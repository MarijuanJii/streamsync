/* StreamSync — app-media.js (Modularization Pass 4)
 * Extracted verbatim from app.js: audio health pill (+ click wiring),
 * Discord/playlist link validators, onTrackChange and the wake-lock cluster.
 * Loaded after app-core.js; the immediate listeners below run at load time
 * against bindings defined in app-core.js (el/app) or earlier modules.
 */
"use strict";

/* --------------------------------------------- audio health pill (v1.9) */

/**
 * v1.9: show audio health next to the room status pill. While the host is
 * live, "🔊 Audio Live" when the YT player is PLAYING; if the browser (iOS
 * Safari especially) unexpectedly paused our player while the host reports
 * is_playing, offer "🔇 Tap to Resume Audio" which resumes + snaps to host.
 */
function updateAudioPill() {
  const p = app.lastPacket;
  const shouldPlay = !!p && p.is_playing !== false && p.status === "live" && !!p.video_id;
  if (!app.room || !shouldPlay) {
    el.audioPill.hidden = true;
    return;
  }
  let playerState = null;
  try {
    if (app.player && app.ytReady && app.player.getPlayerState) {
      playerState = app.player.getPlayerState();
    }
  } catch { /* player busy */ }
  const playing = playerState === (window.YT?.PlayerState?.PLAYING ?? 1);
  const paused = playerState === (window.YT?.PlayerState?.PAUSED ?? 2);
  if (!playing && !paused) {
    el.audioPill.hidden = true; // buffering / not started yet — nothing to report
    return;
  }
  el.audioPill.hidden = false;
  el.audioPill.textContent = playing ? "🔊 Audio Live" : "🔇 Tap to Resume Audio";
  el.audioPill.classList.toggle("pill-audio-live", playing);
  el.audioPill.classList.toggle("pill-audio-paused", !playing);
}

el.audioPill.addEventListener("click", () => {
  // Resume local playback and hard-snap to the host's live position.
  app.snapRequested = true;
  if (app.player && app.ytReady) {
    try { app.player.playVideo(); } catch { /* ignore */ }
    if (app.lastPacket) syncToPacket(app.lastPacket, true);
  }
  updateAudioPill();
});

/** v1.8: validate a host-published Discord invite link (mirrors the relay). */
function validateDiscordUrl(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed || trimmed.length > 120) return null;
  let u;
  try {
    u = new URL(trimmed);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase();
  if (host !== "discord.gg" && host !== "discord.com") return null;
  if (!u.pathname.startsWith("/invite/")) return null;
  return trimmed;
}

/** v1.8: show the Join Discord button when the packet carries a valid link. */
function applyDiscordUrl(p) {
  const url = validateDiscordUrl(p && p.discord_url);
  if (url) {
    el.btnJoinDiscord.href = url;
    el.btnJoinDiscord.hidden = false;
  } else {
    el.btnJoinDiscord.href = "#";
    el.btnJoinDiscord.hidden = true;
  }
}

/** v2.3: only plain https:// YouTube playlist links are linked to. */
function validatePlaylistUrl(value) {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed || trimmed.length > 256) return null;
  let u;
  try {
    u = new URL(trimmed);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase();
  if (host !== "music.youtube.com" && host !== "www.youtube.com") return null;
  if (!u.pathname.startsWith("/playlist")) return null;
  if (!u.searchParams.get("list")) return null;
  return trimmed;
}

/** v2.3: show the "Playlist: <title> ↗" badge when the packet carries a valid link. */
function applyPlaylistBadge(p) {
  const url = validatePlaylistUrl(p && p.playlist_url);
  const title = typeof (p && p.playlist_title) === "string" ? p.playlist_title.trim().slice(0, 120) : "";
  if (url && title) {
    el.playlistBadge.href = url;
    el.playlistBadge.textContent = "Playlist: " + title + " ↗";
    el.playlistBadge.hidden = false;
  } else {
    el.playlistBadge.removeAttribute("href");
    el.playlistBadge.textContent = "";
    el.playlistBadge.hidden = true;
  }
}

app.currentVideoId = null;

function onTrackChange(p) {
  // v2.4.1: lift a handoff hold scoped to a since-finished blocked video — the
  // host moving to any other track ends it, even if streamsync-handoff-ended
  // never arrived. The new track then loads unmuted (per the user's preference)
  // and syncs with the host immediately instead of playing silently.
  if (silencedVideoId !== null && silencedVideoId !== p.video_id) releaseHandoffHold();
  app.currentVideoId = p.video_id;
  el.embedWarning.hidden = true;
  delete el.embedWarning.dataset.videoId; // clear any stale extension handoff target
  delete el.embedWarning.dataset.room;    // v2.4: room/relay stamps are per-track too
  delete el.embedWarning.dataset.relay;
  delete el.embedWarning.dataset.autoHandoff;
  if (!app.player || !app.ytReady) return;
  const startAt = Math.max(0, Math.floor(targetPosFor(p) ?? 0));
  const shouldPlay = p.is_playing !== false && p.status === "live";
  app.lastSeekAt = Date.now();
  try {
    if (shouldPlay) {
      app.player.loadVideoById({ videoId: p.video_id, startSeconds: startAt });
    } else if (app.player.cueVideoById) {
      app.player.cueVideoById({ videoId: p.video_id, startSeconds: startAt });
    } else {
      app.player.loadVideoById({ videoId: p.video_id, startSeconds: startAt });
      app.player.pauseVideo();
    }
  } catch { /* player busy */ }
  if (shouldPlay) scheduleBlockWatchdog(p.video_id); // v2.4: catch embed-blocks whose onError never re-fires
}

/* --------------------------------------------------------- wake lock */

async function toggleWakeLock() {
  if (app.wakeLock) {
    try { await app.wakeLock.release(); } catch { /* already released */ }
    app.wakeLock = null;
    el.btnWake.classList.remove("active");
    el.btnWake.textContent = "Keep Screen Awake";
    return;
  }
  if (!("wakeLock" in navigator)) {
    el.driftStatus.textContent = "Screen wake lock not supported on this device.";
    return;
  }
  try {
    app.wakeLock = await navigator.wakeLock.request("screen");
    app.wakeLock.addEventListener("release", () => {
      app.wakeLock = null;
      el.btnWake.classList.remove("active");
      el.btnWake.textContent = "Keep Screen Awake";
    });
    el.btnWake.classList.add("active");
    el.btnWake.textContent = "Screen awake ✓";
  } catch {
    el.driftStatus.textContent = "Could not acquire screen wake lock.";
  }
}

// Re-acquire after tab visibility changes (spec: locks drop when hidden).
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && app.wakeLock === null && el.btnWake.classList.contains("active")) {
    toggleWakeLock();
  }
});
