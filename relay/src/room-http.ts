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
import { UNUSED_CLAIM_TTL_MS, POLL_LISTENER_TTL_MS, POLL_BUCKET_MS } from "./constants.ts";
import { CORS_HEADERS, jsonResponse, directoryStub } from "./util.ts";
import { invalidateDirectoryCache } from "./directory-cache.ts";
import type { RoomDurableObject } from "./room.ts";


export async function handleClaim(r: RoomDurableObject, request: Request, room: string): Promise<Response> {
    let body: { host_key_sha256?: unknown; relay_key?: unknown; discord_webhook_url?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return jsonResponse({ error: "invalid_json" }, 400);
    }
    let hostKeyHash: string | null = null;
    if (typeof body.host_key_sha256 === "string" && /^[0-9a-f]{64}$/.test(body.host_key_sha256)) {
      hostKeyHash = body.host_key_sha256.toLowerCase();
    } else if (typeof body.relay_key === "string" && body.relay_key.length > 0) {
      hostKeyHash = await sha256OfKey(body.relay_key);
    }
    if (!hostKeyHash) return jsonResponse({ error: "host_key_sha256_or_relay_key_required" }, 400);

    // v2.2: optional Discord webhook URL supplied at claim time. An empty
    // string clears a stored URL; anything else must pass strict validation
    // (SSRF prevention). Stored separately — never part of room state.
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

    const now = Date.now();
    const existing = r.getClaim(room);
    if (existing && existing.claim_expires_at > now && existing.host_key_sha256 !== hostKeyHash) {
      return jsonResponse({ error: "room_claimed" }, 409);
    }
    if (!existing) {
      r.ctx.storage.sql.exec(
        "INSERT INTO claims (room, host_key_sha256, created_at, last_live_at, claim_expires_at) VALUES (?1, ?2, ?3, NULL, ?4)",
        room,
        hostKeyHash,
        now,
        now + UNUSED_CLAIM_TTL_MS,
      );
    }
    const claim = r.getClaim(room)!;
    await r.scheduleAlarm(claim.claim_expires_at);
    // v1.9: a fresh claim means the host is back — cancel any disconnect grace.
    await r.cancelHostGrace();
    // v2.2: persist (or clear) the webhook URL only after the claim succeeded.
    if (clearWebhook) {
      await r.ctx.storage.delete("webhook_url");
    } else if (webhookUrl) {
      await r.ctx.storage.put("webhook_url", webhookUrl);
    }
    return jsonResponse({ v: 1, room, claim_expires_at: claim.claim_expires_at, created_at: claim.created_at });
  }


export async function syncDirectory(r: RoomDurableObject, 
    action: "upsert" | "remove",
    body: Record<string, unknown>,
  ): Promise<void> {
    const stub = directoryStub(r.env);
    if (!stub) return;
    try {
      const res = await stub.fetch(
        new Request(`https://directory.internal/directory/${action}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );

      if (res.ok && typeof body.relay_url === "string" && body.relay_url) {
        invalidateDirectoryCache(body.relay_url);
      }
    } catch {
      // Directory sync is best-effort; TTL removes stale listings.
    }
  }


export async function handlePing(r: RoomDurableObject, request: Request, room: string): Promise<Response> {
    let body: Record<string, unknown> = {};
    const text = await request.text();
    if (text.trim().length > 0) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
          body = parsed as Record<string, unknown>;
        }
      } catch {
        return jsonResponse({ error: "invalid_json" }, 400);
      }
    }

    const pickId = (value: unknown): string | null =>
      typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
    const explicitId =
      pickId(body.listener_id) ??
      pickId(body.listenerId) ??
      pickId(body.listener) ??
      pickId(body.client_id) ??
      pickId(body.clientId) ??
      pickId(body.id) ??
      pickId(request.headers.get("x-listener-id")) ??
      pickId(request.headers.get("x-client-id"));
    const ip =
      request.headers.get("cf-connecting-ip")?.trim() ||
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "anonymous";
    const listener = await sha256OfKey(`poll:${room}:${explicitId ?? ip}`);

    const now = Date.now();
    const bucket = Math.floor(now / POLL_BUCKET_MS);
    const expiresAt = now + POLL_LISTENER_TTL_MS;
    const sql = r.ctx.storage.sql;
    const existing = sql
      .exec<{ bucket: number; expires_at: number }>(
        "SELECT bucket, expires_at FROM poll_listeners WHERE listener = ?1",
        listener,
      )
      .toArray()[0];
    if (!existing) {
      sql.exec(
        "INSERT INTO poll_listeners (listener, bucket, expires_at) VALUES (?1, ?2, ?3)",
        listener,
        bucket,
        expiresAt,
      );
    } else if (existing.bucket !== bucket || existing.expires_at <= now) {
      // Only write again when the 90s bucket rolls over (or a stale row expired).
      sql.exec(
        "UPDATE poll_listeners SET bucket = ?2, expires_at = ?3 WHERE listener = ?1",
        listener,
        bucket,
        expiresAt,
      );
    }
    await r.scheduleAlarm(expiresAt);
    return jsonResponse({ ok: true, listeners: r.totalListeners(now) });
  }


export function handleStateJson(r: RoomDurableObject, room: string, origin: string): Response {
    const row = r.getRoomRow(room);
    if (row && row.live_expires_at > Date.now()) {
      return new Response(row.state_json, {
        // v2.3 edge-cache scaling: 2s fresh window + 3s stale-while-revalidate
        // lets the CDN serve slightly old state while refreshing in background.
        headers: { "content-type": "application/json", ...CORS_HEADERS, "cache-control": "public, max-age=2, stale-while-revalidate=3" },
      });
    }
    return jsonResponse(r.idlePacket(room, origin, row?.seq ?? 0));
  }
