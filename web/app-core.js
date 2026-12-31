/* StreamSync — app-core.js (Modularization Pass 4)
 * Extracted verbatim from app.js: shared constants + helpers, relay-origin
 * resolution, supporter pass, share-link builders, the el DOM map and the
 * app state object. Loaded first among the app-* siblings and before app.js;
 * declarations only (the el map evaluates against the DOM, which defer
 * guarantees is parsed). Every other module's load-time wiring relies on the
 * bindings defined here.
 */
"use strict";

/* ------------------------------------------------------------- constants */

const DEFAULT_RELAY_ORIGIN = "https://streamsync-relay.streamsync-app.workers.dev";
const ROOM_ID_RE = /^[a-z0-9_-]{3,32}$/;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

// v2.3: mirrors isDailyQuotaExceeded429 in shared/errors.ts. The quota banner
// triggers ONLY on the relay's explicit daily-quota 429 — a JSON body with
// error: "daily_quota_exceeded". Platform HTML limit pages and the relay's
// per-endpoint rate limits no longer raise it.
const DAILY_QUOTA_EXCEEDED_ERROR = "daily_quota_exceeded";

function isDailyQuotaExceeded429(status, bodyText) {
  if (status !== 429) return false;
  try {
    const parsed = JSON.parse(bodyText);
    return !!parsed && typeof parsed === "object" && parsed.error === DAILY_QUOTA_EXCEEDED_ERROR;
  } catch { return false; /* Not JSON — never the quota signal. */ }
}

// Mirrors the tier constants + ALLOWED_REACTIONS in shared/protocol.ts (v2.1).
const CORE_REACTIONS = ["🔥", "❤️", "💀", "😭", "😂", "🫡", "🤯", "💃", "🎶"];
const DESKTOP_EXCLUSIVE_REACTIONS = ["🎧", "💿", "⚡"];
const PWA_MEME_REACTIONS = ["🐸", "🤡", "🗿", "👀", "🧢", "🗑️", "🐐"];
const PWA_SPICY_REACTIONS = ["🍆", "🍑", "💦"];
const ALLOWED_REACTIONS = [
  ...CORE_REACTIONS,
  ...DESKTOP_EXCLUSIVE_REACTIONS,
  ...PWA_MEME_REACTIONS,
  ...PWA_SPICY_REACTIONS,
];
const REACTION_MIN_INTERVAL_MS = 1500;  // local send cooldown (relay enforces its own)

// v2.0: optional room accent color — mirrors ACCENT_COLOR_RE in shared/protocol.ts.
const ACCENT_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
// v2.0: synced lyrics from LRCLIB (https://lrclib.net).
const LRCLIB_ORIGIN = "https://lrclib.net";
// v2.0: Focus Mode + per-user mute persistence keys.
const FOCUS_MODE_KEY = "streamsync-focus-mode";
const MUTED_USERS_KEY = "streamsync-muted-users";

/* --------------------------------------------------------------- helpers */

const $ = (id) => document.getElementById(id);

function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec % 60);
  const m = Math.floor(sec / 60) % 60;
  const h = Math.floor(sec / 3600);
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return (h > 0 ? h + ":" : "") + mm + ":" + String(s).padStart(2, "0");
}

/** Mirrors validateRelayOrigin() in shared/protocol.ts. */
function validateRelayOrigin(origin, allowLocalDev = true) {
  let u;
  try {
    u = new URL(origin);
  } catch {
    return null;
  }
  if (u.pathname !== "/" || u.search || u.hash || u.username || u.password) return null;

  const host = u.hostname.toLowerCase();
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1";

  if (u.protocol === "https:") {
    // Prod rules: no IPs, no localhost/.local names.
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return null;
    if (isLocal) return null;
    if (host.endsWith(".local")) return null;
    return u.origin;
  }
  if (u.protocol === "http:" && allowLocalDev && isLocal) {
    return u.origin; // local dev only
  }
  return null;
}

function stateJsonUrl(origin, room) {
  return origin + "/rooms/" + encodeURIComponent(room) + "/state.json";
}

/* ------------------------------------------------- supporter pass (v2.5) */

const SUPPORTER_PASS_KEY = "streamsync-supporter-pass";

/** Stored portable supporter pass (ss_sup_...) or "" when none is saved. */
function getStoredSupporterPass() {
  try { return localStorage.getItem(SUPPORTER_PASS_KEY) || ""; } catch { return ""; }
}

function storeSupporterPass(token) {
  try { localStorage.setItem(SUPPORTER_PASS_KEY, token); } catch { /* private mode */ }
}

/**
 * Dead-man's-switch relay selection: probe the preferred origin (GET /probe,
 * hard 2.5s timeout) and fail over to the Cloudflare community relay when it is
 * unreachable. Results are cached 5 minutes inside shared/supporter-pass.js.
 * Probing is skipped when primary === fallback (nothing to fail over to).
 */
