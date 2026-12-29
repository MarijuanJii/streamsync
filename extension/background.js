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
const PROTOCOL_VERSION = 1;
const ROOM_ID_RE = /^[a-z0-9_-]{3,32}$/;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const DRIFT_IGNORE_S = 0.75;
const DRIFT_HARD_SEEK_S = 3.5;
const DRIFT_SYNCED_S = 0.25;
const NUDGE_CAP_MS = 10_000;
const POLL_INTERVAL_MS = 3_000;
const WS_RETRY_MS = 15_000;
const KEEPALIVE_MS = 15_000;
const CLOCK_PING_INTERVAL_MS = 5 * 60_000;

/* Feature constants (mirror plugin/stream-sync/protocol.ts) */
const QUEUE_MAX_ITEMS = 100;
const BULK_IMPORT_MAX_LINES = 25;
const SAVED_ROOMS_MAX = 50;
const PLAYLIST_IMPORT_MAX = 100;
const PLAYLIST_FETCH_TIMEOUT_MS = 15_000;
const SUGGESTIONS_MAX = 25;
const SUGGEST_META_TIMEOUT_MS = 4_000;
const DIRECTORY_CHECKIN_INTERVAL_MS = 60_000;
const VOD_EVENTS_MAX = 500;
const HOST_TRACK_VERIFY_MS = 1_500;
const REACTION_MIN_INTERVAL_MS = 1_500;

const DIRECTORY_TAGS = [
  'chill', 'lofi', 'synthwave', 'hiphop', 'pop', 'rock', 'metal',
  'electronic', 'indie', 'jazz', 'classical', 'gaming', 'phonk', 'variety',
];

const CORE_REACTIONS = ['🔥', '❤️', '💀', '😭', '😂', '🫡', '🤯', '💃', '🎶'];
const DESKTOP_REACTIONS = ['🎧', '💿', '⚡'];
const MEME_REACTIONS = ['🐸', '🤡', '🗿', '👀', '🧢', '🗑️', '🐐'];
const SPICY_REACTIONS = ['🍆', '🍑', '💦'];
const ALL_REACTIONS = new Set([
  ...CORE_REACTIONS, ...DESKTOP_REACTIONS, ...MEME_REACTIONS, ...SPICY_REACTIONS,
]);

/* ---------- protocol helpers (mirror plugin/stream-sync/protocol.ts) ---------- */

function sha256Hex(text) {
  const buf = new TextEncoder().encode(text);
  return crypto.subtle.digest('SHA-256', buf).then((d) =>
    Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join(''),
  );
}

async function deriveRelayKey(masterSecret) {
  return sha256Hex(`${masterSecret}:relay`);
}

async function deriveDirectoryKey(masterSecret) {
  return sha256Hex(`${masterSecret}:directory`);
}

function validateRoomId(room) {
  return typeof room === 'string' && ROOM_ID_RE.test(room.toLowerCase()) ? room.toLowerCase() : null;
}

function validateRelayOrigin(raw, allowLocalDev = false) {
  if (typeof raw !== 'string') return null;
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.pathname !== '/' && url.pathname !== '') return null;
  if (url.search || url.hash) return null;
  const host = url.hostname.toLowerCase();
  if (url.protocol === 'https:') {
    if (host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return null;
    if (host.endsWith('.local')) return null;
    return url.origin;
  }
  if (allowLocalDev && url.protocol === 'http:') {
    if (host === 'localhost' || host === '127.0.0.1') return url.origin;
  }
  return null;
}

function stateJsonUrl(origin, room) {
  return `${origin}/rooms/${room}/state.json`;
}

function roomWsUrl(origin, room) {
  const base = origin.startsWith('https://') ? 'wss://' : 'ws://';
  return `${base}${origin.replace(/^https?:\/\//, '')}/rooms/${room}/ws`;
}

