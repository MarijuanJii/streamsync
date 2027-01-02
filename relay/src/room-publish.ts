import {
  DESKTOP_EXCLUSIVE_REACTIONS,
  MIN_PLUGIN_VERSION,
  PROTOCOL_VERSION,
  PWA_SPICY_REACTIONS,
  QUEUE_MAX_ITEMS,
  RELAY_VERSION,
  deriveRelayKey,
  isChatMode,
  isValidAccentColor,
  isValidBackdropPreset,
  isValidDirectoryTag,
  isValidDiscordWebhookUrl,
  isValidReaction,
  isValidStreamSet,
  isValidVideoId,
  sha256OfKey,
  validDirectoryTag,
  validRoomId,
  validateAccentColor,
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
import { setModKeyHash } from "./room-mod.ts";
import { LIVE_TTL_MS, ACTIVE_CLAIM_TTL_MS } from "./constants.ts";
import { jsonResponse, nowPlayingFrom } from "./util.ts";
import { isValidQueueMode } from "./paid-queue.ts";
import { isValidFederationMode } from "../../shared/federation.ts";
import type { RoomDurableObject } from "./room.ts";


export async function handlePublish(r: RoomDurableObject, request: Request, room: string, origin: string): Promise<Response> {
    const auth = request.headers.get("Authorization") ?? "";
    const bearer = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim();
    if (!bearer) return jsonResponse({ error: "missing_relay_key" }, 401);

    const claim = r.getClaim(room);
    if (!claim || claim.claim_expires_at <= Date.now()) return jsonResponse({ error: "room_not_claimed" }, 404);
    const bearerHash = await sha256OfKey(bearer);
    if (bearerHash !== claim.host_key_sha256) return jsonResponse({ error: "invalid_relay_key" }, 403);

    // v1.9: an authenticated publish means the host is back — cancel any
    // disconnect grace so the room does not flip to idle mid-session.
    await r.cancelHostGrace();

    let body: HostStatePublish;
    try {
      body = (await request.json()) as HostStatePublish;
    } catch {
      return jsonResponse({ error: "invalid_json" }, 400);
    }
    if (body.pos !== undefined && (typeof body.pos !== "number" || !Number.isFinite(body.pos))) {
      return jsonResponse({ error: "invalid_pos" }, 400);
    }
    if (body.listed !== undefined && typeof body.listed !== "boolean") {
      return jsonResponse({ error: "invalid_listed" }, 400);
    }
    if (body.tag !== undefined && !isValidDirectoryTag(body.tag)) {
      return jsonResponse({ error: "invalid_tag" }, 400);
    }
    if (body.allow_suggestions !== undefined && typeof body.allow_suggestions !== "boolean") {
      return jsonResponse({ error: "invalid_allow_suggestions" }, 400);
    }
    if (body.allow_queue !== undefined && typeof body.allow_queue !== "boolean") {
      return jsonResponse({ error: "invalid_allow_queue" }, 400);
    }
    // v2.3: paid/tip-gated queue settings — boolean flag, non-negative integer
    // cents minimum, and one of the three queue modes.
    if (body.paid_queue !== undefined && typeof body.paid_queue !== "boolean") {
      return jsonResponse({ error: "invalid_paid_queue" }, 400);
    }
    if (
      body.min_tip !== undefined &&
      (typeof body.min_tip !== "number" || !Number.isFinite(body.min_tip) || body.min_tip < 0)
    ) {
      return jsonResponse({ error: "invalid_min_tip" }, 400);
    }
    if (body.queue_mode !== undefined && !isValidQueueMode(body.queue_mode)) {
      return jsonResponse({ error: "invalid_queue_mode" }, 400);
    }
    // v2.3: opt-in directory federation mode ("none" | "paid" | "all").
    if (body.federate !== undefined && !isValidFederationMode(body.federate)) {
      return jsonResponse({ error: "invalid_federate" }, 400);
    }
    if (body.allow_spicy_emotes !== undefined && typeof body.allow_spicy_emotes !== "boolean") {
      return jsonResponse({ error: "invalid_allow_spicy_emotes" }, 400);
    }
    // v2.4.4: host publishes the sha256 of its current :mod key so mod links
    // validate without the relay ever seeing the key itself. Not echoed back
    // in packets/state.json — stored on the DO's in-memory mod state only.
    if (body.mod_key_hash !== undefined) {
      if (!setModKeyHash(room, body.mod_key_hash)) {
        return jsonResponse({ error: "invalid_mod_key_hash" }, 400);
      }
    }
    if (
      body.max_queue_duration_s !== undefined &&
      (typeof body.max_queue_duration_s !== "number" ||
        !Number.isFinite(body.max_queue_duration_s) ||
        body.max_queue_duration_s < 0)
    ) {
      return jsonResponse({ error: "invalid_max_queue_duration_s" }, 400);
    }
    if (body.host_volume !== undefined && (typeof body.host_volume !== "number" || !Number.isFinite(body.host_volume))) {
      return jsonResponse({ error: "invalid_host_volume" }, 400);
    }
    if (body.ducking !== undefined && typeof body.ducking !== "boolean") {
      return jsonResponse({ error: "invalid_ducking" }, 400);
    }
    if (body.stream_url !== undefined && typeof body.stream_url !== "string") {
      return jsonResponse({ error: "invalid_stream_url" }, 400);
    }
    // v2.3: optional per-platform stream set; plain object with only the
    // youtube/twitch/kick keys and string values (empty object clears).
    if (body.streams !== undefined && !isValidStreamSet(body.streams)) {
      return jsonResponse({ error: "invalid_streams" }, 400);
    }
    if (body.discord_url !== undefined && typeof body.discord_url !== "string") {
      return jsonResponse({ error: "invalid_discord_url" }, 400);
    }
    // v2.3: optional playlist title + link; empty strings clear them (the relay
    // sanitizes in buildPacket), non-strings are rejected outright.
    if (body.playlist_title !== undefined && typeof body.playlist_title !== "string") {
      return jsonResponse({ error: "invalid_playlist_title" }, 400);
    }
    if (body.playlist_url !== undefined && typeof body.playlist_url !== "string") {
      return jsonResponse({ error: "invalid_playlist_url" }, 400);
    }
    // v2.3.2: optional room title shown to listeners; trimmed, max 120 chars,
    // empty string clears it.
    if (body.room_title !== undefined && typeof body.room_title !== "string") {
      return jsonResponse({ error: "invalid_room_title" }, 400);
    }
    if (typeof body.room_title === "string" && body.room_title.trim().length > 120) {
      return jsonResponse({ error: "invalid_room_title" }, 400);
    }
    // v2.0: accent color must be `#rrggbb` hex; an empty string is the host's
    // way of clearing it and stays allowed.
    if (
      body.accent_color !== undefined &&
      typeof body.accent_color === "string" &&
      body.accent_color.trim().length > 0 &&
      !isValidAccentColor(body.accent_color)
    ) {
      return jsonResponse({ error: "invalid_accent_color" }, 400);
    }
    // v2.3.9: host room backdrop preset must be one of the allowlisted gradient
    // names; an empty string is the host's way of clearing it and stays allowed.
    if (
      body.backdrop_preset !== undefined &&
      typeof body.backdrop_preset === "string" &&
      body.backdrop_preset.trim().length > 0 &&
      !isValidBackdropPreset(body.backdrop_preset)
    ) {
      return jsonResponse({ error: "invalid_backdrop_preset" }, 400);
    }
    // v2.4: host room-chat settings — chat_mode must be one of the allowlisted
    // modes; blocked_words is a comma-separated string (empty string clears).
    if (body.chat_mode !== undefined && !isChatMode(body.chat_mode)) {
      return jsonResponse({ error: "invalid_chat_mode" }, 400);
    }
    if (body.blocked_words !== undefined && typeof body.blocked_words !== "string") {
      return jsonResponse({ error: "invalid_blocked_words" }, 400);
    }
    // v2.2: optional Discord webhook URL; an empty string clears it and stays
    // allowed, anything else must be a strict discord.com/api/webhooks URL
    // (SSRF prevention). Never echoed back — not in packets, state.json or WS.
    let webhookUrl: string | null = null;
    let clearWebhook = false;
    if (body.discord_webhook_url !== undefined) {
      if (typeof body.discord_webhook_url !== "string") {
        return jsonResponse({ error: "invalid_discord_webhook_url" }, 400);
      }
      const trimmed = body.discord_webhook_url.trim();
      if (trimmed.length === 0) {
        clearWebhook = true;
      } else {
        webhookUrl = validateDiscordWebhookUrl(trimmed);
        if (!webhookUrl) return jsonResponse({ error: "invalid_discord_webhook_url" }, 400);
      }
    }

    // An idle publish clears the collaborative Up-Next Queue (v1.4).
    if (body.status === "idle") {
      r.ctx.storage.sql.exec("DELETE FROM room_queue");
    }

    const row = r.getRoomRow(room);
    const prev: RoomStatePacket | null = row ? (JSON.parse(row.state_json) as RoomStatePacket) : null;
    const seq = (row?.seq ?? (prev?.seq ?? 0)) + 1;
    const packet = r.buildPacket(room, seq, body, prev, origin);
    const now = Date.now();

    // Routine-keepalive write skip: hosts publish every KEEPALIVE_MS with only
    // `pos` (plus server-derived fields) changed. Persisting each one burns
    // SQLite writes for data no consumer needs more often than the 60s live
    // TTL allows. Skip the row write when ALL of these hold:
    //  - core fields are unchanged vs the previous packet,
    //  - `pos` advanced within 2.5s of expected playback progression since the
    //    last broadcast (a seek or pause/resume mismatch fails this check),
    //  - the persisted row still has >30s of live TTL remaining, so skipping
    //    can never let a room expire between writes (writes therefore happen
    //    roughly every other keepalive and TTL semantics are preserved).
    // The WebSocket broadcast still happens on EVERY publish — connected
    // listeners always see fresh pos. Poll clients see state.json refreshed at
    // the write cadence, which stays well inside the live TTL.
    const coreUnchanged =
      prev !== null &&
      packet.video_id === prev.video_id &&
      packet.status === prev.status &&
      packet.is_playing === prev.is_playing &&
      packet.title === prev.title &&
      packet.artist === prev.artist &&
      packet.allow_suggestions === prev.allow_suggestions &&
      packet.allow_queue === prev.allow_queue &&
      packet.paid_queue === prev.paid_queue &&
      packet.min_tip === prev.min_tip &&
      packet.queue_mode === prev.queue_mode &&
      packet.federate === prev.federate &&
      packet.stream_url === prev.stream_url &&
      packet.streams?.youtube === prev.streams?.youtube &&
      packet.streams?.twitch === prev.streams?.twitch &&
      packet.streams?.kick === prev.streams?.kick &&
      packet.discord_url === prev.discord_url &&
      packet.accent_color === prev.accent_color &&
      packet.backdrop_preset === prev.backdrop_preset &&
      packet.playlist_title === prev.playlist_title &&
      packet.playlist_url === prev.playlist_url &&
      packet.room_title === prev.room_title &&
      packet.chat_mode === prev.chat_mode &&
      (packet.blocked_words ?? []).join("\u0000") === (prev.blocked_words ?? []).join("\u0000");
    let posAdvances = false;
    if (r.lastBroadcastPacket !== null && r.lastBroadcastAt !== null) {
      const last = r.lastBroadcastPacket;
      if (packet.video_id === last.video_id && packet.status === "live") {
        const elapsedS = (now - r.lastBroadcastAt) / 1000;
        const expected = packet.is_playing ? last.pos + elapsedS : last.pos;
        posAdvances = Math.abs(packet.pos - expected) <= 2.5;
      }
    }
    const routineKeepalive = coreUnchanged && posAdvances && row != null && row.live_expires_at - now > 30_000;

    const sql = r.ctx.storage.sql;
    if (!routineKeepalive) {
      if (row) {
        sql.exec(
          "UPDATE rooms SET seq = ?2, state_json = ?3, started_at = ?4, live_expires_at = ?5 WHERE room = ?1",
          room,
          seq,
          JSON.stringify(packet),
          packet.started_at,
          now + LIVE_TTL_MS,
        );
      } else {
        sql.exec(
          "INSERT INTO rooms (room, seq, state_json, started_at, live_expires_at) VALUES (?1, ?2, ?3, ?4, ?5)",
          room,
          seq,
          JSON.stringify(packet),
          packet.started_at,
          now + LIVE_TTL_MS,
        );
      }
    }
    // First live session extends the claim to last-live + 90 days.
    if (packet.status === "live") {
      const expires = now + ACTIVE_CLAIM_TTL_MS;
      if (expires > claim.claim_expires_at) {
        sql.exec("UPDATE claims SET last_live_at = ?2, claim_expires_at = ?3 WHERE room = ?1", room, now, expires);
      }
    }
    await r.scheduleAlarm(now + LIVE_TTL_MS);
    r.broadcast(packet);
    // Track for the next publish's pos-progression check (even when the row
    // write was skipped — that is exactly when these values matter).
    r.lastBroadcastPacket = packet;
    r.lastBroadcastAt = now;

    // v2.2: store the webhook URL in auxiliary DO storage (never in packets,
    // state.json or WebSocket broadcasts) and fire a "Now Playing" embed when
    // a live host changes tracks. Both are best-effort and non-blocking.
    if (clearWebhook) {
      await r.ctx.storage.delete("webhook_url");
    } else if (webhookUrl) {
      await r.ctx.storage.put("webhook_url", webhookUrl);
    }
    await r.maybePostDiscordEmbed(room, packet, prev);

    // Public directory: verified local rooms are upserted on publish/keepalive
    // with a 90s TTL; delist on listed:false or idle. Routine keepalive
    // upserts (same status|now_playing|tag) are throttled to once per 30s —
    // well inside the 90s entry TTL — while any key change, re-list or removal
    // goes through immediately.
    if (body.listed === false || packet.status === "idle") {
      await r.syncDirectory("remove", { room, relay_url: origin });
      // Reset the throttle so a later re-list upserts without waiting.
      r.lastDirectoryKey = null;
      r.lastDirectoryUpsertAt = null;
    } else if (body.listed === true && isValidDirectoryTag(body.tag)) {
      const directoryKey = `${packet.status}|${nowPlayingFrom(packet.artist, packet.title)}|${body.tag}`;
      const throttled =
        r.lastDirectoryKey === directoryKey &&
        r.lastDirectoryUpsertAt !== null &&
        now - r.lastDirectoryUpsertAt < 30_000;
      if (!throttled) {
        await r.syncDirectory("upsert", {
          room,
          tag: body.tag,
          verified: true,
          listeners: r.totalListeners(now),
          started_at: packet.started_at,
          status: packet.status,
          now_playing: nowPlayingFrom(packet.artist, packet.title),
          relay_url: origin,
        });
        r.lastDirectoryKey = directoryKey;
        r.lastDirectoryUpsertAt = now;
      }
    }
    return jsonResponse({ ...packet, listeners: r.totalListeners(now) });
  }
