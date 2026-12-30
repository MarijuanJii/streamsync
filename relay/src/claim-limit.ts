import { sha256OfKey } from "../../shared/protocol.ts";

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

export async function claimAllowed(request: Request): Promise<boolean> {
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
