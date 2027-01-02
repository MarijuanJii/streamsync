/* StreamSync — chat-ux.js (v2.4.1)
 * Rich chat presentation helpers: per-message platform dots, local timestamps
 * with a hover relative age, the sender mute store, floating emotes and Tab
 * autocomplete for emote codes in the composer. DOM-node based only — no
 * innerHTML anywhere. Loaded after emote-catalog.js; app-chat.js consumes the
 * global bindings defined here.
 */
"use strict";

const CHAT_DOT_LABELS = { twitch: "Twitch", youtube: "YouTube", kick: "Kick", music: "Music" };

/** One colored platform dot (closed enum; unknown tags render as Music). */
function buildPlatformDot(platform) {
  const key = Object.hasOwn(CHAT_DOT_LABELS, platform) ? platform : "music";
  const dot = document.createElement("span");
  dot.className = "chat-dot chat-dot-" + key;
  dot.title = CHAT_DOT_LABELS[key];
  return dot;
}

/** Relative age ("3 minutes ago") in the visitor's language, or "". */
function chatRelAge(ts) {
  try {
    const fmt = new Intl.RelativeTimeFormat(document.documentElement.lang || "en", { numeric: "auto" });
    const diffS = Math.round((ts - Date.now()) / 1000);
    const abs = Math.abs(diffS);
    if (abs < 60) return fmt.format(diffS, "second");
    if (abs < 3600) return fmt.format(Math.round(diffS / 60), "minute");
    if (abs < 86400) return fmt.format(Math.round(diffS / 3600), "hour");
    return fmt.format(Math.round(diffS / 86400), "day");
  } catch {
    return ""; // Intl.RelativeTimeFormat unavailable — exact time still shows
  }
}

/** Local HH:MM <time> element; hover refreshes the relative-age tooltip. */
function buildChatTime(ts) {
  const d = new Date(typeof ts === "number" ? ts : Date.now());
  const time = document.createElement("time");
  time.className = "chat-time";
  time.dateTime = d.toISOString();
  time.textContent = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const refresh = () => {
    const rel = chatRelAge(d.getTime());
    time.title = rel ? `${time.textContent} · ${rel}` : time.textContent;
  };
  refresh();
  time.addEventListener("mouseenter", refresh); // age stays fresh while hovering
  return time;
}

/* ------------------------------------------------------------ mute store */

const CHAT_MUTE_KEY = "streamsync-chat-muted";
let chatMutedSet = chatLoadMutes();

function chatLoadMutes() {
  try {
    const raw = JSON.parse(localStorage.getItem(CHAT_MUTE_KEY) || "[]");
    return new Set(Array.isArray(raw) ? raw.map((s) => String(s).toLowerCase()) : []);
  } catch {
    return new Set(); // storage blocked or corrupt — start unmuted
  }
}

function chatPersistMutes() {
  try {
    localStorage.setItem(CHAT_MUTE_KEY, JSON.stringify([...chatMutedSet]));
  } catch { /* blocked */ }
}

/** True when the sender (case-insensitive) is muted by this visitor. */
function chatIsMuted(sender) {
  return chatMutedSet.has(String(sender || "anon").toLowerCase());
}

/** Toggle mute for a sender; returns true when now muted. */
function chatToggleMute(sender) {
  const key = String(sender || "anon").toLowerCase();
  if (chatMutedSet.has(key)) chatMutedSet.delete(key);
  else chatMutedSet.add(key);
  chatPersistMutes();
  const list = document.getElementById("room-chat-list");
  if (list) {
    for (const item of list.querySelectorAll(".chat-item")) {
      if (String(item.dataset.sender || "").toLowerCase() === key) {
        item.classList.toggle("chat-muted", chatMutedSet.has(key));
      }
    }
  }
  chatUpdateMutePill(); // v2.4.3: keep the header pill count current
  return chatMutedSet.has(key);
}

/* ---------------------------------------------------------- mute pill (v2.4.3) */

/** Show "🔕 N" when any sender is muted; click clears the whole mute list. */
function chatUpdateMutePill() {
  const pill = document.getElementById("chat-mute-pill");
  if (!pill) return;
  pill.hidden = chatMutedSet.size === 0;
  pill.textContent = `🔕 ${chatMutedSet.size}`;
}

document.addEventListener("click", (ev) => {
  const pill = ev.target && ev.target.id === "chat-mute-pill" ? ev.target : null;
  if (!pill) return;
  chatMutedSet.clear();
  chatPersistMutes();
  const list = document.getElementById("room-chat-list");
  if (list) {
    for (const item of list.querySelectorAll(".chat-item")) item.classList.remove("chat-muted");
  }
  chatUpdateMutePill();
});

chatUpdateMutePill(); // reflect any mutes restored from localStorage

/* ------------------------------------------------------- floating emotes */

let chatFloatLastAt = 0;

/** Occasionally float one emote from a message up across the chat card. */
function maybeFloatChatEmote(text) {
  const now = Date.now();
  if (now - chatFloatLastAt < 1500) return; // rate limit: at most ~once/1.5s
  const segs = typeof splitEmoteTokens === "function" ? splitEmoteTokens(String(text || "")) : [];
  const emote = segs.find((s) => s.emote && resolveEmote(s.code));
  if (!emote || Math.random() > 0.5) return; // keep it a sprinkle, not a flood
  chatFloatLastAt = now;
  const img = document.createElement("img");
  img.className = "chat-float-emote";
  img.src = resolveEmote(emote.code);
  img.alt = "";
  img.style.left = `${8 + Math.random() * 78}%`;
  const card = document.getElementById("room-chat-card");
  if (!card) return;
  card.appendChild(img);
  img.addEventListener("animationend", () => img.remove());
}

/* ----------------------------------------------------- Tab autocomplete */

/** Complete the trailing word of `input` to an allowlisted emote code. */
function chatCompleteEmote(input) {
  const value = String(input.value || "");
  const m = /([A-Za-z0-9]+)$/.exec(value);
  if (!m || typeof EMOTE_CATALOG === "undefined") return false;
  const frag = m[1].toLowerCase();
  const hit = Object.keys(EMOTE_CATALOG).find((c) => c.toLowerCase().startsWith(frag));
  if (!hit || hit.toLowerCase() === frag) return false; // already exact / no match
  input.value = value.slice(0, value.length - m[1].length) + hit + " ";
  return true;
}

document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Tab" || !ev.target || ev.target.id !== "chat-input") return;
  if (chatCompleteEmote(ev.target)) ev.preventDefault();
}, true);
