/**
 * StreamSync main-process sync engine (extracted from backend.ts).
 *
 * Owns all engine state (fields + constructor) and exposes thin delegators
 * that route behavior into the per-concern modules. Behavior lives elsewhere;
 * this file is pure state + wiring.
 */

import { type HostStatePublish, type PublishReason, type RoomStatePacket, type RoomStatus } from './protocol';
import { randomHex, type EngineStatus, type NowPlayingInfo, type PlayerSnapshot, type RemoteAction, type SessionTrackEntry, type StreamSyncConfig, type StreamSyncMode, type TrackSuggestion } from './types';
import { type BackendContext } from '@/types/contexts';
import { QueueManager } from './queue-manager';
import * as lifecycle from './engine-lifecycle';
import * as playerEvents from './player-events';
import * as engineStatus from './engine-status';
import * as driftRemote from './drift-remote';
import * as sessionState from './session-state';
import * as hostRun from './host-run';
import * as hostWs from './host-ws';
import * as hostPublish from './host-publish';
import * as hostDirectory from './host-directory';
import * as hostQueue from './host-queue';
import * as suggestions from './suggestions';
import * as commands from './reactions-commands';
import * as queueImports from './queue-imports';
import * as listenerRun from './listener-run';
import * as listenerPoll from './listener-poll';
import * as listenerApply from './listener-apply';

export class SyncEngine {
  readonly ctx: BackendContext<StreamSyncConfig>;
  // QueueHost-facing state (read/written by QueueManager): intentionally public.
  readonly config: StreamSyncConfig;
  readonly controllers = new Set<AbortController>();

  epoch = 0;
  running = false;
  mode: StreamSyncMode;
  room = '';
  relayOrigin = '';
  directoryOrigin = '';

  connected = false;
  transport: 'none' | 'ws' | 'poll' = 'none';
  clockSynced = false;
  clockOffsetMs = 0;
  rttMs: number | null = null;
  driftS: number | null = null;
  manualPause = false;
  applyingRemote = false;
  remoteInFlight = 0;
  remoteGuardUntil = 0;
  lastSeq = -1;
  lastPacket: RoomStatePacket | null = null;
  lastPacketAt: number | null = null;
  listeners: number | null = null;
  relayVersion: string | null = null;
  minPluginVersion: string | null = null;
  error: string | null = null;

