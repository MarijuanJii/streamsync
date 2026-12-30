// ---------------------------------------------------------------------------
// Remote action execution (renderer slice)
// ---------------------------------------------------------------------------

import { IPC, type PlayerEventType, type RemoteAction } from './types';
import { isPaused, pauseVideo, playVideo, setCurrentTime, setPlaybackRate } from './selectors';
import { isRecord, state } from './renderer-state';
import { buildSnapshot } from './renderer-events';

// ---------------------------------------------------------------------------
// Remote action execution
// ---------------------------------------------------------------------------

function sanitizeRemoteActions(raw: unknown): RemoteAction[] {
  if (!Array.isArray(raw)) return [];
  const actions: RemoteAction[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.type !== 'string') continue;
    if (item.type === 'load' && typeof item.videoId === 'string') {
      actions.push({
        type: 'load',
        videoId: item.videoId,
        startSeconds:
          typeof item.startSeconds === 'number' &&
          Number.isFinite(item.startSeconds)
            ? Math.max(0, item.startSeconds)
            : 0,
      });
    } else if (
      item.type === 'seek' &&
      typeof item.seconds === 'number' &&
      Number.isFinite(item.seconds)
    ) {
      actions.push({ type: 'seek', seconds: Math.max(0, item.seconds) });
    } else if (
      item.type === 'rate' &&
      typeof item.rate === 'number' &&
      Number.isFinite(item.rate) &&
      item.rate > 0
    ) {
      actions.push({ type: 'rate', rate: item.rate });
    } else if (item.type === 'play') {
      actions.push({ type: 'play' });
    } else if (item.type === 'pause') {
      actions.push({ type: 'pause' });
    }
  }
  return actions;
}

async function executeRemoteAction(
  action: RemoteAction,
  dispatchId: number,
): Promise<void> {
  if (action.type === 'load') {
    // A fresh dispatch supersedes any pending track-end signal, and marks the
    // target so buildSnapshot's radio-advance heuristic stays quiet while the
    // SPA swaps streams.
    state.endedFlag = false;
    state.endedVideoId = null;
    state.loadTargetVideoId = action.videoId;
    state.loadAttemptAt = Date.now();
    const watchHref = `/watch?v=${encodeURIComponent(action.videoId)}`;
    const ytApp = document.querySelector('ytmusic-app');
    if (ytApp) {
      const link = document.createElement('a');
      link.href = watchHref;
      link.style.display = 'none';
      ytApp.appendChild(link);
      link.click();
      link.remove();
    }
    if (state.playerApi && typeof state.playerApi.loadVideoById === 'function') {
      state.playerApi.loadVideoById(action.videoId, action.startSeconds, 'default');
      state.pendingLoad = null;
    } else {
      state.pendingLoad = {
        videoId: action.videoId,
        startSeconds: action.startSeconds,
      };
    }
    return;
  }
  if (action.type === 'seek') {
    if (!setCurrentTime(action.seconds)) {
      state.playerApi?.seekTo?.(action.seconds);
    }
    return;
  }
  if (action.type === 'rate') {
    state.rateAdjusted = Math.abs(action.rate - 1) > 0.001;
    if (!setPlaybackRate(action.rate)) {
      state.playerApi?.setPlaybackRate?.(action.rate);
    }
    return;
  }
  if (action.type === 'play') {
    const ok = await playVideo();
    // A local pause or teardown during the await cancels this dispatch; do
    // not resume playback through the player API fallback.
    if (!ok && dispatchId === state.remoteDispatchId) state.playerApi?.playVideo?.();
    // Suppress a local 'play' echo only when playback actually started, so
    // a failed remote play cannot swallow a genuine local play event.
    if (dispatchId === state.remoteDispatchId && (ok || !isPaused())) {
      state.activeEchoTypes.add('play');
    }
    return;
  }
  if (action.type === 'pause') {
    if (!pauseVideo()) state.playerApi?.pauseVideo?.();
  }
}

export async function handleApplyRemote(rawPayload: unknown): Promise<void> {
  if (!state.ctx || !isRecord(rawPayload)) return;
  const requestId = rawPayload.requestId;
  if (typeof requestId !== 'string') return;
  const actions = sanitizeRemoteActions(rawPayload.actions);
  const dispatchId = ++state.remoteDispatchId;
  state.remoteDispatchInFlight += 1;
  state.applyingRemote = true;
  state.remoteGuardUntil = Math.max(state.remoteGuardUntil, Date.now() + 250);
  state.activeEchoTypes = echoTypesForActions(actions);
  if (state.remoteReleaseTimer) clearTimeout(state.remoteReleaseTimer);
  try {
    for (const action of actions) {
      // A teardown or a genuine local pause cancels the remaining actions.
      if (dispatchId !== state.remoteDispatchId) break;
      await executeRemoteAction(action, dispatchId);
    }
  } finally {
    state.remoteDispatchInFlight -= 1;
    if (state.remoteReleaseTimer) clearTimeout(state.remoteReleaseTimer);
    if (!state.ctx) {
      // Teardown won the race; stopRenderer already reset the suppression
      // state, so do not resurrect timers or report back.
      state.applyingRemote = false;
    } else {
      state.remoteGuardUntil = Math.max(state.remoteGuardUntil, Date.now() + 250);
      // Only the last in-flight dispatch owns the suppression release: an
      // older timed-out dispatch must not clear applyingRemote while a newer
      // dispatch is still running. A dispatch cancelled by a genuine local
      // pause also lands here with nothing else in flight, so the state
      // cannot stay stuck suppressed.
      if (state.remoteDispatchInFlight === 0) {
        state.remoteReleaseTimer = setTimeout(() => {
          state.remoteReleaseTimer = null;
          state.applyingRemote = false;
          state.remoteGuardUntil = Date.now() + 150;
        }, 200);
      }
      try {
        state.ctx.ipc.send(IPC.remoteApplied, requestId);
      } catch {
        // Ignore shutdown races.
      }
    }
  }
}

/** Player event types a dispatch is expected to echo back from the DOM. */
function echoTypesForActions(actions: RemoteAction[]): Set<PlayerEventType> {
  const types = new Set<PlayerEventType>();
  for (const action of actions) {
    if (action.type === 'load') {
      types.add('state');
      types.add('track_change');
    } else if (action.type !== 'play') {
      // 'play' is registered only once playback actually starts (see
      // executeRemoteAction), so a failed remote play cannot suppress a
      // genuine local play event.
      types.add(action.type);
    }
  }
  return types;
}
