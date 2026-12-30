/* StreamSync content — sync (Modularization Pass 4): remote dispatch guard, SPA navigation, applyLoad/applyRemote. Extracted from
 * content.js; loaded via manifest content_scripts in order. Top-level declarations
 * use var so re-injection after an extension reload cannot throw redeclaration errors. */
'use strict';

  /* ---------- remote actions from background ---------- */

  // While a remote dispatch is in flight, echoes of that dispatch must be
  // dropped — but a genuine user play/pause toggle during the window must
  // not be lost: remember it and flush once the suppression window closes
  // (mirrors renderer.ts activeEchoTypes / queueManualToggle).
  var activeEchoTypes = new Set(); // 'play'/'pause' types we applied remotely
  var pendingManualToggle = null;  // genuine paused-state seen during the window
  var guardFlushTimer = null;
  var remoteDispatchId = 0;        // bumped to cancel in-flight delayed loads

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

  /** Drift-nudge guard: YouTube Music sometimes resets playbackRate to 1 on
   * its own (track switch, buffer stall), silently undoing the host's nudge.
   * Re-apply the last target rate whenever it sticks around; no-op when no
   * nudge is in flight (targetRate === 1). */
  function onRateChange() {
    const v = findVideo();
    if (!v || targetRate === 1) return;
    try {
      if (Math.abs(v.playbackRate - targetRate) > 0.005) v.playbackRate = targetRate;
    } catch { /* element detached — ignore */ }
  }

  /* ---------- SPA navigation helpers ---------- */

  /** Video id currently loaded in the player element. Deliberately NOT read
   * from the URL: after an SPA navigation the ?v= param changes immediately
   * even when the player has not picked up the new track yet, so only the
   * player's own getVideoData() proves a load actually happened. */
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

  /** Try YTM's internal SPA navigation via the yt-navigate CustomEvent and/or
   * ytmusic-app.navigate_() (no full reload → no beforeunload prompt). Raw
   * pushState/popstate is deliberately NOT used here: it desyncs YTM's router
   * from the player and was one cause of stranded / autoplay-queue loads.
   * Returns true only when a navigation was actually kicked off; verification
   * and the hard-navigation fallback then run asynchronously. */
  function trySpaLoad(videoId, myDispatch, url) {
    if (window.location.hostname !== "music.youtube.com") return false;
    try {
      ext.runtime.sendMessage({ type: "streamsync:spaNavigate", videoId }).catch(() => {});
    } catch {}
    try {
      const app = document.querySelector("ytmusic-app");
      if (app && typeof app.navigate_ === "function") {
        app.navigate_(`/watch?v=${encodeURIComponent(videoId)}`);
      }
    } catch {}
    setTimeout(() => {
      if (myDispatch !== remoteDispatchId) return;
      if (window.location.hostname !== "music.youtube.com") return;
      if (playerVideoId() === videoId) return;
      hardLoadFallback(url);
    }, 2_200);
    return true;
  }

  function applyLoad(action) {
    const videoId = action.videoId;
    if (typeof videoId !== 'string' || !VIDEO_ID_RE.test(videoId)) return;
    // Strict per-track cooldown: ignore repeat dispatches of the same video
    // within 3.5s of the last attempt — even while that load is still in
    // flight and regardless of what the URL shows now — so navigation spam
    // cannot thrash the player.
    if (loadAttemptVideoId === videoId && Date.now() - loadAttemptAt < 3_500) return;

    const start = Number.isFinite(action.startSeconds) ? Math.max(0, action.startSeconds) : 0;
    const play = action.play !== false;
    guard(1500);
    loadAttemptVideoId = videoId;
    loadAttemptAt = Date.now();
    // A fresh dispatch supersedes any pending track-end signal, and marks the
    // target so buildSnapshot's radio-advance heuristic stays quiet while the
    // SPA swaps streams (see declaration block).
    endedFlag = false;
    endedVideoId = null;
    loadTargetVideoId = videoId;
    const myDispatch = ++remoteDispatchId;
    targetRate = 1; // stale nudge from the old track must not carry over

    // Remember where we want to end up; tryPendingLoadSync() keeps retrying
    // (events + 500ms poll) until the seek lands and playback state matches,
    // so a slow SPA load can no longer strand the player at 0:00 paused.
    startPendingLoadSync({ videoId, startSeconds: start, play, createdAt: Date.now() });

    // Kill the old track's audio immediately: without this, the previous song
    // keeps playing (muted or not) for the 1–2s it takes the SPA load to swap
    // streams, bleeding into the new track. tryPendingLoadSync() unmutes once
    // the new stream is ready (unless a mute was explicitly requested).
    const cur = findVideo();
    if (cur && playerVideoId() !== videoId) {
      try {
        activeEchoTypes.add('pause');
        if (!cur.paused) cur.pause();
        transitionMuted = true;
        cur.muted = true;
      } catch { /* element detached — the load will replace it anyway */ }
    }

    // Navigate: prefer YTM's internal SPA navigation on music.youtube.com — a
    // full page load triggers YouTube Music's beforeunload prompt in Firefox.
    // If the SPA path fails to load the track, fall back to a hard navigation
    // with beforeunload neutralised (see trySpaLoad / background.js).
    const url = `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}&t=${Math.floor(start)}s`;
    if (window.location.hostname === 'music.youtube.com' && trySpaLoad(videoId, myDispatch, url)) {
      // SPA navigation in flight — verification + fallback are async.
    } else {
      // No usable navigate_(): hard-navigate with beforeunload neutralised
      // (see hardLoadFallback / background.js streamsync:clearBeforeUnload).
      hardLoadFallback(url);
    }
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
            if (Number.isFinite(r) && r > 0) {
              const clamped = Math.min(4, Math.max(0.25, r));
              v.playbackRate = clamped;
              // Remember the target so onRateChange can re-apply it if YTM
              // resets playbackRate to 1 mid-nudge.
              targetRate = clamped;
            } else {
              targetRate = 1;
            }
          } catch { /* ignore */ }
          break;
        }
        case 'play': {
          const v = findVideo();
          if (!v) break;
          // A host-driven resume supersedes a paused load-sync target: flip it
          // to playing and re-base the elapsed clock, so the retry loop seeks
          // to (paused pos + time since resume) instead of fighting playback.
          if (pendingLoadSync && !pendingLoadSync.play) {
            pendingLoadSync.play = true;
            pendingLoadSync.createdAt = Date.now();
          }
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
          // A host-driven pause supersedes a playing load-sync target so the
          // retry loop cannot resume playback against the host's intent.
          if (pendingLoadSync) pendingLoadSync.play = false;
          activeEchoTypes.add('pause');
          guard(800);
          try { if (!v.paused) v.pause(); } catch { /* ignore */ }
          break;
        }
        case 'mute': {
          const v = findVideo();
          if (!v) break;
          userMuted = true; // explicit — a pending transition must not auto-unmute
          try { v.muted = true; } catch { /* ignore */ }
          break;
        }
        case 'unmute': {
          const v = findVideo();
          if (!v) break;
          userMuted = false;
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

