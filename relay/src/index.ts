/**
 * StreamSync relay: Cloudflare Worker + one SQLite-backed Durable Object
 * per room (SPEC.md §1/§3). Phase 1 only:
 *   POST /rooms/:room/claim       — claim a room with a host-key hash
 *   POST /rooms/:room/state       — host publish (Bearer <relay_key>)
 *   GET  /rooms/:room/state.json  — polling / fallback reads
 *   GET  /rooms/:room/ws          — WebSocket Hibernation + RTT ping/pong
 * No public directory, plugin UI, or MediaSession helper here.
 */
import {
  MIN_PLUGIN_VERSION,
  PROTOCOL_VERSION,
  RELAY_VERSION,
  deriveRelayKey,
  sha256OfKey,
  validRoomId,
  type HostStatePublish,
  type RoomMode,
  type RoomStatePacket,
  type RelayTier,
} from "../../shared/protocol";

const LIVE_TTL_MS = 60_000; // wipe live state 60s after last heartbeat
const UNUSED_CLAIM_TTL_MS = 24 * 60 * 60 * 1_000;
const ACTIVE_CLAIM_TTL_MS = 90 * 24 * 60 * 60 * 1_000;
const FREE_WS_LIMIT = 150;
const FREE_WS_RESUME = 110;
const POLL_INTERVAL_MS = 3_000;

// Minimal structural types for the DO APIs we use (avoids a hard dependency
// on @cloudflare/workers-types for `tsc --noEmit` in a bare checkout).
export interface SqlStorage {
  exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): Iterable<T> & { toArray(): T[] };
}
export interface DurableObjectStateLike {
  storage: {
    sql: SqlStorage;
    getAlarm(): Promise<number | null>;
    setAlarm(scheduledTime: number | number | Date): Promise<void>;
    deleteAlarm(): Promise<void>;
  };
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
  acceptWebSocket(ws: unknown, sockets?: unknown[]): void;
  getWebSockets(): WebSocketLike[];
  setWebSocketAutoResponse?: (autoResponse: { request: string; response: string }) => void;
}
export interface WebSocketLike {
  send(message: string): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}
export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}
export interface Env {
  ROOMS: DurableObjectNamespaceLike;
  RELAY_TIER?: string;
}

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "Authorization, Content-Type",
};

function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...CORS_HEADERS, ...extraHeaders },
  });
}

function tierOf(env: Env): RelayTier {
  return env.RELAY_TIER === "paid" ? "paid" : "free"; // default RELAY_TIER = "free"
}

// Claim rate limiting (SPEC.md §2): max 3 new claims/hour/IP, IP hashed
// ephemerally in memory, never logged or persisted.
const CLAIM_WINDOW_MS = 60 * 60 * 1_000;
const CLAIM_MAX_PER_WINDOW = 3;
const claimBuckets = new Map<string, { count: number; windowStart: number }>();
const ipHashCache = new Map<string, string>();

async function hashIp(ip: string): Promise<string> {
  const cached = ipHashCache.get(ip);
  if (cached) return cached;
  const hashed = await sha256OfKey(`claim:${ip}`);
  ipHashCache.set(ip, hashed);
  return hashed;
}

async function claimAllowed(request: Request): Promise<boolean> {
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const key = await hashIp(ip);
  const now = Date.now();
  const bucket = claimBuckets.get(key);
  if (!bucket || now - bucket.windowStart >= CLAIM_WINDOW_MS) {
    claimBuckets.set(key, { count: 1, windowStart: now });
    return true;
  }
  if (bucket.count >= CLAIM_MAX_PER_WINDOW) return false;
  bucket.count += 1;
  return true;
}

interface ClaimRow {
  room: string;
  host_key_sha256: string;
  created_at: number;
  last_live_at: number | null;
  claim_expires_at: number;
}
interface RoomRow {
  room: string;
  seq: number;
  state_json: string;
  started_at: number;
  live_expires_at: number;
}

export class RoomDurableObject {
  private readonly ctx: DurableObjectStateLike;
  private readonly env: Env;
  /** Listener count hysteresis for free-tier poll fallback (SPEC.md §3). */
  private pollFallbackSince: number | null = null;

  constructor(ctx: DurableObjectStateLike, env: Env) {
    this.ctx = ctx;
    this.env = env;
    // Versioned SQLite schema (SPEC.md §6): PRAGMA user_version = 1.
    // No secondary indexes — each one counts against the daily write quota.
    this.ctx.blockConcurrencyWhile(async () => {
      const sql = this.ctx.storage.sql;
      sql.exec("CREATE TABLE IF NOT EXISTS schema_meta (id INTEGER PRIMARY KEY, version INTEGER NOT NULL)"); sql.exec("INSERT OR IGNORE INTO schema_meta (id, version) VALUES (1, 1)");
      sql.exec(
        `CREATE TABLE IF NOT EXISTS claims (
           room TEXT PRIMARY KEY,
           host_key_sha256 TEXT NOT NULL,
           created_at INTEGER NOT NULL,
           last_live_at INTEGER,
           claim_expires_at INTEGER NOT NULL
         )`,
      );
      sql.exec(
        `CREATE TABLE IF NOT EXISTS rooms (
           room TEXT PRIMARY KEY,
           seq INTEGER NOT NULL,
           state_json TEXT NOT NULL,
           started_at INTEGER NOT NULL,
           live_expires_at INTEGER NOT NULL
         )`,
      );
    });
  }

