/* StreamSync background — protocol (Modularization Pass 4): protocol constants + validation helpers (rooms, relays, video ids, sha256). Extracted
 * verbatim from background.js; loaded via importScripts. */
'use strict';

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

