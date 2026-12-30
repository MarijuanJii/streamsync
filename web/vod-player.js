/* StreamSync — vod-player.js (Modularization Pass 4)
 * Extracted verbatim from vod.js: setup helpers (extractVideoId,
 * fmtChapterTime, showSetupError, parseSetlist, buildChapters) and the
 * YouTube IFrame loader/player factory. Loaded before vod-sync.js and
 * vod.js; every reference to a vod.js global happens inside a function
 * invoked at runtime.
 */
"use strict";

/* ------------------------------------------------------------- helpers */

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
  const parts = u.pathname.split("/").filter(Boolean);
  if ((parts[0] === "embed" || parts[0] === "shorts" || parts[0] === "live" || parts[0] === "v") &&
      parts[1] && VIDEO_ID_RE.test(parts[1])) {
    return parts[1];
  }
  return null;
}

function fmtChapterTime(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${String(h).padStart(2, "0")}:${mm}:${ss}` : `${mm}:${ss}`;
}

function showSetupError(message) {
  el.setupError.textContent = message;
  el.setupError.hidden = false;
}

/** Validates and normalizes a parsed setlist object. Throws on bad shape. */
function parseSetlist(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.events)) {
    throw new Error("Setlist JSON must be an object with an `events` array.");
  }
  const events = [];
  for (const item of raw.events) {
    if (!item || typeof item !== "object") continue;
    const offset = Number(item.vod_offset_ms);
    if (!Number.isFinite(offset) || offset < 0) continue;
    const str = (v) => (typeof v === "string" && v.length > 0 ? v : null);
    events.push({
      video_id: str(item.video_id),
      title: str(item.title),
      artist: str(item.artist),
      pos: Number.isFinite(Number(item.pos)) ? Math.max(0, Number(item.pos)) : 0,
      is_playing: item.is_playing === true,
      status: typeof item.status === "string" ? item.status : "idle",
      vod_offset_ms: offset,
    });
  }
  if (events.length === 0) throw new Error("Setlist contains no usable events.");
  events.sort((a, b) => a.vod_offset_ms - b.vod_offset_ms);
  return events;
}

/** Tracklist chapters: consecutive identical tracks collapse to one entry. */
function buildChapters(events) {
  const chapters = [];
  let lastKey = null;
  for (const ev of events) {
    if (!ev.video_id) continue;
    const key = `${ev.video_id}|${ev.artist ?? ""}|${ev.title ?? ""}`;
    if (key === lastKey) continue;
    lastKey = key;
    chapters.push(ev);
  }
  return chapters;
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

function createPlayer(divId) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const player = new YT.Player(divId, {
      width: "100%",
      height: "100%",
      playerVars: {
        autoplay: 0,
        controls: divId === "vod-player" ? 1 : 0,
        disablekb: divId === "vod-player" ? 0 : 1,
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
          resolve(player);
        },
        onStateChange: (e) => {
          // Play/pause/seek nudges keep sync tight between poll ticks.
          if (divId === "vod-player") scheduleSync();
          if (divId === "st-player" && e && e.data === window.YT?.PlayerState?.BUFFERING) {
            // Track switched underneath us; re-apply the pending seek.
            applyPendingSeek(player);
          }
        },
      },
    });
    setTimeout(() => {
      if (!settled) { settled = true; reject(new Error("YT player init timeout")); }
    }, LOAD_TIMEOUT_MS);
  });
}
