export const PROTOCOL_VERSION = 1 as const;
export const RELAY_VERSION = "1.0.0";
export const MIN_PLUGIN_VERSION = "1.0.0";

/** Community relay deployed on Cloudflare Workers (workers.dev). */
export const DEFAULT_RELAY_ORIGIN =
  "https://streamsync-relay.streamsync-app.workers.dev";

export type RelayTier = "free" | "paid";
export type RoomMode = "ws" | "poll";
export type RoomStatus = "live" | "ad_break" | "idle";

/** README anchor with the beginner-friendly self-hosting guide. */
export const SELF_HOST_GUIDE_URL =
  "https://github.com/MarijuanJii/streamsync#self-hosting-your-own-cloudflare-relay-beginner-friendly-guide";
