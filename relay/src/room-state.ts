import {
  DESKTOP_EXCLUSIVE_REACTIONS,
  MIN_PLUGIN_VERSION,
  PROTOCOL_VERSION,
  PWA_SPICY_REACTIONS,
  QUEUE_MAX_ITEMS,
  RELAY_VERSION,
  buildStreamSet,
  deriveRelayKey,
  isValidAccentColor,
  isValidDirectoryTag,
  isValidDiscordWebhookUrl,
  isValidReaction,
  isValidVideoId,
  sanitizeBlockedWords,
  sha256OfKey,
  validDirectoryTag,
  validRoomId,
  validateAccentColor,
  validateBackdropPreset,
  validateChatMode,
  validateDirectoryRelayUrl,
  validateDiscordUrl,
  validateDiscordWebhookUrl,
  validatePlaylistTitle,
  validatePlaylistUrl,
  validateStreamUrl,
  type DirectoryEntry,
  type DirectoryPayload,
  type DirectoryTag,
  type HostStatePublish,
  type QueueItem,
  type ReactionBroadcast,
  type RoomMode,
  type RoomStatePacket,
  type RelayTier,
  type RoomStatus,
  type SuggestionForward,
} from "../../shared/protocol.ts";
import { verifySupporterPass } from "../../shared/supporter-pass.js";
import { FREE_WS_LIMIT, FREE_WS_RESUME, POLL_INTERVAL_MS } from "./constants.ts";
import { tierOf, clampVolume, clampMaxQueueDuration } from "./util.ts";
import { clampMinTip, ensureQueueSchema, normalizeQueueMode } from "./paid-queue.ts";
import { recentReactions } from "./room-host-actions.ts";
import { normalizeFederationMode } from "../../shared/federation.ts";
import type { ClaimRow, RoomRow, RoomSocketAttachment } from "./room-types.ts";
import type { RoomDurableObject } from "./room.ts";


export function getClaim(r: RoomDurableObject, room: string): ClaimRow | undefined {
    return r.ctx.storage.sql
      .exec<ClaimRow>("SELECT * FROM claims WHERE room = ?1", room)
      .toArray()[0];
  }


export function getRoomRow(r: RoomDurableObject, room: string): RoomRow | undefined {
    return r.ctx.storage.sql.exec<RoomRow>("SELECT * FROM rooms WHERE room = ?1", room).toArray()[0];
  }


export function tier(r: RoomDurableObject, ): RelayTier {
    return tierOf(r.env);
  }


export function wsShards(r: RoomDurableObject, ): number {
    return r.tier() === "paid" ? 4 : 1;
  }


export function modeForListeners(r: RoomDurableObject, listeners: number): RoomMode {
    if (r.tier() === "paid") return "ws"; // 250/shard x 4 = 1000, overflow handled by clients
    // Free: flip to poll at >=150, back to ws below 110 (2-min hysteresis).
    if (listeners >= FREE_WS_LIMIT) {
      if (r.pollFallbackSince === null) r.pollFallbackSince = Date.now();
      return "poll";
    }
    if (listeners < FREE_WS_RESUME && r.pollFallbackSince !== null && Date.now() - r.pollFallbackSince >= 120_000) {
      r.pollFallbackSince = null;
    }
    return r.pollFallbackSince !== null ? "poll" : "ws";
  }

  /** Active polling listeners across 90-second buckets (expired rows ignored). */
export function activePollListeners(r: RoomDurableObject, now = Date.now()): number {
    const row = r.ctx.storage.sql
      .exec<{ count: number }>("SELECT COUNT(*) AS count FROM poll_listeners WHERE expires_at > ?1", now)
      .toArray()[0];
    return row?.count ?? 0;
  }

  /** Connected WebSockets + active 90s polling-listener buckets. */
export function totalListeners(r: RoomDurableObject, now = Date.now()): number {
    const listenerWs = r.ctx.getWebSockets().filter((ws) => {
      const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
      return att?.role !== "host";
    }).length;
    return listenerWs + r.activePollListeners(now);
  }


