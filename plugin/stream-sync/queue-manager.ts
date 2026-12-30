/**
 * StreamSync Up-Next Queue manager (extracted from backend.ts).
 *
 * Single responsibility: the host's queue lifecycle — auto-playing the next
 * queued track when the current one ends, paced queue_add dispatches (HTTP
 * first, socket fallback) with post-add verification, and optimistic
 * queue_remove. All engine state is reached through the QueueHost interface;
 * this module owns no sync state of its own.
 */

import {
  isValidVideoId,
  stateJsonUrl,
  type PublishReason,
  type QueueItem,
  type RoomStatePacket,
} from './protocol';
import {
  WS_OPEN,
  type PlayerSnapshot,
  type RemoteAction,
  type StreamSyncConfig,
  type StreamSyncMode,
} from './types';
import { fetchWithTimeout, isRecord } from './relay-client';

/** Post-add verification window: confirm a queue_add landed in the relay queue. */
const HOST_TRACK_VERIFY_MS = 1_500;
/** Minimum spacing between two queue_add dispatches (burst protection). */
const QUEUE_ADD_MIN_SPACING_MS = 50;

/** Structural view of the SyncEngine members the queue manager drives. */
export interface QueueHost {
  readonly config: StreamSyncConfig;
  readonly controllers: Set<AbortController>;
  running: boolean;
  mode: StreamSyncMode;
  claimed: boolean;
  epoch: number;
  room: string;
  relayOrigin: string;
  relayKey: string | null;
  hostWs: WebSocket | null;
  hostPacket: RoomStatePacket | null;
  /** Guards against re-triggering auto-play while a queued track is loading. */
  autoPlayBusy: boolean;
  /** Timestamp of the last queue_add dispatch (pacing, see sendQueueAdd). */
  lastQueueSendAt: number;

  dispatchRemote(actions: RemoteAction[], epoch: number): Promise<void>;
  requestSnapshot(timeoutMs?: number): Promise<PlayerSnapshot | null>;
  emitStatus(force?: boolean): void;
  enqueueHostPublish(
    reason: PublishReason,
    overrideSnapshot?: PlayerSnapshot,
  ): void;
  maybeSnapshotHostQueue(): void;
}

export class QueueManager {
  constructor(private readonly host: QueueHost) {}

  maybeAutoPlayQueue(snapshot: PlayerSnapshot | null): void {
    const host = this.host;
    if (!host.running || host.mode !== 'host' || !host.claimed) return;
    if (!host.config.autoPlayQueue || host.autoPlayBusy) return;
    if (!snapshot || !snapshot.videoId || snapshot.isAd) return;
    // Track ended. Two independent signals, either is sufficient:
    // 1. A fresh `ended` flag from the renderer (set on 'ended', or when a
    //    radio-advance swap is detected). Fresh = within 10s of the snapshot.
    // 2. Fallback: a paused snapshot at (or within ~1.5s of) the end of a
    //    loaded track — the element freezes on 'ended', so a finished track
    //    shows paused there.
    const endedFresh =
      Boolean(snapshot.ended) &&
      Number.isFinite(snapshot.at) &&
      Date.now() - snapshot.at < 10_000;
    if (!endedFresh) {
      const duration = snapshot.duration;
      if (duration === null || !Number.isFinite(duration) || duration <= 0) return;
      if (!snapshot.paused || snapshot.currentTime < duration - 1.5) return;
    }
    const top: QueueItem | undefined = (host.hostPacket?.queue ?? [])[0];
    if (!top || !isValidVideoId(top.video_id)) return;
    if (top.video_id === snapshot.videoId) {
      // The finished track is still queued on top: drop it and let the next
      // event/keepalive pick the following item.
      this.sendQueueRemove(top.id);
      return;
    }
    host.autoPlayBusy = true;
    const ep = host.epoch;
    const videoId = top.video_id;
    host
      .dispatchRemote(
        [
          { type: 'load', videoId, startSeconds: 0 },
          { type: 'rate', rate: 1 },
          { type: 'play' },
        ],
        ep,
      )
      .then(async () => {
        await new Promise((r) => setTimeout(r, 700));
        if (ep !== host.epoch || !host.running) return;
        const fresh = await host.requestSnapshot(500);
        host.emitStatus(true);
        // Only publish once the snapshot confirms the queued track is loaded
        // and playing (same pattern as resolveSuggestion).
        if (fresh && fresh.videoId === videoId && !fresh.paused) {
          host.enqueueHostPublish('track_change', fresh);
        }
        this.sendQueueRemove(top.id);
      })
      .catch(() => {})
      .finally(() => {
        if (ep === host.epoch) host.autoPlayBusy = false;
      });
  }

