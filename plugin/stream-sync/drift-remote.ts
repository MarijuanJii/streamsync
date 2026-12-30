/**
 * StreamSync sync engine — drift-remote module (extracted from backend.ts).
 *
 * Pure functions over the structural host interface; owns no engine state.
 */

import { errorMessage } from './relay-client';
import { type RoomStatePacket } from './protocol';
import { IPC, STREAM_MODE_OFFSET_S, randomHex, type ApplyRemotePayload, type PlayerSnapshot, type RemoteAction, type StreamSyncConfig } from './types';
import { DRIFT_IGNORE_S, DRIFT_HARD_SEEK_S, DRIFT_SYNCED_S, NUDGE_CAP_MS, REMOTE_GUARD_MS, REMOTE_ACK_TIMEOUT_MS } from './engine-shared';
import { type BackendContext } from '@/types/contexts';

/** Structural view of the SyncEngine members this module drives. */
export interface DriftRemoteHost {
  ctx: BackendContext<StreamSyncConfig>;
  config: StreamSyncConfig;
  epoch: number;
  running: boolean;
  clockOffsetMs: number;
  driftS: number | null;
  applyingRemote: boolean;
  remoteInFlight: number;
  remoteGuardUntil: number;
  error: string | null;
  snapshot: PlayerSnapshot | null;
  pendingRemoteAcks: Map<string, { resolve: () => void; timer: ReturnType<typeof setTimeout> }>;
  remoteChain: Promise<void>;
  nudgeStartedAt: number | null;
  rate: number;
  correctDrift(drift: number, target: number, now: number): RemoteAction[];
  emitStatus(force?: boolean): void;
  localPosNow(now: number): number | null;
  runRemoteDispatch(actions: RemoteAction[], epoch: number): Promise<void>;
  targetPosFor(packet: RoomStatePacket, now: number): number;
}

export function resetNudge(host: DriftRemoteHost): void {
  host.nudgeStartedAt = null;
  host.rate = 1;
}

export function targetPosFor(host: DriftRemoteHost, packet: RoomStatePacket, now: number): number {
  const offsetSec = host.config.streamMode ? STREAM_MODE_OFFSET_S : 0;
  const driftSec = (now + host.clockOffsetMs - packet.server_stamp) / 1_000;
  return packet.pos + driftSec + offsetSec;
}

export function localPosNow(host: DriftRemoteHost, now: number): number | null {
  const snap = host.snapshot;
  if (!snap) return null;
  const elapsed = Math.max(0, (now - snap.at) / 1_000);
  const rate = snap.paused ? 0 : Math.max(0.01, snap.playbackRate);
  const advanced = elapsed * rate;
  return snap.currentTime + advanced;
}

export function computeDriftActions(host: DriftRemoteHost, packet: RoomStatePacket, now: number): RemoteAction[] {
  const localPos = host.localPosNow(now);
  if (localPos === null) return [];
  const target = host.targetPosFor(packet, now);
  const drift = target - localPos;
  host.driftS = drift;
  return host.correctDrift(drift, target, now);
}

