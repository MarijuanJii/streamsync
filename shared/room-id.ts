// ---------------------------------------------------------------------------
// Room IDs (SPEC.md §2): lowercase, ^[a-z0-9_-]{3,32}$
// ---------------------------------------------------------------------------

export const ROOM_ID_RE = /^[a-z0-9_-]{3,32}$/;

/** Lowercase a room id (null/undefined/non-string -> ""). */
export function normalizeRoomId(room: unknown): string {
  return typeof room === "string" ? room.toLowerCase() : "";
}

/** True when the lowercased id matches ^[a-z0-9_-]{3,32}$. */
export function isValidRoomId(room: unknown): boolean {
  return ROOM_ID_RE.test(normalizeRoomId(room));
}

/** Normalized room id, or null when invalid. */
export function validRoomId(room: unknown): string | null {
  const normalized = normalizeRoomId(room);
  return ROOM_ID_RE.test(normalized) ? normalized : null;
}

/**
 * v2.4.1: explicit validator name used by chat-frame validation (the optional
 * `room_id` field on inbound chat frames). Same contract as validRoomId:
 * returns the lowercased id when it matches ^[a-z0-9_-]{3,32}$, else null.
 */
export function validateRoomId(room: unknown): string | null {
  return validRoomId(room);
}

