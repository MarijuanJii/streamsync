/**
 * StreamSync sync engine — engine-lifecycle module (extracted from backend.ts).
 *
 * Pure functions over the structural host interface; owns no engine state.
 */

import { validRoomId, type RoomStatePacket } from './protocol';
import { type PlayerSnapshot, type RemoteAction, type SessionTrackEntry, type StreamSyncConfig, type StreamSyncMode, type TrackSuggestion } from './types';
import { normalizeOrigin } from './engine-shared';

/** Structural view of the SyncEngine members this module drives. */
export interface LifecycleHost {
  config: StreamSyncConfig;
  controllers: Set<AbortController>;
  epoch: number;
  running: boolean;
  mode: StreamSyncMode;
  room: string;
  relayOrigin: string;
  directoryOrigin: string;
  connected: boolean;
  transport: 'none' | 'ws' | 'poll';
  clockSynced: boolean;
  clockOffsetMs: number;
  rttMs: number | null;
  driftS: number | null;
  manualPause: boolean;
  lastSeq: number;
  lastPacket: RoomStatePacket | null;
  lastPacketAt: number | null;
  listeners: number | null;
  error: string | null;
  snapshot: PlayerSnapshot | null;
  snapshotWaiters: Map<string, { resolve: (snapshot: PlayerSnapshot | null) => void; timer: ReturnType<typeof setTimeout> }>;
  pendingRemoteAcks: Map<string, { resolve: () => void; timer: ReturnType<typeof setTimeout> }>;
  nudgeStartedAt: number | null;
  rate: number;
  relayKey: string | null;
  claimed: boolean;
  suggestions: TrackSuggestion[];
  hostPacket: RoomStatePacket | null;
  autoPlayBusy: boolean;
  queueImportBusyUntil: number;
  suppressHostQueueSnapshot: boolean;
  lastHostQueueSig: string;
  activePlaylistTitle: string;
  activePlaylistUrl: string;
  sessionHistory: SessionTrackEntry[];
  pendingSessionTrack: { videoId: string; title: string | null; artist: string | null; since: number } | null;
  ducking: boolean;
  hostBaseVolume: number;
  lastReportedVolume: number | null;
  statusTimer: ReturnType<typeof setTimeout> | null;
  clearHostTimers(): void;
  clearListenerResources(): void;
  emitStatus(force?: boolean): void;
  fail(message: string): void;
  publishHostIdleBestEffort(relayKey: string, snapshot: PlayerSnapshot | null): Promise<void>;
  runHost(epoch: number): Promise<void>;
  runListener(epoch: number): void;
  sendRemoteBestEffort(actions: RemoteAction[]): void;
}

export function start(host: LifecycleHost): void {
  const epoch = ++host.epoch;
  host.mode = host.config.mode;
  host.lastSeq = -1;
  host.lastPacket = null;
  host.lastPacketAt = null;
  host.nudgeStartedAt = null;
  host.rate = 1;
  host.driftS = null;
  host.manualPause = false;
  host.clockSynced = false;
  host.clockOffsetMs = 0;
  host.rttMs = null;
  host.listeners = null;
  host.suggestions = [];
  host.hostPacket = null;
  host.autoPlayBusy = false;
  host.queueImportBusyUntil = 0;
  host.suppressHostQueueSnapshot = false;
  host.lastHostQueueSig = '';
  // v2.3: session history survives engine restarts within the same app run,
  // but a fresh start() begins a new listening session — clear it like the
  // extension does on stop().
  host.sessionHistory = [];
  host.pendingSessionTrack = null;
  host.ducking = false;
  host.hostBaseVolume = 1;
  host.lastReportedVolume = null;

  if (host.mode === 'off') {
    host.running = false;
    host.error = null;
    host.emitStatus(true);
    return;
  }

  const room = validRoomId(host.config.room);
  if (!room) {
    host.fail(
      'Room ID must be 3-32 characters: lowercase letters, digits, _ or -.',
    );
    return;
  }
  const relay = normalizeOrigin(host.config.relay);
  if (!relay) {
    host.fail(
      'Relay must be a bare https:// origin (http://127.0.0.1 / localhost only for local dev).',
    );
    return;
  }
  let directoryRelay = '';
  if (host.config.directoryRelay.trim().length > 0) {
    const parsed = normalizeOrigin(host.config.directoryRelay);
    if (!parsed) {
      host.fail(
        'Directory relay must be a bare https:// origin (or leave it empty).',
      );
      return;
    }
    directoryRelay = parsed;
  }
  if (host.mode === 'host' && host.config.masterSecret.trim().length === 0) {
    host.fail('Host mode needs a master secret.');
    return;
  }

  host.room = room;
  host.relayOrigin = relay;
  host.directoryOrigin = directoryRelay;
  host.running = true;
  host.error = null;
  host.connected = false;
  host.transport = 'none';

  if (host.mode === 'host') {
    host.runHost(epoch).catch(() => {});
  } else {
    host.runListener(epoch);
  }
  host.emitStatus(true);
}

export function stop(host: LifecycleHost, signalIdle: boolean): void {
  const wasHostLive = host.mode === 'host' && host.claimed && host.relayKey;
  const idleSnapshot = host.snapshot;

  host.epoch += 1;
  host.running = false;
  host.connected = false;
  host.transport = 'none';
  host.clearHostTimers();
  host.clearListenerResources();
  // v2.3: stopping clears the active playlist badge; a later import sets it again.
  host.activePlaylistTitle = '';
  host.activePlaylistUrl = '';
  for (const controller of host.controllers) {
    try {
      controller.abort();
    } catch {
      // Ignore abort errors.
    }
  }
  host.controllers.clear();

  for (const [id, waiter] of host.snapshotWaiters) {
    clearTimeout(waiter.timer);
    waiter.resolve(host.snapshot);
    host.snapshotWaiters.delete(id);
  }
  for (const [id, pending] of host.pendingRemoteAcks) {
    clearTimeout(pending.timer);
    pending.resolve();
    host.pendingRemoteAcks.delete(id);
  }

  if (host.mode === 'listener' && host.rate !== 1) {
    host.rate = 1;
    host.sendRemoteBestEffort([{ type: 'rate', rate: 1 }]);
  }
  if (
    signalIdle &&
    wasHostLive &&
    host.relayKey &&
    // v2.3: a queue import is in flight — skip the idle publish so it does
    // not clobber the imported playlist and queue.
    Date.now() >= host.queueImportBusyUntil
  ) {
    host.publishHostIdleBestEffort(host.relayKey, idleSnapshot).catch(
      () => {},
    );
  }

  if (host.statusTimer) {
    clearTimeout(host.statusTimer);
    host.statusTimer = null;
  }
}
