// ---------------------------------------------------------------------------
// v2.3.2 Host Studio support actions:
//  - in-memory rolling reactions ring (best-effort; hibernation clears it) so
//    poll-only OBS overlays can diff new emojis from state.json without a WS,
//  - POST /rooms/:id/skip — host-authenticated "skip current track" hint to the
//    connected host socket (reuses sendSkipHint; no-op when none is attached),
//  - POST /rooms/:id/clear-queue — host-authenticated queue wipe + rebroadcast.
// ---------------------------------------------------------------------------

import type { ReactionBroadcast, RoomStatePacket } from "../../shared/protocol.ts";
import { sha256OfKey } from "../../shared/protocol.ts";
import { jsonResponse } from "./util.ts";
import { sendSkipHint } from "./paid-queue.ts";
import type { RoomDurableObject } from "./room.ts";

/** Rolling ring of recent reactions per DO instance (last REACTION_RING_MAX). */
const reactionRings = new WeakMap<RoomDurableObject, ReactionBroadcast[]>();
const REACTION_RING_MAX = 24;

/** Append one reaction to the room's rolling ring (best-effort, in-memory). */
export function pushReaction(r: RoomDurableObject, entry: ReactionBroadcast): void {
  let ring = reactionRings.get(r);
  if (!ring) {
    ring = [];
    reactionRings.set(r, ring);
  }
  ring.push(entry);
  if (ring.length > REACTION_RING_MAX) ring.splice(0, ring.length - REACTION_RING_MAX);
}

/** Copy of the room's recent reactions (empty array when nothing yet). */
export function recentReactions(r: RoomDurableObject): ReactionBroadcast[] {
  const ring = reactionRings.get(r);
  return ring ? [...ring] : [];
}

/** Shared Bearer relay-key auth for host actions: returns an error Response or
 *  null when the caller is the authenticated room host. */
async function requireHost(r: RoomDurableObject, request: Request, room: string): Promise<Response | null> {
  const auth = request.headers.get("Authorization") ?? "";
  const bearer = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim();
  if (!bearer) return jsonResponse({ error: "missing_relay_key" }, 401);
  const claim = r.getClaim(room);
  if (!claim || claim.claim_expires_at <= Date.now()) return jsonResponse({ error: "room_not_claimed" }, 404);
  const bearerHash = await sha256OfKey(bearer);
  if (bearerHash !== claim.host_key_sha256) return jsonResponse({ error: "invalid_relay_key" }, 403);
  return null;
}

/** Current persisted packet for a room, or null when missing/unparseable. */
function currentPacket(r: RoomDurableObject, room: string): RoomStatePacket | null {
  const row = r.getRoomRow(room);
  if (!row) return null;
  try {
    return JSON.parse(row.state_json) as RoomStatePacket;
  } catch {
    return null;
  }
}

/** POST /rooms/:id/skip — best-effort skip of the current track. The hint goes
 *  to the authenticated host socket, which seeks to end and advances its radio. */
export async function handleSkipHttp(r: RoomDurableObject, request: Request, room: string): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  const denied = await requireHost(r, request, room);
  if (denied) return denied;
  const packet = currentPacket(r, room);
  const videoId = packet?.video_id ?? "";
  sendSkipHint(r, "", videoId);
  return jsonResponse({ ok: true, room, skipped_video_id: videoId || null });
}

/** POST /rooms/:id/clear-queue — wipe the collaborative queue and rebroadcast. */
export async function handleClearQueueHttp(r: RoomDurableObject, request: Request, room: string): Promise<Response> {
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  const denied = await requireHost(r, request, room);
  if (denied) return denied;
  r.ctx.storage.sql.exec("DELETE FROM room_queue");
  r.publishQueueUpdate(room);
  return jsonResponse(currentPacket(r, room) ?? { ok: true, room });
}
