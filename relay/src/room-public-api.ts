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
  type ReactionBroadcast,
  type RoomMode,
  type RoomStatePacket,
  type RelayTier,
  type RoomStatus,
  type SuggestionForward,
} from "../../shared/protocol.ts";
import { verifySupporterPass } from "../../shared/supporter-pass.js";
import { DISCORD_POST_COOLDOWN_MS, STREAMSYNC_WEB_ORIGIN } from "./constants.ts";
import { CORS_HEADERS, jsonResponse, randomSuggestionId, sanitizeForDiscordText, toSingleLine } from "./util.ts";
import {
  clampMinTip,
  ensureQueueSchema,
  normalizeQueueMode,
  normalizeTipCents,
  normalizeTipId,
  queuePriorityFor,
  recordTip,
  sendSkipHint,
  tipSeen,
} from "./paid-queue.ts";
import type { RoomDurableObject } from "./room.ts";

  /**
   * v2.2: post a "Now Playing" embed to the room's Discord webhook when a live
   * host changes tracks (10s per-room cooldown). Fully non-blocking and
   * best-effort — a failed or slow webhook never affects the publish response,
   * and `allowed_mentions.parse: []` plus `@`-stripped text mean song titles
   * can never ping anyone.
   */
export async function maybePostDiscordEmbed(r: RoomDurableObject, 
    room: string,
    packet: RoomStatePacket,
    prev: RoomStatePacket | null,
  ): Promise<void> {
    if (packet.status !== "live") return;
    const videoId = packet.video_id;
    if (!videoId || videoId === prev?.video_id) return; // only on track change

    let webhookUrl: string | null = null;
    try {
      webhookUrl = (await r.ctx.storage.get<string>("webhook_url")) ?? null;
    } catch {
      return;
    }
    if (!webhookUrl || !isValidDiscordWebhookUrl(webhookUrl)) return;

    const now = Date.now();
    let lastPostAt = 0;
    try {
      lastPostAt = (await r.ctx.storage.get<number>("last_discord_post_at")) ?? 0;
    } catch {
      lastPostAt = 0;
    }
    if (now - lastPostAt < DISCORD_POST_COOLDOWN_MS) return; // per-room cooldown
    try {
      await r.ctx.storage.put("last_discord_post_at", now);
    } catch {
      // Cooldown bookkeeping failed; still attempt the post.
    }

    const title = sanitizeForDiscordText(packet.title) || "Unknown title";
    const artist = sanitizeForDiscordText(packet.artist);
    const joinUrl = `${STREAMSYNC_WEB_ORIGIN}/?room=${encodeURIComponent(room)}`;
    const accentHex =
      typeof packet.accent_color === "string" && /^#[0-9a-fA-F]{6}$/.test(packet.accent_color)
        ? packet.accent_color
        : null;
    const payload = {
      username: "StreamSync",
      // Never parse mentions: track text cannot ping or role-mention anyone.
      allowed_mentions: { parse: [] as string[] },
      embeds: [
        {
          title: `🎵 Now Playing: ${title}`,
          description: artist
            ? `Artist: **${artist}**\n[Listen in Sync](${joinUrl})`
            : `[Listen in Sync](${joinUrl})`,
          color: accentHex ? parseInt(accentHex.slice(1), 16) : 0x5865f2,
          thumbnail: { url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` },
        },
      ],
    };
    const task = fetch(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then((res) => {
        if (!res.ok && res.body) void res.body.cancel().catch(() => {});
      })
      .catch(() => {
        // Webhook delivery is best-effort; never surface errors to the host.
      });
    r.defer(task);
  }

  /** v2.2: best-effort suggestion stat surfaced by GET /room/:id/next. */
export async function bumpSuggestionCount(r: RoomDurableObject, ): Promise<void> {
    try {
      const count = (await r.ctx.storage.get<number>("suggestion_count")) ?? 0;
      await r.ctx.storage.put("suggestion_count", count + 1);
    } catch {
      // Stats are best-effort.
    }
  }

  /**
   * v2.2: public chat-bot endpoint (Nightbot/StreamElements/Fossabot/Carl-bot).
   * `GET /room/:id/next` returns now-playing + up-next as JSON, or a single
   * plain-text line with `?format=text`. Cached 3s at the edge; never exposes
   * the webhook URL or any host credential.
   */
export async function handleNextHttp(r: RoomDurableObject, request: Request, room: string): Promise<Response> {
    const row = r.getRoomRow(room);
    const now = Date.now();
    let packet: RoomStatePacket | null = null;
    if (row && row.live_expires_at > now) {
      try {
        packet = JSON.parse(row.state_json) as RoomStatePacket;
      } catch {
        packet = null;
      }
    }
    const live = packet !== null && packet.status !== "idle";
    const joinUrl = `${STREAMSYNC_WEB_ORIGIN}/?room=${encodeURIComponent(room)}`;
    const nowPlaying =
      live && packet
        ? { video_id: packet.video_id ?? "", title: packet.title ?? null, artist: packet.artist ?? null }
        : null;
    const queue = packet?.queue ?? [];
    const head = queue.length > 0 ? queue[0]! : null;
    const upNext = head ? { video_id: head.video_id, title: head.title ?? null, artist: head.artist ?? null } : null;
    let suggestionCount = 0;
    try {
      suggestionCount = (await r.ctx.storage.get<number>("suggestion_count")) ?? 0;
    } catch {
      suggestionCount = 0;
    }

    if (new URL(request.url).searchParams.get("format") === "text") {
      let line: string;
      if (live && nowPlaying) {
        const title = sanitizeForDiscordText(nowPlaying.title) || "Unknown title";
        const artist = sanitizeForDiscordText(nowPlaying.artist);
        const nextTitle = upNext ? sanitizeForDiscordText(upNext.title) : "";
        line = `Now Playing: ${title}${artist ? ` by ${artist}` : ""}${nextTitle ? ` | Up Next: ${nextTitle}` : ""} | Join: ${joinUrl}`;
      } else {
        line = `StreamSync room ${room} is offline.`;
      }
      return new Response(toSingleLine(line), {
        headers: {
          "content-type": "text/plain; charset=utf-8",
          ...CORS_HEADERS,
          "cache-control": "public, max-age=3",
        },
      });
    }

    return jsonResponse(
      {
        live,
        room,
        now_playing: nowPlaying,
        up_next: upNext,
        queue_count: queue.length,
        suggestion_count: suggestionCount,
        join_url: joinUrl,
      },
      200,
      { "cache-control": "public, max-age=3" },
    );
  }

  /**
   * v2.2: host-authenticated queue add over HTTP (Streamer.bot/SAMMI/chat-bot
   * bridges that cannot hold a WebSocket). `Authorization: Bearer <relay_key>`
   * must match the room's claim; body is `{ "video_id": "<11-char id>",
   * "title"?: "...", "artist"?: "...", "duration_s"?: number }`. Enforces
   * QUEUE_MAX_ITEMS and the host's max_queue_duration_s cap like the socket
   * path (hosts bypass rate limits and allow_queue, matching handleQueueAdd).
   * v2.3: when the room runs a paid queue, webhook adds must carry `tip_id`
   * (idempotency key — replays get 409 DUPLICATE_TIP) and `tip_cents` ≥
   * `min_tip`; below-minimum tips are rejected with `tip_below_minimum`.
   */
export async function handleQueueAddHttp(r: RoomDurableObject, request: Request, room: string): Promise<Response> {
    const auth = request.headers.get("Authorization") ?? "";
    const bearer = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim();
    if (!bearer) return jsonResponse({ error: "missing_relay_key" }, 401);

    const claim = r.getClaim(room);
    if (!claim || claim.claim_expires_at <= Date.now()) return jsonResponse({ error: "room_not_claimed" }, 404);
    const bearerHash = await sha256OfKey(bearer);
    if (bearerHash !== claim.host_key_sha256) return jsonResponse({ error: "invalid_relay_key" }, 403);

    let body: { video_id?: unknown; title?: unknown; artist?: unknown; duration_s?: unknown; tip_id?: unknown; tip_cents?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return jsonResponse({ error: "invalid_json" }, 400);
    }
    if (!isValidVideoId(body.video_id)) return jsonResponse({ error: "invalid_video_id" }, 400);

    // Hosts bypass allow_queue and rate limits, but the length cap still
    // applies when a duration is supplied (same rule as handleQueueAdd).
    let maxQueueDurationS = 0;
    let paidQueue = false;
    let minTip = 0;
    let queueModeRaw: unknown;
    const stateRow = r.getRoomRow(room);
    if (stateRow) {
      try {
        const statePacket = JSON.parse(stateRow.state_json) as RoomStatePacket;
        maxQueueDurationS = statePacket?.max_queue_duration_s ?? 0;
        paidQueue = statePacket?.paid_queue === true;
        minTip = clampMinTip(statePacket?.min_tip);
        queueModeRaw = statePacket?.queue_mode;
      } catch {
        // Unreadable state: no cap info available, allow the add.
      }
    }
    // v2.3: idempotent migration so tip_dedup / priority exist before use.
    ensureQueueSchema(r.ctx.storage.sql);
    const tipId = normalizeTipId(body.tip_id);
    if (tipId && tipSeen(r, tipId)) return jsonResponse({ error: "DUPLICATE_TIP" }, 409);
    if (paidQueue) {
      const tipCents = normalizeTipCents(body.tip_cents);
      if (!tipId || tipCents < 0) return jsonResponse({ error: "tip_required", min_tip: minTip }, 400);
      if (tipCents < minTip) return jsonResponse({ error: "tip_below_minimum", min_tip: minTip }, 400);
    }
    if (
      maxQueueDurationS > 0 &&
      typeof body.duration_s === "number" &&
      Number.isFinite(body.duration_s) &&
      body.duration_s > maxQueueDurationS
    ) {
      return jsonResponse({ error: "queue_too_long" }, 409);
    }

    const count = r.ctx.storage.sql
      .exec<{ count: number }>("SELECT COUNT(*) AS count FROM room_queue")
      .toArray()[0];
    if ((count?.count ?? 0) >= QUEUE_MAX_ITEMS) return jsonResponse({ error: "queue_full" }, 409);

    const id = randomSuggestionId();
    r.ctx.storage.sql.exec(
      "INSERT INTO room_queue (id, video_id, title, artist, added_by, votes, added_at, priority) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7)",
      id,
      body.video_id,
      typeof body.title === "string" && body.title.trim().length > 0 ? body.title.trim().slice(0, 200) : null,
      typeof body.artist === "string" && body.artist.trim().length > 0 ? body.artist.trim().slice(0, 200) : null,
      "host",
      Date.now(),
      queuePriorityFor(normalizeQueueMode(queueModeRaw)),
    );
    // v2.3: record the tipId (whenever supplied) so replays are rejected.
    if (tipId) recordTip(r, tipId, room);
    // v2.3 "skip" mode: nudge the host plugin to drop the current track.
    if (normalizeQueueMode(queueModeRaw) === "skip") sendSkipHint(r, id, body.video_id);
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
