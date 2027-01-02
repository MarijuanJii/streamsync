/* StreamSync — app-chat.js (v2.4.0, rich UX v2.4.1, scroll pill v2.4.2)
 * Ephemeral room chat: renders `chat_msg` frames from the relay into the
 * Room Messages card and sends `{ type: "chat", text, sender, platform,
 * room_id?, reply_to? }` on submit. Nothing persists anywhere — messages live
 * only in this session's DOM. Inline BTTV/7TV emotes render via
 * renderChatText() (emote-catalog.js, capped at 5 per message) using
 * createElement/createTextNode only (no innerHTML). v2.4.1 presentation:
 * platform dots + local timestamps (chat-ux.js), username popover with
 * Mute/Blur/Add-to-Saved-Rooms (chat-popover.js), Twitch-style compact
 * replies and floating emotes. Local mirrors of the relay rules keep the UI
 * honest: 140-char cap + slow-mode cooldown; "off" hides the composer.
 * Loaded after sync-engine.js; handleChatMsg is invoked from its WS handler.
 */
"use strict";

const CHAT_LIST_MAX = 60; // keep the DOM lean; old messages scroll away
const CHAT_SLOW_MS = 10_000; // mirrors relay CHAT_SLOW_MIN_INTERVAL_MS
let chatLastSentAt = 0;
let chatReplyCtx = null; // { sender, snippet } of the message being replied to
const chatItemMeta = new WeakMap(); // li -> { sender, text } for reply buttons
let chatAutoScroll = true; // v2.4.2: paused while the reader has scrolled up
let chatNewCount = 0; // messages received while auto-scroll is paused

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
  chatAutoScroll = true; // v2.4.2: fresh room starts pinned to the bottom
  chatNewCount = 0;
  chatUpdateNewPill();
  chatClearReply();
}

/** Platform tag for the composer: embedded stream kind, else "music". */
function chatPlatformNow() {
  const kind = app.streamParsed && app.streamParsed.kind;
  return typeof kind === "string" && Object.hasOwn(CHAT_DOT_LABELS, kind) ? kind : "music";
}

/**
 * v2.4.4: the sender's home room for outgoing chat frames — non-null only when
 * this device generated a host key AND claimed the current room via Host Studio
 * publishing (app-host-studio.js records the claim). Guests, incognito visitors
 * and casual listeners never leak a personal-room identifier.
 */
function chatHomeRoomId() {
  try {
    if (!localStorage.getItem("streamsync-master-secret")) return null; // no host key → guest
    const raw = localStorage.getItem("streamsync-home-room-v1");
    if (!raw) return null; // never claimed a room from this device
    const entry = JSON.parse(raw);
    if (!entry || typeof entry.room !== "string" || !ROOM_ID_RE.test(entry.room)) return null;
    return entry.room === app.room ? entry.room : null; // only in our own claimed room
  } catch {
    return null; // storage blocked — stay anonymous
  }
}

/* ------------------------------------------------------------ reply bar */

function chatClearReply() {
  chatReplyCtx = null;
  const bar = chatEl("chat-reply-bar");
  if (bar) bar.hidden = true;
}

function chatSetReply(meta) {
  chatReplyCtx = { sender: meta.sender, snippet: String(meta.text || "").slice(0, 50) };
  const bar = chatEl("chat-reply-bar");
  const label = chatEl("chat-reply-label");
  if (label) label.textContent = `${t("chatReply")}: ${meta.sender}`;
  if (bar) bar.hidden = false;
  const input = chatEl("chat-input");
  if (input) input.focus();
}

/** One <li>: dot + sender button + time header, optional reply quote, body. */
function buildChatItem(msg) {
  const sender = String(msg.sender || "anon").slice(0, 32);
  const li = document.createElement("li");
  li.className = "chat-item";
  li.dataset.sender = sender;
  if (typeof msg.room_id === "string" && msg.room_id) li.dataset.room = msg.room_id;
  // v2.4.4: the sender's claimed home room (hosts only) powers the popover's
  // Add-to-Saved-Rooms action; guests simply have no dataset.home at all.
  if (typeof msg.home_room_id === "string" && ROOM_ID_RE.test(msg.home_room_id)) li.dataset.home = msg.home_room_id;
  chatItemMeta.set(li, { sender, text: String(msg.text || "") });

  const head = document.createElement("span");
  head.className = "chat-head";
  head.appendChild(buildPlatformDot(msg.platform)); // v2.4.1 colored platform dot
  const nameBtn = document.createElement("button");
  nameBtn.type = "button";
  nameBtn.className = "chat-sender-btn";
  nameBtn.textContent = sender;
  nameBtn.title = t("chatUserMenu");
  head.appendChild(nameBtn);
  if (msg.mod === true) { // v2.4.4: 🛡️ badge — relay-verified mod/host identity
    const badge = document.createElement("span");
    badge.className = "chat-mod-badge";
    badge.textContent = "🛡️ Mod";
    badge.title = "Verified moderator";
    head.appendChild(badge);
  }
  head.appendChild(buildChatTime(msg.ts)); // v2.4.1 local time + hover relative age
  const replyBtn = document.createElement("button");
  replyBtn.type = "button";
  replyBtn.className = "chat-reply-btn";
  replyBtn.textContent = "↩";
  replyBtn.title = t("chatReply");
  head.appendChild(replyBtn);

  li.appendChild(head);

  if (msg.reply_to && typeof msg.reply_to === "object") {
    // v2.4.1: Twitch-style compact reply quote (relay-sanitized ≤32/≤50)
    const quote = document.createElement("span");
    quote.className = "chat-reply-quote";
    const qSender = document.createElement("span");
    qSender.className = "chat-reply-quote-sender";
    qSender.textContent = `↩ ${msg.reply_to.sender || "?"}:`;
    quote.appendChild(qSender);
    quote.appendChild(document.createTextNode(` ${msg.reply_to.snippet || ""}`));
    li.appendChild(quote);
  }

  const body = document.createElement("span");
  body.className = "chat-text";
  if (typeof renderChatText === "function") {
    body.appendChild(renderChatText(String(msg.text || "")));
  } else {
    body.textContent = String(msg.text || "");
  }
  if (chatIsBlurred(sender)) {
    body.classList.add("chat-blur"); // blurred pill — click reveals this message
    body.title = t("chatBlurHint");
  }
  li.appendChild(body);
  return li;
}