async function resolveRelayOrigin(preferred) {
  const api = globalThis.StreamSyncSupporterPass;
  if (!api || !preferred || preferred === DEFAULT_RELAY_ORIGIN) return preferred;
  try {
    return await api.probePrimaryWithFallback(preferred, DEFAULT_RELAY_ORIGIN, 2500);
  } catch {
    return preferred; // probe module failed: keep the user's choice
  }
}

function roomWsUrl(origin, room) {
  const u = new URL(origin);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  u.pathname = "/rooms/" + encodeURIComponent(room) + "/ws";
  u.search = "";
  const pass = getStoredSupporterPass();
  if (pass) u.searchParams.set("pass", pass); // relay verifies Ed25519 signature + expiry
  return u.toString();
}

/* ------------------------------------------------- share links (v1.7) */

/**
 * PWA room URL for sharing. `&relay=` is only appended when the relay differs
 * from the default community origin (the page falls back to it on its own).
 * `path` selects a sibling page, e.g. "/overlay.html" for the OBS overlay.
 */
function buildRoomUrl(room, relayOrigin, path) {
  const customRelay = relayOrigin && relayOrigin !== DEFAULT_RELAY_ORIGIN ? encodeURIComponent(relayOrigin) : "";
  if (!path) {
    return location.origin + "/r/" + encodeURIComponent(room) + (customRelay ? "?relay=" + customRelay : "");
  }
  return location.origin + path + "?room=" + encodeURIComponent(room) + (customRelay ? "&relay=" + customRelay : "");
}

/** Exact "Copy for Discord" message, mirroring the plugin's buildDiscordMessage(). */
function buildDiscordMessage(room, relayOrigin) {
  return "🎧 **StreamSync — Room: " + room + "** — Listen in sync (iOS / Android / Web / Desktop): " +
    buildRoomUrl(room, relayOrigin);
}

/** OBS transparent browser-source overlay URL for a room. */
function buildOverlayUrl(room, relayOrigin) {
  return buildRoomUrl(room, relayOrigin, "/overlay.html");
}

function extractVideoId(input) {
  const raw = (input || "").trim();
  if (VIDEO_ID_RE.test(raw)) return raw;
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\./, "").toLowerCase();
  if (host === "youtu.be") {
    const id = u.pathname.slice(1).split("/")[0];
    return VIDEO_ID_RE.test(id) ? id : null;
  }
  if (!/(^|\.)youtube\.com$/.test(host) && !/(^|\.)music\.youtube\.com$/.test(host)) return null;
  const v = u.searchParams.get("v");
  if (v && VIDEO_ID_RE.test(v)) return v;
  // youtu.be-style paths under youtube.com: /embed/<id>, /shorts/<id>, /live/<id>
  const parts = u.pathname.split("/").filter(Boolean);
  if ((parts[0] === "embed" || parts[0] === "shorts" || parts[0] === "live" || parts[0] === "v") &&
      parts[1] && VIDEO_ID_RE.test(parts[1])) {
    return parts[1];
  }
  return null;
}

/* ---------------------------------------------------------------- state */

