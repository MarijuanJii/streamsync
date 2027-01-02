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
import { handleDirectoryPrimary } from "./directory-federation.ts";
import { DIRECTORY_TTL_MS } from "./constants.ts";
import { allowDirectoryCheckin, checkinClientIp } from "./directory-limit.ts";
import { isRoomStatus, jsonResponse, nowPlayingFrom, readJsonRecord } from "./util.ts";
import type { DurableObjectStateLike, Env } from "./types.ts";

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
    if (url.pathname === "/directory/primary") {
      return handleDirectoryPrimary(this.ctx, this.env, request, (ts) => this.scheduleAlarm(ts));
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
    if (!allowDirectoryCheckin(checkinClientIp(request.headers), room)) return jsonResponse({ error: "rate_limited" }, 429); // v2.4.0 checkin-only limit, placed after auth/key-lock and before any write so a 429 records nothing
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
    return jsonResponse(payload, 200, { "cache-control": "no-store" }); // v2.4.3: directory must always be fresh
  }
}
