// ---------------------------------------------------------------------------
// Public room directory: browsing, joining, random rooms (renderer slice)
// ---------------------------------------------------------------------------

import type { DirectoryEntry } from './protocol';
import { IPC, normalizeConfig, tagLabel, type DirectoryFetchResult } from './types';
import { showFeedback } from './renderer-dom';
import { syncConfigUI } from './renderer-config';
import { renderErrorWithGuideLink } from './renderer-status';
import { state } from './renderer-state';

export function activeDirectoryOrigin(): string {
  return (state.config.directoryRelay.trim() || state.config.relay.trim()).trim();
}

export function renderDirectory(): void {
  if (!state.ui) return;
  const origin = activeDirectoryOrigin();
  state.ui.directoryOriginText.textContent = origin
    ? `Browsing ${state.directoryOrigin || origin}`
    : 'Set a relay or directory origin to browse.';

  for (const button of state.ui.sortButtons) {
    button.classList.toggle('ss-active', button.dataset.sort === state.directorySort);
    button.setAttribute(
      'aria-pressed',
      button.dataset.sort === state.directorySort ? 'true' : 'false',
    );
  }
  for (const pill of state.ui.tagPills) {
    const active = (pill.dataset.tag ?? 'all') === state.directoryTag;
    pill.classList.toggle('ss-active', active);
    pill.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  // Random join is only possible when the loaded directory has a live room
  // matching the active genre filter.
  state.ui.joinRandom.disabled =
    state.directoryLoading || liveDirectoryEntries().length === 0;

  const list = state.ui.directoryList;
  list.textContent = '';
  if (state.directoryLoading) {
    const loading = document.createElement('div');
    loading.className = 'ss-empty';
    loading.textContent = 'Loading public directory…';
    list.appendChild(loading);
    return;
  }
  if (state.directoryError) {
    const error = document.createElement('div');
    error.className = 'ss-empty ss-empty-error';
    renderErrorWithGuideLink(error, state.directoryError);
    list.appendChild(error);
    return;
  }
  if (!state.directory) {
    const empty = document.createElement('div');
    empty.className = 'ss-empty';
    empty.textContent = origin
      ? 'Press Refresh to load the public directory.'
      : 'Enter a relay or directory origin first.';
    list.appendChild(empty);
    return;
  }

  const rooms = state.directory.rooms.filter(
    (entry) => state.directoryTag === 'all' || entry.tag === state.directoryTag,
  );
  const sorted = [...rooms].sort((a, b) => {
    if (state.directorySort === 'popular') {
      const diff = (b.listeners ?? 0) - (a.listeners ?? 0);
      if (diff !== 0) return diff;
    }
    if (b.started_at !== a.started_at) return b.started_at - a.started_at;
    return a.room.localeCompare(b.room);
  });

  if (sorted.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'ss-empty';
    empty.textContent =
      state.directory.rooms.length === 0
        ? 'No live rooms listed right now.'
        : 'No rooms match this genre filter.';
    list.appendChild(empty);
    return;
  }

  for (const entry of sorted) {
    const card = document.createElement('div');
    card.className = 'ss-directory-card';

    const head = document.createElement('div');
    head.className = 'ss-directory-head';
    const roomName = document.createElement('strong');
    roomName.textContent = entry.room;
    const badge = document.createElement('span');
    badge.className = `ss-badge ${entry.verified ? 'ss-badge-verified' : 'ss-badge-community'}`;
    badge.textContent = entry.verified ? 'Verified' : 'Community Relay';
    head.append(roomName, badge);

    const meta = document.createElement('div');
    meta.className = 'ss-directory-meta';
    const bits = [
      tagLabel(entry.tag),
      entry.status === 'live' ? 'live' : entry.status,
    ];
    if (typeof entry.listeners === 'number') {
      bits.push(
        `${entry.listeners} listener${entry.listeners === 1 ? '' : 's'}`,
      );
    }
    try {
      bits.push(new URL(entry.relay_url).host);
    } catch {
      bits.push(entry.relay_url);
    }
    meta.textContent = bits.join(' · ');

    const nowPlaying = document.createElement('div');
    nowPlaying.className = 'ss-directory-now';
    nowPlaying.textContent = entry.now_playing || 'Nothing playing';
    nowPlaying.title = entry.now_playing || 'Nothing playing';

    const actions = document.createElement('div');
    actions.className = 'ss-directory-actions';
    const join = document.createElement('button');
    join.type = 'button';
    join.className = 'ss-button ss-button-primary ss-small';
    join.textContent = 'Join as Listener';
    join.addEventListener('click', () => {
      joinDirectoryEntry(entry).catch(() => {});
    });
    actions.appendChild(join);

    card.append(head, meta, nowPlaying, actions);
    list.appendChild(card);
  }
}

async function joinDirectoryEntry(entry: DirectoryEntry): Promise<void> {
  const origin = activeDirectoryOrigin();
  state.config = normalizeConfig({
    ...state.config,
    mode: 'listener',
    room: entry.room,
    relay: entry.relay_url,
    directoryRelay: state.config.directoryRelay.trim() || origin,
  });
  syncConfigUI();
  if (state.ctx) {
    try {
      await state.ctx.setConfig({
        mode: 'listener',
        room: entry.room,
        relay: entry.relay_url,
        directoryRelay: state.config.directoryRelay,
      });
      showFeedback(`Joining ${entry.room} as listener…`);
    } catch (err) {
      showFeedback(
        `Could not join room: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

/** Live rooms in the loaded directory that match the active genre filter. */
function liveDirectoryEntries(): DirectoryEntry[] {
  if (!state.directory) return [];
  return state.directory.rooms.filter(
    (entry) =>
      entry.status === 'live' &&
      (state.directoryTag === 'all' || entry.tag === state.directoryTag),
  );
}

/** Pick a random live room (respecting the genre filter) and join it as listener. */
export async function joinRandomRoom(): Promise<void> {
  const hasOrigin = activeDirectoryOrigin().length > 0;
  if (!state.directory && !state.directoryLoading && hasOrigin) {
    await loadDirectory();
  }
  const entries = liveDirectoryEntries();
  if (entries.length === 0) {
    showFeedback(
      state.directoryError
        ? state.directoryError
        : state.directory
          ? 'No live rooms match the current genre filter.'
          : hasOrigin
            ? 'Public directory is not loaded yet — press Refresh and try again.'
            : 'Set a relay or directory origin first.',
    );
    return;
  }
  const pick = entries[Math.floor(Math.random() * entries.length)];
  if (pick) {
    await joinDirectoryEntry(pick);
  }
}

export async function loadDirectory(): Promise<void> {
  if (!state.ctx) return;
  const chosen = activeDirectoryOrigin();
  const requestId = ++state.directoryRequestId;
  if (!chosen) {
    state.directoryOrigin = '';
    state.directory = null;
    state.directoryError = null;
    state.directoryLoading = false;
    renderDirectory();
    return;
  }
  state.directoryOrigin = chosen;
  state.directoryLoading = true;
  state.directoryError = null;
  renderDirectory();
  try {
    const result = (await state.ctx.ipc.invoke(
      IPC.fetchDirectory,
      chosen,
    )) as DirectoryFetchResult;
    // A newer loadDirectory() call may have superseded this one while the
    // invoke was in flight; drop stale responses.
    if (requestId !== state.directoryRequestId) return;
    if (result.ok && result.payload) {
      state.directory = result.payload;
      state.directoryOrigin = result.origin ?? chosen;
      state.directoryError = null;
    } else {
      state.directory = null;
      state.directoryError = result.error ?? 'Directory request failed.';
    }
  } catch (err) {
    if (requestId !== state.directoryRequestId) return;
    state.directory = null;
    state.directoryError = `Directory request failed: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    if (requestId === state.directoryRequestId) {
      state.directoryLoading = false;
      renderDirectory();
    }
  }
}