async function fetchWithTimeout(url, init, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function clamp01(n) {
  return Math.min(1, Math.max(0, n));
}

/* ---------- settings (user config — written ONLY by explicit user actions) ---------- */

const MAX_QUEUE_DURATIONS = [0, 300, 480, 720];
const DUCK_LEVELS = [0.1, 0.2, 0.3];

function normalizeSetting(key, value) {
  switch (key) {
    case 'mode':
      return ['off', 'host', 'listener'].includes(value) ? value : DEFAULT_SETTINGS.mode;
    case 'room':
      return typeof value === 'string' ? value.trim().toLowerCase() : '';
    case 'masterSecret':
      return typeof value === 'string' ? value : '';
    case 'relayOrigin': {
      const origin = validateRelayOrigin(value, true);
      if (!origin) throw new Error('Invalid relay origin.');
      return origin;
    }
    case 'streamMode':
    case 'listed':
    case 'allowSuggestions':
    case 'allowQueue':
    case 'allowSpicyEmotes':
    case 'autoPlayQueue':
    case 'syncHostVolume':
    case 'recordVod':
    case 'followHostVolume':
    case 'saveRelay':
    case 'hideSetupOverlay':
      return Boolean(value);
    case 'nickname':
      return String(value || '').trim().slice(0, 32);
    case 'directoryRelay': {
      const raw = String(value || '').trim();
      if (!raw) return '';
      const origin = validateRelayOrigin(raw, true);
      if (!origin) throw new Error('Invalid directory relay origin.');
      return origin;
    }
    case 'tag': {
      const tag = String(value || '').trim().toLowerCase();
      return DIRECTORY_TAGS.includes(tag) ? tag : 'variety';
    }
    case 'discordUrl':
      return String(value || '').trim().slice(0, 120);
    case 'streamUrl':
      return String(value || '').trim().slice(0, 256);
    case 'webhookUrl':
      return String(value || '').trim().slice(0, 256);
    case 'accentColor': {
      const color = String(value || '').trim();
      if (!color) return '';
      return HEX_COLOR_RE.test(color) ? color.toLowerCase() : '';
    }
    case 'maxQueueDurationS': {
      const n = Number(value);
      return MAX_QUEUE_DURATIONS.includes(n) ? n : 0;
    }
    case 'duckLevel': {
      const n = Number(value);
      return DUCK_LEVELS.includes(n) ? n : 0.2;
    }
    case 'duckShortcut':
      return String(value || '').trim().slice(0, 64) || DEFAULT_SETTINGS.duckShortcut;
    case 'hintsMode':
      return ['on', 'hover', 'off'].includes(value) ? value : 'on';
    default:
      throw new Error(`Unknown setting: ${key}`);
  }
}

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

/* ---------- room claim + state publish (mirrors backend.ts) ---------- */

async function ensureKeys() {
  const cfg = await getSettings();
  if (!cfg.masterSecret) throw new Error('Set a master secret first.');
  relayKey = await deriveRelayKey(cfg.masterSecret);
  directoryKey = await deriveDirectoryKey(cfg.masterSecret);
}

/**
 * Claim flow (mirrors backend.ts runHost): try POST /state first — a 2xx
 * proves the room is already claimed by our key, so we skip /claim entirely
 * (claims are rate-limited 3/hour/IP). 403 = held by another key. Only a 404
 * (room_not_claimed) falls through to POST /claim with host_key_sha256.
 */
async function tryClaim(room, relayOrigin) {
  // Prefer publishing the real snapshot; fall back to an idle body so a fresh
  // worker still exercises the state-first path.
  const body = lastSnapshot ? hostStateBody() : {
    protocol: PROTOCOL_VERSION,
    status: 'idle',
    video_id: null,
    artist: null,
    title: null,
    duration_s: null,
    pos: 0,
    is_playing: false,
  };
  const postState = () =>
    fetchWithTimeout(
      `${relayOrigin}/rooms/${room}/state`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${relayKey}` },
        body: JSON.stringify(body),
      },
      10_000,
    );

  let res;
  try {
    res = await postState();
  } catch {
    status.error = 'Could not reach the relay.';
    return 'unavailable';
  }
  if (res.ok) return 'claimed';
  if (res.status === 403) {
    status.error = 'Room is already claimed by a different host key.';
    return 'unavailable';
  }
  if (res.status !== 404) {
    const text = await res.text().catch(() => '');
    status.error = `Room state publish failed: HTTP ${res.status}${text ? ` ${text.slice(0, 120)}` : ''}.`;
    return 'unavailable';
  }

  // 404 → the room is unclaimed; claim it with our key hash + webhook URL.
  const hostKeyHash = await sha256Hex(relayKey);
  let res2;
  try {
    res2 = await fetchWithTimeout(
      `${relayOrigin}/rooms/${room}/claim`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          host_key_sha256: hostKeyHash,
          discord_webhook_url: String(settings.webhookUrl || '').trim().slice(0, 256),
        }),
      },
      10_000,
    );
  } catch {
    status.error = 'Could not reach the relay.';
    return 'unavailable';
  }
  await res2.text().catch(() => undefined); // drain so fetch releases
  if (res2.status === 409) {
    // Claim may have been released between our state attempt and this call —
    // retry /state once with our key (cheap, does not touch the claim limit).
    try {
      const retry = await postState();
      if (retry.ok) return 'claimed';
    } catch { /* ignore */ }
    status.error = 'Room is already claimed by a different host key.';
    return 'unavailable';
  }
  if (!res2.ok) {
    status.error = res2.status === 429
      ? 'Claim rate limit reached (max 3 new rooms/hour per IP) or daily limit — reuse an existing Room ID + Secret, or try again shortly.'
      : `Room claim failed: HTTP ${res2.status}.`;
    return 'unavailable';
  }
  return 'claimed';
}

function hostStateBody() {
  const s = lastSnapshot;
  const body = {
    protocol: PROTOCOL_VERSION,
    status: s && s.videoId ? (s.ad ? 'ad_break' : s.paused ? 'paused' : 'live') : 'idle',
    video_id: s && s.videoId ? s.videoId : null,
    artist: s && s.artist ? String(s.artist).slice(0, 200) : null,
    title: s && s.title ? String(s.title).slice(0, 200) : null,
    duration_s: s && Number.isFinite(s.duration) ? s.duration : null,
    pos: s && Number.isFinite(s.pos) ? Math.max(0, s.pos + (settings.streamMode ? -2.5 : 0)) : 0,
    is_playing: Boolean(s && !s.paused),
    listed: settings.listed,
    tag: settings.tag,
    allow_suggestions: settings.allowSuggestions,
    allow_queue: settings.allowQueue,
    allow_spicy_emotes: settings.allowSpicyEmotes,
    max_queue_duration_s: settings.maxQueueDurationS,
    ducking,
  };
  if (settings.syncHostVolume) body.host_volume = effectiveHostVolume();
  // Always publish these as strings — the relay clears on empty string.
  body.stream_url = String(settings.streamUrl || '').trim().slice(0, 256);
  body.discord_url = String(settings.discordUrl || '').trim().slice(0, 120);
  body.accent_color = String(settings.accentColor || '').trim().slice(0, 7);
  body.discord_webhook_url = String(settings.webhookUrl || '').trim().slice(0, 256);
  // v2.3: playlist title + link for the listeners' Now Playing badge. Always
  // published as strings — empty string clears them on the relay.
  body.playlist_title = activePlaylistTitle;
  body.playlist_url = activePlaylistUrl;
  return body;
}

async function publishState() {
  if (!settings.room || !relayKey) return;
  const body = hostStateBody();
  // The relay wipes the entire room_queue on any idle publish. While an
  // import is busy (or its trailing window hasn't elapsed), hold back idle
  // publishes so freshly added tracks survive until the first track loads.
  if (body.status === 'idle' && Date.now() < queueImportBusyUntil) return;
  try {
    const res = await fetchWithTimeout(
      `${settings.relayOrigin}/rooms/${settings.room}/state`,
      {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${relayKey}` },
        body: JSON.stringify(body),
      },
      8_000,
    );
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      status.error = `Room publish failed: HTTP ${res.status}${text ? ` ${text.slice(0, 100)}` : ""}`;
      emitStatus();
    } else if (status.error && status.error.startsWith("Room publish failed")) {
      status.error = null;
      emitStatus();
    }
  } catch {
    // Transient publish failures are fine; the next tick retries.
  }
}

