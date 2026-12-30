/**
 * StreamSync sync engine — host-run module (extracted from backend.ts).
 *
 * Pure functions over the structural host interface; owns no engine state.
 */

import { QUOTA_ERROR, errorMessage, fetchWithTimeout, formatResponseError } from './relay-client';
import { deriveDirectoryKey, deriveRelayKey, isPlatformDailyLimit429, sha256OfKey, type HostStatePublish, type PublishReason, type RoomStatePacket, type RoomStatus } from './protocol';
import { type PlayerSnapshot, type StreamSyncConfig } from './types';
import { HOST_KEEPALIVE_MS } from './engine-shared';
import { QueueManager } from './queue-manager';

/** Structural view of the SyncEngine members this module drives. */
export interface HostRunHost {
  config: StreamSyncConfig;
  controllers: Set<AbortController>;
  epoch: number;
  running: boolean;
  room: string;
  relayOrigin: string;
  connected: boolean;
  relayVersion: string | null;
  minPluginVersion: string | null;
  error: string | null;
  snapshot: PlayerSnapshot | null;
  relayKey: string | null;
  directoryKeyPromise: Promise<string> | null;
  claimed: boolean;
  hasPublished: boolean;
  hostKeepaliveTimer: ReturnType<typeof setInterval> | null;
  hostPacket: RoomStatePacket | null;
  queueManager: QueueManager;
  adoptHostRoom(epoch: number, snapshot: PlayerSnapshot, packet: RoomStatePacket | null): Promise<void>;
  beginHostSession(epoch: number): void;
  checkinExternalDirectory(status: RoomStatus, snapshot: PlayerSnapshot, packet: RoomStatePacket | null, epoch: number): Promise<void>;
  connectHostWs(epoch: number): void;
  emitStatus(force?: boolean): void;
  enqueueHostPublish(reason: PublishReason, overrideSnapshot?: PlayerSnapshot): void;
  fail(message: string): void;
  hostKeepalive(epoch: number): Promise<void>;
  hostStateBody(snapshot: PlayerSnapshot): HostStatePublish;
  isDefaultRelay(): boolean;
  maybeAutoPlayQueue(snapshot: PlayerSnapshot | null): void;
  postRoomState(body: HostStatePublish): Promise<{ res: Response; packet: RoomStatePacket | null }>;
  requestSnapshot(timeoutMs?: number): Promise<PlayerSnapshot | null>;
  restoreHostQueue(): Promise<void>;
  roomStatusFor(snapshot: PlayerSnapshot): RoomStatus;
}

