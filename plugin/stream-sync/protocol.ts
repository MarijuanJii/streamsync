/**
 * StreamSync protocol — plugin-local mirror of `shared/protocol.ts`.
 *
 * Pear Desktop plugins are copied into `src/plugins/stream-sync/` on their
 * own, so the plugin cannot reach the repository-level `shared/` directory.
 * Keep this file byte-for-byte equivalent (apart from this header) with
 * `shared/protocol.ts`; the relay, bridge, and plugin must agree on the wire
 * format.
 */

export const PROTOCOL_VERSION = 1 as const;
export const RELAY_VERSION = '1.0.0';
export const MIN_PLUGIN_VERSION = '1.0.0';

export type RelayTier = 'free' | 'paid';
export type RoomMode = 'ws' | 'poll';
export type RoomStatus = 'live' | 'ad_break' | 'idle';

// ---------------------------------------------------------------------------
// Public directory (SPEC.md Phase 2A)
// ---------------------------------------------------------------------------

export const DIRECTORY_TAGS = [
  'chill',
  'lofi',
  'synthwave',
  'hiphop',
  'pop',
  'rock',
  'metal',
  'electronic',
  'indie',
  'jazz',
  'classical',
  'gaming',
  'phonk',
  'variety',
] as const;

export type DirectoryTag = (typeof DIRECTORY_TAGS)[number];

const DIRECTORY_TAG_SET: ReadonlySet<string> = new Set(DIRECTORY_TAGS);

/** True when `tag` is one of the allowed public-directory tags. */
export function isValidDirectoryTag(tag: unknown): tag is DirectoryTag {
  return typeof tag === 'string' && DIRECTORY_TAG_SET.has(tag);
}

/** Normalized allowed tag, or null when invalid. */
export function validDirectoryTag(tag: unknown): DirectoryTag | null {
  return isValidDirectoryTag(tag) ? tag : null;
}

export interface DirectoryEntry {
  room: string;
  tag: DirectoryTag;
  verified: boolean;
  listeners?: number;
  started_at: number;
  status: RoomStatus;
  now_playing: string;
  relay_url: string;
}

export interface DirectoryPayload {
  v: 1;
  updated_at: number;
  rooms: DirectoryEntry[];
}

/** Exact `v: 1` per-room state packet (SPEC.md §4A). */
export interface RoomStatePacket {
  v: 1;
  relay_version: string;
  min_plugin_version: string;
  seq: number;
  room: string;
  tier: RelayTier;
  mode: RoomMode;
  ws_shards: number;
  poll_url: string;
  poll_interval_ms: number;
  status: RoomStatus;
  video_id: string | null;
  next_video_id: string | null;
  artist: string | null;
  title: string | null;
  duration_s: number | null;
  pos: number;
  is_playing: boolean;
  started_at: number;
  server_stamp: number;
  /** True when the host accepts listener track suggestions (default false). */
  allow_suggestions?: boolean;
  /** True when the host allows the collaborative Up-Next Queue (default false). */
  allow_queue?: boolean;
  /**
   * v2.1: when true, Web/OBS clients may send the spicy tier (🍆🍑💦) and
   * render them on overlays. The plugin never offers these. Omitted/false
   * means spicy reactions are rejected by the relay.
   */
  allow_spicy_emotes?: boolean;
  /** Host cap on queued track length in seconds (0 = no limit, default 0). */
  max_queue_duration_s?: number;
  /** Collaborative Up-Next Queue, sorted by votes desc then added_at asc. */
  queue?: QueueItem[];
  /** Host player volume in [0, 1] (default 1). Listeners may follow it opt-in. */
  host_volume?: number;
  /** True while the host is ducking audio for speaking (default false). */
  ducking?: boolean;
  /** Optional live stream URL (Twitch/YouTube Live/Kick) shown to listeners. */
  stream_url?: string | null;
  /** v1.8: optional Discord invite link (discord.gg / discord.com/invite/…) for the room's community. */
  discord_url?: string | null;
  /** v2.0: optional room accent color as `#rrggbb` hex, used to theme listener UIs. */
  accent_color?: string | null;
  /** v2.3: title of the playlist the host is playing (null when not from a playlist). */
  playlist_title?: string | null;
  /** v2.3: link to that playlist (YouTube Music / YouTube playlist URL, or null). */
  playlist_url?: string | null;
}