/* ---------- queue (mirrors backend.ts + relay wire format) ---------- */

function applyQueueUpdate(packets) {
  // Packets carry the full queue mirror; sort defensively (votes desc, added_at asc).
  const rows = Array.isArray(packets.queue) ? packets.queue : [];
  queue = rows
    .filter((r) => r && typeof r.id === 'string')
    .sort((a, b) => (b.votes || 0) - (a.votes || 0) || (a.added_at || 0) - (b.added_at || 0))
    .slice(0, QUEUE_MAX_ITEMS);
  maybeSnapshotHostQueue();
}

async function sendQueueAdd(videoId, title, artist, durationS, sender) {
  const cfg = await getSettings();
  if (!cfg.room) return;
  const msg = { type: 'queue_add', video_id: videoId };
  if (title) msg.title = String(title).slice(0, 200);
  if (artist) msg.artist = String(artist).slice(0, 200);
  if (Number.isFinite(durationS)) msg.duration_s = durationS;
  if (sender) msg.sender = String(sender).slice(0, 32);
  if (cfg.mode === 'host' && relayKey) {
    try {
      const res = await fetch(`${cfg.relayOrigin}/room/${encodeURIComponent(cfg.room)}/queue`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${relayKey}` },
        body: JSON.stringify({ video_id: videoId, title: msg.title || null, artist: msg.artist || null }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && Array.isArray(data.queue)) {
          applyQueueUpdate(data);
          emitStatus();
        }
        return;
      }
    } catch {}
  }
  const socket = cfg.mode === 'host' && hostWs ? hostWs : ws;
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(msg));
  }
}

async function sendQueueVote(id) {
  // Host mode has no listener socket (`ws`); the relay accepts queue_vote from
  // any socket in the room, so prefer the host socket there.
  const cfg = await getSettings();
  const socket = cfg.mode === 'host' && hostWs ? hostWs : ws;
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: 'queue_vote', id }));
  }
}

async function removeQueueItem(id) {
  const cfg = await getSettings();
  if (!cfg.room) return;
  // Optimistic local mirror update so the panel reacts immediately; the relay
  // echo (raw packet over the host socket) re-syncs authoritatively.
  const next = queue.filter((r) => r.id !== id);
  if (next.length !== queue.length) {
    queue = next;
    emitStatus();
    maybeSnapshotHostQueue();
  }
  if (hostWs && hostWs.readyState === WebSocket.OPEN) {
    hostWs.send(JSON.stringify({ type: 'queue_remove', id }));
    return;
  }
  if (relayKey) {
    fetch(`${cfg.relayOrigin}/rooms/${cfg.room}/queue-remove`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${relayKey}` },
      body: JSON.stringify({ id }),
    }).catch(() => {});
  }
}

