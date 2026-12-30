/**
 * StreamSync sync engine — queue-imports module (extracted from backend.ts).
 *
 * Pure functions over the structural host interface; owns no engine state.
 */

import { isRecord } from './relay-client';
import { isValidVideoId, QUEUE_MAX_ITEMS, type PublishReason, type RoomStatePacket } from './protocol';
import { WS_OPEN, type PlayerSnapshot, type RemoteAction, type StreamSyncConfig, type StreamSyncMode } from './types';
import { AUTOPLAY_LOCK_MS, BULK_IMPORT_MAX_LINES } from './engine-shared';
import { extractVideoId, searchYouTubeVideo, fetchOembedMeta } from './youtube-meta';
import { extractPlaylistId, PlaylistTrack, fetchPlaylistTracks } from './playlist-scrape';
import { type BackendContext } from '@/types/contexts';

/** Structural view of the SyncEngine members this module drives. */
export interface ImportsHost {
  ctx: BackendContext<StreamSyncConfig>;
  config: StreamSyncConfig;
  controllers: Set<AbortController>;
  epoch: number;
  running: boolean;
  mode: StreamSyncMode;
  snapshot: PlayerSnapshot | null;
  hostWs: WebSocket | null;
  hostPacket: RoomStatePacket | null;
  autoPlayBusy: boolean;
  suppressHostQueueSnapshot: boolean;
  lastHostQueueSig: string;
  dispatchRemote(actions: RemoteAction[], epoch: number): Promise<void>;
  emitStatus(force?: boolean): void;
  enqueueHostPublish(reason: PublishReason, overrideSnapshot?: PlayerSnapshot): void;
  holdIdlePublishes(ms: number): void;
  hostQueueSig(): string;
  requestSnapshot(timeoutMs?: number): Promise<PlayerSnapshot | null>;
  resolveImportLine(line: string): Promise<{ videoId: string; title?: string; artist?: string } | null>;
  sendQueueAdd(videoId: string, title?: string | null, artist?: string | null, sender?: string): Promise<boolean>;
  sendQueueRemove(id: string): void;
  setActivePlaylist(title: string, url: string): void;
  snapshotHostQueue(): Promise<void>;
}

/** Resolves one pasted tracklist line into a queue_add payload. */
export async function resolveImportLine(host: ImportsHost, line: string): Promise<{ videoId: string; title?: string; artist?: string } | null> {
  const direct = extractVideoId(line);
  if (direct) {
    const meta = await fetchOembedMeta(direct);
    return { videoId: direct, ...meta };
  }
  // "Artist - Title" (or a bare title): search YouTube for the first hit.
  const sep = line.indexOf(' - ');
  const artistPart = sep > 0 ? line.slice(0, sep).trim() : '';
  const titlePart = sep > 0 ? line.slice(sep + 3).trim() : line;
  const query = [artistPart, titlePart].filter(Boolean).join(' ');
  if (!query) return null;
  const hit = await searchYouTubeVideo(query);
  if (!hit) return null;
  return {
    videoId: hit.videoId,
    ...(hit.title ? { title: hit.title } : titlePart ? { title: titlePart } : {}),
    ...(artistPart ? { artist: artistPart } : {}),
  };
}

/** Host bulk-imports a pasted tracklist into the Up-Next Queue. */
export async function queueImportBulk(host: ImportsHost, raw: unknown): Promise<{ ok: boolean; added?: number; skipped?: number; error?: string }> {
  if (!host.running || host.mode !== 'host') {
    return { ok: false, error: 'Only the host can bulk-import tracks.' };
  }
  const ws = host.hostWs;
  if (!ws || ws.readyState !== WS_OPEN) {
    return { ok: false, error: 'Not connected to the relay yet.' };
  }
  const rawLines = isRecord(raw) && Array.isArray(raw.lines) ? raw.lines : [];
  const lines = rawLines
    .filter((line): line is string => typeof line === 'string')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, BULK_IMPORT_MAX_LINES);
  if (lines.length === 0) {
    return { ok: false, error: 'Nothing to import.' };
  }
  // Never exceed the relay's queue cap: only forward as many lines as fit.
  const currentCount = host.hostPacket?.queue?.length ?? 0;
  const room = Math.max(0, QUEUE_MAX_ITEMS - currentCount);
  if (room === 0) {
    return { ok: false, error: 'The Up-Next Queue is already full.' };
  }
  const batch = lines.slice(0, room);
  const sender = host.config.displayName.trim().slice(0, 24);
  let added = 0;
  let skipped = lines.length - batch.length;
  for (const line of batch) {
    // Bail out early if the engine stopped or the host socket was replaced.
    if (!host.running || host.mode !== 'host' || host.hostWs !== ws) break;
    if (ws.readyState !== WS_OPEN) break;
    const resolved = await host.resolveImportLine(line);
    if (!resolved || !isValidVideoId(resolved.videoId)) {
      skipped += 1;
      continue;
    }
    // Hold idle publishes across the import: the relay wipes the queue on
    // any idle publish, and this room may legitimately be idle while we add
    // tracks. sendQueueAdd paces dispatches at >=50ms internally.
    host.holdIdlePublishes(30_000);
    const sent = await host.sendQueueAdd(
      resolved.videoId,
      resolved.title,
      resolved.artist,
      sender,
    );
    if (sent) added += 1;
    else skipped += 1;
  }
  if (added === 0) {
    return {
      ok: false,
      error: 'Could not match any of those lines to a YouTube track.',
    };
  }
  return { ok: true, added, skipped };
}

