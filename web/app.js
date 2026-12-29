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
 */
"use strict";

/* ------------------------------------------------------------- constants */

const DEFAULT_RELAY_ORIGIN = "https://streamsync-relay.streamsync-app.workers.dev";
const ROOM_ID_RE = /^[a-z0-9_-]{3,32}$/;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

// Mirrors isPlatformDailyLimit429 in shared/protocol.ts: true when a 429 is
// the hosting platform's daily limit (Cloudflare Workers Free quota, error
// 1015) rather than our relay's own rate limiting. The relay always answers
// its own 429s with JSON carrying an `error` key; platform limits return
// HTML/plain text without that field.
const RELAY_RATE_LIMIT_ERRORS = ["claim_rate_limited", "rate_limited", "checkin_rate_limited"];

function isPlatformDailyLimit429(status, bodyText) {
  if (status !== 429) return false;
  try {
    const parsed = JSON.parse(bodyText);
    if (parsed && typeof parsed === "object" && typeof parsed.error === "string") {
      return !RELAY_RATE_LIMIT_ERRORS.includes(parsed.error);
    }
  } catch { /* Not JSON — a platform HTML/plain-text limit page. */ }
  return true;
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
  streamMobileBanner: $("stream-mobile-banner"),
  streamMobileText: $("stream-mobile-text"),
  streamMobileDismiss: $("stream-mobile-dismiss"),
  streamEmbedWrap: $("stream-embed-wrap"),
  streamVideo: $("stream-video"),
  streamChatWrap: $("stream-chat-wrap"),
  streamChat: $("stream-chat"),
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
  streamOverride: false,   // listener pasted/overrode the URL; don't auto-teardown on clear
  sessionHistory: [],      // v1.9 per-session track history (newest first, max 100)
  pendingSessionTrack: null, // v2.3 debounce: { video_id, title, artist, since } awaiting the 4s confirmation
  lyricsLines: [],         // v2.0 parsed LRC lines for the current track ([{ t, text }])
  lyricsCache: new Map(),  // v2.0 video_id -> [{ t, text }] | null (fetched once per track)
  activeLyricsIdx: -1,     // v2.0 currently highlighted lyrics line index
};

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

/* ------------------------------------------------------------ reactions */

let lastReactionSentAt = 0;

/** Send a reaction over the room WS. Local cooldown mirrors the relay's. */
function sendReaction(emoji) {
  if (!ALLOWED_REACTIONS.includes(emoji)) return;
  if (!app.ws || app.ws.readyState !== WebSocket.OPEN) return;
  const now = Date.now();
  if (now - lastReactionSentAt < REACTION_MIN_INTERVAL_MS) return; // local cooldown
  lastReactionSentAt = now;
  const msg = { type: "react", emoji };
  const nick = el.suggestNick.value.trim().slice(0, 32);
  if (nick) msg.sender = nick;
  try {
    app.ws.send(JSON.stringify(msg));
  } catch { /* socket closing; ignore */ }
}

/** Spawn a floating emoji over the player when a reaction arrives. */
function handleReaction(msg) {
  const emoji = typeof msg.emoji === "string" ? msg.emoji : "";
  if (!ALLOWED_REACTIONS.includes(emoji)) return;
  if (isUserMuted(msg && msg.sender)) return; // v2.0: locally muted sender
  spawnFloatingEmoji(emoji);
}

function spawnFloatingEmoji(emoji) {
  const overlay = el.reactionOverlay;
  if (!overlay) return;
  // Cap concurrent floaters so bursts don't pile up DOM nodes.
  while (overlay.childElementCount >= 24) overlay.removeChild(overlay.firstElementChild);

  const span = document.createElement("span");
  span.className = "floating-emoji";
  span.textContent = emoji;
  // Random horizontal offset + drift so repeated reactions don't overlap.
  span.style.left = (8 + Math.random() * 76) + "%";
  span.style.setProperty("--drift", ((Math.random() - 0.5) * 120).toFixed(0) + "px");
  overlay.appendChild(span);
  span.addEventListener("animationend", () => span.remove());
}

