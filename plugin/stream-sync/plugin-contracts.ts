import type { StreamSyncMode } from './plugin-config';
import type { DirectoryTag } from './protocol';

/** `{ type, snapshot }` rendered on the main <video> element. */
export interface PlayerSnapshot {
  videoId: string | null;
  title: string | null;
  artist: string | null;
  duration: number | null;
  currentTime: number;
  paused: boolean;
  playbackRate: number;
  isAd: boolean;
  at: number;
  /** v1.5: local player volume in [0, 1]; used for host volume publishing. */
  volume?: number;
  /** v2.3: true right after the video fired `ended` (autoplay queue advance). */
  ended?: boolean;
  /** Optional reason supplied by the renderer for diagnostics. */
  reason?: string;
}

export type PlayerEventType =
  | 'play'
  | 'pause'
  | 'seek'
  | 'rate'
  | 'track_change'
  | 'state';

export interface PlayerEvent {
  type: PlayerEventType;
  snapshot: PlayerSnapshot;
}

/** Actions the main-process engine asks the renderer to apply. */
export type RemoteAction =
  | { type: 'load'; videoId: string; startSeconds: number }
  | { type: 'seek'; seconds: number }
  | { type: 'rate'; rate: number }
  | { type: 'play' }
  | { type: 'pause' };

export interface ApplyRemotePayload {
  requestId: string;
  actions: RemoteAction[];
}

export interface DirectoryFetchResult {
  ok: boolean;
  origin?: string;
  payload?: import('./protocol').DirectoryPayload;
  error?: string;
}

/** IPC channel names shared by backend, renderer and menu. */
export const IPC = {
  status: 'stream-sync:status',
  getStatus: 'stream-sync:get-status',
  getDebugInfo: 'stream-sync:get-debug-info',
  fetchDirectory: 'stream-sync:fetch-directory',
  requestSnapshot: 'stream-sync:request-snapshot',
  snapshotResponse: 'stream-sync:snapshot-response',
  playerEvent: 'stream-sync:player-event',
  applyRemote: 'stream-sync:apply-remote',
  remoteApplied: 'stream-sync:remote-applied',
  openPanel: 'stream-sync:open-panel',
  snapToHost: 'stream-sync:snap-to-host',
  suggestTrack: 'stream-sync:suggest-track',
  resolveSuggestion: 'stream-sync:resolve-suggestion',
  sendReaction: 'stream-sync:send-reaction',
  reaction: 'stream-sync:reaction',
  queueVote: 'stream-sync:queue-vote',
  queueRemove: 'stream-sync:queue-remove',
  queuePlay: 'stream-sync:queue-play',
  /** v2.0: host bulk-imports a pasted tracklist into the Up-Next Queue. */
  queueImportBulk: 'stream-sync:queue-import-bulk',
  /** v2.3: host imports a YouTube/YTM playlist URL into the Up-Next Queue. */
  playlistImport: 'stream-sync:playlist-import',
  /** v2.3: host clears the entire Up-Next Queue (and its saved snapshot). */
  clearQueue: 'stream-sync:clear-queue',
  /** v2.3: wipe the local session track history. */
  sessionHistoryClear: 'stream-sync:session-history-clear',
  /** v1.5: host toggles Duck Audio (fade local volume + publish state). */
  toggleDuck: 'stream-sync:toggle-duck',
  /** v1.5: renderer reports the applied ducked/volume change back to engine. */
  duckApplied: 'stream-sync:duck-applied',
} as const;

/** A listener's track suggestion, held transiently for host review. */
export interface TrackSuggestion {
  id: string;
  videoId: string;
  title: string | null;
  /** Listener display name relayed by the sender (relay falls back to "Listener"). */
  sender: string;
  /** Wall-clock ms (Date.now()) when the relay forwarded it. */
  receivedAt: number;
}

/** Structured summary of the latest room state, for the panel's Now Playing card. */
export interface NowPlayingInfo {
  videoId: string | null;
  title: string | null;
  artist: string | null;
  /** Host playback position in seconds, captured at `updatedAt`. */
  pos: number;
  duration: number | null;
  paused: boolean;
  /** Wall-clock ms (Date.now()) when this summary was captured. */
  updatedAt: number;
}

export interface SessionTrackEntry {
  videoId: string;
  title: string | null;
  artist: string | null;
  /** Wall-clock ms (Date.now()) when the track was recorded. */
  at: number;
}

export interface EngineStatus {
  pluginVersion: string;
  running: boolean;
  mode: StreamSyncMode;
  room: string;
  relay: string;
  directoryRelay: string;
  streamMode: boolean;
  listed: boolean;
  tag: DirectoryTag;
  /** Host: whether suggestions are enabled. Listener: whether the host allows them. */
  allowSuggestions: boolean;
  /** Host: whether the Up-Next Queue is enabled. Listener: whether the host allows it. */
  allowQueue: boolean;
  /** v2.1: whether Web/OBS clients may send spicy-tier reactions (host opt-in). */
  allowSpicyEmotes: boolean;
  /** v1.7: host cap on queued track length in seconds (0 = no limit). */
  maxQueueDurationS: number;
  /** Live Up-Next Queue from the room state (both modes; newest packet wins). */
  queue: import('./protocol').QueueItem[];
  /** Pending listener suggestions (host mode only, newest last, capped at 10). */
  suggestions: TrackSuggestion[];
  connected: boolean;
  transport: 'none' | 'ws' | 'poll';
  clockSynced: boolean;
  clockOffsetMs: number;
  rttMs: number | null;
  driftS: number | null;
  /** Current local player playback rate, from the latest renderer snapshot. */
  playbackRate: number | null;
  /** v1.5 host state: Duck Audio active (local volume faded + published). */
  ducking: boolean;
  /** v1.5: latest known `host_volume` from the room state (listener side). */
  hostVolume: number | null;
  manualPause: boolean;
  applyingRemote: boolean;
  lastSeq: number;
  lastPacketAt: number | null;
  listeners: number | null;
  /** Latest remote room state (or local mirror while hosting); null when unknown. */
  nowPlaying: NowPlayingInfo | null;
  relayVersion: string | null;
  minPluginVersion: string | null;
  error: string | null;
  inviteLink: string;
  /** v1.8: optional Discord invite link published with the room state (host side). */
  discordUrl: string;
  /** v2.3: active playlist badge title ("", none). Host: own state; listener: last relay packet. */
  playlistTitle: string;
  /** v2.3: active playlist URL ("", none). Same split as playlistTitle. */
  playlistUrl: string;
  /** v2.3: tracks played this session, newest first (host snapshot + listener packets). */
  sessionHistory: SessionTrackEntry[];
}
