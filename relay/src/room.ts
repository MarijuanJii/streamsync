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

import { jsonResponse } from "./util.ts";
import type { DurableObjectStateLike, WebSocketLike, Env } from "./types.ts";
import type { ClaimRow, RoomRow, RoomSocketAttachment } from "./room-types.ts";
import { releaseSupporterSlot } from "./supporter-slots.ts";

import * as room_state from "./room-state.ts";

import * as room_lifecycle from "./room-lifecycle.ts";

import * as room_http from "./room-http.ts";

import * as room_publish from "./room-publish.ts";

import * as room_ws from "./room-ws.ts";

import * as room_queue from "./room-queue.ts";

import * as room_public_api from "./room-public-api.ts";
import * as room_chat_api from "./room-chat-api.ts";

import * as room_host_actions from "./room-host-actions.ts";

import * as room_frame from "./room-frame.ts";

import * as room_chat from "./room-chat.ts";

import * as room_mod from "./room-mod.ts";



export class RoomDurableObject {

  readonly ctx: DurableObjectStateLike;
  readonly env: Env;
  /** Listener count hysteresis for free-tier poll fallback (SPEC.md §3). */
  pollFallbackSince: number | null = null;
  /** Keepalive write-skip optimization (handlePublish): the last packet
   * broadcast and when. Persisted rows go stale while routine keepalives are
   * skipped, so pos-progression checks compare against these in-memory values.
   * After DO hibernation they reset to null and the next publish persists
   * normally — a safe failure mode. */
  lastBroadcastPacket: RoomStatePacket | null = null;
  lastBroadcastAt: number | null = null;
  /** Directory upsert throttle: key (status|now_playing|tag) of the last
   * routine upsert and its timestamp. A key change or a removal resets it so
   * meaningful changes always reach the directory immediately. */
  lastDirectoryKey: string | null = null;
  lastDirectoryUpsertAt: number | null = null;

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

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const origin = url.origin;
    // v2.2: singular /room/... chat-bot + queue API (deliberately distinct from
    // the plural /rooms/... protocol routes below).
    const roomApi = /^\/room\/([^/]+)\/(next|queue|chat|mod)$/.exec(url.pathname);
    if (roomApi) {
      const apiRoom = validRoomId(decodeURIComponent(roomApi[1]!));
      if (!apiRoom) return jsonResponse({ error: "invalid_room" }, 400);
      if (roomApi[2] === "next" && request.method === "GET") return this.handleNextHttp(request, apiRoom);
      if (roomApi[2] === "queue" && request.method === "POST") return this.handleQueueAddHttp(request, apiRoom);
      if (roomApi[2] === "chat" && request.method === "GET") return this.handleChatHttp(apiRoom);
      // v2.4.4: moderation actions only — playback/key/webhook mutations are
      // host-only routes and never accept a mod key here (403 upstream).
      if (roomApi[2] === "mod" && request.method === "POST") return this.handleModHttp(request, apiRoom);
      return jsonResponse({ error: "method_not_allowed" }, 405);
    }
    const match = /^\/rooms\/([^/]+)\/(claim|state|state\.json|ws|ping|queue-remove|skip|clear-queue)$/.exec(url.pathname);
    if (!match) return jsonResponse({ error: "not_found" }, 404);
    const room = validRoomId(decodeURIComponent(match[1]!));
    if (!room) return jsonResponse({ error: "invalid_room" }, 400);
    const action = match[2]!;

