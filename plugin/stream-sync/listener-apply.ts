/**
 * StreamSync sync engine — listener-apply module (extracted from backend.ts).
 *
 * Pure functions over the structural host interface; owns no engine state.
 */

import { type RoomStatePacket } from './protocol';
import { type PlayerSnapshot, type RemoteAction, type StreamSyncMode } from './types';
import { DRIFT_IGNORE_S } from './engine-shared';

/** Structural view of the SyncEngine members this module drives. */
export interface ListenerApplyHost {
  epoch: number;
  running: boolean;
  mode: StreamSyncMode;
  clockSynced: boolean;
  driftS: number | null;
  manualPause: boolean;
  lastSeq: number;
  lastPacket: RoomStatePacket | null;
  lastPacketAt: number | null;
  relayVersion: string | null;
  minPluginVersion: string | null;
  snapshot: PlayerSnapshot | null;
  ws: WebSocket | null;
  wsRetryTimer: ReturnType<typeof setTimeout> | null;
  pollInFlight: boolean;
  relayWantsPoll: boolean;
  tickTimer: ReturnType<typeof setInterval> | null;
  tickInFlight: boolean;
  forceSnapOnce: boolean;
  beginLoadAttempt(videoId: string): boolean;
  clearWsPing(): void;
  computeDriftActions(packet: RoomStatePacket, now: number): RemoteAction[];
  dispatchRemote(actions: RemoteAction[], epoch: number): Promise<void>;
  emitStatus(force?: boolean): void;
  recordSessionTrack(entry: {
    videoId: string;
    title: string | null;
    artist: string | null;
  }): void;
  requestSnapshot(timeoutMs?: number): Promise<PlayerSnapshot | null>;
  resetNudge(): void;
  scheduleWsReconnect(epoch: number, delayMs?: number): void;
  startPolling(epoch: number): void;
  stopPolling(): void;
  targetPosFor(packet: RoomStatePacket, now: number): number;
}

export async function applyPacket(host: ListenerApplyHost, packet: RoomStatePacket, epoch: number): Promise<void> {
  if (epoch !== host.epoch || !host.running || host.mode !== 'listener') {
    return;
  }
  if (packet.seq <= host.lastSeq) return;
  host.lastSeq = packet.seq;
  host.lastPacket = packet;
  host.lastPacketAt = Date.now();
  host.relayVersion = packet.relay_version ?? null;
  host.minPluginVersion = packet.min_plugin_version ?? null;
  // v2.3: a relay packet updating the active track feeds the session history.
  if (packet.video_id) {
    host.recordSessionTrack({
      videoId: packet.video_id,
      title: packet.title,
      artist: packet.artist,
    });
  }

  if (packet.mode === 'poll') {
    const wasPoll = host.relayWantsPoll;
    host.relayWantsPoll = true;
    if (!wasPoll) {
      const ws = host.ws;
      if (ws) {
        host.ws = null;
        host.clearWsPing();
        try {
          ws.close();
        } catch {
          // Ignore close failures.
        }
      }
      host.startPolling(epoch);
    }
  } else if (packet.mode === 'ws' && host.relayWantsPoll) {
    host.relayWantsPoll = false;
    host.scheduleWsReconnect(epoch, 0);
  }

  await host.requestSnapshot(400);
  // A newer packet may have arrived while the snapshot was in flight; a
  // superseded packet (e.g. a stale idle) must not pause newer playback.
  if (epoch !== host.epoch || host.lastPacket !== packet) return;
  const snap = host.snapshot;

  if (packet.status === 'ad_break' || packet.status === 'idle') {
    host.driftS = null;
    if (!host.manualPause && snap?.paused !== true) {
      await host.dispatchRemote([{ type: 'pause' }], epoch);
    }
    host.emitStatus();
    return;
  }

  const target = host.targetPosFor(packet, Date.now());
  const videoChanged =
    packet.video_id !== null &&
    (snap === null || snap.videoId !== packet.video_id);

  if (packet.is_playing === false) {
    host.driftS = null;
    if (videoChanged && packet.video_id) {
      if (!host.beginLoadAttempt(packet.video_id)) {
        host.emitStatus();
        return;
      }
      host.resetNudge();
      await host.dispatchRemote(
        [
          {
            type: 'load',
            videoId: packet.video_id,
            startSeconds: Math.max(0, packet.pos),
          },
          { type: 'rate', rate: 1 },
          { type: 'pause' },
        ],
        epoch,
      );
    } else if (host.forceSnapOnce && snap?.videoId === packet.video_id) {
      // Snap back to the host position. The host is paused here, so pause
      // local playback too when it is still running; seek-only when both
      // sides are already paused.
      host.forceSnapOnce = false;
      const actions: RemoteAction[] = [
        { type: 'seek', seconds: Math.max(0, packet.pos) },
      ];
      if (snap?.paused !== true) actions.push({ type: 'pause' });
      await host.dispatchRemote(actions, epoch);
    } else if (
      !host.manualPause &&
      packet.video_id !== null &&
      snap?.videoId === packet.video_id &&
      Math.abs(snap.currentTime - packet.pos) > DRIFT_IGNORE_S
    ) {
      // Host seeked while paused: follow the new position. The host is
      // paused here, so pause local playback too when it is still running;
      // seek-only when both sides are already paused.
      const actions: RemoteAction[] = [
        { type: 'seek', seconds: Math.max(0, packet.pos) },
      ];
      if (snap?.paused !== true) actions.push({ type: 'pause' });
      await host.dispatchRemote(actions, epoch);
    } else if (!host.manualPause && snap?.paused !== true) {
      await host.dispatchRemote([{ type: 'pause' }], epoch);
    }
    host.emitStatus();
    return;
  }

  if (host.manualPause) {
    if (videoChanged && packet.video_id) {
      if (!host.beginLoadAttempt(packet.video_id)) {
        host.emitStatus();
        return;
      }
      host.resetNudge();
      await host.dispatchRemote(
        [
          {
            type: 'load',
            videoId: packet.video_id,
            startSeconds: Math.max(0, packet.pos),
          },
          { type: 'rate', rate: 1 },
          { type: 'pause' },
        ],
        epoch,
      );
    }
    host.emitStatus();
    return;
  }

  const actions: RemoteAction[] = [];
  if (videoChanged && packet.video_id) {
    if (!host.beginLoadAttempt(packet.video_id)) {
      host.emitStatus();
      return;
    }
    actions.push({
      type: 'load',
      videoId: packet.video_id,
      startSeconds: Math.max(0, target),
    });
    host.resetNudge();
    actions.push({ type: 'rate', rate: 1 }, { type: 'play' });
  } else {
    if (snap === null || snap.paused !== false) {
      actions.push({ type: 'play' });
    }
    if (host.forceSnapOnce) {
      host.forceSnapOnce = false;
      host.driftS = 0;
      actions.push(
        { type: 'rate', rate: 1 },
        { type: 'play' },
        { type: 'seek', seconds: Math.max(0, target) },
      );
    } else {
      actions.push(...host.computeDriftActions(packet, Date.now()));
    }
  }

  if (actions.length > 0) await host.dispatchRemote(actions, epoch);
  if (epoch !== host.epoch) return;
  host.requestSnapshot(400).catch(() => {});
  host.emitStatus();
}

