/**
 * StreamSync relay HTTP client helpers (extracted from backend.ts).
 *
 * Owns every outbound fetch the engine makes toward relays/directories:
 * timeout-tracked requests with controller bookkeeping, best-effort shutdown
 * fetches, Retry-After parsing, response-error formatting, and the shared
 * quota-exhausted message. Also hosts the tiny record/error guards used by
 * both the fetch helpers and the engine's packet parsers.
 */

// ---------------------------------------------------------------------------
// Small shared guards (used by engine parsers as well as the fetch helpers)
// ---------------------------------------------------------------------------

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// ---------------------------------------------------------------------------
// Response error formatting
// ---------------------------------------------------------------------------

export function formatResponseError(text: string): string {
  if (!text) return '';
  try {
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed) && typeof parsed.error === 'string') {
      return ` (${parsed.error})`;
    }
  } catch {
    // Not JSON; include a short text snippet.
  }
  const trimmed = text.trim();
  return trimmed.length > 0 ? ` (${trimmed.slice(0, 120)})` : '';
}

/** Shown when the default community relay's Cloudflare Free quota is spent. */
export const QUOTA_ERROR =
  'Community relay hit its daily free limit (resets 00:00 UTC). ' +
  'Switch Relay origin in Settings or deploy your own free relay (see Setup Guide).';

// ---------------------------------------------------------------------------
// Fetch helpers
// ---------------------------------------------------------------------------

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  controllers: Set<AbortController>,
): Promise<Response> {
  const controller = new AbortController();
  let released = false;
  // Release on the deadline path too, so an aborted request does not keep its
  // controller tracked in the set until engine stop.
  const timer = setTimeout(() => {
    controller.abort();
    released = true;
    controllers.delete(controller);
  }, timeoutMs);
  controllers.add(controller);
  const release = (): void => {
    if (released) return;
    released = true;
    clearTimeout(timer);
    controllers.delete(controller);
  };
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.body) {
      release();
      return res;
    }
    // Keep the abort timer armed until response bodies finish reading so a
    // stalled body cannot hang callers (json/text/error text) indefinitely.
    const keepAlive =
      <T>(read: () => Promise<T>): (() => Promise<T>) =>
      async () => {
        try {
          return await read();
        } finally {
          release();
        }
      };
    res.json = keepAlive(res.json.bind(res));
    res.text = keepAlive(res.text.bind(res));
    return res;
  } catch (err) {
    release();
    throw err;
  }
}

/** Parses a Retry-After header (delta-seconds or HTTP-date), clamped to 10min. */
export function retryAfterMs(res: Response): number {
  const header = res.headers.get('retry-after') ?? '';
  const seconds = Number.parseInt(header.trim(), 10);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds, 600) * 1_000;
  }
  const when = Date.parse(header);
  if (Number.isFinite(when)) {
    return Math.min(Math.max(when - Date.now(), 1_000), 600_000);
  }
  return 30_000;
}

/** Fire-and-forget fetch with its own timeout for shutdown-time best effort. */
export async function fetchBestEffort(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    res.body?.cancel().catch(() => undefined);
  } finally {
    clearTimeout(timer);
  }
}
