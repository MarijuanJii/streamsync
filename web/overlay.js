/**
 * StreamSync OBS browser-source overlay (v1.7).
 *
 * Read-only and DISPLAY-ONLY: this page never loads YouTube audio or iframes
 * (DMCA-safe). It renders room state published by the host plugin:
 *   GET  <relay>/rooms/:room/state.json -> RoomStatePacket (poll fallback)
 *   WS   <relay>/rooms/:room/ws         -> { type:"state"|"reaction", ... }
 *
 * Query params: ?room=<id>&relay=<origin>&theme=dark|light&reactions=1&queue=1&lyrics=1
 */
"use strict";

/* ------------------------------------------------------------- constants */

const DEFAULT_RELAY_ORIGIN = "https://streamsync-relay.streamsync-app.workers.dev";
const ROOM_ID_RE = /^[a-z0-9_-]{3,32}$/;
// Mirrors the tier constants + ALLOWED_REACTIONS in shared/protocol.ts (v2.1).
const DESKTOP_EXCLUSIVE_REACTIONS = ["🎧", "💿", "⚡"];
const PWA_MEME_REACTIONS = ["🐸", "🤡", "🗿", "👀", "🧢", "🗑️", "🐐"];
const PWA_SPICY_REACTIONS = ["🍆", "🍑", "💦"];
const ALLOWED_REACTIONS = [
  ...["🔥", "❤️", "💀", "😭", "😂", "🫡", "🤯", "💃", "🎶"],
  ...DESKTOP_EXCLUSIVE_REACTIONS,
  ...PWA_MEME_REACTIONS,
  ...PWA_SPICY_REACTIONS,
];
// v2.0: mirrors ACCENT_COLOR_RE in shared/protocol.ts + LRCLIB lyrics source.
const ACCENT_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const LRCLIB_ORIGIN = "https://lrclib.net";
const POLL_INTERVAL_MS = 5000;       // state.json fallback cadence while WS is down
const PROGRESS_TICK_MS = 250;        // local interpolation between packets
const WS_RECONNECT_MIN_MS = 1000;
const WS_RECONNECT_MAX_MS = 15000;

/* ------------------------------------------------------------------ DOM */

const $ = (id) => document.getElementById(id);
const el = {
  stage: $("stage"),
  cover: $("cover"),
  trackTitle: $("track-title"),
  trackArtist: $("track-artist"),
  progressFill: $("progress-fill"),
  tsCurrent: $("ts-current"),
  tsDuration: $("ts-duration"),
  statusDot: $("status-dot"),
  statusLabel: $("status-label"),
  upnextPill: $("upnext-pill"),
  upnextTitle: $("upnext-title"),
  reactionLayer: $("reaction-layer"),
  lyricsCard: $("lyrics-card"),
  error: $("overlay-error"),
};

/* --------------------------------------------------------------- config */

const params = new URLSearchParams(location.search);

function validateRelayOrigin(raw) {
  try {
    const u = new URL(String(raw).trim());
    if (u.protocol !== "https:" && !(u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname))) return null;
    if (u.pathname !== "/" || u.search || u.hash || u.username || u.password) return null;
    return u.origin; // bare normalized origin, no trailing slash
  } catch {
    return null;
  }
}

const room = (params.get("room") || "").trim().toLowerCase();
let relayOrigin = DEFAULT_RELAY_ORIGIN;
{
  const relayParam = params.get("relay");
  if (relayParam) {
    const validated = validateRelayOrigin(relayParam);
    if (validated) relayOrigin = validated;
  }
}
const showReactions = params.get("reactions") === "1";
const showQueue = params.get("queue") === "1";
const showLyrics = params.get("lyrics") === "1"; // v2.0: LRCLIB synced lyrics
{
  const theme = params.get("theme") === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
}

function showError(message) {
  el.error.textContent = message;
  el.error.hidden = false;
}

if (!ROOM_ID_RE.test(room)) {
  showError("Invalid or missing ?room= parameter.");
}

/* ---------------------------------------------------------------- state */

const ov = {
  ws: null,
  wsConnected: false,
  wsRetries: 0,
  pollTimer: null,
  progressTimer: null,
  lastPacket: null,
  currentVideoId: null,
  lyricsLines: [],         // v2.0 parsed LRC lines for the current track
  lyricsCache: new Map(),  // v2.0 video_id -> [{ t, text }] | null
  activeLyricsIdx: -1,     // v2.0 currently highlighted lyrics line index
};

function stateJsonUrl() {
  return relayOrigin + "/rooms/" + encodeURIComponent(room) + "/state.json";
}

function roomWsUrl() {
  const u = new URL(relayOrigin);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  u.pathname = "/rooms/" + encodeURIComponent(room) + "/ws";
  return u.toString();
}

/* -------------------------------------------------------- state render */

function formatTime(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "0:00";
  const s = Math.floor(totalSeconds);
  const m = Math.floor(s / 60);
  return m + ":" + String(s % 60).padStart(2, "0");
}