export async function queueImportPlaylist(host: ImportsHost, raw: unknown): Promise<{ ok: boolean; added?: number; cleared?: number; started?: boolean; total?: number; error?: string; }> {
  if (!host.running || host.mode !== 'host') {
    return { ok: false, error: 'Playlist import is host-only.' };
  }
  const ws = host.hostWs;
  if (!ws || ws.readyState !== WS_OPEN) {
    return { ok: false, error: 'Not connected to the relay yet.' };
  }
  const url =
    typeof raw === 'string'
      ? raw
      : isRecord(raw) && typeof raw.url === 'string'
        ? raw.url
        : '';
  const replace = isRecord(raw) && raw.replace === true;
  let listId: string;
  try {
    listId = extractPlaylistId(url);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
  let fetched: { tracks: PlaylistTrack[]; title: string };
  try {
    fetched = await fetchPlaylistTracks(listId, host.controllers);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
  if (!host.running || host.mode !== 'host') {
    return { ok: false, error: 'Engine is not running.' };
  }
  const { tracks, title } = fetched;
  if (tracks.length === 0) {
    return { ok: false, error: 'That playlist has no playable videos.' };
  }

  // Hold back idle publishes for the whole import: the relay wipes the queue
  // on any idle publish, and this room may legitimately be idle (no video
  // loaded yet) while we add tracks — which would delete them mid-import.
  host.holdIdlePublishes(30_000);

  const ep = host.epoch;
  let cleared = 0;
  let added = 0;
  let started = false;
  host.suppressHostQueueSnapshot = true;
  try {
    if (replace) {
      // The relay has no clear endpoint — remove items one-by-one from a copy
      // of the local mirror while removals stream out.
      for (const item of [...(host.hostPacket?.queue ?? [])]) {
        if (ep !== host.epoch || !host.running || host.mode !== 'host') break;
        host.sendQueueRemove(item.id);
        cleared += 1;
        host.holdIdlePublishes(30_000);
      }
    }

    const currentCount = replace ? 0 : (host.hostPacket?.queue?.length ?? 0);
    const headroom = Math.max(0, QUEUE_MAX_ITEMS - currentCount);
    const limit = Math.min(tracks.length, headroom);
    if (limit > 0 && !host.config.autoPlayQueue) {
      // Imported tracks are meaningless unless the queue auto-advances.
      host.config.autoPlayQueue = true;
      Promise.resolve(host.ctx.setConfig({ autoPlayQueue: true })).catch(
        () => undefined,
      );
    }
    if (limit === 0) {
      return {
        ok: false,
        error: 'The queue is full — clear it or check Replace current queue first.',
      };
    }

    // Start the first track immediately when Replace is checked or the player
    // is idle/paused (extension importPlaylistUrl semantics).
    const snap = host.snapshot;
    const startFirst =
      replace || !snap || !snap.videoId || snap.paused || Boolean(snap.isAd);
    const toQueue = startFirst
      ? tracks.slice(1, limit)
      : tracks.slice(0, limit);
    const sender = host.config.displayName.trim().slice(0, 24);
    for (const track of toQueue) {
      // Bail out early if the engine stopped or the host socket was replaced.
      if (ep !== host.epoch || !host.running || host.mode !== 'host') break;
      if (host.hostWs !== ws || ws.readyState !== WS_OPEN) break;
      let trackTitle = track.title;
      let artist = track.artist;
      if (!trackTitle || trackTitle === track.videoId) {
        // Page parsing fell back to the raw video id (or found no title) —
        // resolve real metadata via oEmbed so the queue shows titles, not ids.
        const meta = await fetchOembedMeta(track.videoId);
        if (meta.title) trackTitle = meta.title;
        if (meta.artist) artist = meta.artist;
      }
      // sendQueueAdd paces dispatches at >=50ms internally and prefers the
      // relay HTTP endpoint, falling back to this socket.
      const sent = await host.sendQueueAdd(
        track.videoId,
        trackTitle,
        artist,
        sender,
      );
      if (sent) added += 1;
      // Socket died mid-send; the remaining items stay unqueued.
      host.holdIdlePublishes(30_000); // keep the gate alive across slow oEmbed lookups
    }

    // Advertise this playlist to listeners (Now Playing badge). The URL is
    // always the canonical YT Music playlist link so the relay accepts it;
    // the title stays empty when the page did not expose one (badge hidden).
    host.setActivePlaylist(
      title,
      `https://music.youtube.com/playlist?list=${encodeURIComponent(listId)}`,
    );

    if (startFirst && tracks[0]) {
      const first = tracks[0];
      // Lock auto-advance while the first track loads: during the load the
      // player is briefly paused near pos 0, and a stale near-end snapshot
      // must not be mistaken for an ended track (which would burn through
      // the queue).
      host.autoPlayBusy = true;
      setTimeout(() => {
        if (ep === host.epoch) host.autoPlayBusy = false;
      }, AUTOPLAY_LOCK_MS);
      host.dispatchRemote(
        [
          { type: 'load', videoId: first.videoId, startSeconds: 0 },
          { type: 'rate', rate: 1 },
          { type: 'play' },
        ],
        ep,
      )
        .then(async () => {
          await new Promise((resolve) => setTimeout(resolve, 700));
          if (ep !== host.epoch || !host.running) return;
          const snapshot = await host.requestSnapshot(500);
          host.emitStatus(true);
          // Publish only once the snapshot confirms the first track is loaded
          // and playing (same pattern as resolveSuggestion).
          if (
            !snapshot ||
            ep !== host.epoch ||
            snapshot.videoId !== first.videoId ||
            snapshot.paused
          ) {
            return;
          }
          host.enqueueHostPublish('track_change', snapshot);
        })
        .catch(() => {});
      started = true;
    }
  } finally {
    host.suppressHostQueueSnapshot = false;
    await host.snapshotHostQueue().catch(() => {});
    host.lastHostQueueSig = host.hostQueueSig();
  }
  return { ok: true, added, cleared, started, total: tracks.length };
}
