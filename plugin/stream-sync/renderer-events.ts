// ---------------------------------------------------------------------------
// Local player snapshot + event reporting (renderer slice)
// ---------------------------------------------------------------------------

import { IPC, type PlayerEvent, type PlayerEventType, type PlayerSnapshot } from './types';
import {
  getArtist,
  getCurrentTime,
  getDuration,
  getPlaybackRate,
  getTitle,
  getVideoElement,
  getVideoId,
  isAdPlaying,
  isPaused,
} from './selectors';
import { isApplyingRemote, state } from './renderer-state';
import { recordVodTransition, vodRecording } from './renderer-vod';

// ---------------------------------------------------------------------------
// Local snapshot + event reporting
// ---------------------------------------------------------------------------

export function buildSnapshot(reason?: string): PlayerSnapshot {
  const video = getVideoElement();
  const data = state.playerApi?.getVideoData();
  const apiVideoId =
    typeof data?.video_id === 'string' && data.video_id.length > 0
      ? data.video_id
      : null;
  const apiTitle =
    typeof data?.title === 'string' && data.title.length > 0
      ? data.title
      : null;
  const apiArtist =
    typeof data?.author === 'string' && data.author.length > 0
      ? data.author
      : null;

  const videoId = getVideoId() ?? apiVideoId;
  const title = getTitle() ?? apiTitle;
  const artist = getArtist() ?? apiArtist;

  let currentTime = getCurrentTime();
  if (!video && state.playerApi && typeof state.playerApi.getCurrentTime === 'function') {
    const fromApi = state.playerApi.getCurrentTime();
    if (Number.isFinite(fromApi) && fromApi >= 0) currentTime = fromApi;
  }

  let duration = getDuration();
  if (duration <= 0) {
    let fromApi = 0;
    if (state.playerApi && typeof state.playerApi.getDuration === 'function') {
      fromApi = state.playerApi.getDuration();
    }
    if (!Number.isFinite(fromApi) || fromApi <= 0) {
      const parsed = Number(
        (data as Record<string, unknown> | undefined)?.lengthSeconds,
      );
      fromApi = Number.isFinite(parsed) ? parsed : 0;
    }
    if (Number.isFinite(fromApi) && fromApi > 0) duration = fromApi;
  }

  let paused = video ? isPaused() : true;
  if (!video && state.playerApi && typeof state.playerApi.getPlayerState === 'function') {
    paused = state.playerApi.getPlayerState() !== 1;
  }

  let playbackRate = getPlaybackRate();
  if (!video && state.playerApi && typeof state.playerApi.getPlaybackRate === 'function') {
    const fromApi = state.playerApi.getPlaybackRate();
    if (Number.isFinite(fromApi) && fromApi > 0) playbackRate = fromApi;
  }

  // Radio-advance detection (v2.3): if the previous sample sat within ~3s of
  // its end and the videoId has now changed, YTM's radio/autoplay queue swapped
  // tracks before our 'ended' pause landed (or 'ended' never fired at all
  // because the element was swapped). Mark it ended so the backend can still
  // advance the queue. Skipped while one of our own loads is in flight — that
  // swap is a StreamSync dispatch, not a track ending (the 20s bound re-arms
  // the heuristic if the load never lands).
  const loadInFlight =
    state.loadTargetVideoId !== null && Date.now() - state.loadAttemptAt < 20_000;
  if (
    state.lastSampleVideoId &&
    state.lastSampleNearEnd &&
    videoId !== state.lastSampleVideoId &&
    !loadInFlight
  ) {
    state.endedFlag = true;
    state.endedVideoId = state.lastSampleVideoId;
  }
  state.lastSampleVideoId = videoId;
  state.lastSampleNearEnd =
    duration > 0 && Number.isFinite(duration) && currentTime >= duration - 3;

  const snapshot: PlayerSnapshot = {
    videoId,
    title,
    artist,
    duration: duration > 0 && Number.isFinite(duration) ? duration : null,
    currentTime: Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0,
    paused,
    playbackRate:
      Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1,
    isAd: isAdPlaying(),
    ended: state.endedFlag,
    at: Date.now(),
  };
  // v1.5: report player volume so the backend can publish host_volume.
  if (video && Number.isFinite(video.volume)) {
    snapshot.volume = Math.min(1, Math.max(0, video.volume));
  }
  if (reason) snapshot.reason = reason;
  return snapshot;
}

/** Returns true when this is the first identity or the track changed. */
function updateTrackIdentity(snapshot: PlayerSnapshot): {
  changed: boolean;
  first: boolean;
} {
  const first = !state.hasTrackIdentity;
  const changed =
    state.hasTrackIdentity &&
    (snapshot.videoId !== state.lastVideoId || snapshot.title !== state.lastTitle);
  state.hasTrackIdentity = true;
  state.lastVideoId = snapshot.videoId;
  state.lastTitle = snapshot.title;
  return { changed, first };
}

export function emitPlayerEvent(requestedType: PlayerEventType): void {
  if (!state.ctx) return;
  const snapshot = buildSnapshot(requestedType);
  const { changed } = updateTrackIdentity(snapshot);
  if (vodRecording) recordVodTransition(snapshot);
  const type: PlayerEventType =
    changed && requestedType !== 'track_change'
      ? 'track_change'
      : requestedType;
  if (state.applyingRemote || Date.now() < state.remoteGuardUntil) {
    // A remote dispatch is in flight. Echoes of that dispatch are dropped,
    // but a genuine play/pause toggle by the user must not be lost: queue it
    // and flush once the suppression window closes.
    if ((type === 'play' || type === 'pause') && !state.activeEchoTypes.has(type)) {
      if (type === 'pause') {
        // A genuine local pause overrides any in-flight remote play: cancel
        // the dispatch so it cannot resume playback afterwards.
        state.remoteDispatchId += 1;
      }
      queueManualToggle(type);
    }
    return;
  }
  const event: PlayerEvent = { type, snapshot };
  try {
    state.ctx.ipc.send(IPC.playerEvent, event);
  } catch {
    // Renderer shutting down.
  }
}

