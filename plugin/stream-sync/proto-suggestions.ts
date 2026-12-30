// ---------------------------------------------------------------------------
// Listener track suggestions (opt-in per room via `allow_suggestions`)
// ---------------------------------------------------------------------------

/** YouTube video id shape used for suggestion validation. */
export const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** True when `value` is an 11-char YouTube video id. */
export function isValidVideoId(value: unknown): value is string {
  return typeof value === 'string' && VIDEO_ID_RE.test(value);
}

/** Listener WebSocket → relay: propose a track for the host to consider. */
export interface SuggestMessage {
  type: 'suggest';
  video_id: string;
  title?: string;
  /** Optional listener display name shown to the host alongside the suggestion. */
  sender?: string;
}

/** Relay → host WebSocket: a listener suggested a track (never broadcast). */
export interface SuggestionForward {
  type: 'suggestion';
  id: string;
  video_id: string;
  title?: string;
  /** Sanitized listener display name (relay falls back to "Listener"). */
  sender: string;
  received_at: number;
}
