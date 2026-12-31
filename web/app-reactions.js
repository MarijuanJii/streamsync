/* StreamSync — app-reactions.js (Modularization Pass 4)
 * Extracted verbatim from app.js: reaction bar + meme drawer wiring, the
 * extension auto-handoff cluster (toggle, sign-in tip IIFE, silence/resume,
 * embed-block watchdog) and the 500ms progress ticker. Loaded after
 * app-core.js; load-time wiring uses bindings from app-core.js or earlier
 * modules (the ticker callback only runs after every script has loaded).
 */
"use strict";

/* ------------------------------------------------------------ reactions */

let lastReactionSentAt = 0;

/** Send a reaction over the room WS. Local cooldown mirrors the relay's. */
function sendReaction(emoji) {
  if (!ALLOWED_REACTIONS.includes(emoji)) return;
  const now = Date.now();
  if (now - lastReactionSentAt < REACTION_MIN_INTERVAL_MS) return; // local cooldown
  lastReactionSentAt = now;
  // v2.3.2: emit on the BroadcastChannel for every reaction-button click, even
  // while the relay WS is down — overlay-reactions.js floats it in OBS previews.
  broadcastReactionLocally(emoji);
  if (!app.ws || app.ws.readyState !== WebSocket.OPEN) return;
  const msg = { type: "react", emoji };
  const nick = el.suggestNick.value.trim().slice(0, 32);
  if (nick) msg.sender = nick;
  try {
    app.ws.send(JSON.stringify(msg));
  } catch { /* socket closing; ignore */ }
}

/* v2.3.2: mirror every reaction to a same-origin BroadcastChannel so an OBS
 * overlay open in this browser keeps floating emojis even while its relay WS
 * is down (overlay-reactions.js picks them up; plain channel name — any
 * StreamSync tab feeds every overlay instance). */
function broadcastReactionLocally(emoji) {
  if (!app.room || typeof BroadcastChannel === "undefined") return;
  try {
    const ch = new BroadcastChannel("streamsync-reactions");
    ch.postMessage({ type: "reaction", emoji, at: Date.now() });
    ch.close();
  } catch { /* channel unavailable; the relay WS path still covers it */ }
}

/** Spawn a floating emoji over the player when a reaction arrives. */
function handleReaction(msg) {
  const emoji = typeof msg.emoji === "string" ? msg.emoji : "";
  if (!ALLOWED_REACTIONS.includes(emoji)) return;
  broadcastReactionLocally(emoji); // v2.3: same-origin fallback for the overlay
  if (isUserMuted(msg && msg.sender)) return; // v2.0: locally muted sender
  spawnFloatingEmoji(emoji);
}

function spawnFloatingEmoji(emoji) {
  const overlay = el.reactionOverlay;
  if (!overlay) return;
  // Cap concurrent floaters so bursts don't pile up DOM nodes.
  while (overlay.childElementCount >= 24) overlay.removeChild(overlay.firstElementChild);

  const span = document.createElement("span");
  span.className = "floating-emoji";
  span.textContent = emoji;
  // Random horizontal offset + drift so repeated reactions don't overlap.
  span.style.left = (8 + Math.random() * 76) + "%";
  span.style.setProperty("--drift", ((Math.random() - 0.5) * 120).toFixed(0) + "px");
  overlay.appendChild(span);
  span.addEventListener("animationend", () => span.remove());
}

el.reactionBar.querySelectorAll(".reaction-btn").forEach((btn) => {
  btn.addEventListener("click", () => sendReaction(btn.dataset.emoji));
});

// v2.1: the + toggle reveals the meme drawer (7 memes; spicy buttons stay
// hidden unless the host enabled allow_spicy_emotes).
el.memeToggle.addEventListener("click", () => {
  const open = el.memeDrawer.hidden;
  el.memeDrawer.hidden = !open;
  el.memeToggle.setAttribute("aria-expanded", String(open));
});