/** Host-published fields; the relay stamps `started_at` / `server_stamp` / `seq`. */
export interface HostStatePublish {
  status?: RoomStatus;
  video_id?: string | null;
  next_video_id?: string | null;
  artist?: string | null;
  title?: string | null;
  duration_s?: number | null;
  pos?: number;
  is_playing?: boolean;
  listed?: boolean;
  tag?: DirectoryTag;
  /** Opt-in: let listeners suggest tracks (default false). */
  allow_suggestions?: boolean;
  /** Opt-in: allow the collaborative Up-Next Queue (default false). */
  allow_queue?: boolean;
  /** v2.1: opt-in: allow spicy-tier reactions (🍆🍑💦) for Web/OBS clients. */
  allow_spicy_emotes?: boolean;
  /** Host cap on queued track length in seconds (0 = no limit, default 0). */
  max_queue_duration_s?: number;
  /** Host player volume in [0, 1] (default 1); already scaled by duck level while ducking. */
  host_volume?: number;
  /** True while the host is ducking audio for speaking (default false). */
  ducking?: boolean;
  /** Optional live stream URL (Twitch/YouTube Live/Kick) shown to listeners. */
  stream_url?: string;
  /** v1.8: optional Discord invite link for the room's community. */
  discord_url?: string;
  /** v2.0: optional room accent color as `#rrggbb` hex (empty string clears). */
  accent_color?: string;
  /** v2.2: optional Discord webhook URL for Now Playing embeds (empty string clears). Never broadcast to listeners. */
  discord_webhook_url?: string;
  /** v2.3: optional playlist title shown to listeners (empty string clears). */
  playlist_title?: string;
  /** v2.3: optional playlist link (YouTube Music / YouTube playlist URL; empty string clears). */
  playlist_url?: string;
}

// ---------------------------------------------------------------------------
// Listener track suggestions (opt-in per room via `allow_suggestions`)
// ---------------------------------------------------------------------------

/** YouTube video id shape used for suggestion validation. */
export const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** True when `value` is an 11-char YouTube video id. */
export function isValidVideoId(value: unknown): value is string {
  return typeof value === 'string' && VIDEO_ID_RE.test(value);
}

/** Listener WebSocket → relay: propose a track for the host to consider. */
export interface SuggestMessage {
  type: 'suggest';
  video_id: string;
  title?: string;
  /** Optional listener display name shown to the host alongside the suggestion. */
  sender?: string;
}

/** Relay → host WebSocket: a listener suggested a track (never broadcast). */
export interface SuggestionForward {
  type: 'suggestion';
  id: string;
  video_id: string;
  title?: string;
  /** Sanitized listener display name (relay falls back to "Listener"). */
  sender: string;
  received_at: number;
}

// ---------------------------------------------------------------------------
// Live emoji reactions (v1.3): broadcast to every socket in the room
// ---------------------------------------------------------------------------

/**
 * Emoji tiers (v2.1). Shared by the plugin (send side) and the web app /
 * overlay (render side). The relay enforces these tiers on every reaction:
 * desktop-exclusive emotes only pass for the host, spicy emotes only when
 * the room packet carries `allow_spicy_emotes`.
 */

/** Core reactions anyone in a session may send. Canonical render order. */
export const CORE_REACTIONS = ['🔥', '❤️', '💀', '😭', '😂', '🫡', '🤯', '💃', '🎶'] as const;

/** Host DJ desk emotes: the plugin renders these for hosts only. */
export const DESKTOP_EXCLUSIVE_REACTIONS = ['🎧', '💿', '⚡'] as const;

/** Meme reactions: the Web PWA meme drawer (never shown in the plugin). */
export const PWA_MEME_REACTIONS = ['🐸', '🤡', '🗿', '👀', '🧢', '🗑️', '🐐'] as const;

/** Spicy reactions: Web PWA only, gated on `allow_spicy_emotes` in the room. */
export const PWA_SPICY_REACTIONS = ['🍆', '🍑', '💦'] as const;

/** The only emojis clients may send as live reactions (union of all tiers). */
export const ALLOWED_REACTIONS = [
  ...CORE_REACTIONS,
  ...DESKTOP_EXCLUSIVE_REACTIONS,
  ...PWA_MEME_REACTIONS,
  ...PWA_SPICY_REACTIONS,
] as const;

export type AllowedReaction = (typeof ALLOWED_REACTIONS)[number];

const ALLOWED_REACTION_SET: ReadonlySet<string> = new Set(ALLOWED_REACTIONS);

/** True when `emoji` is one of the allowed reaction emojis. */
export function isValidReaction(emoji: unknown): emoji is AllowedReaction {
  return typeof emoji === 'string' && ALLOWED_REACTION_SET.has(emoji);
}

