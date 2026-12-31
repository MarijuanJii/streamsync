import {
  DESKTOP_EXCLUSIVE_REACTIONS,
  MIN_PLUGIN_VERSION,
  PROTOCOL_VERSION,
  PWA_SPICY_REACTIONS,
  QUEUE_MAX_ITEMS,
  RELAY_VERSION,
  deriveRelayKey,
  isValidAccentColor,
  isValidDirectoryTag,
  isValidDiscordWebhookUrl,
  isValidReaction,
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
  type QueueMode,
  type ReactionBroadcast,
  type RoomMode,
  type RoomStatePacket,
  type RelayTier,
  type RoomStatus,
  type SuggestionForward,
} from "../../shared/protocol.ts";
import { verifySupporterPass } from "../../shared/supporter-pass.js";
import { QUEUE_ADD_MIN_INTERVAL_MS, QUEUE_VOTE_MIN_INTERVAL_MS } from "./constants.ts";
import { jsonResponse, randomSuggestionId, sanitizeSender } from "./util.ts";
import {
  ensureQueueSchema,
  normalizeQueueMode,
  normalizeTipCents,
  normalizeTipId,
  queuePriorityFor,
  recordTip,
  sendSkipHint,
  tipSeen,
} from "./paid-queue.ts";
import type { WebSocketLike } from "./types.ts";
import type { RoomSocketAttachment } from "./room-types.ts";
import type { RoomDurableObject } from "./room.ts";

/** Best-effort JSON frame to a socket (no-op when it died mid-handling). */
function sendWsError(ws: WebSocketLike, payload: unknown): void {
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // Socket died between validation and reply.
  }
}

  /**
   * Listener queue add (v1.4): validate the video id, rate-limit (1 per 5s
   * per socket), require a live room with `allow_queue` — or an authenticated
   * host socket — cap the queue at QUEUE_MAX_ITEMS, persist, then broadcast
   * the updated packet to every socket in the room.
   * v1.7: when the client supplies `duration_s` and the host published a
   * positive `max_queue_duration_s`, tracks longer than the cap are rejected
   * with a `queue_too_long` error (items of unknown duration are allowed).
   * v2.3: paid queue — when the room has `paid_queue` on, listener adds must
   * carry `tip_id` (idempotency key) and `tip_cents` ≥ `min_tip`; a replayed
   * tip is rejected with `duplicate_tip`. Hosts bypass the paid gate.
   */
export function handleQueueAdd(r: RoomDurableObject, 
    ws: WebSocketLike,
    videoId: unknown,
    title: unknown,
    artist: unknown,
    durationS: unknown,
    sender: unknown,
    tipIdRaw?: unknown,
    tipCentsRaw?: unknown,
  ): void {
    if (!isValidVideoId(videoId)) return;
    const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
    if (!att) return;
    // v2.3: idempotent migration so tip_dedup / priority exist before use.
    ensureQueueSchema(r.ctx.storage.sql);

    const now = Date.now();
    // Hosts are trusted room owners and may bulk-import a whole tracklist, so
    // they skip the per-socket add interval; listeners stay rate limited.
    if (att.role !== "host" && now - (att.last_queue_add_at ?? 0) < QUEUE_ADD_MIN_INTERVAL_MS) {
      return; // rate limited
    }
    att.last_queue_add_at = now;
    ws.serializeAttachment(att);

    const isHost = att.role === "host";
    const tipId = normalizeTipId(tipIdRaw);
    let queueMode: QueueMode = "queue";
    // v2.3: tipId replay defense — a processed tip is never queued twice.
    if (tipId && tipSeen(r, tipId)) {
      sendWsError(ws, { type: "error", error: "duplicate_tip" });
      return;
    }
    let maxQueueDurationS = 0;
    if (!isHost) {
      const row = r.getRoomRow(att.room);
      if (!row || row.live_expires_at <= now) return; // host is not live
      let packet: RoomStatePacket | null = null;
      try {
        packet = JSON.parse(row.state_json) as RoomStatePacket;
      } catch {
        packet = null;
      }
      if (packet?.allow_queue !== true) return; // host has not opted in
      maxQueueDurationS = packet?.max_queue_duration_s ?? 0;
      queueMode = normalizeQueueMode(packet?.queue_mode);
      // v2.3 paid queue: listener adds require a tip of at least min_tip cents.
      if (packet?.paid_queue === true) {
        const minTip = packet.min_tip ?? 0;
        const tipCents = normalizeTipCents(tipCentsRaw);
        if (!tipId || tipCents < 0) {
          sendWsError(ws, { type: "error", error: "tip_required", min_tip: minTip });
          return;
        }
        if (tipCents < minTip) {
          sendWsError(ws, { type: "error", error: "tip_below_minimum", min_tip: minTip });
          return;
        }
      }
    } else {
      // Hosts bypass allow_queue and the paid gate, but the length cap still
      // applies when known.
      const row = r.getRoomRow(att.room);
      if (row) {
        try {
          const packet = JSON.parse(row.state_json) as RoomStatePacket;
          maxQueueDurationS = packet?.max_queue_duration_s ?? 0;
          queueMode = normalizeQueueMode(packet?.queue_mode);
        } catch {
          // Unreadable state: no cap info available, allow the add.
        }
      }
    }
    if (
      maxQueueDurationS > 0 &&
      typeof durationS === "number" &&
      Number.isFinite(durationS) &&
      durationS > maxQueueDurationS
    ) {
      try {
        ws.send(JSON.stringify({ type: "error", error: "queue_too_long" }));
      } catch {
        // Socket died between validation and reply.
      }
      return;
    }

    const count = r.ctx.storage.sql
      .exec<{ count: number }>("SELECT COUNT(*) AS count FROM room_queue")
      .toArray()[0];
    if ((count?.count ?? 0) >= QUEUE_MAX_ITEMS) return; // queue is full

    const id = randomSuggestionId();
    r.ctx.storage.sql.exec(
      "INSERT INTO room_queue (id, video_id, title, artist, added_by, votes, added_at, priority) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7)",
      id,
      videoId,
      typeof title === "string" && title.trim().length > 0 ? title.trim().slice(0, 200) : null,
      typeof artist === "string" && artist.trim().length > 0 ? artist.trim().slice(0, 200) : null,
      sanitizeSender(sender),
      now,
      queuePriorityFor(queueMode),
    );
    // v2.3: record the tipId (whenever supplied) so replays are rejected.
    if (tipId) recordTip(r, tipId, att.room);
    // v2.3 "skip" mode: nudge the host plugin to drop the current track.
    if (queueMode === "skip") sendSkipHint(r, id, videoId);
    r.publishQueueUpdate(att.room);
  }

  /**
   * Listener queue vote (v1.4): toggle this socket's upvote on an item
   * (+1 then −1, once each per socket). Rate-limited to 1 per 500ms; requires
   * a live room with `allow_queue`. Voted ids live in the socket attachment,
   * so votes reset when a listener reconnects.
   */
