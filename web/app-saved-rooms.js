/* StreamSync — app-saved-rooms.js (v2.3.3: Saved Rooms / Friends quick list)
 * Remembers rooms you joined in localStorage and renders one-click Join &
 * Remove pills on the lobby landing view. Join fills #room-input / #relay-input
 * and submits #join-form (which re-validates via ROOM_ID_RE + validateRelayOrigin
 * in app-controls.js before entering). Plain classic script; loaded after
 * app-core.js, exposes globalThis.StreamSyncSavedRooms for enterRoom(). */
"use strict";

const HSR_LS_KEY = "streamsync-saved-rooms";
const HSR_MAX = 12;

function hsrLoad() {
  try {
    const raw = localStorage.getItem(HSR_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((e) => e && typeof e.room === "string" && ROOM_ID_RE.test(e.room));
  } catch {
    return [];
  }
}

function hsrSave(entries) {
  try { localStorage.setItem(HSR_LS_KEY, JSON.stringify(entries.slice(0, HSR_MAX))); } catch { /* blocked */ }
}

/** Remember a joined room (called from enterRoom in app-controls.js). */
function hsrSaveRoom(room, relayOrigin) {
  if (!room || !ROOM_ID_RE.test(room)) return;
  const relay = typeof relayOrigin === "string" && relayOrigin !== DEFAULT_RELAY_ORIGIN ? relayOrigin : "";
  const entries = hsrLoad().filter((e) => !(e.room === room && (e.relay || "") === relay));
  entries.unshift({ room, relay });
  hsrSave(entries);
  hsrRender();
}

function hsrRemoveRoom(room, relay) {
  hsrSave(hsrLoad().filter((e) => !(e.room === room && (e.relay || "") === (relay || ""))));
  hsrRender();
}

/** Short host label for custom relays: "https://x.dev" → "x.dev". */
function hsrRelayHost(relay) {
  try { return new URL(relay).hostname; } catch { return relay; }
}

function hsrJoin(entry) {
  const roomInput = document.getElementById("room-input");
  const relayInput = document.getElementById("relay-input");
  const form = document.getElementById("join-form");
  if (!roomInput || !form) return;
  roomInput.value = entry.room;
  if (relayInput) relayInput.value = entry.relay || "";
  // Open the relay <details> when a custom relay is stored so it stays visible.
  const details = relayInput && relayInput.closest ? relayInput.closest("details") : null;
  if (details && entry.relay) details.open = true;
  if (typeof form.requestSubmit === "function") form.requestSubmit();
  else form.dispatchEvent(new Event("submit", { cancelable: true }));
}

function hsrRender() {
  const list = document.getElementById("saved-rooms-list");
  const wrap = document.getElementById("saved-rooms-card");
  if (!list || !wrap) return;
  const entries = hsrLoad();
  while (list.firstChild) list.removeChild(list.firstChild);
  wrap.hidden = entries.length === 0;
  for (const entry of entries) {
    const pill = document.createElement("span");
    pill.className = "saved-room-pill";

    const joinBtn = document.createElement("button");
    joinBtn.type = "button";
    joinBtn.className = "saved-room-join";
    joinBtn.title = entry.relay ? "Join on relay " + hsrRelayHost(entry.relay) : "Join room";
    joinBtn.textContent = "🏠 " + entry.room + (entry.relay ? " @" + hsrRelayHost(entry.relay) : "");
    joinBtn.addEventListener("click", () => hsrJoin(entry));

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "saved-room-remove";
    removeBtn.setAttribute("aria-label", "Forget " + entry.room);
    removeBtn.textContent = "×";
    removeBtn.addEventListener("click", () => hsrRemoveRoom(entry.room, entry.relay));

    pill.appendChild(joinBtn);
    pill.appendChild(removeBtn);
    list.appendChild(pill);
  }
}

globalThis.StreamSyncSavedRooms = { save: hsrSaveRoom, render: hsrRender };

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", hsrRender);
} else {
  hsrRender();
}
