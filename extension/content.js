/* StreamSync extension content script (classic script — Firefox has no module
 * content scripts). Attaches to the YouTube Music / YouTube player video
 * element, forwards events to background.js, and executes remote actions. */

(() => {
  'use strict';

  /* Cross-browser extension API handle (Firefox: browser, Chromium: chrome). */
  const ext = globalThis.browser ?? globalThis.chrome;

  const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
  const VIDEO_SELECTORS = ['video.html5-main-video', 'ytmusic-player video', 'video'];
  const TITLE_SELECTORS = [
    'ytmusic-player-bar .title',
    'ytmusic-player-bar yt-formatted-string.title',
    'ytmusic-player-bar #song-title',
  ];
  const AD_SELECTOR = '.ad-showing, ytmusic-player-bar.ad-showing';

  let video = null;
  let sendTimer = null;
  let lastSentAt = 0;
  let guardUntil = 0; // ignore host-driven changes briefly after we apply one
  let loadAttemptVideoId = null;
  let loadAttemptAt = 0;
  let autoplayBlocked = false; // browser refused unattended play() (NotAllowedError etc.)

  /* ---------- video element discovery ---------- */

  function findVideo() {
    for (const sel of VIDEO_SELECTORS) {
      const el = document.querySelector(sel);
      if (el && el.tagName === 'VIDEO') return el;
    }
    return null;
  }

  function attachVideo() {
    const found = findVideo();
    if (found === video) return;
    if (video) {
      video.removeEventListener('play', onPlayState);
      video.removeEventListener('pause', onPlayState);
      video.removeEventListener('play', onPlaybackEvent);
      video.removeEventListener('playing', onPlaybackEvent);
      video.removeEventListener('seeked', onSnapshotSoon);
      video.removeEventListener('loadedmetadata', onSnapshotSoon);
      video.removeEventListener('ratechange', onSnapshotSoon);
      video.removeEventListener('timeupdate', onSnapshotSoon);
    }
    video = found;
    if (!video) return;
    video.addEventListener('play', onPlayState);
    video.addEventListener('pause', onPlayState);
    // Real playback (local or remote) clears any autoplay-block flag.
    video.addEventListener('play', onPlaybackEvent);
    video.addEventListener('playing', onPlaybackEvent);
    video.addEventListener('seeked', onSnapshotSoon);
    video.addEventListener('loadedmetadata', onSnapshotSoon);
    video.addEventListener('ratechange', onSnapshotSoon);
    video.addEventListener('timeupdate', onSnapshotSoon);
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

  /* ---------- snapshot -> background ---------- */

  function buildSnapshot() {
    const { title, artist } = getTitles();
    // Belt-and-suspenders: if playback is running the block cannot stand —
    // clear here too so a missed play/playing event (element swapped etc.)
    // never leaves a stale flag in the snapshot.
    if (autoplayBlocked && video && !video.paused) autoplayBlocked = false;
    return {
      videoId: getVideoId(),
      pos: video ? video.currentTime : 0,
      duration: video && Number.isFinite(video.duration) ? video.duration : NaN,
      rate: video ? video.playbackRate : 1,
      paused: video ? video.paused : true,
      autoplayBlocked,
      title,
      artist,
      ad: isAdShowing(),
      url: window.location.href,
    };
  }

  function sendSnapshot(immediate) {
    if (!video) return;
    const now = Date.now();
    if (!immediate && now - lastSentAt < 250) {
      if (!sendTimer) {
        sendTimer = setTimeout(() => {
          sendTimer = null;
          sendSnapshot(true);
        }, 300);
      }
      return;
    }
    lastSentAt = now;
    const snap = buildSnapshot();
    snap.manualPause = manualPaused;
    try {
      ext.runtime.sendMessage({ type: 'streamsync:snapshot', snapshot: snap }).catch(() => {});
    } catch { /* extension context gone */ }
  }

  let manualPaused = false;
  function onPlayState() {
    if (!video) return;
    const type = video.paused ? 'pause' : 'play';
    if (Date.now() < guardUntil) {
      // Remote dispatch in flight: drop echoes, queue genuine toggles.
      if (!activeEchoTypes.has(type)) {
        pendingManualToggle = video.paused;
        if (type === 'pause') {
          // A genuine local pause overrides any in-flight remote play: cancel
          // the delayed load playback so it cannot resume afterwards.
          remoteDispatchId += 1;
        }
      }
      return;
    }
    manualPaused = video.paused;
    sendSnapshot(true);
  }
  function onSnapshotSoon() {
    sendSnapshot(false);
  }

  /* ---------- autoplay-block tracking ---------- */

  // Browsers refuse play() without prior user interaction (NotAllowedError).
  // When a remote load/play is blocked that way, surface the flag so the
  // panel can point the user at the YouTube Music tab; any genuine playback
  // start clears it again.
  function markAutoplayBlocked() {
    autoplayBlocked = true;
    sendSnapshot(true);
  }

  /** play() rejection filter: only NotAllowedError is an autoplay block. */
  function onPlayRejected(err) {
    // AbortError & friends come from interrupted loads/pauses — flagging
    // those would show the banner for a non-block, so ignore them.
    if (err && err.name === 'NotAllowedError') markAutoplayBlocked();
  }

  /** Clears the flag once playback actually started on this element. */
  function markPlaybackStarted(el) {
    const v = el || video;
    if (!v || v.paused) return;
    if (autoplayBlocked) {
      autoplayBlocked = false;
      sendSnapshot(true);
    }
  }

  function onPlaybackEvent() {
    markPlaybackStarted();
  }

  /* ---------- remote actions from background ---------- */

  // While a remote dispatch is in flight, echoes of that dispatch must be
  // dropped — but a genuine user play/pause toggle during the window must
  // not be lost: remember it and flush once the suppression window closes
  // (mirrors renderer.ts activeEchoTypes / queueManualToggle).
  let activeEchoTypes = new Set(); // 'play'/'pause' types we applied remotely
  let pendingManualToggle = null;  // genuine paused-state seen during the window
  let guardFlushTimer = null;
  let remoteDispatchId = 0;        // bumped to cancel in-flight delayed loads

  function guard(ms) {
    guardUntil = Date.now() + ms;
    clearTimeout(guardFlushTimer);
    guardFlushTimer = setTimeout(() => {
      guardFlushTimer = null;
      activeEchoTypes.clear();
      if (pendingManualToggle !== null) {
        manualPaused = pendingManualToggle;
        pendingManualToggle = null;
        sendSnapshot(true);
      }
    }, ms + 50);
  }

  /* ---------- SPA navigation helpers ---------- */

  /** Video id currently loaded in the player element. Deliberately NOT read
   * from the URL: after pushState the ?v= param changes immediately even when
   * the player has not picked up the new track yet, so only the player's own
   * getVideoData() proves an SPA load actually happened. */
  function playerVideoId() {
    const player = document.getElementById('movie_player')
      || document.querySelector('ytmusic-player');
    try {
      if (player && typeof player.getVideoData === 'function') {
        return String((player.getVideoData() || {}).video_id || '');
      }
    } catch { /* ignore */ }
    return '';
  }

  /** Hard-navigation fallback: ask background to neutralise YouTube Music's
   * beforeunload handler in the page's MAIN world (Firefox otherwise shows a
   * "Leave site?" prompt on unload), then navigate. */
  function hardLoadFallback(url) {
    try {
      ext.runtime.sendMessage({ type: 'streamsync:clearBeforeUnload' }).catch(() => {});
    } catch { /* ignore — navigate anyway, worst case the prompt shows */ }
    // Tiny delay so the injected MAIN-world script runs before unload starts.
    setTimeout(() => { window.location.assign(url); }, 120);
  }

  /** Try YTM's internal SPA navigation (no full reload → no beforeunload
   * prompt). Returns true when a navigation was kicked off; verification and
   * the hard-navigation fallback then run asynchronously. */
  function trySpaLoad(videoId, myDispatch, url) {
    const path = `/watch?v=${encodeURIComponent(videoId)}`;
    try {
      const app = document.querySelector('ytmusic-app');
      if (app && typeof app.navigate_ === 'function') {
        app.navigate_(path);
      } else {
        history.pushState({ path }, '', path);
        window.dispatchEvent(new PopStateEvent('popstate', { state: { path } }));
      }
    } catch {
      return false; // SPA navigation unavailable — caller hard-navigates
    }

    setTimeout(() => {
      if (myDispatch !== remoteDispatchId) return; // superseded by a newer load
      if (window.location.hostname !== 'music.youtube.com') return;
      if (playerVideoId() === videoId) return; // SPA load succeeded
      hardLoadFallback(url);
    }, 3_000);
    return true;
  }

  function applyLoad(action) {
    const videoId = action.videoId;
    if (typeof videoId !== 'string' || !VIDEO_ID_RE.test(videoId)) return;
    // Avoid re-loading the same track repeatedly.
    if (getVideoId() === videoId && Date.now() - loadAttemptAt < 3_000) return;

    const start = Number.isFinite(action.startSeconds) ? Math.max(0, action.startSeconds) : 0;
    const play = action.play !== false;
    guard(1500);
    loadAttemptVideoId = videoId;
    loadAttemptAt = Date.now();
    const myDispatch = ++remoteDispatchId;

    // Navigate: prefer YTM's internal SPA navigation on music.youtube.com — a
    // full page load triggers YouTube Music's beforeunload prompt in Firefox.
    // If the SPA path fails to load the track, fall back to a hard navigation
    // with beforeunload neutralised (see trySpaLoad / background.js).
    const url = `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}&t=${Math.floor(start)}s`;
    if (window.location.hostname === 'music.youtube.com' && trySpaLoad(videoId, myDispatch, url)) {
      // SPA navigation in flight — verification + fallback are async.
    } else {
      window.location.assign(url);
    }

    // If we're already on the right video, just seek+play in place.
    setTimeout(() => {
      // A genuine local pause (or a newer load) cancelled this dispatch.
      if (myDispatch !== remoteDispatchId) return;
      const v = findVideo();
      if (!v) return;
      if (getVideoId() === videoId) {
        try {
          if (Math.abs(v.currentTime - start) > 1) v.currentTime = start;
          if (play && v.paused) {
            activeEchoTypes.add('play');
            v.play()
              .then(() => markPlaybackStarted(v))
              .catch(onPlayRejected);
          }
          if (!play && !v.paused) { activeEchoTypes.add('pause'); v.pause(); }
        } catch { /* ignore */ }
      }
    }, 2_500);
  }

  function applyRemote(actions) {
    if (!Array.isArray(actions)) return;
    for (const action of actions) {
      if (!action || typeof action !== 'object') continue;
      switch (action.type) {
        case 'load':
          applyLoad(action);
          break;
        case 'seek': {
          const v = findVideo();
          if (!v) break;
          guard(800);
          try { v.currentTime = Math.max(0, Number(action.seconds) || 0); } catch { /* ignore */ }
          break;
        }
        case 'rate': {
          const v = findVideo();
          if (!v) break;
          guard(800);
          try {
            const r = Number(action.rate);
            if (Number.isFinite(r) && r > 0) v.playbackRate = Math.min(4, Math.max(0.25, r));
          } catch { /* ignore */ }
          break;
        }
        case 'play': {
          const v = findVideo();
          if (!v) break;
          activeEchoTypes.add('play');
          guard(800);
          try {
            v.play()
              .then(() => markPlaybackStarted(v))
              .catch(onPlayRejected);
          } catch { /* ignore */ }
          break;
        }
        case 'pause': {
          const v = findVideo();
          if (!v) break;
          activeEchoTypes.add('pause');
          guard(800);
          try { if (!v.paused) v.pause(); } catch { /* ignore */ }
          break;
        }
        case 'mute': {
          const v = findVideo();
          if (!v) break;
          try { v.muted = true; } catch { /* ignore */ }
          break;
        }
        case 'unmute': {
          const v = findVideo();
          if (!v) break;
          try { v.muted = false; } catch { /* ignore */ }
          break;
        }
        case 'volume': {
          const val = Number(action.value);
          if (Number.isFinite(val)) rampVolume(clamp01(val));
          break;
        }
        case 'duck':
          applyDuck(Boolean(action.ducking), Number(action.level));
          break;
        case 'volumeFollow':
          applyFollowVolume(action.value === null || action.value === undefined
            ? null
            : Number(action.value));
          break;
        default:
          break;
      }
    }
  }

  /* ---------- volume ramps (duck + follow host volume) ---------- */

  const VOLUME_RAMP_STEPS = 6;
  const VOLUME_RAMP_MS = 50; // 6 steps * 50ms ≈ 300ms
  let volumeRampTimer = null;
  let duckBaseVolume = null;   // host: volume before ducking started
  let followBaseVolume = null; // listener: user's ceiling before following

  function clamp01(n) {
    return Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));
  }

  /** Ramps video.volume toward target in ~6 steps over ~300ms. */
  function rampVolume(target) {
    const v = findVideo();
    if (!v) return;
    const start = clamp01(v.volume);
    const delta = clamp01(target) - start;
    if (Math.abs(delta) < 0.005) {
      v.volume = clamp01(target);
      return;
    }
    if (volumeRampTimer) clearInterval(volumeRampTimer);
    let step = 0;
    volumeRampTimer = setInterval(() => {
      const el = findVideo();
      if (!el) {
        clearInterval(volumeRampTimer);
        volumeRampTimer = null;
        return;
      }
      step += 1;
      const t = Math.min(1, step / VOLUME_RAMP_STEPS);
      el.volume = clamp01(start + delta * t);
      if (t >= 1 && volumeRampTimer) {
        clearInterval(volumeRampTimer);
        volumeRampTimer = null;
      }
    }, VOLUME_RAMP_MS);
  }

  /** Host: fades local playback volume when the duck state changes. */
  function applyDuck(ducking, level) {
    const v = findVideo();
    if (!v) return;
    if (ducking) {
      if (duckBaseVolume === null) duckBaseVolume = clamp01(v.volume);
      rampVolume(duckBaseVolume * clamp01(Number.isFinite(level) ? level : 0.3));
    } else {
      const base = duckBaseVolume === null ? clamp01(v.volume) : duckBaseVolume;
      duckBaseVolume = null;
      rampVolume(base);
    }
  }

  /** Listener: scales playback under the host's published volume ceiling. */
  function applyFollowVolume(hostVolume) {
    if (!Number.isFinite(hostVolume)) return;
    const v = findVideo();
    if (!v) return;
    if (followBaseVolume === null) followBaseVolume = clamp01(v.volume);
    rampVolume(followBaseVolume * clamp01(hostVolume));
  }

  /* ---------- floating emoji reactions ---------- */

  let reactBar = null;
  let reactStyleInjected = false;

  function injectReactStyles() {
    if (reactStyleInjected) return;
    reactStyleInjected = true;
    const style = document.createElement('style');
    style.textContent = [
      '.ss-react-bar{position:fixed;right:18px;bottom:110px;display:flex;flex-direction:column;',
      'align-items:center;gap:2px;pointer-events:none;z-index:99999;}',
      '.ss-react-emoji{font-size:34px;line-height:1;animation:ss-react-float 2.6s ease-out forwards;',
      'text-shadow:0 2px 8px rgba(0,0,0,.6);}',
      '@keyframes ss-react-float{0%{opacity:0;transform:translateY(12px) scale(.6);}',
      '15%{opacity:1;transform:translateY(0) scale(1.15);}30%{transform:translateY(-8px) scale(1);}',
      '100%{opacity:0;transform:translateY(-140px) scale(.9);}}',
    ].join('');
    (document.head || document.documentElement).appendChild(style);
  }

  function floatReaction(emoji) {
    if (!emoji || typeof emoji !== 'string') return;
    if (!reactBar) {
      reactBar = document.createElement('div');
      reactBar.className = 'ss-react-bar';
      document.body.appendChild(reactBar);
    }
    injectReactStyles();
    // Cap concurrent emojis so spam never floods the page.
    while (reactBar.childElementCount >= 12) {
      reactBar.removeChild(reactBar.firstChild);
    }
    const span = document.createElement('span');
    span.className = 'ss-react-emoji';
    span.textContent = emoji.slice(0, 8); // textContent only — never innerHTML
    span.addEventListener('animationend', () => {
      if (span.parentNode) span.parentNode.removeChild(span);
    });
    reactBar.appendChild(span);
  }

  /* ---------- duck keyboard shortcut (Ctrl/Cmd+Shift+D) ---------- */

  function duckShortcutMatches(ev) {
    return (ev.ctrlKey || ev.metaKey) && ev.shiftKey &&
      !ev.altKey && (ev.key === 'd' || ev.key === 'D');
  }

  document.addEventListener('keydown', (ev) => {
    if (!duckShortcutMatches(ev)) return;
    // Don't hijack the shortcut while typing in an input.
    const t = ev.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    ev.preventDefault();
    try {
      ext.runtime.sendMessage({ type: 'streamsync:toggleDuck' }).catch(() => {});
    } catch { /* extension context gone */ }
  }, true);

  ext.runtime.onMessage.addListener((msg, sender) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'streamsync:remote' || Array.isArray(msg.actions)) {
      applyRemote(msg.actions);
    } else if (msg.type === 'streamsync:snapshotRequest') {
      // Background wants a fresh snapshot right now (host tick, drift check,
      // queue-play verification). Reply outside the throttle.
      const snap = buildSnapshot();
      snap.manualPause = manualPaused;
      try {
        ext.runtime.sendMessage({ type: 'streamsync:snapshotResponse', snapshot: snap }).catch(() => {});
      } catch { /* extension context gone */ }
    } else if (msg.type === 'streamsync:react') {
      floatReaction(msg.emoji);
    }
  });

  /* ---------- track navigation detection ---------- */

  let lastUrl = window.location.href;
  function onLocationChange() {
    if (window.location.href === lastUrl) return;
    lastUrl = window.location.href;
    attachVideo();
    sendSnapshot(true);
  }

  /* ---------- boot ---------- */

  function start() {
    attachVideo();
    const observer = new MutationObserver(() => {
      attachVideo();
      onLocationChange();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('yt-navigate-finish', () => {
      onLocationChange();
      setTimeout(() => { attachVideo(); sendSnapshot(true); }, 500);
    });
    // Periodic snapshot keeps host publishing fresh even without events.
    setInterval(() => sendSnapshot(true), 2_000);
    sendSnapshot(true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
