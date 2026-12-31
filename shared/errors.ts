/** The error code the relay's daily quota guard answers with (v2.3). */
export const DAILY_QUOTA_EXCEEDED_ERROR = "daily_quota_exceeded";

/**
 * v2.3: true ONLY for the relay's explicit daily-quota 429 — HTTP 429 with a
 * JSON body carrying `error: "daily_quota_exceeded"`. The client quota banner
 * is gated on this exact signal; hosting-platform HTML limit pages and the
 * relay's per-endpoint rate limits no longer raise it.
 */
export function isDailyQuotaExceeded429(
  status: number,
  bodyText: string,
): boolean {
  if (status !== 429) return false;
  try {
    const parsed: unknown = JSON.parse(bodyText);
    return (
      parsed !== null &&
      typeof parsed === "object" &&
      (parsed as { error?: unknown }).error === DAILY_QUOTA_EXCEEDED_ERROR
    );
  } catch {
    return false; // not JSON — a platform HTML/plain-text page, not our signal
  }
}
