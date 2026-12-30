/**
 * StreamSync sync engine — host-ws module (extracted from backend.ts).
 *
 * Pure functions over the structural host interface; owns no engine state.
 */

import { isRecord } from './relay-client';
import { isValidVideoId, roomWsUrl, type PublishReason, type RoomStatePacket } from './protocol';
import { type PlayerSnapshot, type StreamSyncMode, type TrackSuggestion } from './types';
import { WS_RETRY_MS, MAX_PENDING_SUGGESTIONS, isFiniteNumber } from './engine-shared';

/** Structural view of the SyncEngine members this module drives. */
export interface HostWsHost {
  epoch: number;
  running: boolean;
  mode: StreamSyncMode;
  room: string;
  relayOrigin: string;
  listeners: number | null;
  relayKey: string | null;
  claimed: boolean;
  hostPublishBlockedUntil: number;
  hostCooldownTimer: ReturnType<typeof setTimeout> | null;
  hostKeepaliveTimer: ReturnType<typeof setInterval> | null;
  hostSeekTimer: ReturnType<typeof setTimeout> | null;
  hostWs: WebSocket | null;
  hostWsRetryTimer: ReturnType<typeof setTimeout> | null;
  suggestions: TrackSuggestion[];
  hostPacket: RoomStatePacket | null;
  hostVolumeTimer: ReturnType<typeof setTimeout> | null;
  cancelHostSeek(): void;
  closeHostWs(): void;
  connectHostWs(epoch: number): void;
  emitStatus(force?: boolean): void;
  enqueueHostPublish(reason: PublishReason, overrideSnapshot?: PlayerSnapshot): void;
  forwardReaction(parsed: Record<string, unknown>): void;
  maybeSnapshotHostQueue(): void;
  scheduleHostWsReconnect(epoch: number, delayMs?: number): void;
}

export function cancelHostSeek(host: HostWsHost): void {
  if (host.hostSeekTimer) {
    clearTimeout(host.hostSeekTimer);
    host.hostSeekTimer = null;
  }
}

export function scheduleHostSeek(host: HostWsHost): void {
  host.cancelHostSeek();
  const epoch = host.epoch;
  // Seek events are debounced 250ms just like the Phase 1 bridge.
  host.hostSeekTimer = setTimeout(() => {
    host.hostSeekTimer = null;
    if (epoch !== host.epoch || !host.running || !host.claimed) return;
    host.enqueueHostPublish('seek');
  }, 250);
}

export function clearHostTimers(host: HostWsHost): void {
  if (host.hostKeepaliveTimer) {
    clearInterval(host.hostKeepaliveTimer);
    host.hostKeepaliveTimer = null;
  }
  if (host.hostCooldownTimer) {
    clearTimeout(host.hostCooldownTimer);
    host.hostCooldownTimer = null;
  }
  host.hostPublishBlockedUntil = 0;
  host.cancelHostSeek();
  if (host.hostVolumeTimer) {
    clearTimeout(host.hostVolumeTimer);
    host.hostVolumeTimer = null;
  }
  host.closeHostWs();
}

export function closeHostWs(host: HostWsHost): void {
  if (host.hostWsRetryTimer) {
    clearTimeout(host.hostWsRetryTimer);
    host.hostWsRetryTimer = null;
  }
  if (host.hostWs) {
    const ws = host.hostWs;
    host.hostWs = null;
    try {
      ws.close();
    } catch {
      // Ignore close failures.
    }
  }
}

/**
 * Opens the host's own room WebSocket so the relay can forward listener
 * track suggestions directly to this engine. The socket authenticates with
 * a hello carrying the relay key; state publishing stays on HTTP POST, so
 * this socket is purely best-effort and reconnects on close while live.
 */
export function connectHostWs(host: HostWsHost, epoch: number): void {
  if (
    epoch !== host.epoch ||
    !host.running ||
    host.mode !== 'host' ||
    !host.claimed ||
    !host.relayKey
  ) {
    return;
  }
  let ws: WebSocket;
  try {
    ws = new WebSocket(roomWsUrl(host.relayOrigin, host.room));
  } catch {
    host.scheduleHostWsReconnect(epoch);
    return;
  }
  host.hostWs = ws;

  ws.addEventListener('open', () => {
    if (epoch !== host.epoch || host.hostWs !== ws) {
      try {
        ws.close();
      } catch {
        // Ignore.
      }
      return;
    }
    if (!host.relayKey) return;
    try {
      ws.send(
        JSON.stringify({ type: 'hello', role: 'host', key: host.relayKey }),
      );
    } catch {
      // Socket died mid-handshake; the close handler will retry.
    }
  });

  ws.addEventListener('message', (event: MessageEvent) => {
    if (epoch !== host.epoch || host.hostWs !== ws) return;
    const data = typeof event.data === 'string' ? event.data : '';
    if (!data) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (!isRecord(parsed)) return;
    if (parsed.type === 'hello_ok') {
      if (isFiniteNumber(parsed.listeners)) {
        host.listeners = parsed.listeners;
        host.emitStatus();
      }
      return;
    }
    if (parsed.type === 'reaction') {
      host.forwardReaction(parsed);
      return;
    }
    // The relay broadcasts full room packets to every socket in the room,
    // including this host socket — keep a copy for queue visibility and
    // auto-play (v1.4). Packets carry `v: 1` and a numeric `seq`.
    if (parsed.v === 1 && typeof parsed.seq === 'number') {
      host.hostPacket = parsed as unknown as RoomStatePacket;
      host.emitStatus();
      // v2.3: the relay broadcast a fresh room packet — refresh the saved
      // queue snapshot when the queue actually changed.
      host.maybeSnapshotHostQueue();
      return;
    }
    if (parsed.type !== 'suggestion') return;
    const id = parsed.id;
    const videoId = parsed.video_id;
    if (typeof id !== 'string' || !isValidVideoId(videoId)) return;
    const title =
      typeof parsed.title === 'string' && parsed.title.trim().length > 0
        ? parsed.title.trim()
        : null;
    const receivedAt = isFiniteNumber(parsed.received_at)
      ? parsed.received_at
      : Date.now();
    const sender =
      typeof parsed.sender === 'string' && parsed.sender.trim().length > 0
        ? parsed.sender.trim()
        : 'Listener';
    host.suggestions.push({ id, videoId, title, sender, receivedAt });
    while (host.suggestions.length > MAX_PENDING_SUGGESTIONS) {
      host.suggestions.shift();
    }
    host.emitStatus(true);
  });

  ws.addEventListener('close', () => {
    if (host.hostWs !== ws) return;
    host.hostWs = null;
    host.scheduleHostWsReconnect(epoch);
  });
}

export function scheduleHostWsReconnect(host: HostWsHost, epoch: number, delayMs: number = WS_RETRY_MS): void {
  if (
    epoch !== host.epoch ||
    !host.running ||
    host.mode !== 'host' ||
    !host.claimed
  ) {
    return;
  }
  if (host.hostWsRetryTimer) clearTimeout(host.hostWsRetryTimer);
  host.hostWsRetryTimer = setTimeout(() => {
    host.hostWsRetryTimer = null;
    if (host.hostWs) return;
    host.connectHostWs(epoch);
  }, delayMs);
}
