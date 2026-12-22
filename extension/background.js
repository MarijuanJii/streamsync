/* StreamSync extension background service worker (MV3, ES module).
 * Mirrors plugin/stream-sync wire protocol: SHA-256 key derivation, room claim,
 * state publish, WS + polling fallback, three-tier drift correction, plus
 * queue / suggestions / reactions / directory / ducking / VOD setlist.
 *
 * OVERWRITE-BUG FIX: user config lives ONLY under storage.local "settings" and
 * is written exclusively by explicit user actions (configure / setSetting /
 * joinRoom). Timers, WS messages and telemetry updates NEVER write settings —
 * they only touch the in-memory `status` object and the separate "status" /
 * "roomStatuses" storage keys. */

/* Cross-browser extension API handle: Firefox exposes `browser` natively;
 * Chromium MV3 also exposes a promise-based `browser`, but fall back to
 * `chrome` so storage / tabs / runtime / action APIs behave identically. */
const ext = globalThis.browser ?? globalThis.chrome;

const DEFAULT_RELAY_ORIGIN = 'https://streamsync-relay.streamsync-app.workers.dev';
const PROTOCOL_VERSION = 1;
const ROOM_ID_RE = /^[a-z0-9_-]{3,32}$/;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const DRIFT_IGNORE_S = 1.5;
const DRIFT_HARD_SEEK_S = 4.0;
const DRIFT_SYNCED_S = 0.3;
const NUDGE_CAP_MS = 10_000;
const POLL_INTERVAL_MS = 3_000;
const WS_RETRY_MS = 15_000;
const KEEPALIVE_MS = 15_000;
const CLOCK_PING_INTERVAL_MS = 5 * 60_000;

/* Feature constants (mirror plugin/stream-sync/protocol.ts) */
const QUEUE_MAX_ITEMS = 100;
const BULK_IMPORT_MAX_LINES = 25;
const PLAYLIST_IMPORT_MAX = 100;
const PLAYLIST_FETCH_TIMEOUT_MS = 15_000;
const SUGGESTIONS_MAX = 25;
const SUGGEST_META_TIMEOUT_MS = 4_000;
const DIRECTORY_CHECKIN_INTERVAL_MS = 60_000;
const VOD_EVENTS_MAX = 500;
const QUEUE_PLAY_VERIFY_MS = 700;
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

/** Accepts a bare 11-char id or any common YouTube / YT Music URL shape. */
function extractVideoId(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text) return null;
  if (VIDEO_ID_RE.test(text)) return text;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '').replace(/^m\./, '');
  if (host === 'youtu.be') {
    const id = url.pathname.slice(1).split('/')[0];
    return VIDEO_ID_RE.test(id) ? id : null;
  }
  if (!/^(music\.)?youtube\.com$/.test(host)) return null;
  const v = url.searchParams.get('v');
  if (v && VIDEO_ID_RE.test(v)) return v;
  const pathMatch = url.pathname.match(/^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})/);
  if (pathMatch) return pathMatch[1];
  return null;
}