el.reactionBar.querySelectorAll(".reaction-btn").forEach((btn) => {
  btn.addEventListener("click", () => sendReaction(btn.dataset.emoji));
});

// v2.1: the + toggle reveals the meme drawer (7 memes; spicy buttons stay
// hidden unless the host enabled allow_spicy_emotes).
el.memeToggle.addEventListener("click", () => {
  const open = el.memeDrawer.hidden;
  el.memeDrawer.hidden = !open;
  el.memeToggle.setAttribute("aria-expanded", String(open));
});

/** Show/hide the spicy-tier buttons based on the host's allow_spicy_emotes. */
function applySpicyEmoteGate(p) {
  const allowed = p && p.allow_spicy_emotes === true;
  for (const btn of el.reactionBar.querySelectorAll(".spicy-reaction")) {
    btn.hidden = !allowed;
  }
}

/* --------------------------------------------- extension auto-handoff (v2.4) */

const AUTO_EXT_HANDOFF_KEY = "streamsync:autoExtHandoff";
const autoHandoffDone = new Set(); // video ids already auto-handed-off this session

function autoHandoffEnabled() {
  // On by default: only an explicit uncheck ("0") turns it off.
  try { return localStorage.getItem(AUTO_EXT_HANDOFF_KEY) !== "0"; } catch { return true; }
}

// When the toggle is on, an embed-blocked track hands off to the extension
// automatically — once per videoId. The extension's content script watches for
// data-auto-handoff on #embed-warning and runs the same handoff a manual click
// would (Listener mode config + open the track in YouTube Music).
function maybeAutoHandoff() {
  const banner = el.embedWarning;
  const videoId = banner.dataset.videoId;
  if (!videoId || !autoHandoffEnabled()) return;
  if (autoHandoffDone.has(videoId)) return;
  autoHandoffDone.add(videoId);
  silenceWebPlayer(); // never double audio with the extension's YTM tab
  // v2.4: unique token per trigger (`videoId:timestamp`). content-web.js dedupes
  // on this exact attribute value, so a fresh timestamp guarantees its
  // MutationObserver sees a new change — and later blocked tracks in the same
  // session auto-handoff without a page refresh (the set is cleared when the
  // handoff ends, see resumeWebPlayer).
  banner.dataset.autoHandoff = `${videoId}:${Date.now()}`;
}

/* v2.4.1: a handoff's pause/mute is scoped to ONE blocked video. silenceWebPlayer()
 * records which track the hold belongs to; onTrackChange()/resumeWebPlayer() lift it
 * as soon as the host moves on — even when streamsync-handoff-ended never arrives
 * (extension closed its tab, handoff skipped, or no extension installed). Without
 * this, every later normal video would load muted and the room would look dead. */
let silencedVideoId = null; // null = no hold; "" = hold applied without a known track

function silenceWebPlayer() {
  if (!app.player || !app.ytReady) return;
  silencedVideoId = app.currentVideoId || ""; // remember the track this hold belongs to
  try { app.player.pauseVideo(); } catch { /* player busy */ }
  try { app.player.mute(); } catch { /* ignore */ }
}

/** Lift a handoff hold: restore the user's own mute preference. Playback is left
 * to the caller — onTrackChange() loads the new track per host state, and
 * resumeWebPlayer() resumes when the host is live. */
function releaseHandoffHold() {
  silencedVideoId = null;
  if (!app.player || !app.ytReady) return;
  try {
    if (app.muted) {
      app.player.mute();
    } else {
      app.player.unMute();
    }
  } catch { /* player busy */ }
}

// Manual handoffs are triggered by the button the extension injects into this
// page — pause/mute here too so audio never doubles.
document.addEventListener("click", (e) => {
  const t = e.target;
  if (t && t.id === "streamsync-handoff-btn") silenceWebPlayer();
}, true);

