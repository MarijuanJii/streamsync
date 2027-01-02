/**
 * v2.4.4: room moderation — scoped `:mod` key auth, dual-identity bans
 * (ephemeral-salted CF-Connecting-IP hash + silent client chatter_id), raid
 * shield, shadow-bans and POST /room/:id/mod. Bearer = host claim hash or the
 * published mod_key_hash; rotating the salt revokes every older link. State is
 * in-memory per isolate — hibernation resets bans (zero SQLite writes).
 */
import { isValidVideoId, sanitizeChatText, sha256OfKey } from "../../shared/protocol.ts";
import { jsonResponse } from "./util.ts";
import { readChatRing } from "./room-chat.ts";
import type { RoomDurableObject } from "./room.ts";

const TIMEOUT_MS = 10 * 60 * 1000;
const BLOCKLIST_MAX = 50;
const CHAT_RING_KEY = "chat_ring"; // shared with room-chat.ts (kept in sync)

/** Actions a host or mod may invoke; anything else is rejected 400. */
export const MOD_ACTIONS = [
  "ban", "shadow_ban", "timeout_10m", "unban", "blur", "unblur",
  "delete_msg", "clear_chat", "pin_banner", "block_video",
  "toggle_reactions", "raid_shield", "screen_queue",
] as const;

export interface BanEntry { shadow: boolean; until: number | null }
export interface ModRoomState {
  salt: string;                // ephemeral per-room IP-hashing salt
  modKeyHash: string | null;   // sha256 of the current :mod key
  bans: Map<string, BanEntry>; // "c:<chatter_id>" | "i:<ip_hash>"
  raidShieldSec: number;       // 0 = off · 60 · 120 (min join age)
  blockedVideos: Set<string>; reactionsEnabled: boolean;
}

const modStates = new Map<string, ModRoomState>();

/** Lazy per-room moderation state (fresh salt for each isolate lifetime). */
export function getModState(room: string): ModRoomState {
  let st = modStates.get(room);
  if (!st) {
    st = { salt: crypto.randomUUID(), modKeyHash: null, bans: new Map(), raidShieldSec: 0, blockedVideos: new Set(), reactionsEnabled: true };
    modStates.set(room, st);
  }
  return st;
}

/** sha256(ephemeral_room_salt + ":" + CF-Connecting-IP) — ban identity half. */
export function ipIdentityHash(room: string, ip: string | null): Promise<string> {
  return sha256OfKey(`${getModState(room).salt}:${(ip ?? "").trim()}`);
}

/** Silent client id (crypto.randomUUID in localStorage): [A-Za-z0-9_-]{1,64}. */
export function sanitizeChatterId(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const id = raw.trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : "";
}

/** Host publishes the hash of its current mod key; false on bad shape. */
export function setModKeyHash(room: string, hash: unknown): boolean {
  if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) return false;
  getModState(room).modKeyHash = hash;
  return true;
}

/** Ban verdict for one chat sender: null | "drop" (full) | "shadow". */
export function chatBanVerdict(
  room: string, ipHash: string | undefined, chatterId: string,
): "drop" | "shadow" | null {
  const st = getModState(room);
  const now = Date.now();
  let verdict: "drop" | "shadow" | null = null;
  for (const key of [`c:${chatterId}`, `i:${ipHash ?? ""}`]) {
    const entry = st.bans.get(key);
    if (!entry) continue;
    if (entry.until !== null && entry.until <= now) { st.bans.delete(key); continue; }
    verdict = entry.shadow && verdict !== "drop" ? "shadow" : "drop";
  }
  return verdict;
}

/** Raid shield: seconds a socket must be connected before chatting. */
export const raidShieldSeconds = (room: string): number => getModState(room).raidShieldSec;
/** False while the host/mods have toggled room reactions off. */
export const reactionsAllowed = (room: string): boolean => getModState(room).reactionsEnabled;

function broadcastRoom(r: RoomDurableObject, frame: Record<string, unknown>): void {
  const payload = JSON.stringify(frame);
  for (const socket of r.ctx.getWebSockets()) {
    try { socket.send(payload); } catch { /* socket died mid-broadcast */ }
  }
}

/** Best-effort ring rewrite for delete_msg / clear_chat (never throws). */
async function writeChatRing(r: RoomDurableObject, next: unknown[]): Promise<void> {
  try { await r.ctx.storage?.put?.(CHAT_RING_KEY, next); } catch { /* no storage */ }
}

