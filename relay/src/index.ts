/**
 * StreamSync relay: Cloudflare Worker + SQLite-backed Durable Objects
 * (SPEC.md §1/§3 + Phase 2A public directory):
 *   POST /rooms/:room/claim       — claim a room with a host-key hash
 *   POST /rooms/:room/state       — host publish (Bearer <relay_key>)
 *   POST /rooms/:room/queue-remove — host queue remove over HTTP (Bearer <relay_key>)
 *   GET  /rooms/:room/state.json  — polling / fallback reads
 *   GET  /rooms/:room/ws          — WebSocket Hibernation + RTT ping/pong + suggestions + reactions + Up-Next Queue
 *   POST /rooms/:room/ping        — polling-listener presence bucket
 *   POST /directory/checkin       — Community Relay directory heartbeat
 *   GET  /directory.json          — public directory payload (cached 15s)
 * v2.2 chat-bot + queue API (singular /room/ paths on purpose):
 *   GET  /room/:id/next           — public now-playing JSON or ?format=text line
 *   POST /room/:id/queue          — host-authenticated queue add (Bearer <relay_key>)
 * No plugin UI or MediaSession helper here.
 */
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
import type { Env } from "./types.ts";
import { createQuotaGuard, DAILY_SOFT_CAP } from "./quota-guard.ts";
import type { QuotaDecision, QuotaGuard } from "./quota-guard.ts";
import { CORS_HEADERS, directoryStub, jsonResponse, tierOf } from "./util.ts";
import { claimAllowed } from "./claim-limit.ts";
import { revokedSupporterIds } from "./supporter-slots.ts";
import { defaultCache, directoryCacheKey, invalidateDirectoryCache } from "./directory-cache.ts";
import type { ExecutionContextLike } from "./directory-cache.ts";

// Pass-4 re-exports: the Durable Object classes and structural types remain
// importable from the entry module (wrangler bindings + tests resolve here).
export { RoomDurableObject } from "./room.ts";
export { DirectoryDurableObject } from "./directory.ts";
export type {
  SqlStorage,
  DurableObjectStateLike,
  WebSocketLike,
  DurableObjectNamespaceLike,
  Env,
} from "./types.ts";

// ---------------------------------------------------------------------------
// Daily public-request quota (StreamSync Pass 4). Counts live in a module-level
// Map so they persist across requests within an isolate; the guard is only
// recreated when RELAY_DAILY_SOFT_CAP changes, reusing the same store. Valid
// supporter passes bypass the cap without consuming budget.
// ---------------------------------------------------------------------------
const quotaStore = new Map<string, number>();
let quotaCap = DAILY_SOFT_CAP;
let quotaGuard: QuotaGuard = createQuotaGuard({ softCap: quotaCap, store: quotaStore });

function guardFor(env: Env): QuotaGuard {
  const parsed = Number.parseInt(env.RELAY_DAILY_SOFT_CAP ?? "", 10);
  const cap = Number.isFinite(parsed) && parsed > 0 ? parsed : DAILY_SOFT_CAP;
  if (cap !== quotaCap) {
    quotaCap = cap;
    quotaGuard = createQuotaGuard({ softCap: cap, store: quotaStore });
  }
  return quotaGuard;
}

function quotaLimitedResponse(decision: QuotaDecision): Response {
  const resetsUtc = new Date(Date.now() + decision.retryAfterSec * 1_000).toISOString().slice(0, 10);
  return jsonResponse({ error: "daily_quota_exceeded", limit: quotaCap, resets_utc: resetsUtc }, 429);
}

/**
 * Quota gate for public unauthenticated read routes. A verified ?pass= marks
 * the request as supporter (bypass, no budget consumed); anything else counts
 * against the daily soft cap. Returns null when the request may proceed.
 */
async function enforcePublicQuota(url: URL, env: Env): Promise<Response | null> {
  let isSupporter = false;
  const passToken = url.searchParams.get("pass");
  if (passToken) {
    try {
      const result = await verifySupporterPass(passToken, { revokedIds: revokedSupporterIds(env) });
      isSupporter = result.ok === true;
    } catch {
      isSupporter = false;
    }
  }
  const decision = guardFor(env).tryConsume(isSupporter);
  return decision.ok ? null : quotaLimitedResponse(decision);
}

