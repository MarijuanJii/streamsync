/**
 * StreamSync sync engine — host-directory module (extracted from backend.ts).
 *
 * Pure functions over the structural host interface; owns no engine state.
 */

import { QUOTA_ERROR, fetchBestEffort, fetchWithTimeout } from './relay-client';
import { isPlatformDailyLimit429, isValidDirectoryTag, type RoomStatePacket, type RoomStatus } from './protocol';
import { DEFAULT_RELAY_ORIGIN, type PlayerSnapshot, type StreamSyncConfig } from './types';

/** Structural view of the SyncEngine members this module drives. */
export interface HostDirectoryHost {
  config: StreamSyncConfig;
  controllers: Set<AbortController>;
  epoch: number;
  room: string;
  relayOrigin: string;
  directoryOrigin: string;
  error: string | null;
  directoryKeyPromise: Promise<string> | null;
  directoryListed: boolean;
  emitStatus(force?: boolean): void;
}

export async function checkinExternalDirectory(host: HostDirectoryHost, status: RoomStatus, snapshot: PlayerSnapshot, packet: RoomStatePacket | null, epoch: number): Promise<void> {
  if (
    !host.directoryOrigin ||
    host.directoryOrigin === host.relayOrigin ||
    !host.directoryKeyPromise ||
    !host.config.masterSecret
  ) {
    return;
  }
  const shouldList =
    host.config.listed &&
    status !== 'idle' &&
    isValidDirectoryTag(host.config.tag);
  if (!shouldList && !host.directoryListed) return;
  if (epoch !== host.epoch) return;

  try {
    const directoryKey = await host.directoryKeyPromise;
    if (epoch !== host.epoch) return;
    const nowPlaying = [snapshot.artist, snapshot.title]
      .filter(
        (part): part is string =>
          typeof part === 'string' && part.trim().length > 0,
      )
      .join(' - ');
    const res = await fetchWithTimeout(
      `${host.directoryOrigin}/directory/checkin`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': `Bearer ${directoryKey}`,
        },
        body: JSON.stringify({
          room: host.room,
          tag: host.config.tag,
          relay_url: host.relayOrigin,
          started_at: packet?.started_at ?? Date.now(),
          status: shouldList ? status : 'idle',
          now_playing: nowPlaying,
        }),
      },
      10_000,
      host.controllers,
    );
    // Read the body once: it doubles as the platform-quota check and is
    // drained so fetchWithTimeout releases its controller instead of
    // retaining it until engine stop.
    const bodyText = await res.text().catch(() => '');
    if (epoch !== host.epoch) return;
    if (res.ok) {
      host.directoryListed = shouldList;
    } else if (
      host.directoryOrigin === DEFAULT_RELAY_ORIGIN &&
      isPlatformDailyLimit429(res.status, bodyText)
    ) {
      host.error = QUOTA_ERROR;
      host.emitStatus();
    }
  } catch {
    // External directory check-in is best-effort.
  }
}

export async function publishHostIdleBestEffort(host: HostDirectoryHost, relayKey: string, snapshot: PlayerSnapshot | null): Promise<void> {
  // Runs during stop() after engine controllers are cleared, so these use
  // fetchBestEffort with their own independent timeouts.
  try {
    await fetchBestEffort(
      `${host.relayOrigin}/rooms/${host.room}/state`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': `Bearer ${relayKey}`,
        },
        body: JSON.stringify({
          status: 'idle',
          video_id: snapshot?.videoId ?? null,
          artist: snapshot?.artist ?? null,
          title: snapshot?.title ?? null,
          duration_s: snapshot?.duration ?? null,
          pos: snapshot?.currentTime ?? 0,
          is_playing: false,
          listed: false,
        }),
      },
      8_000,
    );
  } catch {
    // Best-effort graceful host shutdown.
  }
  if (
    host.directoryOrigin &&
    host.directoryOrigin !== host.relayOrigin &&
    host.directoryKeyPromise
  ) {
    try {
      const directoryKey = await host.directoryKeyPromise;
      await fetchBestEffort(
        `${host.directoryOrigin}/directory/checkin`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'authorization': `Bearer ${directoryKey}`,
          },
          body: JSON.stringify({
            room: host.room,
            tag: host.config.tag,
            relay_url: host.relayOrigin,
            status: 'idle',
          }),
        },
        8_000,
      );
    } catch {
      // Best-effort directory delist.
    }
  }
}
