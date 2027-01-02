import {
  DESKTOP_EXCLUSIVE_REACTIONS,
  MIN_PLUGIN_VERSION,
  PROTOCOL_VERSION,
  PWA_SPICY_REACTIONS,
  QUEUE_MAX_ITEMS,
  RELAY_VERSION,
  deriveRelayKey,
  isValidAccentColor,
  isValidDirectoryTag,
  isValidDiscordWebhookUrl,
  isValidReaction,
  isValidVideoId,
  sha256OfKey,
  validDirectoryTag,
  validRoomId,
  validateAccentColor,
  validateDirectoryRelayUrl,
  validateDiscordUrl,
  validateDiscordWebhookUrl,
  validatePlaylistTitle,
  validatePlaylistUrl,
  validateStreamUrl,
  type DirectoryEntry,
  type DirectoryPayload,
  type DirectoryTag,
  type HostStatePublish,
  type QueueItem,
  type ReactionBroadcast,
  type RoomMode,
  type RoomStatePacket,
  type RelayTier,
  type RoomStatus,
  type SuggestionForward,
} from "../../shared/protocol.ts";
import { verifySupporterPass } from "../../shared/supporter-pass.js";
import { SUGGEST_MIN_INTERVAL_MS, REACTION_MIN_INTERVAL_MS } from "./constants.ts";
import { jsonResponse, randomSuggestionId, sanitizeSender, sanitizeReactionSender } from "./util.ts";
import type { WebSocketLike } from "./types.ts";
import type { RoomSocketAttachment } from "./room-types.ts";
import { acquireSupporterSlot, revokedSupporterIds } from "./supporter-slots.ts";
import { pushReaction } from "./room-host-actions.ts";
import { sendChatHistory } from "./room-chat.ts";
import { ipIdentityHash, reactionsAllowed } from "./room-mod.ts";
import type { RoomDurableObject } from "./room.ts";

// WebSocketPair is a Workers runtime global (not in DOM lib types used here).
declare class WebSocketPair {
  0: unknown;
  1: unknown;
}


export async function handleWebSocket(r: RoomDurableObject, request: Request, room: string): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return jsonResponse({ error: "websocket_upgrade_required" }, 426);
    }
    // Portable supporter pass: ?pass=ss_sup_<payload>.<sig> is verified here; a bad
    // token is rejected before the socket is accepted, and valid ones get at most
    // SUPPORTER_MAX_CONNECTIONS concurrent sockets per jti.
    const passToken = new URL(request.url).searchParams.get("pass");
    let supporter: { jti: string; label: string } | null = null;
    if (passToken) {
      const result = await verifySupporterPass(passToken, { revokedIds: revokedSupporterIds(r.env) });
      if (!result.ok) return jsonResponse({ error: `invalid_supporter_pass:${result.reason}` }, 401);
      supporter = { jti: result.payload.jti, label: result.payload.label };
      if (!acquireSupporterSlot(supporter.jti)) {
        return jsonResponse({ error: "supporter_connection_limit" }, 429);
      }
    }
    const pair = new WebSocketPair();
    const server = pair[1] as unknown as WebSocketLike;
    // WebSocket Hibernation API: the DO may sleep while sockets stay open.
    r.ctx.acceptWebSocket(server);
    const attachment: RoomSocketAttachment = {
      room,
      connected_at: Date.now(),
      role: "listener",
      last_suggest_at: 0,
      last_react_at: 0,
      last_queue_add_at: 0,
      last_queue_vote_at: 0,
      last_chat_at: 0,
      voted: [],
    };
    if (supporter) attachment.supporter = supporter;
    // v2.4.4: salted CF-Connecting-IP hash for dual-identity chat bans.
    attachment.ip_hash = await ipIdentityHash(room, request.headers.get("cf-connecting-ip"));
    server.serializeAttachment(attachment);
    // v2.4.3: replay the last chat messages so late joiners see recent history.
    void sendChatHistory(r, server);
    return new Response(null, { status: 101, webSocket: pair[0] } as unknown as ResponseInit);
  }

  /**
   * Host handshake: a socket claiming role "host" must present the room's
   * relay key (same Bearer credential as POST /state). On success the socket
   * attachment is upgraded to role "host" and it becomes the suggestion sink.
   */
export async function handleHostHello(r: RoomDurableObject, ws: WebSocketLike, key: unknown): Promise<void> {
    if (typeof key !== "string" || key.length === 0) return; // ignore unauthenticated hellos
    const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
    if (!att) return;
    const claim = r.getClaim(att.room);
    if (!claim || claim.claim_expires_at <= Date.now()) return;
    const keyHash = await sha256OfKey(key);
    if (keyHash !== claim.host_key_sha256) return; // impostor: stay a listener, no reply
    att.role = "host";
    ws.serializeAttachment(att);
    // v1.9: the host reconnected over WebSocket — cancel any disconnect grace.
    await r.cancelHostGrace();
    try {
      ws.send(JSON.stringify({ type: "hello_ok", listeners: r.totalListeners(Date.now()) }));
    } catch {
      // Socket died mid-handshake.
    }
  }