/** oEmbed metadata for a video id; returns { title, artist } or null. */
async function fetchOembedMeta(videoId) {
  try {
    const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`;
    const res = await fetchWithTimeout(url, { headers: { accept: 'application/json' } }, SUGGEST_META_TIMEOUT_MS);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || typeof data.title !== 'string') return null;
    let artist = typeof data.author_name === 'string' ? data.author_name : '';
    artist = artist.replace(/\s*-\s*Topic$/, '').trim();
    return { title: data.title.slice(0, 200), artist: artist.slice(0, 200) || null };
  } catch {
    return null;
  }
}

/** Scrapes the first videoRenderer id from a YouTube search results page. */
async function searchYouTubeVideo(query) {
  try {
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    const res = await fetchWithTimeout(url, { headers: { accept: 'text/html' } }, SUGGEST_META_TIMEOUT_MS);
    if (!res.ok) return null;
    const html = await res.text();
    const match = html.match(/"videoRenderer":\{"videoId":"([\w-]{11})"/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

/** Resolves free text (URL, id, or "Artist - Title") to { video_id, title, artist }. */
async function resolveTrackMeta(query) {
  const text = String(query || '').trim();
  if (!text) return null;
  const direct = extractVideoId(text);
  if (direct) {
    const meta = await fetchOembedMeta(direct);
    return { video_id: direct, title: meta ? meta.title : null, artist: meta ? meta.artist : null };
  }
  // "Artist - Title" hint: search with the full line first, then the title half.
  let found = await searchYouTubeVideo(text);
  if (!found) {
    const dash = text.indexOf(' - ');
    if (dash > 0) found = await searchYouTubeVideo(text.slice(dash + 3).trim());
  }
  if (!found) return null;
  const meta = await fetchOembedMeta(found);
  return { video_id: found, title: meta ? meta.title : text.slice(0, 200), artist: meta ? meta.artist : null };
}

/* ---------- settings (user config — written ONLY by explicit user actions) ---------- */

const DEFAULT_SETTINGS = {
  mode: 'off', // off | host | listener
  room: '',
  masterSecret: '',
  relayOrigin: DEFAULT_RELAY_ORIGIN,
  saveRelay: false, // persist custom relay origins across browser restarts
  directoryRelay: '', // optional separate directory relay ('' = use relayOrigin)
  streamMode: false,
  // host settings
  listed: false,
  tag: 'variety',
  discordUrl: '',
  streamUrl: '',
  webhookUrl: '',
  accentColor: '',
  allowSuggestions: true,
  allowQueue: true,
  allowSpicyEmotes: false,
  maxQueueDurationS: 0,
  autoPlayQueue: false,
  syncHostVolume: false, // publish host_volume
  duckLevel: 0.2,
  duckShortcut: 'CommandOrControl+Shift+D',
  recordVod: false,
  hintsMode: 'on', // on | hover | off
  // listener settings
  followHostVolume: false,
};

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
      return Boolean(value);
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

async function getSettings() {
  const stored = await ext.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(stored.settings || {}) };
}

async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await ext.storage.local.set({ settings: next });
  return next;
}

/* ---------- saved rooms (friends list) ---------- */

async function getSavedRooms() {
  const stored = await ext.storage.local.get('savedRooms');
  return Array.isArray(stored.savedRooms) ? stored.savedRooms : [];
}

async function setSavedRooms(rooms) {
  await ext.storage.local.set({ savedRooms: rooms });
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
let directoryTimer = null;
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

// listener state
let lastPacket = null;
let clockOffsetMs = 0;
let clockSynced = false;
let manualPause = false;
let lastLoadVideoId = null; // beginLoadAttempt guard (5s window)
let lastLoadAt = 0;
let lastPlayRetryVideoId = null; // autoplay catch-up play guard (3s window per videoId)
let lastPlayRetryAt = 0;

// feature state (queue mirror, suggestions, VOD setlist)
let queue = []; // sorted votes desc, added_at asc — mirrored from packets
let suggestions = []; // host-local: { id, video_id, title, sender, received_at }
let vodEvents = [];
let lastVodKey = null;
let vodRecordStartedAt = 0;
let lastReactAt = 0;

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

const roomStatuses = new Map(); // room -> { status, title, artist, checkedAt }
// Mirror of the persisted "savedRooms" list. The state payload is built from
// this cache (not from storage on every call) so saved rooms survive service
// worker restarts and show up in the Friends tab immediately after saving —
// even before the async status refresh resolves.
let savedRoomsCache = [];

function emitStatus() {
  ext.storage.local.set({ status: { ...status, updatedAt: Date.now() } }).catch(() => {});
}

/* ---------- drift correction (mirrors backend.ts correctDrift) ---------- */

function localPosNow(now) {
  if (!lastSnapshot) return null;
  const s = lastSnapshot;
  if (s.paused || !Number.isFinite(s.pos)) return Number.isFinite(s.pos) ? s.pos : null;
  const elapsed = Number.isFinite(s.at) ? Math.max(0, now - s.at) : 0;
  return s.pos + (elapsed / 1000) * (Number.isFinite(s.rate) && s.rate > 0 ? s.rate : 1);
}

function targetPosFor(packet, now) {
  const offsetSec = settings.streamMode ? -2.5 : 0;
  const ageS = clockSynced ? (now + clockOffsetMs - packet.server_stamp) / 1000 : 0;
  return Math.max(0, packet.pos + ageS + offsetSec);
}

function resetNudge() {
  nudgeStartedAt = null;
  currentRate = 1;
}

function correctDrift(drift, target) {
  const actions = [];
  const abs = Math.abs(drift);

  if (nudgeStartedAt !== null && abs <= DRIFT_SYNCED_S) {
    currentRate = 1;
    nudgeStartedAt = null;
    actions.push({ type: 'rate', rate: 1 });
    return actions;
  }
  if (abs < DRIFT_IGNORE_S && nudgeStartedAt === null) return actions;

  if (abs > DRIFT_HARD_SEEK_S) {
    currentRate = 1;
    nudgeStartedAt = null;
    actions.push({ type: 'seek', seconds: Math.max(0, target) });
    return actions;
  }

  const wanted = drift > 0 ? 1.05 : 0.95;
  if (nudgeStartedAt === null) nudgeStartedAt = Date.now();
  // After the cap expires without syncing, hard seek instead of nudging forever.
  if (Date.now() - nudgeStartedAt > NUDGE_CAP_MS) {
    currentRate = 1;
    nudgeStartedAt = null;
    actions.push({ type: 'seek', seconds: Math.max(0, target) });
    return actions;
  }
  if (wanted !== currentRate) {
    currentRate = wanted;
    actions.push({ type: 'rate', rate: wanted });
  }
  return actions;
}

function computeDriftActions(packet, now) {
  const localPos = localPosNow(now);
  if (localPos === null) return [];
  const target = targetPosFor(packet, now);
  const drift = target - localPos;
  status.driftS = drift;
  return correctDrift(drift, target);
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
  return body;
}

async function publishState() {
  if (!settings.room || !relayKey) return;
  try {
    const res = await fetchWithTimeout(
      `${settings.relayOrigin}/rooms/${settings.room}/state`,
      {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${relayKey}` },
        body: JSON.stringify(hostStateBody()),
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

/* ---------- ducking + host volume (mirrors backend.ts) ---------- */

function effectiveHostVolume() {
  return clamp01(hostBaseVolume * (ducking ? settings.duckLevel : 1));
}

let duckPublishTimer = null;
function scheduleDuckPublish() {
  if (!settings.syncHostVolume) return;
  if (duckPublishTimer) clearTimeout(duckPublishTimer);
  duckPublishTimer = setTimeout(() => {
    duckPublishTimer = null;
    publishState();
  }, 300);
}

async function toggleDuck() {
  if (settings.mode !== 'host') return;
  ducking = !ducking;
  status.ducking = ducking;
  emitStatus();
  // Duck the host's own player locally (ramped in content.js).
  dispatchRemote({ actions: [{ type: 'duck', ducking, level: settings.duckLevel }] });
  // Host socket broadcasts the state to listeners immediately.
  sendHostWs({ type: 'duck', ducking, duck_level: settings.duckLevel });
  scheduleDuckPublish();
}

/* ---------- queue (mirrors backend.ts + relay wire format) ---------- */

function applyQueueUpdate(packets) {
  // Packets carry the full queue mirror; sort defensively (votes desc, added_at asc).
  const rows = Array.isArray(packets.queue) ? packets.queue : [];
  queue = rows
    .filter((r) => r && typeof r.id === 'string')
    .sort((a, b) => (b.votes || 0) - (a.votes || 0) || (a.added_at || 0) - (b.added_at || 0))
    .slice(0, QUEUE_MAX_ITEMS);
}

async function sendQueueAdd(videoId, title, artist, durationS, sender) {
  const cfg = await getSettings();
  if (!cfg.room) return;
  const msg = { type: 'queue_add', video_id: videoId };
  if (title) msg.title = String(title).slice(0, 200);
  if (artist) msg.artist = String(artist).slice(0, 200);
  if (Number.isFinite(durationS)) msg.duration_s = durationS;
  if (sender) msg.sender = String(sender).slice(0, 32);
  const socket = cfg.mode === 'host' && hostWs ? hostWs : ws;
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(msg));
  } else if (cfg.mode === 'host' && relayKey) {
    // Host fallback: HTTP queue-add (singular path per relay).
    fetch(`${cfg.relayOrigin}/rooms/${cfg.room}/queue`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${relayKey}` },
      body: JSON.stringify({ video_id: videoId, title: msg.title || null, artist: msg.artist || null }),
    }).catch(() => {});
  }
}

async function sendQueueVote(id) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'queue_vote', id }));
  }
}

async function removeQueueItem(id) {
  const cfg = await getSettings();
  if (!cfg.room) return;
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

/** Host: plays a queue item locally — remove from queue, load, verify, publish. */
async function playQueueItem(id) {
  if (settings.mode !== 'host') return;
  const item = queue.find((r) => r.id === id);
  if (!item || !VIDEO_ID_RE.test(item.video_id)) return;
  await removeQueueItem(id);
  dispatchRemote({ actions: [{ type: 'load', videoId: item.video_id }, { type: 'rate', rate: 1 }, { type: 'play' }] });
  setTimeout(async () => {
    const snap = await requestSnapshot(600);
    if (snap && snap.videoId === item.video_id && !snap.paused) publishState();
  }, QUEUE_PLAY_VERIFY_MS);
}

/** Host: auto-play the top queue track when the current one ends. */
async function maybeAutoPlayQueue() {
  const cfg = await getSettings();
  if (!cfg.autoPlayQueue || settings.mode !== 'host') return;
  if (autoPlayBusy) return;
  const s = lastSnapshot;
  if (!s || !s.videoId || s.ad) return;
  if (!Number.isFinite(s.duration) || s.duration <= 0) return;
  // Track ended: paused at (or within ~1.5s of) the end.
  if (!s.paused || Math.abs(s.pos - s.duration) > 1.5) return;
  const top = queue[0];
  if (!top || !VIDEO_ID_RE.test(top.video_id)) return;
  autoPlayBusy = true;
  try {
    if (top.video_id === s.videoId) {
      await removeQueueItem(top.id);
      return;
    }
    await removeQueueItem(top.id);
    dispatchRemote({ actions: [{ type: 'load', videoId: top.video_id }, { type: 'rate', rate: 1 }, { type: 'play' }] });
    setTimeout(async () => {
      const snap = await requestSnapshot(600);
      if (snap && snap.videoId === top.video_id && !snap.paused) publishState();
    }, QUEUE_PLAY_VERIFY_MS);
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
  for (const line of lines) {
    if (queue.length + added >= QUEUE_MAX_ITEMS) break;
    const meta = await resolveTrackMeta(line);
    if (!meta) continue;
    await sendQueueAdd(meta.video_id, meta.title, meta.artist, null, 'Host');
    added += 1;
  }
  return { added };
}

/* ---------- playlist import (host: parse a public YouTube / YT Music playlist) ---------- */

/**
 * Parses the playlist id from a YouTube / YT Music playlist URL. Accepts
 * music.youtube.com/playlist?list=…, youtube.com/playlist?list=… and
 * watch?v=…&list=… shapes. Personalized mixes / radio lists (RD…) are
 * rejected — only public or unlisted playlists can be imported.
 */
function extractPlaylistId(raw) {
  if (typeof raw !== 'string') throw new Error('Paste a YouTube playlist link.');
  const text = raw.trim();
  if (!text) throw new Error('Paste a YouTube playlist link.');
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error('That does not look like a playlist link.');
  }
  const host = url.hostname.replace(/^www\./, '').replace(/^m\./, '');
  if (!/^(music\.)?youtube\.com$/.test(host)) {
    throw new Error('Only YouTube and YouTube Music playlist links are supported.');
  }
  const list = url.searchParams.get('list');
  if (!list) {
    throw new Error('That link has no playlist — use a URL with ?list=… (a public or unlisted playlist).');
  }
  if (/^RD/.test(list)) {
    throw new Error('Personalized mixes and radio playlists (RD…) cannot be imported — only public or unlisted playlists (PL… / OLAK…) are supported.');
  }
  return list;
}

/** Brace-balanced extraction of a JSON object that starts at the first `{` after `marker`. */
function extractBracedJson(html, marker) {
  const idx = html.indexOf(marker);
  if (idx < 0) return null;
  const start = html.indexOf('{', idx + marker.length);
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < html.length; i += 1) {
    const ch = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return html.slice(start, i + 1);
    }
  }
  return null;
}

/** Recursively collects playlistVideoRenderer / playlistPanelVideoRenderer entries. */
function collectPlaylistTracks(node, out, seen) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectPlaylistTracks(item, out, seen);
    return;
  }
  const r = node.playlistVideoRenderer || node.playlistPanelVideoRenderer;
  if (r && typeof r.videoId === 'string' && VIDEO_ID_RE.test(r.videoId) && !seen.has(r.videoId)) {
    seen.add(r.videoId);
    const titleRuns = r.title && Array.isArray(r.title.runs) ? r.title.runs : null;
    const title = (titleRuns && titleRuns[0] && typeof titleRuns[0].text === 'string' && titleRuns[0].text)
      || (r.title && typeof r.title.simpleText === 'string' ? r.title.simpleText : '');
    const byline = r.shortBylineText || r.longBylineText || r.ownerText;
    let artist = '';
    if (byline && Array.isArray(byline.runs) && byline.runs[0] && typeof byline.runs[0].text === 'string') {
      artist = byline.runs[0].text;
    }
    out.push({ videoId: r.videoId, title: String(title).slice(0, 200), artist: artist.slice(0, 200) });
  }
  for (const key of Object.keys(node)) collectPlaylistTracks(node[key], out, seen);
}

/** Fetches a playlist page and returns up to PLAYLIST_IMPORT_MAX { videoId, title, artist }. */
async function fetchPlaylistTracks(listId) {
  const url = `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`;
  let html;
  try {
    const res = await fetchWithTimeout(url, { headers: { accept: 'text/html' } }, PLAYLIST_FETCH_TIMEOUT_MS);
    if (!res.ok) throw new Error(`YouTube responded with HTTP ${res.status}.`);
    html = await res.text();
  } catch (err) {
    throw new Error(`Could not fetch the playlist page (${err.message || err}).`);
  }
  const raw = extractBracedJson(html, 'var ytInitialData =') || extractBracedJson(html, 'window["ytInitialData"] =');
  if (!raw) {
    throw new Error('No playlist data found on that page — check that the link is a public or unlisted playlist.');
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('Could not parse the playlist page data.');
  }
  const out = [];
  collectPlaylistTracks(data, out, new Set());
  return out.slice(0, PLAYLIST_IMPORT_MAX);
}

/**
 * Host: imports a public YouTube / YT Music playlist into the room queue.
 * Optionally clears the queue first, then starts the first track when the
 * player is idle or paused (continuation between tracks stays governed by
 * the "Auto-play top track" setting).
 */
async function importPlaylistUrl(raw, replace) {
  const cfg = await getSettings();
  if (cfg.mode !== 'host') throw new Error('Playlist import is host-only.');
  if (!cfg.room) throw new Error('Join a room first.');
  const listId = extractPlaylistId(raw);
  const tracks = await fetchPlaylistTracks(listId);
  if (!tracks.length) throw new Error('That playlist has no playable videos.');

  let cleared = 0;
  if (replace) {
    // The relay has no clear endpoint — remove items one-by-one from a copy
    // of the local mirror while removals stream out.
    for (const item of [...queue]) {
      await removeQueueItem(item.id);
      cleared += 1;
    }
  }

  const headroom = Math.max(0, QUEUE_MAX_ITEMS - (replace ? 0 : queue.length));
  const limit = Math.min(tracks.length, PLAYLIST_IMPORT_MAX, headroom);
  if (!limit) throw new Error('The queue is full — clear it or remove some tracks first.');

  // Start the first track now when nothing is playing; the rest go to the queue.
  const s = lastSnapshot;
  const idle = !s || !s.videoId || s.paused || Boolean(s.ad);
  let added = 0;
  for (const track of idle ? tracks.slice(1) : tracks) {
    if (added >= limit - (idle ? 1 : 0)) break;
    await sendQueueAdd(track.videoId, track.title, track.artist, null, 'Host');
    added += 1;
  }

  let started = false;
  if (idle) {
    const first = tracks[0];
    dispatchRemote({ actions: [{ type: 'load', videoId: first.videoId }, { type: 'rate', rate: 1 }, { type: 'play' }] });
    setTimeout(async () => {
      const snap = await requestSnapshot(600);
      if (snap && snap.videoId === first.videoId && !snap.paused) publishState();
    }, QUEUE_PLAY_VERIFY_MS);
    started = true;
  }
  return { added, cleared, started, total: tracks.length };
}

/* ---------- suggestions (host-local resolution, relay forwards to host socket) ---------- */

function resolveSuggestion(id) {
  if (settings.mode !== 'host') return false;
  const idx = suggestions.findIndex((s) => s.id === id);
  if (idx < 0) return false;
  const [item] = suggestions.splice(idx, 1);
  dispatchRemote({ actions: [{ type: 'load', videoId: item.video_id }, { type: 'rate', rate: 1 }, { type: 'play' }] });
  setTimeout(() => publishState(), QUEUE_PLAY_VERIFY_MS);
  emitStatus();
  return true;
}

function dismissSuggestion(id) {
  const idx = suggestions.findIndex((s) => s.id === id);
  if (idx < 0) return false;
  suggestions.splice(idx, 1);
  emitStatus();
  return true;
}

/** Listener: suggests a track over the room WS. */
async function suggestTrack(query) {
  const cfg = await getSettings();
  if (cfg.mode !== 'listener') throw new Error('Suggestions are listener-only.');
  if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error('Not connected to the room.');
  const text = String(query || '').trim();
  if (!text) throw new Error('Enter a YouTube link, video id, or "Artist - Title".');
  const meta = await resolveTrackMeta(text);
  if (!meta) throw new Error('Could not resolve that track.');
  ws.send(JSON.stringify({ type: 'suggest', video_id: meta.video_id, title: meta.title || undefined }));
  return { video_id: meta.video_id, title: meta.title };
}

/* ---------- reactions ---------- */

function isValidReaction(emoji) {
  return typeof emoji === 'string' && ALL_REACTIONS.has(emoji);
}

async function sendReaction(emoji) {
  if (!isValidReaction(emoji)) throw new Error('Unknown reaction.');
  const now = Date.now();
  if (now - lastReactAt < REACTION_MIN_INTERVAL_MS) return { ok: false, throttled: true };
  lastReactAt = now;
  const cfg = await getSettings();
  const socket = cfg.mode === 'host' && hostWs ? hostWs : ws;
  if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error('Not connected.');
  // Desktop-exclusive emotes are host-socket-only on the relay.
  if (DESKTOP_REACTIONS.includes(emoji) && cfg.mode !== 'host') {
    throw new Error('That reaction is host-only.');
  }
  if (SPICY_REACTIONS.includes(emoji) && !cfg.allowSpicyEmotes) {
    throw new Error('The host has spicy reactions off.');
  }
  socket.send(JSON.stringify({ type: 'react', emoji }));
  return { ok: true };
}

/* ---------- VOD setlist recorder (mirrors backend.ts recordVodTransition) ---------- */

function recordVodTransition() {
  if (!settings.recordVod || settings.mode !== 'host') return;
  const s = lastSnapshot;
  if (!s) return;
  const vodStatus = !s.videoId ? 'idle' : s.ad ? 'ad_break' : s.paused ? 'paused' : 'live';
  const key = `${s.videoId || ''}|${vodStatus}`;
  if (key === lastVodKey) return;
  lastVodKey = key;
  if (vodRecordStartedAt === 0 && vodStatus !== 'idle') vodRecordStartedAt = Date.now();
  if (vodStatus === 'live' && s.videoId) {
    vodEvents.push({
      video_id: s.videoId,
      artist: s.artist || null,
      title: s.title || null,
      at_ms: Math.max(0, Math.round((s.pos || 0) * 1000)),
      recorded_at: Date.now(),
    });
    if (vodEvents.length > VOD_EVENTS_MAX) vodEvents.splice(0, vodEvents.length - VOD_EVENTS_MAX);
  }
}

function formatChapterTimestamp(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(h > 0 ? 2 : 2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${String(h).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
}

function buildVodChapters() {
  const lines = [];
  let lastKey = null;
  for (const ev of vodEvents) {
    if (!ev.video_id) continue;
    const key = `${ev.video_id}|${ev.artist || ''}|${ev.title || ''}`;
    if (key === lastKey) continue;
    lastKey = key;
    const label = [ev.artist, ev.title].filter(Boolean).join(' - ') || ev.video_id;
    lines.push(`${formatChapterTimestamp(ev.at_ms / 1000)} ${label}`);
  }
  return lines.join('\n');
}

function exportVodSetlist() {
  const cfg = settings.room || 'room';
  const payload = {
    v: 1,
    room: cfg,
    recorded_at: new Date().toISOString(),
    events: vodEvents,
    chapters: buildVodChapters(),
  };
  return JSON.stringify(payload, null, 2);
}

function clearVodSetlist() {
  vodEvents = [];
  lastVodKey = null;
  vodRecordStartedAt = 0;
}

/* ---------- public directory check-in (custom relays only) ---------- */

async function directoryCheckin() {
  const cfg = await getSettings();
  if (cfg.mode !== 'host' || !cfg.listed) return;
  // On the default community relay, listing happens via POST /state (listed+tag);
  // external check-in is only for self-hosted relays with a separate directory.
  const directoryOrigin = (cfg.directoryRelay || '').trim() || cfg.relayOrigin;
  if (!directoryOrigin || directoryOrigin === DEFAULT_RELAY_ORIGIN) return;
  if (!cfg.tag || !DIRECTORY_TAGS.includes(cfg.tag)) return;
  const s = lastSnapshot;
  const body = {
    room: cfg.room,
    tag: cfg.tag,
    relay_url: cfg.relayOrigin,
    started_at: roomStartedAt || Date.now(),
    status: s && s.videoId ? (s.ad ? 'ad_break' : s.paused ? 'paused' : 'live') : 'idle',
    now_playing: s && s.title ? `${s.artist ? `${s.artist} — ` : ''}${s.title}`.slice(0, 200) : null,
  };
  try {
    await fetchWithTimeout(
      `${directoryOrigin}/directory/checkin`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${directoryKey}` },
        body: JSON.stringify(body),
      },
      8_000,
    );
  } catch {
    // Directory check-in failures are non-fatal.
  }
}

