/**
 * v2.4.0: rate limiting for `POST /directory/checkin` — the only route this
 * module guards. `/rooms/:id/publish` and `/rooms/:id/ws` are untouched.
 *
 * Two independent limits, both enforced in memory on the Directory Durable
 * Object (best-effort: a DO restart simply resets the windows, which is a
 * safe failure mode for a heartbeat endpoint):
 *  - per client IP: at most CHECKIN_IP_MAX check-ins per rolling
 *    CHECKIN_IP_WINDOW_MS window;
 *  - per room: at least CHECKIN_ROOM_MIN_INTERVAL_MS between accepted
 *    check-ins for the same room id.
 *
 * Exceeding either limit yields HTTP 429 `{ error: "rate_limited" }` —
 * callers decide the response; this module only returns a boolean verdict.
 */

/** Rolling window length for the per-IP check-in budget (ms). */
export const CHECKIN_IP_WINDOW_MS = 60_000;
/** Max accepted check-ins per IP inside CHECKIN_IP_WINDOW_MS. */
export const CHECKIN_IP_MAX = 6;
/** Minimum gap between two accepted check-ins for the same room (ms). */
export const CHECKIN_ROOM_MIN_INTERVAL_MS = 10_000;

/** Timestamps of an IP's recent check-ins, oldest first (pruned on read). */
const ipHits = new Map<string, number[]>();
/** Last accepted check-in timestamp per room id. */
const roomLastAt = new Map<string, number>();

/** Above this many tracked IPs, expired entries are swept to bound memory. */
const IP_SWEEP_THRESHOLD = 4096;

/**
 * Best-effort client IP for the rate-limit key: Cloudflare's verified
 * `cf-connecting-ip` first, then the left-most `x-forwarded-for` entry, then
 * a shared "unknown" bucket (still limited, just not per-caller).
 */
export function checkinClientIp(headers: Headers): string {
  const cf = headers.get("cf-connecting-ip");
  if (cf !== null && cf.trim().length > 0) return cf.trim();
  const xff = headers.get("x-forwarded-for");
  if (xff !== null) {
    const first = xff.split(",")[0]?.trim();
    if (first !== undefined && first.length > 0) return first;
  }
  return "unknown";
}

/**
 * Record (and verdict) one check-in attempt. Returns true when the check-in
 * is allowed — both timestamps are then recorded — and false when either the
 * per-IP budget or the per-room minimum interval is exceeded, in which case
 * nothing is recorded so a rejected burst cannot stretch the room window.
 */
export function allowDirectoryCheckin(ip: string, room: string, now = Date.now()): boolean {
  const lastRoom = roomLastAt.get(room);
  if (lastRoom !== undefined && now - lastRoom < CHECKIN_ROOM_MIN_INTERVAL_MS) return false;

  let hits = ipHits.get(ip);
  if (hits === undefined) {
    hits = [];
    ipHits.set(ip, hits);
  }
  while (hits.length > 0 && now - hits[0]! >= CHECKIN_IP_WINDOW_MS) hits.shift();
  if (hits.length >= CHECKIN_IP_MAX) return false;

  hits.push(now);
  roomLastAt.set(room, now);

  if (ipHits.size > IP_SWEEP_THRESHOLD) {
    for (const [key, list] of ipHits) {
      const newest = list[list.length - 1];
      if (list.length === 0 || newest === undefined || now - newest >= CHECKIN_IP_WINDOW_MS) {
        ipHits.delete(key);
      }
    }
    for (const [key, ts] of roomLastAt) {
      if (now - ts >= CHECKIN_IP_WINDOW_MS) roomLastAt.delete(key);
    }
  }
  return true;
}
