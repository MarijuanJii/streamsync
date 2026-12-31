/* StreamSync — overlay-reactions.js (v2.3.2)
 * Floating-reaction fallbacks for the OBS overlay, on top of the authoritative
 * WS reaction events in overlay.js. Two extra guaranteed sources:
 *   (a) BroadcastChannel "streamsync-reactions" — app-reactions.js mirrors
 *       every PWA reaction click here (same-origin browser only).
 *   (b) Polled state.json diffs — while the relay WS is down the overlay polls
 *       state.json, which carries a rolling `reactions` ring; ovOnPolledReactions()
 *       (called from applyStatePacket in overlay.js) spawns anything unseen.
 * Both stay silent while the WS is connected (WS events are authoritative).
 * Loaded AFTER overlay.js, so its top-level bindings (room, showReactions, ov,
 * ALLOWED_REACTIONS, PWA_SPICY_REACTIONS, spawnFloatingEmoji) already exist.
 */
"use strict";

/* Shared guard for every non-WS reaction source: spicy gating + a short
 * per-emoji window so WS/BC/poll overlap never double-spawns the same burst. */
let lastSpawnEmoji = "";
let lastSpawnAt = 0;

function ovSpawnReaction(emoji) {
  if (!showReactions || ov.wsConnected) return;
  if (typeof emoji !== "string" || !ALLOWED_REACTIONS.includes(emoji)) return;
  // v2.1: spicy-tier reactions only render when the host opted in.
  if (PWA_SPICY_REACTIONS.includes(emoji) && ov.lastPacket?.allow_spicy_emotes !== true) return;
  const now = Date.now();
  if (emoji === lastSpawnEmoji && now - lastSpawnAt < 350) return; // overlap guard
  lastSpawnEmoji = emoji;
  lastSpawnAt = now;
  spawnFloatingEmoji(emoji);
}

/* ---- source (a): BroadcastChannel from the PWA reaction buttons ---- */

if (showReactions && typeof BroadcastChannel !== "undefined") {
  try {
    // v2.3.2: plain channel name (was per-room) so any StreamSync tab in the
    // same browser feeds every overlay instance; app-reactions.js emits here.
    const channel = new BroadcastChannel("streamsync-reactions");
    channel.onmessage = (event) => {
      const msg = event.data;
      if (!msg || msg.type !== "reaction") return;
      ovSpawnReaction(typeof msg.emoji === "string" ? msg.emoji : "");
    };
  } catch { /* channel unavailable (private mode etc.); WS path only */ }
}

/* ---- source (b): diffs of the `reactions` ring in polled state.json ---- */

let polledSeen = null; // Set of "emoji@at" keys already handled

function ovOnPolledReactions(reactions) {
  if (!showReactions || ov.wsConnected) return; // WS events cover the live case
  const list = Array.isArray(reactions) ? reactions : [];
  if (polledSeen === null) {
    // First packet after boot: seed silently so stale ring entries don't burst.
    polledSeen = new Set(list.map((r) => (r && typeof r === "object" ? r.emoji + "@" + r.at : "")));
    return;
  }
  for (const r of list) {
    if (!r || typeof r !== "object") continue;
    const key = String(r.emoji) + "@" + r.at;
    if (polledSeen.has(key)) continue;
    polledSeen.add(key);
    ovSpawnReaction(typeof r.emoji === "string" ? r.emoji : "");
  }
}