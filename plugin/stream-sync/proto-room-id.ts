// ---------------------------------------------------------------------------
// Room IDs (SPEC.md §2): lowercase, ^[a-z0-9_-]{3,32}$
// ---------------------------------------------------------------------------

export const ROOM_ID_RE = /^[a-z0-9_-]{3,32}$/;

/** Lowercase a room id (null/undefined/non-string -> ""). */
export function normalizeRoomId(room: unknown): string {
  return typeof room === 'string' ? room.toLowerCase() : '';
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
