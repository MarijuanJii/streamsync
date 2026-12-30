/**
 * StreamSync sync engine — engine-status module (extracted from backend.ts).
 *
 * Pure functions over the structural host interface; owns no engine state.
 */

import { type RoomStatePacket } from './protocol';
import { DEFAULT_RELAY_ORIGIN, IPC, PLUGIN_VERSION, buildInviteLink, randomHex, type EngineStatus, type NowPlayingInfo, type PlayerSnapshot, type SessionTrackEntry, type StreamSyncConfig, type StreamSyncMode, type TrackSuggestion } from './types';
import { SNAPSHOT_TIMEOUT_MS, isFiniteNumber } from './engine-shared';
import { type BackendContext } from '@/types/contexts';

/** Structural view of the SyncEngine members this module drives. */
export interface StatusHost {
  ctx: BackendContext<StreamSyncConfig>;
  config: StreamSyncConfig;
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
  applyingRemote: boolean;
  remoteInFlight: number;
  remoteGuardUntil: number;
  lastSeq: number;
  lastPacket: RoomStatePacket | null;
  lastPacketAt: number | null;
  listeners: number | null;
  relayVersion: string | null;
  minPluginVersion: string | null;
  error: string | null;
  snapshot: PlayerSnapshot | null;
  snapshotWaiters: Map<string, { resolve: (snapshot: PlayerSnapshot | null) => void; timer: ReturnType<typeof setTimeout> }>;
  rate: number;
  suggestions: TrackSuggestion[];
  hostPacket: RoomStatePacket | null;
  activePlaylistTitle: string;
  activePlaylistUrl: string;
  sessionHistory: SessionTrackEntry[];
  ducking: boolean;
  statusTimer: ReturnType<typeof setTimeout> | null;
  lastStatusSentAt: number;
  forceSnapOnce: boolean;
  applyPacket(packet: RoomStatePacket, epoch: number): Promise<void>;
  effectiveHostVolume(): number;
  emitStatus(force?: boolean): void;
  getStatus(): EngineStatus;
  isApplyingRemote(): boolean;
  localPosNow(now: number): number | null;
  nowPlayingInfo(): NowPlayingInfo | null;
  resetNudge(): void;
}

export function getStatus(host: StatusHost): EngineStatus {
  return {
    pluginVersion: PLUGIN_VERSION,
    running: host.running,
    mode: host.mode,
    room: host.room || host.config.room,
    relay: host.relayOrigin || host.config.relay,
    directoryRelay: host.directoryOrigin || host.config.directoryRelay,
    streamMode: host.config.streamMode,
    listed: host.config.listed,
    tag: host.config.tag,
    allowSuggestions:
      host.mode === 'host'
        ? host.config.allowSuggestions
        : host.lastPacket?.allow_suggestions === true,
    allowQueue:
      host.mode === 'host'
        ? host.config.allowQueue
        : host.lastPacket?.allow_queue === true,
    allowSpicyEmotes:
      host.mode === 'host'
        ? host.config.allowSpicyEmotes
        : host.lastPacket?.allow_spicy_emotes === true,
    maxQueueDurationS:
      host.mode === 'host'
        ? host.config.maxQueueDurationS
        : (host.lastPacket?.max_queue_duration_s ?? 0),
    queue:
      host.mode === 'host'
        ? (host.hostPacket?.queue ?? [])
        : (host.lastPacket?.queue ?? []),
    suggestions: host.mode === 'host' ? [...host.suggestions] : [],
    connected: host.connected,
    transport: host.transport,
    clockSynced: host.clockSynced,
    clockOffsetMs: host.clockOffsetMs,
    rttMs: host.rttMs,
    driftS: host.driftS,
    playbackRate: host.snapshot?.playbackRate ?? host.rate,
    manualPause: host.manualPause,
    applyingRemote: host.isApplyingRemote(),
    // Host: local duck state + published volume. Listener: the room's
    // latest packet fields (null/undefined until a packet arrives).
    ducking:
      host.mode === 'host'
        ? host.ducking
        : host.lastPacket?.ducking === true,
    hostVolume:
      host.mode === 'host'
        ? host.config.syncHostVolume
          ? host.effectiveHostVolume()
          : null
        : isFiniteNumber(host.lastPacket?.host_volume)
          ? (host.lastPacket?.host_volume as number)
          : null,
    lastSeq: host.lastSeq,
    lastPacketAt: host.lastPacketAt,
    listeners: host.listeners,
    nowPlaying: host.nowPlayingInfo(),
    relayVersion: host.relayVersion,
    minPluginVersion: host.minPluginVersion,
    error: host.error,
    inviteLink: buildInviteLink(
      host.room || host.config.room,
      host.relayOrigin || host.config.relay,
    ),
    // v1.8: Discord invite link the host publishes with the room state.
    discordUrl: host.config.discordUrl.trim().slice(0, 120),
    // v2.3: active playlist badge ('', none). Host: own state (set via
    // setActivePlaylist); listener: mirrored from the latest relay packet.
    playlistTitle:
      host.mode === 'host'
        ? host.activePlaylistTitle
        : (host.lastPacket?.playlist_title ?? ''),
    playlistUrl:
      host.mode === 'host'
        ? host.activePlaylistUrl
        : (host.lastPacket?.playlist_url ?? ''),
    // v2.3: session tracklist history (newest first).
    sessionHistory: [...host.sessionHistory],
  };
}