export function buildPacket(r: RoomDurableObject, 
    room: string,
    seq: number,
    host: HostStatePublish,
    prev: RoomStatePacket | null,
    origin: string,
  ): RoomStatePacket {
    const now = Date.now(); // server_stamp / started_at are stamped here, never by the host
    const status = host.status ?? prev?.status ?? "idle";
    const videoId = host.video_id !== undefined ? host.video_id : (prev?.video_id ?? null);
    const sameTrack = prev !== null && prev.video_id === videoId && prev.status === "live" && status === "live";
    const startedAt = sameTrack ? prev.started_at : status === "live" ? now : (prev?.started_at ?? now);
    const listeners = r.totalListeners(now);
    return {
      v: PROTOCOL_VERSION,
      relay_version: RELAY_VERSION,
      min_plugin_version: MIN_PLUGIN_VERSION,
      seq,
      room,
      tier: r.tier(),
      mode: r.modeForListeners(listeners),
      ws_shards: r.wsShards(),
      poll_url: `${origin}/rooms/${room}/state.json`,
      poll_interval_ms: POLL_INTERVAL_MS,
      status,
      video_id: videoId,
      next_video_id: host.next_video_id !== undefined ? host.next_video_id : (prev?.next_video_id ?? null),
      artist: host.artist !== undefined ? host.artist : (prev?.artist ?? null),
      title: host.title !== undefined ? host.title : (prev?.title ?? null),
      duration_s: host.duration_s !== undefined ? host.duration_s : (prev?.duration_s ?? null),
      pos: typeof host.pos === "number" && Number.isFinite(host.pos) ? host.pos : (prev?.pos ?? 0),
      is_playing: host.is_playing !== undefined ? host.is_playing : (prev?.is_playing ?? false),
      started_at: startedAt,
      server_stamp: now,
      allow_suggestions: host.allow_suggestions ?? prev?.allow_suggestions ?? false,
      allow_queue: host.allow_queue ?? prev?.allow_queue ?? false,
      // v2.3: paid/tip-gated queue settings; defaults preserve v2.2 behavior.
      paid_queue: host.paid_queue ?? prev?.paid_queue ?? false,
      min_tip: clampMinTip(host.min_tip ?? prev?.min_tip ?? 0),
      queue_mode: normalizeQueueMode(host.queue_mode ?? prev?.queue_mode ?? "queue"),
      // v2.3: directory federation opt-in (default "none" = not federated).
      federate: normalizeFederationMode(host.federate ?? prev?.federate ?? "none"),
      // v2.1: spicy-tier reactions for Web/OBS clients (host opt-in, default off).
      allow_spicy_emotes: host.allow_spicy_emotes ?? prev?.allow_spicy_emotes ?? false,
      // v1.7: host cap on queued track length in seconds (0 = no limit).
      max_queue_duration_s: clampMaxQueueDuration(
        host.max_queue_duration_s ?? prev?.max_queue_duration_s ?? 0,
      ),
      queue: r.readQueue(),
      // v1.5: opt-in host volume + ducking; clamped finite float in [0, 1].
      host_volume: clampVolume(host.host_volume ?? prev?.host_volume ?? 1),
      ducking: host.ducking ?? prev?.ducking ?? false,
      // v1.6: optional live stream URL; sanitized so empty/invalid clears it
      // while an omitted field preserves the previous packet's value.
      stream_url: validateStreamUrl(
        host.stream_url !== undefined ? host.stream_url : prev?.stream_url,
      ),
      // v2.3: optional per-platform stream set for the switcher pills; an
      // omitted field preserves the previous packet's set, a provided one
      // replaces it wholesale (invalid entries drop, empty result → null).
      streams: buildStreamSet(host.streams, prev?.streams),
      // v1.8: optional Discord invite link; same sanitize-and-preserve rules.
      discord_url: validateDiscordUrl(
        host.discord_url !== undefined ? host.discord_url : prev?.discord_url,
      ),
      // v2.0: optional room accent color (#rrggbb); same sanitize-and-preserve
      // rules so empty/invalid clears it while an omitted field keeps the old one.
      accent_color: validateAccentColor(
        host.accent_color !== undefined ? host.accent_color : prev?.accent_color,
      ),
      // v2.3.9: host room backdrop preset; same sanitize-and-preserve rules
      // against a closed allowlist of gradient names.
      backdrop_preset: validateBackdropPreset(
        host.backdrop_preset !== undefined ? host.backdrop_preset : prev?.backdrop_preset,
      ),
      // v2.3: optional playlist title + link; same sanitize-and-preserve rules.
      playlist_title: validatePlaylistTitle(
        host.playlist_title !== undefined ? host.playlist_title : prev?.playlist_title,
      ),
      playlist_url: validatePlaylistUrl(
        host.playlist_url !== undefined ? host.playlist_url : prev?.playlist_url,
      ),
      // v2.3.2: optional room title; trimmed in publish validation, omitted
      // preserves, empty clears. Reactions ring rides along for poll-only clients.
      room_title:
        host.room_title !== undefined ? host.room_title.trim() || null : (prev?.room_title ?? null),
      // v2.4: host room-chat settings for ephemeral chat; defaults preserve
      // pre-v2.4 behavior (open mode, no blocked words). Only these settings
      // are persisted — chat messages themselves are never written to SQLite.
      chat_mode: validateChatMode(host.chat_mode ?? prev?.chat_mode) ?? "open",
      blocked_words:
        host.blocked_words !== undefined ? sanitizeBlockedWords(host.blocked_words) : (prev?.blocked_words ?? []),
      reactions: recentReactions(r),
    };
  }

  /** Current Up-Next Queue rows, sorted by mode priority desc, votes desc,
   *  then added_at asc (v1.4; v2.3 adds the paid-queue `priority` head lane). */
