/**
 * StreamSync engine shared tunables + small pure helpers (extracted from backend.ts).
 *
 * Leaf module: imports nothing from the engine; safe for any module to use.
 */

import { formatResponseError } from './relay-client';
import { validateRelayOrigin } from './protocol';

export const DRIFT_IGNORE_S = 0.75;

export const DRIFT_HARD_SEEK_S = 3.5;

export const DRIFT_SYNCED_S = 0.25;

export const NUDGE_CAP_MS = 10_000;

export const HOST_KEEPALIVE_MS = 45_000;

export const POLL_INTERVAL_MS = 3_000;

export const POLL_PING_INTERVAL_MS = 30_000;

export const CLOCK_PING_INTERVAL_MS = 5 * 60 * 1_000;

export const WS_RETRY_MS = 15_000;

export const REMOTE_GUARD_MS = 300;

export const REMOTE_ACK_TIMEOUT_MS = 1_500;

export const SNAPSHOT_TIMEOUT_MS = 700;

/** Host keeps at most this many pending listener suggestions (oldest dropped). */
export const MAX_PENDING_SUGGESTIONS = 10;

/** Overall deadline for suggestTrack's optional oembed/watch metadata lookup. */
export const SUGGEST_META_TIMEOUT_MS = 6_000;

/** v2.3: session history — max remembered tracks (newest first) + per-video debounce. */
export const SESSION_HISTORY_CAP = 100;

export const SESSION_TRACK_DEBOUNCE_MS = 4_000;

/** How long idle publishes stay suppressed around bulk queue operations (imports,
 * restore, clear). The relay wipes room_queue on any idle publish, so an idle
 * broadcast mid-import would destroy the queue we are building. */
export const QUEUE_IMPORT_BUSY_MS = 30_000;

/** Auto-play lock after an import starts playback: ignore further auto-advance
 * triggers until the first track has actually begun playing. */
export const AUTOPLAY_LOCK_MS = 10_000;

/** Per-line YouTube search deadline used by the bulk tracklist importer. */
export const IMPORT_SEARCH_TIMEOUT_MS = 6_000;

/** Maximum lines accepted per bulk tracklist import call (matches relay cap). */
export const BULK_IMPORT_MAX_LINES = 25;

/** v2.3: playlist URL import — max tracks pulled from one playlist page and
 * the fetch deadline for the playlist HTML scrape. */
export const PLAYLIST_IMPORT_MAX = 100;

export const PLAYLIST_FETCH_TIMEOUT_MS = 15_000;

/** Local reaction send cooldown (the relay enforces its own 1.5s limit). */
export const REACTION_MIN_INTERVAL_MS = 1_500;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Clamps a finite number into the [0, 1] player-volume range. */
export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(1, Math.max(0, value));
}

function isLocalDevOrigin(raw: string): boolean {
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i.test(raw.trim());
}

export function normalizeOrigin(raw: string): string | null {
  return validateRelayOrigin(raw, isLocalDevOrigin(raw));
}

export async function readResponseError(res: Response): Promise<string> {
  try {
    return formatResponseError(await res.text());
  } catch {
    return '';
  }
}