/** Estimated host position right now (seconds), mirroring the PWA math. */
function targetPosFor(p) {
  if (!p || typeof p.pos !== "number") return null;
  if (p.is_playing === false || p.status !== "live") return Math.max(0, p.pos);
  const elapsed = (Date.now() - p.server_stamp) / 1000;
  return Math.max(0, p.pos + elapsed);
}

function applyStatePacket(p) {
  if (!p || typeof p !== "object" || p.v !== 1) return;
  ov.lastPacket = p;

  // Status dot + label.
  const status = p.status === "live" || p.status === "ad_break" ? p.status : "idle";
  el.statusDot.className = "dot" + (status === "idle" ? "" : " " + status);
  el.statusLabel.textContent =
    status === "live" ? "LIVE" : status === "ad_break" ? "AD BREAK" : "IDLE";

  // Track metadata + album cover (i.ytimg.com only — no YouTube embeds).
  const title = p.title || "";
  const artist = p.artist || "";
  el.trackTitle.textContent = title || (p.video_id ? "Loading track…" : "Nothing playing yet");
  el.trackArtist.textContent = artist;

  if (p.video_id && p.video_id !== ov.currentVideoId) {
    ov.currentVideoId = p.video_id;
    el.cover.src = "https://i.ytimg.com/vi/" + encodeURIComponent(p.video_id) + "/mqdefault.jpg";
    el.cover.hidden = false;
    loadLyricsFor(p); // v2.0: fetch synced lyrics for the new track
  } else if (!p.video_id) {
    ov.currentVideoId = null;
    el.cover.hidden = true;
    renderLyrics(null); // v2.0: room went idle — drop the lyrics card
  }

  applyAccentColor(p); // v2.0: optional room accent color
  renderUpNext(p);
  tickProgress(); // repaint immediately, then interpolate locally
}

/** "Up Next" pill: the top-voted queue item (queue=1 only). */
function renderUpNext(p) {
  if (!showQueue) return;
  const items = Array.isArray(p.queue) ? p.queue : [];
  if (items.length === 0) {
    el.upnextPill.hidden = true;
    return;
  }
  let top = items[0];
  for (const item of items) {
    if ((item.votes || 0) > (top.votes || 0)) top = item;
  }
  el.upnextTitle.textContent = top.title || top.video_id || "";
  el.upnextPill.hidden = false;
}

/** Smooth progress bar: interpolate from the last packet between updates. */
function tickProgress() {
  const p = ov.lastPacket;
  if (!p) return;
  const pos = targetPosFor(p);
  if (pos === null) return;
  const duration = typeof p.duration_s === "number" && p.duration_s > 0 ? p.duration_s : null;
  el.progressFill.style.width = duration ? Math.min(100, (pos / duration) * 100) + "%" : "0%";
  el.tsCurrent.textContent = formatTime(pos);
  el.tsDuration.textContent = duration ? " / " + formatTime(duration) : "";
  updateLyricHighlight(pos); // v2.0: keep the lyrics line in sync
}

function startProgressTimer() {
  if (ov.progressTimer) return;
  ov.progressTimer = setInterval(tickProgress, PROGRESS_TICK_MS);
}

/* ------------------------------------------------- v2.0: accent + lyrics */

/** Apply the host's optional accent color as CSS variables on the page. */
function applyAccentColor(p) {
  const c = typeof p.accent_color === "string" && ACCENT_COLOR_RE.test(p.accent_color)
    ? p.accent_color
    : null;
  if (c) {
    document.documentElement.style.setProperty("--accent", c);
    // Tint the card border with the accent (~35% alpha) as a highlight.
    document.documentElement.style.setProperty("--card-border", c + "59");
  } else {
    document.documentElement.style.removeProperty("--accent");
    document.documentElement.style.removeProperty("--card-border");
  }
}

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
  if (!showLyrics) return;
  const videoId = p && p.video_id;
  if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return;
  const cached = ov.lyricsCache.get(videoId);
  if (cached !== undefined) {
    renderLyrics(cached); // cache hit — including a previous "no lyrics" miss
    return;
  }
  ov.lyricsCache.set(videoId, null); // placeholder while the fetch is in flight
  fetchLyricsFromLrclib(p).then((lines) => {
    ov.lyricsCache.set(videoId, lines);
    if (ov.currentVideoId === videoId) renderLyrics(lines); // discard stale results
  });
}

/** Render parsed lyrics into the overlay card; hide it when empty. */
function renderLyrics(lines) {
  ov.lyricsLines = Array.isArray(lines) ? lines : [];
  ov.activeLyricsIdx = -1;
  el.lyricsCard.textContent = ""; // textContent-only rendering (no innerHTML)
  if (!ov.lyricsLines.length) {
    el.lyricsCard.hidden = true;
    return;
  }
  for (const line of ov.lyricsLines) {
    const div = document.createElement("div");
    div.className = "lyric-line";
    div.textContent = line.text || "\u00A0"; // keep height for instrumental gaps
    el.lyricsCard.appendChild(div);
  }
  el.lyricsCard.hidden = false;
}