/* v2.4: end-of-handoff resume — the extension closed the music tab it opened
 * for a handoff (the blocked track finished) and content-web.js forwarded
 * streamsync:handoffEnded as this DOM event. Reverse silenceWebPlayer():
 * restore the user's own mute preference and resume when the host plays on. */
window.addEventListener("streamsync-handoff-ended", () => { resumeWebPlayer(); });

function resumeWebPlayer() {
  // v2.4: the handoff ended — allow every subsequent blocked track to
  // auto-handoff too in this session: clear the per-video dedupe set and the
  // banner's stamp (content-web.js resets its own token tracking when it
  // receives streamsync:handoffEnded, so the next fresh token fires again
  // without a page refresh). Runs even if the player isn't ready yet.
  autoHandoffDone.clear();
  el.embedWarning.removeAttribute("data-auto-handoff");
  releaseHandoffHold(); // v2.4.1: lift the recorded pause/mute hold too
  if (!app.player || !app.ytReady) return;
  const p = app.lastPacket;
  if (p && p.is_playing !== false && p.status === "live") {
    try { app.player.playVideo(); } catch { /* player busy */ }
  }
}

/* v2.4: embed-block watchdog. handleYouTubeError(101/150) normally stamps the
 * banner and triggers the auto-handoff, but after a first error the YT IFrame
 * sometimes never re-fires onError for later blocked videos — leaving the room
 * with no audio and no handoff (especially once the extension closed its music
 * tab when the previous blocked track finished). If a track we were told to
 * play hasn't reached PLAYING/BUFFERING after a grace period while the host
 * still wants playback, treat it as blocked: run the exact same stamp +
 * auto-handoff path onError would. */
let blockWatchdogTimer = null;

function scheduleBlockWatchdog(videoId) {
  return;
  if (blockWatchdogTimer) clearTimeout(blockWatchdogTimer);
  blockWatchdogTimer = setTimeout(() => {
    blockWatchdogTimer = null;
    if (!app.player || !app.ytReady) return;
    if (app.currentVideoId !== videoId) return; // track moved on
    const p = app.lastPacket;
    if (!p || p.status !== "live" || p.is_playing === false) return; // host not playing — nothing to rescue
    if (el.embedWarning.dataset.videoId === videoId) return; // onError already stamped this track
    let st = -1;
    try { st = app.player.getPlayerState ? app.player.getPlayerState() : -1; } catch { /* ignore */ }
    const YT_PLAYING = window.YT?.PlayerState?.PLAYING ?? 1;
    const YT_BUFFERING = window.YT?.PlayerState?.BUFFERING ?? 3;
    if (st === YT_PLAYING || st === YT_BUFFERING) return; // loading/playing fine — just slow to report
    handleYouTubeError(101); // same path a real embed-block takes: stamp + maybeAutoHandoff
  }, 8000);
}

function clearBlockWatchdog() {
  if (blockWatchdogTimer) { clearTimeout(blockWatchdogTimer); blockWatchdogTimer = null; }
}

/* ------------------------------------- auto-handoff toggle + sign-in tip (v2.4) */

(function initHandoffPrefs() {
  if (el.autoExtHandoff) {
    el.autoExtHandoff.checked = autoHandoffEnabled(); // default true unless explicitly unchecked ("0")
    el.autoExtHandoff.addEventListener("change", () => {
      try { localStorage.setItem(AUTO_EXT_HANDOFF_KEY, el.autoExtHandoff.checked ? "1" : "0"); } catch { /* private mode */ }
    });
  }
  if (el.ytSigninNotice) {
    let acked = false;
    try { acked = localStorage.getItem("streamsync:ytNoticeAck") === "1"; } catch { /* private mode */ }
    if (!acked) el.ytSigninNotice.hidden = false;
    if (el.ytSigninDismiss) {
      el.ytSigninDismiss.addEventListener("click", () => {
        el.ytSigninNotice.hidden = true;
        try { localStorage.setItem("streamsync:ytNoticeAck", "1"); } catch { /* private mode */ }
      });
    }
  }
})();