/** Show/hide the spicy-tier buttons based on the host's allow_spicy_emotes. */
function applySpicyEmoteGate(p) {
  const allowed = p && p.allow_spicy_emotes === true;
  for (const btn of el.reactionBar.querySelectorAll(".spicy-reaction")) {
    btn.hidden = !allowed;
  }
}

/* --------------------------------------------- extension auto-handoff (v2.4) */

const AUTO_EXT_HANDOFF_KEY = "streamsync:autoExtHandoff";
const autoHandoffDone = new Set(); // video ids already auto-handed-off this session

function autoHandoffEnabled() {
  // On by default: only an explicit uncheck ("0") turns it off.
  try { return localStorage.getItem(AUTO_EXT_HANDOFF_KEY) !== "0"; } catch { return true; }
}

// When the toggle is on, an embed-blocked track hands off to the extension
// automatically — once per videoId. The extension's content script watches for
// data-auto-handoff on #embed-warning and runs the same handoff a manual click
// would (Listener mode config + open the track in YouTube Music).
function maybeAutoHandoff() {
  const banner = el.embedWarning;
  const videoId = banner.dataset.videoId;
  if (!videoId || !autoHandoffEnabled()) return;
  if (autoHandoffDone.has(videoId)) return;
  autoHandoffDone.add(videoId);
  silenceWebPlayer(); // never double audio with the extension's YTM tab
  // v2.4: unique token per trigger (`videoId:timestamp`). content-web.js dedupes
  // on this exact attribute value, so a fresh timestamp guarantees its
  // MutationObserver sees a new change — and later blocked tracks in the same
  // session auto-handoff without a page refresh (the set is cleared when the
  // handoff ends, see resumeWebPlayer).
  banner.dataset.autoHandoff = `${videoId}:${Date.now()}`;
}

/* v2.4.1: a handoff's pause/mute is scoped to ONE blocked video. silenceWebPlayer()
 * records which track the hold belongs to; onTrackChange()/resumeWebPlayer() lift it
 * as soon as the host moves on — even when streamsync-handoff-ended never arrives
 * (extension closed its tab, handoff skipped, or no extension installed). Without
 * this, every later normal video would load muted and the room would look dead. */
let silencedVideoId = null; // null = no hold; "" = hold applied without a known track

function silenceWebPlayer() {
  if (!app.player || !app.ytReady) return;
  silencedVideoId = app.currentVideoId || ""; // remember the track this hold belongs to
  try { app.player.pauseVideo(); } catch { /* player busy */ }
  try { app.player.mute(); } catch { /* ignore */ }
}

/** Lift a handoff hold: restore the user's own mute preference. Playback is left
 * to the caller — onTrackChange() loads the new track per host state, and
 * resumeWebPlayer() resumes when the host is live. */
function releaseHandoffHold() {
  silencedVideoId = null;
  if (!app.player || !app.ytReady) return;
  try {
    if (app.muted) {
      app.player.mute();
    } else {
      app.player.unMute();
    }
  } catch { /* player busy */ }
}

// Manual handoffs are triggered by the button the extension injects into this
// page — pause/mute here too so audio never doubles.
document.addEventListener("click", (e) => {
  const t = e.target;
  if (t && t.id === "streamsync-handoff-btn") silenceWebPlayer();
}, true);

/* v2.4: end-of-handoff resume — the extension closed the music tab it opened
 * for a handoff (the blocked track finished) and content-web.js forwarded
 * streamsync:handoffEnded as this DOM event. Reverse silenceWebPlayer():
 * restore the user's own mute preference and resume when the host plays on. */
window.addEventListener("streamsync-handoff-ended", () => { resumeWebPlayer(); });

function resumeWebPlayer() {
  // v2.4: the handoff ended — allow every subsequent blocked track to
  // auto-handoff too in this session: clear the per-video dedupe set and the
  // banner's stamp (content-web.js resets its own token tracking when it
  // receives streamsync:handoffEnded, so the next fresh token fires again
  // without a page refresh). Runs even if the player isn't ready yet.
  autoHandoffDone.clear();
  el.embedWarning.removeAttribute("data-auto-handoff");
  releaseHandoffHold(); // v2.4.1: lift the recorded pause/mute hold too
  if (!app.player || !app.ytReady) return;
  const p = app.lastPacket;
  if (p && p.is_playing !== false && p.status === "live") {
    try { app.player.playVideo(); } catch { /* player busy */ }
  }
}

