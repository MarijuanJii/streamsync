// ---------------------------------------------------------------------------
// Engine status panel rendering (renderer slice)
// All DOM uses createElement/textContent (no innerHTML).
// ---------------------------------------------------------------------------

import { SELF_HOST_GUIDE_URL } from './protocol';
import { STREAM_MODE_OFFSET_S } from './types';
import { formatPlaybackRate } from './renderer-config';
import { renderSuggestions } from './renderer-suggestions';
import { renderNowPlaying } from './renderer-now-playing';
import { state } from './renderer-state';

/** True when a backend error is the community relay daily-quota message. */
function isQuotaError(error: string): boolean {
  return error.includes('daily free limit');
}

/**
 * Renders an engine/directory error into `el`. Quota errors additionally get
 * a quick link to the Self-Hosting Setup Guide so users can escape the
 * community relay's daily free limit.
 */
export function renderErrorWithGuideLink(el: HTMLElement, error: string): void {
  el.textContent = error;
  if (!isQuotaError(error)) return;
  const link = document.createElement('a');
  link.href = SELF_HOST_GUIDE_URL;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.className = 'ss-quota-link';
  link.textContent = 'Open the Self-Hosting Setup Guide →';
  el.appendChild(link);
}

export function renderStatus(): void {
  if (!state.ui) return;
  const s = state.status;
  const modeLabel =
    state.config.mode === 'host'
      ? 'Host'
      : state.config.mode === 'listener'
        ? 'Listener'
        : 'Off';
  if (!s) {
    state.ui.statusSummary.textContent = `${modeLabel} — waiting for backend status…`;
    state.ui.dot.className = 'ss-dot ss-dot-idle';
    state.ui.statusDetails.replaceChildren();
    state.ui.errorLine.textContent = '';
    state.ui.duckBadge.style.display = 'none';
    renderNowPlaying(null);
    renderSuggestions(null);
    state.uiQueue.renderQueue(null);
    return;
  }
  const stateLabel = s.running ? 'running' : 'stopped';
  const connectedLabel = s.connected ? 'connected' : 'disconnected';
  state.ui.statusSummary.textContent = `${modeLabel} ${stateLabel} · ${connectedLabel} · ${s.transport}`;
  state.ui.dot.className = `ss-dot ${
    s.error
      ? 'ss-dot-error'
      : s.running && s.connected
        ? 'ss-dot-live'
        : s.running
          ? 'ss-dot-warn'
          : 'ss-dot-idle'
  }`;
  const rows: Array<[string, string]> = [
    ['Room', s.room || '(unset)'],
    ['Relay', s.relay || '(unset)'],
    ['Directory relay', s.directoryRelay || '(unset)'],
    ['Transport', `${s.transport}${s.connected ? '' : ' (offline)'}`],
    [
      'Clock',
      s.clockSynced
        ? `synced · offset ${s.clockOffsetMs >= 0 ? '+' : ''}${s.clockOffsetMs.toFixed(0)}ms${s.rttMs !== null ? ` · rtt ${s.rttMs.toFixed(0)}ms` : ''}`
        : 'not synced',
    ],
    [
      'Drift',
      s.driftS === null
        ? '—'
        : `${s.driftS >= 0 ? '+' : ''}${s.driftS.toFixed(2)}s`,
    ],
    [
      'Playback rate',
      s.playbackRate === null ? '—' : formatPlaybackRate(s.playbackRate),
    ],
    [
      'Stream Mode',
      s.streamMode ? `on (${STREAM_MODE_OFFSET_S.toFixed(1)}s offset)` : 'off',
    ],
    ['Manual pause', s.manualPause ? 'yes' : 'no'],
    [
      'Seq / packet',
      `${s.lastSeq}${s.lastPacketAt ? ` · ${new Date(s.lastPacketAt).toLocaleTimeString()}` : ''}`,
    ],
    ['Listeners', s.listeners === null ? '—' : String(s.listeners)],
    [
      'Relay version',
      s.relayVersion
        ? `${s.relayVersion}${s.minPluginVersion ? ` (min plugin ${s.minPluginVersion})` : ''}`
        : '—',
    ],
    ['Applying remote', s.applyingRemote ? 'yes' : 'no'],
    ['Ducking', s.ducking ? 'on' : 'off'],
    [
      'Host volume',
      typeof s.hostVolume === 'number' && Number.isFinite(s.hostVolume)
        ? `${Math.round(s.hostVolume * 100)}%`
        : '—',
    ],
  ];
  state.ui.statusDetails.replaceChildren();
  for (const [label, value] of rows) {
    const row = document.createElement('div');
    row.className = 'ss-status-row';
    const labelEl = document.createElement('span');
    labelEl.textContent = label;
    const valueEl = document.createElement('strong');
    valueEl.textContent = value;
    row.appendChild(labelEl);
    row.appendChild(valueEl);
    state.ui.statusDetails.appendChild(row);
  }
  state.ui.errorLine.textContent = '';
  if (s.error) {
    renderErrorWithGuideLink(state.ui.errorLine, s.error);
  }
  state.ui.errorLine.style.display = s.error ? 'block' : 'none';
  // v1.5: duck button/status + listener "host speaking" badge.
  const ducking = s.ducking === true;
  state.ui.duckToggle.textContent = ducking ? '🎙 Unduck Audio' : '🎙 Duck Audio';
  state.ui.duckToggle.classList.toggle('ss-duck-active', ducking);
  const hostVolumeLabel =
    typeof s.hostVolume === 'number' && Number.isFinite(s.hostVolume)
      ? `${Math.round(s.hostVolume * 100)}%`
      : null;
  state.ui.duckStatus.textContent = ducking
    ? `Ducked to ${hostVolumeLabel ?? `${Math.round(state.config.duckLevel * 100)}%`}`
    : state.config.syncHostVolume
      ? 'Host volume sync on'
      : '';
  state.ui.duckBadge.style.display =
    ducking && state.config.mode === 'listener' ? '' : 'none';
  state.uiControls.applyFollowVolume();
  renderNowPlaying(s);
  renderSuggestions(s);
  state.uiQueue.renderQueue(s);
  state.uiQueue.renderSessionHistory(s);
}