/* -------------------------------------------------- progress ticker */

setInterval(() => {
  const p = app.lastPacket;
  if (!p || !app.room) return;
  let pos = targetPosFor(p);
  if (pos === null && app.player && app.ytReady) {
    try { pos = app.player.getCurrentTime(); } catch { pos = null; }
  }
  if (pos === null) return;
  const dur = typeof p.duration_s === "number" && p.duration_s > 0 ? p.duration_s : null;
  el.tsCurrent.textContent = fmtTime(pos);
  el.tsDuration.textContent = dur ? fmtTime(dur) : "--:--";
  el.progressFill.style.width = dur ? Math.min(100, (pos / dur) * 100) + "%" : "0%";
  updateLyricHighlight(pos); // v2.0: keep the lyrics line in sync

  // Periodic drift check while the track is playing.
  if (app.player && app.ytReady) syncToPacket(p, app.snapRequested);
  app.snapRequested = false;
}, 500);

/* ---------------------------------------------------------- suggestions */

async function sendSuggestion(videoId) {
  if (!app.ws || app.ws.readyState !== WebSocket.OPEN) {
    throw new Error("Not connected — try again in a moment.");
  }
  app.ws.send(JSON.stringify({ type: "suggest", video_id: videoId, sender: el.suggestNick.value.trim() || undefined }));
}

el.suggestForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = el.suggestMsg;
  msg.className = "hint";
  const videoId = extractVideoId(el.suggestUrl.value);
  if (!videoId) {
    msg.classList.add("err");
    msg.textContent = "Enter a YouTube/YT Music URL or an 11-character video ID.";
    return;
  }
  try {
    await sendSuggestion(videoId);
    msg.classList.add("ok");
    msg.textContent = "Suggestion sent to the host!";
    el.suggestUrl.value = "";
  } catch (err) {
    msg.classList.add("err");
    msg.textContent = err.message || "Failed to send suggestion.";
  }
});

el.queueForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = el.queueMsg;
  msg.className = "hint";
  const videoId = extractVideoId(el.queueUrl.value);
  if (!videoId) {
    msg.classList.add("err");
    msg.textContent = "Enter a YouTube/YT Music URL or an 11-character video ID.";
    return;
  }
  try {
    if (!app.ws || app.ws.readyState !== WebSocket.OPEN) {
      throw new Error("Not connected — try again in a moment.");
    }
    let title, artist;
    try {
      const ac = new AbortController();
      const tid = setTimeout(() => ac.abort(), 1800);
      const oUrl = "https://www.youtube."+"com/oembed?format=json&url="+encodeURIComponent("https://www.youtube."+"com/watch?v="+videoId);
      const oRes = await fetch(oUrl, { signal: ac.signal });
      clearTimeout(tid);
      if (oRes.ok) {
        const oData = await oRes.json();
        if (oData && typeof oData.title === "string") title = oData.title.trim().slice(0, 140);
        if (oData && typeof oData.author_name === "string") artist = oData.author_name.replace(/\s*-\s*Topic$/i, "").trim().slice(0, 100);
      }
    } catch { /* fallback to videoId */ }
    app.ws.send(JSON.stringify({ type: "queue_add", video_id: videoId, title: title || undefined, artist: artist || undefined, sender: el.queueNick.value.trim() || undefined }));
    msg.classList.add("ok");
    msg.textContent = "Added to the queue!";
    el.queueUrl.value = "";
  } catch (err) {
    msg.classList.add("err");
    msg.textContent = err.message || "Failed to add to queue.";
  }
});

/* -------------------------------------------------------- join / leave */

