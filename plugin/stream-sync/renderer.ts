/**
 * StreamSync renderer: lightweight UI panel, local player state reporting and
 * remote action execution. No network/timers/drift logic lives here; the
 * main-process backend owns the sync engine.
 *
 * This file is pure glue: it wires the extracted renderer-* modules together,
 * owns the plugin lifecycle (start/stop/config/api-ready) and exports the
 * `renderer` object consumed by index.ts. All DOM construction lives in
 * renderer-panel-*.ts; all state lives in renderer-state.ts.
 */
import { createRenderer } from '@/utils';

import { IPC, normalizeConfig, type EngineStatus, type StreamSyncConfig } from './types';
import { setPlaybackRate } from './selectors';

import type { RendererContext } from '@/types/contexts';
import type { MusicPlayer } from '@/types/music-player';

import { createUiControls } from './ui-controls';
import { createUiQueue } from './ui-queue';

import { isRecord, state } from './renderer-state';
import { showFeedback } from './renderer-dom';
import { renderStatus } from './renderer-status';
import { syncConfigUI } from './renderer-config';
import {
  attachDomListeners,
  detachDomListeners,
  emitPlayerEvent,
  handleSnapshotRequest,
} from './renderer-events';
import {
  queuePlayRemote,
  queueRemoveRemote,
  queueVoteRemote,
} from './renderer-suggestions';
import {
  activeDirectoryOrigin,
  joinRandomRoom,
  loadDirectory,
  renderDirectory,
} from './renderer-directory';
import { handleReaction } from './renderer-reactions';
import { handleApplyRemote } from './renderer-remote';
import { buildPanelDom } from './renderer-panel-dom';
import { mapPanelUi } from './renderer-panel-ui';
import { bindPanelControls } from './renderer-panel-bindings';
import { bindPanelToggles } from './renderer-panel-toggles';

// ---------------------------------------------------------------------------
// Extracted UI modules (volume/duck controls + Up-Next Queue panel)
// ---------------------------------------------------------------------------

state.uiControls = createUiControls({
  getConfig: () => state.config,
  getStatus: () => state.status,
  showFeedback,
  renderStatus,
  invokeDuckToggle: () => (state.ctx ? state.ctx.ipc.invoke(IPC.toggleDuck) : null),
});

state.uiQueue = createUiQueue({
  getCtx: () => state.ctx,
  getUi: () => state.ui,
  showFeedback,
  onPlay: queuePlayRemote,
  onRemove: queueRemoveRemote,
  onVote: queueVoteRemote,
});

// ---------------------------------------------------------------------------
// Panel construction
// ---------------------------------------------------------------------------

function createPanel(): void {
  if (state.panel) state.panel.remove();
  state.panel = document.createElement('div');
  state.panel.id = 'stream-sync-panel';
  state.panel.className = 'stream-sync-panel ss-onboarding-active';

  buildPanelDom(state.panel);

  document.body.appendChild(state.panel);
  const root = state.panel;
  // v2.3: when openPanelOnStartup is disabled, start collapsed so the panel
  // does not pop open at launch — menu clicks still expand it via openPanel().
  if (!state.config.openPanelOnStartup) {
    state.panel.classList.add('ss-collapsed');
    const collapseBtn = state.panel.querySelector<HTMLElement>('[data-el="collapse"]');
    if (collapseBtn) {
      collapseBtn.textContent = '+';
      collapseBtn.setAttribute('aria-label', 'Expand StreamSync panel');
      collapseBtn.title = 'Expand panel';
    }
  }
  mapPanelUi(root);
  bindPanelControls();
  bindPanelToggles();

  syncConfigUI();
  renderStatus();
  renderDirectory();
}

function openPanel(): void {
  if (!state.ui) return;
  state.ui.root.classList.remove('ss-collapsed');
  state.ui.root.style.display = '';
  state.ui.collapse.textContent = '−';
  state.ui.collapse.setAttribute('aria-label', 'Collapse StreamSync panel');
}

// ---------------------------------------------------------------------------
// Renderer lifecycle
// ---------------------------------------------------------------------------

async function startRenderer(
  context: RendererContext<StreamSyncConfig>,
): Promise<void> {
  state.ctx = context;
  state.config = normalizeConfig(await context.getConfig());
  state.status = null;
  state.applyingRemote = false;
  state.remoteGuardUntil = 0;
  state.rateAdjusted = false;
  state.pendingLoad = null;
  state.hasTrackIdentity = false;
  state.lastVideoId = null;
  state.lastTitle = null;
  state.directory = null;
  state.directoryOrigin = '';
  state.directoryLoading = false;
  state.directoryError = null;
  // v1.5: reset duck/follow volume state for the new session.
  state.uiControls.resetVolumeState();

  attachDomListeners();
  createPanel();

  context.ipc.on(IPC.status, (raw: unknown) => {
    if (!isRecord(raw)) return;
    state.status = raw as unknown as EngineStatus;
    renderStatus();
  });
  context.ipc.on(IPC.requestSnapshot, (requestId: unknown) => {
    handleSnapshotRequest(requestId);
  });
  context.ipc.on(IPC.applyRemote, (raw: unknown) => {
    handleApplyRemote(raw).catch(() => {});
  });
  context.ipc.on(IPC.openPanel, (section: unknown) => {
    openPanel();
    if (section === 'directory') {
      state.ui?.directoryList.scrollIntoView?.({ block: 'nearest' });
    } else if (section === 'random') {
      // Menu action: join a random live room from the directory filter.
      joinRandomRoom().catch(() => {});
    } else if (section === 'duck') {
      // Menu action: toggle audio ducking through the backend engine.
      state.uiControls.invokeToggleDuck();
    }
  });
  context.ipc.on(IPC.reaction, (raw: unknown) => {
    handleReaction(raw);
  });
  context.ipc.on(IPC.duckApplied, (raw: unknown) => {
    if (!isRecord(raw)) return;
    const ducking = raw.ducking === true;
    const level =
      typeof raw.duckLevel === 'number' && Number.isFinite(raw.duckLevel)
        ? raw.duckLevel
        : state.config.duckLevel;
    state.uiControls.applyDuckState(ducking, level);
  });

  try {
    const initial = (await context.ipc.invoke(IPC.getStatus)) as unknown;
    if (isRecord(initial)) state.status = initial as unknown as EngineStatus;
  } catch {
    // Backend not ready yet; status events will populate the panel.
  }

  syncConfigUI();
  renderStatus();
  renderDirectory();
  emitPlayerEvent('state');
  // Skip the directory fetch when sync is off (and there is no origin to
  // load anyway); switching modes re-triggers it via updateConfig.
  if (state.config.mode !== 'off' && activeDirectoryOrigin())
    loadDirectory().catch(() => {});
}