export async function runHost(host: HostRunHost, epoch: number): Promise<void> {
  try {
    const relayKey = await deriveRelayKey(host.config.masterSecret);
    if (epoch !== host.epoch) return;
    host.relayKey = relayKey;
    host.directoryKeyPromise = deriveDirectoryKey(host.config.masterSecret);
    const hostKeyHash = await sha256OfKey(relayKey);
    if (epoch !== host.epoch) return;

    // Try publishing state before claiming. A 2xx proves the room is
    // already claimed by our key, so we can skip POST /claim entirely —
    // claims are rate-limited (3/hour/IP), and burning a slot on every
    // Host switch would lock us out after a few toggles. Only an unclaimed
    // room (404) falls through to /claim; 403 means another key holds it.
    const snapshot = host.snapshot ?? (await host.requestSnapshot(1_200));
    if (epoch !== host.epoch) return;
    if (snapshot) {
      const { res, packet } = await host.postRoomState(
        host.hostStateBody(snapshot),
      );
      if (epoch !== host.epoch) return;
      if (res.ok) {
        await host.adoptHostRoom(epoch, snapshot, packet);
        return;
      }
      if (res.status === 403) {
        throw new Error('Room is already claimed by a different host key.');
      }
      if (res.status !== 404) {
        const bodyText = await res.text().catch(() => '');
        if (host.isDefaultRelay() && isPlatformDailyLimit429(res.status, bodyText)) {
          throw new Error(QUOTA_ERROR);
        }
        throw new Error(
          `Room state publish failed: HTTP ${res.status}${formatResponseError(bodyText)}`,
        );
      }
    }

    const res = await fetchWithTimeout(
      `${host.relayOrigin}/rooms/${host.room}/claim`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          host_key_sha256: hostKeyHash,
          // v2.2: keep the relay's stored webhook URL in sync at claim time;
          // the relay validates it strictly and never echoes it back.
          discord_webhook_url: host.config.discordWebhookUrl.trim().slice(0, 256),
        }),
      },
      10_000,
      host.controllers,
    );
    if (epoch !== host.epoch) return;
    if (res.status === 409) {
      // The claim may have been released or replaced between our state
      // attempt and the claim call. Retry /state once with our key — it is
      // cheap and does not touch the claim rate limit.
      if (snapshot) {
        const retry = await host.postRoomState(host.hostStateBody(snapshot));
        if (epoch !== host.epoch) return;
        if (retry.res.ok) {
          await host.adoptHostRoom(epoch, snapshot, retry.packet);
          return;
        }
      }
      throw new Error('Room is already claimed by a different host key.');
    }
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      if (host.isDefaultRelay() && isPlatformDailyLimit429(res.status, bodyText)) {
        throw new Error(QUOTA_ERROR);
      }
      throw new Error(
        `Room claim failed: HTTP ${res.status}${formatResponseError(bodyText)}`,
      );
    }
    // Drain the unread body so fetchWithTimeout releases its controller
    // instead of retaining it until engine stop.
    await res.text().catch(() => undefined);
    // Draining the body above yields to the event loop; the engine may have
    // stopped or been restarted meanwhile, so re-check before starting the
    // host session under a stale epoch.
    if (epoch !== host.epoch || !host.running) return;

    host.beginHostSession(epoch);

    const latest = host.snapshot ?? (await host.requestSnapshot(1_200));
    if (epoch !== host.epoch) return;
    if (latest) {
      host.enqueueHostPublish('track_change', latest);
    }
  } catch (err) {
    if (epoch !== host.epoch) return;
    const message = errorMessage(err);
    // Keep the quota guidance unprefixed so the UI can render it as-is.
    host.fail(message === QUOTA_ERROR ? message : `Host relay error: ${message}`);
  }
}

export function beginHostSession(host: HostRunHost, epoch: number): void {
  host.claimed = true;
  host.connected = true;
  host.error = null;
  host.hostKeepaliveTimer = setInterval(() => {
    host.hostKeepalive(epoch).catch(() => {});
  }, HOST_KEEPALIVE_MS);
  host.connectHostWs(epoch);
  // v2.3: the relay drops the queue when a room goes idle, so a quick
  // Host→Off→Host toggle can wipe a hand-curated queue. Re-add anything
  // missing from this room's saved snapshot (fire-and-forget).
  if ((host.hostPacket?.queue?.length ?? 0) === 0) {
    void host.restoreHostQueue().catch(() => {});
  }
  host.emitStatus(true);
}

/**
 * Completes host startup after a successful state publish proved the room
 * is already claimed by our key, so no /claim call was needed.
 */
export async function adoptHostRoom(host: HostRunHost, epoch: number, snapshot: PlayerSnapshot, packet: RoomStatePacket | null): Promise<void> {
  host.beginHostSession(epoch);
  host.hasPublished = true;
  if (packet) {
    host.relayVersion = packet.relay_version ?? null;
    host.minPluginVersion = packet.min_plugin_version ?? null;
  }
  await host.checkinExternalDirectory(
    host.roomStatusFor(snapshot),
    snapshot,
    packet,
    epoch,
  );
}

export async function hostKeepalive(host: HostRunHost, epoch: number): Promise<void> {
  if (epoch !== host.epoch || !host.running || !host.claimed) return;
  const snapshot = await host.requestSnapshot(800);
  if (epoch !== host.epoch || !host.claimed) return;
  host.maybeAutoPlayQueue(snapshot);
  host.enqueueHostPublish('keepalive');
}

export function maybeAutoPlayQueue(host: HostRunHost, snapshot: PlayerSnapshot | null): void {
  host.queueManager.maybeAutoPlayQueue(snapshot);
}

export function sendQueueAdd(host: HostRunHost, videoId: string, title?: string | null, artist?: string | null, sender?: string): Promise<boolean> {
  return host.queueManager.sendQueueAdd(videoId, title, artist, sender);
}

export function sendQueueRemove(host: HostRunHost, id: string): void {
  host.queueManager.sendQueueRemove(id);
}