    if (action === "claim" && request.method === "POST") return this.handleClaim(request, room);
    if (action === "state" && request.method === "POST") return this.handlePublish(request, room, origin);
    if (action === "queue-remove" && request.method === "POST") return this.handleQueueRemoveHttp(request, room);
    if (action === "skip") return this.handleSkipHttp(request, room);
    if (action === "clear-queue") return this.handleClearQueueHttp(request, room);
    if (action === "state.json" && request.method === "GET") return this.handleStateJson(room, origin);
    if (action === "ws" && request.method === "GET") return this.handleWebSocket(request, room);
    if (action === "ping" && request.method === "POST") return this.handlePing(request, room);
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  /** Lightweight RTT clock-sync ping/pong over the room socket (JSON, also "ping" text). */
  async webSocketMessage(ws: WebSocketLike, message: string | ArrayBuffer): Promise<void> {
    await room_frame.handleWsFrame(this, ws, message);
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

  // Delegators to the extracted room modules; explicit signatures mirror each
  // helper so call sites stay fully typed.

  getClaim(room: string): ClaimRow | undefined { return room_state.getClaim(this, room); }

  getRoomRow(room: string): RoomRow | undefined { return room_state.getRoomRow(this, room); }

  tier(): RelayTier { return room_state.tier(this); }

  wsShards(): number { return room_state.wsShards(this); }

  modeForListeners(listeners: number): RoomMode { return room_state.modeForListeners(this, listeners); }

  activePollListeners(now = Date.now()): number { return room_state.activePollListeners(this, now); }

  totalListeners(now = Date.now()): number { return room_state.totalListeners(this, now); }

  buildPacket(room: string, seq: number, host: HostStatePublish, prev: RoomStatePacket | null, origin: string): RoomStatePacket {
    return room_state.buildPacket(this, room, seq, host, prev, origin);
  }

  readQueue(): QueueItem[] { return room_state.readQueue(this); }

  publishQueueUpdate(room: string): void { room_state.publishQueueUpdate(this, room); }

  idlePacket(room: string, origin: string, seq = 0): RoomStatePacket {
    return room_state.idlePacket(this, room, origin, seq);
  }

  broadcast(packet: RoomStatePacket): void { room_state.broadcast(this, packet); }

  scheduleAlarm(nextTs: number): Promise<void> { return room_lifecycle.scheduleAlarm(this, nextTs); }

  alarm(): Promise<void> { return room_lifecycle.alarm(this); }

  cancelHostGrace(): Promise<void> { return room_lifecycle.cancelHostGrace(this); }

  handleHostDisconnect(ws: WebSocketLike): Promise<void> { return room_lifecycle.handleHostDisconnect(this, ws); }

  transitionIdleAfterGrace(now: number): Promise<void> {
    return room_lifecycle.transitionIdleAfterGrace(this, now);
  }

  defer(promise: Promise<unknown>): void { room_lifecycle.defer(this, promise); }

  handleClaim(request: Request, room: string): Promise<Response> {
    return room_http.handleClaim(this, request, room);
  }

  syncDirectory(action: "upsert" | "remove", body: Record<string, unknown>): Promise<void> {
    return room_http.syncDirectory(this, action, body);
  }

  handlePing(request: Request, room: string): Promise<Response> {
    return room_http.handlePing(this, request, room);
  }

  handleStateJson(room: string, origin: string): Response {
    return room_http.handleStateJson(this, room, origin);
  }

  handlePublish(request: Request, room: string, origin: string): Promise<Response> {
    return room_publish.handlePublish(this, request, room, origin);
  }

  handleWebSocket(request: Request, room: string): Promise<Response> {
    return room_ws.handleWebSocket(this, request, room);
  }

  handleHostHello(ws: WebSocketLike, key: unknown): Promise<void> {
    return room_ws.handleHostHello(this, ws, key);
  }

  handleSuggest(ws: WebSocketLike, videoId: unknown, title: unknown, sender: unknown): void {
    room_ws.handleSuggest(this, ws, videoId, title, sender);
  }

  handleReact(ws: WebSocketLike, emoji: unknown, sender: unknown, nonce?: unknown): void {
    room_ws.handleReact(this, ws, emoji, sender, nonce);
  }

  handleChat(ws: WebSocketLike, text: unknown, sender: unknown, platform?: unknown, roomId?: unknown, replyTo?: unknown, chatterId?: unknown, modKey?: unknown, homeRoomId?: unknown): void {
    room_chat.handleChat(this, ws, text, sender, platform, roomId, replyTo, chatterId, modKey, homeRoomId);
  }
  handleQueueAdd(ws: WebSocketLike, videoId: unknown, title: unknown, artist: unknown, durationS: unknown, sender: unknown, tipIdRaw?: unknown, tipCentsRaw?: unknown): void {
    room_queue.handleQueueAdd(this, ws, videoId, title, artist, durationS, sender, tipIdRaw, tipCentsRaw);
  }

  handleQueueVote(ws: WebSocketLike, id: unknown): void { room_queue.handleQueueVote(this, ws, id); }

  handleQueueRemove(ws: WebSocketLike, id: unknown, videoId: unknown): void {
    room_queue.handleQueueRemove(this, ws, id, videoId);
  }

  handleQueueRemoveHttp(request: Request, room: string): Promise<Response> {
    return room_queue.handleQueueRemoveHttp(this, request, room);
  }

  maybePostDiscordEmbed(
    room: string,
    packet: RoomStatePacket,
    prev: RoomStatePacket | null,
  ): Promise<void> {
    return room_public_api.maybePostDiscordEmbed(this, room, packet, prev);
  }

  bumpSuggestionCount(): Promise<void> { return room_public_api.bumpSuggestionCount(this); }

  handleNextHttp(request: Request, room: string): Promise<Response> {
    return room_public_api.handleNextHttp(this, request, room);
  }

  handleQueueAddHttp(request: Request, room: string): Promise<Response> {
    return room_public_api.handleQueueAddHttp(this, request, room);
  }

  /** v2.4.3: public chat history (delegator; logic lives in room-chat-api.ts). */
  handleChatHttp(room: string): Promise<Response> {
    return room_chat_api.handleChatHttp(this, room);
  }

  /** v2.4.4: POST /room/:id/mod — host-or-mod-key moderation dispatch. */
  handleModHttp(request: Request, room: string): Promise<Response> {
    return room_mod.handleModHttp(this, request, room);
  }

  handleSkipHttp(request: Request, room: string): Promise<Response> { return room_host_actions.handleSkipHttp(this, request, room); }
  handleClearQueueHttp(request: Request, room: string): Promise<Response> { return room_host_actions.handleClearQueueHttp(this, request, room); }

}