function startDirectoryTimer() {
  stopDirectoryTimer();
  directoryTimer = setInterval(() => { directoryCheckin().catch(() => {}); }, DIRECTORY_CHECKIN_INTERVAL_MS);
}

function stopDirectoryTimer() {
  if (directoryTimer) { clearInterval(directoryTimer); directoryTimer = null; }
}

/* ---------- WebSocket transport (mirrors backend.ts) ---------- */

function handlePacket(parsed) {
  const packet = parsed.packet || parsed;
  if (!packet || typeof packet !== 'object') return;
  lastPacket = packet;
  status.packet = packet;
  applyQueueUpdate(packet);
  dispatchFollowVolume(packet);
  emitStatus();
}

// Listener volume-follow: mirrors renderer.ts applyFollowVolume. The relay
// packet carries the host's (already duck-scaled) volume; content.js ramps
// local playback under that ceiling. Epsilon-guarded so we never spam.
let lastFollowDispatch = null; // number | null
function dispatchFollowVolume(packet) {
  if (settings.mode !== 'listener') return;
  const hv = Number(packet.host_volume);
  const desired =
    settings.followHostVolume && Number.isFinite(hv) ? Math.min(1, Math.max(0, hv)) : null;
  if (
    lastFollowDispatch !== null &&
    desired !== null &&
    Math.abs(lastFollowDispatch - desired) < 0.005
  ) {
    return;
  }
  if (lastFollowDispatch === desired) return;
  lastFollowDispatch = desired;
  dispatchRemote({ actions: [{ type: 'volumeFollow', value: desired }] });
}

