/* StreamSync — app-host-studio.js (v2.3.2: Host Studio relay controls)
 * Full host parity from the web PWA, mirroring extension/bg-claim.js:
 *   - Multi-stream links (YouTube / Twitch / Kick) → publish `streams` set
 *   - Room title + Public Directory Listed toggle (+ tag) → room_title/listed/tag
 *   - Queue policy selector (Open / Suggestions Only / Paid tip-gated) mapping
 *     onto allow_queue / allow_suggestions / paid_queue / min_tip
 *   - Skip Current Track → POST /rooms/:id/skip; Clear Queue → POST .../clear-queue
 *   - Auto-Duck Music When Speaking → publish `ducking` boolean
 *   - Copy OBS Overlay URL (?obs=1) + dark Preview URL (?preview=1)
 * Publishing needs the master key: relayKey = SHA-256(masterSecret + ":relay")
 * sent as `authorization: Bearer <key>` (same derivation as bg-protocol.js).
 * Plain classic script sharing app-core/app-host globals. */
"use strict";

const HS_STATE_KEY = "streamsync-host-studio-v1";

function hsLoadState() {
  try {
    const raw = localStorage.getItem(HS_STATE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function hsSaveState(patch) {
  try {
    const next = Object.assign(hsLoadState(), patch);
    localStorage.setItem(HS_STATE_KEY, JSON.stringify(next));
  } catch { /* storage blocked — controls still work this session */ }
}

async function hsSha256Hex(text) {
  const buf = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Resolve the Bearer relay key from the saved master secret, or null. */
async function hsRelayKey() {
  const guard = globalThis.StreamSyncHostKeyGuard;
  if (!guard || typeof guard.readSavedKey !== "function") return null;
  let secret = null;
  try { secret = await guard.readSavedKey(); } catch { /* no key */ }
  if (typeof secret !== "string" || !secret.trim()) return null;
  return hsSha256Hex(secret.trim() + ":relay");
}

function hsStatus(message, isError) {
  const node = document.getElementById("hs-status-msg");
  if (!node) return;
  node.textContent = message || "";
  node.className = isError ? "error" : "hint";
}

/** POST a partial HostStatePublish to /rooms/:id/state with Bearer auth. */
async function hsPublish(body, okMessage) {
  if (!app.room) { hsStatus("Join a room first.", true); return false; }
  const key = await hsRelayKey();
  if (!key) { hsStatus("No master key saved — Host Studio needs one.", true); return false; }
  let res;
  try {
    res = await fetch(app.relayOrigin + "/rooms/" + encodeURIComponent(app.room) + "/state", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + key },
      body: JSON.stringify(body),
    });
  } catch {
    hsStatus("Could not reach the relay.", true);
    return false;
  }
  if (!res.ok) {
    let text = "";
    try { text = (await res.text()).slice(0, 120); } catch { /* no body */ }
    hsStatus("Publish failed: HTTP " + res.status + (text ? " — " + text : ""), true);
    return false;
  }
  // v2.4.4: the relay only accepts a publish when this Bearer key matches the
  // room's claimed host hash — success proves we own app.room, so record the
  // claim. Chat attaches home_room_id from it for key-holding hosts only.
  try {
    localStorage.setItem("streamsync-home-room-v1", JSON.stringify({ room: app.room, at: Date.now() }));
  } catch { /* storage blocked — guest anonymity simply persists */ }
  if (okMessage) hsStatus(okMessage);
  return true;
}

/** POST a host action route (skip / clear-queue) with Bearer auth. */
async function hsAction(route, okMessage) {
  if (!app.room) { hsStatus("Join a room first.", true); return false; }
  const key = await hsRelayKey();
  if (!key) { hsStatus("No master key saved — Host Studio needs one.", true); return false; }
  let res;
  try {
    res = await fetch(app.relayOrigin + "/rooms/" + encodeURIComponent(app.room) + "/" + route, {
      method: "POST",
      headers: { authorization: "Bearer " + key },
    });
  } catch {
    hsStatus("Could not reach the relay.", true);
    return false;
  }
  if (!res.ok) { hsStatus(route + " failed: HTTP " + res.status, true); return false; }
  if (okMessage) hsStatus(okMessage);
  return true;
}

/* ------------------------------------------------------- multi-stream row */

const hsStreamYoutube = document.getElementById("hs-stream-youtube");
const hsStreamTwitch = document.getElementById("hs-stream-twitch");
const hsStreamKick = document.getElementById("hs-stream-kick");
const hsSaveStreamsBtn = document.getElementById("hs-save-streams");

function hsCleanUrl(input) {
  return input ? input.value.trim().slice(0, 256) : "";
}

if (hsSaveStreamsBtn) {
  hsSaveStreamsBtn.addEventListener("click", async () => {
    const youtube = hsCleanUrl(hsStreamYoutube);
    const twitch = hsCleanUrl(hsStreamTwitch);
    const kick = hsCleanUrl(hsStreamKick);
    // Always publish all three keys — the relay drops invalid/empty entries;
    // an all-empty set clears streams to null (same contract as bg-claim.js).
    const ok = await hsPublish({ streams: { youtube, twitch, kick } }, "Multi-stream links saved.");
    if (ok) hsSaveState({ streamYoutube: youtube, streamTwitch: twitch, streamKick: kick });
  });
}

/* ------------------------------------------- room title + directory listing */

const hsRoomTitle = document.getElementById("hs-room-title");
const hsListed = document.getElementById("hs-listed");
const hsDirectoryTag = document.getElementById("hs-directory-tag");

async function hsPublishRoom() {
  const title = hsRoomTitle ? hsRoomTitle.value.trim().slice(0, 120) : "";
  const listed = !!(hsListed && hsListed.checked);
  const tag = hsDirectoryTag && hsDirectoryTag.value ? hsDirectoryTag.value : "variety";
  const ok = await hsPublish({ room_title: title, listed, tag }, listed ? "Room listed in the public directory." : "Room settings saved.");
  if (ok) hsSaveState({ roomTitle: title, listed, tag });
}

if (hsRoomTitle) {
  hsRoomTitle.addEventListener("change", hsPublishRoom);
}
if (hsListed) {
  hsListed.addEventListener("change", hsPublishRoom);
}
if (hsDirectoryTag) {
  hsDirectoryTag.addEventListener("change", hsPublishRoom);
}

/* ------------------------------------------------------------ queue policy */

const hsQueuePolicy = document.getElementById("hs-queue-policy");

function hsPolicyBody(policy) {
  const minTipCents = typeof dollarsToCents === "function" ? dollarsToCents(hostMinTip ? hostMinTip.value : "") : 0;
  if (policy === "suggestions") {
    return { allow_queue: false, allow_suggestions: true, paid_queue: false };
  }
  if (policy === "paid") {
    return { allow_queue: false, allow_suggestions: false, paid_queue: true, min_tip: minTipCents };
  }
  // open (default): everyone can queue and suggest; no tip gate.
  return { allow_queue: true, allow_suggestions: true, paid_queue: false };
}

if (hsQueuePolicy) {
  hsQueuePolicy.addEventListener("change", async () => {
    const policy = hsQueuePolicy.value;
    // Keep the legacy v2.3.1 checkbox in sync so app-host.js stays truthful.
    if (hostPaidToggle) hostPaidToggle.checked = policy === "paid";
    const ok = await hsPublish(hsPolicyBody(policy), "Queue policy updated.");
    if (ok) {
      hsSaveState({ queuePolicy: policy });
      if (typeof renderHostStatus === "function") renderHostStatus(currentHostState());
    }
  });
}

/* ------------------------------------------------------ playback controls */

const hsSkipBtn = document.getElementById("hs-skip-btn");
const hsClearQueueBtn = document.getElementById("hs-clear-queue-btn");
const hsDuckToggle = document.getElementById("hs-duck-toggle");

if (hsSkipBtn) {
  hsSkipBtn.addEventListener("click", () => {
    hsAction("skip", "Skip hint sent to the host player.");
  });
}

if (hsClearQueueBtn) {
  hsClearQueueBtn.addEventListener("click", () => {
    if (!window.confirm("Clear the entire Up-Next Queue?")) return;
    hsAction("clear-queue", "Queue cleared.");
  });
}

if (hsDuckToggle) {
  hsDuckToggle.addEventListener("change", async () => {
    const ducking = hsDuckToggle.checked;
    const ok = await hsPublish({ ducking }, ducking ? "Auto-Duck on." : "Auto-Duck off.");
    if (ok) hsSaveState({ ducking });
  });
}

/* ------------------------------------------------ room messages (v2.4.0) */

const hsChatMode = document.getElementById("hs-chat-mode");
const hsBlockedWords = document.getElementById("hs-blocked-words");
const hsChatSaveBtn = document.getElementById("hs-chat-save");

function hsChatBody() {
  const mode = hsChatMode && ["open", "slow", "off"].includes(hsChatMode.value) ? hsChatMode.value : "open";
  // blocked_words ships as a comma-separated string; the relay sanitizes it.
  const words = hsBlockedWords ? hsBlockedWords.value.trim().slice(0, 256) : "";
  return { chat_mode: mode, blocked_words: words };
}

if (hsChatSaveBtn) {
  hsChatSaveBtn.addEventListener("click", async () => {
    const body = hsChatBody();
    const ok = await hsPublish(body, typeof t === "function" ? t("publishChatOk") : "Room chat settings published.");
    if (ok) hsSaveState({ chatMode: body.chat_mode, blockedWords: body.blocked_words });
  });
}

/* ------------------------------------------------------------ OBS overlay */

const hsCopyOverlayBtn = document.getElementById("hs-copy-overlay-btn");
const hsCopyPreviewBtn = document.getElementById("hs-copy-preview-btn");

if (hsCopyOverlayBtn) {
  hsCopyOverlayBtn.addEventListener("click", () => {
    if (!app.room) { hsStatus("Join a room first.", true); return; }
    const url = buildOverlayUrl(app.room, app.relayOrigin) + "&obs=1";
    copyWithFeedback(hsCopyOverlayBtn, "📋 Copy OBS Overlay URL", url, "Copy failed");
  });
}

if (hsCopyPreviewBtn) {
  hsCopyPreviewBtn.addEventListener("click", () => {
    if (!app.room) { hsStatus("Join a room first.", true); return; }
    const url = buildOverlayUrl(app.room, app.relayOrigin) + "&preview=1";
    copyWithFeedback(hsCopyPreviewBtn, "👁 Copy Preview URL", url, "Copy failed");
  });
}

/* ------------------------------------------------------- restore last state */

(function hsRestore() {
  const saved = hsLoadState();
  if (hsStreamYoutube && typeof saved.streamYoutube === "string") hsStreamYoutube.value = saved.streamYoutube;
  if (hsStreamTwitch && typeof saved.streamTwitch === "string") hsStreamTwitch.value = saved.streamTwitch;
  if (hsStreamKick && typeof saved.streamKick === "string") hsStreamKick.value = saved.streamKick;
  if (hsRoomTitle && typeof saved.roomTitle === "string") hsRoomTitle.value = saved.roomTitle;
  if (hsListed && typeof saved.listed === "boolean") hsListed.checked = saved.listed;
  if (hsDirectoryTag && typeof saved.tag === "string") hsDirectoryTag.value = saved.tag;
  if (hsQueuePolicy && typeof saved.queuePolicy === "string") hsQueuePolicy.value = saved.queuePolicy;
  if (hsDuckToggle && typeof saved.ducking === "boolean") hsDuckToggle.checked = saved.ducking;
  if (hsChatMode && typeof saved.chatMode === "string") hsChatMode.value = saved.chatMode;
  if (hsBlockedWords && typeof saved.blockedWords === "string") hsBlockedWords.value = saved.blockedWords;
})();
