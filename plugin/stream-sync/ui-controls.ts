/**
 * StreamSync renderer volume controls (extracted from renderer.ts).
 *
 * Single responsibility: host volume ramping, audio ducking fades and the
 * listener "Follow Host Volume" behavior, plus the duck shortcut matcher.
 * Owns all volume-ramp state; the renderer supplies config/status/feedback
 * through the deps object (no import of renderer.ts — no circular deps).
 */

import { getVideoElement } from './selectors';
import type { EngineStatus, StreamSyncConfig } from './types';

export interface UiControlsDeps {
  getConfig(): StreamSyncConfig;
  getStatus(): EngineStatus | null;
  showFeedback(message: string): void;
  renderStatus(): void;
  /** Invokes the backend duck toggle; null when the context is not ready. */
  invokeDuckToggle(): Promise<unknown> | null;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function createUiControls(deps: UiControlsDeps) {
  /** Unducked local volume captured when a host duck fade starts. */
  let duckBaseVolume: number | null = null;
  /** Listener ceiling captured when "Follow Host Volume" is enabled. */
  let followBaseVolume: number | null = null;
  /** Last applied listener follow target (avoids restarting the ramp). */
  let lastFollowTarget: number | null = null;
  let volumeRampTimer: ReturnType<typeof setInterval> | null = null;

  /** Smoothly ramps video.volume to `target` over ~300ms. */
  function rampVideoVolume(target: number): void {
    if (volumeRampTimer) {
      clearInterval(volumeRampTimer);
      volumeRampTimer = null;
    }
    const video = getVideoElement();
    if (!video) return;
    const clamped = clamp01(target);
    const start = video.volume;
    const delta = clamped - start;
    if (Math.abs(delta) < 0.005) {
      video.volume = clamped;
      return;
    }
    const steps = 6; // ~300ms at 50ms intervals
    let step = 0;
    volumeRampTimer = setInterval(() => {
      const el = getVideoElement();
      if (!el) {
        if (volumeRampTimer) {
          clearInterval(volumeRampTimer);
          volumeRampTimer = null;
        }
        return;
      }
      step += 1;
      const t = Math.min(1, step / steps);
      el.volume = clamp01(start + delta * t);
      if (t >= 1 && volumeRampTimer) {
        clearInterval(volumeRampTimer);
        volumeRampTimer = null;
      }
    }, 50);
  }

  /** Host: fades local playback volume when the duck state changes. */
  function applyDuckState(ducking: boolean, duckLevel: number): void {
    const video = getVideoElement();
    if (!video) return;
    if (ducking) {
      if (duckBaseVolume === null) duckBaseVolume = clamp01(video.volume);
      rampVideoVolume(duckBaseVolume * clamp01(duckLevel));
    } else {
      const base = duckBaseVolume ?? clamp01(video.volume);
      duckBaseVolume = null;
      rampVideoVolume(base);
    }
  }

  /** Listener: applies host_volume (when following) under the local ceiling. */
  function applyFollowVolume(): void {
    const s = deps.getStatus();
    const config = deps.getConfig();
    if (
      !config.followHostVolume ||
      config.mode !== 'listener' ||
      !s ||
      typeof s.hostVolume !== 'number' ||
      !Number.isFinite(s.hostVolume)
    ) {
      return;
    }
    const video = getVideoElement();
    if (!video) return;
    if (followBaseVolume === null) followBaseVolume = clamp01(video.volume);
    const target = clamp01(followBaseVolume * clamp01(s.hostVolume));
    if (
      lastFollowTarget !== null &&
      Math.abs(lastFollowTarget - target) < 0.005
    ) {
      return;
    }
    lastFollowTarget = target;
    rampVideoVolume(target);
  }

  /** Stops following the host volume and restores the pre-follow ceiling. */
  function clearFollowVolume(): void {
    const restore = followBaseVolume;
    followBaseVolume = null;
    lastFollowTarget = null;
    if (restore !== null) rampVideoVolume(restore);
  }

  /** Full state reset for renderer start/stop lifecycle boundaries. */
  function resetVolumeState(): void {
    if (volumeRampTimer) {
      clearInterval(volumeRampTimer);
      volumeRampTimer = null;
    }
    duckBaseVolume = null;
    followBaseVolume = null;
    lastFollowTarget = null;
  }

  /** Enables "Follow Host Volume": captures the ceiling, then applies. */
  function enableFollowHostVolume(): void {
    const video = getVideoElement();
    if (video && followBaseVolume === null) {
      followBaseVolume = clamp01(video.volume);
    }
    lastFollowTarget = null;
    applyFollowVolume();
  }

  /** Invokes the backend duck toggle (button, shortcut, menu action). */
  function invokeToggleDuck(): void {
    const pending = deps.invokeDuckToggle();
    if (!pending) return;
    Promise.resolve(pending)
      .then((raw: unknown) => {
        const res =
          raw !== null && typeof raw === 'object' && !Array.isArray(raw)
            ? (raw as Record<string, unknown>)
            : null;
        if (res && res.ok === false) {
          deps.showFeedback(String(res.error ?? 'Duck toggle failed.'));
        }
        deps.renderStatus();
      })
      .catch((err: unknown) => {
        deps.showFeedback(
          `Duck toggle failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
  }

  /** Parses an Electron-style accelerator such as "CommandOrControl+Shift+D". */
  function duckShortcutMatches(event: KeyboardEvent): boolean {
    const raw = deps.getConfig().duckShortcut.trim();
    if (!raw) return false;
    const parts = raw
      .split('+')
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length < 2) return false;
    const keyPart = parts[parts.length - 1];
    if (!keyPart) return false;
    let needMod = false;
    let needMeta = false;
    let needCtrl = false;
    let needShift = false;
    let needAlt = false;
    for (const part of parts.slice(0, -1)) {
      switch (part.toLowerCase()) {
        case 'commandorcontrol':
        case 'cmdorctrl':
          needMod = true;
          break;
        case 'command':
        case 'cmd':
        case 'meta':
          needMeta = true;
          break;
        case 'control':
        case 'ctrl':
          needCtrl = true;
          break;
        case 'shift':
          needShift = true;
          break;
        case 'alt':
        case 'option':
          needAlt = true;
          break;
      }
    }
    let modOk: boolean;
    if (needMod) {
      modOk = event.metaKey || event.ctrlKey;
    } else if (needMeta) {
      modOk = event.metaKey;
    } else if (needCtrl) {
      modOk = event.ctrlKey;
    } else {
      // No modifier requested: an exact match forbids extra modifiers.
      modOk = !event.metaKey && !event.ctrlKey;
    }
    modOk = modOk && needShift === event.shiftKey && needAlt === event.altKey;
    if (!modOk) return false;
    const key = event.key;
    if (keyPart.length === 1) {
      return key.toUpperCase() === keyPart.toUpperCase();
    }
    if (keyPart.toLowerCase() === 'space') {
      return key === ' ' || key === 'Space';
    }
    return key.toLowerCase() === keyPart.toLowerCase();
  }

  return {
    applyDuckState,
    applyFollowVolume,
    clearFollowVolume,
    enableFollowHostVolume,
    invokeToggleDuck,
    duckShortcutMatches,
    resetVolumeState,
  };
}

export type UiControls = ReturnType<typeof createUiControls>;