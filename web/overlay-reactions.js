/* StreamSync — overlay-reactions.js (v2.3)
 * Same-origin BroadcastChannel fallback for floating reactions: when the OBS
 * overlay's relay WebSocket is down but the StreamSync PWA is open in the same
 * browser (same origin), app-reactions.js mirrors every reaction it receives
 * to a per-room channel and this file floats it above the now-playing card.
 * Loaded AFTER overlay.js, so its top-level bindings (room, showReactions, ov,
 * ALLOWED_REACTIONS, PWA_SPICY_REACTIONS, spawnFloatingEmoji) already exist.
 */
"use strict";

if (showReactions && typeof BroadcastChannel !== "undefined") {
  try {
    const channel = new BroadcastChannel("streamsync-reactions-" + room);
    let lastEmoji = "";
    let lastAt = 0;
    channel.onmessage = (event) => {
      if (ov.wsConnected) return; // WS is authoritative; BC only fills its gaps
      const msg = event.data;
      if (!msg || msg.type !== "reaction") return;
      const emoji = typeof msg.emoji === "string" ? msg.emoji : "";
      // v2.1: spicy-tier reactions only render when the host opted in.
      if (PWA_SPICY_REACTIONS.includes(emoji) && ov.lastPacket?.allow_spicy_emotes !== true) return;
      if (!ALLOWED_REACTIONS.includes(emoji)) return;
      const now = Date.now();
      if (emoji === lastEmoji && now - lastAt < 350) return; // WS/BC overlap guard
      lastEmoji = emoji;
      lastAt = now;
      spawnFloatingEmoji(emoji);
    };
  } catch { /* channel unavailable (private mode etc.); WS path only */ }
}
