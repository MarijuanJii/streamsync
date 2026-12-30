/**
 * StreamSync renderer Up-Next Queue UI (extracted from renderer.ts).
 * Bulk/playlist import, clear queue, session history, and the queue list.
 * All DOM uses createElement/textContent (no innerHTML); the renderer
 * supplies context/UI handles and remote-action callbacks through deps.
 */

import { IPC, type EngineStatus } from './types';
import type { QueueItem } from './protocol';
import { isRecord } from './relay-client';
import type { RendererContext } from '@/types/contexts';
import type { StreamSyncConfig } from './types';

/** Maximum lines accepted by the bulk tracklist importer (v2.0). */
const BULK_IMPORT_MAX_LINES = 25;

/** Panel elements the queue UI touches (subset of renderer's PanelUI). */
export interface QueuePanelUi {
  bulkImportInput: HTMLTextAreaElement;
  bulkImportSend: HTMLButtonElement;
  bulkImportStatus: HTMLElement;
  playlistImportInput: HTMLInputElement;
  playlistImportBtn: HTMLButtonElement;
  playlistImportReplace: HTMLInputElement;
  playlistImportStatus: HTMLElement;
  clearQueueBtn: HTMLButtonElement;
  queueCard: HTMLElement;
  queueList: HTMLElement;
  queueControls: HTMLElement;
  sessionHistoryCard: HTMLElement;
  sessionHistoryList: HTMLElement;
  sessionHistoryEmpty: HTMLElement;
  sessionHistoryCount: HTMLElement;
}

export interface UiQueueDeps {
  getCtx(): RendererContext<StreamSyncConfig> | null;
  getUi(): QueuePanelUi | null;
  showFeedback(message: string): void;
  onPlay(id: string): void;
  onRemove(id: string): void;
  onVote(id: string): void;
}

/** True only for plain https:// YouTube/YT Music links we are willing to link to. */
export function isSafePlaylistUrl(value: string): boolean {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return host === 'music.youtube.com' || host === 'www.youtube.com';
  } catch {
    return false;
  }
}

