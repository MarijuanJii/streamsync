/**
 * StreamSync sync engine — session-state module (extracted from backend.ts).
 *
 * Pure functions over the structural host interface; owns no engine state.
 */

import { isValidVideoId, type PublishReason } from './protocol';
import { IPC, type PlayerSnapshot, type SessionTrackEntry, type StreamSyncConfig, type StreamSyncMode } from './types';
import { SESSION_HISTORY_CAP, SESSION_TRACK_DEBOUNCE_MS, isFiniteNumber, clamp01 } from './engine-shared';
import { type BackendContext } from '@/types/contexts';

/** Structural view of the SyncEngine members this module drives. */
export interface SessionStateHost {
  ctx: BackendContext<StreamSyncConfig>;
  config: StreamSyncConfig;
  epoch: number;
  running: boolean;
  mode: StreamSyncMode;
  snapshot: PlayerSnapshot | null;
  claimed: boolean;
  activePlaylistTitle: string;
  activePlaylistUrl: string;
  sessionHistory: SessionTrackEntry[];
  pendingSessionTrack: { videoId: string; title: string | null; artist: string | null; since: number } | null;
  ducking: boolean;
  hostBaseVolume: number;
  lastReportedVolume: number | null;
  hostVolumeTimer: ReturnType<typeof setTimeout> | null;
  lastLoadVideoId: string | null;
  lastLoadAt: number;
  emitStatus(force?: boolean): void;
  enqueueHostPublish(reason: PublishReason, overrideSnapshot?: PlayerSnapshot): void;
  maybeSnapshotHostQueue(): void;
  recordSessionTrack(entry: {
    videoId: string;
    title: string | null;
    artist: string | null;
  }): void;
  scheduleHostVolumePublish(): void;
}

export function acceptSnapshot(host: SessionStateHost, snapshot: PlayerSnapshot): void {
  host.snapshot = snapshot;
  if (snapshot.videoId && snapshot.videoId === host.lastLoadVideoId) {
    host.lastLoadVideoId = null;
  }
  // v2.3: record host playback in the session history while a track is
  // loaded and playing (recordSessionTrack dedupes/debounces repeats).
  if (host.mode === 'host' && snapshot.videoId && !snapshot.paused) {
    host.recordSessionTrack({
      videoId: snapshot.videoId,
      title: snapshot.title,
      artist: snapshot.artist,
    });
  }
  // v1.5: track player volume so hosts can publish host_volume. While
  // ducking, the renderer reports the already-scaled volume, so only the
  // unducked value updates the base.
  if (!isFiniteNumber(snapshot.volume)) return;
  const volume = clamp01(snapshot.volume);
  const changed = host.lastReportedVolume !== null && host.lastReportedVolume !== volume;
  host.lastReportedVolume = volume;
  if (!host.ducking) host.hostBaseVolume = volume;
  if (
    changed &&
    host.mode === 'host' &&
    host.claimed &&
    host.config.syncHostVolume
  ) {
    host.scheduleHostVolumePublish();
  }
}

/**
 * v2.3: record a track in the session history (newest first). A track must
 * stay the active video_id for SESSION_TRACK_DEBOUNCE_MS before it counts
 * (pending + since debounce), consecutive repeats of the head are skipped,
 * and late-arriving metadata backfills the pending/head entry. The list is
 * capped at SESSION_HISTORY_CAP (oldest dropped). Mirrors web/app.js.
 */
export function recordSessionTrack(host: SessionStateHost, entry: {
  videoId: string;
  title: string | null;
  artist: string | null;
}): void {
  const id = typeof entry.videoId === 'string' ? entry.videoId : '';
  if (!id || !isValidVideoId(id)) {
    host.pendingSessionTrack = null; // host idle / no track — drop any pending entry
    return;
  }
  const head = host.sessionHistory[0];
  if (head && head.videoId === id) {
    // Backfill metadata if the first sighting of this track lacked it.
    if (!head.title && entry.title) head.title = entry.title;
    if (!head.artist && entry.artist) head.artist = entry.artist;
    host.pendingSessionTrack = null;
    return;
  }
  const pending = host.pendingSessionTrack;
  if (!pending || pending.videoId !== id) {
    // First sighting of a new track — start (or restart) the debounce window.
    host.pendingSessionTrack = {
      videoId: id,
      title: entry.title ?? null,
      artist: entry.artist ?? null,
      since: Date.now(),
    };
    return;
  }
  // Backfill metadata while waiting out the debounce window.
  if (!pending.title && entry.title) pending.title = entry.title;
  if (!pending.artist && entry.artist) pending.artist = entry.artist;
  if (Date.now() - pending.since < SESSION_TRACK_DEBOUNCE_MS) return;
  host.pendingSessionTrack = null;
  host.sessionHistory.unshift({
    videoId: id,
    title: pending.title,
    artist: pending.artist,
    at: Date.now(),
  });
  if (host.sessionHistory.length > SESSION_HISTORY_CAP) {
    host.sessionHistory.length = SESSION_HISTORY_CAP;
  }
  host.emitStatus();
}

/** v2.3: wipe the local session track history (panel "Clear" action). */
export function clearSessionHistory(host: SessionStateHost): void {
  host.sessionHistory = [];
  host.pendingSessionTrack = null;
  host.emitStatus(true);
}

/** Debounced host_volume publish: fires 300ms after the last volume change. */
export function scheduleHostVolumePublish(host: SessionStateHost): void {
  if (host.hostVolumeTimer) clearTimeout(host.hostVolumeTimer);
  const epoch = host.epoch;
  host.hostVolumeTimer = setTimeout(() => {
    host.hostVolumeTimer = null;
    if (epoch !== host.epoch || !host.running || !host.claimed) return;
    host.enqueueHostPublish('state');
  }, 300);
}

/** Effective host_volume published to the relay (duck-scaled, clamped). */
export function effectiveHostVolume(host: SessionStateHost): number {
  const base = clamp01(host.hostBaseVolume);
  return clamp01(host.ducking ? base * host.config.duckLevel : base);
}

/**
 * v1.5: toggles audio ducking (host only). The renderer fades the local
 * player volume by duckLevel; an immediate state publish notifies listeners.
 */
export function toggleDuck(host: SessionStateHost): { ok: boolean; error?: string; ducking?: boolean } {
  if (!host.running || host.mode !== 'host') {
    return { ok: false, error: 'Duck Audio is only available while hosting.' };
  }
  host.ducking = !host.ducking;
  try {
    host.ctx.ipc.send(IPC.duckApplied, {
      ducking: host.ducking,
      duckLevel: host.config.duckLevel,
    });
  } catch {
    // Renderer may be gone during shutdown.
  }
  if (host.claimed) {
    // Immediate publish so listeners see the duck change without waiting
    // for the next keepalive or event-driven update.
    host.enqueueHostPublish('state');
  }
  host.emitStatus(true);
  return { ok: true, ducking: host.ducking };
}

export function beginLoadAttempt(host: SessionStateHost, videoId: string): boolean {
  const now = Date.now();
  if (host.lastLoadVideoId === videoId && now - host.lastLoadAt < 5_000) {
    return false;
  }
  host.lastLoadVideoId = videoId;
  host.lastLoadAt = now;
  return true;
}

/** v2.3: set the active playlist badge published with the host state. */
export function setActivePlaylist(host: SessionStateHost, title: string, url: string): void {
  host.activePlaylistTitle = title.trim().slice(0, 120);
  host.activePlaylistUrl = url.trim().slice(0, 256);
  // v2.3: the playlist badge is part of the saved snapshot — refresh it.
  host.maybeSnapshotHostQueue();
}
