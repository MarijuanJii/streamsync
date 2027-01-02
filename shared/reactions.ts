// ---------------------------------------------------------------------------
// Live emoji reactions (v1.3): broadcast to every socket in the room
// ---------------------------------------------------------------------------

/**
 * Emoji tiers (v2.1). Shared by the plugin (send side) and the web app /
 * overlay (render side). The relay enforces these tiers on every reaction:
 * desktop-exclusive emotes only pass for the host, spicy emotes only when
 * the room packet carries `allow_spicy_emotes`.
 */

/** Core reactions anyone in a session may send. Canonical render order. */
export const CORE_REACTIONS = ["🔥", "❤️", "💀", "😭", "😂", "🫡", "🤯", "💃", "🎶"] as const;

/** Host DJ desk emotes: the plugin renders these for hosts only. */
export const DESKTOP_EXCLUSIVE_REACTIONS = ["🎧", "💿", "⚡"] as const;

/** Meme reactions: the Web PWA meme drawer (never shown in the plugin). */
export const PWA_MEME_REACTIONS = ["🐸", "🤡", "🗿", "👀", "🧢", "🗑️", "🐐"] as const;

/** Spicy reactions: Web PWA only, gated on `allow_spicy_emotes` in the room. */
export const PWA_SPICY_REACTIONS = ["🍆", "🍑", "💦"] as const;

/** The only emojis clients may send as live reactions (union of all tiers). */
export const ALLOWED_REACTIONS = [
  ...CORE_REACTIONS,
  ...DESKTOP_EXCLUSIVE_REACTIONS,
  ...PWA_MEME_REACTIONS,
  ...PWA_SPICY_REACTIONS,
] as const;

export type AllowedReaction = (typeof ALLOWED_REACTIONS)[number];

const ALLOWED_REACTION_SET: ReadonlySet<string> = new Set(ALLOWED_REACTIONS);

/** True when `emoji` is one of the allowed reaction emojis. */
export function isValidReaction(emoji: unknown): emoji is AllowedReaction {
  return typeof emoji === "string" && ALLOWED_REACTION_SET.has(emoji);
}

/** Client WebSocket → relay: send a live emoji reaction to the room. */
export interface ReactMessage {
  type: "react";
  emoji: string;
  /** Optional sender display name (relay sanitizes, max 32 chars). */
  sender?: string;
}

/** Relay → every room WebSocket: a live emoji reaction from someone in the room. */
export interface ReactionBroadcast {
  type: "reaction";
  emoji: string;
  /** Sanitized sender display name (omitted when the sender was anonymous). */
  sender?: string;
  ts: number;
  /** v2.4.4: client-generated echo nonce — the sending tab skips its own float. */
  nonce?: string;
}