/** Highlight the lyrics line matching playback position `pos` (seconds). */
function updateLyricHighlight(pos) {
  const lines = ov.lyricsLines;
  if (!lines.length || typeof pos !== "number") return;
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].t <= pos + 0.25) idx = i;
    else break;
  }
  if (idx === ov.activeLyricsIdx) return;
  const kids = el.lyricsCard.children;
  if (ov.activeLyricsIdx >= 0 && kids[ov.activeLyricsIdx]) {
    kids[ov.activeLyricsIdx].classList.remove("active");
  }
  ov.activeLyricsIdx = idx;
  if (idx < 0 || !kids[idx]) return;
  const lineEl = kids[idx];
  lineEl.classList.add("active");
  // Keep the active line in view inside the clipped lyrics card.
  const card = el.lyricsCard;
  const top = lineEl.offsetTop - card.offsetTop;
  if (top < card.scrollTop || top > card.scrollTop + card.clientHeight - 24) {
    card.scrollTop = Math.max(0, top - card.clientHeight / 2);
  }
}

/* ------------------------------------------------------------ reactions */

function spawnFloatingEmoji(emoji) {
  const layer = el.reactionLayer;
  if (!layer || !showReactions) return;
  while (layer.childElementCount >= 24) layer.removeChild(layer.firstElementChild); // cap DOM
  const span = document.createElement("span");
  span.className = "floating-emoji";
  span.textContent = emoji;
  // Random horizontal position + drift so bursts don't stack.
  span.style.left = (5 + Math.random() * 80) + "%";
  span.style.setProperty("--drift", Math.round((Math.random() - 0.5) * 120) + "px");
  layer.appendChild(span);
  span.addEventListener("animationend", () => span.remove());
}

/* ------------------------------------------------------------- WebSocket */

function handleWsMessage(event) {
  let msg;
  try {
    msg = JSON.parse(event.data);
  } catch {
    return; // relay may send plain text "pong"
  }
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "reaction") {
    const emoji = typeof msg.emoji === "string" ? msg.emoji : "";
    // v2.1: spicy-tier reactions only render when the host opted in.
    if (PWA_SPICY_REACTIONS.includes(emoji) && ov.lastPacket?.allow_spicy_emotes !== true) return;
    if (ALLOWED_REACTIONS.includes(emoji)) spawnFloatingEmoji(emoji);
    return;
  }
  if (msg.type === "state" || typeof msg.video_id === "string") {
    applyStatePacket(msg);
  }
}

function connectWs() {
  if (!ROOM_ID_RE.test(room)) return;
  teardownWs();

  let ws;
  try {
    ws = new WebSocket(roomWsUrl());
  } catch {
    scheduleReconnect();
    return;
  }
  ov.ws = ws;

  ws.addEventListener("open", () => {
    if (ov.ws !== ws) return;
    ov.wsConnected = true;
    ov.wsRetries = 0;
    stopPolling(); // WS is authoritative; drop the HTTP fallback loop
  });

  ws.addEventListener("message", (event) => {
    if (ov.ws === ws) handleWsMessage(event);
  });

  ws.addEventListener("close", () => {
    if (ov.ws !== ws) return;
    ov.wsConnected = false;
    ov.ws = null;
    startPolling(); // keep the overlay fresh while WS is down
    scheduleReconnect();
  });

  ws.addEventListener("error", () => { /* close event follows */ });
}

function teardownWs() {
  const ws = ov.ws;
  ov.ws = null;
  ov.wsConnected = false;
  if (ws) {
    ws.onclose = ws.onerror = ws.onmessage = ws.onopen = null;
    try { ws.close(); } catch { /* already gone */ }
  }
}

function scheduleReconnect() {
  const delay = Math.min(WS_RECONNECT_MAX_MS, WS_RECONNECT_MIN_MS * 2 ** ov.wsRetries);
  ov.wsRetries += 1;
  setTimeout(connectWs, delay);
}

/* -------------------------------------------------------- poll fallback */

async function pollOnce() {
  try {
    const res = await fetch(stateJsonUrl() + "?t=" + Date.now(), { cache: "no-store" });
    if (!res.ok) throw new Error("state.json HTTP " + res.status);
    applyStatePacket(await res.json());
  } catch { /* relay unreachable; retry next tick */ }
}

function startPolling() {
  stopPolling();
  pollOnce();
  ov.pollTimer = setInterval(pollOnce, POLL_INTERVAL_MS);
}

function stopPolling() {
  clearInterval(ov.pollTimer);
  ov.pollTimer = null;
}

/* ----------------------------------------------------------------- boot */

if (ROOM_ID_RE.test(room)) {
  startProgressTimer();
  startPolling(); // immediate state.json fetch; stops once the WS opens
  connectWs();
}