function connectWs() {
  const cfg = settings;
  if (!cfg.room) return;
  closeWs();
  epoch += 1;
  const myEpoch = epoch;
  let sock;
  try {
    sock = new WebSocket(roomWsUrl(cfg.relayOrigin, cfg.room));
  } catch {
    scheduleWsRetry(myEpoch);
    return;
  }
  ws = sock;

  sock.onopen = () => {
    if (myEpoch !== epoch) return;
    status.connected = true;
    status.transport = 'ws';
    status.error = null;
    clockSynced = false;
    emitStatus();
    // Clock-offset sync on join, then every 5 minutes (RTT ping/pong).
    sendWsPing();
    startWsPingTimer();
    // Listener sockets can also carry queue votes / adds / reactions.
  };

  sock.onmessage = (event) => {
    if (myEpoch !== epoch) return;
    let parsed;
    try {
      parsed = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object') return;
    // Relay broadcasts raw RoomStatePacket objects (with `v` / `status` / `video_id` and no `type`).
    if (
      parsed.type === 'state' ||
      parsed.type === 'packet' ||
      typeof parsed.video_id === 'string' ||
      typeof parsed.status === 'string' ||
      typeof parsed.seq === 'number'
    ) {
      handlePacket(parsed);
      return;
    }
    if (typeof parsed.type !== 'string') return;
    if (parsed.type === 'pong') {
      const rtt = Date.now() - (parsed.t0 || Date.now());
      clockOffsetMs = (parsed.server_stamp || Date.now()) - (Date.now() - rtt / 2);
      clockSynced = true;
      return;
    }
    if (parsed.type === 'reaction') {
      // Forward emoji reactions to the YouTube tab so content.js floats them.
      if (typeof parsed.emoji === 'string' && isValidReaction(parsed.emoji)) {
        dispatchToContentTabs({ type: 'streamsync:react', emoji: parsed.emoji, sender: parsed.sender || null });
      }
      return;
    }
    // Any other frame may carry a state/queue packet (relay broadcasts full packets).
    if (parsed.packet || Array.isArray(parsed.queue)) handlePacket(parsed);
  };

  sock.onclose = () => {
    if (myEpoch !== epoch) return;
    status.connected = false;
    scheduleWsRetry(myEpoch);
  };

  sock.onerror = () => {
    if (myEpoch !== epoch) return;
    // onclose follows; nothing to do here.
  };
}

function scheduleWsRetry(myEpoch) {
  if (myEpoch !== epoch) return;
  setTimeout(() => {
    if (myEpoch === epoch && settings.mode !== 'off') connectWs();
  }, WS_RETRY_MS);
}

function closeWs() {
  const sock = ws;
  ws = null;
  if (sock) {
    sock.onopen = sock.onmessage = sock.onclose = sock.onerror = null;
    try { sock.close(); } catch { /* ignore */ }
  }
}

/* ---------- host socket (hello with relay key → receives suggestions + duck state) ---------- */

function connectHostWs() {
  const cfg = settings;
  if (cfg.mode !== 'host' || !cfg.room || !relayKey) return;
  closeHostWs();
  let sock;
  try {
    sock = new WebSocket(roomWsUrl(cfg.relayOrigin, cfg.room));
  } catch {
    return;
  }
  hostWs = sock;

  sock.onopen = () => {
    if (hostWs !== sock) return;
    try {
      sock.send(JSON.stringify({ type: 'hello', role: 'host', key: relayKey }));
    } catch { /* ignore */ }
    status.hostWsConnected = true;
    emitStatus();
  };

  sock.onmessage = (event) => {
    if (hostWs !== sock) return;
    let parsed;
    try {
      parsed = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!parsed || typeof parsed.type !== 'string') return;
    if (parsed.type === 'hello_ok') {
      status.listeners = Number(parsed.listeners) || 0;
      emitStatus();
      return;
    }
    if (parsed.type === 'suggestion') {
      if (!settings.allowSuggestions) return;
      const id = typeof parsed.id === 'string' ? parsed.id : String(Date.now());
      suggestions.push({
        id,
        video_id: String(parsed.video_id || ''),
        title: parsed.title ? String(parsed.title).slice(0, 200) : null,
        sender: parsed.sender ? String(parsed.sender).slice(0, 32) : null,
        received_at: Date.now(),
      });
      if (suggestions.length > SUGGESTIONS_MAX) suggestions.shift();
      emitStatus();
      return;
    }
    if (parsed.type === 'reaction') {
      // Host also sees reactions; forward to content tab for the floating bar.
      if (typeof parsed.emoji === 'string' && isValidReaction(parsed.emoji)) {
        dispatchToContentTabs({ type: 'streamsync:react', emoji: parsed.emoji, sender: parsed.sender || null });
      }
      return;
    }
    if (parsed.type === 'state' || parsed.packet || Array.isArray(parsed.queue)) {
      handlePacket(parsed);
      // Keep the published state fresh (listeners field, queue mirror).
      if (parsed.type === 'state') publishState();
    }
  };

  sock.onclose = () => {
    if (hostWs !== sock) return;
    hostWs = null;
    status.hostWsConnected = false;
    emitStatus();
    // Re-handshake after a delay so the relay can recover.
    setTimeout(() => {
      if (settings.mode === 'host' && !hostWs) connectHostWs();
    }, WS_RETRY_MS);
  };

  sock.onerror = () => { /* onclose follows */ };
}

function closeHostWs() {
  const sock = hostWs;
  hostWs = null;
  if (sock) {
    sock.onopen = sock.onmessage = sock.onclose = sock.onerror = null;
    try { sock.close(); } catch { /* ignore */ }
  }
}

function sendHostWs(msg) {
  if (hostWs && hostWs.readyState === WebSocket.OPEN) {
    try { hostWs.send(JSON.stringify(msg)); } catch { /* ignore */ }
  }
}

/* ---------- content-tab plumbing ---------- */

async function findMusicTabs() {
  const tabs = await ext.tabs.query({ url: ['*://music.youtube.com/*', '*://www.youtube.com/*'] });
  return tabs.filter((t) => typeof t.id === 'number');
}

function dispatchRemote(msg) {
  // Fire-and-forget to every YouTube tab; content.js applies actions.
  const payload = { type: 'streamsync:remote', ...msg };
  findMusicTabs().then((tabs) => {
    for (const tab of tabs) {
      ext.tabs.sendMessage(tab.id, payload).catch(() => {});
    }
  });
}

function dispatchToContentTabs(msg) {
  findMusicTabs().then((tabs) => {
    for (const tab of tabs) {
      ext.tabs.sendMessage(tab.id, msg).catch(() => {});
    }
  });
}

/* ---------- content-script re-injection (repairs tabs after an extension reload) ---------- */

// After the extension is reloaded/updated, content.js instances in already-open
// YouTube tabs are detached from this service worker: their runtime messages
// fail and snapshots resolve null forever. Re-injecting content.js restores the
// bridge. Guarded so it only runs when ext.scripting exists (Firefox MV3 has
// it too, but stay defensive) and at most once per tab per session.
const injectedTabIds = new Set();

async function ensureContentScript(tabId) {
  if (!ext.scripting || typeof ext.scripting.executeScript !== 'function') return false;
  if (injectedTabIds.has(tabId)) return false;
  injectedTabIds.add(tabId); // one attempt per tab per session, success or fail
  try {
    await ext.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    return true;
  } catch {
    return false; // tab closed or URL not injectable — nothing to repair
  }
}

const MUSIC_TAB_URL = 'https://music.youtube.com';

/**
 * Make sure there is a YouTube Music tab for playback in either mode:
 * - no YouTube tab open at all → open YouTube Music in a background tab;
 *   if that is blocked, flag status.musicTabMissing so the panel can offer a
 *   manual "Open YouTube Music" button.
 * - tabs exist but may carry a detached content script → re-inject (once each).
 * Host mode reads playback from the tab; listener mode dispatches remote
 * actions (load/play/seek/volume) to it — both need one.
 */
async function ensureMusicTabs() {
  const tabs = await findMusicTabs();
  if (tabs.length === 0) {
    try {
      await ext.tabs.create({ url: MUSIC_TAB_URL, active: false });
      status.musicTabMissing = false;
    } catch {
      status.musicTabMissing = true; // panel shows the manual open button
    }
    emitStatus();
    return;
  }
  if (status.musicTabMissing) {
    status.musicTabMissing = false;
    emitStatus();
  }
  for (const tab of tabs) await ensureContentScript(tab.id);
}

/** Open YouTube Music in a background tab (panel button / manual repair). */
async function openMusicTab() {
  try {
    await ext.tabs.create({ url: MUSIC_TAB_URL, active: false });
    status.musicTabMissing = false;
    emitStatus();
    return { ok: true };
  } catch (err) {
    return { error: String(err.message || err) };
  }
}

/**
 * Bring the YouTube Music tab to the front so the user can press Play once
 * there — a single local interaction lifts the browser's autoplay block that
 * content.js reports via snapshot.autoplayBlocked.
 */
async function focusMusicTab() {
  const tabs = await findMusicTabs();
  if (!tabs.length) return { error: 'No YouTube Music tab is open.' };
  // Prefer the already-active tab; fall back to the first match.
  const tab = tabs.find((t) => t.active) || tabs[0];
  try {
    await ext.tabs.update(tab.id, { active: true });
    if (typeof tab.windowId === 'number' && ext.windows && typeof ext.windows.update === 'function') {
      await ext.windows.update(tab.windowId, { focused: true });
    }
  } catch (err) {
    return { error: String(err.message || err) };
  }
  return { ok: true };
}

let snapshotResolve = null;
let snapshotTimer = null;

function requestSnapshot(timeoutMs) {
  return new Promise((resolve) => {
    if (snapshotResolve) {
      clearTimeout(snapshotTimer);
      snapshotResolve(null);
    }
    snapshotResolve = resolve;
    snapshotTimer = setTimeout(() => {
      snapshotTimer = null;
      snapshotResolve = null;
      resolve(null);
    }, timeoutMs || 1_500);
    dispatchRemote({ type: 'streamsync:snapshotRequest' });
  });
}

/* ---------- listener tick (mirrors backend.ts listenerTick) ---------- */

let tickTimer = null;
let tickInFlight = false;

function beginLoadAttempt(videoId) {
  const now = Date.now();
  if (lastLoadVideoId === videoId && now - lastLoadAt < 5_000) return false;
  lastLoadVideoId = videoId;
  lastLoadAt = now;
  return true;
}

/** Throttles autoplay catch-up play retries to once per 3s per videoId. */
function beginPlayRetry(videoId) {
  const now = Date.now();
  if (lastPlayRetryVideoId === videoId && now - lastPlayRetryAt < 3_000) return false;
  lastPlayRetryVideoId = videoId;
  lastPlayRetryAt = now;
  return true;
}

async function listenerTick() {
  if (settings.mode !== 'listener' || !status.running || tickInFlight) return;
  tickInFlight = true;
  try {
    const snap = await requestSnapshot(450);
    if (snap) {
      lastSnapshot = snap;
      if (status.musicTabMissing) {
        status.musicTabMissing = false;
        emitStatus();
      }
    } else {
      // No content script answered. Same repair path as hostTick: the tab's
      // content.js may have detached (e.g. after an extension reload →
      // re-inject it), or no YouTube tab is open at all (→ let the panel
      // offer to open one). Without this, dispatchRemote() below silently
      // sends to zero tabs: no audio and no local snapshot ever arrive.
      const tabs = await findMusicTabs();
      if (tabs.length === 0) {
        if (!status.musicTabMissing) {
          status.musicTabMissing = true;
          emitStatus();
        }
        // Zero tabs means any load dispatched so far reached nowhere — drop
        // the re-load guard so the next tick retries as soon as a tab exists.
        lastLoadVideoId = null;
      } else {
        if (status.musicTabMissing) {
          status.musicTabMissing = false;
          emitStatus();
        }
        for (const tab of tabs) ensureContentScript(tab.id);
      }
    }
    const packet = lastPacket;
    if (!packet) { emitStatus(); return; }
    if (packet.status !== 'live' || manualPause) { emitStatus(); return; }

    if (packet.video_id && (!lastSnapshot || lastSnapshot.videoId !== packet.video_id)) {
      if (!beginLoadAttempt(packet.video_id)) { emitStatus(); return; }
      const target = clockSynced ? targetPosFor(packet, Date.now()) : packet.pos;
      resetNudge();
      dispatchRemote({
        actions: [
          // Carry the host's play state on the load itself: content.js keeps
          // retrying the seek+play for up to 12s after a track change, and it
          // must not resume playback when the host is paused on this track.
          { type: 'load', videoId: packet.video_id, startSeconds: Math.max(0, packet.is_playing ? target : packet.pos), play: packet.is_playing !== false },
          { type: 'rate', rate: 1 },
          packet.is_playing === false ? { type: 'pause' } : { type: 'play' },
        ],
      });
      emitStatus();
      return;
    }

    if (packet.is_playing === false) {
      status.driftS = null;
      if (!lastSnapshot || lastSnapshot.paused !== true) {
        dispatchRemote({ actions: [{ type: 'pause' }] });
      }
      emitStatus();
      return;
    }

    // Autoplay catch-up: the right track is loaded and the host wants
    // playback, but our snapshot says paused without a confirmed autoplay
    // block — playback may simply not have started (slow load, missed
    // event). Retry play, throttled to once per 3s per videoId. Once
    // content.js confirms a NotAllowedError block the flag stops the
    // retries and the panel banner takes over instead.
    if (lastSnapshot && lastSnapshot.videoId === packet.video_id &&
        packet.is_playing !== false && lastSnapshot.paused === true &&
        !lastSnapshot.autoplayBlocked) {
      if (beginPlayRetry(packet.video_id)) {
        dispatchRemote({ actions: [{ type: 'play' }] });
      }
      emitStatus();
      return;
    }

    const actions = computeDriftActions(packet, Date.now());
    if (actions.length > 0) dispatchRemote({ actions });
    emitStatus();
  } finally {
    tickInFlight = false;
  }
}

function startListenerTick() {
  stopListenerTick();
  tickTimer = setInterval(() => { listenerTick().catch(() => {}); }, 1_000);
}

function stopListenerTick() {
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
}

/* ---------- WS clock pings (mirrors backend.ts sendWsPing) ---------- */

function sendWsPing() {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try { ws.send(JSON.stringify({ type: 'ping', t0: Date.now() })); } catch { /* ignore */ }
  }
}

