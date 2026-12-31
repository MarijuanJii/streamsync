// ---------------------------------------------------------------------------
// v2.3 Paid / tip-gated Up-Next Queue: schema migration, tip normalization,
// tipId idempotency (replay defense) and queue-mode helpers. Hosts toggle
// `paid_queue` + `min_tip` + `queue_mode` via publish; the relay enforces.
// ---------------------------------------------------------------------------

import type { QueueMode } from "../../shared/protocol.ts";
import type { RoomSocketAttachment } from "./room-types.ts";
import type { SqlStorage } from "./types.ts";
import type { RoomDurableObject } from "./room.ts";

/** Longest tipId we accept (bots emit short UUID-ish tokens; cap for safety). */
export const TIP_ID_MAX_LEN = 64;

/** Idempotent schema migration: tip-dedup table + `priority` column on
 *  room_queue. Safe to call on every cold start and before any queue read —
 *  legacy rooms (created before v2.3) gain the column via ALTER TABLE here. */
export function ensureQueueSchema(sql: SqlStorage): void {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS tip_dedup (" +
      "tip_id TEXT PRIMARY KEY, room TEXT NOT NULL, added_at INTEGER NOT NULL)",
  );
  const cols = sql.exec<{ name: string }>("PRAGMA table_info(room_queue)").toArray();
  // PRAGMA returns zero rows when the table does not exist yet (fresh DO that
  // has not run its CREATE TABLE) — nothing to migrate in that case.
  if (cols.length > 0 && !cols.some((c) => c.name === "priority")) {
    sql.exec("ALTER TABLE room_queue ADD COLUMN priority INTEGER DEFAULT 0");
  }
}

/** Trimmed tipId, or null when absent/oversized/empty. */
export function normalizeTipId(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  if (trimmed.length === 0 || trimmed.length > TIP_ID_MAX_LEN) return null;
  return trimmed;
}

/** Tip amount in whole cents, or -1 when absent/not a finite non-negative number. */
export function normalizeTipCents(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return -1;
  return Math.floor(v);
}

/** Host-published minimum tip in cents (finite, ≥ 0, floored; default 0). */
export function clampMinTip(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return 0;
  return Math.floor(v);
}

/** True for the three legal queue modes. */
export function isValidQueueMode(v: unknown): v is QueueMode {
  return v === "queue" || v === "next" || v === "skip";
}

/** Lenient mode normalization for packet building (invalid → default). */
export function normalizeQueueMode(v: unknown): QueueMode {
  return isValidQueueMode(v) ? v : "queue";
}

/** Row priority for a queue mode: "next"/"skip" head-insert, "queue" appends. */
export function queuePriorityFor(mode: QueueMode | undefined | null): number {
  return mode === "next" || mode === "skip" ? 1 : 0;
}

/** True when this tipId was already recorded for ANY room (replay defense). */
export function tipSeen(r: RoomDurableObject, tipId: string): boolean {
  const rows = r.ctx.storage.sql
    .exec("SELECT 1 AS seen FROM tip_dedup WHERE tip_id = ?1 LIMIT 1", tipId)
    .toArray();
  return rows.length > 0;
}

/** Record a tipId as processed (called after a successful queue insert). */
export function recordTip(r: RoomDurableObject, tipId: string, room: string): void {
  r.ctx.storage.sql.exec(
    "INSERT OR IGNORE INTO tip_dedup (tip_id, room, added_at) VALUES (?1, ?2, ?3)",
    tipId,
    room,
    Date.now(),
  );
}

/** Best-effort "skip current track" hint to the connected host socket (mode
 *  "skip"). No-op when no authenticated host socket is attached. */
export function sendSkipHint(r: RoomDurableObject, id: string, videoId: string): void {
  const hostSocket = r.ctx.getWebSockets().find((candidate) => {
    const att = candidate.deserializeAttachment() as RoomSocketAttachment | null;
    return att?.role === "host";
  });
  if (!hostSocket) return;
  try {
    hostSocket.send(JSON.stringify({ type: "queue_skip_hint", id, video_id: videoId }));
  } catch {
    // Socket died between lookup and send — the queued item still stands.
  }
}
