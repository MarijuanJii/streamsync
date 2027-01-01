/* StreamSync — app-chat.js (v2.4.0)
 * Ephemeral room chat: renders `chat_msg` frames from the relay into the
 * Room Messages card and sends `{ type: "chat", text, sender }` on submit.
 * Nothing persists anywhere — messages live only in this session's DOM.
 * Inline BTTV/7TV emotes render via renderChatText() (emote-catalog.js) using
 * createElement/createTextNode only (no innerHTML). Local mirrors of the
 * relay rules keep the UI honest: 140-char cap + slow-mode cooldown when the
 * host publishes chat_mode "slow"; "off" hides the composer entirely.
 * Loaded after sync-engine.js; handleChatMsg is invoked from its WS handler.
 */
"use strict";

const CHAT_LIST_MAX = 60; // keep the DOM lean; old messages scroll away
const CHAT_SLOW_MS = 10_000; // mirrors relay CHAT_SLOW_MIN_INTERVAL_MS
let chatLastSentAt = 0;

function chatEl(id) { return document.getElementById(id); }

/** Room state packets carry chat_mode; "off" hides the composer. */
function applyChatMode(mode) {
  app.chatMode = mode === "slow" || mode === "off" ? mode : "open";
  const form = chatEl("room-chat-form");
  if (form) form.hidden = app.chatMode === "off";
}

/** Wipe the visible history when entering/leaving a room. */
function resetRoomChat() {
  const list = chatEl("room-chat-list");
  const empty = chatEl("room-chat-empty");
  if (list) list.textContent = "";
  if (empty) empty.hidden = false;
}

/** One <li>: "sender HH:MM" header + emote-rendered body, all DOM APIs. */
function buildChatItem(msg) {
  const li = document.createElement("li");
  li.className = "chat-item";
  const head = document.createElement("span");
  head.className = "chat-sender";
  head.textContent = msg.sender || "anon";
  const time = document.createElement("time");
  time.className = "chat-time";
  const d = new Date(typeof msg.ts === "number" ? msg.ts : Date.now());
  time.textContent = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  head.appendChild(time);
  const body = document.createElement("span");
  body.className = "chat-text";
  if (typeof renderChatText === "function") {
    body.appendChild(renderChatText(String(msg.text || "")));
  } else {
    body.textContent = String(msg.text || "");
  }
  li.appendChild(head);
  li.appendChild(body);
  return li;
}

/** WS `chat_msg` handler (called from sync-engine.js). */
function handleChatMsg(msg) {
  if (!msg || typeof msg.text !== "string") return;
  const list = chatEl("room-chat-list");
  if (!list) return;
  const empty = chatEl("room-chat-empty");
  if (empty) empty.hidden = true;
  list.appendChild(buildChatItem(msg));
  while (list.children.length > CHAT_LIST_MAX) list.removeChild(list.firstChild);
  list.scrollTop = list.scrollHeight;
}

/** Send the composer's text over the room WS with local rule mirrors. */
function submitRoomChat(ev) {
  ev.preventDefault();
  const input = chatEl("chat-input");
  const nick = chatEl("chat-nick");
  const status = chatEl("chat-msg");
  if (!input || !app.ws || app.ws.readyState !== WebSocket.OPEN) return;
  const text = input.value.trim().slice(0, 140);
  if (!text) return;
  if (app.chatMode === "off") return; // host disabled room messages
  const now = Date.now();
  if (app.chatMode === "slow" && now - chatLastSentAt < CHAT_SLOW_MS) {
    if (status) status.textContent = t("chatSlowWait");
    return;
  }
  chatLastSentAt = now;
  app.ws.send(JSON.stringify({ type: "chat", text, sender: nick ? nick.value.trim().slice(0, 32) : "" }));
  input.value = "";
  if (status) status.textContent = "";
}

(function initRoomChat() {
  const form = chatEl("room-chat-form");
  if (form) form.addEventListener("submit", submitRoomChat);
})();