/**
 * Listener suggestion: validate the video id, rate-limit (1 per 15s per
 * socket), require a live room with `allow_suggestions` and an authenticated
 * host socket, then forward directly to that host socket only — never
 * broadcast, never persisted.
 */
export function handleSuggest(r: RoomDurableObject, ws: WebSocketLike, videoId: unknown, title: unknown, sender: unknown): void {
    if (!isValidVideoId(videoId)) return;
    const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
    if (!att) return;

    const now = Date.now();
    if (now - (att.last_suggest_at ?? 0) < SUGGEST_MIN_INTERVAL_MS) return; // rate limited
    att.last_suggest_at = now;
    ws.serializeAttachment(att);

    const row = r.getRoomRow(att.room);
    if (!row || row.live_expires_at <= now) return; // host is not live
    let packet: RoomStatePacket | null = null;
    try {
      packet = JSON.parse(row.state_json) as RoomStatePacket;
    } catch {
      packet = null;
    }
    if (packet?.allow_suggestions !== true) return; // host has not opted in

    const hostSocket = r.ctx.getWebSockets().find((candidate) => {
      const candidateAtt = candidate.deserializeAttachment() as RoomSocketAttachment | null;
      return candidateAtt?.role === "host";
    });
    if (!hostSocket) return; // no authenticated host socket connected

    const forward: SuggestionForward = {
      type: "suggestion",
      id: randomSuggestionId(),
      video_id: videoId,
      sender: sanitizeSender(sender),
      received_at: now,
    };
    if (typeof title === "string" && title.trim().length > 0) {
      forward.title = title.trim().slice(0, 200);
    }
    try {
      hostSocket.send(JSON.stringify(forward));
    } catch {
      // Host socket died between lookup and send; suggestion is dropped.
      return;
    }
    // v2.2: best-effort stat surfaced by GET /room/:id/next.
    void r.bumpSuggestionCount();
  }

  /**
   * Live emoji reaction (v1.3): validate the emoji against ALLOWED_REACTIONS,
   * rate-limit (1 per 1.5s per socket — bursts are silently ignored), then
   * broadcast to every socket in the room (host and listeners alike).
   * v2.1 tier enforcement: desktop-exclusive emotes (🎧💿⚡) only pass for an
   * authenticated host socket, and spicy emotes (🍆🍑💦) only when the stored
   * room packet carries `allow_spicy_emotes === true`. Rejections are silent.
   * Never persisted; reactions do not require a live host or opt-in.
   */
export function handleReact(r: RoomDurableObject, ws: WebSocketLike, emoji: unknown, sender: unknown, nonce?: unknown): void {
    if (!isValidReaction(emoji)) return;
    const att = ws.deserializeAttachment() as RoomSocketAttachment | null;
    // v2.4.4: host/mods can toggle room reactions off entirely.
    if (att && !reactionsAllowed(att.room)) return;
    if (!att) return;

    // v2.1: host DJ desk emotes are host-only.
    if (
      (DESKTOP_EXCLUSIVE_REACTIONS as readonly string[]).includes(emoji) &&
      att.role !== "host"
    ) {
      return;
    }
    // v2.1: spicy tier requires the room's `allow_spicy_emotes` opt-in.
    if ((PWA_SPICY_REACTIONS as readonly string[]).includes(emoji)) {
      let packet: RoomStatePacket | null = null;
      const row = r.getRoomRow(att.room);
      if (row) {
        try {
          packet = JSON.parse(row.state_json) as RoomStatePacket;
        } catch {
          packet = null;
        }
      }
      if (packet?.allow_spicy_emotes !== true) return; // room has not opted in
    }

    const now = Date.now();
    if (now - (att.last_react_at ?? 0) < REACTION_MIN_INTERVAL_MS) return; // rate limited
    att.last_react_at = now;
    ws.serializeAttachment(att);

    const broadcast: ReactionBroadcast = { type: "reaction", emoji, ts: now };
    const cleanedSender = sanitizeReactionSender(sender);
    if (cleanedSender !== null) broadcast.sender = cleanedSender;
    // v2.4.4: client echo-nonce — lets the sending tab dedup its own float.
    if (typeof nonce === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(nonce)) broadcast.nonce = nonce;

    // v2.3.2: keep the last ~24 reactions in a best-effort in-memory ring so
    // poll-only OBS overlays can diff new emojis from state.json.
    pushReaction(r, broadcast);

    const payload = JSON.stringify(broadcast);
    for (const socket of r.ctx.getWebSockets()) {
      try {
        socket.send(payload);
      } catch {
        // Socket died mid-broadcast; the remaining sockets still get it.
      }
    }
  }
