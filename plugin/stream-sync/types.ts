/**
 * StreamSync plugin-local types and small pure helpers.
 * No sync decisions live here; the engine is in backend.ts.
 */

import {
  DIRECTORY_TAGS,
  isValidDirectoryTag,
  normalizeRoomId,
  validRoomId,
  validateRelayOrigin,
  type DirectoryTag,
  type PublishReason,
} from './protocol';

import type { PluginConfig } from '@/types/plugins';

export const PLUGIN_VERSION = '1.0.0';

/** Stream Mode plays the listener 2.5s behind the host stream. */
export const STREAM_MODE_OFFSET_S = -2.5;

/**
 * Default community relay origin (Cloudflare Worker). Used for new installs,
 * as the fallback when a saved config has no relay yet, and by invite links.
 */
export const DEFAULT_RELAY_ORIGIN =
  'https://streamsync-relay.streamsync-app.workers.dev';

/** WebSocket.readyState value for an open socket (shared by engine + queue). */
export const WS_OPEN = 1;

export type StreamSyncMode = 'off' | 'host' | 'listener';

/** One persisted host queue track (v2.3 parity with the extension). */
export interface SavedHostQueueTrack {
  videoId: string;
  title: string | null;
  artist: string | null;
  durationS: number | null;
}

/**
 * A host's queue as it was when hosting stopped, keyed per room in the plugin
 * config so Host → Off → Host toggles restore the queue (extension v2.2+).
 */
export interface SavedHostQueue {
  tracks: SavedHostQueueTrack[];
  playlistTitle: string;
  playlistUrl: string;
  updatedAt: number;
}

export interface StreamSyncConfig extends PluginConfig {
  /** Execution mode. `off` keeps the plugin loaded but makes no network calls. */
  mode: StreamSyncMode;
  room: string;
  /** Bare relay origin, e.g. https://relay.example.com */
  relay: string;
  saveRelay: boolean;
  /**
   * Optional central/community directory origin. When set and different from
   * `relay`, host listings are also checked in there with `directory_key`.
   */
  directoryRelay: string;
  /** Local-only host secret. Derived keys are sent, never this value. */
  masterSecret: string;
  streamMode: boolean;
  /** Publish as a public/verified room on the configured relay. */
  listed: boolean;
  tag: DirectoryTag;
  /** Host opt-in: let listeners suggest tracks for this room. */
  allowSuggestions: boolean;
  /** Host opt-in: enable the collaborative Up-Next Queue with listener voting. */
  allowQueue: boolean;
  /** v2.1 host opt-in: let Web/OBS clients send spicy-tier reactions (🍆🍑💦). */
  allowSpicyEmotes: boolean;
  /** v1.7 host setting: cap queued track length in seconds (0 = no limit). */
  maxQueueDurationS: number;
  /** Host opt-in: auto-play the top queued track when the current one ends. */
  autoPlayQueue: boolean;
  /** Optional listener display name sent with track suggestions (max 24 chars). */
  displayName: string;
  /** v1.5 host opt-in: publish local player volume as `host_volume`. */
  syncHostVolume: boolean;
  /** Volume multiplier applied while ducking (0.1 / 0.2 / 0.3). */
  duckLevel: number;
  /** Accelerator for the Duck Audio toggle, e.g. "CommandOrControl+Shift+D". */
  duckShortcut: string;
  /** Host opt-in: register `duckShortcut` as an Electron global shortcut. */
  globalDuckShortcut: boolean;
  /** Listener opt-in: follow the host's `host_volume` / ducking state. */
  followHostVolume: boolean;
  /** v1.6 host setting: optional live stream URL (Twitch/YouTube Live/Kick). */
  streamUrl: string;
  /** v1.8 host setting: optional Discord invite link for the room's community. */
  discordUrl: string;
  /** v2.0 host setting: optional room accent color as `#rrggbb` hex (empty = default theme). */
  accentColor: string;
  /** v2.2 host setting: optional Discord webhook URL for Now Playing embeds (empty = disabled). */
  discordWebhookUrl: string;
  /**
   * v2.3: when false, the StreamSync panel starts collapsed at launch instead
   * of opening automatically (menu clicks still open it anytime).
   */
  openPanelOnStartup: boolean;
  /**
   * v2.3: per-room saved host queues, persisted so Host → Off → Host toggles
   * restore the queue (extension parity). Optional for backward compat with
   * configs saved before this field existed.
   */
  savedHostQueues?: Record<string, SavedHostQueue>;
}

