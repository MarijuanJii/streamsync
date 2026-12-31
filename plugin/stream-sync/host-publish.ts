/**
 * StreamSync sync engine — host-publish module (extracted from backend.ts).
 *
 * Pure functions over the structural host interface; owns no engine state.
 */

import { QUOTA_ERROR, errorMessage, fetchWithTimeout, isRecord, retryAfterMs } from './relay-client';
import { isPlatformDailyLimit429, validateStreamUrl, type HostStatePublish, type PublishReason, type RoomStatePacket, type RoomStatus, type StreamUrlSet } from './protocol';
import { type PlayerSnapshot, type StreamSyncConfig } from './types';
import { SNAPSHOT_TIMEOUT_MS, isFiniteNumber, readResponseError } from './engine-shared';
import { parseRoomPacket } from './packet-parsers';

/** Structural view of the SyncEngine members this module drives. */
export interface HostPublishHost {
  config: StreamSyncConfig;
  controllers: Set<AbortController>;
  epoch: number;
  running: boolean;
  room: string;
  relayOrigin: string;
  connected: boolean;
  listeners: number | null;
  relayVersion: string | null;
  minPluginVersion: string | null;
  error: string | null;
  snapshot: PlayerSnapshot | null;
  relayKey: string | null;
  claimed: boolean;
  hasPublished: boolean;
  hostPublishChain: Promise<void>;
  hostPublishBlockedUntil: number;
  hostCooldownTimer: ReturnType<typeof setTimeout> | null;
  hostPacket: RoomStatePacket | null;
  queueImportBusyUntil: number;
  activePlaylistTitle: string;
  activePlaylistUrl: string;
  ducking: boolean;
  checkinExternalDirectory(status: RoomStatus, snapshot: PlayerSnapshot, packet: RoomStatePacket | null, epoch: number): Promise<void>;
  effectiveHostVolume(): number;
  emitStatus(force?: boolean): void;
  enqueueHostPublish(reason: PublishReason, overrideSnapshot?: PlayerSnapshot): void;
  hostStateBody(snapshot: PlayerSnapshot): HostStatePublish;
  isDefaultRelay(): boolean;
  maybeSnapshotHostQueue(): void;
  postRoomState(body: HostStatePublish): Promise<{ res: Response; packet: RoomStatePacket | null }>;
  publishHostState(_reason: PublishReason, snapshot: PlayerSnapshot, epoch: number): Promise<void>;
  requestSnapshot(timeoutMs?: number): Promise<PlayerSnapshot | null>;
  roomStatusFor(snapshot: PlayerSnapshot): RoomStatus;
  startHostPublishCooldown(res: Response, epoch: number): void;
}

export function enqueueHostPublish(host: HostPublishHost, reason: PublishReason, overrideSnapshot?: PlayerSnapshot): void {
  if (!host.running || !host.claimed) return;
  if (Date.now() < host.hostPublishBlockedUntil) {
    // Rate-limited: drop this publish — the trailing cooldown publish sends
    // the newest state once the relay allows again.
    return;
  }
  const epoch = host.epoch;
  host.hostPublishChain = host.hostPublishChain
    .then(async () => {
      if (epoch !== host.epoch || !host.running || !host.claimed) return;
      if (Date.now() < host.hostPublishBlockedUntil) return;
      const snapshot =
        overrideSnapshot ??
        host.snapshot ??
        (await host.requestSnapshot(SNAPSHOT_TIMEOUT_MS));
      if (!snapshot || epoch !== host.epoch) return;
      if (Date.now() < host.hostPublishBlockedUntil) return;
      await host.publishHostState(reason, snapshot, epoch);
    })
    .catch((err: unknown) => {
      if (epoch === host.epoch) {
        host.error = `Publish failed: ${errorMessage(err)}`;
        host.emitStatus(true);
      }
    });
}

export function roomStatusFor(host: HostPublishHost, snapshot: PlayerSnapshot): RoomStatus {
  if (snapshot.isAd) return 'ad_break';
  if (snapshot.videoId || snapshot.title) return 'live';
  return 'idle';
}

/**
 * v2.3: hold idle host publishes for `ms` milliseconds while a queue import
 * is in flight, so an empty/idle state publish cannot clobber the imported
 * playlist and queue. Idle publishes resume once Date.now() passes the hold.
 */
export function holdIdlePublishes(host: HostPublishHost, ms: number): void {
  host.queueImportBusyUntil = Math.max(
    host.queueImportBusyUntil,
    Date.now() + ms,
  );
}

