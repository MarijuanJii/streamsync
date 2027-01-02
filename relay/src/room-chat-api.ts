/**
 * v2.4.3: public read-only chat history endpoint — GET /room/:id/chat.
 * Returns the same ring buffer that backs `chat_history` on join (last
 * CHAT_RING_MAX messages), so chat bots and OBS overlays can poll recent
 * chat without holding a WebSocket. Kept in its own module because
 * room-public-api.ts is at its LOC ceiling; the DO delegates here the same
 * way it does for next/queue.
 */
import { readChatRing } from "./room-chat.ts";
import { jsonResponse } from "./util.ts";
import type { RoomDurableObject } from "./room.ts";

/** GET /room/:id/chat → `{ messages: ChatBroadcast[] }` (empty when none). */
export async function handleChatHttp(r: RoomDurableObject, room: string): Promise<Response> {
  const ring = await readChatRing(r);
  return jsonResponse(
    { room_id: room, messages: ring },
    200,
    { "cache-control": "no-store" }, // chat is ephemeral; never let a CDN cache it
  );
}
