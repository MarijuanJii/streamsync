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
// Mirrors DIRECTORY_TAGS in shared/protocol.ts.
const DIRECTORY_TAGS = ["chill", "lofi", "synthwave", "hiphop", "pop", "rock", "metal", "electronic", "indie", "jazz", "classical", "gaming", "phonk", "variety"];

// Mirrors tagLabel() in plugin/stream-sync/types.ts: clean labels with a subtle icon.
const TAG_LABELS = new Map([
  ["chill", "🎧 Chill"],
  ["lofi", "📚 Lo-fi / Study"],
  ["synthwave", "🌆 Synthwave"],
  ["hiphop", "🎤 Hip-Hop"],
  ["pop", "✨ Pop"],
  ["rock", "🎸 Rock"],
  ["metal", "🤘 Metal"],
  ["electronic", "🎛️ Electronic"],
  ["indie", "🌿 Indie"],
  ["jazz", "🎷 Jazz / Soul"],
  ["classical", "🎻 Classical"],
  ["gaming", "🎮 Gaming / OST"],
  ["phonk", "🔊 Phonk / Bass"],
  ["variety", "🎲 Variety"],
]);

// Legacy directory slugs from before the tag expansion. Rooms listed with an
// old tag keep it in directory.json until their host re-checks in, so map
// them onto the current tags for filtering and display.
const LEGACY_DIRECTORY_TAGS = new Map([
  ["study", "lofi"],
  ["hip-hop", "hiphop"],
  ["hip hop", "hiphop"],
  ["hip_hop", "hiphop"],
]);

function normalizeDirectoryTag(tag) {
  return typeof tag === "string" ? (LEGACY_DIRECTORY_TAGS.get(tag) ?? tag) : tag;
}

function tagLabelFor(tag) {
  const normalized = normalizeDirectoryTag(tag);
  const label = typeof normalized === "string" ? TAG_LABELS.get(normalized) : undefined;
  if (label) return label;
  const spaced = String(normalized ?? "").replace(/-/g, " ");
  return spaced.length > 0 ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : spaced;
}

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

const POLL_INTERVAL_MS = 3000;          // relay-side POLL_INTERVAL_MS
const PING_INTERVAL_MS = 20000;         // RTT clock-sync cadence
const WS_RECONNECT_MIN_MS = 1000;
const WS_RECONNECT_MAX_MS = 30000;

// Drift-correction tiers (seconds of |drift|).
const DRIFT_IGNORE_S = 1.5;             // below: ignore / restore normal rate
const DRIFT_SEEK_S = 4.0;               // above: hard seek to host position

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

/* ------------------------------------------------------ clock sync (WS) */

function sendPing() {
  if (!app.ws || app.ws.readyState !== WebSocket.OPEN) return;
  const t0 = Date.now();
  try {
    app.ws.send(JSON.stringify({ type: "ping", t0 }));
  } catch { /* socket closing; ignore */ }
}

function handlePong(msg) {
  // msg.t0 echoes our sent timestamp (or null); server_stamp is server ms.
  const t0 = typeof msg.t0 === "number" ? msg.t0 : Date.now();
  const serverStamp = typeof msg.server_stamp === "number" ? msg.server_stamp : Date.now();
  const rtt = Date.now() - t0;
  // clock_offset = server_time - (t_send + rtt/2)  (matches bridge/src/index.ts)
  app.clockOffsetMs = serverStamp - (t0 + rtt / 2);
}

function serverNow() {
  return Date.now() + app.clockOffsetMs;
}

/* ----------------------------------------------------------- WS session */

function connectWs() {
  if (!app.room) return;
  teardownWs();

  let ws;
  try {
    ws = new WebSocket(roomWsUrl(app.relayOrigin, app.room));
  } catch (err) {
    setConn("error", "WS URL invalid");
    scheduleReconnect();
    return;
  }
  app.ws = ws;

  ws.addEventListener("open", () => {
    if (app.ws !== ws) return;
    app.wsConnected = true;
    app.wsRetries = 0;
    setConn("live", "Live · WebSocket");
    stopPolling(); // WS is authoritative; drop the HTTP fallback loop
    sendPing();
    app.pingTimer = setInterval(sendPing, PING_INTERVAL_MS);
  });

  ws.addEventListener("message", (event) => {
    if (app.ws !== ws) return;
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return; // relay may send plain text "pong"
    }
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "pong") {
      handlePong(msg);
      return;
    }
    if (msg.type === "reaction") {
      handleReaction(msg);
      return;
    }
    if (msg.type === "state" || typeof msg.video_id === "string") {
      applyStatePacket(msg);
    }
  });

  ws.addEventListener("close", () => {
    if (app.ws !== ws) return;
    app.wsConnected = false;
    app.ws = null;
    clearInterval(app.pingTimer);
    app.pingTimer = null;
    if (app.room) {
      setConn("connecting", "Reconnecting…");
      startPolling(); // keep the UI fresh while WS is down
      scheduleReconnect();
    }
  });

  ws.addEventListener("error", () => { /* close event follows */ });
}