export function hostStateBody(host: HostPublishHost, snapshot: PlayerSnapshot): HostStatePublish {
  const body: HostStatePublish = {
    status: host.roomStatusFor(snapshot),
    video_id: snapshot.videoId,
    artist: snapshot.artist,
    title: snapshot.title,
    duration_s: snapshot.duration,
    pos: Math.max(0, snapshot.currentTime),
    is_playing: !snapshot.paused,
    listed: host.config.listed,
    tag: host.config.tag,
    allow_suggestions: host.config.allowSuggestions,
    allow_queue: host.config.allowQueue,
    // v2.1: spicy-tier reactions for Web/OBS clients (host opt-in).
    allow_spicy_emotes: host.config.allowSpicyEmotes,
    // v1.7: host queue length cap in seconds (0 = no limit).
    max_queue_duration_s: host.config.maxQueueDurationS,
    // v1.5: ducking flag always travels so followers can show the badge;
    // host_volume only when the host opted into volume sync.
    ducking: host.ducking,
  };
  if (host.config.syncHostVolume) {
    body.host_volume = host.effectiveHostVolume();
  }
  // v1.6: always publish the live stream URL (empty string clears it);
  // the relay sanitizes with validateStreamUrl before storing.
  body.stream_url = host.config.streamUrl.trim().slice(0, 256);
  // v2.3.2: always publish the multi-stream set for the switcher pills —
  // invalid/empty entries are dropped here; {} clears it on the relay.
  const streams: StreamUrlSet = {};
  const streamEntries: Array<[keyof StreamUrlSet, string]> = [
    ['youtube', host.config.streamYoutube],
    ['twitch', host.config.streamTwitch],
    ['kick', host.config.streamKick],
  ];
  for (const [platform, url] of streamEntries) {
    const cleaned = validateStreamUrl(url);
    if (cleaned !== null) streams[platform] = cleaned;
  }
  body.streams = streams;
  // v1.8: always publish the Discord invite link (empty string clears it);
  // the relay sanitizes with validateDiscordUrl before storing.
  body.discord_url = host.config.discordUrl.trim().slice(0, 120);
  // v2.0: always publish the room accent color (empty string clears it);
  // the relay validates it as #rrggbb hex before storing.
  body.accent_color = host.config.accentColor.trim().slice(0, 7);
  // v2.2: always publish the Discord webhook URL (empty string clears it);
  // the relay stores it privately for Now Playing embeds and never echoes
  // it back in packets, state.json, or WebSocket broadcasts.
  body.discord_webhook_url = host.config.discordWebhookUrl.trim().slice(0, 256);
  // v2.3: always publish the active playlist badge (empty string clears it).
  body.playlist_title = host.activePlaylistTitle;
  body.playlist_url = host.activePlaylistUrl;
  return body;
}

/** POST /rooms/:room/state with the relay key; parses the packet on 2xx. */
export async function postRoomState(host: HostPublishHost, body: HostStatePublish): Promise<{ res: Response; packet: RoomStatePacket | null }> {
  if (!host.relayKey) throw new Error('Host relay key is not available.');
  const res = await fetchWithTimeout(
    `${host.relayOrigin}/rooms/${host.room}/state`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'authorization': `Bearer ${host.relayKey}`,
      },
      body: JSON.stringify(body),
    },
    10_000,
    host.controllers,
  );
  const rawBody: unknown = res.ok ? await res.json().catch(() => null) : null;
  if (isRecord(rawBody) && isFiniteNumber(rawBody.listeners)) {
    host.listeners = rawBody.listeners;
  }
  const packet = parseRoomPacket(rawBody);
  return { res, packet };
}

export async function publishHostState(host: HostPublishHost, _reason: PublishReason, snapshot: PlayerSnapshot, epoch: number): Promise<void> {
  if (!host.relayKey || epoch !== host.epoch) return;
  const status = host.roomStatusFor(snapshot);
  // v2.3: a queue import is in flight — skip idle publishes so an empty
  // state cannot clobber the imported playlist and queue.
  if (status === 'idle' && Date.now() < host.queueImportBusyUntil) return;
  const { res, packet } = await host.postRoomState(
    host.hostStateBody(snapshot),
  );
  if (epoch !== host.epoch) return;
  if (res.status === 429) {
    const bodyText = await res.text().catch(() => '');
    if (host.isDefaultRelay() && isPlatformDailyLimit429(res.status, bodyText)) {
      // Platform daily limit — backing off won't help until 00:00 UTC.
      host.error = QUOTA_ERROR;
      host.emitStatus(true);
      return;
    }
    host.error = 'Relay rate-limited (429) — backing off.';
    host.startHostPublishCooldown(res, epoch);
    host.emitStatus(true);
    return;
  }
  if (!res.ok) {
    throw new Error(
      `Publish failed: HTTP ${res.status}${await readResponseError(res)}`,
    );
  }
  if (packet) {
    host.relayVersion = packet.relay_version ?? null;
    host.minPluginVersion = packet.min_plugin_version ?? null;
    // The response packet carries the relay-owned Up-Next Queue (v1.4).
    host.hostPacket = packet;
    // v2.3: the host queue emptied — clear the active playlist badge so
    // listeners never see a stale playlist link.
    if ((packet.queue?.length ?? 0) === 0) {
      host.activePlaylistTitle = '';
      host.activePlaylistUrl = '';
    }
    // v2.3: the response packet carries the relay-owned queue; refresh the
    // saved snapshot when it changed (deduped by signature).
    host.maybeSnapshotHostQueue();
  }
  host.hasPublished = true;
  host.connected = true;
  host.error = null;
  host.emitStatus();

  if (epoch !== host.epoch || !host.claimed) return;
  await host.checkinExternalDirectory(status, snapshot, packet, epoch);
}

/** Enforces a host-wide publish cooldown after a relay 429. */
export function startHostPublishCooldown(host: HostPublishHost, res: Response, epoch: number): void {
  const waitMs = retryAfterMs(res);
  host.hostPublishBlockedUntil = Date.now() + waitMs;
  if (host.hostCooldownTimer) clearTimeout(host.hostCooldownTimer);
  host.hostCooldownTimer = setTimeout(() => {
    host.hostCooldownTimer = null;
    host.hostPublishBlockedUntil = 0;
    if (epoch !== host.epoch || !host.running || !host.claimed) return;
    // One trailing publish so only the newest state is sent. Fetch a fresh
    // snapshot rather than reusing a possibly stale cached one, and skip
    // the publish entirely when no fresh snapshot is available.
    (async () => {
      const fresh = await host.requestSnapshot(SNAPSHOT_TIMEOUT_MS);
      if (epoch !== host.epoch || !host.running || !host.claimed) return;
      if (fresh !== null) host.enqueueHostPublish('state', fresh);
    })().catch(() => {});
  }, waitMs);
}