/** Client WebSocket → relay: send a live emoji reaction to the room. */
export interface ReactMessage {
  type: 'react';
  emoji: string;
  /** Optional sender display name (relay sanitizes, max 32 chars). */
  sender?: string;
}

/** Relay → every room WebSocket: a live emoji reaction from someone in the room. */
export interface ReactionBroadcast {
  type: 'reaction';
  emoji: string;
  /** Sanitized sender display name (omitted when the sender was anonymous). */
  sender?: string;
  ts: number;
}

// ---------------------------------------------------------------------------
// Collaborative Up-Next Queue (v1.4): opt-in per room via `allow_queue`
// ---------------------------------------------------------------------------

/** Maximum number of items kept in a room's Up-Next Queue. */
export const QUEUE_MAX_ITEMS = 100;

/** One entry in the collaborative Up-Next Queue (lives in the relay, not the host). */
export interface QueueItem {
  id: string;
  video_id: string;
  title?: string;
  artist?: string;
  /** Sanitized display name of whoever added it (relay falls back to "Listener"). */
  added_by?: string;
  votes: number;
  /** Wall-clock ms (Date.now()) when the item was queued. */
  added_at: number;
}

/** Listener WebSocket → relay: add a track to the room's Up-Next Queue. */
export interface QueueAddMessage {
  type: 'queue_add';
  video_id: string;
  title?: string;
  artist?: string;
  /** Optional track duration in seconds; when known, the host cap applies. */
  duration_s?: number;
  /** Optional listener display name shown alongside the item (max 24 chars). */
  sender?: string;
}

/** Listener WebSocket → relay: toggle this socket's upvote on a queue item. */
export interface QueueVoteMessage {
  type: 'queue_vote';
  id: string;
}

/** Host WebSocket → relay: remove an item from the Up-Next Queue (host auth required). */
export interface QueueRemoveMessage {
  type: 'queue_remove';
  /** Queue row id (plugin sends this). */
  id?: string;
  /** YouTube video id of the item to remove (alternative to `id`). */
  video_id?: string;
}

/** Reason reported to hosts on `track_change` / `play` / `pause` / `seek` / keepalive. */
export type PublishReason =
  | 'track_change'
  | 'play'
  | 'pause'
  | 'seek'
  | 'keepalive'
  | 'state';

// ---------------------------------------------------------------------------
// Room IDs (SPEC.md §2): lowercase, ^[a-z0-9_-]{3,32}$
// ---------------------------------------------------------------------------

export const ROOM_ID_RE = /^[a-z0-9_-]{3,32}$/;

/** Lowercase a room id (null/undefined/non-string -> ""). */
export function normalizeRoomId(room: unknown): string {
  return typeof room === 'string' ? room.toLowerCase() : '';
}

/** True when the lowercased id matches ^[a-z0-9_-]{3,32}$. */
export function isValidRoomId(room: unknown): boolean {
  return ROOM_ID_RE.test(normalizeRoomId(room));
}

/** Normalized room id, or null when invalid. */
export function validRoomId(room: unknown): string | null {
  const normalized = normalizeRoomId(room);
  return ROOM_ID_RE.test(normalized) ? normalized : null;
}

// ---------------------------------------------------------------------------
// Derived keys (SPEC.md §2): SHA-256, never send the master_secret itself.
//   relay_key     = sha256(master_secret + ":relay")
//   directory_key = sha256(master_secret + ":directory")
// ---------------------------------------------------------------------------

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(input),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

export async function deriveRelayKey(masterSecret: string): Promise<string> {
  return sha256Hex(`${masterSecret}:relay`);
}

export async function deriveDirectoryKey(
  masterSecret: string,
): Promise<string> {
  return sha256Hex(`${masterSecret}:directory`);
}

/** Hash of an already-derived key, as stored server-side (`host_key_sha256`). */
export async function sha256OfKey(key: string): Promise<string> {
  return sha256Hex(key);
}

// ---------------------------------------------------------------------------
// Relay origins (SPEC.md §2): bare https:// origin only in production.
//   - no path (beyond "/"), query, hash, userinfo
//   - no localhost / IPv4 / IPv6 literals / .local / private ranges in prod
//   - http://127.0.0.1 and http://localhost only when allowLocalDev is true
// ---------------------------------------------------------------------------

const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost']);

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (LOCAL_HOSTNAMES.has(host)) return true;
  if (
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan') ||
    host.endsWith('.home')
  ) {
    return true;
  }
  if (!host.includes('.')) return true; // single label, e.g. "intranet"
  // IPv4 literals (incl. private / loopback / link-local ranges)
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    return true; // any https IPv4 literal is rejected (handled by caller too)
  }
  if (host.includes(':')) return true; // IPv6 literal
  return false;
}

