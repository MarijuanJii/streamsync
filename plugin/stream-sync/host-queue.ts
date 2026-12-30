/**
 * StreamSync sync engine — host-queue module (extracted from backend.ts).
 *
 * Pure functions over the structural host interface; owns no engine state.
 */

import { fetchWithTimeout } from './relay-client';
import { isValidVideoId, QUEUE_MAX_ITEMS, stateJsonUrl, validRoomId, type QueueItem, type RoomStatePacket } from './protocol';
import { WS_OPEN, type SavedHostQueue, type StreamSyncConfig, type StreamSyncMode } from './types';
import { type BackendContext } from '@/types/contexts';

/** Structural view of the SyncEngine members this module drives. */
export interface HostQueueHost {
  ctx: BackendContext<StreamSyncConfig>;
  config: StreamSyncConfig;
  controllers: Set<AbortController>;
  running: boolean;
  mode: StreamSyncMode;
  room: string;
  relayOrigin: string;
  hostWs: WebSocket | null;
  hostPacket: RoomStatePacket | null;
  suppressHostQueueSnapshot: boolean;
  lastHostQueueSig: string;
  activePlaylistTitle: string;
  activePlaylistUrl: string;
  deleteSavedHostQueue(): Promise<void>;
  holdIdlePublishes(ms: number): void;
  hostQueueSig(): string;
  sendQueueAdd(videoId: string, title?: string | null, artist?: string | null, sender?: string): Promise<boolean>;
  sendQueueRemove(id: string): void;
  setActivePlaylist(title: string, url: string): void;
  snapshotHostQueue(): Promise<void>;
}

/** Signature of the live queue mirror + playlist badge, for change detection. */
export function hostQueueSig(host: HostQueueHost): string {
  const tracks = (host.hostPacket?.queue ?? []).map((r) => [
    r.video_id,
    r.title || '',
    r.artist || '',
  ]);
  return JSON.stringify({
    tracks,
    playlist: [host.activePlaylistTitle, host.activePlaylistUrl],
  });
}

/** Fire-and-forget snapshot when the live queue mirror actually changed. */
export function maybeSnapshotHostQueue(host: HostQueueHost): void {
  if (host.suppressHostQueueSnapshot) return;
  if (host.mode !== 'host' || !host.running) return;
  const sig = host.hostQueueSig();
  if (sig === host.lastHostQueueSig) return;
  host.lastHostQueueSig = sig;
  void host.snapshotHostQueue().catch(() => {});
}

/** Record the current queue mirror as this room's saved snapshot. */
export async function snapshotHostQueue(host: HostQueueHost): Promise<void> {
  if (host.suppressHostQueueSnapshot) return;
  const room = validRoomId(host.config.room);
  if (!room || host.mode !== 'host' || !host.running) return;
  const cfg = await host.ctx.getConfig();
  const all: Record<string, SavedHostQueue> = {
    ...(cfg.savedHostQueues ?? {}),
  };
  all[room] = {
    tracks: (host.hostPacket?.queue ?? []).map((r) => ({
      videoId: r.video_id,
      title: r.title || null,
      artist: r.artist || null,
      // Relay queue items carry no duration; keep the field for parity.
      durationS: null,
    })),
    playlistTitle: host.activePlaylistTitle,
    playlistUrl: host.activePlaylistUrl,
    updatedAt: Date.now(),
  };
  await host.ctx.setConfig({ savedHostQueues: all });
}

/**
 * Host start: re-add tracks from this room's saved snapshot that the relay no
 * longer holds. Dedupes against whatever the relay still has (fetched with a
 * timeout so an unreachable relay doesn't stall startup), paced at 50ms per
 * track like the bulk import so the WS path keeps up.
 */