const el = {
  connDot: $("conn-dot"),
  connLabel: $("conn-label"),
  lobbyView: $("lobby-view"),
  roomView: $("room-view"),
  roomName: $("room-name"),
  roomStatusPill: $("room-status-pill"),
  listenerBadge: $("listener-badge"),
  embedWarning: $("embed-warning"),
  unlockOverlay: $("unlock-overlay"),
  btnUnlock: $("btn-unlock"),
  trackTitle: $("track-title"),
  trackArtist: $("track-artist"),
  playlistBadge: $("playlist-badge"),
  tsCurrent: $("ts-current"),
  tsDuration: $("ts-duration"),
  progressFill: $("progress-fill"),
  driftStatus: $("drift-status"),
  btnSnap: $("btn-snap"),
  btnMute: $("btn-mute"),
  btnWake: $("btn-wake"),
  chkFollowHost: $("chk-follow-host"),
  maxVolSlider: $("max-vol-slider"),
  maxVolLabel: $("max-vol-label"),
  duckBadge: $("duck-badge"),
  suggestCard: $("suggest-card"),
  suggestForm: $("suggest-form"),
  suggestNick: $("suggest-nick"),
  suggestUrl: $("suggest-url"),
  suggestMsg: $("suggest-msg"),
  queueCard: $("queue-card"),
  queueList: $("queue-list"),
  queueEmpty: $("queue-empty"),
  queueForm: $("queue-form"),
  queueNick: $("queue-nick"),
  queueUrl: $("queue-url"),
  queueMsg: $("queue-msg"),
  joinForm: $("join-form"),
  roomInput: $("room-input"),
  relayInput: $("relay-input"),
  joinError: $("join-error"),
  tagChips: $("tag-chips"),
  directorySearch: $("directory-search"),
  btnRandom: $("btn-random"),
  btnRefresh: $("btn-refresh"),
  sortPopular: $("sort-popular"),
  sortNew: $("sort-new"),
  roomList: $("room-list"),
  directoryMsg: $("directory-msg"),
  installBanner: $("install-banner"),
  installBannerText: $("install-banner-text"),
  btnInstallPwa: $("btn-install-pwa"),
  installBannerDismiss: $("install-banner-dismiss"),
  quotaWarning: $("quota-warning"),
  quotaDismiss: $("quota-dismiss"),
  ytSigninNotice: $("yt-signin-notice"),
  ytSigninDismiss: $("yt-signin-dismiss"),
  autoExtHandoff: $("auto-ext-handoff"),
  btnRoomRandom: $("btn-room-random"),
  btnJoinDiscord: $("btn-join-discord"),
  btnWatchTwitch: $("btn-watch-twitch"),
  btnWatchYoutube: $("btn-watch-youtube"),
  btnWatchKick: $("btn-watch-kick"),
  btnShare: $("btn-share"),
  btnCopyDiscord: $("btn-copy-discord"),
  btnCopyOverlay: $("btn-copy-overlay"),
  chkNotifyLive: $("chk-notify-live"),
  btnLeave: $("btn-leave"),
  reactionOverlay: $("reaction-overlay"),
  reactionBar: $("reaction-bar"),
  memeToggle: $("reaction-meme-toggle"),
  memeDrawer: $("reaction-meme-drawer"),
  streamCard: $("stream-card"),
  btnStreamOpen: $("btn-stream-open"),
  btnStreamTheater: $("btn-stream-theater"),
  btnStreamCollapse: $("btn-stream-collapse"),
  streamBody: $("stream-body"),
  streamForm: $("stream-form"),
  streamUrlInput: $("stream-url-input"),
  streamPills: $("stream-pills"),
  streamMobileBanner: $("stream-mobile-banner"),
  streamMobileText: $("stream-mobile-text"),
  streamMobileDismiss: $("stream-mobile-dismiss"),
  streamEmbedWrap: $("stream-embed-wrap"),
  streamVideo: $("stream-video"),
  streamChatWrap: $("stream-chat-wrap"),
  streamChat: $("stream-chat"),
  streamChatCookieHint: $("stream-chat-cookie-hint"),
  streamChatCookieDismiss: $("stream-chat-cookie-dismiss"),
  streamChatRow: $("stream-chat-row"),
  chkStreamChat: $("chk-stream-chat"),
  streamKickChat: $("stream-kick-chat"),
  streamMsg: $("stream-msg"),
  // v1.9
  streamTwitchTip: $("stream-twitch-tip"),
  audioPill: $("audio-pill"),
  btnOpenDesktop: $("btn-open-desktop"),
  sessionHistoryCard: $("session-history-card"),
  sessionHistoryList: $("session-history-list"),
  btnCopyTracklist: $("btn-copy-tracklist"),
  // v2.0
  btnFocus: $("btn-focus"),
  lyricsCard: $("lyrics-card"),
  lyricsBody: $("lyrics-body"),
  lyricsGenius: $("lyrics-genius"),
  lyricsWeb: $("lyrics-web"),
};

const app = {
  relayOrigin: DEFAULT_RELAY_ORIGIN,
  room: null,
  ws: null,
  wsConnected: false,
  wsRetries: 0,
  pollTimer: null,
  pingTimer: null,
  clockOffsetMs: 0,      // serverTime ≈ Date.now() + clockOffsetMs
  lastPacket: null,      // most recent RoomStatePacket
  prevRoomStatus: null,  // previous packet status (v1.7 idle->live notify transition)
  player: null,          // YT.Player
  ytReady: false,
  unlocked: false,       // user tapped "Join & Sync" (autoplay unlock)
  muted: false,
  followHostVolume: false, // v1.5 opt-in: scale volume by host_volume
  maxVolumePct: 100,      // v1.5 personal ceiling for the follower (0..100)
  volumeRampTimer: null,  // active ~300ms volume ramp interval
  lastFollowTarget: null, // last applied follow target (avoids restarting ramps)
  wakeLock: null,
  snapRequested: false,
  directoryRooms: [],
  activeTag: null,
  searchQuery: "",
  sortBy: "popular",
  quotaDismissed: false,   // user hid the daily-limit banner; don't reshow it
  streamParsed: null,      // v1.6 parsed host stream ({ kind, value }) currently embedded
  appliedStreamUrl: null,  // last stream_url seen in a state packet (avoids reload churn)
  appliedStreamPills: null, // v2.3 signature of the last rendered switcher pill row
  streamOverride: false,   // listener pasted/overrode the URL; don't auto-teardown on clear
  sessionHistory: [],      // v1.9 per-session track history (newest first, max 100)
  pendingSessionTrack: null, // v2.3 debounce: { video_id, title, artist, since } awaiting the 4s confirmation
  lyricsLines: [],         // v2.0 parsed LRC lines for the current track ([{ t, text }])
  lyricsCache: new Map(),  // v2.0 video_id -> [{ t, text }] | null (fetched once per track)
  activeLyricsIdx: -1,     // v2.0 currently highlighted lyrics line index
};