/** Compact element factory used by the renderers below. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function createUiQueue(deps: UiQueueDeps) {
  function bulkImportQueue(): void {
    const ctx = deps.getCtx();
    const ui = deps.getUi();
    if (!ctx || !ui) return;
    const lines = ui.bulkImportInput.value
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length === 0) {
      ui.bulkImportStatus.textContent = 'Paste at least one link or track.';
      return;
    }
    const capped = lines.slice(0, BULK_IMPORT_MAX_LINES);
    const truncated = lines.length > capped.length;
    ui.bulkImportSend.disabled = true;
    ui.bulkImportStatus.textContent = `Importing ${capped.length} track${capped.length === 1 ? '' : 's'}…`;
    Promise.resolve(ctx.ipc.invoke(IPC.queueImportBulk, { lines: capped }))
      .then((raw: unknown) => {
        const current = deps.getUi();
        if (!current) return;
        const result = isRecord(raw) ? raw : null;
        if (result && result.ok === true) {
          const added = typeof result.added === 'number' ? result.added : 0;
          const skipped = typeof result.skipped === 'number' ? result.skipped : 0;
          let message = `Added ${added} track${added === 1 ? '' : 's'} to the queue.`;
          if (skipped > 0) message += ` Skipped ${skipped} unmatched line${skipped === 1 ? '' : 's'}.`;
          if (truncated) message += ` Only the first ${BULK_IMPORT_MAX_LINES} lines were used.`;
          current.bulkImportStatus.textContent = message;
          deps.showFeedback(message);
          if (added > 0) current.bulkImportInput.value = '';
        } else {
          const message =
            typeof result?.error === 'string'
              ? result.error
              : 'Bulk import failed.';
          current.bulkImportStatus.textContent = message;
          deps.showFeedback(message);
        }
      })
      .catch((err: unknown) => {
        const current = deps.getUi();
        if (!current) return;
        const message = `Bulk import failed: ${err instanceof Error ? err.message : String(err)}`;
        current.bulkImportStatus.textContent = message;
        deps.showFeedback(message);
      })
      .finally(() => {
        const current = deps.getUi();
        if (current) current.bulkImportSend.disabled = false;
      });
  }

  /** Host: import a YouTube/YT Music playlist URL into the Up-Next Queue (v2.3). */
  function importPlaylistFromUrl(): void {
    const ctx = deps.getCtx();
    const ui = deps.getUi();
    if (!ctx || !ui) return;
    const url = ui.playlistImportInput.value.trim();
    if (!url) {
      ui.playlistImportStatus.textContent = 'Paste a playlist link first.';
      return;
    }
    const replace = ui.playlistImportReplace.checked;
    // Parsing can take tens of seconds — lock the button until it settles.
    ui.playlistImportBtn.disabled = true;
    ui.playlistImportStatus.textContent = 'Loading playlist…';
    Promise.resolve(ctx.ipc.invoke(IPC.playlistImport, { url, replace }))
      .then((raw: unknown) => {
        const current = deps.getUi();
        if (!current) return;
        const result = isRecord(raw) ? raw : null;
        if (result && result.ok === true) {
          const added = typeof result.added === 'number' ? result.added : 0;
          const total = typeof result.total === 'number' ? result.total : null;
          const cleared = typeof result.cleared === 'number' ? result.cleared : 0;
          const bits: string[] = [];
          if (cleared > 0) {
            bits.push(`cleared ${cleared} queued track${cleared === 1 ? '' : 's'}`);
          }
          bits.push(
            total !== null && added < total
              ? `queued ${added} of ${total} tracks`
              : `imported ${added} track${added === 1 ? '' : 's'}`,
          );
          if (result.started === true) bits.push('started playing the first track');
          const message = `Playlist: ${bits.join(', ')}.`;
          current.playlistImportStatus.textContent = message;
          deps.showFeedback(message);
          current.playlistImportInput.value = '';
        } else {
          const message =
            typeof result?.error === 'string' ? result.error : 'Playlist import failed.';
          current.playlistImportStatus.textContent = message;
          deps.showFeedback(message);
        }
      })
      .catch((err: unknown) => {
        const current = deps.getUi();
        if (!current) return;
        const message = `Playlist import failed: ${err instanceof Error ? err.message : String(err)}`;
        current.playlistImportStatus.textContent = message;
        deps.showFeedback(message);
      })
      .finally(() => {
        const current = deps.getUi();
        if (current) current.playlistImportBtn.disabled = false;
      });
  }

  /** Host: clear the entire Up-Next Queue and its persisted host snapshot. */
  function clearQueueRemote(): void {
    const ctx = deps.getCtx();
    const ui = deps.getUi();
    if (!ctx || !ui) return;
    ui.clearQueueBtn.disabled = true;
    Promise.resolve(ctx.ipc.invoke(IPC.clearQueue))
      .then((raw: unknown) => {
        if (!deps.getUi()) return;
        const result = isRecord(raw) ? raw : null;
        if (result && result.ok === true) {
          const removed = typeof result.removed === 'number' ? result.removed : 0;
          deps.showFeedback(
            removed > 0
              ? `Cleared ${removed} track${removed === 1 ? '' : 's'} from the queue.`
              : 'Queue is already empty.',
          );
        } else {
          const message =
            typeof result?.error === 'string' ? result.error : 'Could not clear the queue.';
          deps.showFeedback(message);
        }
      })
      .catch((err: unknown) => {
        deps.showFeedback(
          `Could not clear the queue: ${err instanceof Error ? err.message : String(err)}`,
        );
      })
      .finally(() => {
        const current = deps.getUi();
        if (current) current.clearQueueBtn.disabled = false;
      });
  }

  /** Wipe the local session track history; the backend pushes fresh status. */
  function clearSessionHistory(): void {
    const ctx = deps.getCtx();
    if (!ctx) return;
    Promise.resolve(ctx.ipc.invoke(IPC.sessionHistoryClear))
      .then(() => {
        deps.showFeedback('Session history cleared.');
      })
      .catch((err: unknown) => {
        deps.showFeedback(
          `Could not clear session history: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
  }

  /**
   * Up-Next Queue card (v1.4), rendered in BOTH host and listener panels.
   * Hosts get Play Now + remove; listeners get a ▲ vote button when allowed.
   */
  function renderQueue(s: EngineStatus | null): void {
    const ui = deps.getUi();
    if (!ui) return;
    const queue = s?.queue ?? [];
    const allowVote = s !== null && s.allowQueue === true;
    const isHost = s !== null && s.mode === 'host';
    // v2.3: host-only Clear Queue control, shown while the queue holds tracks.
    ui.queueControls.style.display = isHost && queue.length > 0 ? '' : 'none';
    const show = allowVote || queue.length > 0;
    ui.queueCard.style.display = show ? '' : 'none';
    ui.queueList.textContent = '';
    if (!show) return;
    if (queue.length === 0) {
      ui.queueList.appendChild(
        el('div', 'ss-queue-empty ss-hint', 'No tracks queued yet — the top voted track plays next.'),
      );
      return;
    }
    for (const item of queue) {
      const label =
        item.title && item.title.length > 0 ? item.title : item.video_id;
      const thumbUrl = `https://i.ytimg.com/vi/${encodeURIComponent(item.video_id)}/default.jpg`;
      const votesLabel = `▲ ${item.votes}`;

      const row = el('div', 'ss-queue-row');
      const thumb = el('img', 'ss-queue-thumb');
      thumb.setAttribute('src', thumbUrl);
      thumb.alt = '';
      thumb.referrerPolicy = 'no-referrer';
      thumb.addEventListener('error', () => {
        thumb.style.display = 'none';
      });
      row.appendChild(thumb);

      const body = el('div', 'ss-queue-body');
      const titleEl = el('div', 'ss-queue-title');
      titleEl.title = label;
      titleEl.textContent =
        item.artist && item.artist.length > 0 ? `${label} · ${item.artist}` : label;
      body.appendChild(titleEl);

      const foot = el('div', 'ss-queue-foot');
      if (item.added_by && item.added_by.length > 0 && item.added_by !== 'Listener') {
        const by = el('span', 'ss-queue-by', `by ${item.added_by}`);
        by.title = `Added by ${item.added_by}`;
        foot.appendChild(by);
      }

      const btns = el('div', 'ss-queue-btns');
      if (isHost) {
        const play = el('button', 'ss-button ss-small ss-queue-play');
        play.type = 'button';
        play.dataset.id = item.id;
        play.title = 'Load and play this track now';
        play.textContent = '▶ Play Now';
        play.addEventListener('click', () => deps.onPlay(item.id));
        const remove = el('button', 'ss-button ss-small ss-queue-remove');
        remove.type = 'button';
        remove.dataset.id = item.id;
        remove.title = 'Remove from queue';
        remove.setAttribute('aria-label', 'Remove from queue');
        remove.textContent = '✕';
        remove.addEventListener('click', () => deps.onRemove(item.id));
        btns.append(play, remove);
      } else if (allowVote) {
        const vote = el('button', 'ss-button ss-small ss-queue-vote');
        vote.type = 'button';
        vote.dataset.id = item.id;
        vote.title = 'Upvote this track (tap again to undo)';
        vote.setAttribute('aria-label', 'Upvote');
        vote.textContent = votesLabel;
        vote.addEventListener('click', () => deps.onVote(item.id));
        btns.appendChild(vote);
      } else {
        const votes = el('span', 'ss-queue-votes', votesLabel);
        votes.title = 'Voting is turned off by the host';
        btns.appendChild(votes);
      }
      foot.appendChild(btns);
      body.appendChild(foot);
      row.appendChild(body);
      ui.queueList.appendChild(row);
    }
  }

  /** v2.3: "Played this session" — tracks played since start, newest first. */
  function renderSessionHistory(s: EngineStatus | null): void {
    const ui = deps.getUi();
    if (!ui) return;
    const entries = [...(s?.sessionHistory ?? [])].sort((a, b) => b.at - a.at);
    ui.sessionHistoryCard.style.display = '';
    ui.sessionHistoryCount.textContent =
      entries.length > 0 ? `${entries.length} track${entries.length === 1 ? '' : 's'}` : '';
    ui.sessionHistoryEmpty.style.display = entries.length === 0 ? '' : 'none';
    ui.sessionHistoryList.textContent = '';
    for (const entry of entries) {
      const title =
        entry.title && entry.title.length > 0 ? entry.title : entry.videoId;
      const row = el('div', 'ss-session-history-row');
      row.textContent =
        entry.artist && entry.artist.length > 0 ? `${entry.artist} — ${title}` : title;
      row.title = row.textContent;
      ui.sessionHistoryList.appendChild(row);
    }
  }

  return {
    bulkImportQueue,
    importPlaylistFromUrl,
    clearQueueRemote,
    clearSessionHistory,
    renderQueue,
    renderSessionHistory,
  };
}

export type UiQueue = ReturnType<typeof createUiQueue>;