/* v2.4: embed-block watchdog. handleYouTubeError(101/150) normally stamps the
 * banner and triggers the auto-handoff, but after a first error the YT IFrame
 * sometimes never re-fires onError for later blocked videos — leaving the room
 * with no audio and no handoff (especially once the extension closed its music
 * tab when the previous blocked track finished). If a track we were told to
 * play hasn't reached PLAYING/BUFFERING after a grace period while the host
 * still wants playback, treat it as blocked: run the exact same stamp +
 * auto-handoff path onError would. */
let blockWatchdogTimer = null;

function scheduleBlockWatchdog(videoId) {
  return;
  if (blockWatchdogTimer) clearTimeout(blockWatchdogTimer);
  blockWatchdogTimer = setTimeout(() => {
    blockWatchdogTimer = null;
    if (!app.player || !app.ytReady) return;
    if (app.currentVideoId !== videoId) return; // track moved on
    const p = app.lastPacket;
    if (!p || p.status !== "live" || p.is_playing === false) return; // host not playing — nothing to rescue
    if (el.embedWarning.dataset.videoId === videoId) return; // onError already stamped this track
    let st = -1;
    try { st = app.player.getPlayerState ? app.player.getPlayerState() : -1; } catch { /* ignore */ }
    const YT_PLAYING = window.YT?.PlayerState?.PLAYING ?? 1;
    const YT_BUFFERING = window.YT?.PlayerState?.BUFFERING ?? 3;
    if (st === YT_PLAYING || st === YT_BUFFERING) return; // loading/playing fine — just slow to report
    handleYouTubeError(101); // same path a real embed-block takes: stamp + maybeAutoHandoff
  }, 8000);
}

function clearBlockWatchdog() {
  if (blockWatchdogTimer) { clearTimeout(blockWatchdogTimer); blockWatchdogTimer = null; }
}

/* ------------------------------------- auto-handoff toggle + sign-in tip (v2.4) */

(function initHandoffPrefs() {
  if (el.autoExtHandoff) {
    el.autoExtHandoff.checked = autoHandoffEnabled(); // default true unless explicitly unchecked ("0")
    el.autoExtHandoff.addEventListener("change", () => {
      try { localStorage.setItem(AUTO_EXT_HANDOFF_KEY, el.autoExtHandoff.checked ? "1" : "0"); } catch { /* private mode */ }
    });
  }
  if (el.ytSigninNotice) {
    let acked = false;
    try { acked = localStorage.getItem("streamsync:ytNoticeAck") === "1"; } catch { /* private mode */ }
    if (!acked) el.ytSigninNotice.hidden = false;
    if (el.ytSigninDismiss) {
      el.ytSigninDismiss.addEventListener("click", () => {
        el.ytSigninNotice.hidden = true;
        try { localStorage.setItem("streamsync:ytNoticeAck", "1"); } catch { /* private mode */ }
      });
    }
  }
})();

/* -------------------------------------------------- progress ticker */

setInterval(() => {
  const p = app.lastPacket;
  if (!p || !app.room) return;
  let pos = targetPosFor(p);
  if (pos === null && app.player && app.ytReady) {
    try { pos = app.player.getCurrentTime(); } catch { pos = null; }
  }
  if (pos === null) return;
  const dur = typeof p.duration_s === "number" && p.duration_s > 0 ? p.duration_s : null;
  el.tsCurrent.textContent = fmtTime(pos);
  el.tsDuration.textContent = dur ? fmtTime(dur) : "--:--";
  el.progressFill.style.width = dur ? Math.min(100, (pos / dur) * 100) + "%" : "0%";
  updateLyricHighlight(pos); // v2.0: keep the lyrics line in sync

  // Periodic drift check while the track is playing.
  if (app.player && app.ytReady) syncToPacket(p, app.snapRequested);
  app.snapRequested = false;
}, 500);
