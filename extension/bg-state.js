/* StreamSync background — state (Modularization Pass 4): runtime state (session history, listener counts, status emit) — never persisted. Extracted
 * verbatim from background.js; loaded via importScripts. */
'use strict';

/* ---------- runtime state (NEVER persisted into "settings") ---------- */

let settings = { ...DEFAULT_SETTINGS };
let epoch = 0;
let ws = null; // listener room socket
let hostWs = null; // host-role socket (hello with relay key)
let wsPingTimer = null;
let pollTimer = null;
let keepaliveTimer = null;
let statusTimer = null;
let relayKey = null; // derived, never the master secret
let directoryKey = null;

// host state
let lastSnapshot = null; // { videoId, pos, duration, rate, paused, ad, title, artist } from content.js
let nudgeStartedAt = null;
let currentRate = 1;
let ducking = false;
let hostBaseVolume = 1;
let roomStartedAt = 0;
let autoPlayBusy = false;
// v2.3: throttle for the "force YouTube's Up-Next autoplay off" dispatch —
// hostTick runs every 2s but a toggle flip + fresh snapshot needs a moment.
let lastAutoplayDisableAt = 0;
// While this timestamp is in the future, idle publishes are held back: the
// relay wipes the ENTIRE Up-Next Queue on any idle publish (v1.4), and during
// a playlist/bulk import — or while the first imported track loads — the
// player can legitimately have no videoId yet. Publishing idle there would
// delete the tracks we just added. Idle rooms are not listed in the public
// directory anyway, so holding the publish back costs nothing visible.
let queueImportBusyUntil = 0;
function holdIdlePublishes(ms) {
  queueImportBusyUntil = Math.max(queueImportBusyUntil, Date.now() + ms);
}

// v2.3: playlist currently being played from an import — shown as a clickable
// badge in listeners' Now Playing (web app + extension panel). Empty strings
// mean "no playlist"; hostStateBody always publishes both fields and the relay
// clears them on empty string.
let activePlaylistTitle = '';
let activePlaylistUrl = '';
function setActivePlaylist(title, url) {
  activePlaylistTitle = String(title || '').trim().slice(0, 120);
  activePlaylistUrl = String(url || '').trim().slice(0, 256);
}

// v2.3: session history — tracks that actually played, for the panel's
// "Session History" card (Copy Tracklist / Clear). Mirrors web/app.js: a track
// must stay the active video_id for SESSION_TRACK_DEBOUNCE_MS before it counts,
// consecutive repeats are skipped, and stored entries get metadata backfilled.
const SESSION_HISTORY_CAP = 100;
const SESSION_TRACK_DEBOUNCE_MS = 4_000;
let sessionHistory = []; // newest-first: { videoId, title, artist, at }
let pendingSessionTrack = null; // { videoId, title, artist, since } awaiting confirmation

function recordSessionTrack(videoId, title, artist) {
  const id = typeof videoId === 'string' ? videoId : '';
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) {
    pendingSessionTrack = null; // host idle / no track — drop any pending entry
    return;
  }
  const head = sessionHistory[0];
  if (head && head.videoId === id) {
    // Backfill metadata if the first sighting of this track lacked it.
    if (!head.title && title) head.title = String(title);
    if (!head.artist && artist) head.artist = String(artist);
    pendingSessionTrack = null;
    return;
  }
  const pending = pendingSessionTrack;
  if (!pending || pending.videoId !== id) {
    // First sighting of a new track — start (or restart) the debounce window.
    pendingSessionTrack = { videoId: id, title: title ? String(title) : '', artist: artist ? String(artist) : '', since: Date.now() };
    return;
  }
  // Backfill metadata while waiting out the debounce window.
  if (!pending.title && title) pending.title = String(title);
  if (!pending.artist && artist) pending.artist = String(artist);
  if (Date.now() - pending.since < SESSION_TRACK_DEBOUNCE_MS) return;
  pendingSessionTrack = null;
  sessionHistory.unshift({ videoId: id, title: pending.title, artist: pending.artist, at: Date.now() });
  if (sessionHistory.length > SESSION_HISTORY_CAP) sessionHistory.length = SESSION_HISTORY_CAP;
}

function clearSessionHistory() {
  sessionHistory = [];
  pendingSessionTrack = null;
}

// listener state
let lastPacket = null;
let clockOffsetMs = 0;
let clockSynced = false;
let manualPause = false;
let lastLoadVideoId = null; // beginLoadAttempt guard (5s window)
let lastLoadAt = 0;
let lastPlayRetryVideoId = null; // autoplay catch-up play guard (3s window per videoId)
let lastPlayRetryAt = 0;
// v2.4: active PWA→extension auto-handoff. Set by streamsync:handoffToExtension
// with { videoId, tabId, created, pwaTabId }; listenerTick watches for the host
// moving past `videoId` and then ends the handoff (finishHandoff). Cleared in
// stopEngine so a stopped engine never closes tabs or messages stale PWA tabs.
let handoffState = null;

// feature state (queue mirror; suggestions / VOD state live in bg-suggestions.js / bg-vod.js)
let queue = []; // sorted votes desc, added_at asc — mirrored from packets

// status cache for the panel (telemetry only — separate storage key)
let status = {
  running: false,
  mode: 'off',
  connected: false,
  transport: null,
  error: null,
  driftS: null,
  listeners: 0,
  packet: null,
  hostWsConnected: false,
  ducking: false,
  musicTabMissing: false, // host/listener mode but no YouTube Music tab open
};

function emitStatus() {
  ext.storage.local.set({ status: { ...status, updatedAt: Date.now() } }).catch(() => {});
}

