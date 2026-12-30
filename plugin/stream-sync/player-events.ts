/**
 * StreamSync sync engine — player-events module (extracted from backend.ts).
 *
 * Pure functions over the structural host interface; owns no engine state.
 */

import { type PublishReason } from './protocol';
import { type PlayerSnapshot, type StreamSyncMode } from './types';
import { REMOTE_GUARD_MS } from './engine-shared';
import { sanitizeSnapshot, parsePlayerEvent } from './packet-parsers';

/** Structural view of the SyncEngine members this module drives. */
export interface PlayerEventsHost {
  running: boolean;
  mode: StreamSyncMode;
  manualPause: boolean;
  remoteGuardUntil: number;
  snapshot: PlayerSnapshot | null;
  snapshotWaiters: Map<string, { resolve: (snapshot: PlayerSnapshot | null) => void; timer: ReturnType<typeof setTimeout> }>;
  pendingRemoteAcks: Map<string, { resolve: () => void; timer: ReturnType<typeof setTimeout> }>;
  claimed: boolean;
  hasPublished: boolean;
  acceptSnapshot(snapshot: PlayerSnapshot): void;
  cancelHostSeek(): void;
  emitStatus(force?: boolean): void;
  enqueueHostPublish(reason: PublishReason, overrideSnapshot?: PlayerSnapshot): void;
  isApplyingRemote(): boolean;
  maybeAutoPlayQueue(snapshot: PlayerSnapshot | null): void;
  scheduleHostSeek(): void;
}

export function handlePlayerEvent(host: PlayerEventsHost, raw: unknown): void {
  if (!host.running) return;
  const event = parsePlayerEvent(raw);
  if (!event) return;
  host.acceptSnapshot(event.snapshot);

  if (host.mode === 'listener') {
    if (!host.isApplyingRemote()) {
      if (event.type === 'play') host.manualPause = false;
      else if (event.type === 'pause') host.manualPause = true;
    }
    host.emitStatus();
    return;
  }

  if (host.mode !== 'host') return;
  if (!host.claimed) {
    host.emitStatus();
    return;
  }
  host.maybeAutoPlayQueue(event.snapshot);
  if (event.type === 'track_change') {
    host.cancelHostSeek();
    host.enqueueHostPublish('track_change', event.snapshot);
  } else if (event.type === 'play') {
    host.cancelHostSeek();
    host.enqueueHostPublish('play', event.snapshot);
  } else if (event.type === 'pause') {
    host.cancelHostSeek();
    host.enqueueHostPublish('pause', event.snapshot);
  } else if (event.type === 'seek') {
    host.scheduleHostSeek();
  } else if (event.type === 'state' && !host.hasPublished) {
    host.enqueueHostPublish('state', event.snapshot);
  }
  host.emitStatus();
}

export function handleSnapshotResponse(host: PlayerEventsHost, requestId: unknown, rawSnapshot: unknown): void {
  if (typeof requestId !== 'string') return;
  const waiter = host.snapshotWaiters.get(requestId);
  if (!waiter) return;
  host.snapshotWaiters.delete(requestId);
  clearTimeout(waiter.timer);
  const snapshot = sanitizeSnapshot(rawSnapshot);
  if (snapshot) host.acceptSnapshot(snapshot);
  waiter.resolve(snapshot ?? host.snapshot);
}

export function handleRemoteAck(host: PlayerEventsHost, requestId: unknown): void {
  if (typeof requestId !== 'string') return;
  const pending = host.pendingRemoteAcks.get(requestId);
  if (!pending) return;
  host.pendingRemoteAcks.delete(requestId);
  clearTimeout(pending.timer);
  host.remoteGuardUntil = Math.max(
    host.remoteGuardUntil,
    Date.now() + REMOTE_GUARD_MS,
  );
  pending.resolve();
  host.emitStatus();
}