export function snapToHost(host: StatusHost): void {
  if (!host.running || host.mode !== 'listener') return;
  host.manualPause = false;
  const packet = host.lastPacket;
  if (!packet) {
    host.emitStatus();
    return;
  }
  host.forceSnapOnce = true;
  host.resetNudge();
  // Step the seq guard back so applyPacket re-processes this exact packet.
  host.lastSeq = Math.min(host.lastSeq, packet.seq - 1);
  host.applyPacket(packet, host.epoch)
    .finally(() => {
      host.forceSnapOnce = false;
      host.emitStatus();
    })
    .catch(() => {});
}

/** Structured Now Playing summary for the panel card. */
export function nowPlayingInfo(host: StatusHost): NowPlayingInfo | null {
  if (host.mode === 'host') {
    // Hosts do not receive room packets; mirror the local player instead.
    const snap = host.snapshot;
    if (!snap) return null;
    return {
      videoId: snap.videoId,
      title: snap.title,
      artist: snap.artist,
      pos: host.localPosNow(Date.now()) ?? snap.currentTime,
      duration: snap.duration,
      paused: snap.paused,
      updatedAt: Date.now(),
    };
  }
  const packet = host.lastPacket;
  if (!packet) return null;
  const now = Date.now();
  const paused =
    packet.is_playing === false ||
    packet.status === 'idle' ||
    packet.status === 'ad_break';
  // Report raw host progress: the Stream Mode offset only shifts local
  // playback targets (targetPosFor), not what the UI shows.
  const driftSec = (now + host.clockOffsetMs - packet.server_stamp) / 1_000;
  const livePos = paused ? packet.pos : Math.max(0, packet.pos + driftSec);
  return {
    videoId: packet.video_id,
    title: packet.title,
    artist: packet.artist,
    pos:
      packet.duration_s !== null && packet.duration_s > 0
        ? Math.min(livePos, packet.duration_s)
        : livePos,
    duration: packet.duration_s,
    paused,
    updatedAt: now,
  };
}

export function fail(host: StatusHost, message: string): void {
  host.running = false;
  host.connected = false;
  host.error = message;
  host.emitStatus(true);
}

/** True when the engine talks to the default community relay. */
export function isDefaultRelay(host: StatusHost): boolean {
  return host.relayOrigin === DEFAULT_RELAY_ORIGIN;
}

export function isApplyingRemote(host: StatusHost): boolean {
  return (
    host.applyingRemote ||
    host.remoteInFlight > 0 ||
    Date.now() < host.remoteGuardUntil
  );
}

export function emitStatus(host: StatusHost, force: boolean = false): void {
  const now = Date.now();
  if (!force && now - host.lastStatusSentAt < 100) {
    if (!host.statusTimer) {
      host.statusTimer = setTimeout(() => {
        host.statusTimer = null;
        host.emitStatus(true);
      }, 100);
    }
    return;
  }
  host.lastStatusSentAt = now;
  try {
    host.ctx.ipc.send(IPC.status, host.getStatus());
  } catch {
    // Renderer may be gone during shutdown.
  }
}

export function requestSnapshot(host: StatusHost, timeoutMs: number = SNAPSHOT_TIMEOUT_MS): Promise<PlayerSnapshot | null> {
  if (!host.running) return Promise.resolve(host.snapshot);
  const requestId = randomHex(8);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      host.snapshotWaiters.delete(requestId);
      resolve(host.snapshot);
    }, timeoutMs);
    host.snapshotWaiters.set(requestId, {
      resolve: (snapshot) => resolve(snapshot ?? host.snapshot),
      timer,
    });
    try {
      host.ctx.ipc.send(IPC.requestSnapshot, requestId);
    } catch {
      clearTimeout(timer);
      host.snapshotWaiters.delete(requestId);
      resolve(host.snapshot);
    }
  });
}