  /**
   * Single-alarm discipline (SPEC.md §3): only call setAlarm when the new
   * deadline is earlier than the currently scheduled alarm — never on every
   * 45s keepalive. alarm() prunes and schedules the next earliest deadline.
   */
  private async scheduleAlarm(nextTs: number): Promise<void> {
    const current = await this.ctx.storage.getAlarm();
    if (current === null || nextTs < current) {
      await this.ctx.storage.setAlarm(nextTs);
    }
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    const sql = this.ctx.storage.sql;
    sql.exec("DELETE FROM rooms WHERE live_expires_at <= ?1", now);
    sql.exec("DELETE FROM claims WHERE claim_expires_at <= ?1", now);
    const nextRoom = sql.exec<{ ts: number }>("SELECT MIN(live_expires_at) AS ts FROM rooms").toArray()[0];
    const nextClaim = sql.exec<{ ts: number }>("SELECT MIN(claim_expires_at) AS ts FROM claims").toArray()[0];
    const deadlines = [nextRoom?.ts, nextClaim?.ts].filter((v): v is number => typeof v === "number");
    if (deadlines.length > 0) {
      await this.scheduleAlarm(Math.min(...deadlines));
    }
  }

  private getClaim(room: string): ClaimRow | undefined {
    return this.ctx.storage.sql
      .exec<ClaimRow>("SELECT * FROM claims WHERE room = ?1", room)
      .toArray()[0];
  }

  private getRoomRow(room: string): RoomRow | undefined {
    return this.ctx.storage.sql.exec<RoomRow>("SELECT * FROM rooms WHERE room = ?1", room).toArray()[0];
  }

  private tier(): RelayTier {
    return tierOf(this.env);
  }

  private wsShards(): number {
    return this.tier() === "paid" ? 4 : 1;
  }

  private modeForListeners(listeners: number): RoomMode {
    if (this.tier() === "paid") return "ws"; // 250/shard x 4 = 1000, overflow handled by clients
    // Free: flip to poll at >=150, back to ws below 110 (2-min hysteresis).
    if (listeners >= FREE_WS_LIMIT) {
      if (this.pollFallbackSince === null) this.pollFallbackSince = Date.now();
      return "poll";
    }
    if (listeners < FREE_WS_RESUME && this.pollFallbackSince !== null && Date.now() - this.pollFallbackSince >= 120_000) {
      this.pollFallbackSince = null;
    }
    return this.pollFallbackSince !== null ? "poll" : "ws";
  }

  private buildPacket(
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
    const listeners = this.ctx.getWebSockets().length;
    return {
      v: PROTOCOL_VERSION,
      relay_version: RELAY_VERSION,
      min_plugin_version: MIN_PLUGIN_VERSION,
      seq,
      room,
      tier: this.tier(),
      mode: this.modeForListeners(listeners),
      ws_shards: this.wsShards(),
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
    };
  }

  private idlePacket(room: string, origin: string, seq = 0): RoomStatePacket {
    const now = Date.now();
    return {
      v: PROTOCOL_VERSION,
      relay_version: RELAY_VERSION,
      min_plugin_version: MIN_PLUGIN_VERSION,
      seq,
      room,
      tier: this.tier(),
      mode: "ws",
      ws_shards: this.wsShards(),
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
    };
  }

