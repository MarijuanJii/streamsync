/* StreamSync — stream-lock.js (v2.4.0)
 * Offline-room stream lock: while the host is offline (last known room status
 * "idle"), the local Stream URL loader is disabled and a prompt tells listeners
 * to wait for the host. Unknown status (null, before the first packet) is NOT
 * locked so deep-link ?stream= loads still work. Loaded before app-packet.js;
 * applyStreamLock() runs on every state packet, loadStream() checks the lock.
 */
"use strict";

/** True when we are in a room whose last known status is "idle" (host offline). */
function roomStreamLocked() {
  return !!(app.room && app.prevRoomStatus === "idle");
}

/** v2.4 lock prompt — i18n key with an English fallback when t() is absent. */
function streamLockMessage() {
  if (typeof t === "function") return t("streamLockPrompt");
  return "Host this room to load a synced multi-stream";
}

/** Show the lock prompt on the stream card message line; returns false for callers. */
function showStreamLockPrompt() {
  el.streamMsg.textContent = streamLockMessage();
  return false;
}

/** Sync the local stream loader's enabled state with room liveness. */
function applyStreamLock() {
  const locked = roomStreamLocked();
  el.streamUrlInput.disabled = locked;
  const submitBtn = el.streamForm ? el.streamForm.querySelector('button[type="submit"]') : null;
  if (submitBtn) submitBtn.disabled = locked;
  if (locked) {
    el.streamMsg.textContent = streamLockMessage();
  } else if (el.streamMsg.textContent === streamLockMessage()) {
    el.streamMsg.textContent = ""; // clear only our own prompt, never other hints
  }
}