export async function restoreHostQueue(host: HostQueueHost): Promise<void> {
  const room = validRoomId(host.config.room);
  if (!room || host.mode !== 'host' || !host.running) return;
  const cfg = await host.ctx.getConfig();
  const snap = cfg.savedHostQueues?.[room];
  if (!snap || !Array.isArray(snap.tracks) || snap.tracks.length === 0) {
    return;
  }
  host.suppressHostQueueSnapshot = true;
  // Protect the live queue while we diff + re-add: an idle publish in this
  // window would wipe whatever the relay still holds.
  host.holdIdlePublishes(30_000);
  try {
    // Dedupe against the live relay queue (a quick toggle may not have wiped it).
    const liveIds = new Set<string>();
    try {
      const res = await fetchWithTimeout(
        stateJsonUrl(host.relayOrigin, host.room),
        {},
        6_000,
        host.controllers,
      );
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as {
          queue?: QueueItem[];
        } | null;
        if (data && Array.isArray(data.queue)) {
          for (const r of data.queue) {
            if (r && r.video_id) liveIds.add(r.video_id);
          }
        }
      }
    } catch {
      // Relay unreachable — restore everything from the snapshot.
    }

    const missing = snap.tracks
      .filter(
        (t) => t && isValidVideoId(t.videoId) && !liveIds.has(t.videoId),
      )
      .slice(0, QUEUE_MAX_ITEMS);
    if (missing.length === 0) return;

    // The host socket may still be connecting right after beginHostSession();
    // give it a moment before streaming the re-adds.
    const wsDeadline = Date.now() + 5_000;
    while (
      (!host.hostWs || host.hostWs.readyState !== WS_OPEN) &&
      host.running &&
      Date.now() < wsDeadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    host.holdIdlePublishes(30_000 + missing.length * 2_000);
    const ws = host.hostWs;
    for (const t of missing) {
      // Bail out early if the engine stopped or the host socket was replaced.
      if (!host.running || host.mode !== 'host' || host.hostWs !== ws) break;
      if (!ws || ws.readyState !== WS_OPEN) break;
      await host.sendQueueAdd(t.videoId, t.title, t.artist);
      host.holdIdlePublishes(30_000);
    }
    // Refresh the advertised playlist badge if the snapshot had one and none is live.
    if (snap.playlistUrl && !host.activePlaylistUrl) {
      host.setActivePlaylist(snap.playlistTitle, snap.playlistUrl);
    }
  } finally {
    host.suppressHostQueueSnapshot = false;
    await host.snapshotHostQueue().catch(() => {});
    host.lastHostQueueSig = host.hostQueueSig();
  }
}

/** v2.3: host clears the entire Up-Next Queue and drops the room's saved snapshot. */
export async function clearHostQueue(host: HostQueueHost): Promise<{ ok: boolean; removed?: number; error?: string; }> {
  if (!host.running || host.mode !== 'host') {
    return { ok: false, error: 'Clearing the queue is host-only.' };
  }
  host.holdIdlePublishes(30_000);
  host.suppressHostQueueSnapshot = true;
  let removed = 0;
  try {
    // The relay has no clear endpoint — remove items one-by-one while the
    // removals stream out over the host socket.
    for (const item of [...(host.hostPacket?.queue ?? [])]) {
      if (!host.running || host.mode !== 'host') break;
      host.sendQueueRemove(item.id);
      removed += 1;
      host.holdIdlePublishes(30_000);
    }
  } finally {
    // Clear the playlist badge while still suppressed so the emptied queue
    // cannot re-snapshot over the snapshot we are about to delete.
    host.setActivePlaylist('', '');
    host.suppressHostQueueSnapshot = false;
    await host.deleteSavedHostQueue();
    host.lastHostQueueSig = host.hostQueueSig();
  }
  return { ok: true, removed };
}

/** Drops this room's saved queue snapshot from the plugin config. */
export async function deleteSavedHostQueue(host: HostQueueHost): Promise<void> {
  const room = validRoomId(host.config.room);
  if (!room) return;
  try {
    const cfg = await host.ctx.getConfig();
    const all: Record<string, SavedHostQueue> = {
      ...(cfg.savedHostQueues ?? {}),
    };
    delete all[room];
    await host.ctx.setConfig({ savedHostQueues: all });
  } catch {
    // Config write failed; the next snapshot will overwrite it anyway.
  }
}