  snapshot: PlayerSnapshot | null = null;
  readonly snapshotWaiters = new Map<
    string,
    {
      resolve: (snapshot: PlayerSnapshot | null) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  readonly pendingRemoteAcks = new Map<
    string,
    { resolve: () => void; timer: ReturnType<typeof setTimeout> }
  >();
  remoteChain: Promise<void> = Promise.resolve();

  // Drift correction state
  nudgeStartedAt: number | null = null;
  rate = 1;

  // Host state
  relayKey: string | null = null;
  directoryKeyPromise: Promise<string> | null = null;
  claimed = false;
  hasPublished = false;
  directoryListed = false;
  hostPublishChain: Promise<void> = Promise.resolve();
  /** Host-wide publish cooldown (set on relay 429, honors Retry-After). */
  hostPublishBlockedUntil = 0;
  hostCooldownTimer: ReturnType<typeof setTimeout> | null = null;
  hostKeepaliveTimer: ReturnType<typeof setInterval> | null = null;
  hostSeekTimer: ReturnType<typeof setTimeout> | null = null;
  /** Host's own room socket: receives listener track suggestions. */
  hostWs: WebSocket | null = null;
  hostWsRetryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Pending listener suggestions (host mode only, oldest first). */
  suggestions: TrackSuggestion[] = [];
  /** Latest room packet seen in host mode (queue visibility + auto-play). */
  hostPacket: RoomStatePacket | null = null;
  /** Guards against re-triggering auto-play while a queued track is loading. */
  autoPlayBusy = false;
  /** v2.3: bulk queue operations suppress idle publishes + snapshot clobbering. */
  queueImportBusyUntil = 0;
  suppressHostQueueSnapshot = false;
  lastHostQueueSig = '';
  /** Timestamp of the last queue_add dispatch (>=50ms pacing, see QueueManager). */
  lastQueueSendAt = 0;
  /** v2.3: active playlist badge (empty strings = none). Always published as strings. */
  activePlaylistTitle = '';
  activePlaylistUrl = '';
  /** v2.3: session tracklist history (newest first), capped + debounced. */
  sessionHistory: SessionTrackEntry[] = [];
  pendingSessionTrack: {
    videoId: string;
    title: string | null;
    artist: string | null;
    since: number;
  } | null = null;

  // v1.5: opt-in host volume + keybind audio ducking
  /** True while the host is ducking audio for speaking. */
  ducking = false;
  /** Last known host player volume (0..1), independent of duck scaling. */
  hostBaseVolume = 1;
  /** Last volume reported by a renderer snapshot (null until the first one). */
  lastReportedVolume: number | null = null;
  /** Debounced host_volume publish timer (300ms after the last change). */
  hostVolumeTimer: ReturnType<typeof setTimeout> | null = null;

  // Listener state
  ws: WebSocket | null = null;
  wsPingTimer: ReturnType<typeof setInterval> | null = null;
  wsRetryTimer: ReturnType<typeof setTimeout> | null = null;
  pollTimer: ReturnType<typeof setInterval> | null = null;
  pollInFlight = false;
  relayWantsPoll = false;
  readonly listenerId = randomHex(12);
  lastPingAt: number | null = null;
  tickTimer: ReturnType<typeof setInterval> | null = null;
  tickInFlight = false;
  lastLoadVideoId: string | null = null;
  lastLoadAt = 0;

  /** Last reaction send (ms), shared by host and listener sockets. */
  lastReactAt = 0;

  statusTimer: ReturnType<typeof setTimeout> | null = null;
  lastStatusSentAt = 0;

  constructor(ctx: BackendContext<StreamSyncConfig>, config: StreamSyncConfig) {
    this.ctx = ctx;
    this.config = config;
    this.mode = config.mode;
    this.queueManager = new QueueManager(this);
  }

  /** Up-Next Queue lifecycle (auto-play, paced adds, removes). */
  readonly queueManager: QueueManager;


  /**
   * Listener-only "Snap back to Host": clears a manual pause and immediately
   * re-applies the latest host packet (bypassing the seq guard so an
   * unchanged packet still forces a load/seek/play correction).
   */
  forceSnapOnce = false;

  start(): void { return lifecycle.start(this); }
  stop(signalIdle: boolean): void { return lifecycle.stop(this, signalIdle); }
  handlePlayerEvent(raw: unknown): void { return playerEvents.handlePlayerEvent(this, raw); }
  handleSnapshotResponse(requestId: unknown, rawSnapshot: unknown): void { return playerEvents.handleSnapshotResponse(this, requestId, rawSnapshot); }
  handleRemoteAck(requestId: unknown): void { return playerEvents.handleRemoteAck(this, requestId); }
  getStatus(): EngineStatus { return engineStatus.getStatus(this); }
  snapToHost(): void { return engineStatus.snapToHost(this); }
  nowPlayingInfo(): NowPlayingInfo | null { return engineStatus.nowPlayingInfo(this); }
  fail(message: string): void { return engineStatus.fail(this, message); }
  isDefaultRelay(): boolean { return engineStatus.isDefaultRelay(this); }
  isApplyingRemote(): boolean { return engineStatus.isApplyingRemote(this); }
  acceptSnapshot(snapshot: PlayerSnapshot): void { return sessionState.acceptSnapshot(this, snapshot); }
  recordSessionTrack(entry: {
    videoId: string;
    title: string | null;
    artist: string | null;
  }): void { return sessionState.recordSessionTrack(this, entry); }
  clearSessionHistory(): void { return sessionState.clearSessionHistory(this); }
  scheduleHostVolumePublish(): void { return sessionState.scheduleHostVolumePublish(this); }
  effectiveHostVolume(): number { return sessionState.effectiveHostVolume(this); }
  toggleDuck(): { ok: boolean; error?: string; ducking?: boolean } { return sessionState.toggleDuck(this); }
  beginLoadAttempt(videoId: string): boolean { return sessionState.beginLoadAttempt(this, videoId); }
  emitStatus(force?: boolean): void { return engineStatus.emitStatus(this, force); }
  requestSnapshot(timeoutMs?: number): Promise<PlayerSnapshot | null> { return engineStatus.requestSnapshot(this, timeoutMs); }
  resetNudge(): void { return driftRemote.resetNudge(this); }
  targetPosFor(packet: RoomStatePacket, now: number): number { return driftRemote.targetPosFor(this, packet, now); }
  localPosNow(now: number): number | null { return driftRemote.localPosNow(this, now); }
  computeDriftActions(packet: RoomStatePacket, now: number): RemoteAction[] { return driftRemote.computeDriftActions(this, packet, now); }
  correctDrift(drift: number, target: number, now: number): RemoteAction[] { return driftRemote.correctDrift(this, drift, target, now); }
  sendRemoteBestEffort(actions: RemoteAction[]): void { return driftRemote.sendRemoteBestEffort(this, actions); }
  dispatchRemote(actions: RemoteAction[], epoch: number): Promise<void> { return driftRemote.dispatchRemote(this, actions, epoch); }
  runRemoteDispatch(actions: RemoteAction[], epoch: number): Promise<void> { return driftRemote.runRemoteDispatch(this, actions, epoch); }
  runHost(epoch: number): Promise<void> { return hostRun.runHost(this, epoch); }
  beginHostSession(epoch: number): void { return hostRun.beginHostSession(this, epoch); }
  adoptHostRoom(epoch: number, snapshot: PlayerSnapshot, packet: RoomStatePacket | null): Promise<void> { return hostRun.adoptHostRoom(this, epoch, snapshot, packet); }
  hostKeepalive(epoch: number): Promise<void> { return hostRun.hostKeepalive(this, epoch); }
  maybeAutoPlayQueue(snapshot: PlayerSnapshot | null): void { return hostRun.maybeAutoPlayQueue(this, snapshot); }
  sendQueueAdd(videoId: string, title?: string | null, artist?: string | null, sender?: string): Promise<boolean> { return hostRun.sendQueueAdd(this, videoId, title, artist, sender); }
  sendQueueRemove(id: string): void { return hostRun.sendQueueRemove(this, id); }
  cancelHostSeek(): void { return hostWs.cancelHostSeek(this); }
  scheduleHostSeek(): void { return hostWs.scheduleHostSeek(this); }
  enqueueHostPublish(reason: PublishReason, overrideSnapshot?: PlayerSnapshot): void { return hostPublish.enqueueHostPublish(this, reason, overrideSnapshot); }
  roomStatusFor(snapshot: PlayerSnapshot): RoomStatus { return hostPublish.roomStatusFor(this, snapshot); }
  holdIdlePublishes(ms: number): void { return hostPublish.holdIdlePublishes(this, ms); }
  setActivePlaylist(title: string, url: string): void { return sessionState.setActivePlaylist(this, title, url); }
  hostQueueSig(): string { return hostQueue.hostQueueSig(this); }
  maybeSnapshotHostQueue(): void { return hostQueue.maybeSnapshotHostQueue(this); }
  snapshotHostQueue(): Promise<void> { return hostQueue.snapshotHostQueue(this); }
  restoreHostQueue(): Promise<void> { return hostQueue.restoreHostQueue(this); }
  clearHostQueue(): Promise<{ ok: boolean; removed?: number; error?: string; }> { return hostQueue.clearHostQueue(this); }
  deleteSavedHostQueue(): Promise<void> { return hostQueue.deleteSavedHostQueue(this); }
  hostStateBody(snapshot: PlayerSnapshot): HostStatePublish { return hostPublish.hostStateBody(this, snapshot); }
  postRoomState(body: HostStatePublish): Promise<{ res: Response; packet: RoomStatePacket | null }> { return hostPublish.postRoomState(this, body); }
  publishHostState(_reason: PublishReason, snapshot: PlayerSnapshot, epoch: number): Promise<void> { return hostPublish.publishHostState(this, _reason, snapshot, epoch); }
  startHostPublishCooldown(res: Response, epoch: number): void { return hostPublish.startHostPublishCooldown(this, res, epoch); }
  checkinExternalDirectory(status: RoomStatus, snapshot: PlayerSnapshot, packet: RoomStatePacket | null, epoch: number): Promise<void> { return hostDirectory.checkinExternalDirectory(this, status, snapshot, packet, epoch); }
  publishHostIdleBestEffort(relayKey: string, snapshot: PlayerSnapshot | null): Promise<void> { return hostDirectory.publishHostIdleBestEffort(this, relayKey, snapshot); }
  clearHostTimers(): void { return hostWs.clearHostTimers(this); }
  closeHostWs(): void { return hostWs.closeHostWs(this); }
  connectHostWs(epoch: number): void { return hostWs.connectHostWs(this, epoch); }
  scheduleHostWsReconnect(epoch: number, delayMs?: number): void { return hostWs.scheduleHostWsReconnect(this, epoch, delayMs); }
  suggestTrack(raw: unknown): Promise<{ ok: boolean; error?: string }> { return suggestions.suggestTrack(this, raw); }
  resolveSuggestion(raw: unknown): { ok: boolean; error?: string } { return suggestions.resolveSuggestion(this, raw); }
  sendReaction(raw: unknown): { ok: boolean; error?: string } { return commands.sendReaction(this, raw); }
  forwardReaction(parsed: Record<string, unknown>): void { return commands.forwardReaction(this, parsed); }
  queueVote(raw: unknown): { ok: boolean; error?: string } { return commands.queueVote(this, raw); }
  queueRemove(raw: unknown): { ok: boolean; error?: string } { return commands.queueRemove(this, raw); }
  queuePlay(raw: unknown): Promise<{ ok: boolean; error?: string }> { return commands.queuePlay(this, raw); }
  resolveImportLine(line: string): Promise<{ videoId: string; title?: string; artist?: string } | null> { return queueImports.resolveImportLine(this, line); }
  queueImportBulk(raw: unknown): Promise<{ ok: boolean; added?: number; skipped?: number; error?: string }> { return queueImports.queueImportBulk(this, raw); }
  queueImportPlaylist(raw: unknown): Promise<{ ok: boolean; added?: number; cleared?: number; started?: boolean; total?: number; error?: string; }> { return queueImports.queueImportPlaylist(this, raw); }
  runListener(epoch: number): void { return listenerRun.runListener(this, epoch); }
  scheduleWsReconnect(epoch: number, delayMs?: number): void { return listenerRun.scheduleWsReconnect(this, epoch, delayMs); }
  connectRelayWs(epoch: number): void { return listenerRun.connectRelayWs(this, epoch); }
  sendWsPing(ws: WebSocket): void { return listenerPoll.sendWsPing(this, ws); }
  clearWsPing(): void { return listenerPoll.clearWsPing(this); }
  startPolling(epoch: number): void { return listenerPoll.startPolling(this, epoch); }
  stopPolling(): void { return listenerPoll.stopPolling(this); }
  pollOnce(epoch: number): Promise<void> { return listenerPoll.pollOnce(this, epoch); }
  applyPacket(packet: RoomStatePacket, epoch: number): Promise<void> { return listenerApply.applyPacket(this, packet, epoch); }
  listenerTick(epoch: number): Promise<void> { return listenerApply.listenerTick(this, epoch); }
  clearListenerResources(): void { return listenerApply.clearListenerResources(this); }
}