/** Apply one whitelisted action; returns a short log detail string. */
async function applyModAction(
  r: RoomDurableObject, st: ModRoomState, room: string,
  action: string, body: Record<string, unknown>,
): Promise<string> {
  const idOf = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  if (action === "ban" || action === "shadow_ban" || action === "timeout_10m" || action === "unban") {
    const cid = sanitizeChatterId(body.chatter_id);
    const ipHash = idOf(body.ip_hash);
    if (action === "unban") {
      if (cid) st.bans.delete(`c:${cid}`);
      if (/^[0-9a-f]{64}$/.test(ipHash)) st.bans.delete(`i:${ipHash}`);
      return `unban:${cid || ipHash.slice(0, 8)}`;
    }
    if (!cid && !/^[0-9a-f]{64}$/.test(ipHash)) return "no_target";
    const entry: BanEntry = { shadow: action === "shadow_ban", until: action === "timeout_10m" ? Date.now() + TIMEOUT_MS : null };
    if (cid) st.bans.set(`c:${cid}`, entry);
    if (/^[0-9a-f]{64}$/.test(ipHash)) st.bans.set(`i:${ipHash}`, entry);
    return `${action}:${cid || ipHash.slice(0, 8)}`;
  }
  if (action === "blur" || action === "unblur") { broadcastRoom(r, { type: "chat_blur", on: action === "blur" }); return action; }
  if (action === "delete_msg") {
    const id = idOf(body.id);
    if (!id) return "no_id";
    const ring = await readChatRing(r);
    await writeChatRing(r, ring.filter((m) => (m as { id?: string }).id !== id));
    broadcastRoom(r, { type: "chat_delete", id });
    return `delete_msg:${id}`;
  }
  if (action === "clear_chat") { await writeChatRing(r, []); broadcastRoom(r, { type: "chat_cleared" }); return "clear_chat"; }
  if (action === "pin_banner") {
    const text = sanitizeChatText(body.text).slice(0, 140);
    broadcastRoom(r, { type: "banner_pin", text: text || null });
    return `pin_banner:${text ? "set" : "clear"}`;
  }
  if (action === "block_video") {
    const videoId = idOf(body.video_id);
    if (!isValidVideoId(videoId)) return "invalid_video";
    if (body.remove === true) st.blockedVideos.delete(videoId);
    else {
      st.blockedVideos.add(videoId);
      if (st.blockedVideos.size > BLOCKLIST_MAX) st.blockedVideos.delete(st.blockedVideos.values().next().value as string);
    }
    broadcastRoom(r, { type: body.remove === true ? "video_unblocked" : "video_blocked", video_id: videoId });
    return `block_video:${videoId}`;
  }
  if (action === "toggle_reactions") {
    st.reactionsEnabled = body.enabled !== false;
    broadcastRoom(r, { type: "reactions_toggled", enabled: st.reactionsEnabled });
    return `toggle_reactions:${st.reactionsEnabled ? "on" : "off"}`;
  }
  if (action === "raid_shield") {
    const level = idOf(body.level);
    st.raidShieldSec = level === "60s" ? 60 : level === "2m" ? 120 : 0;
    broadcastRoom(r, { type: "raid_shield", level: st.raidShieldSec === 60 ? "60s" : st.raidShieldSec === 120 ? "2m" : "off" });
    return `raid_shield:${level || "off"}`;
  }
  // screen_queue — screening toggle relayed to every Mod Studio client.
  broadcastRoom(r, { type: "queue_screening", enabled: body.enabled !== false });
  return `screen_queue:${body.enabled !== false ? "on" : "off"}`;
}

/** POST /room/:id/mod — host-or-mod-key auth + whitelisted action dispatch. */
export async function handleModHttp(
  r: RoomDurableObject, request: Request, room: string,
): Promise<Response> {
  const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1]?.trim();
  if (!bearer) return jsonResponse({ error: "missing_key" }, 401);
  const claim = r.getClaim(room);
  if (!claim || claim.claim_expires_at <= Date.now()) return jsonResponse({ error: "room_not_claimed" }, 404);
  const bearerHash = await sha256OfKey(bearer);
  const st = getModState(room);
  const isHost = bearerHash === claim.host_key_sha256;
  if (!isHost && !(st.modKeyHash !== null && bearerHash === st.modKeyHash)) return jsonResponse({ error: "invalid_mod_key" }, 403); // playback/key/webhook mutations never route here
  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; } catch { return jsonResponse({ error: "invalid_json" }, 400); }
  const action = typeof body.action === "string" ? body.action : "";
  if (!(MOD_ACTIONS as readonly string[]).includes(action)) return jsonResponse({ error: "invalid_action" }, 400);
  const detail = await applyModAction(r, st, room, action, body);
  broadcastRoom(r, { type: "mod_event", ts: Date.now(), by: isHost ? "host" : "mod", action, detail });
  return jsonResponse({ ok: true, action, detail });
}
