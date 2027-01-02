/**
 * v2.4.0: ephemeral room chat over the room WebSocket. Messages are validated,
 * sanitized and rate-limited here, then broadcast to every socket in the room
 * as `chat_msg` frames. Nothing is ever written to SQLite — a dropped socket
 * simply missed the message, by design.
 *
 * Enforcement order (all rejections are silent, matching suggest/react):
 *  1. room chat mode "off"            → drop
 *  2. empty or > CHAT_MAX_LEN chars   → drop (cap enforced after sanitizing)
 *  3. contains a host blocked word    → drop (case-insensitive substring)
 *  4. mode "slow" within 10s of this
 *     socket's last accepted message  → drop
 */
import {
  CHAT_MAX_LEN,
  containsBlockedWord,
  sanitizeChatText,
  normalizeChatPlatform,
  sanitizeReplyTo,
  validateRoomId,
  type ChatBroadcast,
  type RoomStatePacket,
} from "../../shared/protocol.ts";
import { CHAT_SLOW_MIN_INTERVAL_MS } from "./constants.ts";
import { randomSuggestionId, sanitizeSender } from "./util.ts";
import type { WebSocketLike } from "./types.ts";
import type { RoomSocketAttachment } from "./room-types.ts";
import type { RoomDurableObject } from "./room.ts";

/**
 * Handle one inbound `{ type: "chat", text, sender, platform?, room_id?, reply_to? }`
 * frame. Sanitizes the text (strips control/format characters and `@` mentions)
 * and the sender name, applies the room's chat mode + blocked words + slow-mode
 * rate limit, then broadcasts an ephemeral `chat_msg` frame to every connected
 * socket. v2.4.1: platform is normalized against the closed enum (fallback
 * "music" for pre-v2.4.1 clients), room_id through validateRoomId, and reply_to
 * through sanitizeReplyTo — invalid optional fields are simply dropped.
 */
export function handleChat(
  r: RoomDurableObject,
  ws: WebSocketLike,
  textRaw: unknown,
  senderRaw: unknown,
  platformRaw?: unknown,
  roomIdRaw?: unknown,
  replyRaw?: unknown,
): void {
  const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
  if (!att) return;

  // The room's chat settings live in the persisted packet (host-published);
  // a missing row or unparseable state means no chat settings → default open.
  let packet: RoomStatePacket | null = null;
  const row = r.getRoomRow(att.room);
  if (row) {
    try {
      packet = JSON.parse(row.state_json) as RoomStatePacket;
    } catch {
      packet = null;
    }
  }
  const mode = packet?.chat_mode ?? "open";
  if (mode === "off") return; // host has turned room messages off

  const text = sanitizeChatText(textRaw);
  if (text.length === 0 || text.length > CHAT_MAX_LEN) return; // empty or over the 140-char cap
  if (containsBlockedWord(text, packet?.blocked_words ?? [])) return; // host blocked word

  const now = Date.now();
  if (mode === "slow" && now - (att.last_chat_at ?? 0) < CHAT_SLOW_MIN_INTERVAL_MS) return; // slow mode
  att.last_chat_at = now;
  ws.serializeAttachment(att);

  const broadcast: ChatBroadcast = {
    type: "chat_msg",
    id: randomSuggestionId(),
    sender: sanitizeSender(senderRaw),
    text,
    ts: now,
    platform: normalizeChatPlatform(platformRaw), // closed enum; "music" fallback
  };
  const roomId = validateRoomId(roomIdRaw); // optional; null when absent/invalid
  if (roomId) broadcast.room_id = roomId;
  const replyTo = sanitizeReplyTo(replyRaw); // optional; null when empty/invalid
  if (replyTo) broadcast.reply_to = replyTo;
  const payload = JSON.stringify(broadcast);
  for (const socket of r.ctx.getWebSockets()) {
    try {
      socket.send(payload);
    } catch {
      // Socket died mid-broadcast; the remaining sockets still get it.
    }
  }
}