async function handleDirectoryJson(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const cacheKey = directoryCacheKey(url.origin);
  const cache = defaultCache();
  if (cache) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) return hit;
    } catch {
      // Cache API unavailable in this runtime.
    }
  }
  const stub = directoryStub(env);
  if (!stub) return jsonResponse({ error: "directory_unavailable" }, 503);
  const res = await stub.fetch(request);
  if (cache && res.ok) {
    try {
      await cache.put(cacheKey, res.clone());
    } catch {
      // Best-effort edge cache; response still carries Cache-Control.
    }
  }
  return res;
}
export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContextLike): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    const url = new URL(request.url);
    if (url.pathname === "/healthz") return jsonResponse({ ok: true, tier: tierOf(env) });
    // Dead-man's-switch probe target for clients (see shared/supporter-pass.js).
    if (url.pathname === "/probe") return jsonResponse({ ok: true, relay: RELAY_VERSION, tier: tierOf(env) });

    if (url.pathname === "/directory.json") {
      if (request.method !== "GET") return jsonResponse({ error: "method_not_allowed" }, 405);
      const limited = await enforcePublicQuota(url, env);
      if (limited) return limited;
      return handleDirectoryJson(request, env);
    }
    if (url.pathname === "/directory/checkin") {
      if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
      const stub = directoryStub(env);
      if (!stub) return jsonResponse({ error: "directory_unavailable" }, 503);
      const res = await stub.fetch(request);
      if (res.ok) invalidateDirectoryCache(url.origin, ctx);
      return res;
    }
    // v2.3: signed primary-directory registration + introspection (federation).
    if (url.pathname === "/directory/primary") {
      const stub = directoryStub(env);
      if (!stub) return jsonResponse({ error: "directory_unavailable" }, 503);
      const res = await stub.fetch(request);
      if (res.ok) invalidateDirectoryCache(url.origin, ctx);
      return res;
    }

    // v2.2: public chat-bot endpoint + host-authenticated queue API (singular
    // /room/ paths, routed straight to the room DO).
    const roomApi = /^\/room\/([^/]+)\/(next|queue)$/.exec(url.pathname);
    if (roomApi) {
      const room = validRoomId(decodeURIComponent(roomApi[1]!));
      if (!room) return jsonResponse({ error: "invalid_room" }, 400);
      if (roomApi[2] === "next" && request.method === "GET") {
        const limited = await enforcePublicQuota(url, env);
        if (limited) return limited;
      }
      return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request);
    }

    const match = /^\/rooms\/([^/]+)\/(claim|state|state\.json|ws|ping|queue-remove)$/.exec(url.pathname);
    if (!match) return jsonResponse({ error: "not_found" }, 404);
    const room = validRoomId(decodeURIComponent(match[1]!));
    if (!room) return jsonResponse({ error: "invalid_room" }, 400);

    // New claims are rate-limited per IP (3/hour); re-claims by the owner are not new claims.
    if (match[2] === "claim" && request.method === "POST") {
      if (!(await claimAllowed(request))) {
        return jsonResponse({ error: "claim_rate_limited" }, 429);
      }
      return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request);
    }

    const stub = env.ROOMS.get(env.ROOMS.idFromName(room));
    // Pass-4 daily quota: public read routes (polling + WS handshake) are gated.
    if ((match[2] === "state.json" || match[2] === "ws") && request.method === "GET") {
      const limited = await enforcePublicQuota(url, env);
      if (limited) return limited;
    }
    if (match[2] === "state" && request.method === "POST") {
      let touchesDirectory = false;
      try {
        const body = (await request.clone().json()) as { listed?: unknown; status?: unknown };
        touchesDirectory = body.listed === true || body.listed === false || body.status === "idle";
      } catch {
        // Let the Room Durable Object return invalid_json.
      }
      const res = await stub.fetch(request);
      if (touchesDirectory && res.ok) invalidateDirectoryCache(url.origin, ctx);
      return res;
    }
    return stub.fetch(request);
  },
};
// Re-exported so hosts/tests can derive the expected Bearer credential.
export { deriveRelayKey };
