/* StreamSync — app-packet.js (Modularization Pass 4)
 * Extracted verbatim from app.js: quota banner, connection dot, listener
 * badge, notify-when-live, applyStatePacket and the tracklist-copy wiring.
 * Loaded after app-core.js; the immediate listeners below run at load time
 * against bindings defined in app-core.js (el/app) or earlier modules.
 */
"use strict";

/* --------------------------------------------------------- quota banner */

// Shown when a request to the default community relay comes back with a
// platform daily-limit 429 (Cloudflare Workers Free quota). Hidden again on
// any successful relay request or when switching to a custom relay origin.
function showQuotaWarning() {
  if (app.quotaDismissed || app.relayOrigin !== DEFAULT_RELAY_ORIGIN) return;
  el.quotaWarning.hidden = false;
}

function hideQuotaWarning() {
  el.quotaWarning.hidden = true;
}

el.quotaDismiss.addEventListener("click", () => {
  app.quotaDismissed = true;
  hideQuotaWarning();
});

/* ------------------------------------------------------- connection dot */

function setConn(state, label) {
  el.connDot.className = "conn-dot" + (state ? " dot-" + state : "");
  if (label !== undefined) el.connLabel.textContent = label;
}

/* --------------------------------------------------- state application */

function updateListenerBadge(n) {
  el.listenerBadge.textContent = n + " listening";
}

/* ------------------------------------------------- notify when live */

// v1.7: per-room "🔔 Notify when live" opt-in, persisted in localStorage.
// Fires a browser Notification on an idle -> live transition only (joining a
// room that is already live stays quiet).

function notifyStorageKey(room) {
  return "streamsync-notify-" + room;
}

function notifyEnabledFor(room) {
  try {
    return localStorage.getItem(notifyStorageKey(room)) === "1";
  } catch {
    return false; // storage blocked (private mode etc.)
  }
}

function maybeNotifyLive(p) {
  if (!("Notification" in window)) return;
  if (Notification.permission !== "granted") return;
  if (!app.room || !notifyEnabledFor(app.room)) return;
  const title = (p && p.title) || "";
  const artist = (p && p.artist) || "";
  const body = title || artist ? title + " — " + artist : "";
  try {
    new Notification("StreamSync: " + app.room + " is live!", body ? { body } : {});
  } catch { /* Notification constructor unsupported on this platform */ }
}

function applyStatePacket(p) {
  if (!p || typeof p !== "object" || p.v !== 1) return;
  app.lastPacket = p;

  // v1.9: record this track in the per-session history (dedup + metadata
  // backfill happen inside — safe to call on every packet).
  recordSessionTrack(p);

  // Status pill: preserve "paused" separately from "idle" so pausing never wipes currentVideoId.
  const status = (p.status === "live" || p.status === "ad_break" || p.status === "paused")
    ? p.status
    : (p.video_id && p.is_playing === false ? "paused" : "idle");
  el.roomStatusPill.textContent = status.replace("_", " ");
  el.roomStatusPill.className = "pill pill-" + (status === "paused" ? "idle" : status);

  // Only treat idle -> live (host came online with a track) as a fresh load;
  // paused -> live resumes the already-loaded player via syncToPacket without reloading the iframe.
  const becameLive = app.prevRoomStatus === "idle" && status === "live";
  const unpaused = app.prevRoomStatus === "paused" && status === "live";
  if (app.prevRoomStatus === "idle" && status === "live") maybeNotifyLive(p);
  if (status === "idle") {
    app.currentVideoId = null;
    app.lastSeekAt = 0;
  }
  app.prevRoomStatus = status;
  applyStreamLock(); // v2.4: offline rooms disable the local stream loader
  if (typeof applyChatMode === "function") applyChatMode(p.chat_mode); // v2.4: host chat mode

  if (typeof p.listeners === "number") updateListenerBadge(p.listeners);

  // Track metadata.
  const title = p.title || "";
  const artist = p.artist || "";
  el.trackTitle.textContent = title || (p.video_id ? "Loading track…" : "Nothing playing yet");
  el.trackArtist.textContent = artist;
  document.title = title ? title + (artist ? " — " + artist : "") + " · StreamSync" : "StreamSync";

  // Suggestion box visibility (relay default: allow_suggestions=false).
  el.suggestCard.hidden = !(p.allow_suggestions === true);

  // Up-Next Queue card (v1.4): visible when the host enabled it or items exist.
  renderQueue(p);

  // v2.1: spicy-tier buttons only appear when the host opted in.
  applySpicyEmoteGate(p);

  // v1.5: ducking badge + opt-in host-volume following.
  el.duckBadge.hidden = p.ducking !== true;

  // v1.8: Discord invite link — show "Join Discord" only for valid links.
  applyDiscordUrl(p);

  // v2.3: playlist badge — clickable link to the host's source playlist.
  applyPlaylistBadge(p);

  // v2.0: optional room accent color (CSS custom property --accent).
  applyAccentColor(p);

  // v2.3.9: host room backdrop preset — rendered by app-theme-custom.js when
  // the listener's "Follow Host Room Theme" toggle is on (default).
  if (typeof applyHostRoomTheme === "function") applyHostRoomTheme(p);

  // v1.6: live stream embed — auto-show when the host publishes a URL.
  const streamUrl = typeof p.stream_url === "string" && p.stream_url ? p.stream_url : null;
  if (streamUrl !== app.appliedStreamUrl) {
    app.appliedStreamUrl = streamUrl;
    if (streamUrl) {
      loadStream(streamUrl, false);
    } else if (!app.streamOverride) {
      resetStreamUI(); // host cleared the URL and listener never overrode it
    }
  }
  // v2.3: per-platform switcher pills from the host's `streams` set.
  applyStreamPills(p);
  applyHostVolume(p);

  // v2.0 lyrics card: visible whenever a track is loaded — even when LRCLIB has
  // no synced lines, the "Find Lyrics" search row stays available as a fallback.
  // Only #lyrics-body is hidden for tracks without .lrc data (see renderLyrics).
  if (p.video_id) {
    el.lyricsCard.hidden = false;
    updateLyricsSearchLinks(p);
  } else {
    el.lyricsCard.hidden = true; // no track loaded
  }

  // Player sync.
  if (p.video_id && (p.video_id !== app.currentVideoId || becameLive)) {
    app.lastSeekAt = 0;
    onTrackChange(p);
    loadLyricsFor(p); // v2.0: fetch synced lyrics for the new track
  } else if (app.player && app.ytReady) {
    syncToPacket(p, unpaused);
  }

  updateMediaSession(p, title, artist);
  updateAudioPill(); // v1.9
}

el.btnCopyTracklist.addEventListener("click", () => {
  if (app.sessionHistory.length === 0) return;
  // Chronological order (oldest first) — the list itself is newest-first.
  const lines = app.sessionHistory.slice().reverse().map((item) => {
    const title = item.title || item.video_id;
    return item.artist ? item.artist + " - " + title : title;
  });
  copyWithFeedback(el.btnCopyTracklist, "Copy Tracklist", lines.join("\n"), "Failed");
});
