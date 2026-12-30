// ---------------------------------------------------------------------------
// Now Playing card rendering + progress ticking (renderer slice)
// ---------------------------------------------------------------------------

import type { EngineStatus, NowPlayingInfo } from './types';
import { isMuted, isPaused } from './selectors';
import { isSafePlaylistUrl } from './ui-queue';
import { formatClock } from './renderer-dom';
import { state } from './renderer-state';

/** Interpolates the host position forward while playback is not paused. */
export function nowPlayingPos(np: NowPlayingInfo): number {
  if (np.paused) return np.pos;
  const elapsed = Math.max(0, (Date.now() - np.updatedAt) / 1_000);
  let pos = np.pos + elapsed;
  if (np.duration !== null && np.duration > 0) {
    pos = Math.min(pos, np.duration);
  }
  return pos;
}

function ensureNowPlayingTimer(): void {
  if (state.nowPlayingTimer) return;
  state.nowPlayingTimer = window.setInterval(() => {
    if (state.ui && state.status?.nowPlaying) updateNowProgress();
  }, 500);
}

/** Refreshes only the ticking progress bar + time label. */
export function updateNowProgress(): void {
  if (!state.ui) return;
  const np = state.status?.nowPlaying ?? null;
  if (!np) return;
  const pos = nowPlayingPos(np);
  const duration = np.duration !== null && np.duration > 0 ? np.duration : null;
  state.ui.npProgressFill.style.width = duration
    ? `${Math.min(100, Math.max(0, (pos / duration) * 100)).toFixed(2)}%`
    : '0%';
  if (!state.hoveringProgress) {
    state.ui.npTime.textContent = duration
      ? `${formatClock(pos)} / ${formatClock(duration)}`
      : formatClock(pos);
  }
  state.ui.npPlayPause.textContent = isPaused() ? '▶ Play' : '⏸ Pause';
  state.ui.npMute.textContent = isMuted() ? '🔇 Unmute' : '🔊 Mute';
}

export function renderNowPlaying(s: EngineStatus | null): void {
  if (!state.ui) return;
  const live = s !== null && s.running && s.mode !== 'off';
  state.ui.nowCard.style.display = live ? '' : 'none';
  state.ui.reactionBar.style.display = live ? '' : 'none';
  // v2.1: the host DJ emote drawer (+ / 🎧💿⚡) is host-only; listeners and
  // idle sessions never see it, and it collapses whenever it should hide.
  const isHost = live && s !== null && s.mode === 'host';
  state.ui.djToggle.style.display = isHost ? '' : 'none';
  if (!isHost) state.ui.djDrawer.style.display = 'none';
  if (!live) return;
  ensureNowPlayingTimer();

  const np = s?.nowPlaying ?? null;
  const listeners = s?.listeners ?? null;

  // Active listener badge.
  if (listeners !== null && listeners > 0) {
    state.ui.npBadge.textContent = `🎧 ${listeners} listening`;
    state.ui.npBadge.style.display = '';
  } else {
    state.ui.npBadge.style.display = 'none';
  }

  // v2.3: playlist badge — pill shown when the host plays from a playlist;
  // only becomes a clickable link for plain https:// YouTube/YT Music URLs.
  const playlistTitle = s?.playlistTitle ?? '';
  if (playlistTitle.length > 0) {
    state.ui.npPlaylist.textContent = `Playlist: ${playlistTitle} ↗`;
    state.ui.npPlaylist.title = playlistTitle;
    const safe = isSafePlaylistUrl(s?.playlistUrl ?? '');
    if (safe) state.ui.npPlaylist.setAttribute('href', s?.playlistUrl ?? '');
    else state.ui.npPlaylist.removeAttribute('href');
    state.ui.npPlaylist.classList.toggle('ss-now-playlist-link', safe);
    state.ui.npPlaylist.style.display = '';
  } else {
    state.ui.npPlaylist.style.display = 'none';
  }

  // Thumbnail + track identity.
  if (np && np.videoId) {
    const thumbSrc = `https://i.ytimg.com/vi/${encodeURIComponent(np.videoId)}/mqdefault.jpg`;
    if (state.ui.npThumb.getAttribute('src') !== thumbSrc) {
      state.ui.npThumb.style.visibility = '';
      state.ui.npThumb.setAttribute('src', thumbSrc);
    }
    state.ui.npThumb.style.display = '';
    state.ui.npTitle.textContent = np.title ?? 'Unknown title';
    state.ui.npArtist.textContent = np.artist ?? '';
  } else {
    state.ui.npThumb.style.display = 'none';
    state.ui.npTitle.textContent = np?.title ?? 'Waiting for host…';
    state.ui.npArtist.textContent = np?.artist ?? '';
  }

  // Snap-back button: listener mode only; shown when paused, drifted, or >1.5s off.
  const trackDrifted =
    np !== null &&
    np.videoId !== null &&
    state.lastVideoId !== null &&
    state.lastVideoId !== np.videoId;
  const timeDrifted =
    s?.driftS !== null && s?.driftS !== undefined && Math.abs(s.driftS) > 1.5;
  const outOfSync = (s?.manualPause ?? false) || trackDrifted || timeDrifted;
  if (state.config.mode === 'listener' && outOfSync) {
    state.ui.npSnap.style.display = '';
    state.ui.npSnap.classList.add('ss-snap-highlight');
  } else {
    state.ui.npSnap.style.display = 'none';
    state.ui.npSnap.classList.remove('ss-snap-highlight');
  }

  updateNowProgress();
}