export function readQueue(r: RoomDurableObject, ): QueueItem[] {
    // v2.3: cheap idempotent migration so legacy rooms gain `priority` before
    // the ORDER BY below references it (no-op once the column exists).
    ensureQueueSchema(r.ctx.storage.sql);
    const rows = r.ctx.storage.sql
      .exec<{
        id: string;
        video_id: string | null;
        title: string | null;
        artist: string | null;
        added_by: string | null;
        votes: number | null;
        added_at: number | null;
      }>(
        "SELECT id, video_id, title, artist, added_by, votes, added_at FROM room_queue ORDER BY priority DESC, votes DESC, added_at ASC LIMIT ?1",
        QUEUE_MAX_ITEMS,
      )
      .toArray();
    return rows.map((row) => {
      const item: QueueItem = {
        id: row.id,
        video_id: row.video_id ?? "",
        votes: row.votes ?? 0,
        added_at: row.added_at ?? 0,
      };
      if (row.title) item.title = row.title;
      if (row.artist) item.artist = row.artist;
      if (row.added_by) item.added_by = row.added_by;
      return item;
    });
  }

  /**
   * Rebuild, persist and broadcast the room packet after a queue mutation
   * (v1.4). No-op when the room row is missing or expired — queued items
   * simply surface on the next host publish.
   */
export function publishQueueUpdate(r: RoomDurableObject, room: string): void {
    const row = r.getRoomRow(room);
    if (!row || row.live_expires_at <= Date.now()) return;
    let prev: RoomStatePacket | null = null;
    try {
      prev = JSON.parse(row.state_json) as RoomStatePacket;
    } catch {
      prev = null;
    }
    // Derive the poll origin from the stored packet so this stays correct
    // across hibernation wakeups (instance fields do not survive).
    let origin = "";
    if (prev && typeof prev.poll_url === "string") {
      try {
        origin = new URL(prev.poll_url).origin;
      } catch {
        origin = "";
      }
    }
    const seq = row.seq + 1;
    const packet = r.buildPacket(room, seq, {}, prev, origin);
    r.ctx.storage.sql.exec(
      "UPDATE rooms SET seq = ?2, state_json = ?3 WHERE room = ?1",
      room,
      seq,
      JSON.stringify(packet),
    );
    r.broadcast(packet);
  }


export function idlePacket(r: RoomDurableObject, room: string, origin: string, seq = 0): RoomStatePacket {
    const now = Date.now();
    return {
      v: PROTOCOL_VERSION,
      relay_version: RELAY_VERSION,
      min_plugin_version: MIN_PLUGIN_VERSION,
      seq,
      room,
      tier: r.tier(),
      mode: "ws",
      ws_shards: r.wsShards(),
      poll_url: `${origin}/rooms/${room}/state.json`,
      poll_interval_ms: POLL_INTERVAL_MS,
      status: "idle",
      video_id: null,
      next_video_id: null,
      artist: null,
      title: null,
      duration_s: null,
      pos: 0,
      is_playing: false,
      started_at: now,
      server_stamp: now,
      allow_suggestions: false,
      allow_queue: false,
      allow_spicy_emotes: false,
      max_queue_duration_s: 0,
      queue: [],
      host_volume: 1,
      ducking: false,
      stream_url: null,
      streams: null,
      discord_url: null,
      accent_color: null,
      backdrop_preset: null,
      playlist_title: null,
      playlist_url: null,
      room_title: null,
      chat_mode: "open",
      blocked_words: [],
      reactions: recentReactions(r),
    };
  }


export function broadcast(r: RoomDurableObject, packet: RoomStatePacket): void {
    const payload = JSON.stringify(packet);
    for (const ws of r.ctx.getWebSockets()) {
      try {
        ws.send(payload);
      } catch {
        // Socket died between accepts; hibernation cleanup handles it.
      }
    }
  }
