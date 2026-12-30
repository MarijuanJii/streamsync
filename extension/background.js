/* StreamSync extension background service worker (MV3, classic script).
 * Mirrors plugin/stream-sync wire protocol: SHA-256 key derivation, room claim,
 * state publish, WS + polling fallback, three-tier drift correction, plus
 * queue / suggestions / reactions / directory / ducking / VOD setlist.
 *
 * Transport (bg-relay.js), playback engine (bg-playback.js) and tab plumbing
 * (bg-tabs.js) live in classic scripts pulled in via importScripts below —
 * they share this worker's global scope, so they may reference the helpers
 * and state declared here from inside function bodies.
 *
 * OVERWRITE-BUG FIX: user config lives ONLY under storage.local "settings" and
 * is written exclusively by explicit user actions (configure / setSetting /
 * joinRoom). Timers, WS messages and telemetry updates NEVER write settings —
 * they only touch the in-memory `status` object and the separate "status" /
 * "roomStatuses" storage keys. */
'use strict';

/* Cross-browser extension API handle: Firefox exposes `browser` natively;
 * Chromium MV3 also exposes a promise-based `browser`, but fall back to
 * `chrome` so storage / tabs / runtime / action APIs behave identically. */
const ext = globalThis.browser ?? globalThis.chrome;

/* Default relay origin — declared before importScripts because bg-storage.js
 * reads it at load time (its DEFAULT_SETTINGS literal references it). */
const DEFAULT_RELAY_ORIGIN = 'https://streamsync-relay.streamsync-app.workers.dev';

/* Classic-script modules sharing this worker's global scope. Loaded after
 * `ext` because bg-tabs.js runs load-time setup (side panel + dynamic content
 * script registration) that needs the API handle. */
importScripts('bg-relay.js', 'bg-playback.js', 'bg-tabs.js', 'bg-storage.js', 'bg-playlist.js', 'bg-directory.js', 'bg-vod.js', 'bg-suggestions.js', 'bg-commands.js');

/* Pass-4 modules extracted from this file. Loaded via a SECOND importScripts
 * call because the first call above is pinned verbatim by tests; every cross-
 * module reference lives inside function bodies, so load order is safe. */
importScripts('bg-protocol.js', 'bg-normalize.js', 'bg-state.js', 'bg-claim.js', 'bg-queue.js', 'bg-engine.js');
/* ---------- panel state payload ---------- */

/**
 * Human-readable reason the hosted room is (not) in the public directory.
 * The relay only lists a room while `listed === true` AND the published
 * status is not `idle` — surface that so "Hosting" never silently means
 * "invisible in /directory.json".
 */
function directoryNote() {
  if (settings.mode !== 'host' || !status.running) return null;
  if (!settings.listed) {
    return 'Not in the public directory — tick “List in Public Directory” under Host settings.';
  }
  const s = lastSnapshot;
  if (!s || !s.videoId) {
    return 'Waiting for a YouTube Music tab with playback — idle rooms are not listed. Reload the YTM tab if StreamSync was just installed or updated.';
  }
  return null;
}

function getStatePayload() {
  return {
    settings: { ...settings },
    status: { ...status, driftS: status.driftS },
    directoryNote: directoryNote(),
    snapshot: lastSnapshot ? { ...lastSnapshot } : null,
    // Last relay packet (listener mode) — lets the panel show live status for
    // the Current room row in Friends before it is saved.
    lastPacket: lastPacket ? { ...lastPacket } : null,
    queue: queue.slice(),
    suggestions: suggestions.slice(),
    savedRooms: roomStatusList(),
    ducking,
    vodChapters: buildVodChapters(),
    // v2.3: playlist currently advertised for this hosted room (host panel badge).
    playlist: { title: activePlaylistTitle, url: activePlaylistUrl },
    // v2.3: session history (newest-first) for the panel's Session History card.
    sessionHistory: sessionHistory.slice(),
  };
}

/* ---------- init (FIXED: never resets user config) ---------- */

async function init() {
  const stored = await ext.storage.local.get('settings');
  settings = { ...DEFAULT_SETTINGS, ...(stored.settings || {}) };
  // Sanity-check persisted values without ever rewriting them.
  if (!validateRoomId(settings.room)) settings.room = '';
  if (typeof settings.masterSecret !== 'string') settings.masterSecret = '';
  const relayOk = validateRelayOrigin(settings.relayOrigin, true);
  if (!relayOk) settings.relayOrigin = DEFAULT_RELAY_ORIGIN; // only if corrupt
  // Custom relay origins only survive restarts when saveRelay is checked
  // (mirrors the desktop plugin: reset both relays on startup otherwise).
  if (!settings.saveRelay && (settings.relayOrigin !== DEFAULT_RELAY_ORIGIN || settings.directoryRelay)) {
    settings.relayOrigin = DEFAULT_RELAY_ORIGIN;
    settings.directoryRelay = '';
    await ext.storage.local.set({ settings });
  }
  // Friends list must survive SW restarts: load the persisted rooms before any
  // status broadcast so the panel never sees an empty list.
  savedRoomsCache = await getSavedRooms();
  refreshSavedRoomsStatus().catch(() => {});
  if (settings.mode !== 'off' && settings.room && settings.masterSecret) {
    startEngine().catch(() => {});
  }
}

init();