function enterRoom(room, relayOrigin) {
  if (!ROOM_ID_RE.test(room)) return false;
  const origin = validateRelayOrigin(relayOrigin || app.relayOrigin);
  if (!origin) return false;

  showJoinError(null);
  app.room = room;
  app.relayOrigin = origin;
  if (origin !== DEFAULT_RELAY_ORIGIN) hideQuotaWarning(); // custom relay: quota warning no longer applies
  app.currentVideoId = null;
  app.lastPacket = null;
  app.prevRoomStatus = null; // v1.7: joining an already-live room stays quiet
  app.clockOffsetMs = 0;
  stopVolumeRamp();
  el.duckBadge.hidden = true;
  app.lyricsLines = []; // v2.0 audit fix: don't flash the previous room's lyrics
  app.activeLyricsIdx = -1;
  el.lyricsBody.textContent = "";
  el.lyricsCard.hidden = true;

  el.lobbyView.hidden = true;
  el.roomView.hidden = false;
  el.roomName.textContent = "Room: " + room;
  updateListenerBadge(0);
  el.embedWarning.hidden = true;
  delete el.embedWarning.dataset.videoId; // clear any stale extension handoff target
  delete el.embedWarning.dataset.room;    // v2.4
  delete el.embedWarning.dataset.relay;
  delete el.embedWarning.dataset.autoHandoff;
  autoHandoffDone.clear(); // fresh room entry: allow one auto-handoff per new track
  clearBlockWatchdog(); // v2.4: don't let the previous room's watchdog fire here
  releaseHandoffHold(); // v2.4.1: lift any pause/mute hold from the previous room
  el.driftStatus.textContent = "";
  el.trackTitle.textContent = "Connecting…";
  el.trackArtist.textContent = "";
  el.queueCard.hidden = true;
  el.queueList.textContent = "";
  el.queueEmpty.hidden = true;
  el.queueForm.hidden = true;
  el.queueMsg.className = "hint";
  el.queueMsg.textContent = "";
  resetStreamUI();
  el.btnJoinDiscord.hidden = true; // v1.8: re-shown by applyDiscordUrl on the first packet
  app.sessionHistory = []; // v1.9: fresh history for every room entry
  app.pendingSessionTrack = null; // v2.3: drop any debounced track from a previous room
  renderSessionHistory();
  el.playlistBadge.hidden = true; // v2.3: re-shown by applyPlaylistBadge on the first packet
  el.audioPill.hidden = true; // v1.9
  // v1.9: Pear Desktop deep link — include the relay only when non-default.
  let desktopHref = "pear://join?room=" + encodeURIComponent(room);
  if (origin !== DEFAULT_RELAY_ORIGIN) desktopHref += "&relay=" + encodeURIComponent(origin);
  el.btnOpenDesktop.href = desktopHref;
  el.chkNotifyLive.checked = notifyEnabledFor(room); // v1.7 per-room toggle state

  const url = new URL(location.href);
  url.searchParams.set("room", room);
  if (origin !== DEFAULT_RELAY_ORIGIN) url.searchParams.set("relay", origin);
  else url.searchParams.delete("relay");
  history.replaceState(null, "", url.toString());

  setConn("connecting", "Connecting…");
  if (!app.player) {
    loadYouTubeApi().then(createPlayer).then(() => {
      if (app.lastPacket && app.room) { app.currentVideoId = null; applyStatePacket(app.lastPacket); }
    }).catch((err) => { el.driftStatus.textContent = err.message; });
  }
  fetchStateJson().then((packet) => { if (app.room === room) applyStatePacket(packet); }).catch(() => { /* WS/poll will retry */ });
  connectWs();
  startPolling(); // immediate state + fallback until WS opens
  return true;
}

