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
import { LIVE_TTL_MS } from "./constants.ts";
import type { WebSocketLike } from "./types.ts";
import type { RoomRow, RoomSocketAttachment } from "./room-types.ts";
import type { RoomDurableObject } from "./room.ts";

  /**
   * Single-alarm discipline (SPEC.md §3): only call setAlarm when the new
   * deadline is earlier than the currently scheduled alarm — never on every
   * 45s keepalive. alarm() prunes and schedules the next earliest deadline.
   */
export async function scheduleAlarm(r: RoomDurableObject, nextTs: number): Promise<void> {
    const current = await r.ctx.storage.getAlarm();
    if (current === null || nextTs < current) {
      await r.ctx.storage.setAlarm(nextTs);
    }
  }


export async function alarm(r: RoomDurableObject, ): Promise<void> {
    const now = Date.now();
    const sql = r.ctx.storage.sql;
    // v1.9: host disconnect grace period. The deadline lives in DO storage so
    // it survives hibernation; when it elapses with no host reconnected, the
    // room transitions to "idle" (mirroring an explicit idle publish).
    const graceDeadline = await r.ctx.storage.get<number>("host_grace_deadline");
    let pendingGrace: number | null = null;
    if (typeof graceDeadline === "number") {
      if (graceDeadline <= now) {
        await r.ctx.storage.delete("host_grace_deadline");
        await r.transitionIdleAfterGrace(now);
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
      await r.scheduleAlarm(Math.min(...deadlines));
    }
  }

  /**
   * v1.9: cancel a pending host disconnect grace period. Called whenever the
   * host proves it is back: a successful claim, state publish, or authenticated
   * host hello on a WebSocket.
   */
export async function cancelHostGrace(r: RoomDurableObject, ): Promise<void> {
    await r.ctx.storage.delete("host_grace_deadline");
  }

  /**
   * v1.9: start (or restart) the grace window after the last authenticated
   * host socket closed. No-op when another host socket is still connected.
   */
export async function handleHostDisconnect(r: RoomDurableObject, ws: WebSocketLike): Promise<void> {
    const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
    if (!att || att.role !== "host") return; // listeners closing need no grace
    const otherHost = r.ctx.getWebSockets().some((candidate) => {
      if (candidate === ws) return false; // the closing socket itself
      const candidateAtt = candidate.deserializeAttachment() as RoomSocketAttachment | null;
      return candidateAtt?.role === "host";
    });
    if (otherHost) return; // a host is still connected — stay live
    // v2.4.3: instant offline broadcast — the moment the last host socket
    // closes, transition to idle right away instead of waiting out the grace
    // window, so listeners see the room go offline immediately.
    await transitionIdleAfterGrace(r, Date.now());
  }

  /**
   * v1.9: grace period elapsed with no host reconnected — transition the live
   * room to "idle" exactly like an explicit idle publish would: clear the
   * Up-Next Queue, persist + broadcast an idle packet, and delist from the
   * directory. No-op when the room row is already gone or expired.
   */
export async function transitionIdleAfterGrace(r: RoomDurableObject, now: number): Promise<void> {
    const sql = r.ctx.storage.sql;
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
    const packet = r.idlePacket(row.room, origin, seq);
    sql.exec("DELETE FROM room_queue");
    sql.exec(
      "UPDATE rooms SET seq = ?2, state_json = ?3, started_at = ?4, live_expires_at = ?5 WHERE room = ?1",
      row.room,
      seq,
      JSON.stringify(packet),
      packet.started_at,
      now + LIVE_TTL_MS,
    );
    r.broadcast(packet);
    await r.syncDirectory("remove", { room: row.room, relay_url: origin });
  }

  /** Keep background work alive past the HTTP response when the runtime supports it. */
export function defer(r: RoomDurableObject, promise: Promise<unknown>): void {
    if (typeof r.ctx.waitUntil === "function") {
      r.ctx.waitUntil(promise);
      return;
    }
    void promise.catch(() => {});
  }