function stopRenderer(context: RendererContext<StreamSyncConfig>): void {
  if (state.remoteReleaseTimer) {
    clearTimeout(state.remoteReleaseTimer);
    state.remoteReleaseTimer = null;
  }
  if (state.feedbackTimer) {
    clearTimeout(state.feedbackTimer);
    state.feedbackTimer = null;
  }
  if (state.nowPlayingTimer) {
    clearInterval(state.nowPlayingTimer);
    state.nowPlayingTimer = null;
  }
  detachDomListeners();
  for (const channel of [
    IPC.status,
    IPC.requestSnapshot,
    IPC.applyRemote,
    IPC.openPanel,
    IPC.reaction,
    IPC.duckApplied,
  ]) {
    context.ipc.removeAllListeners(channel);
  }
  state.uiControls.resetVolumeState();
  if (state.rateAdjusted) {
    setPlaybackRate(1);
    state.rateAdjusted = false;
  }
  if (state.videoDataListener && state.playerApi) {
    try {
      state.playerApi.removeEventListener('videodatachange', state.videoDataListener);
    } catch {
      // Player API may already be torn down.
    }
  }
  state.videoDataListener = null;
  if (state.panel) {
    state.panel.remove();
    state.panel = null;
  }
  state.ui = null;
  state.playerApi = null;
  state.apiListenersAttached = false;
  state.pendingLoad = null;
  state.applyingRemote = false;
  // Invalidate any in-flight remote dispatch so its remaining actions are
  // skipped instead of running against a torn-down renderer.
  state.remoteDispatchId += 1;
  state.remoteGuardUntil = 0;
  state.activeEchoTypes.clear();
  state.pendingManualToggle = null;
  state.manualFlushAttempts = 0;
  if (state.manualFlushTimer) {
    clearTimeout(state.manualFlushTimer);
    state.manualFlushTimer = null;
  }
  state.status = null;
  // Invalidate in-flight directory responses so a reply from an earlier
  // session cannot populate state after a restart.
  state.directoryRequestId += 1;
  state.directory = null;
  state.directoryOrigin = '';
  state.directoryLoading = false;
  state.directoryError = null;
  state.hasTrackIdentity = false;
  state.lastVideoId = null;
  state.lastTitle = null;
  state.endedFlag = false;
  state.endedVideoId = null;
  state.loadTargetVideoId = null;
  state.loadAttemptAt = 0;
  state.lastSampleVideoId = null;
  state.lastSampleNearEnd = false;
  state.ctx = null;
}

function onConfigChange(newConfig: StreamSyncConfig): void {
  const previousOrigin = activeDirectoryOrigin();
  const wasOff = state.config.mode === 'off';
  state.config = normalizeConfig(newConfig);
  // Leaving listener mode or disabling follow must not leave the volume
  // stuck at a ducked/scaled value. (clearFollowVolume is a no-op when no
  // follow ceiling was captured.)
  if (!state.config.followHostVolume || state.config.mode !== 'listener') {
    state.uiControls.clearFollowVolume();
  }
  syncConfigUI();
  renderStatus();
  const nextOrigin = activeDirectoryOrigin();
  if (
    (nextOrigin && nextOrigin !== previousOrigin) ||
    (state.config.mode !== 'off' && (wasOff || state.directory === null) && nextOrigin)
  ) {
    loadDirectory().catch(() => {});
  } else if (!nextOrigin && state.directory !== null) {
    state.directory = null;
    state.directoryOrigin = '';
    state.directoryError = null;
    renderDirectory();
  }
}

function onPlayerApiReady(api: MusicPlayer): void {
  state.playerApi = api;
  if (!state.apiListenersAttached && typeof api.addEventListener === 'function') {
    state.apiListenersAttached = true;
    state.videoDataListener = () => {
      window.setTimeout(() => emitPlayerEvent('state'), 0);
    };
    api.addEventListener('videodatachange', state.videoDataListener);
  }
  if (state.pendingLoad && typeof api.loadVideoById === 'function') {
    const load = state.pendingLoad;
    state.pendingLoad = null;
    try {
      api.loadVideoById(load.videoId, load.startSeconds, 'default');
    } catch {
      // Ignore player API load errors; the backend will correct on next tick.
    }
  }
  window.setTimeout(() => emitPlayerEvent('state'), 0);
}

export const renderer = createRenderer<object, StreamSyncConfig>({
  start: startRenderer,
  stop: stopRenderer,
  onConfigChange,
  onPlayerApiReady,
});
