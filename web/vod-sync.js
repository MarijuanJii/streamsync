/* StreamSync — vod-sync.js (Modularization Pass 4)
 * Extracted verbatim from vod.js: the sync core (findActiveEvent,
 * scheduleSync, applyPendingSeek, setNowPlaying, setStatus, syncOnce,
 * pauseSoundtrack), tracklist rendering and the replay boot helpers
 * (startReplay, resetToSetup). Loaded after vod-player.js and before
 * vod.js; every reference to a vod.js global happens inside a function
 * invoked at runtime.
 */
"use strict";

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