/** Host: load a track on the music tab and make sure it actually starts.
 *  Dispatches load/rate/play, then verifies after HOST_TRACK_VERIFY_MS: if the
 *  SPA navigation didn't land on the video (or no snapshot came back), fall
 *  back to a hard navigation with YouTube Music's beforeunload handler
 *  neutralised — otherwise the track silently never loads and queue playback
 *  stalls. Idle publishes are held while loading so a mid-transition idle
 *  publish can't wipe the remaining queue on the relay. */
async function loadHostTrack(videoId) {
  // Hold idle publishes BEFORE the (potentially slow) tab setup: if the player
  // is idle right now, a hostTick publish in that window would wipe the queue.
  holdIdlePublishes(30_000);
  await ensureMusicTabs().catch(() => {});
  dispatchRemote({ actions: [{ type: 'load', videoId, play: true }, { type: 'rate', rate: 1 }, { type: 'play' }] });
  setTimeout(async () => {
    const snap = await requestSnapshot(600);
    if (!snap || snap.videoId !== videoId) {
      // SPA load failed — hard-navigate the tab with beforeunload cleared.
      const tabs = await findMusicTabs();
      if (tabs[0]) {
        if (ext.scripting && typeof ext.scripting.executeScript === 'function') {
          await ext.scripting.executeScript({
            target: { tabId: tabs[0].id },
            world: 'MAIN',
            func: () => { try { window.onbeforeunload = null; } catch {} },
          }).catch(() => {});
        }
        const u = new URL('/watch', 'https://music.youtube.com');
        u.searchParams.set('v', videoId);
        await ext.tabs.update(tabs[0].id, { url: u.toString() }).catch(() => {});
      }
    } else if (!snap.paused) {
      publishState();
    }
  }, HOST_TRACK_VERIFY_MS);
}

