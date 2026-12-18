/* StreamSync VOD Replay — replays a YouTube VOD with a synchronized
   soundtrack player driven by a setlist JSON recorded by the Pear Desktop
   host plugin (Host mode → Record VOD Setlist). */

"use strict";

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const SYNC_POLL_MS = 250;      // sync loop cadence
const DRIFT_SEEK_S = 1.5;      // re-seek the soundtrack beyond this drift
const LOAD_TIMEOUT_MS = 15000;

/* ------------------------------------------------------------------- dom */

function $(id) { return document.getElementById(id); }

const el = {
  setupView: $("setup-view"),
  replayView: $("replay-view"),
  setupForm: $("setup-form"),
  vodInput: $("vod-input"),
  setlistText: $("setlist-text"),
  btnFile: $("btn-file"),
  setlistFile: $("setlist-file"),
  setupError: $("setup-error"),
  vodMeta: $("vod-meta"),
  stTitle: $("st-title"),
  stArtist: $("st-artist"),
  stStatus: $("st-status"),
  stUnlockOverlay: $("st-unlock-overlay"),
  btnStUnlock: $("btn-st-unlock"),
  tracklist: $("tracklist"),
  btnReload: $("btn-reload"),
};

const app = {
  vodId: null,
  setlist: [],            // events sorted by vod_offset_ms ascending
  chapters: [],           // deduped consecutive tracks for the tracklist
  vodPlayer: null,
  stPlayer: null,
  ytReady: false,
  stUnlocked: false,      // user tapped the unlock overlay (mobile audio)
  stVideoId: null,        // video currently loaded in the soundtrack player
  stPendingSeek: null,    // seek target once the soundtrack track is ready
  syncTimer: null,
  lastStateEventAt: 0,    // throttles event-driven syncs vs. the poll loop
};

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

/* ------------------------------------------------------------ sync core */

/** Binary search: index of the last event with vod_offset_ms <= t, or -1. */
function findActiveEvent(events, tMs) {
  let lo = 0;
  let hi = events.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid].vod_offset_ms <= tMs) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

function scheduleSync() {
  const now = Date.now();
  if (now - app.lastStateEventAt < 50) return; // the 250ms poll covers bursts
  app.lastStateEventAt = now;
  syncOnce();
}

function applyPendingSeek(player) {
  if (app.stPendingSeek === null || !player) return;
  const target = app.stPendingSeek;
  app.stPendingSeek = null;
  try {
    player.seekTo(target, true);
  } catch { /* player mid-teardown */ }
}

function setNowPlaying(ev) {
  if (!ev) {
    el.stTitle.textContent = "Waiting for the VOD…";
    el.stArtist.textContent = "";
    return;
  }
  el.stTitle.textContent = ev.title || ev.video_id || "Track";
  el.stArtist.textContent = ev.artist || "";
}

function setStatus(text) {
  el.stStatus.textContent = text;
}

/** One sync tick: align the soundtrack with the VOD timeline. */
function syncOnce() {
  if (!app.vodPlayer || !app.stPlayer || app.setlist.length === 0) return;

  let vodTimeMs;
  let vodPlaying = false;
  try {
    vodTimeMs = Math.max(0, app.vodPlayer.getCurrentTime() * 1000);
    vodPlaying = app.vodPlayer.getPlayerState() === window.YT?.PlayerState?.PLAYING;
  } catch {
    return; // players mid-teardown
  }

  const idx = findActiveEvent(app.setlist, vodTimeMs);
  const ev = idx >= 0 ? app.setlist[idx] : null;
  setNowPlaying(ev);
  highlightChapter(ev);

  const shouldPlaySoundtrack =
    vodPlaying && !!ev && ev.is_playing === true && ev.status === "live" && !!ev.video_id;

  if (!shouldPlaySoundtrack) {
    // VOD paused, or the host was idle / paused / in an ad at this moment.
    pauseSoundtrack();
    if (!vodPlaying) setStatus("VOD paused — soundtrack on hold.");
    else if (!ev) setStatus("No setlist entry for this point yet.");
    else setStatus(`Host ${ev.status.replace("_", " ")} — soundtrack muted out.`);
    return;
  }

  const targetPos = ev.pos + (vodTimeMs - ev.vod_offset_ms) / 1000;

  if (ev.video_id !== app.stVideoId) {
    // New track: load it and remember where it must land.
    app.stPendingSeek = targetPos;
    try {
      app.stPlayer.loadVideoById(ev.video_id, Math.max(0, targetPos));
      app.stVideoId = ev.video_id;
      setStatus("Loading soundtrack track…");
    } catch { /* player busy */ }
    return;
  }

  applyPendingSeek(app.stPlayer);

  let stTime;
  try {
    stTime = app.stPlayer.getCurrentTime();
  } catch {
    return;
  }
  const drift = stTime - targetPos;
  if (Math.abs(drift) > DRIFT_SEEK_S) {
    try {
      app.stPlayer.seekTo(Math.max(0, targetPos), true);
      setStatus(`Re-synced soundtrack (${drift >= 0 ? "+" : ""}${drift.toFixed(1)}s drift).`);
    } catch { /* player busy */ }
  } else {
    setStatus("Soundtrack in sync.");
  }

  if (!app.stUnlocked) return; // wait for the tap-to-unlock gesture on mobile
  try {
    if (app.stPlayer.getPlayerState() !== window.YT?.PlayerState?.PLAYING) {
      app.stPlayer.playVideo();
    }
  } catch { /* player busy */ }
}