/**
 * Validate a relay origin. Returns the bare normalized origin
 * (e.g. "https://relay.example.com") or null when invalid.
 */
export function validateRelayOrigin(
  origin: unknown,
  allowLocalDev = false,
): string | null {
  if (typeof origin !== 'string' || origin.trim() === '') return null;
  let url: URL;
  try {
    url = new URL(origin.trim());
  } catch {
    return null;
  }
  // Node preserves trailing dots in hostnames ("https://localhost./" keeps
  // "localhost."), which would slip past the local/private checks below.
  if (url.hostname.endsWith('.')) {
    url.hostname = url.hostname.replace(/\.+$/, '');
  }
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== '' && url.pathname !== '/') return null;

  if (url.protocol === 'http:') {
    if (!allowLocalDev) return null;
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost')
      return null;
    return url.origin; // exactly http://127.0.0.1[:port] / http://localhost[:port]
  }

  if (url.protocol !== 'https:') return null;
  // Production https: reject IPs, localhost, .local and private names outright.
  if (isPrivateOrLocalHostname(url.hostname)) return null;
  return url.origin;
}

export function isValidRelayOrigin(
  origin: unknown,
  allowLocalDev = false,
): boolean {
  return validateRelayOrigin(origin, allowLocalDev) !== null;
}

/**
 * Directory `relay_url`: bare https:// origin only (http://127.0.0.1 and
 * http://localhost only when allowLocalDev is true). Returns the normalized
 * origin or null.
 */
export function validateDirectoryRelayUrl(
  relayUrl: unknown,
  allowLocalDev = false,
): string | null {
  return validateRelayOrigin(relayUrl, allowLocalDev);
}

export function isValidDirectoryRelayUrl(
  relayUrl: unknown,
  allowLocalDev = false,
): boolean {
  return validateDirectoryRelayUrl(relayUrl, allowLocalDev) !== null;
}

/** Hosts allowed in a room's `stream_url` (live stream embed). */
export const STREAM_URL_HOSTS = ['twitch.tv','www.twitch.tv','m.twitch.tv','youtube.com','www.youtube.com','m.youtube.com','youtu.be','kick.com','www.kick.com','m.kick.com'] as const;

/** Max length of a `stream_url` value. */
export const STREAM_URL_MAX_LEN = 256;

/**
 * Validate an optional room `stream_url`: must be a plain https:// URL (no
 * credentials) whose host is on the allowlist above, at most 256 chars.
 * Returns the trimmed URL or null when invalid/empty.
 */
export function validateStreamUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > STREAM_URL_MAX_LEN) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  const host = url.hostname.toLowerCase();
  if (!(STREAM_URL_HOSTS as readonly string[]).includes(host)) return null;
  return trimmed;
}

export function isValidStreamUrl(value: unknown): boolean {
  return validateStreamUrl(value) !== null;
}

/** Hosts allowed in a room's `discord_url` (community invite link, v1.8). */
export const DISCORD_URL_HOSTS = [
  'discord.gg',
  'discord.com',
] as const;

/** Max length of a `discord_url` value. */
export const DISCORD_URL_MAX_LEN = 120;

/**
 * Validate an optional room `discord_url`: must be a plain https:// URL (no
 * credentials) whose host is discord.gg or discord.com with a path starting
 * `/invite/`, at most 120 chars. Returns the trimmed URL or null when
 * invalid/empty.
 */
export function validateDiscordUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > DISCORD_URL_MAX_LEN) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  const host = url.hostname.toLowerCase();
  if (!(DISCORD_URL_HOSTS as readonly string[]).includes(host)) return null;
  if (!url.pathname.startsWith('/invite/')) return null;
  return trimmed;
}

export function isValidDiscordUrl(value: unknown): boolean {
  return validateDiscordUrl(value) !== null;
}

/** Max length of a `playlist_title` value. */
export const PLAYLIST_TITLE_MAX_LEN = 120;

/**
 * Validate an optional room `playlist_title`: plain text, at most 120 chars.
 * Returns the trimmed title or null when invalid/empty.
 */
export function validatePlaylistTitle(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > PLAYLIST_TITLE_MAX_LEN) return null;
  return trimmed;
}

export function isValidPlaylistTitle(value: unknown): boolean {
  return validatePlaylistTitle(value) !== null;
}

/** Max length of a `playlist_url` value. */
export const PLAYLIST_URL_MAX_LEN = 256;