function teardownWs() {
  clearInterval(app.pingTimer);
  app.pingTimer = null;
  const ws = app.ws;
  app.ws = null;
  app.wsConnected = false;
  if (ws) {
    ws.onclose = ws.onerror = ws.onmessage = ws.onopen = null;
    try { ws.close(); } catch { /* already gone */ }
  }
}

function scheduleReconnect() {
  const delay = Math.min(WS_RECONNECT_MAX_MS, WS_RECONNECT_MIN_MS * 2 ** app.wsRetries);
  app.wsRetries += 1;
  setTimeout(() => { if (app.room) connectWs(); }, delay);
}

/* -------------------------------------------------- HTTP poll fallback */

async function fetchStateJson() {
  const url = stateJsonUrl(app.relayOrigin, app.room) + "?t=" + Date.now(); // bust max-age=2 cache
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    if (app.relayOrigin === DEFAULT_RELAY_ORIGIN && isPlatformDailyLimit429(res.status, bodyText)) {
      showQuotaWarning();
    }
    throw new Error("state.json HTTP " + res.status);
  }
  return res.json();
}

async function pollOnce() {
  const room = app.room; // v2.0 audit fix: drop results if the room changed mid-request
  if (!room) return;
  try {
    const packet = await fetchStateJson();
    if (app.room !== room) return; // left/rejoined while this poll was in flight
    applyStatePacket(packet);
    hideQuotaWarning(); // relay answered again — the daily limit is not blocking us
    setConn(app.wsConnected ? "live" : "poll", app.wsConnected ? "Live · WebSocket" : "Polling");
    // Keep listener count fresh via the ping endpoint (returns { ok, listeners }).
    try {
      const res = await fetch(app.relayOrigin + "/rooms/" + encodeURIComponent(app.room) + "/ping", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (res.ok) {
        const j = await res.json();
        if (j && typeof j.listeners === "number") updateListenerBadge(j.listeners);
      } else if (app.relayOrigin === DEFAULT_RELAY_ORIGIN) {
        const bodyText = await res.text().catch(() => "");
        if (isPlatformDailyLimit429(res.status, bodyText)) showQuotaWarning();
      }
    } catch { /* non-fatal */ }
  } catch (err) {
    if (app.room !== room) return; // left the room — don't flag errors on the lobby view
    setConn("error", "Cannot reach relay");
  }
}

function startPolling() {
  stopPolling();
  pollOnce();
  app.pollTimer = setInterval(pollOnce, POLL_INTERVAL_MS);
}

function stopPolling() {
  clearInterval(app.pollTimer);
  app.pollTimer = null;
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

/** Render the collaborative Up-Next Queue card (v1.4). */
function renderQueue(p) {
  const allow = p.allow_queue === true;
  const items = Array.isArray(p.queue) ? p.queue : [];
  el.queueCard.hidden = !(allow || items.length > 0);
  el.queueForm.hidden = !allow;
  el.queueEmpty.hidden = items.length > 0;
  el.queueList.textContent = "";
  for (const item of items) {
    const li = document.createElement("li");
    li.className = "queue-item";

    const meta = document.createElement("div");
    meta.className = "queue-meta";
    const titleEl = document.createElement("span");
    titleEl.className = "queue-title";
    titleEl.textContent = item.title || item.video_id;
    meta.appendChild(titleEl);
    if (item.artist) {
      const artistEl = document.createElement("span");
      artistEl.className = "queue-sub";
      artistEl.textContent = item.artist;
      meta.appendChild(artistEl);
    }
    // v2.0: clickable sender badge — click to locally mute/unmute the nickname.
    if (item.added_by) {
      const muted = isUserMuted(item.added_by);
      const senderBtn = document.createElement("button");
      senderBtn.type = "button";
      senderBtn.className = "queue-sender" + (muted ? " sender-muted" : "");
      senderBtn.textContent = (muted ? "🔇 added by " : "added by ") + item.added_by;
      senderBtn.title = muted
        ? "Click to unmute " + item.added_by
        : "Click to locally mute " + item.added_by;
      senderBtn.addEventListener("click", () => {
        toggleUserMute(item.added_by);
        if (app.lastPacket) renderQueue(app.lastPacket); // re-render with new state
      });
      meta.appendChild(senderBtn);
    }

    const voteBtn = document.createElement("button");
    voteBtn.type = "button";
    voteBtn.className = "queue-vote";
    voteBtn.textContent = "▲ " + (item.votes || 0);
    voteBtn.disabled = !allow;
    voteBtn.title = allow ? "Upvote this track" : "Voting is off";
    if (allow) {
      voteBtn.addEventListener("click", () => {
        if (!app.ws || app.ws.readyState !== WebSocket.OPEN) return;
        app.ws.send(JSON.stringify({ type: "queue_vote", id: item.id }));
      });
    }

    li.appendChild(meta);
    li.appendChild(voteBtn);
    el.queueList.appendChild(li);
  }
}

/* ------------------------------------------ session history (v1.9) */

const SESSION_HISTORY_CAP = 100;
// v2.3: a track must stay the active video_id for at least this long before it
// counts as "played" — skips brief passes through a track while scrubbing.
const SESSION_TRACK_DEBOUNCE_MS = 4000;

/**
 * v1.9: record a played track in the per-session history. Called on every
 * state packet — consecutive duplicates of the same video_id are skipped,
 * and a stored entry with missing metadata is backfilled once it arrives.
 * v2.3: new tracks are debounced — they must remain the active video_id for
 * SESSION_TRACK_DEBOUNCE_MS before being recorded.
 */
function recordSessionTrack(p) {
  const videoId = p && p.video_id;
  if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    app.pendingSessionTrack = null; // host idle / no track — drop any pending entry
    return;
  }
  const head = app.sessionHistory[0];
  if (head && head.video_id === videoId) {
    // Backfill metadata if the first packet for this track lacked it.
    if (!head.title && p.title) head.title = p.title;
    if (!head.artist && p.artist) head.artist = p.artist;
    app.pendingSessionTrack = null;
    return;
  }
  const pending = app.pendingSessionTrack;
  if (!pending || pending.video_id !== videoId) {
    // First packet for a new track — start (or restart) the debounce window.
    app.pendingSessionTrack = {
      video_id: videoId,
      title: p.title || "",
      artist: p.artist || "",
      since: Date.now(),
    };
    return;
  }
  // Backfill metadata while waiting out the debounce window.
  if (!pending.title && p.title) pending.title = p.title;
  if (!pending.artist && p.artist) pending.artist = p.artist;
  if (Date.now() - pending.since < SESSION_TRACK_DEBOUNCE_MS) return;
  app.pendingSessionTrack = null;
  app.sessionHistory.unshift({
    video_id: pending.video_id,
    title: pending.title,
    artist: pending.artist,
    played_at: Date.now(),
  });
  if (app.sessionHistory.length > SESSION_HISTORY_CAP) {
    app.sessionHistory.length = SESSION_HISTORY_CAP;
  }
  renderSessionHistory();
}

/** v1.9: render the Session History card (hidden until the first track). */
function renderSessionHistory() {
  const items = app.sessionHistory;
  el.sessionHistoryCard.hidden = items.length === 0;
  el.sessionHistoryList.textContent = "";
  for (const item of items) {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = "https://music.youtube.com/watch?v=" + encodeURIComponent(item.video_id);
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    const title = item.title || item.video_id;
    a.textContent = item.artist ? item.artist + " — " + title : title;
    li.appendChild(a);
    el.sessionHistoryList.appendChild(li);
  }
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

/* --------------------------------------------- live stream embed (v1.6) */

const STREAM_HOSTS = new Set(["twitch.tv","www.twitch.tv","m.twitch.tv","youtube.com","www.youtube.com","m.youtube.com","youtu.be","kick.com","www.kick.com","m.kick.com"]);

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

/** v1.8: canonical "watch on <platform>" URL for the currently embedded stream. */
function jumpUrlFor(parsed) {
  if (!parsed) return null;
  if (parsed.kind === "twitch") return "https://twitch.tv/" + encodeURIComponent(parsed.value) + (isIosDevice() ? "?muted=true" : "");
  if (parsed.kind === "youtube") return "https://www.youtube.com/watch?v=" + encodeURIComponent(parsed.value);
  if (parsed.kind === "kick") return "https://kick.com/" + encodeURIComponent(parsed.value);
  return null;
}

/** v1.8: show exactly one platform jump button matching the active stream. */
function updateJumpButtons() {
  const url = jumpUrlFor(app.streamParsed);
  const kind = app.streamParsed ? app.streamParsed.kind : null;
  el.btnWatchTwitch.hidden = !(kind === "twitch" && url);
  el.btnWatchYoutube.hidden = !(kind === "youtube" && url);
  el.btnWatchKick.hidden = !(kind === "kick" && url);
  if (url) {
    el.btnWatchTwitch.href = url;
    el.btnWatchYoutube.href = url;
    el.btnWatchKick.href = url;
  } else {
    el.btnWatchTwitch.href = "#";
    el.btnWatchYoutube.href = "#";
    el.btnWatchKick.href = "#";
  }
  // v1.9: Twitch-specific off-screen pause tip (only for Twitch embeds).
  el.streamTwitchTip.hidden = kind !== "twitch";
}

/** Parse a supported https stream URL into { kind, value } or null. */
function parseStreamUrl(raw) {
  let u;
  try {
    const rawStr = String(raw || "").trim(); const extracted = (rawStr.match(/https:\/\/[^\s<>"'`]+/i) || [rawStr])[0]; u = new URL(extracted);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !STREAM_HOSTS.has(u.hostname.toLowerCase())) return null;
  const segs = u.pathname.split("/").filter(Boolean);

  if (u.hostname.endsWith("twitch.tv")) {
    const ch = segs[0] && /^[A-Za-z0-9_]{2,25}$/.test(segs[0]) ? segs[0] : null;
    return ch ? { kind: "twitch", value: ch } : null;
  }

  if (u.hostname === "youtu.be") {
    const id = segs[0] && VIDEO_ID_RE.test(segs[0]) ? segs[0] : null;
    return id ? { kind: "youtube", value: id } : null;
  }
  if (u.hostname.endsWith("youtube.com")) {
    let id = null;
    if (segs[0] === "watch") id = u.searchParams.get("v");
    else if (segs[0] === "live") id = segs[1];
    id = id && VIDEO_ID_RE.test(id) ? id : null;
    return id ? { kind: "youtube", value: id } : null;
  }

  // kick.com/<channel>
  const ch = segs[0] && /^[A-Za-z0-9_-]{2,30}$/.test(segs[0]) ? segs[0] : null;
  return ch ? { kind: "kick", value: ch } : null;
}

function setStreamBodyVisible(visible) {
  el.streamBody.hidden = !visible;
  el.btnStreamCollapse.setAttribute("aria-expanded", visible ? "true" : "false");
  el.btnStreamCollapse.textContent = visible ? "Hide" : "Show";
}

function isIosDevice() {
  return /iPhone|iPad|iPod/i.test(navigator.userAgent || "") || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/** Show the embed card and load a stream URL. Returns true on success. */
function loadStream(raw, override) {
  const parsed = parseStreamUrl(raw);
  if (!parsed) {
    el.streamMsg.textContent =
      "Unsupported or invalid URL — use an https:// link from Twitch, YouTube Live, or Kick.";
    return false;
  }
  app.streamParsed = parsed;
  app.streamOverride = override === true;

  const parent = encodeURIComponent(location.hostname);
  let videoSrc;
  el.streamChatRow.hidden = true;
  el.chkStreamChat.checked = false;
  setStreamChatVisible(false);
  el.streamKickChat.hidden = true;

  if (parsed.kind === "twitch") {
    videoSrc = "https://player.twitch.tv/?channel=" + encodeURIComponent(parsed.value) + "&parent=" + parent + (isIosDevice() ? "&muted=true" : "");
    el.streamChatRow.hidden = false; // Twitch + YouTube get the chat toggle
  } else if (parsed.kind === "youtube") {
    videoSrc = "https://www.youtube-nocookie.com/embed/" + parsed.value + "?autoplay=1&playsinline=1" + (isIosDevice() ? "&mute=1" : "");
    el.streamChatRow.hidden = false;
  } else {
    videoSrc = "https://player.kick.com/" + encodeURIComponent(parsed.value);
    // Kick has no embeddable chat: one-tap popout link instead.
    el.streamKickChat.href = "https://kick.com/popout/" + encodeURIComponent(parsed.value) + "/chat";
    el.streamKickChat.hidden = false;
  }

  el.streamVideo.src = videoSrc;
  el.streamEmbedWrap.hidden = false;
  el.streamUrlInput.value = String(raw || "").trim();
  el.streamMsg.textContent = "";
  el.streamCard.hidden = false;
  setStreamBodyVisible(true);
  updateJumpButtons();
  maybeShowMobileBanner();
  return true;
}

/** Toggle the Twitch/YouTube chat iframe. */
function setStreamChatVisible(visible) {
  const parsed = app.streamParsed;
  if (!parsed || (parsed.kind !== "twitch" && parsed.kind !== "youtube")) return;
  if (visible) {
    const parent = encodeURIComponent(location.hostname);
    el.streamChat.src = parsed.kind === "twitch"
      ? "https://www.twitch.tv/embed/" + encodeURIComponent(parsed.value) + "/chat?parent=" + parent + "&darkpopout"
      : "https://www.youtube.com/live_chat?v=" + parsed.value + "&embed_domain=" + parent;
    el.streamChatWrap.hidden = false;
  } else {
    el.streamChat.src = "about:blank"; // unload so chat audio stops
    el.streamChatWrap.hidden = true;
  }
}

/** Mobile dual-audio guidance, shown when a stream embed is loaded. */
function maybeShowMobileBanner() {
  const ua = navigator.userAgent || "";
  let msg = null;
  if (isIosDevice()) {
    msg = "iPhone/iPad browsers play one audio stream at a time — video started muted so your synced music keeps playing. To hear both, join the host's Discord voice channel on your phone, or play the stream audio on a PC/TV while listening to music here.";
  } else if (/Android/i.test(ua) && !/Firefox/i.test(ua)) {
    msg = "Chrome on Android only plays one audio source at a time — open this page in Firefox for simultaneous stream + music audio, or mute the stream video.";
  }
  el.streamMobileBanner.hidden = !msg;
  if (msg) (el.streamMobileText || el.streamMobileBanner).textContent = msg;
}

/** Clear the embed card back to its pristine state. */
function resetStreamUI() {
  app.streamParsed = null;
  app.appliedStreamUrl = null;
  app.streamOverride = false;
  el.streamCard.hidden = true;
  document.body.classList.remove("theater-mode");
  if (el.btnStreamTheater) { el.btnStreamTheater.classList.remove("active"); el.btnStreamTheater.setAttribute("aria-pressed", "false"); }
  updateJumpButtons();
  el.streamVideo.src = "about:blank";
  el.streamChat.src = "about:blank";
  el.streamEmbedWrap.hidden = true;
  el.streamChatWrap.hidden = true;
  el.streamChatRow.hidden = true;
  el.chkStreamChat.checked = false;
  el.streamKickChat.hidden = true;
  el.streamMobileBanner.hidden = true;
  el.streamUrlInput.value = "";
  el.streamMsg.textContent = "";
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

/** Estimated host position right now (seconds). */
function targetPosFor(p) {
  if (!p || typeof p.pos !== "number" || !Number.isFinite(p.pos)) return null;
  if (p.is_playing === false || p.status !== "live") return Math.max(0, p.pos);
  const elapsed = (serverNow() - p.server_stamp) / 1000;
  // A missing/non-finite server_stamp or clock offset must never poison the
  // target with NaN: every drift comparison in syncToPacket would then be
  // false and sync would silently stop (pause/resume keep working because
  // they run before any drift math). Fall back to the raw packet position —
  // at worst the drift estimate includes the packet's age (<= ~2.5s), which
  // still lets large host seeks trigger the hard-seek tier.
  if (!Number.isFinite(elapsed)) return Math.max(0, p.pos);
  return Math.max(0, p.pos + elapsed);
}

/**
 * Three-tier drift correction:
 *   |drift| < 1.5s            -> ignore
 *   1.5s <= |drift| <= 4.0s   -> 0.95x / 1.05x rate nudge until <= 0.35s
 *   |drift| > 4.0s            -> hard seek
 */
function syncToPacket(p, forceSeek) {
  if (!app.player || !app.ytReady || !p) return;
  const target = targetPosFor(p);
  if (target === null) return;

  const shouldPlay = p.is_playing !== false && p.status === "live";
  if (!shouldPlay) {
    // Host paused: pause once and stay paused. Never call seekTo() or playVideo()
    // automatically while paused (seekTo auto-resumes YT IFrame playback).
    try {
      if (app.player.getPlaybackRate && app.player.getPlaybackRate() !== 1) app.player.setPlaybackRate(1);
      const st = app.player.getPlayerState ? app.player.getPlayerState() : -1;
      const YT_PAUSED = window.YT?.PlayerState?.PAUSED ?? 2;
      const YT_CUED = window.YT?.PlayerState?.CUED ?? 5;
      if (st !== YT_PAUSED && st !== YT_CUED) {
        try { app.player.pauseVideo(); } catch { /* ignore */ }
      }
      if (forceSeek) {
        app.lastSeekAt = Date.now();
        app.player.seekTo(target, false);
        try { app.player.pauseVideo(); } catch { /* ignore */ }
      }
    } catch {}
    el.driftStatus.textContent = p.status === "ad_break" ? "Host on ad break" : (p.status === "paused" ? "Host paused" : "");
    return;
  }
  const st = app.player.getPlayerState ? app.player.getPlayerState() : -1;
  const YT_PLAYING = window.YT?.PlayerState?.PLAYING ?? 1;
  const YT_BUFFERING = window.YT?.PlayerState?.BUFFERING ?? 3;
  if (st !== YT_PLAYING && st !== YT_BUFFERING && st !== -1) {
    try { app.player.playVideo(); } catch {}
  }
  // No early return while BUFFERING: the IFrame API can report a stale
  // BUFFERING state (after seeks, ad breaks or background-tab throttling)
  // even while the player is actually running. Returning here froze every
  // non-forced sync — host seeks and drift correction never applied while
  // pause/resume (which run above / pass forceSeek) kept working. The drift
  // math below is safe during buffering, and the 3.5s lastSeekAt throttle
  // already paces any re-seek.

  let current;
  try { current = app.player.getCurrentTime(); } catch { return; }
  if (!Number.isFinite(current)) return;

  const drift = current - target; // + means we're ahead of the host
  const abs = Math.abs(drift);

  el.driftStatus.textContent = abs < DRIFT_IGNORE_S && !forceSeek
    ? "In sync (" + (drift >= 0 ? "+" : "") + drift.toFixed(2) + "s)"
    : "";

  const now = Date.now();
  if (forceSeek || (abs > DRIFT_SEEK_S && now - (app.lastSeekAt || 0) > 3500)) {
    app.lastSeekAt = now;
    try { app.player.seekTo(target, true); } catch { /* ignore */ }
    el.driftStatus.textContent = "Resynced to host (" + (drift >= 0 ? "+" : "") + drift.toFixed(2) + "s)";
    return;
  }

  if (abs >= DRIFT_IGNORE_S) {
    // Nudge playback rate: ahead -> slow down (0.95x), behind -> speed up (1.05x).
    const rate = drift > 0 ? 0.95 : 1.05;
    try { app.player.setPlaybackRate(rate); } catch { /* ignore */ }
    el.driftStatus.textContent = "Adjusting (" + (drift >= 0 ? "+" : "") + drift.toFixed(2) + "s)…";
  } else {
    // Back within the ignore band: restore normal rate if we nudged it.
    try {
      if (app.player.getPlaybackRate && app.player.getPlaybackRate() !== 1) app.player.setPlaybackRate(1);
    } catch { /* ignore */ }
  }
}

/* ------------------------------------------------- MediaSession metadata */

function updateMediaSession(p, title, artist) {
  if (!("mediaSession" in navigator)) return;
  try {
    if (p && p.video_id) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: title || "StreamSync",
        artist: artist || "",
        album: app.room ? "Room: " + app.room : "StreamSync",
        artwork: [
          { src: "https://i.ytimg.com/vi/" + p.video_id + "/mqdefault.jpg", sizes: "320x180", type: "image/jpeg" },
        ],
      });
    }
  } catch { /* MediaMetadata unsupported */ }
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

/* ------------------------------------------------------ YouTube IFrame */

function loadYouTubeApi() {
  return new Promise((resolve, reject) => {
    if (window.YT && window.YT.Player) { resolve(); return; }
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prev === "function") prev();
      resolve();
    };
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    tag.onerror = () => reject(new Error("Failed to load YouTube IFrame API"));
    document.head.appendChild(tag);
  });
}

function createPlayer() {
  return new Promise((resolve, reject) => {
    let settled = false;
    const player = new YT.Player("yt-player", {
      width: "100%",
      height: "100%",
      playerVars: {
        autoplay: 0,
        controls: 0,
        disablekb: 1,
        fs: 0,
        modestbranding: 1,
        playsinline: 1,
        rel: 0,
        origin: location.origin,
      },
      events: {
        onReady: () => {
          if (settled) return;
          settled = true;
          app.player = player;
          app.ytReady = true;
          resolve(player);
        },
        onError: (e) => handleYouTubeError(e && e.data),
        onStateChange: (e) => {
          // v2.2.2: seekTo(t, true) auto-resumes a paused player in the YT IFrame
          // API; while the host is paused, re-pause that late resume so the 500ms
          // drift sync can't ping-pong play/pause with us.
          const pk = app.lastPacket;
          const hostPaused = !!pk && (pk.is_playing === false || pk.status !== "live");
          if (hostPaused && e && e.data === (window.YT?.PlayerState?.PLAYING ?? 1) && app.player) {
            try { app.player.pauseVideo(); } catch { /* player busy */ }
          } else if (!hostPaused && e && e.data === (window.YT?.PlayerState?.PLAYING ?? 1) && pk) {
            syncToPacket(pk, false);
          }
          updateAudioPill(); // v1.9: keep the audio pill fresh
        },
      },
    });
    // Safety net in case onReady never fires.
    setTimeout(() => { if (!settled) { settled = true; reject(new Error("YT player init timeout")); } }, 15000);
  });
}

function handleYouTubeError(code) {
  // 101 / 150: embedding disabled by the uploader. Mark the banner with the
  // blocked video id so the StreamSync extension (content-web.js) can offer a
  // "Continue in Extension" handoff button for this exact track. v2.4 also
  // stamps room + relay so the extension can configure Listener mode itself.
  if (code === 101 || code === 150) {
    if (app.currentVideoId) {
      el.embedWarning.dataset.videoId = app.currentVideoId;
      if (app.room) el.embedWarning.dataset.room = app.room;
      if (app.relayOrigin) el.embedWarning.dataset.relay = app.relayOrigin;
    }
    el.embedWarning.hidden = false;
    maybeAutoHandoff(); // v2.4: automatic handoff (on by default), once per videoId
    return;
  }
  const names = {
    2: "Invalid video ID in request.",
    5: "HTML5 player error.",
    100: "Video not found or private.",
  };
  el.driftStatus.textContent = "YouTube error " + code + (names[code] ? ": " + names[code] : ".");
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

/* ------------------------------------------------------------- directory */

async function loadDirectory() {
  el.directoryMsg.textContent = "Loading…";
  try {
    const res = await fetch(app.relayOrigin + "/directory.json?t=" + Date.now(), { cache: "no-store" });
    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      if (app.relayOrigin === DEFAULT_RELAY_ORIGIN && isPlatformDailyLimit429(res.status, bodyText)) {
        showQuotaWarning();
      }
      throw new Error("HTTP " + res.status);
    }
    const data = await res.json();
    app.directoryRooms = Array.isArray(data.rooms) ? data.rooms : [];
    el.directoryMsg.textContent = "";
    renderDirectory();
  } catch {
    el.directoryMsg.textContent = "Could not load the directory.";
    renderDirectory();
  }
}

function renderDirectory() {
  let rooms = app.directoryRooms.slice();
  if (app.activeTag) rooms = rooms.filter((r) => normalizeDirectoryTag(r.tag) === app.activeTag);
  const q = (app.searchQuery || "").trim().toLowerCase();
  if (q) rooms = rooms.filter((r) => [r.room, r.title, r.artist, tagLabelFor(r.tag)].some((v) => String(v || "").toLowerCase().includes(q)));
  if (app.sortBy === "popular") {
    rooms.sort((a, b) => (b.listeners || 0) - (a.listeners || 0));
  } else {
    rooms.sort((a, b) => (b.started_at || 0) - (a.started_at || 0));
  }

  el.roomList.textContent = "";
  if (!rooms.length) {
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent = "No rooms right now — be the first to start one from Pear Desktop!";
    el.roomList.appendChild(p);
    return;
  }

  for (const room of rooms) {
    const card = document.createElement("div");
    card.className = "room-card";

    const top = document.createElement("div");
    top.className = "room-card-top";
    const name = document.createElement("span");
    name.className = "room-card-name";
    name.textContent = room.room;
    top.appendChild(name);
    if (room.verified) {
      const v = document.createElement("span");
      v.className = "verified";
      v.textContent = "✓";
      v.title = "Verified host";
      top.appendChild(v);
    }
    card.appendChild(top);

    const meta = document.createElement("div");
    meta.className = "room-card-meta";
    if (room.tag) {
      const tag = document.createElement("span");
      tag.className = "tag-chip";
      tag.textContent = tagLabelFor(room.tag);
      meta.appendChild(tag);
    }
    const status = document.createElement("span");
    const dot = document.createElement("span");
    dot.className = "status-dot status-" + (room.status === "live" || room.status === "ad_break" ? room.status : "idle");
    status.appendChild(dot);
    status.appendChild(document.createTextNode(room.status === "ad_break" ? "ad break" : (room.status || "idle")));
    meta.appendChild(status);
    if (typeof room.listeners === "number") {
      const lis = document.createElement("span");
      lis.textContent = room.listeners + " listening";
      meta.appendChild(lis);
    }
    card.appendChild(meta);

    if (room.now_playing) {
      const now = document.createElement("div");
      now.className = "room-card-now";
      now.textContent = "♪ " + room.now_playing;
      card.appendChild(now);
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn";
    btn.textContent = "Join";
    btn.addEventListener("click", () => {
      // Directory entries may point at another relay (multi-relay setups).
      const origin = room.relay_url ? validateRelayOrigin(room.relay_url) : null;
      enterRoom(room.room, origin || app.relayOrigin);
    });
    card.appendChild(btn);

    el.roomList.appendChild(card);
  }
}

function renderTagChips() {
  el.tagChips.textContent = "";
  const all = document.createElement("button");
  all.type = "button";
  all.className = "chip" + (app.activeTag === null ? " active" : "");
  all.textContent = "All";
  all.addEventListener("click", () => { app.activeTag = null; renderTagChips(); renderDirectory(); });
  el.tagChips.appendChild(all);

  for (const tag of DIRECTORY_TAGS) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip" + (app.activeTag === tag ? " active" : "");
    chip.textContent = tagLabelFor(tag);
    chip.addEventListener("click", () => { app.activeTag = tag; renderTagChips(); renderDirectory(); });
    el.tagChips.appendChild(chip);
  }
}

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

/* ------------------------------------------------- host volume follow */

// v1.5: opt-in "Follow Host Volume" — scales playback under a personal
// ceiling whenever the relay reports host_volume, ramped over ~300ms.

function clamp01(v) {
  return Math.min(1, Math.max(0, v));
}

/** Effective target volume (0..1) for the latest packet + local prefs. */
function followTargetVolume(p) {
  const ceiling = clamp01(app.maxVolumePct / 100);
  if (!app.followHostVolume) return ceiling;
  const hv = p && typeof p.host_volume === "number" && Number.isFinite(p.host_volume)
    ? clamp01(p.host_volume)
    : 1;
  return clamp01(ceiling * hv);
}

/** Smoothly ramps app.player volume toward `target` (0..1) over ~300ms. */
function rampPlayerVolume(target) {
  if (app.volumeRampTimer) {
    clearInterval(app.volumeRampTimer);
    app.volumeRampTimer = null;
  }
  if (!app.player || !app.ytReady) return;
  let current;
  try { current = app.player.getVolume() / 100; } catch { current = target; }
  if (!Number.isFinite(current)) current = target;
  const clamped = clamp01(target);
  const delta = clamped - current;
  if (Math.abs(delta) < 0.005) {
    try { app.player.setVolume(Math.round(clamped * 100)); } catch { /* ignore */ }
    return;
  }
  const steps = 6; // ~300ms at 50ms intervals
  let step = 0;
  app.volumeRampTimer = setInterval(() => {
    if (!app.player || !app.ytReady) {
      clearInterval(app.volumeRampTimer);
      app.volumeRampTimer = null;
      return;
    }
    step += 1;
    const t = Math.min(1, step / steps);
    try {
      app.player.setVolume(Math.round(clamp01(current + delta * t) * 100));
    } catch { /* ignore */ }
    if (t >= 1 && app.volumeRampTimer) {
      clearInterval(app.volumeRampTimer);
      app.volumeRampTimer = null;
    }
  }, 50);
}

/** Applies host-volume following for the latest packet (no-op until ready). */
function applyHostVolume(p) {
  if (!app.player || !app.ytReady) return; // re-applied after unlock
  const target = followTargetVolume(p);
  if (app.lastFollowTarget !== null && Math.abs(app.lastFollowTarget - target) < 0.005) return;
  app.lastFollowTarget = target;
  rampPlayerVolume(target);
}

function stopVolumeRamp() {
  if (app.volumeRampTimer) {
    clearInterval(app.volumeRampTimer);
    app.volumeRampTimer = null;
  }
  app.lastFollowTarget = null;
}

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

async function joinRandomRoom(excludeCurrent = false) {
  if (!app.directoryRooms.length) await loadDirectory();
  const live = app.directoryRooms.filter((r) => r.status === "live" && (!excludeCurrent || r.room !== app.room));
  const fallback = app.directoryRooms.filter((r) => !excludeCurrent || r.room !== app.room);
  const pool = live.length ? live : fallback;
  if (!pool.length) {
    if (excludeCurrent) alert("No other public rooms live right now.");
    else el.directoryMsg.textContent = "No rooms to join right now.";
    return;
  }
  const pick = pool[Math.floor(Math.random() * pool.length)];
  const origin = pick.relay_url ? validateRelayOrigin(pick.relay_url) : null;
  enterRoom(pick.room, origin || app.relayOrigin);
}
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