let wsPingInterval = null;
function startWsPingTimer() {
  stopWsPingTimer();
  wsPingInterval = setInterval(sendWsPing, CLOCK_PING_INTERVAL_MS);
}
function stopWsPingTimer() {
  if (wsPingInterval) { clearInterval(wsPingInterval); wsPingInterval = null; }
}

/* ---------- host publish debounce (push snapshots arrive every ~2s) ---------- */

let publishDebounceTimer = null;
function schedulePublish() {
  if (settings.mode !== 'host' || !status.running) return;
  if (publishDebounceTimer) clearTimeout(publishDebounceTimer);
  publishDebounceTimer = setTimeout(() => {
    publishDebounceTimer = null;
    publishState();
  }, 500);
}

/* ---------- polling fallback (mirrors backend.ts) ---------- */

async function pollState() {
  const cfg = settings;
  if (!cfg.room || (ws && ws.readyState === WebSocket.OPEN && status.connected)) return;
  try {
    const res = await fetchWithTimeout(stateJsonUrl(cfg.relayOrigin, cfg.room), {}, 8_000);
    if (!res.ok) return;
    const data = await res.json();
    handlePacket(data);
  } catch {
    // Offline / relay down — keep last packet.
  }
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(pollState, POLL_INTERVAL_MS);
}

