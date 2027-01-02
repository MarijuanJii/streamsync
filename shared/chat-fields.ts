// ---------------------------------------------------------------------------
// v2.4.1: rich chat frame fields — platform tag, reply context. Kept in a
// focused module so room-fields.ts stays under the LOC audit cap.
// ---------------------------------------------------------------------------

import { sanitizeChatText } from "./room-fields.ts";

/** Closed enum of platforms a room message can originate from. */
export const CHAT_PLATFORMS = ["twitch", "youtube", "kick", "music"] as const;

export type ChatPlatform = (typeof CHAT_PLATFORMS)[number];

/** True when `value` is one of the four allowlisted platform tags. */
export function isChatPlatform(value: unknown): value is ChatPlatform {
  return (CHAT_PLATFORMS as readonly string[]).includes(value as string);
}

/**
 * Normalize an inbound platform tag: allowlisted values pass through, anything
 * else (missing, wrong type, unknown) falls back to "music" so pre-v2.4.1
 * clients that never send the field keep working unchanged.
 */
export function normalizeChatPlatform(value: unknown): ChatPlatform {
  return isChatPlatform(value) ? value : "music";
}

/** v2.4.1: compact reply context attached to a chat message (Twitch-style). */
export interface ChatReplyTo {
  sender: string; // ≤32 chars after sanitizing
  snippet: string; // ≤50 chars after sanitizing
}

/** Max sender length kept inside a reply_to context. */
export const CHAT_REPLY_SENDER_MAX = 32;

/** Max quoted-snippet length kept inside a reply_to context. */
export const CHAT_REPLY_SNIPPET_MAX = 50;

/**
 * Sanitize an inbound `reply_to` object: both fields run through
 * sanitizeChatText (control/format chars and `@` stripped, whitespace
 * collapsed) and are length-capped. Returns null when the value is not an
 * object or both fields end up empty — a reply with no visible content is
 * dropped rather than broadcast as an empty quote.
 */
export function sanitizeReplyTo(value: unknown): ChatReplyTo | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const obj = value as Record<string, unknown>;
  const sender = sanitizeChatText(obj.sender).slice(0, CHAT_REPLY_SENDER_MAX);
  const snippet = sanitizeChatText(obj.snippet).slice(0, CHAT_REPLY_SNIPPET_MAX);
  if (!sender && !snippet) return null;
  return { sender, snippet };
}