export const defaultConfig: StreamSyncConfig = {
  enabled: false,
  mode: 'off',
  room: '',
  relay: DEFAULT_RELAY_ORIGIN,
  directoryRelay: DEFAULT_RELAY_ORIGIN,
  masterSecret: '',
  streamMode: false,
  listed: false,
  tag: 'variety',
  allowSuggestions: false,
  allowQueue: false,
  allowSpicyEmotes: false,
  maxQueueDurationS: 0,
  autoPlayQueue: false,
  displayName: '',
  syncHostVolume: false,
  duckLevel: 0.2,
  duckShortcut: 'CommandOrControl+Shift+D',
  globalDuckShortcut: false,
  followHostVolume: false,
  streamUrl: '',
  discordUrl: '',
  accentColor: '',
  discordWebhookUrl: '',
  openPanelOnStartup: true,
  saveRelay: false,
};

/** Allowed Duck Audio volume multipliers (v1.5). */
export const DUCK_LEVELS = [0.1, 0.2, 0.3] as const;

/** Allowed queue length caps in seconds (v1.7); 0 = no limit. */
export const MAX_QUEUE_DURATIONS = [0, 300, 480, 720] as const;

/** Normalize a stored queue cap to one of the allowed values. */
export function normalizeMaxQueueDuration(value: unknown): number {
  return typeof value === 'number' && (MAX_QUEUE_DURATIONS as readonly number[]).includes(value)
    ? value
    : defaultConfig.maxQueueDurationS;
}

/** Normalize a stored duck level to one of the allowed values. */
export function normalizeDuckLevel(value: unknown): number {
  return typeof value === 'number' && (DUCK_LEVELS as readonly number[]).includes(value)
    ? value
    : defaultConfig.duckLevel;
}

/** Normalize a stored shortcut accelerator; falls back to the default. */
export function normalizeDuckShortcut(value: unknown): string {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : defaultConfig.duckShortcut;
}

export function normalizeConfig(
  input: Partial<StreamSyncConfig> | null | undefined,
): StreamSyncConfig {
  const raw = input ?? {};
  const mode: StreamSyncMode =
    raw.mode === 'host' || raw.mode === 'listener' || raw.mode === 'off'
      ? raw.mode
      : defaultConfig.mode;
  // Migrate legacy slugs saved before the tag expansion ("study" -> "lofi",
  // "hip-hop" -> "hiphop") instead of resetting them to the default.
  const migratedTag =
    typeof raw.tag === 'string' ? normalizeDirectoryTag(raw.tag) : raw.tag;
  const tag: DirectoryTag = isValidDirectoryTag(migratedTag)
    ? migratedTag
    : defaultConfig.tag;
  return {
    enabled:
      typeof raw.enabled === 'boolean' ? raw.enabled : defaultConfig.enabled,
    mode,
    room: normalizeRoomId(raw.room),
    // Migrate configs saved before the community default existed: an empty or
    // missing relay falls back to DEFAULT_RELAY_ORIGIN. An empty directoryRelay
    // keeps its meaning ("follow the relay") and is not migrated.
    relay:
      typeof raw.relay === 'string' && raw.relay.trim().length > 0
        ? raw.relay.trim()
        : defaultConfig.relay,
    directoryRelay:
      typeof raw.directoryRelay === 'string' ? raw.directoryRelay.trim() : '',
    saveRelay: raw.saveRelay === true,
    masterSecret:
      typeof raw.masterSecret === 'string' ? raw.masterSecret.trim() : '',
    streamMode: raw.streamMode === true,
    listed: raw.listed === true,
    tag,
    allowSuggestions: raw.allowSuggestions === true,
    allowQueue: raw.allowQueue === true,
    allowSpicyEmotes: raw.allowSpicyEmotes === true,
    maxQueueDurationS: normalizeMaxQueueDuration(raw.maxQueueDurationS),
    autoPlayQueue: raw.autoPlayQueue === true,
    // v2.3: wire sender cap is 32 chars (relay + extension normalizeSetting).
    displayName:
      typeof raw.displayName === 'string'
        ? raw.displayName.trim().slice(0, 32)
        : '',
    syncHostVolume: raw.syncHostVolume === true,
    duckLevel: normalizeDuckLevel(raw.duckLevel),
    duckShortcut: normalizeDuckShortcut(raw.duckShortcut),
    globalDuckShortcut: raw.globalDuckShortcut === true,
    followHostVolume: raw.followHostVolume === true,
    streamUrl:
      typeof raw.streamUrl === 'string' ? raw.streamUrl.trim().slice(0, 256) : '',
    discordUrl:
      typeof raw.discordUrl === 'string'
        ? raw.discordUrl.trim().slice(0, 120)
        : '',
    accentColor:
      typeof raw.accentColor === 'string'
        ? raw.accentColor.trim().slice(0, 7)
        : '',
    discordWebhookUrl:
      typeof raw.discordWebhookUrl === 'string'
        ? raw.discordWebhookUrl.trim().slice(0, 256)
        : '',
    // Defaults to true for configs saved before this field existed.
    openPanelOnStartup: raw.openPanelOnStartup !== false,
    savedHostQueues: normalizeSavedHostQueues(raw.savedHostQueues),
  };
}