export function handleQueueVote(r: RoomDurableObject, ws: WebSocketLike, id: unknown): void {
    if (typeof id !== "string" || id.length === 0 || id.length > 64) return;
    const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
    if (!att) return;

    const now = Date.now();
    if (now - (att.last_queue_vote_at ?? 0) < QUEUE_VOTE_MIN_INTERVAL_MS) return; // rate limited
    att.last_queue_vote_at = now;
    ws.serializeAttachment(att);

    const row = r.getRoomRow(att.room);
    if (!row || row.live_expires_at <= now) return; // host is not live
    let packet: RoomStatePacket | null = null;
    try {
      packet = JSON.parse(row.state_json) as RoomStatePacket;
    } catch {
      packet = null;
    }
    if (packet?.allow_queue !== true) return; // host has not opted in

    const item = r.ctx.storage.sql
      .exec<{ id: string; votes: number | null }>("SELECT id, votes FROM room_queue WHERE id = ?1", id)
      .toArray()[0];
    if (!item) return; // stale vote for a removed item

    const voted = new Set(Array.isArray(att.voted) ? att.voted : []);
    let delta: number;
    if (voted.has(id)) {
      voted.delete(id);
      delta = -1;
    } else {
      voted.add(id);
      delta = 1;
    }
    // Keep the attachment serializable and bounded.
    att.voted = Array.from(voted).slice(-500);
    ws.serializeAttachment(att);

    r.ctx.storage.sql.exec(
      "UPDATE room_queue SET votes = ?2 WHERE id = ?1",
      id,
      Math.max(0, (item.votes ?? 0) + delta),
    );
    r.publishQueueUpdate(att.room);
  }

  /**
   * Host queue remove (v1.4, extended v1.7): only an authenticated host socket
   * may remove a queue item; matched by row `id` or by `video_id`. The updated
   * packet is broadcast to every socket in the room.
   */
export function handleQueueRemove(r: RoomDurableObject, ws: WebSocketLike, id: unknown, videoId: unknown): void {
    const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
    if (!att || att.role !== "host") return; // host auth required
    const rowId = typeof id === "string" && id.length > 0 && id.length <= 64 ? id : null;
    const vid = isValidVideoId(videoId) ? videoId : null;
    if (rowId) {
      r.ctx.storage.sql.exec("DELETE FROM room_queue WHERE id = ?1", rowId);
    } else if (vid) {
      r.ctx.storage.sql.exec("DELETE FROM room_queue WHERE video_id = ?1", vid);
    }
    r.publishQueueUpdate(att.room);
  }

  /**
   * v1.7: host-authenticated queue remove over HTTP, for hosts that cannot keep
   * a WebSocket open. `Authorization: Bearer <relay_key>` must match the room's
   * claim; body is `{ "id": "<queue row id>" }` or `{ "video_id": "<11-char id>" }`.
   */
export async function handleQueueRemoveHttp(r: RoomDurableObject, request: Request, room: string): Promise<Response> {
    const auth = request.headers.get("Authorization") ?? "";
    const bearer = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim();
    if (!bearer) return jsonResponse({ error: "missing_relay_key" }, 401);

    const claim = r.getClaim(room);
    if (!claim || claim.claim_expires_at <= Date.now()) return jsonResponse({ error: "room_not_claimed" }, 404);
    const bearerHash = await sha256OfKey(bearer);
    if (bearerHash !== claim.host_key_sha256) return jsonResponse({ error: "invalid_relay_key" }, 403);

    let body: { id?: unknown; video_id?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return jsonResponse({ error: "invalid_json" }, 400);
    }
    const rowId = typeof body.id === "string" && body.id.length > 0 && body.id.length <= 64 ? body.id : null;
    const vid = isValidVideoId(body.video_id) ? body.video_id : null;
    if (!rowId && !vid) return jsonResponse({ error: "id_or_video_id_required" }, 400);

    if (rowId) {
      r.ctx.storage.sql.exec("DELETE FROM room_queue WHERE id = ?1", rowId);
    } else if (vid) {
      r.ctx.storage.sql.exec("DELETE FROM room_queue WHERE video_id = ?1", vid);
    }
    r.publishQueueUpdate(room);

    const row = r.getRoomRow(room);
    let packet: RoomStatePacket | null = null;
    if (row) {
      try {
        packet = JSON.parse(row.state_json) as RoomStatePacket;
      } catch {
        packet = null;
      }
    }
    return jsonResponse(packet ?? { ok: true, room });
  }