export async function listenerTick(host: ListenerApplyHost, epoch: number): Promise<void> {
  if (
    epoch !== host.epoch ||
    !host.running ||
    host.mode !== 'listener' ||
    host.tickInFlight
  ) {
    return;
  }
  host.tickInFlight = true;
  try {
    await host.requestSnapshot(450);
    if (epoch !== host.epoch || !host.running) return;
    const packet = host.lastPacket;
    if (!packet) {
      host.emitStatus();
      return;
    }
    if (packet.status !== 'live' || host.manualPause) {
      host.emitStatus();
      return;
    }
    if (packet.video_id && host.snapshot?.videoId !== packet.video_id) {
      if (!host.beginLoadAttempt(packet.video_id)) {
        host.emitStatus();
        return;
      }
      const target = host.clockSynced
        ? host.targetPosFor(packet, Date.now())
        : packet.pos;
      host.resetNudge();
      const actions: RemoteAction[] = [
        {
          type: 'load',
          videoId: packet.video_id,
          startSeconds: Math.max(0, packet.is_playing ? target : packet.pos),
        },
        { type: 'rate', rate: 1 },
        packet.is_playing === false ? { type: 'pause' } : { type: 'play' },
      ];
      await host.dispatchRemote(actions, epoch);
      host.emitStatus();
      return;
    }
    if (packet.is_playing === false) {
      host.driftS = null;
      if (host.snapshot?.paused !== true) {
        await host.dispatchRemote([{ type: 'pause' }], epoch);
      }
      host.emitStatus();
      return;
    }
    if (!host.clockSynced) {
      host.emitStatus();
      return;
    }
    const actions = host.computeDriftActions(packet, Date.now());
    if (actions.length > 0) await host.dispatchRemote(actions, epoch);
    host.emitStatus();
  } finally {
    host.tickInFlight = false;
  }
}

export function clearListenerResources(host: ListenerApplyHost): void {
  if (host.wsRetryTimer) {
    clearTimeout(host.wsRetryTimer);
    host.wsRetryTimer = null;
  }
  if (host.tickTimer) {
    clearInterval(host.tickTimer);
    host.tickTimer = null;
  }
  host.stopPolling();
  host.clearWsPing();
  if (host.ws) {
    const ws = host.ws;
    host.ws = null;
    try {
      ws.close();
    } catch {
      // Ignore close failures.
    }
  }
  host.pollInFlight = false;
  host.tickInFlight = false;
}
