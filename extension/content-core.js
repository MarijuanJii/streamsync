/* StreamSync content — core (Modularization Pass 4): shared state vars, selectors, video discovery/attachment, id+title extraction. Extracted from
 * content.js; loaded via manifest content_scripts in order. Top-level declarations
 * use var so re-injection after an extension reload cannot throw redeclaration errors. */
'use strict';

  /* Cross-browser extension API handle (Firefox: browser, Chromium: chrome). */
  var ext = globalThis.browser ?? globalThis.chrome;

  var VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
  var VIDEO_SELECTORS = ['video.html5-main-video', 'ytmusic-player video', 'video'];
  var TITLE_SELECTORS = [
    'ytmusic-player-bar .title',
    'ytmusic-player-bar yt-formatted-string.title',
    'ytmusic-player-bar #song-title',
  ];
  var AD_SELECTOR = '.ad-showing, ytmusic-player-bar.ad-showing';
  var PENDING_LOAD_SYNC_MS = 12_000; // max time to keep retrying a post-load seek+play

  var video = null;
  var sendTimer = null;
  var lastSentAt = 0;
  var guardUntil = 0; // ignore host-driven changes briefly after we apply one
  var loadAttemptVideoId = null;
  var loadAttemptAt = 0;
  // Track-end tracking for queue auto-play. `endedFlag` is set when the
  // current track ends (or when a radio-advance swap is detected) and rides
  // along in every snapshot until cleared — background.js consumes it to
  // advance the queue even when YTM's radio already swapped to a new video
  // before our 'ended' pause landed. `loadTargetVideoId` suppresses the
  // radio-advance heuristic while one of OUR loads is swapping the track, so
  // an auto-played next track is never mistaken for another ended track.
  var endedFlag = false;
  var endedVideoId = null;
  var loadTargetVideoId = null;
  var lastSampleVideoId = null;
  var lastSampleNearEnd = false;
  var autoplayBlocked = false; // browser refused unattended play() (NotAllowedError etc.)
  var pendingLoadSync = null;      // { videoId, startSeconds, play, createdAt } target until it lands
  var pendingLoadSyncTimer = null; // 500ms poll while a load sync is pending
  var transitionMuted = false;     // we muted the old track for a clean switch (see applyLoad)
  var userMuted = false;           // explicit mute (host 'mute' action) — never auto-unmuted
  var targetRate = 1;              // host's drift-nudge rate; re-applied if YTM resets it
  // Unplayable-video tracking (see checkUnavailable): videoIds already
  // reported to background for the www.youtube.com fallback, plus a small
  // strike counter so transient errors during track swaps never trip it.
  var unavailableReported = new Set();
  var unavailableStrikeVideoId = null;
  var unavailableStrikes = 0;

  /* ---------- video element discovery ---------- */

  function findVideo() {
    const candidates = [];
    for (const sel of VIDEO_SELECTORS) {
      for (const el of document.querySelectorAll(sel)) {
        if (el && el.tagName === 'VIDEO' && !candidates.includes(el)) candidates.push(el);
      }
    }
    if (!candidates.length) return null;
    // Prefer an actively playing video element first (YTM often keeps hidden/idle <video> elements in DOM).
    const playing = candidates.find((v) => !v.paused && v.readyState >= 2 && (v.currentSrc || v.src));
    if (playing) return playing;
    // Next prefer any video element with a loaded media source.
    const loaded = candidates.find((v) => (v.currentSrc || v.src) && v.readyState >= 1);
    if (loaded) return loaded;
    return candidates[0];
  }

  function attachVideo() {
    const found = findVideo();
    if (found === video) return;
    if (video) {
      video.removeEventListener('play', onPlayState);
      video.removeEventListener('pause', onPlayState);
      video.removeEventListener('ended', onEnded);
      video.removeEventListener('play', onPlaybackEvent);
      video.removeEventListener('playing', onPlaybackEvent);
      video.removeEventListener('seeked', onSnapshotSoon);
      video.removeEventListener('loadedmetadata', onSnapshotSoon);
      video.removeEventListener('ratechange', onSnapshotSoon);
      video.removeEventListener('ratechange', onRateChange);
      video.removeEventListener('timeupdate', onSnapshotSoon);
      video.removeEventListener('loadedmetadata', onLoadReadyEvent);
      video.removeEventListener('canplay', onLoadReadyEvent);
      video.removeEventListener('playing', onLoadReadyEvent);
    }
    video = found;
    if (!video) return;
    video.addEventListener('play', onPlayState);
    video.addEventListener('pause', onPlayState);
    // Freeze the element the moment a track ends (see onEnded).
    video.addEventListener('ended', onEnded);
    // Real playback (local or remote) clears any autoplay-block flag.
    video.addEventListener('play', onPlaybackEvent);
    video.addEventListener('playing', onPlaybackEvent);
    video.addEventListener('seeked', onSnapshotSoon);
    video.addEventListener('loadedmetadata', onSnapshotSoon);
    video.addEventListener('ratechange', onSnapshotSoon);
    // Drift-nudge guard: re-apply the host's rate if YTM resets it to 1.
    video.addEventListener('ratechange', onRateChange);
    video.addEventListener('timeupdate', onSnapshotSoon);
    // Post-load sync checkpoints: the stream is (re)usable — retry any
    // pending seek+play instead of trusting one fixed-delay attempt.
    video.addEventListener('loadedmetadata', onLoadReadyEvent);
    video.addEventListener('canplay', onLoadReadyEvent);
    video.addEventListener('playing', onLoadReadyEvent);
    sendSnapshot(true);
  }

  /* ---------- metadata helpers ---------- */

  function getVideoId() {
    try {
      const player = document.querySelector('#movie_player') || document.querySelector('ytmusic-player');
      if (player && typeof player.getVideoData === 'function') {
        const data = player.getVideoData();
        if (data && typeof data.video_id === 'string' && VIDEO_ID_RE.test(data.video_id)) {
          return data.video_id;
        }
      }
    } catch { /* ignore */ }

    const vParam = new URLSearchParams(window.location.search).get('v');
    if (vParam && VIDEO_ID_RE.test(vParam)) return vParam;

    const watchMatch = window.location.pathname.match(/^\/watch\/([A-Za-z0-9_-]{11})/);
    if (watchMatch) return watchMatch[1];

    const barLink = document.querySelector('ytmusic-player-bar a[href*="watch?v="]');
    if (barLink) {
      try {
        const href = new URL(barLink.getAttribute('href'), window.location.origin);
        const id = href.searchParams.get('v');
        if (id && VIDEO_ID_RE.test(id)) return id;
      } catch { /* ignore */ }
    }
    return null;
  }

  function getTitles() {
    let title = null;
    for (const sel of TITLE_SELECTORS) {
      const el = document.querySelector(sel);
      if (el && el.textContent.trim()) { title = el.textContent.trim(); break; }
    }
    if (!title) {
      const h1 = document.querySelector('ytmusic-detail-header .title h1, h1.title, h1');
      if (h1 && h1.textContent.trim()) title = h1.textContent.trim();
    }

    let artist = null;
    const byline = document.querySelector(
      'ytmusic-player-bar .byline, ytmusic-player-bar yt-formatted-string.byline, #info .byline',
    );
    if (byline && byline.textContent.trim()) {
      // Split on • or · and take the first segment.
      artist = byline.textContent.split(/[•·]/)[0].trim() || null;
    }

    try {
      const ms = navigator.mediaSession && navigator.mediaSession.metadata;
      if (ms) {
        if (!title && ms.title) title = String(ms.title);
        if (!artist && ms.artist) artist = String(ms.artist);
      }
    } catch { /* ignore */ }

    return { title, artist };
  }

  function isAdShowing() {
    if (document.body && document.body.classList.contains('ad-showing')) return true;
    return Boolean(document.querySelector(AD_SELECTOR));
  }