function leaveRoom() {
  teardownWs();
  stopPolling();
  app.room = null;
  app.lastPacket = null;
  app.currentVideoId = null;
  app.prevRoomStatus = null;
  stopVolumeRamp();
  resetStreamUI();
  el.btnJoinDiscord.hidden = true; // v1.8
  app.sessionHistory = []; // v1.9: clear track history when leaving
  app.pendingSessionTrack = null; // v2.3
  renderSessionHistory();
  el.playlistBadge.hidden = true; // v2.3
  el.audioPill.hidden = true; // v1.9
  el.btnOpenDesktop.href = "#"; // v1.9
  el.duckBadge.hidden = true;
  app.lyricsLines = []; // v2.0 audit fix: clear lyrics UI when leaving
  app.activeLyricsIdx = -1;
  el.lyricsBody.textContent = "";
  el.lyricsCard.hidden = true;
  if (app.player && app.ytReady) {
    try { app.player.stopVideo(); } catch { /* ignore */ }
  }
  el.roomView.hidden = true;
  el.lobbyView.hidden = false;
  setConn("", "Not connected");
  const url = new URL(location.href);
  url.searchParams.delete("room");
  url.searchParams.delete("relay");
  history.replaceState(null, "", url.toString());
  loadDirectory();
}

function showJoinError(message) {
  if (message) {
    el.joinError.textContent = message;
    el.joinError.hidden = false;
  } else {
    el.joinError.hidden = true;
  }
}

el.joinForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const room = el.roomInput.value.trim().toLowerCase();
  if (!ROOM_ID_RE.test(room)) {
    showJoinError("Room IDs are 3–32 characters: lowercase letters, numbers, - or _.");
    return;
  }
  const relayRaw = el.relayInput.value.trim();
  let origin = app.relayOrigin;
  if (relayRaw) {
    const validated = validateRelayOrigin(relayRaw);
    if (!validated) {
      showJoinError("Invalid relay origin. Use https:// (or http:// for localhost), no path/query.");
      return;
    }
    origin = validated;
  }
  showJoinError(null);
  setConn("connecting", "Checking relay…");
  enterRoom(room, await resolveRelayOrigin(origin)); // dead-man's-switch probe (2.5s, cached 5 min)
});

el.btnLeave.addEventListener("click", leaveRoom);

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

/* --------------------------------------------------- v2.0 features */

/* ---- room accent color ---- */

/** Apply the host's optional accent color as CSS variables on #room-view. */
function applyAccentColor(p) {
  const c = typeof p.accent_color === "string" && ACCENT_COLOR_RE.test(p.accent_color)
    ? p.accent_color
    : null;
  if (c) {
    el.roomView.style.setProperty("--accent", c);
    el.roomView.style.setProperty("--accent-strong", c);
    el.roomView.classList.add("room-accented");
  } else {
    el.roomView.style.removeProperty("--accent");
    el.roomView.style.removeProperty("--accent-strong");
    el.roomView.classList.remove("room-accented");
  }
}

/* ---- synced lyrics (LRCLIB, v2.0) ---- */

/** Parse LRC text into [{ t, text }] sorted by timestamp; null when empty. */
function parseLrc(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const lines = [];
  const timeRe = /\[(\d{1,3}):(\d{1,2}(?:\.\d{1,3})?)\]/g;
  for (const rawLine of raw.split(/\r?\n/)) {
    timeRe.lastIndex = 0;
    let m;
    let lastT = null;
    let textStart = -1;
    while ((m = timeRe.exec(rawLine)) !== null) {
      lastT = parseInt(m[1], 10) * 60 + parseFloat(m[2]);
      textStart = m.index + m[0].length;
    }
    if (lastT === null) continue; // metadata tag like [ar:Artist] or plain text
    lines.push({ t: lastT, text: rawLine.slice(textStart).trim() });
  }
  if (!lines.length) return null;
  lines.sort((a, b) => a.t - b.t);
  return lines;
}

/* v2.0 audit fix: YouTube titles/artists are often cluttered ("Song (Official Video)",
   "Artist - Topic"), which breaks LRCLIB exact-match lookups. Strip the common
   noise before querying; fall back to the raw string if cleanup empties it. */