/** Cap for a persisted per-room host queue. */
const SAVED_QUEUE_MAX_ITEMS = 25;

/** Validate/trim a persisted saved-host-queue map; drops malformed entries. */
function normalizeSavedHostQueues(
  input: unknown,
): Record<string, SavedHostQueue> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const out: Record<string, SavedHostQueue> = {};
  let any = false;
  for (const [room, value] of Object.entries(input as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const raw = value as Record<string, unknown>;
    const tracksRaw = Array.isArray(raw.tracks) ? raw.tracks : [];
    const tracks: SavedHostQueueTrack[] = [];
    for (const t of tracksRaw) {
      if (!t || typeof t !== 'object') continue;
      const tr = t as Record<string, unknown>;
      const videoId = typeof tr.videoId === 'string' ? tr.videoId.trim() : '';
      if (!videoId) continue;
      tracks.push({
        videoId,
        title: typeof tr.title === 'string' ? tr.title.slice(0, 200) : null,
        artist: typeof tr.artist === 'string' ? tr.artist.slice(0, 200) : null,
        durationS:
          typeof tr.durationS === 'number' && isFinite(tr.durationS)
            ? tr.durationS
            : null,
      });
      if (tracks.length >= SAVED_QUEUE_MAX_ITEMS) break;
    }
    out[room] = {
      tracks,
      playlistTitle:
        typeof raw.playlistTitle === 'string' ? raw.playlistTitle.slice(0, 120) : '',
      playlistUrl:
        typeof raw.playlistUrl === 'string' ? raw.playlistUrl.slice(0, 256) : '',
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
    };
    any = true;
  }
  return any ? out : undefined;
}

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

export type DirectorySort = 'popular' | 'new';