function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}

/* ---------- host loop: snapshot → publish → drift-correct listeners ---------- */

async function hostTick() {
  const snap = await requestSnapshot(1_200);
  if (!snap) {
    lastSnapshot = null;
    // No content script answered. Either the tab's content.js detached (e.g.
    // after an extension reload → re-inject it) or no YouTube tab is open at
    // all (→ let the panel offer to open one).
    const tabs = await findMusicTabs();
    if (tabs.length === 0) {
      if (!status.musicTabMissing) {
        status.musicTabMissing = true;
        emitStatus();
      }
    } else {
      if (status.musicTabMissing) {
        status.musicTabMissing = false;
        emitStatus();
      }
      for (const tab of tabs) ensureContentScript(tab.id);
    }
    await publishState();
    return;
  }
  lastSnapshot = snap;
  recordVodTransition();
  maybeAutoPlayQueue().catch(() => {});
  await publishState();
}

function startKeepalive() {
  stopKeepalive();
  keepaliveTimer = setInterval(() => {
    if (settings.mode !== 'host' || !status.running) return;
    publishState();
    emitStatus();
  }, KEEPALIVE_MS);
}

function stopKeepalive() {
  if (keepaliveTimer) { clearInterval(keepaliveTimer); keepaliveTimer = null; }
}

