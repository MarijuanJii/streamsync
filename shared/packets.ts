import type { DirectoryTag } from "./directory.ts";
import type { ReactionBroadcast } from "./reactions.ts";
import type { FederationMode } from "./federation.ts";
import type { ChatPlatform, ChatReplyTo } from "./chat-fields.ts";
import type { QueueItem, QueueMode } from "./queue.ts";
import type { RelayTier, RoomMode, RoomStatus } from "./core.ts";
/** v2.3: per-platform live stream URLs backing the listener switcher pills. */
export interface StreamUrlSet {
  youtube?: string | null;
  twitch?: string | null;
  kick?: string | null;
}

/** v2.4: host-toggled room chat modes — open, slow (1 msg/10s), or off. */
export type ChatMode = "open" | "slow" | "off";

/** v2.4: ephemeral room chat frame broadcast over /ws (never persisted). */
export interface ChatBroadcast {
  type: "chat_msg";
  id: string;
  sender: string;
  text: string;
  ts: number;
  /** v2.4.1: platform the sender was watching (closed enum, relay-normalized). */
  platform: ChatPlatform;
  /** v2.4.1: room the message belongs to (validated id; enables save-room). */
  room_id?: string;
  /** v2.4.1: compact Twitch-style reply context, sanitized or absent. */
  reply_to?: ChatReplyTo;
  /** v2.4.4: silent per-client id ([A-Za-z0-9_-]{1,64}) for dual-identity bans. */
  chatter_id?: string;
  /** v2.4.4: true when the sender presented a valid mod key (or is the host). */
  mod?: boolean;
  /** v2.4.4: sender's own claimed room — only attached by key-holding hosts. */
  home_room_id?: string;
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
  /** v2.3: paid queue — listener adds require a tip of at least `min_tip` cents. */
  paid_queue?: boolean;
  /** v2.3: minimum tip in cents when `paid_queue` is on (default 0). */
  min_tip?: number;
  /** v2.3: how queued requests are treated: append, jump head, or skip current. */
  queue_mode?: QueueMode;
  /** v2.3: directory federation mode for this room (default "none"). */
  federate?: FederationMode;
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
  /** v2.3: optional per-platform stream set for the switcher pills (null when unset). */
  streams?: StreamUrlSet | null;
  /** v1.8: optional Discord invite link (discord.gg / discord.com/invite/…) for the room's community. */
  discord_url?: string | null;
  /** v2.0: optional room accent color as `#rrggbb` hex, used to theme listener UIs. */
  accent_color?: string | null;
  /** v2.3.9: host room backdrop preset name (allowlisted gradient id, null when unset). */
  backdrop_preset?: string | null;
  /** v2.3: title of the playlist the host is playing (null when not from a playlist). */
  playlist_title?: string | null;
  /** v2.3: link to that playlist (YouTube Music / YouTube playlist URL, or null). */
  playlist_url?: string | null;
  /** v2.3.2: optional room title set by the host in Host Studio (null when unset). */
  room_title?: string | null;
  /** v2.3.2: rolling recent reactions (best-effort, in-memory on the DO) so
   *  poll-only OBS overlays can diff new emojis without a WebSocket. */
  reactions?: ReactionBroadcast[];
  /** v2.4: host chat mode for ephemeral room chat (default "open"). */
  chat_mode?: ChatMode;
  /** v2.4: host blocked-words list for room chat (sanitized, lowercased). */
  blocked_words?: string[];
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
  /** v2.3: opt-in paid queue — listener adds require a tip ≥ `min_tip` cents. */
  paid_queue?: boolean;
  /** v2.3: minimum tip in cents when `paid_queue` is on (default 0). */
  min_tip?: number;
  /** v2.3: how queued requests are treated: append, jump head, or skip current. */
  queue_mode?: QueueMode;
  /** v2.3: opt-in directory federation ("none" | "paid" | "all"; default "none"). */
  federate?: FederationMode;
  /** v2.1: opt-in: allow spicy-tier reactions (🍆🍑💦) for Web/OBS clients. */
  allow_spicy_emotes?: boolean;
  /** v2.4.4: sha256 of the current :mod key (host-published; rotation revokes). */
  mod_key_hash?: string;
  /** Host cap on queued track length in seconds (0 = no limit, default 0). */
  max_queue_duration_s?: number;
  /** Host player volume in [0, 1] (default 1); already scaled by duck level while ducking. */
  host_volume?: number;
  /** True while the host is ducking audio for speaking (default false). */
  ducking?: boolean;
  /** Optional live stream URL (Twitch/YouTube Live/Kick) shown to listeners. */
  stream_url?: string;
  /** v2.3: optional per-platform live stream URLs; replaces the whole set (empty object clears). */
  streams?: { youtube?: string; twitch?: string; kick?: string };
  /** v1.8: optional Discord invite link for the room's community. */
  discord_url?: string;
  /** v2.0: optional room accent color as `#rrggbb` hex (empty string clears). */
  accent_color?: string;
  /** v2.3.9: host room backdrop preset (allowlisted name; empty string clears). */
  backdrop_preset?: string;
  /** v2.2: optional Discord webhook URL for Now Playing embeds (empty string clears). Never broadcast to listeners. */
  discord_webhook_url?: string;
  /** v2.3: optional playlist title shown to listeners (empty string clears). */
  playlist_title?: string;
  /** v2.3: optional playlist link (YouTube Music / YouTube playlist URL; empty string clears). */
  playlist_url?: string;
  /** v2.3.2: optional room title shown to listeners (empty string clears). */
  room_title?: string;
  /** v2.4: host chat mode toggle ("open" | "slow" | "off"; default "open"). */
  chat_mode?: ChatMode;
  /** v2.4: comma-separated blocked words for room chat (empty string clears). */
  blocked_words?: string;
}
