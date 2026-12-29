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
} from "../../shared/protocol";
import { verifySupporterPass } from "../../shared/supporter-pass.js";

const LIVE_TTL_MS = 60_000; // wipe live state 60s after last heartbeat
const UNUSED_CLAIM_TTL_MS = 24 * 60 * 60 * 1_000;
const ACTIVE_CLAIM_TTL_MS = 90 * 24 * 60 * 60 * 1_000;
const FREE_WS_LIMIT = 150;
const FREE_WS_RESUME = 110;
const POLL_INTERVAL_MS = 3_000;
const POLL_LISTENER_TTL_MS = 90_000; // active polling listeners expire after 90s
const POLL_BUCKET_MS = 90_000; // write at most once per listener per 90s bucket
const DIRECTORY_TTL_MS = 90_000; // directory entries refreshed on heartbeat/publish
const DIRECTORY_DO_NAME = "directory";
const SUGGEST_MIN_INTERVAL_MS = 15_000; // max one listener suggestion per socket per 15s
const REACTION_MIN_INTERVAL_MS = 1_500; // max one live emoji reaction per socket per 1.5s
const QUEUE_ADD_MIN_INTERVAL_MS = 5_000; // max one Up-Next Queue add per socket per 5s
const QUEUE_VOTE_MIN_INTERVAL_MS = 500; // max one Up-Next Queue vote per socket per 500ms
// v1.9: when the active host socket closes without an explicit idle publish,
// keep the room live for this long before transitioning it to "idle" — a host
// that reconnects (claim/publish/host hello) within the window cancels it.
const HOST_DISCONNECT_GRACE_MS = 30_000;
// v2.2: minimum gap between two Discord "Now Playing" webhook posts per room.
const DISCORD_POST_COOLDOWN_MS = 10_000;
// v2.2: public web app origin used for "Listen in Sync" links and join_url.
const STREAMSYNC_WEB_ORIGIN = "https://streamsync-web.streamsync-app.workers.dev";

