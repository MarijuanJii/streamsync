/** Error strings the relay itself returns on its own rate-limit 429s. */
export const RELAY_RATE_LIMIT_ERRORS = [
  'claim_rate_limited',
  'rate_limited',
  'checkin_rate_limited',
] as const;

/**
 * True when a 429 response is the hosting platform's daily limit (e.g. the
 * Cloudflare Workers Free quota, error 1015) rather than our relay's own
 * rate limiting. The relay always answers its own 429s with JSON carrying an
 * `error` key; platform limits return HTML/plain text without that field.
 */
export function isPlatformDailyLimit429(
  status: number,
  bodyText: string,
): boolean {
  if (status !== 429) return false;
  try {
    const parsed: unknown = JSON.parse(bodyText);
    if (
      parsed !== null &&
      typeof parsed === 'object' &&
      typeof (parsed as { error?: unknown }).error === 'string'
    ) {
      const error = (parsed as { error: string }).error;
      return !(RELAY_RATE_LIMIT_ERRORS as readonly string[]).includes(error);
    }
  } catch {
    // Not JSON — a platform HTML/plain-text limit page.
  }
  return true;
}
