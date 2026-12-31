/**
 * StreamSync daily quota guard (Pass 4 modularization).
 *
 * Pure, dependency-free module so it can be unit-tested directly with Node's
 * native TypeScript type-stripping (see scripts/audit.mjs). The day key is
 * recomputed from `now()` on every call — never cached — so a guard instance
 * rolls over correctly when the injected clock crosses UTC midnight.
 *
 * Semantics:
 *   - tryConsume(true): supporter traffic always passes, never increments,
 *     and does not consume budget.
 *   - tryConsume(false): public traffic increments today's counter; once the
 *     soft cap is reached the request is rejected WITHOUT incrementing and
 *     retryAfterSec reports the seconds until the next UTC midnight reset.
 */

/** Default daily soft cap for public (non-supporter) requests. v2.3: reclaimed
 * the unused 25K/day buffer — 95,000 keeps a 5,000-request margin below the
 * Cloudflare Workers Free tier's 100,000 req/day limit. */
export const DAILY_SOFT_CAP = 95_000;

export interface QuotaDecision {
  ok: boolean;
  remaining: number;
  retryAfterSec: number;
}

export interface QuotaGuardOptions {
  /** Defaults to DAILY_SOFT_CAP. */
  softCap?: number;
  /** Defaults to Date.now; injectable for rollover tests. */
  now?: () => number;
  /** Shared counter store keyed by "public:<YYYY-MM-DD>" UTC day key. */
  store?: Map<string, number>;
}

export interface QuotaGuard {
  tryConsume(isSupporter: boolean): QuotaDecision;
  /** softCap - today's count (min 0). */
  remaining(): number;
  /** Today's consumed count (test helper). */
  count(): number;
}

const DAY_MS = 86_400_000;

function utcDayKey(ts: number): string {
  return `public:${new Date(ts).toISOString().slice(0, 10)}`;
}

function msUntilNextUtcMidnight(ts: number): number {
  return DAY_MS - (ts % DAY_MS);
}

export function createQuotaGuard(options: QuotaGuardOptions = {}): QuotaGuard {
  const softCap = options.softCap ?? DAILY_SOFT_CAP;
  const now = options.now ?? ((): number => Date.now());
  const store = options.store ?? new Map<string, number>();

  function count(): number {
    return store.get(utcDayKey(now())) ?? 0;
  }

  function remaining(): number {
    return Math.max(0, softCap - count());
  }

  function tryConsume(isSupporter: boolean): QuotaDecision {
    const ts = now();
    const key = utcDayKey(ts);
    const used = store.get(key) ?? 0;
    if (isSupporter) {
      return { ok: true, remaining: Math.max(0, softCap - used), retryAfterSec: 0 };
    }
    if (used >= softCap) {
      return {
        ok: false,
        remaining: 0,
        retryAfterSec: Math.ceil(msUntilNextUtcMidnight(ts) / 1000),
      };
    }
    store.set(key, used + 1);
    return { ok: true, remaining: Math.max(0, softCap - (used + 1)), retryAfterSec: 0 };
  }

  return { tryConsume, remaining, count };
}