/* ---------- saved rooms (friends list) ---------- */

async function refreshSavedRoomsStatus() {
  const rooms = await getSavedRooms();
  if (!rooms.length) return;
  for (const entry of rooms) {
    const room = validateRoomId(entry.room);
    if (!room) continue;
    const origin = entry.relayOrigin || settings.relayOrigin || DEFAULT_RELAY_ORIGIN;
    try {
      const res = await fetchWithTimeout(stateJsonUrl(origin, room), {}, 6_000);
      if (!res.ok) {
        roomStatuses.set(room, { status: 'offline', checkedAt: Date.now() });
        continue;
      }
      const data = await res.json();
      const packet = data.state || data.packet || data;
      const isLive = Boolean(data.live) || packet.status === 'live' || packet.status === 'ad_break';
      roomStatuses.set(room, {
        status: isLive ? (packet.status === 'ad_break' ? 'ad_break' : 'live') : (packet.status || 'idle'),
        title: packet.title || null,
        artist: packet.artist || null,
        videoId: packet.video_id || null,
        listeners: Number(data.listeners ?? packet.listeners) || 0,
        checkedAt: Date.now(),
      });
    } catch {
      roomStatuses.set(room, { status: 'offline', checkedAt: Date.now() });
    }
  }
  emitStatus();
}

let savedRoomsTimer = null;
function startSavedRoomsTimer() {
  stopSavedRoomsTimer();
  savedRoomsTimer = setInterval(() => { refreshSavedRoomsStatus().catch(() => {}); }, 30_000);
}
function stopSavedRoomsTimer() {
  if (savedRoomsTimer) { clearInterval(savedRoomsTimer); savedRoomsTimer = null; }
}

async function saveCurrentRoom() {
  const cfg = await getSettings();
  if (!cfg.room) throw new Error('Join a room first.');
  const rooms = await getSavedRooms();
  const key = `${cfg.room}@${cfg.relayOrigin}`;
  if (!rooms.some((r) => `${r.room}@${r.relayOrigin}` === key)) {
    rooms.push({ room: cfg.room, relayOrigin: cfg.relayOrigin, savedAt: Date.now() });
    await setSavedRooms(rooms);
  }
  // Update the cache synchronously with storage so the Friends tab shows the
  // room right away — the status refresh below only fills in live/offline info.
  savedRoomsCache = rooms;
  refreshSavedRoomsStatus().catch(() => {});
}

async function removeSavedRoom(room, relayOrigin) {
  const rooms = await getSavedRooms();
  const next = rooms.filter((r) => !(r.room === room && r.relayOrigin === (relayOrigin || settings.relayOrigin)));
  await setSavedRooms(next);
  savedRoomsCache = next;
  roomStatuses.delete(room);
}

/* ---------- public directory (GET /directory.json, CORS-open) ---------- */

async function fetchDirectory() {
  const origin = (settings.directoryRelay || "").trim() || settings.relayOrigin || DEFAULT_RELAY_ORIGIN;
  try {
    const res = await fetchWithTimeout(`${origin}/directory.json`, {}, 8_000);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.rooms) ? data.rooms : [];
  } catch {
    return [];
  }
}

/* ---------- start / stop / configure (user actions ONLY write settings) ---------- */

async function startEngine() {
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
    // Make sure a YouTube Music tab exists and its content script is attached
    // (auto-opens one in the background if none is open). Fire-and-forget: the
    // first hostTick re-checks and repairs as well.
    ensureMusicTabs().catch(() => {});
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
    // none is open; listenerTick re-checks and repairs as well.
    ensureMusicTabs().catch(() => {});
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
  closeWs();
  closeHostWs();
  stopPolling();
  stopKeepalive();
  stopDirectoryTimer();
  stopHostTickLoop();
  stopListenerTick();
  stopWsPingTimer();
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
  };
}

function roomStatusList() {
  // Built from the persisted saved-rooms cache so entries survive service-worker
  // restarts and appear immediately after "Save Current"; live status/title info
  // (filled asynchronously by refreshSavedRoomsStatus) is merged in when known.
  const out = [];
  for (const entry of savedRoomsCache) {
    if (!entry || !entry.room) continue;
    out.push({ ...entry, ...(roomStatuses.get(entry.room) || {}) });
  }
  return out;
}

/* ---------- message router ---------- */