  private broadcast(packet: RoomStatePacket): void {
    const payload = JSON.stringify(packet);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(payload);
      } catch {
        // Socket died between accepts; hibernation cleanup handles it.
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const origin = url.origin;
    const match = /^\/rooms\/([^/]+)\/(claim|state|state\.json|ws)$/.exec(url.pathname);
    if (!match) return jsonResponse({ error: "not_found" }, 404);
    const room = validRoomId(decodeURIComponent(match[1]!));
    if (!room) return jsonResponse({ error: "invalid_room" }, 400);
    const action = match[2]!;

    if (action === "claim" && request.method === "POST") return this.handleClaim(request, room);
    if (action === "state" && request.method === "POST") return this.handlePublish(request, room, origin);
    if (action === "state.json" && request.method === "GET") return this.handleStateJson(room, origin);
    if (action === "ws" && request.method === "GET") return this.handleWebSocket(request, room);
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  private async handleClaim(request: Request, room: string): Promise<Response> {
    let body: { host_key_sha256?: unknown; relay_key?: unknown };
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

    const now = Date.now();
    const existing = this.getClaim(room);
    if (existing && existing.claim_expires_at > now && existing.host_key_sha256 !== hostKeyHash) {
      return jsonResponse({ error: "room_claimed" }, 409);
    }
    if (!existing) {
      this.ctx.storage.sql.exec(
        "INSERT INTO claims (room, host_key_sha256, created_at, last_live_at, claim_expires_at) VALUES (?1, ?2, ?3, NULL, ?4)",
        room,
        hostKeyHash,
        now,
        now + UNUSED_CLAIM_TTL_MS,
      );
    }
    const claim = this.getClaim(room)!;
    await this.scheduleAlarm(claim.claim_expires_at);
    return jsonResponse({ v: 1, room, claim_expires_at: claim.claim_expires_at, created_at: claim.created_at });
  }

  private async handlePublish(request: Request, room: string, origin: string): Promise<Response> {
    const auth = request.headers.get("Authorization") ?? "";
    const bearer = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim();
    if (!bearer) return jsonResponse({ error: "missing_relay_key" }, 401);

    const claim = this.getClaim(room);
    if (!claim || claim.claim_expires_at <= Date.now()) return jsonResponse({ error: "room_not_claimed" }, 404);
    const bearerHash = await sha256OfKey(bearer);
    if (bearerHash !== claim.host_key_sha256) return jsonResponse({ error: "invalid_relay_key" }, 403);

    let body: HostStatePublish;
    try {
      body = (await request.json()) as HostStatePublish;
    } catch {
      return jsonResponse({ error: "invalid_json" }, 400);
    }
    if (body.pos !== undefined && (typeof body.pos !== "number" || !Number.isFinite(body.pos))) {
      return jsonResponse({ error: "invalid_pos" }, 400);
    }

    const row = this.getRoomRow(room);
    const prev: RoomStatePacket | null = row ? (JSON.parse(row.state_json) as RoomStatePacket) : null;
    const seq = (row?.seq ?? (prev?.seq ?? 0)) + 1;
    const packet = this.buildPacket(room, seq, body, prev, origin);
    const now = Date.now();
    const sql = this.ctx.storage.sql;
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
    // First live session extends the claim to last-live + 90 days.
    if (packet.status === "live") {
      const expires = now + ACTIVE_CLAIM_TTL_MS;
      if (expires > claim.claim_expires_at) {
        sql.exec("UPDATE claims SET last_live_at = ?2, claim_expires_at = ?3 WHERE room = ?1", room, now, expires);
      }
    }
    await this.scheduleAlarm(now + LIVE_TTL_MS);
    this.broadcast(packet);
    return jsonResponse(packet);
  }

  private handleStateJson(room: string, origin: string): Response {
    const row = this.getRoomRow(room);
    if (row && row.live_expires_at > Date.now()) {
      return new Response(row.state_json, {
        headers: { "content-type": "application/json", ...CORS_HEADERS, "cache-control": "public, max-age=2" },
      });
    }
    return jsonResponse(this.idlePacket(room, origin, row?.seq ?? 0));
  }

  private handleWebSocket(request: Request, room: string): Response {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return jsonResponse({ error: "websocket_upgrade_required" }, 426);
    }
    const pair = new WebSocketPair();
    const server = pair[1] as unknown as WebSocketLike;
    // WebSocket Hibernation API: the DO may sleep while sockets stay open.
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ room, connected_at: Date.now() });
    return new Response(null, { status: 101, webSocket: pair[0] } as unknown as ResponseInit);
  }

  /** Lightweight RTT clock-sync ping/pong over the room socket (JSON, also "ping" text). */
  webSocketMessage(ws: WebSocketLike, message: string | ArrayBuffer): void {
    const text = typeof message === "string" ? message : new TextDecoder().decode(message);
    if (text === "ping") {
      ws.send(JSON.stringify({ type: "pong", t0: null, server_stamp: Date.now() }));
      return;
    }
    try {
      const parsed = JSON.parse(text) as { type?: unknown; t0?: unknown };
      if (parsed.type === "ping") {
        ws.send(
          JSON.stringify({
            type: "pong",
            t0: typeof parsed.t0 === "number" ? parsed.t0 : null,
            server_stamp: Date.now(),
          }),
        );
      }
    } catch {
      // Ignore non-JSON frames.
    }
  }

  webSocketClose(_ws: WebSocketLike): void {
    // Per-socket state lives in the attachment; nothing else to clean up.
  }

  webSocketError(_ws: WebSocketLike): void {
    // Socket will be closed by the runtime; attachment is discarded with it.
  }
}

// WebSocketPair is a Workers runtime global (not in DOM lib types used here).
declare class WebSocketPair {
  0: unknown;
  1: unknown;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    const url = new URL(request.url);
    if (url.pathname === "/healthz") return jsonResponse({ ok: true, tier: tierOf(env) });

    const match = /^\/rooms\/([^/]+)\/(claim|state|state\.json|ws)$/.exec(url.pathname);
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
    return stub.fetch(request);
  },
};

// Re-exported so hosts/tests can derive the expected Bearer credential.
export { deriveRelayKey };