/** Hosts allowed in a room's `playlist_url` (YouTube playlist links only). */
export const PLAYLIST_URL_HOSTS = ['music.youtube.com', 'www.youtube.com'] as const;

/**
 * Validate an optional room `playlist_url`: must be a plain https:// YouTube
 * playlist link — host music.youtube.com or www.youtube.com, path `/playlist`
 * with a non-empty `list=` parameter (i.e. it starts with
 * `https://music.youtube.com/playlist?list=` or
 * `https://www.youtube.com/playlist?list=`) — at most 256 chars. Returns the
 * trimmed URL or null when invalid/empty.
 */
export function validatePlaylistUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > PLAYLIST_URL_MAX_LEN) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  const host = url.hostname.toLowerCase();
  if (!(PLAYLIST_URL_HOSTS as readonly string[]).includes(host)) return null;
  if (!url.pathname.startsWith('/playlist')) return null;
  if (!url.searchParams.get('list')) return null;
  return trimmed;
}

export function isValidPlaylistUrl(value: unknown): boolean {
  return validatePlaylistUrl(value) !== null;
}

/** Shape of a valid room accent color: `#` followed by six hex digits. */
export const ACCENT_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Validate an optional room `accent_color`: must be a 7-char `#rrggbb` hex
 * string. Returns the trimmed value or null when invalid/empty.
 */
export function validateAccentColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!ACCENT_COLOR_RE.test(trimmed)) return null;
  return trimmed;
}

export function isValidAccentColor(value: unknown): boolean {
  return validateAccentColor(value) !== null;
}

/** Shape of a valid Discord webhook URL (https, discord.com host only). */
export const DISCORD_WEBHOOK_URL_RE = /^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/;

/** Max length of a `discord_webhook_url` value. */
export const DISCORD_WEBHOOK_URL_MAX_LEN = 256;

/**
 * Validate an optional room `discord_webhook_url`: must be an https:// URL on
 * discord.com or discordapp.com pointing at `/api/webhooks/<id>/<token>` —
 * nothing else, so a malicious config can never turn the relay into an SSRF
 * proxy. Returns the trimmed URL or null when invalid/empty.
 */
export function validateDiscordWebhookUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!DISCORD_WEBHOOK_URL_RE.test(trimmed)) return null;
  if (trimmed.length > DISCORD_WEBHOOK_URL_MAX_LEN) return null;
  return trimmed;
}

export function isValidDiscordWebhookUrl(value: unknown): boolean {
  return validateDiscordWebhookUrl(value) !== null;
}

/** `https://<host>` (the bare-origin base used as `poll_url` in packets). */
export function relayOriginFromPollUrl(pollUrl: string): string | null {
  return validateRelayOrigin(pollUrl, true);
}

export function stateJsonUrl(origin: string, room: string): string {
  return `${origin}/rooms/${room}/state.json`;
}

export function roomWsUrl(origin: string, room: string): string {
  const wsOrigin = origin.startsWith('https://')
    ? `wss://${origin.slice('https://'.length)}`
    : `ws://${origin.slice('http://'.length)}`;
  return `${wsOrigin}/rooms/${room}/ws`;
}

/** Error strings the relay itself returns on its own rate-limit 429s. */
export const RELAY_RATE_LIMIT_ERRORS = [
  'claim_rate_limited',
  'rate_limited',
  'checkin_rate_limited',
] as const;

/**
 * True when a 429 response is the hosting platform's daily limit (e.g. the
 * Cloudflare Workers Free quota, error 1015) rather than our relay's own
 * rate limiting. The relay always answers its own 429s with JSON carrying an
 * `error` key; platform limits return HTML/plain text without that field.
 */
export function isPlatformDailyLimit429(
  status: number,
  bodyText: string,
): boolean {
  if (status !== 429) return false;
  try {
    const parsed: unknown = JSON.parse(bodyText);
    if (
      parsed !== null &&
      typeof parsed === 'object' &&
      typeof (parsed as { error?: unknown }).error === 'string'
    ) {
      const error = (parsed as { error: string }).error;
      return !(RELAY_RATE_LIMIT_ERRORS as readonly string[]).includes(error);
    }
  } catch {
    // Not JSON — a platform HTML/plain-text limit page.
  }
  return true;
}

/** README anchor with the beginner-friendly self-hosting guide. */
export const SELF_HOST_GUIDE_URL =
  'https://github.com/MarijuanJii/streamsync#self-hosting-your-own-cloudflare-relay-beginner-friendly-guide';