export function handleSnapshotRequest(requestId: unknown): void {
  if (!state.ctx || typeof requestId !== 'string') return;
  const snapshot = buildSnapshot('snapshot');
  const { changed } = updateTrackIdentity(snapshot);
  if (vodRecording) recordVodTransition(snapshot);
  state.ctx.ipc.send(IPC.snapshotResponse, requestId, snapshot);
  if (changed && !isApplyingRemote()) {
    const event: PlayerEvent = { type: 'track_change', snapshot };
    state.ctx.ipc.send(IPC.playerEvent, event);
  }
}

export function attachDomListeners(): void {
  const onEvent =
    (type: PlayerEventType): EventListener =>
    (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLVideoElement)) return;
      if (type === 'play') {
        // A genuine play of the SAME track that ended (user hit replay) clears
        // the ended flag. A play of a DIFFERENT video is YTM's radio advancing —
        // keep the flag so the backend auto-plays the next queue track instead.
        if (state.endedFlag && getVideoId() === state.endedVideoId) {
          state.endedFlag = false;
          state.endedVideoId = null;
        }
        if (state.loadTargetVideoId && getVideoId() === state.loadTargetVideoId) {
          // Our load landed and playback started on the target track.
          state.loadTargetVideoId = null;
        }
      }
      emitPlayerEvent(type);
    };

  // The moment a track ends, freeze it (v2.3): pause immediately so YTM's
  // radio cannot continue unattended — any further movement must come through
  // an explicit StreamSync dispatch — and report the ended flag right away so
  // the backend can advance the queue. Emitted as 'state' (not 'pause') so a
  // track end is never recorded as a genuine manual pause.
  const onEnded: EventListener = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLVideoElement)) return;
    state.endedFlag = true;
    state.endedVideoId = getVideoId();
    try {
      target.pause();
    } catch {
      // Element may already be detached by an SPA swap.
    }
    emitPlayerEvent('state');
  };
  document.addEventListener('ended', onEnded, true);
  state.domListeners.push({ type: 'ended', listener: onEnded });

  const map: Array<[string, PlayerEventType]> = [
    ['play', 'play'],
    ['pause', 'pause'],
    ['seeking', 'seek'],
    ['seeked', 'seek'],
    ['ratechange', 'rate'],
    ['loadedmetadata', 'state'],
    ['durationchange', 'state'],
    ['emptied', 'state'],
  ];
  for (const [domEvent, playerType] of map) {
    const listener = onEvent(playerType);
    document.addEventListener(domEvent, listener, true);
    state.domListeners.push({ type: domEvent, listener });
  }

  // v1.5: duck shortcut while the app window has focus (the backend may also
  // register it as a global shortcut; ignore typing inside form controls).
  const duckKey = (rawEvent: Event): void => {
    if (!(rawEvent instanceof KeyboardEvent)) return;
    const event = rawEvent;
    if (!state.uiControls.duckShortcutMatches(event)) return;
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLElement && target.isContentEditable)
    ) {
      return;
    }
    event.preventDefault();
    state.uiControls.invokeToggleDuck();
  };
  document.addEventListener('keydown', duckKey, true);
  state.domListeners.push({ type: 'keydown', listener: duckKey });
}

export function detachDomListeners(): void {
  for (const { type, listener } of state.domListeners) {
    document.removeEventListener(type, listener, true);
  }
  state.domListeners = [];
}

/**
 * Queues a genuine play/pause toggle that was suppressed while a remote
 * dispatch was being applied, and schedules a flush once the suppression
 * window closes.
 */
function queueManualToggle(toggle: 'pause' | 'play'): void {
  // Latest toggle wins: a pause following a play during the window (or vice
  // versa) should only report the last one.
  state.pendingManualToggle = toggle;
  if (state.manualFlushTimer) return;
  state.manualFlushAttempts = 0;
  state.manualFlushTimer = setTimeout(flushPendingManualToggle, 150);
}

function flushPendingManualToggle(): void {
  state.manualFlushTimer = null;
  const queued = state.pendingManualToggle;
  if (!state.ctx || queued === null) return;
  if (isApplyingRemote()) {
    // Suppression window still open (or a new dispatch started); retry with
    // a bound so a stuck state cannot spin forever.
    if (state.manualFlushAttempts >= 20) {
      state.pendingManualToggle = null;
      state.manualFlushAttempts = 0;
      return;
    }
    state.manualFlushAttempts += 1;
    state.manualFlushTimer = setTimeout(flushPendingManualToggle, 150);
    return;
  }
  state.pendingManualToggle = null;
  state.manualFlushAttempts = 0;
  // Report the live player state at flush time so a toggle made during the
  // window cannot go stale (e.g. the user already toggled back), but send the
  // explicitly queued type: deriving it from snapshot.paused could mislabel a
  // remote play echo as a manual pause when state changed mid-window.
  const snapshot = buildSnapshot('manual_toggle');
  try {
    state.ctx.ipc.send(IPC.playerEvent, { type: queued, snapshot });
  } catch {
    // Renderer shutting down.
  }
}
