// ---------------------------------------------------------------------------
// Config mutation + UI sync (renderer slice)
// ---------------------------------------------------------------------------

import { ACCENT_COLOR_RE } from './protocol';
import {
  buildDiscordMessage,
  buildInviteLink,
  buildOverlayUrl,
  normalizeConfig,
  type StreamSyncConfig,
} from './types';
import { showFeedback } from './renderer-dom';
import { state } from './renderer-state';
import { stopVodRecording, vodRecording } from './renderer-vod';
import { activeDirectoryOrigin, loadDirectory } from './renderer-directory';

export function updateConfig(patch: Partial<Omit<StreamSyncConfig, 'enabled'>>): void {
  if (!state.ctx) return;
  const previousOrigin = activeDirectoryOrigin();
  const wasOff = state.config.mode === 'off';
  state.config = normalizeConfig({ ...state.config, ...patch });
  syncConfigUI();
  // The directory is fetched per origin; reload (or clear) when the effective
  // origin changes so the list never shows rooms from a stale relay. Also
  // load on an off→active transition (Off-mode startup stays free of network
  // requests) or whenever an active mode has no directory loaded yet.
  const nextOrigin = activeDirectoryOrigin();
  if (
    nextOrigin !== previousOrigin ||
    (state.config.mode !== 'off' && (wasOff || state.directory === null))
  ) {
    loadDirectory().catch(() => {});
  }
  Promise.resolve(state.ctx.setConfig(patch)).catch((err: unknown) => {
    showFeedback(
      `Could not save settings: ${err instanceof Error ? err.message : String(err)}`,
    );
  });
}

export function syncConfigUI(): void {
  if (!state.ui) return;
  for (const button of state.ui.modeButtons) {
    const active = button.dataset.mode === state.config.mode;
    button.classList.toggle('ss-active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  if (document.activeElement !== state.ui.relayInput)
    state.ui.relayInput.value = state.config.relay;
  if (document.activeElement !== state.ui.directoryInput)
    state.ui.directoryInput.value = state.config.directoryRelay;
  if (document.activeElement !== state.ui.roomInput) state.ui.roomInput.value = state.config.room;
  if (document.activeElement !== state.ui.secretInput)
    state.ui.secretInput.value = state.config.masterSecret;
  if (document.activeElement !== state.ui.displayNameInput) {
    state.ui.displayNameInput.value = state.config.displayName;
  }
  state.ui.hostOptions.style.display = state.config.mode === 'host' ? '' : 'none';
  state.ui.secretField.style.display = state.config.mode === 'host' ? '' : 'none';
  state.ui.vodSection.style.display = state.config.mode === 'host' ? '' : 'none';
  if (state.config.mode !== 'host' && vodRecording) stopVodRecording();
  state.ui.saveRelay.checked = state.config.saveRelay;
  state.ui.openPanelOnStartup.checked = state.config.openPanelOnStartup;
  state.ui.streamMode.checked = state.config.streamMode;
  state.ui.listed.checked = state.config.listed;
  state.ui.allowSuggestions.checked = state.config.allowSuggestions;
  state.ui.allowQueue.checked = state.config.allowQueue;
  state.ui.allowSpicyEmotes.checked = state.config.allowSpicyEmotes;
  state.ui.maxQueueDurationSelect.value = String(state.config.maxQueueDurationS);
  state.ui.autoPlayQueue.checked = state.config.autoPlayQueue;
  state.ui.syncHostVolume.checked = state.config.syncHostVolume;
  for (const [el, value] of [
    [state.ui.streamYoutubeInput, state.config.streamYoutube],
    [state.ui.streamTwitchInput, state.config.streamTwitch],
    [state.ui.streamKickInput, state.config.streamKick],
  ] as const) {
    if (document.activeElement !== el) el.value = value;
  }
  if (document.activeElement !== state.ui.discordUrlInput)
    state.ui.discordUrlInput.value = state.config.discordUrl;
  if (document.activeElement !== state.ui.accentColorInput)
    state.ui.accentColorInput.value = state.config.accentColor;
  if (document.activeElement !== state.ui.discordWebhookInput)
    state.ui.discordWebhookInput.value = state.config.discordWebhookUrl;
  state.ui.accentColorSwatch.value = ACCENT_COLOR_RE.test(state.config.accentColor)
    ? state.config.accentColor
    : '#6366f1';
  state.ui.duckLevelSelect.value = String(state.config.duckLevel);
  if (document.activeElement !== state.ui.duckShortcutInput)
    state.ui.duckShortcutInput.value = state.config.duckShortcut;
  state.ui.globalDuckShortcut.checked = state.config.globalDuckShortcut;
  state.ui.followHostVolume.checked = state.config.followHostVolume;
  state.ui.listenerOptions.style.display =
    state.config.mode === 'listener' ? '' : 'none';
  state.ui.tagSelect.value = state.config.tag;
  const invite = buildInviteLink(state.config.room, state.config.relay);
  state.ui.inviteText.textContent =
    invite || 'Set a valid room and relay to create an invite link.';
  state.ui.copyInvite.disabled = invite.length === 0;
  state.ui.copyDiscord.disabled = buildDiscordMessage(state.config.room, state.config.relay).length === 0;
  state.ui.copyOverlay.disabled = buildOverlayUrl(state.config.room, state.config.relay).length === 0;
  state.ui.inviteText.title = invite;
  state.ui.root.classList.toggle('ss-mode-off', state.config.mode === 'off');
  const isLocalRelay = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test((state.config.relay || '').trim());
  state.ui.localhostWarning.style.display = state.config.mode === 'host' && isLocalRelay ? '' : 'none';
  if (!state.config.mode || state.config.mode === 'off') {
    // Keep the panel visible so the mode can be changed back.
  }
}

export function formatPlaybackRate(rate: number): string {
  const label = `${rate.toFixed(2)}x`;
  if (rate > 1.001) return `${label} (catch-up)`;
  if (rate < 0.999) return `${label} (slow-down)`;
  return label;
}