function cleanTitleForLrclib(raw) {
  const cleaned = String(raw || "")
    .replace(/\s*[([][^)\]]*\b(?:official|video|audio|lyrics?|visuali[sz]er|mv|remaster(?:ed)?|explicit|hd|hq|4k|feat\.?|ft\.)\b[^)\]]*[)\]]/gi, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return cleaned || String(raw || "").trim();
}

function cleanArtistForLrclib(raw) {
  return String(raw || "").replace(/\s*[-–—]\s*Topic\s*$/i, "").trim();
}

/** Fetch synced lyrics for a track from LRCLIB (exact get, then search). */
async function fetchLyricsFromLrclib(p) {
  const title = cleanTitleForLrclib(p && p.title);
  if (!title) return null;
  const artist = cleanArtistForLrclib(p && p.artist);
  try {
    const getUrl = new URL(LRCLIB_ORIGIN + "/api/get");
    getUrl.searchParams.set("track_name", title);
    if (artist) getUrl.searchParams.set("artist_name", artist);
    let res = await fetch(getUrl.toString());
    if (res.ok) {
      const data = await res.json();
      const lines = parseLrc(data && data.syncedLyrics);
      if (lines) return lines;
    }
    // Fallback: free-text search — take the first result with synced lyrics.
    const searchUrl = new URL(LRCLIB_ORIGIN + "/api/search");
    searchUrl.searchParams.set("q", artist ? artist + " " + title : title);
    res = await fetch(searchUrl.toString());
    if (!res.ok) return null;
    const results = await res.json();
    if (Array.isArray(results)) {
      for (const r of results) {
        const lines = parseLrc(r && r.syncedLyrics);
        if (lines) return lines;
      }
    }
  } catch { /* network or parse failure — this track just has no lyrics */ }
  return null;
}

/** Load + render lyrics for the current track, cached in memory per video_id. */
function loadLyricsFor(p) {
  const videoId = p && p.video_id;
  if (!videoId || !VIDEO_ID_RE.test(videoId)) return;
  const cached = app.lyricsCache.get(videoId);
  if (cached !== undefined) {
    renderLyrics(cached); // cache hit — including a previous "no lyrics" miss
    return;
  }
  app.lyricsCache.set(videoId, null); // placeholder while the fetch is in flight
  fetchLyricsFromLrclib(p).then((lines) => {
    app.lyricsCache.set(videoId, lines);
    if (app.currentVideoId === videoId) renderLyrics(lines); // discard stale results
  });
}

/** Render parsed lyrics into the collapsible card; hide only the body when empty. */
function renderLyrics(lines) {
  app.lyricsLines = Array.isArray(lines) ? lines : [];
  app.activeLyricsIdx = -1;
  el.lyricsBody.textContent = ""; // textContent-only rendering (no innerHTML)
  if (!app.lyricsLines.length) {
    el.lyricsBody.hidden = true; // no synced .lrc lines — keep the card + search row visible
    return;
  }
  for (const line of app.lyricsLines) {
    const div = document.createElement("div");
    div.className = "lyric-line";
    div.textContent = line.text || "\u00A0"; // keep height for instrumental gaps
    el.lyricsBody.appendChild(div);
  }
  el.lyricsBody.hidden = false;
}

/** Point the "Find Lyrics" fallback links at the current track. */
function updateLyricsSearchLinks(p) {
  const query = encodeURIComponent(
    [p && p.artist, p && p.title].filter(Boolean).join(" "),
  );
  if (!query) return;
  el.lyricsGenius.href = `https://genius.com/search?q=${query}`;
  el.lyricsWeb.href = `https://duckduckgo.com/?q=${query}%20lyrics`;
}

