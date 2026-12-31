// ---------------------------------------------------------------------------
// Panel event bindings: mode/now-playing/reactions/relay/settings wiring
// (renderer slice). All DOM uses addEventListener/createElement only —
// no innerHTML. Listeners are attached once per panel build.
// ---------------------------------------------------------------------------

import {
  IPC,
  defaultConfig,
  randomRoomId,
  randomHex,
  buildInviteLink,
  buildDiscordMessage,
  buildOverlayUrl,
} from './types';
import { ACCENT_COLOR_RE, isValidDiscordWebhookUrl } from './protocol';
import { updateConfig } from './renderer-config';
import { copyText, formatClock, showFeedback } from './renderer-dom';
import { nowPlayingPos, updateNowProgress } from './renderer-now-playing';
import { sendReaction } from './renderer-reactions';
import { state } from './renderer-state';
import {
  getDuration,
  isPaused,
  pauseVideo,
  playVideo,
  setCurrentTime,
  toggleMuted,
} from './selectors';

/** Wire all primary panel controls (mode buttons through session history). */
export function bindPanelControls(): void {
  const ui = state.ui;
  if (!ui) return;
  for (const button of ui.modeButtons) {
    button.addEventListener('click', () => {
      const mode = button.dataset.mode;
      if (mode === 'off' || mode === 'host' || mode === 'listener') {
        updateConfig({ mode });
      }
    });
  }
  ui.npThumb.addEventListener('error', () => {
    if (state.ui) ui.npThumb.style.visibility = 'hidden';
  });
  const calcSeekTarget = (clientX: number): { ratio: number; target: number; duration: number } | null => {
    if (!state.ui) return null;
    const np = state.status?.nowPlaying;
    const duration = np && np.duration !== null && np.duration > 0 ? np.duration : getDuration();
    if (!duration || duration <= 0) return null;
    const rect = ui.npProgressBar.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return { ratio, target: ratio * duration, duration };
  };
  ui.npProgressBar.addEventListener('mouseenter', () => {
    state.hoveringProgress = true;
  });
  ui.npProgressBar.addEventListener('mousemove', (e) => {
    state.hoveringProgress = true;
    const res = calcSeekTarget(e.clientX);
    if (!res || !state.ui) return;
    const rect = ui.npProgressBar.getBoundingClientRect();
    ui.npSeekTip.textContent = formatClock(res.target);
    ui.npSeekTip.style.left = `${Math.round(e.clientX)}px`;
    ui.npSeekTip.style.top = `${Math.round(rect.top - 26)}px`;
    ui.npSeekTip.style.opacity = '1';
    const np = state.status?.nowPlaying;
    ui.npTime.textContent = `${formatClock(np ? nowPlayingPos(np) : 0)} / ${formatClock(res.duration)}  →  ${formatClock(res.target)}`;
  });
  ui.npProgressBar.addEventListener('mouseleave', () => {
    state.hoveringProgress = false;
    if (!state.ui) return;
    ui.npSeekTip.style.opacity = '0';
    updateNowProgress();
  });
  ui.npProgressBar.addEventListener('click', (e) => {
    const res = calcSeekTarget(e.clientX);
    if (!res || !state.ui) return;
    if (!setCurrentTime(res.target)) {
      state.playerApi?.seekTo?.(res.target);
    }
    ui.npProgressFill.style.width = `${(res.ratio * 100).toFixed(2)}%`;
    ui.npTime.textContent = `${formatClock(res.target)} / ${formatClock(res.duration)}`;
  });
  ui.npPlayPause.addEventListener('click', () => {
    if (isPaused()) {
      playVideo()
        .then(() => {
          if (state.ui) ui.npPlayPause.textContent = '⏸ Pause';
        })
        .catch(() => {});
    } else {
      pauseVideo();
      if (state.ui) ui.npPlayPause.textContent = '▶ Play';
    }
  });
  ui.npMute.addEventListener('click', () => {
    const muted = toggleMuted();
    if (state.ui) ui.npMute.textContent = muted ? '🔇 Unmute' : '🔊 Mute';
  });
  ui.npInvite.addEventListener('click', () => {
    state.ui?.copyInvite.click();
  });
  ui.npSnap.addEventListener('click', () => {
    if (!state.ctx) return;
    showFeedback('Snapping back to host…');
    Promise.resolve(state.ctx.ipc.invoke(IPC.snapToHost)).catch((err: unknown) => {
      showFeedback(
        `Snap failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  });
  for (const button of Array.from(
    ui.reactionBar.querySelectorAll<HTMLButtonElement>('button[data-emoji]'),
  )) {
    button.addEventListener('click', () => {
      const emoji = button.dataset.emoji;
      if (emoji) sendReaction(emoji);
    });
  }
  ui.djToggle.addEventListener('click', () => {
    if (!state.ui) return;
    const open = ui.djDrawer.style.display !== 'none';
    ui.djDrawer.style.display = open ? 'none' : '';
  });
  let relayEmptyTimer: number | null = null;
  const commitRelayInput = (): void => {
    if (relayEmptyTimer) { window.clearTimeout(relayEmptyTimer); relayEmptyTimer = null; }
    if (!state.ui) return;
    const raw = ui.relayInput.value.trim();
    const next = raw.length === 0 ? defaultConfig.relay : raw;
    ui.relayInput.value = next;
    if (state.config?.relay !== next) updateConfig({ relay: next });
  };
  ui.relayInput.addEventListener('input', () => {
    if (relayEmptyTimer) { window.clearTimeout(relayEmptyTimer); relayEmptyTimer = null; }
    if (state.ui && ui.relayInput.value.trim().length === 0) {
      relayEmptyTimer = window.setTimeout(commitRelayInput, 400);
    }
  });
  ui.relayInput.addEventListener('change', commitRelayInput);
  ui.relayInput.addEventListener('blur', commitRelayInput);
  ui.saveRelay.addEventListener('change', () => {
    updateConfig({ saveRelay: Boolean(state.ui?.saveRelay.checked) });
  });
  ui.openPanelOnStartup.addEventListener('change', () => {
    updateConfig({ openPanelOnStartup: Boolean(state.ui?.openPanelOnStartup.checked) });
  });
  let dirEmptyTimer: number | null = null;
  const commitDirectoryInput = (): void => {
    if (dirEmptyTimer) { window.clearTimeout(dirEmptyTimer); dirEmptyTimer = null; }
    if (!state.ui) return;
    const raw = ui.directoryInput.value.trim();
    const next = raw.length === 0 ? defaultConfig.relay : raw;
    ui.directoryInput.value = next;
    if (state.config?.directoryRelay !== next) updateConfig({ directoryRelay: next });
  };
  ui.directoryInput.addEventListener('input', () => {
    if (dirEmptyTimer) { window.clearTimeout(dirEmptyTimer); dirEmptyTimer = null; }
    if (state.ui && ui.directoryInput.value.trim().length === 0) {
      dirEmptyTimer = window.setTimeout(commitDirectoryInput, 400);
    }
  });
  ui.directoryInput.addEventListener('change', commitDirectoryInput);
  ui.directoryInput.addEventListener('blur', commitDirectoryInput);
  ui.roomInput.addEventListener('change', () => {
    updateConfig({ room: (state.ui?.roomInput.value ?? '').trim().toLowerCase() });
  });
  ui.generateRoom.addEventListener('click', () => {
    updateConfig({ room: randomRoomId() });
  });
  ui.secretInput.addEventListener('change', () => {
    updateConfig({ masterSecret: state.ui?.secretInput.value.trim() ?? '' });
  });
  ui.generateSecret.addEventListener('click', () => {
    updateConfig({ masterSecret: randomHex(24) });
  });
  ui.copyInvite.addEventListener('click', () => {
    const link = buildInviteLink(state.config.room, state.config.relay);
    if (!link) {
      showFeedback('Set a valid room and relay first.');
      return;
    }
    copyText(link)
      .then((ok) =>
        showFeedback(
          ok ? 'Invite link copied.' : 'Could not copy invite link.',
        ),
      )
      .catch(() => {});
  });
  ui.copyDiscord.addEventListener('click', () => {
    const message = buildDiscordMessage(state.config.room, state.config.relay);
    if (!message) {
      showFeedback('Set a valid room first.');
      return;
    }
    copyText(message)
      .then((ok) =>
        showFeedback(
          ok ? 'Discord message copied.' : 'Could not copy Discord message.',
        ),
      )
      .catch(() => {});
  });
  ui.copyOverlay.addEventListener('click', () => {
    const url = buildOverlayUrl(state.config.room, state.config.relay);
    if (!url) {
      showFeedback('Set a valid room first.');
      return;
    }
    copyText(url)
      .then((ok) =>
        showFeedback(
          ok ? 'OBS overlay URL copied.' : 'Could not copy OBS overlay URL.',
        ),
      )
      .catch(() => {});
  });
  ui.streamMode.addEventListener('change', () => {
    updateConfig({ streamMode: state.ui?.streamMode.checked ?? false });
  });
  for (const [el, key] of [
    [ui.streamYoutubeInput, 'streamYoutube'],
    [ui.streamTwitchInput, 'streamTwitch'],
    [ui.streamKickInput, 'streamKick'],
  ] as const) {
    el.addEventListener('change', () => updateConfig({ [key]: el.value ?? '' }));
  }
  // v2.3.2: Save Multi-Stream — commit all three inputs at once and sync to relay.
  ui.saveMultiStreamBtn.addEventListener('click', () => {
    if (!state.ui) return;
    updateConfig({
      streamYoutube: state.ui.streamYoutubeInput.value ?? '',
      streamTwitch: state.ui.streamTwitchInput.value ?? '',
      streamKick: state.ui.streamKickInput.value ?? '',
    });
    showFeedback('Multi-stream links saved.');
  });
  ui.discordUrlInput.addEventListener('change', () => {
    updateConfig({ discordUrl: state.ui?.discordUrlInput.value ?? '' });
  });
  ui.accentColorSwatch.addEventListener('change', () => {
    if (!state.ui) return;
    ui.accentColorInput.value = ui.accentColorSwatch.value;
    updateConfig({ accentColor: ui.accentColorSwatch.value });
  });
  ui.accentColorInput.addEventListener('change', () => {
    if (!state.ui) return;
    const raw = ui.accentColorInput.value.trim();
    if (raw.length === 0) {
      updateConfig({ accentColor: '' });
      return;
    }
    if (!ACCENT_COLOR_RE.test(raw)) {
      showFeedback('Accent color must be a hex value like #6366f1.');
      ui.accentColorInput.value = state.config.accentColor;
      return;
    }
    updateConfig({ accentColor: raw });
  });
  ui.discordWebhookInput.addEventListener('change', () => {
    if (!state.ui) return;
    const raw = ui.discordWebhookInput.value.trim();
    if (raw.length === 0) {
      updateConfig({ discordWebhookUrl: '' });
      return;
    }
    if (!isValidDiscordWebhookUrl(raw)) {
      showFeedback('Discord webhook must be a https://discord.com/api/webhooks/... URL.');
      ui.discordWebhookInput.value = state.config.discordWebhookUrl;
      return;
    }
    updateConfig({ discordWebhookUrl: raw });
  });
  ui.listed.addEventListener('change', () => {
    updateConfig({ listed: state.ui?.listed.checked ?? false });
  });
  ui.allowSuggestions.addEventListener('change', () => {
    updateConfig({ allowSuggestions: state.ui?.allowSuggestions.checked ?? false });
  });
  ui.allowQueue.addEventListener('change', () => {
    updateConfig({ allowQueue: state.ui?.allowQueue.checked ?? false });
  });
  ui.allowSpicyEmotes.addEventListener('change', () => {
    updateConfig({ allowSpicyEmotes: state.ui?.allowSpicyEmotes.checked ?? false });
  });
  ui.maxQueueDurationSelect.addEventListener('change', () => {
    const cap = Number(state.ui?.maxQueueDurationSelect.value ?? '0');
    updateConfig({ maxQueueDurationS: Number.isFinite(cap) ? cap : 0 });
  });
  ui.autoPlayQueue.addEventListener('change', () => {
    updateConfig({ autoPlayQueue: state.ui?.autoPlayQueue.checked ?? false });
  });
  ui.bulkImportToggle.addEventListener('click', () => {
    if (!state.ui) return;
    const open = ui.bulkImportPanel.style.display !== 'none';
    ui.bulkImportPanel.style.display = open ? 'none' : '';
    if (!open) ui.bulkImportInput.focus();
  });
  ui.bulkImportSend.addEventListener('click', () => {
    state.uiQueue.bulkImportQueue();
  });
  ui.playlistImportBtn.addEventListener('click', () => {
    state.uiQueue.importPlaylistFromUrl();
  });
  ui.playlistImportInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      state.uiQueue.importPlaylistFromUrl();
    }
  });
  ui.clearQueueBtn.addEventListener('click', () => {
    state.uiQueue.clearQueueRemote();
  });
  ui.sessionHistoryClear.addEventListener('click', () => {
    state.uiQueue.clearSessionHistory();
  });
}