/** Host: plays a queue item locally — remove from queue, load, verify, publish. */
async function playQueueItem(id) {
  if (settings.mode !== 'host') throw new Error('Queue playback is host-only.');
  let item = queue.find((r) => r.id === id);
  if (!item) {
    // Local mirror may be stale (e.g. right after startup, before the first
    // relay broadcast landed): pull the authoritative packet once and retry.
    const cfg = await getSettings();
    try {
      const res = await fetchWithTimeout(stateJsonUrl(cfg.relayOrigin, cfg.room), {}, 6_000);
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && Array.isArray(data.queue)) {
          applyQueueUpdate(data);
          emitStatus();
        }
      }
    } catch { /* fall through to the not-found error below */ }
    item = queue.find((r) => r.id === id);
  }
  if (!item || !VIDEO_ID_RE.test(item.video_id)) throw new Error('That track is no longer in the queue.');
  await removeQueueItem(id);
  await loadHostTrack(item.video_id);
}

/** Host: auto-play the top queue track when the current one ends. */
async function maybeAutoPlayQueue() {
  const cfg = await getSettings();
  if (!cfg.autoPlayQueue || settings.mode !== 'host') return;
  if (autoPlayBusy) return;
  const s = lastSnapshot;
  if (!s || !s.videoId || s.ad) return;
  // Track ended. Two independent signals, either is sufficient:
  // 1. A fresh `ended` flag from content.js (set on 'ended', or when a
  //    radio-advance swap is detected in buildSnapshot). YTM radio can load
  //    the next video before our pause lands, so the near-end check below
  //    alone misses that case — the flag catches it. Fresh = within 10s.
  // 2. Fallback: a paused snapshot within ~2s of the end (content.js freezes
  //    the element on 'ended', so a finished track shows paused there).
  const endedFresh = Boolean(s.ended) && Number.isFinite(s.at) && Date.now() - s.at < 10_000;
  if (!endedFresh) {
    if (!Number.isFinite(s.duration) || s.duration <= 0) return;
    if (Math.abs(s.pos - s.duration) > 2.0) return;
    if (!s.paused) return;
  }
  // autoPlayBusy (checked above, set below synchronously) prevents a second
  // concurrent call from popping the same item twice.
  const top = queue[0];
  if (!top || !VIDEO_ID_RE.test(top.video_id)) return;
  autoPlayBusy = true;
  try {
    if (top.video_id === s.videoId) {
      await removeQueueItem(top.id);
      return;
    }
    await removeQueueItem(top.id);
    await loadHostTrack(top.video_id);
  } finally {
    setTimeout(() => { autoPlayBusy = false; }, 5_000);
  }
}

/** Host: bulk import up to 25 lines (URL / id / "Artist - Title"). */
async function bulkImportQueue(text) {
  const cfg = await getSettings();
  if (cfg.mode !== 'host') throw new Error('Bulk import is host-only.');
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, BULK_IMPORT_MAX_LINES);
  let added = 0;
  holdIdlePublishes(30_000);
  suppressHostQueueSnapshot = true;
  try {
    for (const line of lines) {
      if (queue.length + added >= QUEUE_MAX_ITEMS) break;
      const meta = await resolveTrackMeta(line);
      if (!meta) continue;
      await sendQueueAdd(meta.video_id, meta.title, meta.artist, null, 'Host');
      added += 1;
      holdIdlePublishes(30_000);
    }
  } finally {
    suppressHostQueueSnapshot = false;
    await snapshotHostQueue().catch(() => {});
    lastHostQueueSig = hostQueueSig();
  }
  return { added };
}

/* ---------- start / stop / configure (user actions ONLY write settings) ---------- */

/**
 * Start the sync engine. opts.skipEnsureTab === true suppresses the
 * ensureMusicTabs() call: v2.4 auto-handoff creates/navigates the target
 * music tab itself before calling startEngine, and that tab's URL may still
 * be pending during tabs.query — letting ensureMusicTabs() run concurrently
 * would open a second bare music.youtube.com tab for one handoff.
 */
