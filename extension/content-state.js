/* StreamSync content — state (Modularization Pass 4): unavailable detection, snapshots, ended handling, autoplay-block tracking. Extracted from
 * content.js; loaded via manifest content_scripts in order. Top-level declarations
 * use var so re-injection after an extension reload cannot throw redeclaration errors. */
'use strict';

  /* ---------- unplayable-video detection (www.youtube.com fallback) ---------- */

  // Phrases YouTube / YouTube Music show when a video cannot be played here
  // (region-locked, owner-restricted, removed). Scoped to player containers
  // so unrelated page copy can never trip the fallback.
  var UNAVAILABLE_RE = /(?:video|track|song)\s+(?:is\s+)?(?:not available|unavailable)|playback on other websites has been disabled|not available in your (?:country|region)/i;

  function detectUnavailable() {
    // Hard signal: the media element itself errored (source removed, DRM fail).
    if (video && video.error) return true;
    // Soft signal: error text inside the player area.
    const scopes = ['ytmusic-player-bar', 'ytmusic-detail-header', '#movie_player', 'ytmusic-player'];
    for (const sel of scopes) {
      const el = document.querySelector(sel);
      if (el && UNAVAILABLE_RE.test(el.textContent || '')) return true;
    }
    return false;
  }

  /** Reports the current video to background exactly once so listener tabs can
   * fall back to www.youtube.com when YouTube Music refuses to play it. Runs
   * from its own timer too — an unavailable page often has no <video> element
   * at all, so snapshot-driven checks would never fire there. Two consecutive
   * detections are required: transient errors during a track swap must not
   * bounce the tab off music.youtube.com. */
  function checkUnavailable() {
    const vid = getVideoId();
    if (!vid || unavailableReported.has(vid)) return;
    if (detectUnavailable()) {
      if (unavailableStrikeVideoId === vid) unavailableStrikes += 1;
      else { unavailableStrikeVideoId = vid; unavailableStrikes = 1; }
      if (unavailableStrikes < 2) return; // confirm before reporting
    } else {
      unavailableStrikeVideoId = null;
      unavailableStrikes = 0;
      return;
    }
    unavailableReported.add(vid);
    try {
      ext.runtime.sendMessage({ type: 'streamsync:loadFailed', videoId: vid }).catch(() => {});
    } catch { /* extension context gone */ }
  }

  /* ---------- snapshot -> background ---------- */

  function buildSnapshot() {
    const { title, artist } = getTitles();
    // Belt-and-suspenders: if playback is running the block cannot stand —
    // clear here too so a missed play/playing event (element swapped etc.)
    // never leaves a stale flag in the snapshot.
    if (autoplayBlocked && video && !video.paused) {
      autoplayBlocked = false;
      updateAutoplayPill();
    }
    const videoId = getVideoId();
    const pos = video ? video.currentTime : 0;
    const duration = video && Number.isFinite(video.duration) ? video.duration : NaN;
    // Radio-advance detection: if the previous sample sat within ~3s of its
    // end and the videoId has now changed, YTM's radio/autoplay queue swapped
    // tracks before our 'ended' pause landed (or 'ended' never fired at all
    // because the element was swapped). Mark it ended so background can still
    // advance the queue. Skipped while one of our own loads is in flight —
    // that swap is a StreamSync dispatch, not a track ending (the 20s bound
    // re-arms the heuristic if the load never lands).
    const loadInFlight = loadTargetVideoId && Date.now() - loadAttemptAt < 20_000;
    if (lastSampleVideoId && lastSampleNearEnd && videoId !== lastSampleVideoId
        && !loadInFlight) {
      endedFlag = true;
      endedVideoId = lastSampleVideoId;
    }
    lastSampleVideoId = videoId;
    lastSampleNearEnd = Number.isFinite(duration) && duration > 0 && pos >= duration - 3;
    return {
      videoId,
      pos,
      duration,
      rate: video ? video.playbackRate : 1,
      paused: video ? video.paused : true,
      autoplayBlocked,
      ended: endedFlag,
      // v2.3: YouTube's own Up-Next/autonav autoplay switch state — background
      // forces it off while queue auto-play is on (host mode).
      ytAutoplayOn: ytAutoplayOn(),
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

  var manualPaused = false;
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
          clearPendingLoadSync();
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

  /* ---------- track end handling ---------- */

  /** The moment the current track ends, YTM's radio/autoplay queue advances
   * to a random song. Pause immediately so the element cannot continue
   * unattended — any further movement must come through an explicit
   * StreamSync dispatch (applyLoad / pendingLoadSync). The pause is marked
   * as an echo inside a short guard window so onPlayState neither records it
   * as a genuine manual pause (which would trip background's manualPause gate
   * and block every future load dispatch) nor cancels an in-flight load sync. */
  function onEnded() {
    const v = findVideo();
    if (v) {
      activeEchoTypes.add('pause');
      guard(600);
      try { v.pause(); } catch { /* ignore */ }
    }
    endedFlag = true;
    endedVideoId = getVideoId();
    sendSnapshot(true);
  }

  /* ---------- autoplay-block tracking ---------- */

  // Browsers refuse play() without prior user interaction (NotAllowedError).
  // When a remote load/play is blocked that way, surface the flag so the
  // panel can point the user at the YouTube Music tab; any genuine playback
  // start clears it again.
  function markAutoplayBlocked() {
    autoplayBlocked = true;
    sendSnapshot(true);
    updateAutoplayPill();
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
      updateAutoplayPill();
    }
  }

  function onPlaybackEvent() {
    // A genuine play of the SAME track that ended (user hit replay) clears
    // the ended flag. A play of a DIFFERENT video is YTM's radio advancing —
    // keep the flag so background auto-plays the next queue track instead.
    if (endedFlag && getVideoId() === endedVideoId) {
      endedFlag = false;
      sendSnapshot(true);
    }
    if (loadTargetVideoId && getVideoId() === loadTargetVideoId) {
      // Our load landed and playback started on the target track.
      loadTargetVideoId = null;
    }
    markPlaybackStarted();
  }