/** Highlight the lyrics line matching playback position `pos` (seconds). */
function updateLyricHighlight(pos) {
  const lines = app.lyricsLines;
  if (!lines.length || typeof pos !== "number") return;
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].t <= pos + 0.25) idx = i;
    else break;
  }
  if (idx === app.activeLyricsIdx) return;
  const kids = el.lyricsBody.children;
  if (app.activeLyricsIdx >= 0 && kids[app.activeLyricsIdx]) {
    kids[app.activeLyricsIdx].classList.remove("active");
  }
  app.activeLyricsIdx = idx;
  if (idx < 0 || !kids[idx]) return;
  const lineEl = kids[idx];
  lineEl.classList.add("active");
  // Keep the active line in view inside the scrollable lyrics body.
  const body = el.lyricsBody;
  const top = lineEl.offsetTop - body.offsetTop;
  if (top < body.scrollTop || top > body.scrollTop + body.clientHeight - 28) {
    body.scrollTop = Math.max(0, top - body.clientHeight / 2);
  }
}

/* ---- Focus Mode (v2.0) ---- */

/** Toggle Focus Mode: hides queue/suggestions/stream/history/volume controls. */
function applyFocusMode(on) {
  el.roomView.classList.toggle("focus-mode", on);
  el.btnFocus.setAttribute("aria-pressed", on ? "true" : "false");
  el.btnFocus.classList.toggle("active", on);
  try { localStorage.setItem(FOCUS_MODE_KEY, on ? "1" : "0"); } catch { /* ignore */ }
}

el.btnFocus.addEventListener("click", () => {
  applyFocusMode(!el.roomView.classList.contains("focus-mode"));
});

/* ---- keyboard shortcuts (v2.0) ---- */

// M = Mute, S = Snap to Host, 1-9 = the nine emoji reactions. Ignored while
// typing in a form field or when modifier keys are held.
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const ae = document.activeElement;
  if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;
  if (el.roomView.hidden) return; // shortcuts only apply inside a room
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (key === "m") {
    el.btnMute.click();
  } else if (key === "s") {
    el.btnSnap.click();
  } else if (key >= "1" && key <= "9") {
    const idx = Number(key) - 1;
    if (idx < ALLOWED_REACTIONS.length) sendReaction(ALLOWED_REACTIONS[idx]);
  }
});

/* ---- per-user sender mute (v2.0) ---- */

/** Load the locally-muted nicknames from localStorage. */
function loadMutedUsers() {
  try {
    const raw = JSON.parse(localStorage.getItem(MUTED_USERS_KEY) || "[]");
    return new Set(
      Array.isArray(raw)
        ? raw.filter((n) => typeof n === "string" && n.trim()).map((n) => n.trim().toLowerCase())
        : []
    );
  } catch { return new Set(); }
}

app.mutedUsers = loadMutedUsers();

/** True when `name` has been locally muted by this listener. */
function isUserMuted(name) {
  return typeof name === "string" && name.trim() !== "" && app.mutedUsers.has(name.trim().toLowerCase());
}

/** Mute/unmute a nickname locally and persist the list. */
function toggleUserMute(name) {
  if (typeof name !== "string" || !name.trim()) return;
  const key = name.trim().toLowerCase();
  if (app.mutedUsers.has(key)) app.mutedUsers.delete(key);
  else app.mutedUsers.add(key);
  try { localStorage.setItem(MUTED_USERS_KEY, JSON.stringify([...app.mutedUsers])); } catch { /* ignore */ }
}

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
  if (ios) {
    el.installBannerText.textContent = "Install StreamSync as an app: tap Share (↑) at the bottom of Safari, then Add to Home Screen.";
    el.installBanner.hidden = false;
  } else if (/Firefox/i.test(ua)) {
    el.installBannerText.textContent = "Install StreamSync as an app: tap Menu (⋮) → More → Add app to Home screen.";
    el.installBanner.hidden = false;
  } else {
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstall = e;
      el.installBannerText.textContent = "Install StreamSync on your Home Screen (tip: use Firefox on Android for simultaneous stream + music audio).";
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
