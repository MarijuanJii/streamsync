export const LIVE_TTL_MS = 60_000; // wipe live state 60s after last heartbeat
export const UNUSED_CLAIM_TTL_MS = 24 * 60 * 60 * 1_000;
export const ACTIVE_CLAIM_TTL_MS = 90 * 24 * 60 * 60 * 1_000;
export const FREE_WS_LIMIT = 150;
export const FREE_WS_RESUME = 110;
export const POLL_INTERVAL_MS = 3_000;
export const POLL_LISTENER_TTL_MS = 90_000; // active polling listeners expire after 90s
export const POLL_BUCKET_MS = 90_000; // write at most once per listener per 90s bucket
export const DIRECTORY_TTL_MS = 90_000; // directory entries refreshed on heartbeat/publish
export const DIRECTORY_DO_NAME = "directory";
export const SUGGEST_MIN_INTERVAL_MS = 15_000; // max one listener suggestion per socket per 15s
export const REACTION_MIN_INTERVAL_MS = 1_500; // max one live emoji reaction per socket per 1.5s
export const QUEUE_ADD_MIN_INTERVAL_MS = 5_000; // max one Up-Next Queue add per socket per 5s
export const QUEUE_VOTE_MIN_INTERVAL_MS = 500; // max one Up-Next Queue vote per socket per 500ms
// v2.4: max one ephemeral room chat message per socket per 10s in "slow" mode.
export const CHAT_SLOW_MIN_INTERVAL_MS = 10_000;
// v1.9: when the active host socket closes without an explicit idle publish,
// keep the room live for this long before transitioning it to "idle" — a host
// that reconnects (claim/publish/host hello) within the window cancels it.
export const HOST_DISCONNECT_GRACE_MS = 30_000;
// v2.2: minimum gap between two Discord "Now Playing" webhook posts per room.
export const DISCORD_POST_COOLDOWN_MS = 10_000;
// v2.2: public web app origin used for "Listen in Sync" links and join_url.
export const STREAMSYNC_WEB_ORIGIN = "https://streamsync-web.streamsync-app.workers.dev";
