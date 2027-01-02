export interface ClaimRow {
  room: string;
  host_key_sha256: string;
  created_at: number;
  last_live_at: number | null;
  claim_expires_at: number;
}
export interface RoomRow {
  room: string;
  seq: number;
  state_json: string;
  started_at: number;
  live_expires_at: number;
}

/** Per-socket attachment for /rooms/:room/ws (survives hibernation wakeups). */
export interface RoomSocketAttachment {
  room: string;
  connected_at: number;
  /** "host" only after an authenticated hello; everyone else is a listener. */
  role?: "host" | "listener";
  /** Timestamp of this socket's last accepted suggestion (rate limiting). */
  last_suggest_at?: number;
  /** Timestamp of this socket's last accepted reaction (rate limiting). */
  last_react_at?: number;
  /** Timestamp of this socket's last accepted queue add (rate limiting). */
  last_queue_add_at?: number;
  /** Timestamp of this socket's last accepted queue vote (rate limiting). */
  last_queue_vote_at?: number;
  /** Timestamp of this socket's last accepted chat message (slow-mode limit). */
  last_chat_at?: number;
  /** Queue item ids this socket has upvoted (toggles +1/−1 per id). */
  voted?: string[];
  /** v2.4.4: sha256(ephemeral room salt + ":" + CF-Connecting-IP) for bans. */
  ip_hash?: string;
  /** Set when the socket connected with a valid ?pass= supporter token. */
  supporter?: { jti: string; label: string };
}