function pauseSoundtrack() {
  if (!app.stPlayer) return;
  try {
    if (app.stPlayer.getPlayerState() === window.YT?.PlayerState?.PLAYING) {
      app.stPlayer.pauseVideo();
    }
  } catch { /* player busy */ }
}

/* ------------------------------------------------------------- tracklist */

function renderTracklist() {
  el.tracklist.textContent = "";
  app.chapters.forEach((ch, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "track-item";
    btn.dataset.index = String(i);

    const time = document.createElement("span");
    time.className = "track-time";
    time.textContent = fmtChapterTime(ch.vod_offset_ms);

    const label = document.createElement("span");
    const artist = ch.artist || "Unknown Artist";
    const title = ch.title || ch.video_id || "Unknown Title";
    label.textContent = `${artist} — ${title}`;

    btn.append(time, label);
    btn.addEventListener("click", () => jumpToChapter(ch));
    el.tracklist.appendChild(btn);
  });
}

function highlightChapter(ev) {
  const items = el.tracklist.children;
  let activeIndex = -1;
  if (ev && ev.video_id) {
    for (let i = 0; i < app.chapters.length; i++) {
      if (app.chapters[i].video_id === ev.video_id) { activeIndex = i; break; }
    }
  }
  for (let i = 0; i < items.length; i++) {
    items[i].classList.toggle("active", i === activeIndex);
  }
}

function jumpToChapter(ch) {
  if (!app.vodPlayer || !ch.video_id) return;
  try {
    app.vodPlayer.seekTo(Math.max(0, ch.vod_offset_ms / 1000), true);
    app.vodPlayer.playVideo();
  } catch { /* player busy */ }
  // Reset soundtrack tracking so the new chapter loads cleanly.
  app.stVideoId = null;
  app.stPendingSeek = null;
  syncOnce();
}

/* ------------------------------------------------------------ boot flow */

async function startReplay(vodId, setlistText) {
  el.setupError.hidden = true;
  const videoId = extractVideoId(vodId);
  if (!videoId) {
    showSetupError("Enter a valid YouTube VOD URL or 11-char video ID.");
    return;
  }
  let events;
  try {
    events = parseSetlist(JSON.parse(setlistText));
  } catch (err) {
    showSetupError(err instanceof Error ? err.message : "Could not parse the setlist JSON.");
    return;
  }

  app.vodId = videoId;
  app.setlist = events;
  app.chapters = buildChapters(events);

  el.setupView.hidden = true;
  el.replayView.hidden = false;
  el.vodMeta.textContent = `${events.length} setlist events · ${app.chapters.length} chapters`;

  try {
    await loadYouTubeApi();
    const [vodPlayer, stPlayer] = await Promise.all([
      createPlayer("vod-player"),
      createPlayer("st-player"),
    ]);
    app.vodPlayer = vodPlayer;
    app.stPlayer = stPlayer;
    app.ytReady = true;
    try {
      vodPlayer.loadVideoById(videoId);
    } catch { /* already loading */ }

    if (app.syncTimer) clearInterval(app.syncTimer);
    app.syncTimer = setInterval(syncOnce, SYNC_POLL_MS);
  } catch (err) {
    showSetupError(err instanceof Error ? err.message : "Failed to start the replay.");
    el.setupView.hidden = false;
    el.replayView.hidden = true;
  }
}

function resetToSetup() {
  if (app.syncTimer) { clearInterval(app.syncTimer); app.syncTimer = null; }
  for (const p of [app.vodPlayer, app.stPlayer]) {
    try { p && p.destroy(); } catch { /* already gone */ }
  }
  app.vodPlayer = null;
  app.stPlayer = null;
  app.ytReady = false;
  app.stUnlocked = false;
  app.stVideoId = null;
  app.stPendingSeek = null;
  el.stUnlockOverlay.hidden = false;
  el.replayView.hidden = true;
  el.setupView.hidden = false;
}

/* --------------------------------------------------------------- wiring */

el.setupForm.addEventListener("submit", (e) => {
  e.preventDefault();
  startReplay(el.vodInput.value, el.setlistText.value).catch(() => {});
});

el.btnFile.addEventListener("click", () => el.setlistFile.click());

el.setlistFile.addEventListener("change", () => {
  const file = el.setlistFile.files && el.setlistFile.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    el.setlistText.value = String(reader.result || "");
    showSetupError("");
    el.setupError.hidden = true;
  };
  reader.onerror = () => showSetupError("Could not read the selected file.");
  reader.readAsText(file);
});

el.btnStUnlock.addEventListener("click", () => {
  app.stUnlocked = true;
  el.stUnlockOverlay.hidden = true;
  syncOnce();
});

el.btnReload.addEventListener("click", resetToSetup);

/* Deep link: ?vod=<id>&setlist=<url-of-setlist-json> */
(async function applyQueryParams() {
  const params = new URLSearchParams(location.search);
  const vod = params.get("vod");
  const setlistUrl = params.get("setlist");
  if (!vod && !setlistUrl) return;
  if (vod) el.vodInput.value = vod;
  if (!setlistUrl) {
    showSetupError("Setlist URL missing — paste or upload the setlist JSON to continue.");
    return;
  }
  try {
    const res = await fetch(setlistUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    el.setlistText.value = await res.text();
    startReplay(vod || "", el.setlistText.value).catch(() => {});
  } catch (err) {
    showSetupError(
      `Could not fetch the setlist from that URL (${err instanceof Error ? err.message : "network error"}). ` +
      "Download it and upload/paste it instead.",
    );
  }
})();
