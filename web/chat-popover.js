/* StreamSync — chat-popover.js (v2.4.1)
 * Click-a-username popover for room chat: Mute/Unmute, Blur/Unblur all of a
 * sender's messages, and "Add to saved rooms" (only when the message carries
 * a room_id). Closes on Escape or any outside click. DOM-node based only —
 * no innerHTML anywhere. Loaded after chat-ux.js; app-chat.js opens it from
 * the username button in each message header.
 */
"use strict";

const CHAT_BLUR_KEY = "streamsync-chat-blurred";
let chatBlurredSet = chatLoadBlur();
let chatPopoverEl = null;
let chatPopoverDocListeners = null;

function chatLoadBlur() {
  try {
    const raw = JSON.parse(localStorage.getItem(CHAT_BLUR_KEY) || "[]");
    return new Set(Array.isArray(raw) ? raw.map((s) => String(s).toLowerCase()) : []);
  } catch {
    return new Set(); // storage blocked or corrupt — start unblurred
  }
}

function chatPersistBlur() {
  try {
    localStorage.setItem(CHAT_BLUR_KEY, JSON.stringify([...chatBlurredSet]));
  } catch { /* blocked */ }
}

/** True when this visitor blurred the sender's messages. */
function chatIsBlurred(sender) {
  return chatBlurredSet.has(String(sender || "anon").toLowerCase());
}

/** Toggle blur for a sender and restyle their already-rendered messages. */
function chatToggleBlur(sender) {
  const key = String(sender || "anon").toLowerCase();
  if (chatBlurredSet.has(key)) chatBlurredSet.delete(key);
  else chatBlurredSet.add(key);
  chatPersistBlur();
  const list = document.getElementById("room-chat-list");
  if (!list) return chatBlurredSet.has(key);
  for (const item of list.querySelectorAll(".chat-item")) {
    if (String(item.dataset.sender || "").toLowerCase() !== key) continue;
    const body = item.querySelector(".chat-text");
    if (body) body.classList.toggle("chat-blur", chatBlurredSet.has(key));
  }
  return chatBlurredSet.has(key);
}

function chatClosePopover() {
  if (chatPopoverDocListeners) {
    document.removeEventListener("mousedown", chatPopoverDocListeners.onDown, true);
    document.removeEventListener("keydown", chatPopoverDocListeners.onKey, true);
    chatPopoverDocListeners = null;
  }
  if (chatPopoverEl) {
    chatPopoverEl.remove();
    chatPopoverEl = null;
  }
}

/** One menu button inside the popover. */
function chatPopoverButton(label, onClick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "chat-popover-btn";
  btn.setAttribute("role", "menuitem");
  btn.textContent = label;
  btn.addEventListener("click", () => {
    onClick();
    chatClosePopover();
  });
  return btn;
}

/** Open the popover for `sender` anchored to `anchorEl`; roomId/homeRoom optional. */
function chatOpenPopover(sender, roomId, anchorEl, homeRoomId) {
  chatClosePopover();
  const name = String(sender || "anon").slice(0, 32);
  const pop = document.createElement("div");
  pop.className = "chat-popover";
  pop.setAttribute("role", "menu");
  const head = document.createElement("p");
  head.className = "chat-popover-name";
  head.textContent = name;
  pop.appendChild(head);

  const muted = chatIsMuted(name);
  pop.appendChild(chatPopoverButton(muted ? t("chatUnmute") : t("chatMute"), () => chatToggleMute(name)));
  pop.appendChild(chatPopoverButton(chatIsBlurred(name) ? t("chatUnblur") : t("chatBlur"), () => chatToggleBlur(name)));
  if (roomId) {
    // v2.4.1: saved-rooms action only when the message carries a room_id.
    // v2.4.4: guests/incognito chatters carry no home_room_id — show a disabled
    // "No personal room" entry instead of a working save button.
    if (homeRoomId) {
      pop.appendChild(chatPopoverButton(t("chatSaveRoom"), () => {
        if (globalThis.StreamSyncSavedRooms) globalThis.StreamSyncSavedRooms.save(roomId, app.relayOrigin);
      }));
    } else {
      // Plain text until the 24-bundle locale parity gate can take a new key.
      const off = chatPopoverButton("No personal room", () => {});
      off.disabled = true;
      pop.appendChild(off);
    }
  }

  document.body.appendChild(pop);
  const rect = anchorEl.getBoundingClientRect();
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - pop.offsetWidth - 8));
  const top = Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - pop.offsetHeight - 8));
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;

  const onDown = (ev) => {
    if (!pop.contains(ev.target)) chatClosePopover();
  };
  const onKey = (ev) => {
    if (ev.key === "Escape") chatClosePopover();
  };
  document.addEventListener("mousedown", onDown, true);
  document.addEventListener("keydown", onKey, true);
  chatPopoverDocListeners = { onDown, onKey };
  chatPopoverEl = pop;
}
