/**
 * StreamSync packet/snapshot parsers (extracted from backend.ts).
 *
 * Leaf module: pure parsing of renderer/relay/directory payloads.
 */

import { QUOTA_ERROR, errorMessage, fetchWithTimeout, formatResponseError, isRecord } from './relay-client';
import { isPlatformDailyLimit429, isValidDirectoryTag, validRoomId, validateRelayOrigin, type DirectoryEntry, type DirectoryPayload, type RoomStatePacket, type RoomStatus } from './protocol';
import { DEFAULT_RELAY_ORIGIN, normalizeDirectoryTag, type DirectoryFetchResult, type PlayerEvent, type PlayerEventType, type PlayerSnapshot } from './types';
import { isFiniteNumber, clamp01, normalizeOrigin } from './engine-shared';

/** Formats an already-read error body into a short ` (detail)` suffix. */
export function sanitizeSnapshot(raw: unknown): PlayerSnapshot | null {
  if (!isRecord(raw)) return null;
  const videoId =
    typeof raw.videoId === 'string' && raw.videoId.length > 0
      ? raw.videoId
      : null;
  const title =
    typeof raw.title === 'string' && raw.title.length > 0 ? raw.title : null;
  const artist =
    typeof raw.artist === 'string' && raw.artist.length > 0 ? raw.artist : null;
  const duration =
    isFiniteNumber(raw.duration) && raw.duration > 0 ? raw.duration : null;
  const currentTime = isFiniteNumber(raw.currentTime)
    ? Math.max(0, raw.currentTime)
    : 0;
  const playbackRate =
    isFiniteNumber(raw.playbackRate) && raw.playbackRate > 0
      ? raw.playbackRate
      : 1;
  const at = isFiniteNumber(raw.at) ? raw.at : Date.now();
  const snapshot: PlayerSnapshot = {
    videoId,
    title,
    artist,
    duration,
    currentTime,
    paused: raw.paused !== false,
    playbackRate,
    isAd: raw.isAd === true,
    at,
  };
  if (typeof raw.reason === 'string') snapshot.reason = raw.reason;
  // v1.5: optional player volume (0..1) so hosts can publish host_volume.
  if (isFiniteNumber(raw.volume)) snapshot.volume = clamp01(raw.volume);
  // v2.3: renderer sets `ended` when the video reached its end (radio-advance
  // detection or a remote 'load' targeting the same video). Auto-play uses it.
  if (raw.ended === true) snapshot.ended = true;
  return snapshot;
}

export const PLAYER_EVENT_TYPES: ReadonlySet<string> = new Set([
  'play',
  'pause',
  'seek',
  'rate',
  'track_change',
  'state',
]);

export function parsePlayerEvent(raw: unknown): PlayerEvent | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.type !== 'string' || !PLAYER_EVENT_TYPES.has(raw.type)) {
    return null;
  }
  const snapshot = sanitizeSnapshot(raw.snapshot);
  if (!snapshot) return null;
  return { type: raw.type as PlayerEventType, snapshot };
}

export function parseRoomPacket(raw: unknown): RoomStatePacket | null {
  if (!isRecord(raw)) return null;
  if (raw.v !== 1 || !isFiniteNumber(raw.seq)) return null;
  if (typeof raw.room !== 'string' || !isFiniteNumber(raw.server_stamp)) {
    return null;
  }
  if (typeof raw.status !== 'string') return null;
  const packet = raw as unknown as RoomStatePacket;
  if (!isFiniteNumber(packet.pos)) packet.pos = 0;
  if (typeof packet.is_playing !== 'boolean') {
    packet.is_playing = packet.status === 'live';
  }
  return packet;
}

export function parseDirectoryPayload(raw: unknown): DirectoryPayload | null {
  if (!isRecord(raw) || raw.v !== 1 || !Array.isArray(raw.rooms)) return null;
  const rooms: DirectoryEntry[] = [];
  for (const item of raw.rooms) {
    if (!isRecord(item)) continue;
    const room = validRoomId(item.room);
    if (!room) continue;
    // Migrate legacy slugs ("study" -> "lofi", "hip-hop" -> "hiphop") so
    // directory entries saved before the tag expansion still list.
    const tag =
      typeof item.tag === 'string' ? normalizeDirectoryTag(item.tag) : item.tag;
    if (!isValidDirectoryTag(tag)) continue;
    if (typeof item.relay_url !== 'string') continue;
    // Directory entries are remote input: validate strictly (no dev loopback).
    const relayUrl = validateRelayOrigin(item.relay_url);
    if (!relayUrl) continue;
    if (!isFiniteNumber(item.started_at)) continue;
    const status: RoomStatus =
      item.status === 'ad_break' || item.status === 'idle'
        ? item.status
        : 'live';
    const entry: DirectoryEntry = {
      room,
      tag,
      verified: item.verified === true,
      started_at: item.started_at,
      status,
      now_playing: typeof item.now_playing === 'string' ? item.now_playing : '',
      relay_url: relayUrl,
    };
    if (isFiniteNumber(item.listeners)) {
      entry.listeners = Math.max(0, Math.floor(item.listeners));
    }
    rooms.push(entry);
  }
  return {
    v: 1,
    updated_at: isFiniteNumber(raw.updated_at) ? raw.updated_at : Date.now(),
    rooms,
  };
}

export async function fetchDirectoryFromOrigin(
  rawOrigin: unknown,
): Promise<DirectoryFetchResult> {
  const raw = typeof rawOrigin === 'string' ? rawOrigin.trim() : '';
  const origin = normalizeOrigin(raw);
  if (!origin) {
    return {
      ok: false,
      error:
        'Set a relay or directory origin (bare https:// host; http loopback only for dev).',
    };
  }
  const controllers = new Set<AbortController>();
  try {
    const res = await fetchWithTimeout(
      `${origin}/directory.json`,
      { headers: { accept: 'application/json' } },
      8_000,
      controllers,
    );
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      if (origin === DEFAULT_RELAY_ORIGIN && isPlatformDailyLimit429(res.status, bodyText)) {
        return { ok: false, origin, error: QUOTA_ERROR };
      }
      return {
        ok: false,
        origin,
        error: `Directory request failed: HTTP ${res.status}${formatResponseError(bodyText)}`,
      };
    }
    const payload = parseDirectoryPayload(await res.json());
    if (!payload) {
      return {
        ok: false,
        origin,
        error: 'Directory response was not a valid v1 payload.',
      };
    }
    return { ok: true, origin, payload };
  } catch (err) {
    return {
      ok: false,
      origin,
      error: `Directory request failed: ${errorMessage(err)}`,
    };
  }
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------
