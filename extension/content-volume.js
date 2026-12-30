/* StreamSync content — volume (Modularization Pass 4): volume ramps: duck + follow-host volume stepping. Extracted from
 * content.js; loaded via manifest content_scripts in order. Top-level declarations
 * use var so re-injection after an extension reload cannot throw redeclaration errors. */
'use strict';

  /* ---------- volume ramps (duck + follow host volume) ---------- */

  var VOLUME_RAMP_STEPS = 6;
  var VOLUME_RAMP_MS = 50; // 6 steps * 50ms ≈ 300ms
  var volumeRampTimer = null;
  var duckBaseVolume = null;   // host: volume before ducking started
  var followBaseVolume = null; // listener: user's ceiling before following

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
