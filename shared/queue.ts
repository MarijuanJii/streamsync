// ---------------------------------------------------------------------------
// Collaborative Up-Next Queue (v1.4): opt-in per room via `allow_queue`
// ---------------------------------------------------------------------------

/** Maximum number of items kept in a room's Up-Next Queue. */
export const QUEUE_MAX_ITEMS = 100;

/** One entry in the collaborative Up-Next Queue (lives in the relay, not the host). */
export interface QueueItem {
  id: string;
  video_id: string;
  title?: string;
  artist?: string;
  /** Sanitized display name of whoever added it (relay falls back to "Listener"). */
  added_by?: string;
  votes: number;
  /** Wall-clock ms (Date.now()) when the item was queued. */
  added_at: number;
}

/** v2.3: how a queued request is treated once it lands — append, jump the
 *  queue head, or head-insert plus a skip-current hint to the host plugin. */
export type QueueMode = "queue" | "next" | "skip";

/** Listener WebSocket → relay: add a track to the room's Up-Next Queue. */
export interface QueueAddMessage {
  type: "queue_add";
  video_id: string;
  title?: string;
  artist?: string;
  /** Optional track duration in seconds; when known, the host cap applies. */
  duration_s?: number;
  /** Optional listener display name shown alongside the item (max 24 chars). */
  sender?: string;
  /** v2.3: idempotency key for tip-gated requests; replays are rejected. */
  tip_id?: string;
  /** v2.3: tip amount in cents when the room runs a paid queue. */
  tip_cents?: number;
}

/** Listener WebSocket → relay: toggle this socket's upvote on a queue item. */
export interface QueueVoteMessage {
  type: "queue_vote";
  id: string;
}

/** Host WebSocket → relay: remove an item from the Up-Next Queue (host auth required). */
export interface QueueRemoveMessage {
  type: "queue_remove";
  /** Queue row id (plugin sends this). */
  id?: string;
  /** YouTube video id of the item to remove (alternative to `id`). */
  video_id?: string;
}

/** Reason reported to hosts on `track_change` / `play` / `pause` / `seek` / keepalive. */
export type PublishReason = "track_change" | "play" | "pause" | "seek" | "keepalive" | "state";