/** Three-tier drift hysteresis (mirrors bridge/src/index.ts). */
export function correctDrift(host: DriftRemoteHost, drift: number, target: number, now: number): RemoteAction[] {
  const actions: RemoteAction[] = [];
  const abs = Math.abs(drift);

  if (host.nudgeStartedAt !== null && abs <= DRIFT_SYNCED_S) {
    host.rate = 1;
    host.nudgeStartedAt = null;
    actions.push({ type: 'rate', rate: 1 });
    return actions;
  }

  if (abs < DRIFT_IGNORE_S && host.nudgeStartedAt === null) {
    return actions;
  }

  if (abs > DRIFT_HARD_SEEK_S) {
    host.rate = 1;
    host.nudgeStartedAt = null;
    actions.push(
      { type: 'seek', seconds: Math.max(0, target) },
      { type: 'rate', rate: 1 },
    );
    return actions;
  }

  if (host.nudgeStartedAt === null) host.nudgeStartedAt = now;
  if (abs <= DRIFT_SYNCED_S) {
    host.rate = 1;
    host.nudgeStartedAt = null;
    actions.push({ type: 'rate', rate: 1 });
    return actions;
  }
  // After the cap expires without syncing, hard seek instead of nudging forever.
  if (now - host.nudgeStartedAt > NUDGE_CAP_MS) {
    host.rate = 1;
    host.nudgeStartedAt = null;
    actions.push({ type: 'seek', seconds: Math.max(0, target) });
    return actions;
  }

  // Gentle rates: a smaller nudge keeps the audible pitch/timing effect low
  // while still closing sub-second drift within a few seconds.
  const wanted = drift > 0 ? 1.04 : 0.96;
  // Compare against the player's LIVE rate too, not just our cached intent:
  // YouTube Music sometimes resets playbackRate to 1 on its own (track
  // switch, buffer stall), which would silently undo an active nudge while
  // host.rate still claims it is applied. The renderer re-applies the target
  // rate on 'ratechange', so this only fires until the reset sticks.
  const snapRate =
    host.snapshot && Number.isFinite(host.snapshot.playbackRate)
      ? host.snapshot.playbackRate
      : 1;
  if (wanted !== host.rate || Math.abs(snapRate - wanted) > 0.005) {
    host.rate = wanted;
    actions.push({ type: 'rate', rate: wanted });
  }
  return actions;
}

export function sendRemoteBestEffort(host: DriftRemoteHost, actions: RemoteAction[]): void {
  if (actions.length === 0) return;
  try {
    const payload: ApplyRemotePayload = {
      requestId: randomHex(8),
      actions,
    };
    host.ctx.ipc.send(IPC.applyRemote, payload);
  } catch {
    // Renderer may already be gone.
  }
}

export function dispatchRemote(host: DriftRemoteHost, actions: RemoteAction[], epoch: number): Promise<void> {
  if (actions.length === 0 || epoch !== host.epoch || !host.running) {
    return Promise.resolve();
  }
  host.remoteChain = host.remoteChain
    .then(() => host.runRemoteDispatch(actions, epoch))
    .catch((err: unknown) => {
      if (epoch === host.epoch) {
        host.error = `Remote action failed: ${errorMessage(err)}`;
        host.emitStatus(true);
      }
    });
  return host.remoteChain;
}

export async function runRemoteDispatch(host: DriftRemoteHost, actions: RemoteAction[], epoch: number): Promise<void> {
  if (epoch !== host.epoch || !host.running) return;
  host.remoteInFlight += 1;
  host.applyingRemote = true;
  host.remoteGuardUntil = Math.max(
    host.remoteGuardUntil,
    Date.now() + REMOTE_GUARD_MS,
  );
  const requestId = randomHex(8);
  try {
    await new Promise<void>((resolve) => {
      if (epoch !== host.epoch || !host.running) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        host.pendingRemoteAcks.delete(requestId);
        resolve();
      }, REMOTE_ACK_TIMEOUT_MS);
      host.pendingRemoteAcks.set(requestId, {
        resolve: () => resolve(),
        timer,
      });
      try {
        const payload: ApplyRemotePayload = { requestId, actions };
        host.ctx.ipc.send(IPC.applyRemote, payload);
      } catch (err) {
        clearTimeout(timer);
        host.pendingRemoteAcks.delete(requestId);
        host.error = `Could not dispatch remote action: ${errorMessage(err)}`;
        resolve();
      }
    });
  } finally {
    host.remoteInFlight = Math.max(0, host.remoteInFlight - 1);
    if (host.remoteInFlight === 0) {
      host.applyingRemote = false;
      host.remoteGuardUntil = Math.max(
        host.remoteGuardUntil,
        Date.now() + REMOTE_GUARD_MS,
      );
    }
    host.emitStatus();
  }
}
