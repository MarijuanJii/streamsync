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
  sha256OfKey,
  validateRoomId,
  type ChatBroadcast,
  type RoomStatePacket,
} from "../../shared/protocol.ts";
import { CHAT_SLOW_MIN_INTERVAL_MS } from "./constants.ts";
import { randomSuggestionId, sanitizeSender } from "./util.ts";
import { chatBanVerdict, getModState, raidShieldSeconds, sanitizeChatterId } from "./room-mod.ts";
import type { WebSocketLike } from "./types.ts";
import type { RoomSocketAttachment } from "./room-types.ts";
import type { RoomDurableObject } from "./room.ts";

/* v2.4.3: ephemeral ring buffer — the last CHAT_RING_MAX accepted messages are
 * kept in DO storage (survives hibernation) and replayed to late joiners as a
 * `chat_history` frame. Best-effort everywhere: test fakes may not expose
 * ctx.storage, so every access is guarded and failures never break chat. */
export const CHAT_RING_MAX = 25;
const CHAT_RING_KEY = "chat_ring";

/** Read the ring back (never throws; missing storage → empty list). */
export async function readChatRing(r: RoomDurableObject): Promise<ChatBroadcast[]> {
  try {
    const stored = await r.ctx.storage?.get(CHAT_RING_KEY);
    return Array.isArray(stored) ? (stored as ChatBroadcast[]) : [];
  } catch {
    return [];
  }
}

/** Append one accepted message, keeping at most CHAT_RING_MAX (fire-and-forget). */
export function pushChatRing(r: RoomDurableObject, msg: ChatBroadcast): void {
  try {
    if (!r.ctx.storage?.put) return; // runtime without a storage surface
    void readChatRing(r)
      .then((ring) => {
        ring.push(msg);
        return r.ctx.storage!.put(CHAT_RING_KEY, ring.slice(-CHAT_RING_MAX));
      })
      .catch(() => { /* storage hiccup — chat keeps flowing */ });
  } catch { /* no storage surface in this runtime */ }
}

/** Send the current ring to a freshly attached socket as `chat_history`. */
export async function sendChatHistory(r: RoomDurableObject, ws: WebSocketLike): Promise<void> {
  try {
    const ring = await readChatRing(r);
    if (ring.length === 0) return;
    ws.send(JSON.stringify({ type: "chat_history", messages: ring }));
  } catch { /* socket already gone */ }
}

/**
 * Handle one inbound `{ type: "chat", text, sender, platform?, room_id?, reply_to? }`
 * frame. Sanitizes the text (strips control/format characters and `@` mentions)
 * and the sender name, applies the room's chat mode + blocked words + slow-mode
 * rate limit, then broadcasts an ephemeral `chat_msg` frame to every connected
 * socket. v2.4.1: platform is normalized against the closed enum (fallback
 * "music" for pre-v2.4.1 clients), room_id through validateRoomId, and reply_to
 * through sanitizeReplyTo — invalid optional fields are simply dropped.
 */
export async function handleChat(
  r: RoomDurableObject,
  ws: WebSocketLike,
  textRaw: unknown,
  senderRaw: unknown,
  platformRaw?: unknown,
  roomIdRaw?: unknown,
  replyRaw?: unknown,
  chatterIdRaw?: unknown,
  modKeyRaw?: unknown,
  homeRoomIdRaw?: unknown,
): Promise<void> {
  const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
  if (!att) return;

  // v2.4.4: raid shield — sockets younger than the minimum join age are dropped.
  const shieldSec = raidShieldSeconds(att.room);
  if (shieldSec > 0 && Date.now() - (att.connected_at ?? 0) < shieldSec * 1000) return;

  // v2.4.4: dual-identity ban check (salted IP hash + silent chatter_id).
  const chatterId = sanitizeChatterId(chatterIdRaw);
  const verdict = chatBanVerdict(att.room, att.ip_hash, chatterId);
  if (verdict === "drop") return; // full or shadow-ban: message never broadcasts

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
  // v2.4.4: the sender's own home room rides along only when they present one
  // (clients attach it solely for key-holding hosts claiming their own room);
  // guests never send it, so nothing personal leaks from incognito chatters.
  const homeRoomId = validateRoomId(homeRoomIdRaw);
  if (homeRoomId) broadcast.home_room_id = homeRoomId;
  const replyTo = sanitizeReplyTo(replyRaw); // optional; null when empty/invalid
  if (replyTo) broadcast.reply_to = replyTo;

  // v2.4.4: 🛡️ Mod badge — only echoed to the sender itself on shadow-bans, and
  // verified against the host-published mod key hash (never a client claim).
  if (chatterId) broadcast.chatter_id = chatterId;
  const isMod = await verifyChatMod(r, att.room, modKeyRaw);
  if (isMod) broadcast.mod = true;

  const payload = JSON.stringify(broadcast);
  pushChatRing(r, broadcast); // v2.4.3: keep for late joiners (fire-and-forget)
  for (const socket of r.ctx.getWebSockets()) {
    try {
      if (verdict === "shadow" && socket !== ws) continue; // shadow-ban: sender-only echo
      socket.send(payload);
    } catch {
      // Socket died mid-broadcast; the remaining sockets still get it.
    }
  }
}

/** True when modKeyRaw hashes to the room's current published mod key hash. */
async function verifyChatMod(r: RoomDurableObject, room: string, modKeyRaw: unknown): Promise<boolean> {
  if (typeof modKeyRaw !== "string" || !/^[0-9a-f]{64}$/.test(modKeyRaw)) return false;
  const claim = r.getClaim(room);
  if (!claim) return false;
  // The host key itself also earns the badge; both are sha256-hex comparisons.
  const bearerHash = await sha256OfKey(modKeyRaw);
  const st = getModState(room);
  return bearerHash === claim.host_key_sha256 || (st.modKeyHash !== null && bearerHash === st.modKeyHash);
}