  /**
   * v2.3: single entry point for every queue_add dispatch (restore, bulk
   * import, playlist import). Paced at >=QUEUE_ADD_MIN_SPACING_MS between
   * dispatches; prefers the relay's HTTP endpoint when a host key is present
   * (its response carries the updated room packet, so the local mirror — and
   * auto-play — see the new item immediately) and falls back to the host WS.
   * When the add could not be confirmed from the response, a post-add check
   * runs after HOST_TRACK_VERIFY_MS: if the item never landed in the relay's
   * queue it is re-sent once over the socket. Returns true when dispatched.
   */
  async sendQueueAdd(
    videoId: string,
    title?: string | null,
    artist?: string | null,
    sender?: string,
  ): Promise<boolean> {
    const host = this.host;
    if (!host.running || !host.room) return false;
    // Pacing: keep at least QUEUE_ADD_MIN_SPACING_MS between dispatches so a
    // burst import can't outrun the relay's per-room write queue.
    const waitMs =
      host.lastQueueSendAt + QUEUE_ADD_MIN_SPACING_MS - Date.now();
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    if (!host.running) return false;
    host.lastQueueSendAt = Date.now();

    const msg: Record<string, unknown> = { type: 'queue_add', video_id: videoId };
    if (title) msg.title = String(title).slice(0, 200);
    if (artist) msg.artist = String(artist).slice(0, 200);
    if (sender) msg.sender = String(sender).slice(0, 32);

    let sent = false;
    let confirmed = false;
    if (host.mode === 'host' && host.relayKey) {
      try {
        const res = await fetchWithTimeout(
          `${host.relayOrigin}/room/${encodeURIComponent(host.room)}/queue`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${host.relayKey}`,
            },
            body: JSON.stringify({
              video_id: videoId,
              title: msg.title ?? null,
              artist: msg.artist ?? null,
            }),
          },
          6_000,
          host.controllers,
        );
        if (res.ok) {
          sent = true;
          // The relay answers with the full updated room packet (or a bare
          // {ok:true} ack): apply it so the local mirror stays in sync.
          const data: unknown = await res.json().catch(() => null);
          if (isRecord(data) && Array.isArray(data.queue)) {
            host.hostPacket = {
              ...(host.hostPacket ?? {}),
              ...data,
              queue: data.queue,
            } as unknown as RoomStatePacket;
            host.emitStatus();
            host.maybeSnapshotHostQueue();
            confirmed = data.queue.some(
              (r) => isRecord(r) && r.video_id === videoId,
            );
          }
        }
      } catch {
        // Relay unreachable — fall through to the socket path below.
      }
    }
    if (!sent) {
      const ws = host.hostWs;
      if (!ws || ws.readyState !== WS_OPEN) return false;
      try {
        ws.send(JSON.stringify(msg));
        sent = true;
      } catch {
        // Socket died mid-send; the item stays missing until the next attempt.
        return false;
      }
    }

    if (!confirmed) {
      const ep = host.epoch;
      setTimeout(() => {
        void this.verifyQueueAdd(videoId, ep);
      }, HOST_TRACK_VERIFY_MS);
    }
    return true;
  }

  /**
   * Post-add check (HOST_TRACK_VERIFY_MS after the dispatch): pulls the
   * authoritative room state once. If the item landed, the packet is applied
   * to the local mirror; if it never made it, the add is re-sent once over
   * the host socket (best effort — the relay echo re-syncs either way).
   */
  private async verifyQueueAdd(videoId: string, ep: number): Promise<void> {
    const host = this.host;
    if (ep !== host.epoch || !host.running || host.mode !== 'host') return;
    try {
      const res = await fetchWithTimeout(
        stateJsonUrl(host.relayOrigin, host.room),
        {},
        6_000,
        host.controllers,
      );
      if (!res.ok) return;
      const data: unknown = await res.json().catch(() => null);
      if (!isRecord(data) || !Array.isArray(data.queue)) return;
      const found = data.queue.some(
        (r) => isRecord(r) && r.video_id === videoId,
      );
      if (found) {
        host.hostPacket = {
          ...(host.hostPacket ?? {}),
          ...data,
          queue: data.queue,
        } as unknown as RoomStatePacket;
        host.emitStatus();
        host.maybeSnapshotHostQueue();
        return;
      }
      // The add never landed — retry once over the socket.
      const ws = host.hostWs;
      if (ws && ws.readyState === WS_OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'queue_add', video_id: videoId }));
        } catch {
          // Best effort; the next restore/snapshot pass will re-add it.
        }
      }
    } catch {
      // Verification is best-effort; the relay echo re-syncs the mirror.
    }
  }

  /**
   * v2.3: removes a queue item. Updates the local mirror optimistically first
   * (so auto-play and the panels react immediately — the relay echo
   * re-syncs authoritatively), then dispatches over the host socket with an
   * HTTP fallback when the socket is down (relay requires host auth).
   */
  sendQueueRemove(id: string): void {
    const host = this.host;
    // Optimistic local mirror update.
    if (host.hostPacket && Array.isArray(host.hostPacket.queue)) {
      const next = host.hostPacket.queue.filter((r) => r.id !== id);
      if (next.length !== host.hostPacket.queue.length) {
        host.hostPacket = { ...host.hostPacket, queue: next };
        host.emitStatus();
        host.maybeSnapshotHostQueue();
      }
    }
    const ws = host.hostWs;
    if (ws && ws.readyState === WS_OPEN) {
      try {
        ws.send(JSON.stringify({ type: 'queue_remove', id }));
        return;
      } catch {
        // Socket died mid-send; fall through to the HTTP path.
      }
    }
    if (host.mode === 'host' && host.relayKey) {
      fetchWithTimeout(
        `${host.relayOrigin}/rooms/${host.room}/queue-remove`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${host.relayKey}`,
          },
          body: JSON.stringify({ id }),
        },
        6_000,
        host.controllers,
      ).catch(() => {
        // Best effort; the item stays queued until the next attempt.
      });
    }
  }
}
