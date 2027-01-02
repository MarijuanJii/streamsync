/**
 * v2.4.0: inbound frame parsing + dispatch for the room WebSocket, extracted
 * from room.ts (which sits at the 350-LOC audit cap) so the v2.4 `chat` frame
 * fits without crowding out existing handlers. Behavior is identical to the
 * previous inline implementation: non-JSON frames are ignored, "ping" text and
 * `{ type: "ping" }` JSON both answer with a pong, and every other frame type
 * delegates to the room's typed handler methods.
 */
import type { WebSocketLike } from "./types.ts";
import type { RoomDurableObject } from "./room.ts";

/** Wire shape of one inbound /ws JSON frame (v2.4 adds `text` for chat). */
interface WsFrame {
  type?: unknown;
  t0?: unknown;
  role?: unknown;
  key?: unknown;
  video_id?: unknown;
  title?: unknown;
  artist?: unknown;
  sender?: unknown;
  tip_id?: unknown;
  tip_cents?: unknown;
  emoji?: unknown;
  id?: unknown;
  duration_s?: unknown;
  text?: unknown;
  platform?: unknown; // v2.4.1 chat: twitch | youtube | kick | music
  room_id?: unknown; // v2.4.1 chat: optional room tag for save-room UX
  reply_to?: unknown; // v2.4.1 chat: optional { sender, snippet } quote
  chatter_id?: unknown; // v2.4.4 chat: silent per-client id for dual-identity bans
  mod_key?: unknown; // v2.4.4 chat: present when the client joined with :mod
  nonce?: unknown; // v2.4.4 react: client echo-nonce for reaction dedup
  home_room_id?: unknown; // v2.4.4 chat: sender's own claimed room (hosts only)
}

/** Parse one inbound room-socket frame and dispatch it to the room handlers. */
export async function handleWsFrame(
  r: RoomDurableObject,
  ws: WebSocketLike,
  message: string | ArrayBuffer,
): Promise<void> {
  const text = typeof message === "string" ? message : new TextDecoder().decode(message);
  if (text === "ping") {
    ws.send(JSON.stringify({ type: "pong", t0: null, server_stamp: Date.now() }));
    return;
  }
  let parsed: WsFrame;
  try {
    parsed = JSON.parse(text) as WsFrame;
  } catch {
    // Ignore non-JSON frames.
    return;
  }
  if (parsed.type === "ping") {
    ws.send(
      JSON.stringify({
        type: "pong",
        t0: typeof parsed.t0 === "number" ? parsed.t0 : null,
        server_stamp: Date.now(),
      }),
    );
    return;
  }
  if (parsed.type === "hello" && parsed.role === "host") {
    await r.handleHostHello(ws, parsed.key);
    return;
  }
  if (parsed.type === "suggest") {
    r.handleSuggest(ws, parsed.video_id, parsed.title, parsed.sender);
  } else if (parsed.type === "react") {
    r.handleReact(ws, parsed.emoji, parsed.sender, parsed.nonce);
  } else if (parsed.type === "chat") {
    r.handleChat(ws, parsed.text, parsed.sender, parsed.platform, parsed.room_id, parsed.reply_to, parsed.chatter_id, parsed.mod_key, parsed.home_room_id);
  } else if (parsed.type === "queue_add") {
    r.handleQueueAdd(
      ws,
      parsed.video_id,
      parsed.title,
      parsed.artist,
      parsed.duration_s,
      parsed.sender,
      parsed.tip_id,
      parsed.tip_cents,
    );
  } else if (parsed.type === "queue_vote") {
    r.handleQueueVote(ws, parsed.id);
  } else if (parsed.type === "queue_remove") {
    r.handleQueueRemove(ws, parsed.id, parsed.video_id);
  }
}