// Minimal structural types for the DO APIs we use (avoids a hard dependency
// on @cloudflare/workers-types for `tsc --noEmit` in a bare checkout).
export interface SqlStorage {
  exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): Iterable<T> & { toArray(): T[] };
}
export interface DurableObjectStateLike {
  storage: {
    sql: SqlStorage;
    get<T = unknown>(name: string): Promise<T | undefined>;
    put(name: string, value: unknown): Promise<void>;
    delete(name: string): Promise<boolean>;
    getAlarm(): Promise<number | null>;
    setAlarm(scheduledTime: number | number | Date): Promise<void>;
    deleteAlarm(): Promise<void>;
  };
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
  /** v2.2 runtime API: keeps background work (Discord webhook posts) alive past the response. */
  waitUntil?(promise: Promise<unknown>): void;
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
  DIRECTORY: DurableObjectNamespaceLike;
  RELAY_TIER?: string;
  /** Comma-separated supporter-pass jti values to reject (revocation list). */
  SUPPORTER_REVOKED?: string;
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

function isRoomStatus(value: unknown): value is RoomStatus {
  return value === "live" || value === "ad_break" || value === "idle";
}

/** v1.5: clamp a host volume to a finite float in [0, 1]; falls back to 1. */
function clampVolume(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  return Math.min(1, Math.max(0, value));
}

/** v1.7: clamp the host queue cap to a non-negative whole number of seconds; 0 = no limit. */
function clampMaxQueueDuration(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

function nowPlayingFrom(artist: string | null | undefined, title: string | null | undefined): string {
  const a = typeof artist === "string" ? artist.trim() : "";
  const t = typeof title === "string" ? title.trim() : "";
  if (a && t) return `${a} - ${t}`;
  return t || a;
}

function directoryStub(env: Env): { fetch(request: Request): Promise<Response> } | null {
  if (!env.DIRECTORY) return null;
  return env.DIRECTORY.get(env.DIRECTORY.idFromName(DIRECTORY_DO_NAME));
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

/** Per-socket attachment for /rooms/:room/ws (survives hibernation wakeups). */
interface RoomSocketAttachment {
  room: string;
  connected_at: number;
  /** "host" only after an authenticated hello; everyone else is a listener. */
  role?: "host" | "listener";
  /** Timestamp of this socket's last accepted suggestion (rate limiting). */
  last_suggest_at?: number;
  /** Timestamp of this socket's last accepted reaction (rate limiting). */
  last_react_at?: number;
  /** Timestamp of this socket's last accepted queue add (rate limiting). */
  last_queue_add_at?: number;
  /** Timestamp of this socket's last accepted queue vote (rate limiting). */
  last_queue_vote_at?: number;
  /** Queue item ids this socket has upvoted (toggles +1/−1 per id). */
  voted?: string[];
  /** Set when the socket connected with a valid ?pass= supporter token. */
  supporter?: { jti: string; label: string };
}

/** Max concurrent room sockets per supporter pass jti (dead-man's-switch tier). */
const SUPPORTER_MAX_CONNECTIONS = 5;
const SUPPORTER_SLOT_TTL_MS = 30 * 60 * 1_000; // prune stale slot entries after 30 min idle
/** Best-effort per-isolate counter; close/error handlers decrement it. */
const supporterSlots = new Map<string, { n: number; at: number }>();

function pruneSupporterSlots(): void {
  const cutoff = Date.now() - SUPPORTER_SLOT_TTL_MS;
  for (const [jti, slot] of supporterSlots) if (slot.at < cutoff) supporterSlots.delete(jti);
}

/** Try to reserve one of the 5 concurrent slots for this jti. */
function acquireSupporterSlot(jti: string): boolean {
  pruneSupporterSlots();
  const slot = supporterSlots.get(jti);
  if (!slot) {
    supporterSlots.set(jti, { n: 1, at: Date.now() });
    return true;
  }
  if (slot.n >= SUPPORTER_MAX_CONNECTIONS) {
    slot.at = Date.now();
    return false;
  }
  slot.n += 1;
  slot.at = Date.now();
  return true;
}

/** Release a supporter slot (no-op when the counter is already gone). */
function releaseSupporterSlot(jti: string): void {
  const slot = supporterSlots.get(jti);
  if (!slot) return;
  slot.n -= 1;
  slot.at = Date.now();
  if (slot.n <= 0) supporterSlots.delete(jti);
}

function revokedSupporterIds(env: Env): string[] {
  return String(env.SUPPORTER_REVOKED ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function randomSuggestionId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Sanitize a listener-supplied display name for the host: strip control
 * and format characters, collapse whitespace, cap at 24 chars. Falls back
 * to "Listener" when missing or empty after sanitizing.
 */
function sanitizeSender(sender: unknown): string {
  if (typeof sender !== "string") return "Listener";
  const cleaned = sender
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 24);
  return cleaned.length > 0 ? cleaned : "Listener";
}

/**
 * Sanitize an optional reaction sender: strip control and format characters,
 * collapse whitespace, cap at 32 chars. Returns null when missing or empty
 * after sanitizing — reactions may be anonymous.
 */
function sanitizeReactionSender(sender: unknown): string | null {
  if (typeof sender !== "string") return null;
  const cleaned = sender
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 32);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * v2.2: sanitize host-supplied track text for Discord webhook embeds and the
 * `?format=text` chat-bot line: strip control characters (including newlines)
 * and `@` symbols so a song title can never ping or mention anyone. Capped at
 * 200 chars; returns "" when missing.
 */
function sanitizeForDiscordText(value: string | null | undefined): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/@/g, "")
    .trim()
    .slice(0, 200);
}

/** v2.2: collapse whitespace so chat-bot output is always a single line. */
function toSingleLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export class RoomDurableObject {
  private readonly ctx: DurableObjectStateLike;
  private readonly env: Env;
  /** Listener count hysteresis for free-tier poll fallback (SPEC.md §3). */
  private pollFallbackSince: number | null = null;
  /** Keepalive write-skip optimization (handlePublish): the last packet
   * broadcast and when. Persisted rows go stale while routine keepalives are
   * skipped, so pos-progression checks compare against these in-memory values.
   * After DO hibernation they reset to null and the next publish persists
   * normally — a safe failure mode. */
  private lastBroadcastPacket: RoomStatePacket | null = null;
  private lastBroadcastAt: number | null = null;
  /** Directory upsert throttle: key (status|now_playing|tag) of the last
   * routine upsert and its timestamp. A key change or a removal resets it so
   * meaningful changes always reach the directory immediately. */
  private lastDirectoryKey: string | null = null;
  private lastDirectoryUpsertAt: number | null = null;

  constructor(ctx: DurableObjectStateLike, env: Env) {
    this.ctx = ctx;
    this.env = env;
    // Versioned SQLite schema via a one-row schema_meta table.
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
      sql.exec(
        `CREATE TABLE IF NOT EXISTS poll_listeners (
           listener TEXT PRIMARY KEY,
           bucket INTEGER NOT NULL,
           expires_at INTEGER NOT NULL
         )`,
      );
      // Collaborative Up-Next Queue (v1.4): relay-owned, capped at QUEUE_MAX_ITEMS.
      sql.exec(
        `CREATE TABLE IF NOT EXISTS room_queue (
           id TEXT PRIMARY KEY,
           video_id TEXT,
           title TEXT,
           artist TEXT,
           added_by TEXT,
           votes INTEGER,
           added_at INTEGER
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
    // v1.9: host disconnect grace period. The deadline lives in DO storage so
    // it survives hibernation; when it elapses with no host reconnected, the
    // room transitions to "idle" (mirroring an explicit idle publish).
    const graceDeadline = await this.ctx.storage.get<number>("host_grace_deadline");
    let pendingGrace: number | null = null;
    if (typeof graceDeadline === "number") {
      if (graceDeadline <= now) {
        await this.ctx.storage.delete("host_grace_deadline");
        await this.transitionIdleAfterGrace(now);
      } else {
        pendingGrace = graceDeadline;
      }
    }
    sql.exec("DELETE FROM rooms WHERE live_expires_at <= ?1", now);
    // An expired room also clears its Up-Next Queue (v1.4).
    const stillLive = sql
      .exec("SELECT room FROM rooms WHERE live_expires_at > ?1 LIMIT 1", now)
      .toArray().length > 0;
    if (!stillLive) sql.exec("DELETE FROM room_queue");
    sql.exec("DELETE FROM claims WHERE claim_expires_at <= ?1", now);
    sql.exec("DELETE FROM poll_listeners WHERE expires_at <= ?1", now);
    const nextRoom = sql.exec<{ ts: number }>("SELECT MIN(live_expires_at) AS ts FROM rooms").toArray()[0];
    const nextClaim = sql.exec<{ ts: number }>("SELECT MIN(claim_expires_at) AS ts FROM claims").toArray()[0];
    const nextPoll = sql.exec<{ ts: number }>("SELECT MIN(expires_at) AS ts FROM poll_listeners").toArray()[0];
    const deadlines = [nextRoom?.ts, nextClaim?.ts, nextPoll?.ts, pendingGrace].filter(
      (v): v is number => typeof v === "number",
    );
    if (deadlines.length > 0) {
      await this.scheduleAlarm(Math.min(...deadlines));
    }
  }

  /**
   * v1.9: cancel a pending host disconnect grace period. Called whenever the
   * host proves it is back: a successful claim, state publish, or authenticated
   * host hello on a WebSocket.
   */
  private async cancelHostGrace(): Promise<void> {
    await this.ctx.storage.delete("host_grace_deadline");
  }

  /**
   * v1.9: start (or restart) the grace window after the last authenticated
   * host socket closed. No-op when another host socket is still connected.
   */
  private async handleHostDisconnect(ws: WebSocketLike): Promise<void> {
    const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
    if (!att || att.role !== "host") return; // listeners closing need no grace
    const otherHost = this.ctx.getWebSockets().some((candidate) => {
      if (candidate === ws) return false; // the closing socket itself
      const candidateAtt = candidate.deserializeAttachment() as RoomSocketAttachment | null;
      return candidateAtt?.role === "host";
    });
    if (otherHost) return; // a host is still connected — stay live
    await this.ctx.storage.put("host_grace_deadline", Date.now() + HOST_DISCONNECT_GRACE_MS);
    await this.scheduleAlarm(Date.now() + HOST_DISCONNECT_GRACE_MS);
  }

  /**
   * v1.9: grace period elapsed with no host reconnected — transition the live
   * room to "idle" exactly like an explicit idle publish would: clear the
   * Up-Next Queue, persist + broadcast an idle packet, and delist from the
   * directory. No-op when the room row is already gone or expired.
   */
  private async transitionIdleAfterGrace(now: number): Promise<void> {
    const sql = this.ctx.storage.sql;
    const row = sql
      .exec<RoomRow>("SELECT * FROM rooms WHERE live_expires_at > ?1 LIMIT 1", now)
      .toArray()[0];
    if (!row) return; // room already expired; alarm() pruning removes it
    let prev: RoomStatePacket | null = null;
    try {
      prev = JSON.parse(row.state_json) as RoomStatePacket;
    } catch {
      prev = null;
    }
    // Derive the poll origin from the stored packet (same as publishQueueUpdate).
    let origin = "";
    if (prev && typeof prev.poll_url === "string") {
      try {
        origin = new URL(prev.poll_url).origin;
      } catch {
        origin = "";
      }
    }
    const seq = row.seq + 1;
    const packet = this.idlePacket(row.room, origin, seq);
    sql.exec("DELETE FROM room_queue");
    sql.exec(
      "UPDATE rooms SET seq = ?2, state_json = ?3, started_at = ?4, live_expires_at = ?5 WHERE room = ?1",
      row.room,
      seq,
      JSON.stringify(packet),
      packet.started_at,
      now + LIVE_TTL_MS,
    );
    this.broadcast(packet);
    await this.syncDirectory("remove", { room: row.room, relay_url: origin });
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

  /** Active polling listeners across 90-second buckets (expired rows ignored). */
  private activePollListeners(now = Date.now()): number {
    const row = this.ctx.storage.sql
      .exec<{ count: number }>("SELECT COUNT(*) AS count FROM poll_listeners WHERE expires_at > ?1", now)
      .toArray()[0];
    return row?.count ?? 0;
  }

  /** Connected WebSockets + active 90s polling-listener buckets. */
  private totalListeners(now = Date.now()): number {
    const listenerWs = this.ctx.getWebSockets().filter((ws) => {
      const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
      return att?.role !== "host";
    }).length;
    return listenerWs + this.activePollListeners(now);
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
    const listeners = this.totalListeners(now);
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
      allow_suggestions: host.allow_suggestions ?? prev?.allow_suggestions ?? false,
      allow_queue: host.allow_queue ?? prev?.allow_queue ?? false,
      // v2.1: spicy-tier reactions for Web/OBS clients (host opt-in, default off).
      allow_spicy_emotes: host.allow_spicy_emotes ?? prev?.allow_spicy_emotes ?? false,
      // v1.7: host cap on queued track length in seconds (0 = no limit).
      max_queue_duration_s: clampMaxQueueDuration(
        host.max_queue_duration_s ?? prev?.max_queue_duration_s ?? 0,
      ),
      queue: this.readQueue(),
      // v1.5: opt-in host volume + ducking; clamped finite float in [0, 1].
      host_volume: clampVolume(host.host_volume ?? prev?.host_volume ?? 1),
      ducking: host.ducking ?? prev?.ducking ?? false,
      // v1.6: optional live stream URL; sanitized so empty/invalid clears it
      // while an omitted field preserves the previous packet's value.
      stream_url: validateStreamUrl(
        host.stream_url !== undefined ? host.stream_url : prev?.stream_url,
      ),
      // v1.8: optional Discord invite link; same sanitize-and-preserve rules.
      discord_url: validateDiscordUrl(
        host.discord_url !== undefined ? host.discord_url : prev?.discord_url,
      ),
      // v2.0: optional room accent color (#rrggbb); same sanitize-and-preserve
      // rules so empty/invalid clears it while an omitted field keeps the old one.
      accent_color: validateAccentColor(
        host.accent_color !== undefined ? host.accent_color : prev?.accent_color,
      ),
      // v2.3: optional playlist title + link; same sanitize-and-preserve rules.
      playlist_title: validatePlaylistTitle(
        host.playlist_title !== undefined ? host.playlist_title : prev?.playlist_title,
      ),
      playlist_url: validatePlaylistUrl(
        host.playlist_url !== undefined ? host.playlist_url : prev?.playlist_url,
      ),
    };
  }

  /** Current Up-Next Queue rows, sorted by votes desc then added_at asc (v1.4). */
  private readQueue(): QueueItem[] {
    const rows = this.ctx.storage.sql
      .exec<{
        id: string;
        video_id: string | null;
        title: string | null;
        artist: string | null;
        added_by: string | null;
        votes: number | null;
        added_at: number | null;
      }>(
        "SELECT id, video_id, title, artist, added_by, votes, added_at FROM room_queue ORDER BY votes DESC, added_at ASC LIMIT ?1",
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
  private publishQueueUpdate(room: string): void {
    const row = this.getRoomRow(room);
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
    const packet = this.buildPacket(room, seq, {}, prev, origin);
    this.ctx.storage.sql.exec(
      "UPDATE rooms SET seq = ?2, state_json = ?3 WHERE room = ?1",
      room,
      seq,
      JSON.stringify(packet),
    );
    this.broadcast(packet);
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
      allow_suggestions: false,
      allow_queue: false,
      allow_spicy_emotes: false,
      max_queue_duration_s: 0,
      queue: [],
      host_volume: 1,
      ducking: false,
      stream_url: null,
      discord_url: null,
      accent_color: null,
      playlist_title: null,
      playlist_url: null,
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
    // v2.2: singular /room/... chat-bot + queue API (deliberately distinct from
    // the plural /rooms/... protocol routes below).
    const roomApi = /^\/room\/([^/]+)\/(next|queue)$/.exec(url.pathname);
    if (roomApi) {
      const apiRoom = validRoomId(decodeURIComponent(roomApi[1]!));
      if (!apiRoom) return jsonResponse({ error: "invalid_room" }, 400);
      if (roomApi[2] === "next" && request.method === "GET") return this.handleNextHttp(request, apiRoom);
      if (roomApi[2] === "queue" && request.method === "POST") return this.handleQueueAddHttp(request, apiRoom);
      return jsonResponse({ error: "method_not_allowed" }, 405);
    }
    const match = /^\/rooms\/([^/]+)\/(claim|state|state\.json|ws|ping|queue-remove)$/.exec(url.pathname);
    if (!match) return jsonResponse({ error: "not_found" }, 404);
    const room = validRoomId(decodeURIComponent(match[1]!));
    if (!room) return jsonResponse({ error: "invalid_room" }, 400);
    const action = match[2]!;

    if (action === "claim" && request.method === "POST") return this.handleClaim(request, room);
    if (action === "state" && request.method === "POST") return this.handlePublish(request, room, origin);
    if (action === "queue-remove" && request.method === "POST") return this.handleQueueRemoveHttp(request, room);
    if (action === "state.json" && request.method === "GET") return this.handleStateJson(room, origin);
    if (action === "ws" && request.method === "GET") return this.handleWebSocket(request, room);
    if (action === "ping" && request.method === "POST") return this.handlePing(request, room);
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  private async handleClaim(request: Request, room: string): Promise<Response> {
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
    // v1.9: a fresh claim means the host is back — cancel any disconnect grace.
    await this.cancelHostGrace();
    // v2.2: persist (or clear) the webhook URL only after the claim succeeded.
    if (clearWebhook) {
      await this.ctx.storage.delete("webhook_url");
    } else if (webhookUrl) {
      await this.ctx.storage.put("webhook_url", webhookUrl);
    }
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

    // v1.9: an authenticated publish means the host is back — cancel any
    // disconnect grace so the room does not flip to idle mid-session.
    await this.cancelHostGrace();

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
    if (body.allow_spicy_emotes !== undefined && typeof body.allow_spicy_emotes !== "boolean") {
      return jsonResponse({ error: "invalid_allow_spicy_emotes" }, 400);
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
      this.ctx.storage.sql.exec("DELETE FROM room_queue");
    }

    const row = this.getRoomRow(room);
    const prev: RoomStatePacket | null = row ? (JSON.parse(row.state_json) as RoomStatePacket) : null;
    const seq = (row?.seq ?? (prev?.seq ?? 0)) + 1;
    const packet = this.buildPacket(room, seq, body, prev, origin);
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
      packet.stream_url === prev.stream_url &&
      packet.discord_url === prev.discord_url &&
      packet.accent_color === prev.accent_color &&
      packet.playlist_title === prev.playlist_title &&
      packet.playlist_url === prev.playlist_url;
    let posAdvances = false;
    if (this.lastBroadcastPacket !== null && this.lastBroadcastAt !== null) {
      const last = this.lastBroadcastPacket;
      if (packet.video_id === last.video_id && packet.status === "live") {
        const elapsedS = (now - this.lastBroadcastAt) / 1000;
        const expected = packet.is_playing ? last.pos + elapsedS : last.pos;
        posAdvances = Math.abs(packet.pos - expected) <= 2.5;
      }
    }
    const routineKeepalive = coreUnchanged && posAdvances && row != null && row.live_expires_at - now > 30_000;

    const sql = this.ctx.storage.sql;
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
    await this.scheduleAlarm(now + LIVE_TTL_MS);
    this.broadcast(packet);
    // Track for the next publish's pos-progression check (even when the row
    // write was skipped — that is exactly when these values matter).
    this.lastBroadcastPacket = packet;
    this.lastBroadcastAt = now;

    // v2.2: store the webhook URL in auxiliary DO storage (never in packets,
    // state.json or WebSocket broadcasts) and fire a "Now Playing" embed when
    // a live host changes tracks. Both are best-effort and non-blocking.
    if (clearWebhook) {
      await this.ctx.storage.delete("webhook_url");
    } else if (webhookUrl) {
      await this.ctx.storage.put("webhook_url", webhookUrl);
    }
    await this.maybePostDiscordEmbed(room, packet, prev);

    // Public directory: verified local rooms are upserted on publish/keepalive
    // with a 90s TTL; delist on listed:false or idle. Routine keepalive
    // upserts (same status|now_playing|tag) are throttled to once per 30s —
    // well inside the 90s entry TTL — while any key change, re-list or removal
    // goes through immediately.
    if (body.listed === false || packet.status === "idle") {
      await this.syncDirectory("remove", { room, relay_url: origin });
      // Reset the throttle so a later re-list upserts without waiting.
      this.lastDirectoryKey = null;
      this.lastDirectoryUpsertAt = null;
    } else if (body.listed === true && isValidDirectoryTag(body.tag)) {
      const directoryKey = `${packet.status}|${nowPlayingFrom(packet.artist, packet.title)}|${body.tag}`;
      const throttled =
        this.lastDirectoryKey === directoryKey &&
        this.lastDirectoryUpsertAt !== null &&
        now - this.lastDirectoryUpsertAt < 30_000;
      if (!throttled) {
        await this.syncDirectory("upsert", {
          room,
          tag: body.tag,
          verified: true,
          listeners: this.totalListeners(now),
          started_at: packet.started_at,
          status: packet.status,
          now_playing: nowPlayingFrom(packet.artist, packet.title),
          relay_url: origin,
        });
        this.lastDirectoryKey = directoryKey;
        this.lastDirectoryUpsertAt = now;
      }
    }
    return jsonResponse({ ...packet, listeners: this.totalListeners(now) });
  }

  private async syncDirectory(
    action: "upsert" | "remove",
    body: Record<string, unknown>,
  ): Promise<void> {
    const stub = directoryStub(this.env);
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

  private async handlePing(request: Request, room: string): Promise<Response> {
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
    const sql = this.ctx.storage.sql;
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
    await this.scheduleAlarm(expiresAt);
    return jsonResponse({ ok: true, listeners: this.totalListeners(now) });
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

  private async handleWebSocket(request: Request, room: string): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return jsonResponse({ error: "websocket_upgrade_required" }, 426);
    }
    // Portable supporter pass: ?pass=ss_sup_<payload>.<sig> is verified here; a bad
    // token is rejected before the socket is accepted, and valid ones get at most
    // SUPPORTER_MAX_CONNECTIONS concurrent sockets per jti.
    const passToken = new URL(request.url).searchParams.get("pass");
    let supporter: { jti: string; label: string } | null = null;
    if (passToken) {
      const result = await verifySupporterPass(passToken, { revokedIds: revokedSupporterIds(this.env) });
      if (!result.ok) return jsonResponse({ error: `invalid_supporter_pass:${result.reason}` }, 401);
      supporter = { jti: result.payload.jti, label: result.payload.label };
      if (!acquireSupporterSlot(supporter.jti)) {
        return jsonResponse({ error: "supporter_connection_limit" }, 429);
      }
    }
    const pair = new WebSocketPair();
    const server = pair[1] as unknown as WebSocketLike;
    // WebSocket Hibernation API: the DO may sleep while sockets stay open.
    this.ctx.acceptWebSocket(server);
    const attachment: RoomSocketAttachment = {
      room,
      connected_at: Date.now(),
      role: "listener",
      last_suggest_at: 0,
      last_react_at: 0,
      last_queue_add_at: 0,
      last_queue_vote_at: 0,
      voted: [],
    };
    if (supporter) attachment.supporter = supporter;
    server.serializeAttachment(attachment);
    return new Response(null, { status: 101, webSocket: pair[0] } as unknown as ResponseInit);
  }

  /** Lightweight RTT clock-sync ping/pong over the room socket (JSON, also "ping" text). */
  async webSocketMessage(ws: WebSocketLike, message: string | ArrayBuffer): Promise<void> {
    const text = typeof message === "string" ? message : new TextDecoder().decode(message);
    if (text === "ping") {
      ws.send(JSON.stringify({ type: "pong", t0: null, server_stamp: Date.now() }));
      return;
    }
    let parsed: {
      type?: unknown;
      t0?: unknown;
      role?: unknown;
      key?: unknown;
      video_id?: unknown;
      title?: unknown;
      artist?: unknown;
      sender?: unknown;
      emoji?: unknown;
      id?: unknown;
      duration_s?: unknown;
    };
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      // Ignore non-JSON frames.
      return;
    }
    if (parsed.type === "ping") {
      ws.send(
        JSON.stringify({
          type: "pong",
          t0: typeof parsed.t0 === "number" ? parsed.t0 : null,
          server_stamp: Date.now(),
        }),
      );
      return;
    }
    if (parsed.type === "hello" && parsed.role === "host") {
      await this.handleHostHello(ws, parsed.key);
      return;
    }
    if (parsed.type === "suggest") {
      this.handleSuggest(ws, parsed.video_id, parsed.title, parsed.sender);
    } else if (parsed.type === "react") {
      this.handleReact(ws, parsed.emoji, parsed.sender);
    } else if (parsed.type === "queue_add") {
      this.handleQueueAdd(ws, parsed.video_id, parsed.title, parsed.artist, parsed.duration_s, parsed.sender);
    } else if (parsed.type === "queue_vote") {
      this.handleQueueVote(ws, parsed.id);
    } else if (parsed.type === "queue_remove") {
      this.handleQueueRemove(ws, parsed.id, parsed.video_id);
    }
  }

  /**
   * Host handshake: a socket claiming role "host" must present the room's
   * relay key (same Bearer credential as POST /state). On success the socket
   * attachment is upgraded to role "host" and it becomes the suggestion sink.
   */
  private async handleHostHello(ws: WebSocketLike, key: unknown): Promise<void> {
    if (typeof key !== "string" || key.length === 0) return; // ignore unauthenticated hellos
    const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
    if (!att) return;
    const claim = this.getClaim(att.room);
    if (!claim || claim.claim_expires_at <= Date.now()) return;
    const keyHash = await sha256OfKey(key);
    if (keyHash !== claim.host_key_sha256) return; // impostor: stay a listener, no reply
    att.role = "host";
    ws.serializeAttachment(att);
    // v1.9: the host reconnected over WebSocket — cancel any disconnect grace.
    await this.cancelHostGrace();
    try {
      ws.send(JSON.stringify({ type: "hello_ok", listeners: this.totalListeners(Date.now()) }));
    } catch {
      // Socket died mid-handshake.
    }
  }

/**
 * Listener suggestion: validate the video id, rate-limit (1 per 15s per
 * socket), require a live room with `allow_suggestions` and an authenticated
 * host socket, then forward directly to that host socket only — never
 * broadcast, never persisted.
 */
private handleSuggest(ws: WebSocketLike, videoId: unknown, title: unknown, sender: unknown): void {
    if (!isValidVideoId(videoId)) return;
    const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
    if (!att) return;

    const now = Date.now();
    if (now - (att.last_suggest_at ?? 0) < SUGGEST_MIN_INTERVAL_MS) return; // rate limited
    att.last_suggest_at = now;
    ws.serializeAttachment(att);

    const row = this.getRoomRow(att.room);
    if (!row || row.live_expires_at <= now) return; // host is not live
    let packet: RoomStatePacket | null = null;
    try {
      packet = JSON.parse(row.state_json) as RoomStatePacket;
    } catch {
      packet = null;
    }
    if (packet?.allow_suggestions !== true) return; // host has not opted in

    const hostSocket = this.ctx.getWebSockets().find((candidate) => {
      const candidateAtt = candidate.deserializeAttachment() as RoomSocketAttachment | null;
      return candidateAtt?.role === "host";
    });
    if (!hostSocket) return; // no authenticated host socket connected

    const forward: SuggestionForward = {
      type: "suggestion",
      id: randomSuggestionId(),
      video_id: videoId,
      sender: sanitizeSender(sender),
      received_at: now,
    };
    if (typeof title === "string" && title.trim().length > 0) {
      forward.title = title.trim().slice(0, 200);
    }
    try {
      hostSocket.send(JSON.stringify(forward));
    } catch {
      // Host socket died between lookup and send; suggestion is dropped.
      return;
    }
    // v2.2: best-effort stat surfaced by GET /room/:id/next.
    void this.bumpSuggestionCount();
  }

  /**
   * Live emoji reaction (v1.3): validate the emoji against ALLOWED_REACTIONS,
   * rate-limit (1 per 1.5s per socket — bursts are silently ignored), then
   * broadcast to every socket in the room (host and listeners alike).
   * v2.1 tier enforcement: desktop-exclusive emotes (🎧💿⚡) only pass for an
   * authenticated host socket, and spicy emotes (🍆🍑💦) only when the stored
   * room packet carries `allow_spicy_emotes === true`. Rejections are silent.
   * Never persisted; reactions do not require a live host or opt-in.
   */
  private handleReact(ws: WebSocketLike, emoji: unknown, sender: unknown): void {
    if (!isValidReaction(emoji)) return;
    const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
    if (!att) return;

    // v2.1: host DJ desk emotes are host-only.
    if (
      (DESKTOP_EXCLUSIVE_REACTIONS as readonly string[]).includes(emoji) &&
      att.role !== "host"
    ) {
      return;
    }
    // v2.1: spicy tier requires the room's `allow_spicy_emotes` opt-in.
    if ((PWA_SPICY_REACTIONS as readonly string[]).includes(emoji)) {
      let packet: RoomStatePacket | null = null;
      const row = this.getRoomRow(att.room);
      if (row) {
        try {
          packet = JSON.parse(row.state_json) as RoomStatePacket;
        } catch {
          packet = null;
        }
      }
      if (packet?.allow_spicy_emotes !== true) return; // room has not opted in
    }

    const now = Date.now();
    if (now - (att.last_react_at ?? 0) < REACTION_MIN_INTERVAL_MS) return; // rate limited
    att.last_react_at = now;
    ws.serializeAttachment(att);

    const broadcast: ReactionBroadcast = { type: "reaction", emoji, ts: now };
    const cleanedSender = sanitizeReactionSender(sender);
    if (cleanedSender !== null) broadcast.sender = cleanedSender;

    const payload = JSON.stringify(broadcast);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(payload);
      } catch {
        // Socket died mid-broadcast; the remaining sockets still get it.
      }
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
   */
  private handleQueueAdd(
    ws: WebSocketLike,
    videoId: unknown,
    title: unknown,
    artist: unknown,
    durationS: unknown,
    sender: unknown,
  ): void {
    if (!isValidVideoId(videoId)) return;
    const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
    if (!att) return;

    const now = Date.now();
    // Hosts are trusted room owners and may bulk-import a whole tracklist, so
    // they skip the per-socket add interval; listeners stay rate limited.
    if (att.role !== "host" && now - (att.last_queue_add_at ?? 0) < QUEUE_ADD_MIN_INTERVAL_MS) {
      return; // rate limited
    }
    att.last_queue_add_at = now;
    ws.serializeAttachment(att);

    const isHost = att.role === "host";
    let maxQueueDurationS = 0;
    if (!isHost) {
      const row = this.getRoomRow(att.room);
      if (!row || row.live_expires_at <= now) return; // host is not live
      let packet: RoomStatePacket | null = null;
      try {
        packet = JSON.parse(row.state_json) as RoomStatePacket;
      } catch {
        packet = null;
      }
      if (packet?.allow_queue !== true) return; // host has not opted in
      maxQueueDurationS = packet?.max_queue_duration_s ?? 0;
    } else {
      // Hosts bypass allow_queue, but the length cap still applies when known.
      const row = this.getRoomRow(att.room);
      if (row) {
        try {
          const packet = JSON.parse(row.state_json) as RoomStatePacket;
          maxQueueDurationS = packet?.max_queue_duration_s ?? 0;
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

    const count = this.ctx.storage.sql
      .exec<{ count: number }>("SELECT COUNT(*) AS count FROM room_queue")
      .toArray()[0];
    if ((count?.count ?? 0) >= QUEUE_MAX_ITEMS) return; // queue is full

    const id = randomSuggestionId();
    this.ctx.storage.sql.exec(
      "INSERT INTO room_queue (id, video_id, title, artist, added_by, votes, added_at) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)",
      id,
      videoId,
      typeof title === "string" && title.trim().length > 0 ? title.trim().slice(0, 200) : null,
      typeof artist === "string" && artist.trim().length > 0 ? artist.trim().slice(0, 200) : null,
      sanitizeSender(sender),
      now,
    );
    this.publishQueueUpdate(att.room);
  }

  /**
   * Listener queue vote (v1.4): toggle this socket's upvote on an item
   * (+1 then −1, once each per socket). Rate-limited to 1 per 500ms; requires
   * a live room with `allow_queue`. Voted ids live in the socket attachment,
   * so votes reset when a listener reconnects.
   */
  private handleQueueVote(ws: WebSocketLike, id: unknown): void {
    if (typeof id !== "string" || id.length === 0 || id.length > 64) return;
    const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
    if (!att) return;

    const now = Date.now();
    if (now - (att.last_queue_vote_at ?? 0) < QUEUE_VOTE_MIN_INTERVAL_MS) return; // rate limited
    att.last_queue_vote_at = now;
    ws.serializeAttachment(att);

    const row = this.getRoomRow(att.room);
    if (!row || row.live_expires_at <= now) return; // host is not live
    let packet: RoomStatePacket | null = null;
    try {
      packet = JSON.parse(row.state_json) as RoomStatePacket;
    } catch {
      packet = null;
    }
    if (packet?.allow_queue !== true) return; // host has not opted in

    const item = this.ctx.storage.sql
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

    this.ctx.storage.sql.exec(
      "UPDATE room_queue SET votes = ?2 WHERE id = ?1",
      id,
      Math.max(0, (item.votes ?? 0) + delta),
    );
    this.publishQueueUpdate(att.room);
  }

  /**
   * Host queue remove (v1.4, extended v1.7): only an authenticated host socket
   * may remove a queue item; matched by row `id` or by `video_id`. The updated
   * packet is broadcast to every socket in the room.
   */
  private handleQueueRemove(ws: WebSocketLike, id: unknown, videoId: unknown): void {
    const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
    if (!att || att.role !== "host") return; // host auth required
    const rowId = typeof id === "string" && id.length > 0 && id.length <= 64 ? id : null;
    const vid = isValidVideoId(videoId) ? videoId : null;
    if (rowId) {
      this.ctx.storage.sql.exec("DELETE FROM room_queue WHERE id = ?1", rowId);
    } else if (vid) {
      this.ctx.storage.sql.exec("DELETE FROM room_queue WHERE video_id = ?1", vid);
    }
    this.publishQueueUpdate(att.room);
  }

  /**
   * v1.7: host-authenticated queue remove over HTTP, for hosts that cannot keep
   * a WebSocket open. `Authorization: Bearer <relay_key>` must match the room's
   * claim; body is `{ "id": "<queue row id>" }` or `{ "video_id": "<11-char id>" }`.
   */
  private async handleQueueRemoveHttp(request: Request, room: string): Promise<Response> {
    const auth = request.headers.get("Authorization") ?? "";
    const bearer = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim();
    if (!bearer) return jsonResponse({ error: "missing_relay_key" }, 401);

    const claim = this.getClaim(room);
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
      this.ctx.storage.sql.exec("DELETE FROM room_queue WHERE id = ?1", rowId);
    } else if (vid) {
      this.ctx.storage.sql.exec("DELETE FROM room_queue WHERE video_id = ?1", vid);
    }
    this.publishQueueUpdate(room);

    const row = this.getRoomRow(room);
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

  /** Keep background work alive past the HTTP response when the runtime supports it. */
  private defer(promise: Promise<unknown>): void {
    if (typeof this.ctx.waitUntil === "function") {
      this.ctx.waitUntil(promise);
      return;
    }
    void promise.catch(() => {});
  }

  /**
   * v2.2: post a "Now Playing" embed to the room's Discord webhook when a live
   * host changes tracks (10s per-room cooldown). Fully non-blocking and
   * best-effort — a failed or slow webhook never affects the publish response,
   * and `allowed_mentions.parse: []` plus `@`-stripped text mean song titles
   * can never ping anyone.
   */
  private async maybePostDiscordEmbed(
    room: string,
    packet: RoomStatePacket,
    prev: RoomStatePacket | null,
  ): Promise<void> {
    if (packet.status !== "live") return;
    const videoId = packet.video_id;
    if (!videoId || videoId === prev?.video_id) return; // only on track change

    let webhookUrl: string | null = null;
    try {
      webhookUrl = (await this.ctx.storage.get<string>("webhook_url")) ?? null;
    } catch {
      return;
    }
    if (!webhookUrl || !isValidDiscordWebhookUrl(webhookUrl)) return;

    const now = Date.now();
    let lastPostAt = 0;
    try {
      lastPostAt = (await this.ctx.storage.get<number>("last_discord_post_at")) ?? 0;
    } catch {
      lastPostAt = 0;
    }
    if (now - lastPostAt < DISCORD_POST_COOLDOWN_MS) return; // per-room cooldown
    try {
      await this.ctx.storage.put("last_discord_post_at", now);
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
    this.defer(task);
  }

  /** v2.2: best-effort suggestion stat surfaced by GET /room/:id/next. */
  private async bumpSuggestionCount(): Promise<void> {
    try {
      const count = (await this.ctx.storage.get<number>("suggestion_count")) ?? 0;
      await this.ctx.storage.put("suggestion_count", count + 1);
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
  private async handleNextHttp(request: Request, room: string): Promise<Response> {
    const row = this.getRoomRow(room);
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
      suggestionCount = (await this.ctx.storage.get<number>("suggestion_count")) ?? 0;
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
   */
  private async handleQueueAddHttp(request: Request, room: string): Promise<Response> {
    const auth = request.headers.get("Authorization") ?? "";
    const bearer = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim();
    if (!bearer) return jsonResponse({ error: "missing_relay_key" }, 401);

    const claim = this.getClaim(room);
    if (!claim || claim.claim_expires_at <= Date.now()) return jsonResponse({ error: "room_not_claimed" }, 404);
    const bearerHash = await sha256OfKey(bearer);
    if (bearerHash !== claim.host_key_sha256) return jsonResponse({ error: "invalid_relay_key" }, 403);

    let body: { video_id?: unknown; title?: unknown; artist?: unknown; duration_s?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return jsonResponse({ error: "invalid_json" }, 400);
    }
    if (!isValidVideoId(body.video_id)) return jsonResponse({ error: "invalid_video_id" }, 400);

    // Hosts bypass allow_queue and rate limits, but the length cap still
    // applies when a duration is supplied (same rule as handleQueueAdd).
    let maxQueueDurationS = 0;
    const stateRow = this.getRoomRow(room);
    if (stateRow) {
      try {
        const statePacket = JSON.parse(stateRow.state_json) as RoomStatePacket;
        maxQueueDurationS = statePacket?.max_queue_duration_s ?? 0;
      } catch {
        // Unreadable state: no cap info available, allow the add.
      }
    }
    if (
      maxQueueDurationS > 0 &&
      typeof body.duration_s === "number" &&
      Number.isFinite(body.duration_s) &&
      body.duration_s > maxQueueDurationS
    ) {
      return jsonResponse({ error: "queue_too_long" }, 409);
    }

    const count = this.ctx.storage.sql
      .exec<{ count: number }>("SELECT COUNT(*) AS count FROM room_queue")
      .toArray()[0];
    if ((count?.count ?? 0) >= QUEUE_MAX_ITEMS) return jsonResponse({ error: "queue_full" }, 409);

    const id = randomSuggestionId();
    this.ctx.storage.sql.exec(
      "INSERT INTO room_queue (id, video_id, title, artist, added_by, votes, added_at) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)",
      id,
      body.video_id,
      typeof body.title === "string" && body.title.trim().length > 0 ? body.title.trim().slice(0, 200) : null,
      typeof body.artist === "string" && body.artist.trim().length > 0 ? body.artist.trim().slice(0, 200) : null,
      "host",
      Date.now(),
    );
    this.publishQueueUpdate(room);

    const row = this.getRoomRow(room);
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

  webSocketClose(ws: WebSocketLike): void {
    this.releaseSupporterSlotIfAttached(ws);
    // v1.9: if this was the last authenticated host socket, start the
    // disconnect grace window (best-effort; expiry is re-checked on alarm).
    void this.handleHostDisconnect(ws).catch(() => {
      // Grace scheduling failed — the 60s live TTL still prunes the room.
    });
  }

  webSocketError(ws: WebSocketLike): void {
    this.releaseSupporterSlotIfAttached(ws);
    // Socket will be closed by the runtime; treat like a close for grace purposes.
    void this.handleHostDisconnect(ws).catch(() => {
      // Grace scheduling failed — the 60s live TTL still prunes the room.
    });
  }

  /** Give back one of the pass's concurrent-connection slots when the socket dies. */
  private releaseSupporterSlotIfAttached(ws: WebSocketLike): void {
    const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
    if (att?.supporter?.jti) releaseSupporterSlot(att.supporter.jti);
  }
}

interface DirectoryRow {
  relay_url: string;
  room: string;
  tag: string;
  verified: number;
  listeners: number | null;
  started_at: number;
  status: string;
  now_playing: string;
  updated_at: number;
  expires_at: number;
}

async function readJsonRecord(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await request.json();
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Global public-directory Durable Object. One row in schema_meta (no
 * user_version pragma, no secondary indexes). Holds verified local rooms plus
 * external Community Relay check-ins (verified:false, keyed by relay_url+room
 * locked to the first directory_key hash).
 */
export class DirectoryDurableObject {
  private readonly ctx: DurableObjectStateLike;
  private readonly env: Env;

  constructor(ctx: DurableObjectStateLike, env: Env) {
    this.ctx = ctx;
    this.env = env;
    this.ctx.blockConcurrencyWhile(async () => {
      const sql = this.ctx.storage.sql;
      sql.exec("CREATE TABLE IF NOT EXISTS schema_meta (id INTEGER PRIMARY KEY, version INTEGER NOT NULL)");
      sql.exec("INSERT OR IGNORE INTO schema_meta (id, version) VALUES (1, 1)");
      sql.exec(
        `CREATE TABLE IF NOT EXISTS directory_entries (
           relay_url TEXT NOT NULL,
           room TEXT NOT NULL,
           tag TEXT NOT NULL,
           verified INTEGER NOT NULL,
           listeners INTEGER,
           started_at INTEGER NOT NULL,
           status TEXT NOT NULL,
           now_playing TEXT NOT NULL,
           updated_at INTEGER NOT NULL,
           expires_at INTEGER NOT NULL,
           PRIMARY KEY (relay_url, room)
         )`,
      );
      sql.exec(
        `CREATE TABLE IF NOT EXISTS directory_locks (
           relay_url TEXT NOT NULL,
           room TEXT NOT NULL,
           key_sha256 TEXT NOT NULL,
           PRIMARY KEY (relay_url, room)
         )`,
      );
    });
  }

  private async scheduleAlarm(nextTs: number): Promise<void> {
    const current = await this.ctx.storage.getAlarm();
    if (current === null || nextTs < current) {
      await this.ctx.storage.setAlarm(nextTs);
    }
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    const sql = this.ctx.storage.sql;
    sql.exec("DELETE FROM directory_entries WHERE expires_at <= ?1", now);
    const next = sql
      .exec<{ ts: number }>("SELECT MIN(expires_at) AS ts FROM directory_entries")
      .toArray()[0];
    if (typeof next?.ts === "number") {
      await this.scheduleAlarm(next.ts);
    }
  }

  private upsertEntry(entry: {
    room: string;
    tag: DirectoryTag;
    verified: boolean;
    listeners: number | null;
    started_at: number;
    status: RoomStatus;
    now_playing: string;
    relay_url: string;
  }): number {
    const now = Date.now();
    const expiresAt = now + DIRECTORY_TTL_MS;
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO directory_entries
         (relay_url, room, tag, verified, listeners, started_at, status, now_playing, updated_at, expires_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
      entry.relay_url,
      entry.room,
      entry.tag,
      entry.verified ? 1 : 0,
      entry.listeners,
      entry.started_at,
      entry.status,
      entry.now_playing,
      now,
      expiresAt,
    );
    return expiresAt;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/directory.json" && request.method === "GET") {
      return this.handleDirectoryJson();
    }
    if (url.pathname === "/directory/checkin" && request.method === "POST") {
      return this.handleCheckin(request);
    }
    if (url.pathname === "/directory/upsert" && request.method === "POST") {
      return this.handleInternalUpsert(request);
    }
    if (url.pathname === "/directory/remove" && request.method === "POST") {
      return this.handleInternalRemove(request);
    }
    return jsonResponse({ error: "not_found" }, 404);
  }

  private async handleCheckin(request: Request): Promise<Response> {
    const auth = request.headers.get("authorization") ?? "";
    const bearer = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim();
    if (!bearer) return jsonResponse({ error: "missing_directory_key" }, 401);

    const body = await readJsonRecord(request);
    if (!body) return jsonResponse({ error: "invalid_json" }, 400);

    const room = validRoomId(body.room);
    if (!room) return jsonResponse({ error: "invalid_room" }, 400);
    const tag = validDirectoryTag(body.tag);
    if (!tag) return jsonResponse({ error: "invalid_tag" }, 400);
    const relayUrl = validateDirectoryRelayUrl(body.relay_url, false);
    if (!relayUrl) return jsonResponse({ error: "invalid_relay_url" }, 400);

    const now = Date.now();
    let startedAt = now;
    if (body.started_at !== undefined) {
      if (typeof body.started_at !== "number" || !Number.isFinite(body.started_at)) {
        return jsonResponse({ error: "invalid_started_at" }, 400);
      }
      startedAt = body.started_at;
    }
    let status: RoomStatus = "live";
    if (body.status !== undefined) {
      if (!isRoomStatus(body.status)) return jsonResponse({ error: "invalid_status" }, 400);
      status = body.status;
    }
    let nowPlaying = "";
    if (body.now_playing !== undefined) {
      if (typeof body.now_playing !== "string") {
        return jsonResponse({ error: "invalid_now_playing" }, 400);
      }
      nowPlaying = body.now_playing;
    } else {
      nowPlaying = nowPlayingFrom(
        typeof body.artist === "string" ? body.artist : null,
        typeof body.title === "string" ? body.title : null,
      );
    }

    const keyHash = await sha256OfKey(bearer);
    const sql = this.ctx.storage.sql;
    const lock = sql
      .exec<{ key_sha256: string }>(
        "SELECT key_sha256 FROM directory_locks WHERE relay_url = ?1 AND room = ?2",
        relayUrl,
        room,
      )
      .toArray()[0];
    if (lock && lock.key_sha256 !== keyHash) {
      return jsonResponse({ error: "directory_key_mismatch" }, 403);
    }
    if (!lock) {
      sql.exec(
        "INSERT INTO directory_locks (relay_url, room, key_sha256) VALUES (?1, ?2, ?3)",
        relayUrl,
        room,
        keyHash,
      );
    }

    if (status === "idle") {
      sql.exec("DELETE FROM directory_entries WHERE relay_url = ?1 AND room = ?2", relayUrl, room);
      return jsonResponse({ ok: true, room, verified: false, listed: false });
    }

    // Force verified:false and omit listeners regardless of what the client sent.
    const expiresAt = this.upsertEntry({
      room,
      tag,
      verified: false,
      listeners: null,
      started_at: startedAt,
      status,
      now_playing: nowPlaying,
      relay_url: relayUrl,
    });
    await this.scheduleAlarm(expiresAt);
    return jsonResponse({ ok: true, room, verified: false, expires_at: expiresAt });
  }

  private async handleInternalUpsert(request: Request): Promise<Response> {
    const body = await readJsonRecord(request);
    if (!body) return jsonResponse({ error: "invalid_json" }, 400);
    const room = validRoomId(body.room);
    if (!room) return jsonResponse({ error: "invalid_room" }, 400);
    const tag = validDirectoryTag(body.tag);
    if (!tag) return jsonResponse({ error: "invalid_tag" }, 400);
    const relayUrl = validateDirectoryRelayUrl(body.relay_url, true);
    if (!relayUrl) return jsonResponse({ error: "invalid_relay_url" }, 400);
    if (!isRoomStatus(body.status)) return jsonResponse({ error: "invalid_status" }, 400);
    const status = body.status;
    const startedAt =
      typeof body.started_at === "number" && Number.isFinite(body.started_at)
        ? body.started_at
        : Date.now();
    const listeners =
      typeof body.listeners === "number" && Number.isFinite(body.listeners)
        ? Math.max(0, Math.floor(body.listeners))
        : null;
    const nowPlaying =
      typeof body.now_playing === "string"
        ? body.now_playing
        : nowPlayingFrom(
            typeof body.artist === "string" ? body.artist : null,
            typeof body.title === "string" ? body.title : null,
          );

    const sql = this.ctx.storage.sql;
    if (status === "idle") {
      sql.exec("DELETE FROM directory_entries WHERE relay_url = ?1 AND room = ?2", relayUrl, room);
      return jsonResponse({ ok: true, room, verified: true, listed: false });
    }
    const expiresAt = this.upsertEntry({
      room,
      tag,
      verified: true,
      listeners,
      started_at: startedAt,
      status,
      now_playing: nowPlaying,
      relay_url: relayUrl,
    });
    await this.scheduleAlarm(expiresAt);
    return jsonResponse({ ok: true, room, verified: true, expires_at: expiresAt });
  }

  private async handleInternalRemove(request: Request): Promise<Response> {
    const body = await readJsonRecord(request);
    if (!body) return jsonResponse({ error: "invalid_json" }, 400);
    const room = validRoomId(body.room);
    if (!room) return jsonResponse({ error: "invalid_room" }, 400);
    const relayUrl = validateDirectoryRelayUrl(body.relay_url, true);
    if (!relayUrl) return jsonResponse({ error: "invalid_relay_url" }, 400);
    this.ctx.storage.sql.exec(
      "DELETE FROM directory_entries WHERE relay_url = ?1 AND room = ?2",
      relayUrl,
      room,
    );
    return jsonResponse({ ok: true });
  }

  private handleDirectoryJson(): Response {
    const now = Date.now();
    const rows = this.ctx.storage.sql
      .exec<DirectoryRow>(
        `SELECT relay_url, room, tag, verified, listeners, started_at, status,
                now_playing, updated_at, expires_at
           FROM directory_entries
          WHERE expires_at > ?1
          ORDER BY room ASC`,
        now,
      )
      .toArray();
    const rooms: DirectoryEntry[] = [];
    let updatedAt = 0;
    for (const row of rows) {
      const tag = validDirectoryTag(row.tag);
      if (!tag) continue;
      const status: RoomStatus = isRoomStatus(row.status) ? row.status : "live";
      const entry: DirectoryEntry = {
        room: row.room,
        tag,
        verified: row.verified !== 0,
        started_at: row.started_at,
        status,
        now_playing: row.now_playing,
        relay_url: row.relay_url,
      };
      if (typeof row.listeners === "number") entry.listeners = row.listeners;
      rooms.push(entry);
      if (row.updated_at > updatedAt) updatedAt = row.updated_at;
    }
    const payload: DirectoryPayload = {
      v: 1,
      updated_at: updatedAt || now,
      rooms,
    };
    return jsonResponse(payload, 200, { "cache-control": "public, max-age=15" });
  }
}

// WebSocketPair is a Workers runtime global (not in DOM lib types used here).
declare class WebSocketPair {
  0: unknown;
  1: unknown;
}

interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

function defaultCache(): Cache | null {
  const maybe = (globalThis as unknown as { caches?: { default?: Cache } }).caches;
  return maybe?.default ?? null;
}

function directoryCacheKey(origin: string): Request {
  return new Request(new URL("/directory.json", origin).toString());
}

function invalidateDirectoryCache(origin: string, ctx?: ExecutionContextLike): void {
  const cache = defaultCache();
  if (!cache) return;
  const key = directoryCacheKey(origin);
  const deletion = Promise.resolve(cache.delete(key)).catch(() => undefined);
  if (ctx) ctx.waitUntil(deletion);
  else void deletion;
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

    // v2.2: public chat-bot endpoint + host-authenticated queue API (singular
    // /room/ paths, routed straight to the room DO).
    const roomApi = /^\/room\/([^/]+)\/(next|queue)$/.exec(url.pathname);
    if (roomApi) {
      const room = validRoomId(decodeURIComponent(roomApi[1]!));
      if (!room) return jsonResponse({ error: "invalid_room" }, 400);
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