async function startEngine(opts = {}) {
  const cfg = await getSettings();
  settings = cfg;
  epoch += 1;
  closeWs();
  closeHostWs();
  stopPolling();
  stopKeepalive();
  stopDirectoryTimer();
  stopListenerTick();
  stopWsPingTimer();

  if (cfg.mode === 'off' || !cfg.room) {
    status.running = false;
    status.mode = cfg.mode;
    emitStatus();
    return;
  }

  await ensureKeys();
  lastSnapshot = null;
  pendingSessionTrack = null; // v2.3: don't carry a debounce window across rooms
  handoffState = null; // v2.4: don't carry a finished handoff's cleanup into a new engine run
  status.running = true;
  status.mode = cfg.mode;
  status.error = null;
  roomStartedAt = Date.now();

  if (cfg.mode === 'host') {
    const result = await tryClaim(cfg.room, cfg.relayOrigin);
    if (result !== 'claimed') {
      status.running = false;
      emitStatus();
      return;
    }
    status.connected = true;
    status.transport = "http+ws";
    // Re-add any tracks from this room's saved snapshot that the relay no
    // longer holds (a quick Host→Off→Host toggle can wipe the live queue).
    // Pre-hold idle publishes when a snapshot exists so the publishState()
    // below can't wipe the live queue before restoreHostQueue diffs it; the
    // restore itself is fire-and-forget and keeps holding while re-adding.
    const savedQueues = await getSavedHostQueues();
    if (savedQueues[cfg.room]) holdIdlePublishes(30_000);
    restoreHostQueue().catch(() => {});
    // Make sure a YouTube Music tab exists and its content script is attached
    // (auto-opens one in the background if none is open). Fire-and-forget: the
    // first hostTick re-checks and repairs as well. Skipped when the caller
    // already resolved the music tab itself (v2.4 handoff).
    if (opts.skipEnsureTab !== true) ensureMusicTabs().catch(() => {});
    await publishState();
    connectHostWs();
    startKeepalive();
    hostTick().catch(() => {});
    hostTickLoop();
    startDirectoryTimer();
    directoryCheckin().catch(() => {});
  } else {
    // Listener mode needs a YouTube Music tab too: content.js in those tabs
    // applies the remote actions (load/play/seek/volume). Auto-open one if
    // none is open; listenerTick re-checks and repairs as well. Skipped when
    // the caller already created/navigated the tab itself (v2.4 handoff) —
    // its URL may still be pending during tabs.query, so ensureMusicTabs()
    // would not see it and would open a duplicate.
    if (opts.skipEnsureTab !== true) ensureMusicTabs().catch(() => {});
    connectWs();
    pollState().catch(() => {});
    startPolling();
    startListenerTick();
  }
  emitStatus();
}

let hostTickTimer = null;
function hostTickLoop() {
  stopHostTickLoop();
  const loop = async () => {
    if (settings.mode !== 'host' || !status.running) return;
    await hostTick().catch(() => {});
    hostTickTimer = setTimeout(loop, 2_000);
  };
  hostTickTimer = setTimeout(loop, 500);
}

function stopHostTickLoop() {
  if (hostTickTimer) { clearTimeout(hostTickTimer); hostTickTimer = null; }
}

async function configure(patch) {
  // Explicit user action: validate + persist each key, then restart the engine.
  const next = { ...(await getSettings()) };
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in DEFAULT_SETTINGS)) throw new Error(`Unknown setting: ${key}`);
    next[key] = normalizeSetting(key, value);
  }
  await ext.storage.local.set({ settings: next });
  settings = next;
  await startEngine();
  return getStatePayload();
}

async function stopEngine() {
  epoch += 1;
  handoffState = null; // v2.4: a stopped engine must not close tabs or message PWA tabs later
  closeWs();
  closeHostWs();
  stopPolling();
  stopKeepalive();
  stopDirectoryTimer();
  stopHostTickLoop();
  stopListenerTick();
  stopWsPingTimer();
  // v2.3: leaving a room clears the advertised playlist.
  setActivePlaylist('', '');
  settings = await getSettings();
  settings.mode = 'off';
  await ext.storage.local.set({ settings });
  status.running = false;
  status.connected = false;
  status.hostWsConnected = false;
  status.transport = null;
  status.musicTabMissing = false;
  emitStatus();
}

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
