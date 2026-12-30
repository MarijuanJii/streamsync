import type { Env } from "./types.ts";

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
export function acquireSupporterSlot(jti: string): boolean {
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
export function releaseSupporterSlot(jti: string): void {
  const slot = supporterSlots.get(jti);
  if (!slot) return;
  slot.n -= 1;
  slot.at = Date.now();
  if (slot.n <= 0) supporterSlots.delete(jti);
}

export function revokedSupporterIds(env: Env): string[] {
  return String(env.SUPPORTER_REVOKED ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}