/* ------------------------------------------------- v2.4.2 scroll pill */

const CHAT_SCROLL_EPSILON = 32; // px from the bottom that still counts as "at bottom"

function chatAtBottom(list) {
  return list.scrollHeight - list.scrollTop - list.clientHeight <= CHAT_SCROLL_EPSILON;
}

/** Show/hide the "↓ N new messages" pill and keep its count current. */
function chatUpdateNewPill() {
  const pill = chatEl("chat-new-pill");
  if (!pill) return;
  pill.hidden = chatNewCount === 0;
  pill.textContent = `↓ ${chatNewCount} new message${chatNewCount === 1 ? "" : "s"}`;
}

/** WS `chat_msg` handler (called from sync-engine.js). */
function handleChatMsg(msg) {
  if (!msg || typeof msg.text !== "string") return;
  const sender = String(msg.sender || "anon");
  if (chatIsMuted(sender)) return; // v2.4.1: visitor-muted sender, stay silent
  const list = chatEl("room-chat-list");
  if (!list) return;
  const empty = chatEl("room-chat-empty");
  if (empty) empty.hidden = true;
  list.appendChild(buildChatItem(msg));
  while (list.children.length > CHAT_LIST_MAX) list.removeChild(list.firstChild);
  if (chatAutoScroll) list.scrollTop = list.scrollHeight;
  else { chatNewCount += 1; chatUpdateNewPill(); } // v2.4.2: paused — count instead
  maybeFloatChatEmote(msg.text); // v2.4.1: occasional floating emote flourish
}

/** WS `chat_history` handler (v2.4.3): backfill the ring on join, oldest first.
 * No floating-emote flourish — these are old messages, not live ones. */
function handleChatHistory(msg) {
  if (!msg || !Array.isArray(msg.messages)) return;
  const list = chatEl("room-chat-list");
  if (!list) return;
  for (const m of msg.messages.slice(-CHAT_LIST_MAX)) {
    if (!m || typeof m.text !== "string") continue;
    if (chatIsMuted(String(m.sender || "anon"))) continue; // muted senders stay hidden
    list.appendChild(buildChatItem(m));
  }
  while (list.children.length > CHAT_LIST_MAX) list.removeChild(list.firstChild);
  const empty = chatEl("room-chat-empty");
  if (empty) empty.hidden = list.children.length > 0;
  if (chatAutoScroll && list.children.length > 0) list.scrollTop = list.scrollHeight;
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
  const frame = { type: "chat", text, sender: nick ? nick.value.trim().slice(0, 32) : "" };
  frame.platform = chatPlatformNow(); // v2.4.1 closed-enum platform tag
  if (app.room) frame.room_id = app.room; // enables Add-to-Saved-Rooms popover
  const homeRoom = chatHomeRoomId(); // v2.4.4: hosts-only personal room tag
  if (homeRoom) frame.home_room_id = homeRoom;
  if (chatReplyCtx) frame.reply_to = chatReplyCtx; // v2.4.1 compact reply quote
  app.ws.send(JSON.stringify(frame));
  input.value = "";
  chatClearReply();
  if (status) status.textContent = "";
}

(function initRoomChat() {
  const form = chatEl("room-chat-form");
  if (form) form.addEventListener("submit", submitRoomChat);
  const cancel = chatEl("chat-reply-cancel");
  if (cancel) cancel.addEventListener("click", chatClearReply);
  const list = chatEl("room-chat-list");
  if (!list) return;
  list.addEventListener("click", (ev) => {
    const nameBtn = ev.target.closest(".chat-sender-btn");
    if (nameBtn) {
      const li = nameBtn.closest(".chat-item");
      chatOpenPopover(
        li ? li.dataset.sender : "",
        li && li.dataset.room ? li.dataset.room : "",
        nameBtn,
        li && li.dataset.home ? li.dataset.home : "", // v2.4.4 home room (hosts only)
      );
      return;
    }
    const replyBtn = ev.target.closest(".chat-reply-btn");
    if (replyBtn) {
      const li = replyBtn.closest(".chat-item");
      const meta = li && chatItemMeta.get(li);
      if (meta) chatSetReply(meta);
      return;
    }
    const blurred = ev.target.closest(".chat-text.chat-blur");
    if (blurred) blurred.classList.remove("chat-blur"); // click-to-reveal pill
  });
  // v2.4.2: pause auto-scroll while scrolled up; resume + clear the pill at bottom
  list.addEventListener("scroll", () => {
    const wasAtBottom = chatAutoScroll;
    chatAutoScroll = chatAtBottom(list);
    if (chatAutoScroll && !wasAtBottom) { chatNewCount = 0; chatUpdateNewPill(); }
  });
  const pill = chatEl("chat-new-pill");
  if (pill) pill.addEventListener("click", () => {
    list.scrollTop = list.scrollHeight; // snap to bottom; scroll event resumes auto-scroll
    chatAutoScroll = true;
    chatNewCount = 0;
    chatUpdateNewPill();
  });
})();