ext.runtime.onMessage.addListener(async (msg, sender) => {
  if (!msg || typeof msg.type !== 'string') return undefined;
  switch (msg.type) {
    case 'streamsync:getState':
      return Promise.resolve(getStatePayload());

    case 'streamsync:configure':
      return configure(msg.patch || {}).catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:setSetting':
      return configure({ [msg.key]: msg.value }).catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:stop':
      return stopEngine().then(() => getStatePayload());

    case 'streamsync:snapshot': {
      // content.js pushes a player snapshot.
      lastSnapshot = msg.snapshot ? { ...msg.snapshot, at: Date.now() } : null;
      if (msg.snapshot && typeof msg.snapshot.manualPause === 'boolean') {
        // The local user paused/played — stop drift-correction fights.
        manualPause = msg.snapshot.manualPause;
      }
      if (settings.mode === 'host' && status.running) {
        recordVodTransition();
        maybeAutoPlayQueue().catch(() => {});
        schedulePublish();
      }
      return undefined;
    }

    case 'streamsync:snapshotResponse': {
      if (snapshotResolve) {
        const resolve = snapshotResolve;
        snapshotResolve = null;
        if (snapshotTimer) { clearTimeout(snapshotTimer); snapshotTimer = null; }
        resolve(msg.snapshot ? { ...msg.snapshot, at: Date.now() } : null);
      }
      return undefined;
    }

    case 'streamsync:saveRoom':
      return saveCurrentRoom().then(() => getStatePayload()).catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:openMusicTab':
      // Panel button: hosting without a YouTube Music tab to read from.
      return openMusicTab();

    case 'streamsync:focusMusicTab':
      // Panel banner button: bring the existing music tab forward so the user
      // can press Play once and lift the browser's autoplay block.
      return focusMusicTab();

    case 'streamsync:removeRoom':
      return removeSavedRoom(msg.room, msg.relayOrigin).then(() => getStatePayload());

    case 'streamsync:refreshRooms':
      return refreshSavedRoomsStatus().then(() => getStatePayload());

    case 'streamsync:clearBeforeUnload': {
      // content.js is about to hard-navigate away from YouTube Music and asks
      // us to neutralise the page's beforeunload handler first (Firefox shows
      // a "Leave site?" prompt otherwise). Runs in the page's MAIN world; on
      // Firefox <128 `world` is unsupported — the caller navigates regardless.
      const tabId = sender && sender.tab && sender.tab.id;
      if (typeof tabId === 'number') {
        try {
          await ext.scripting.executeScript({
            target: { tabId },
            world: 'MAIN',
            func: () => {
              try { window.onbeforeunload = null; } catch { /* ignore */ }
              // Drop future beforeunload registrations.
              const origAdd = EventTarget.prototype.addEventListener;
              if (typeof origAdd === 'function' && !origAdd.__streamsyncPatched) {
                const patched = function (type, listener, opts) {
                  if (type === 'beforeunload' && typeof listener === 'function') return;
                  return origAdd.call(this, type, listener, opts);
                };
                patched.__streamsyncPatched = true;
                EventTarget.prototype.addEventListener = patched;
              }
              // Block already-registered handlers: a capture-phase listener on
              // window runs first, and stopImmediatePropagation prevents the
              // page's bubble-phase handlers from setting returnValue.
              window.addEventListener('beforeunload', (ev) => {
                ev.stopImmediatePropagation();
              }, true);
            },
          });
        } catch { /* world unsupported or tab gone — navigate anyway */ }
      }
      return { ok: true };
    }

    case 'streamsync:panelRemote': {
      // Panel Now-Playing controls: forward whitelisted actions to the player tab.
      const allowed = new Set(['seek', 'rate', 'play', 'pause', 'mute', 'unmute', 'volume']);
      const actions = Array.isArray(msg.actions)
        ? msg.actions.filter((a) => a && typeof a === 'object' && allowed.has(a.type))
        : [];
      if (!actions.length) return { error: 'No valid action.' };
      dispatchRemote({ actions });
      return { ok: true };
    }

    case 'streamsync:snapToHost': {
      // Listener: hard-seek to the host position immediately. When the host
      // is playing, also resume playback so Snap always lands in sync AND
      // running — a listener stranded paused at 0:00 snaps back cleanly.
      if (settings.mode !== 'listener' || !lastPacket) return { error: 'Not listening.' };
      const packet = lastPacket;
      const target = targetPosFor(packet, Date.now());
      const actions = [{ type: 'seek', seconds: Math.max(0, target) }, { type: 'rate', rate: 1 }];
      if (packet.is_playing !== false) actions.push({ type: 'play' });
      dispatchRemote({ actions });
      resetNudge();
      return { ok: true };
    }

    case 'streamsync:generateSecret': {
      const bytes = new Uint8Array(24);
      crypto.getRandomValues(bytes);
      const secret = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
      return { secret };
    }

    case 'streamsync:validateRelay': {
      const origin = validateRelayOrigin(msg.origin, true);
      return { ok: Boolean(origin), origin: origin || null };
    }

    case 'streamsync:suggest':
      return suggestTrack(msg.query).catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:resolveSuggestion':
      return resolveSuggestion(msg.id) ? { ok: true } : { error: 'Suggestion not found.' };

    case 'streamsync:dismissSuggestion':
      return dismissSuggestion(msg.id) ? { ok: true } : { error: 'Suggestion not found.' };

    case 'streamsync:react':
      return sendReaction(msg.emoji).catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:queueAdd':
      return sendQueueAdd(msg.videoId, msg.title, msg.artist, msg.durationS, msg.sender)
        .then(() => ({ ok: true }))
        .catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:queueAddText': {
      // Panel "add to queue": resolve a URL / video id / "Artist - Title".
      const cfg = await getSettings();
      if (!cfg.room) return { error: 'Join a room first.' };
      const meta = await resolveTrackMeta(msg.text);
      if (!meta) return { error: 'Could not resolve that track.' };
      await sendQueueAdd(meta.video_id, meta.title, meta.artist, null, null);
      return { ok: true, videoId: meta.video_id, title: meta.title };
    }

    case 'streamsync:queueVote':
      return sendQueueVote(msg.id).then(() => ({ ok: true }));

    case 'streamsync:queueRemove':
      return removeQueueItem(msg.id).then(() => ({ ok: true }));

    case 'streamsync:queuePlay':
      return playQueueItem(msg.id).then(() => ({ ok: true })).catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:queueBulkImport':
      return bulkImportQueue(msg.text).catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:importPlaylistUrl':
      return importPlaylistUrl(msg.url, msg.replace).catch((err) => ({ error: String(err.message || err) }));

    case 'streamsync:toggleDuck':
      return toggleDuck().then(() => ({ ok: true, ducking }));

    case 'streamsync:fetchDirectory':
      return fetchDirectory().then((rooms) => ({ rooms }));

    case 'streamsync:vodExport':
      return { json: exportVodSetlist(), chapters: buildVodChapters() };

    case 'streamsync:vodClear':
      clearVodSetlist();
      return { ok: true };

    default:
      return undefined;
  }
});

/* ---------- Chromium side panel behavior (Firefox keeps sidebar_action) ---------- */

function configureSidePanelBehavior() {
  // Chromium MV3: make clicking the action icon open the side panel. Firefox
  // has no chrome.sidePanel API and uses the manifest's sidebar_action instead,
  // so this is a no-op there.
  if (ext.sidePanel?.setPanelBehavior) {
    ext.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
}

ext.runtime.onInstalled.addListener(() => configureSidePanelBehavior());
configureSidePanelBehavior();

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