export function randomHex(bytes: number): string {
  const buf = new Uint8Array(Math.max(1, Math.floor(bytes)));
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Random lowercase room id (8 hex chars, always valid under ^[a-z0-9_-]{3,32}$). */
export function randomRoomId(): string {
  return randomHex(4);
}

/**
 * Invite link for the StreamSync join page (`docs/index.html`, served from
 * streamsync.app / GitHub Pages). The page reads `?room=` and `?relay=` and
 * falls back to the community relay when no relay is given.
 */
export function buildInviteLink(room: string, relay: string): string {
  const normalizedRoom = validRoomId(room);
  if (!normalizedRoom) return '';
  const params = new URLSearchParams();
  params.set('room', normalizedRoom);
  if (relay.trim().length > 0) {
    // Only embed a well-formed relay; an invalid one would make every invite
    // dead, so refuse to build the link instead. Omitted relay keeps the
    // join page's community-relay fallback.
    const normalizedRelay = validateRelayOrigin(relay.trim());
    if (!normalizedRelay) return '';
    if (normalizedRelay !== DEFAULT_RELAY_ORIGIN) {
      params.set('relay', normalizedRelay);
    }
  }
  return `https://marijuanjii.github.io/streamsync/?${params.toString()}`;
}

/** v1.7: public PWA origin used for share links (Discord message, OBS overlay). */
const PWA_ORIGIN = 'https://marijuanjii.github.io/streamsync';

/**
 * v1.7: PWA room URL with the community-relay rule applied — `&relay=` is only
 * appended when the configured relay differs from the default origin (the page
 * falls back to the community relay on its own otherwise). Empty when the room
 * id is invalid; an invalid relay is ignored like a missing one.
 */
function buildPwaRoomUrl(room: string, relay: string, path = ''): string {
  const normalizedRoom = validRoomId(room);
  if (!normalizedRoom) return '';
  let url = `${PWA_ORIGIN}${path}?room=${encodeURIComponent(normalizedRoom)}`;
  const trimmedRelay = relay.trim();
  if (trimmedRelay.length > 0) {
    const normalizedRelay = validateRelayOrigin(trimmedRelay);
    if (normalizedRelay && normalizedRelay !== DEFAULT_RELAY_ORIGIN) {
      url += `&relay=${encodeURIComponent(normalizedRelay)}`;
    }
  }
  return url;
}

/** v1.7: exact "Copy for Discord" message for a room (empty when room invalid). */
export function buildDiscordMessage(room: string, relay: string): string {
  const url = buildPwaRoomUrl(room, relay);
  if (!url) return '';
  return `🎧 **StreamSync — Room: ${validRoomId(room)}** — Listen in sync (iOS / Android / Web / Desktop): ${url}`;
}

/** v1.7: OBS transparent browser-source overlay URL for a room. */
export function buildOverlayUrl(room: string, relay: string): string {
  return buildPwaRoomUrl(room, relay, '/overlay.html');
}

/** Display labels for directory tags: clean text with a subtle icon. */
const TAG_LABELS = new Map<string, string>([
  ['chill', '🎧 Chill'],
  ['lofi', '📚 Lo-fi / Study'],
  ['synthwave', '🌆 Synthwave'],
  ['hiphop', '🎤 Hip-Hop'],
  ['pop', '✨ Pop'],
  ['rock', '🎸 Rock'],
  ['metal', '🤘 Metal'],
  ['electronic', '🎛️ Electronic'],
  ['indie', '🌿 Indie'],
  ['jazz', '🎷 Jazz / Soul'],
  ['classical', '🎻 Classical'],
  ['gaming', '🎮 Gaming / OST'],
  ['phonk', '🔊 Phonk / Bass'],
  ['variety', '🎲 Variety'],
]);

/** Legacy directory slugs from before the tag expansion. */
const LEGACY_DIRECTORY_TAGS = new Map<string, DirectoryTag>([
  ['study', 'lofi'],
  ['hip-hop', 'hiphop'],
  ['hip hop', 'hiphop'],
  ['hip_hop', 'hiphop'],
]);

/** Maps a legacy directory tag onto its current replacement; anything else passes through. */
export function normalizeDirectoryTag(tag: string): string {
  return LEGACY_DIRECTORY_TAGS.get(tag) ?? tag;
}

export function tagLabel(tag: string): string {
  if (tag === 'all') return 'All';
  const normalized = normalizeDirectoryTag(tag);
  const label = TAG_LABELS.get(normalized);
  if (label) return label;
  const spaced = normalized.replace(/-/g, ' ');
  return spaced.length > 0
    ? spaced.charAt(0).toUpperCase() + spaced.slice(1)
    : spaced;
}

export const ALL_DIRECTORY_TAGS: readonly DirectoryTag[] = DIRECTORY_TAGS;

export type { DirectoryTag, PublishReason };
