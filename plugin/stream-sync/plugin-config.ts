import {
  isValidDirectoryTag,
  normalizeRoomId,
  type DirectoryTag,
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
  /** v2.3.2 host setting: per-platform multi-stream links (switcher pills). */
  streamYoutube: string;
  /** v2.3.2 host setting: Twitch channel URL for the switcher pills. */
  streamTwitch: string;
  /** v2.3.2 host setting: Kick channel URL for the switcher pills. */
  streamKick: string;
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
  streamYoutube: '',
  streamTwitch: '',
  streamKick: '',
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
    streamYoutube:
      typeof raw.streamYoutube === 'string' ? raw.streamYoutube.trim().slice(0, 256) : '',
    streamTwitch:
      typeof raw.streamTwitch === 'string' ? raw.streamTwitch.trim().slice(0, 256) : '',
    streamKick:
      typeof raw.streamKick === 'string' ? raw.streamKick.trim().slice(0, 256) : '',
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
