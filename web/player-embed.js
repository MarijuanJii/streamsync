/* StreamSync — player-embed.js (Modularization Pass 3)
 * Extracted verbatim from app.js: live-stream embed (Twitch/Kick/YouTube),
 * YouTube IFrame API + player creation, MediaSession metadata, and the
 * opt-in host-volume follow ramp. Loaded before app.js; every reference to an
 * app.js global happens inside a function invoked at runtime.
 */
"use strict";

/* --------------------------------------------- live stream embed (v1.6) */

const STREAM_HOSTS = new Set(["twitch.tv","www.twitch.tv","m.twitch.tv","youtube.com","www.youtube.com","m.youtube.com","youtu.be","kick.com","www.kick.com","m.kick.com"]);

/** v1.8: canonical "watch on <platform>" URL for the currently embedded stream. */
function jumpUrlFor(parsed) {
  if (!parsed) return null;
  if (parsed.kind === "twitch") return "https://twitch.tv/" + encodeURIComponent(parsed.value) + (isIosDevice() ? "?muted=true" : "");
  if (parsed.kind === "youtube") return "https://www.youtube.com/watch?v=" + encodeURIComponent(parsed.value);
  if (parsed.kind === "kick") return "https://kick.com/" + encodeURIComponent(parsed.value);
  return null;
}

/** v2.3.1: single dynamic watch button — label follows the active stream's platform. */
function updateJumpButtons() {
  const url = jumpUrlFor(app.streamParsed);
  const kind = app.streamParsed ? app.streamParsed.kind : null;
  const labels = { twitch: "Watch on Twitch ↗", youtube: "Watch on YouTube ↗", kick: "Watch on Kick ↗" };
  if (url && labels[kind]) {
    el.watchActiveBtn.textContent = labels[kind];
    el.watchActiveBtn.href = url;
    el.watchActiveBtn.hidden = false;
  } else {
    el.watchActiveBtn.textContent = "Watch ↗";
    el.watchActiveBtn.href = "#";
    el.watchActiveBtn.hidden = true;
  }
  // v1.9: Twitch-specific off-screen pause tip (only for Twitch embeds).
  el.streamTwitchTip.hidden = kind !== "twitch";
}

/** Parse a supported https stream URL into { kind, value } or null. */
function parseStreamUrl(raw) {
  let u;
  try {
    const rawStr = String(raw || "").trim(); const extracted = (rawStr.match(/https:\/\/[^\s<>"'`]+/i) || [rawStr])[0]; u = new URL(extracted);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !STREAM_HOSTS.has(u.hostname.toLowerCase())) return null;
  const segs = u.pathname.split("/").filter(Boolean);

  if (u.hostname.endsWith("twitch.tv")) {
    const ch = segs[0] && /^[A-Za-z0-9_]{2,25}$/.test(segs[0]) ? segs[0] : null;
    return ch ? { kind: "twitch", value: ch } : null;
  }

  if (u.hostname === "youtu.be") {
    const id = segs[0] && VIDEO_ID_RE.test(segs[0]) ? segs[0] : null;
    return id ? { kind: "youtube", value: id } : null;
  }
  if (u.hostname.endsWith("youtube.com")) {
    let id = null;
    if (segs[0] === "watch") id = u.searchParams.get("v");
    else if (segs[0] === "live") id = segs[1];
    id = id && VIDEO_ID_RE.test(id) ? id : null;
    return id ? { kind: "youtube", value: id } : null;
  }

  // kick.com/<channel>
  const ch = segs[0] && /^[A-Za-z0-9_-]{2,30}$/.test(segs[0]) ? segs[0] : null;
  return ch ? { kind: "kick", value: ch } : null;
}

function setStreamBodyVisible(visible) {
  el.streamBody.hidden = !visible;
  el.btnStreamCollapse.setAttribute("aria-expanded", visible ? "true" : "false");
  el.btnStreamCollapse.textContent = visible ? "Hide" : "Show";
}

function isIosDevice() {
  return /iPhone|iPad|iPod/i.test(navigator.userAgent || "") || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/** Show the embed card and load a stream URL. Returns true on success. */
function loadStream(raw, override) {
  if (roomStreamLocked()) return showStreamLockPrompt(); // v2.4: offline-room lock
  const parsed = parseStreamUrl(raw);
  if (!parsed) {
    el.streamMsg.textContent =
      "Unsupported or invalid URL — use an https:// link from Twitch, YouTube Live, or Kick.";
    return false;
  }
  app.streamParsed = parsed;
  app.streamOverride = override === true;

  const parent = encodeURIComponent(location.hostname);
  let videoSrc;
  el.streamChatRow.hidden = true;
  el.chkStreamChat.checked = false;
  setStreamChatVisible(false);
  el.streamKickChat.hidden = true;

  if (parsed.kind === "twitch") {
    videoSrc = "https://player.twitch.tv/?channel=" + encodeURIComponent(parsed.value) + "&parent=" + parent + (isIosDevice() ? "&muted=true" : "");
    el.streamChatRow.hidden = false; // Twitch + YouTube get the chat toggle
  } else if (parsed.kind === "youtube") {
    videoSrc = "https://www.youtube-nocookie.com/embed/" + parsed.value + "?autoplay=1&playsinline=1" + (isIosDevice() ? "&mute=1" : "");
    el.streamChatRow.hidden = false;
  } else {
    videoSrc = "https://player.kick.com/" + encodeURIComponent(parsed.value);
    // Kick has no embeddable chat: one-tap popout link instead.
    el.streamKickChat.href = "https://kick.com/popout/" + encodeURIComponent(parsed.value) + "/chat";
    el.streamKickChat.hidden = false;
  }

  el.streamVideo.src = videoSrc;
  el.streamEmbedWrap.hidden = false;
  el.streamUrlInput.value = String(raw || "").trim();
  el.streamMsg.textContent = "";
  el.streamCard.hidden = false;
  setStreamBodyVisible(true);
  updateJumpButtons();
  maybeShowMobileBanner();
  return true;
}

/** Toggle the Twitch/YouTube chat iframe. */
function setStreamChatVisible(visible) {
  const parsed = app.streamParsed;
  if (!parsed || (parsed.kind !== "twitch" && parsed.kind !== "youtube")) return;
  if (visible) {
    const parent = encodeURIComponent(location.hostname);
    el.streamChat.src = parsed.kind === "twitch"
      ? "https://www.twitch.tv/embed/" + encodeURIComponent(parsed.value) + "/chat?parent=" + parent + "&darkpopout"
      : "https://www.youtube.com/live_chat?v=" + parsed.value + "&embed_domain=" + parent;
    el.streamChatWrap.hidden = false;
  } else {
    el.streamChat.src = "about:blank"; // unload so chat audio stops
    el.streamChatWrap.hidden = true;
  }
}

/** Mobile dual-audio guidance, shown when a stream embed is loaded. */
function maybeShowMobileBanner() {
  const ua = navigator.userAgent || "";
  let msg = null;
  if (isIosDevice()) {
    msg = "iPhone/iPad browsers play one audio stream at a time — video started muted so your synced music keeps playing. To hear both, join the host's Discord voice channel on your phone, or play the stream audio on a PC/TV while listening to music here.";
  } else if (/Android/i.test(ua) && !/Firefox/i.test(ua)) {
    msg = "Chrome on Android only plays one audio source at a time — open this page in Firefox for simultaneous stream + music audio, or mute the stream video.";
  }
  el.streamMobileBanner.hidden = !msg;
  if (msg) (el.streamMobileText || el.streamMobileBanner).textContent = msg;
}

/** Clear the embed card back to its pristine state. */
function resetStreamUI() {
  app.streamParsed = null;
  app.appliedStreamUrl = null;
  app.streamOverride = false;
  el.streamCard.hidden = true;
  document.body.classList.remove("theater-mode");
  if (el.btnStreamTheater) { el.btnStreamTheater.classList.remove("active"); el.btnStreamTheater.setAttribute("aria-pressed", "false"); }
  updateJumpButtons();
  el.streamVideo.src = "about:blank";
  el.streamChat.src = "about:blank";
  el.streamEmbedWrap.hidden = true;
  el.streamChatWrap.hidden = true;
  el.streamChatRow.hidden = true;
  el.chkStreamChat.checked = false;
  el.streamKickChat.hidden = true;
  el.streamMobileBanner.hidden = true;
  el.streamUrlInput.value = "";
  el.streamMsg.textContent = "";
}

/* ------------------------------------------------- MediaSession metadata */

function updateMediaSession(p, title, artist) {
  if (!("mediaSession" in navigator)) return;
  try {
    if (p && p.video_id) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: title || "StreamSync",
        artist: artist || "",
        album: app.room ? "Room: " + app.room : "StreamSync",
        artwork: [
          { src: "https://i.ytimg.com/vi/" + p.video_id + "/mqdefault.jpg", sizes: "320x180", type: "image/jpeg" },
        ],
      });
    }
  } catch { /* MediaMetadata unsupported */ }
}

/* ------------------------------------------------------ YouTube IFrame */

function loadYouTubeApi() {
  return new Promise((resolve, reject) => {
    if (window.YT && window.YT.Player) { resolve(); return; }
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prev === "function") prev();
      resolve();
    };
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    tag.onerror = () => reject(new Error("Failed to load YouTube IFrame API"));
    document.head.appendChild(tag);
  });
}

function createPlayer() {
  return new Promise((resolve, reject) => {
    let settled = false;
    const player = new YT.Player("yt-player", {
      width: "100%",
      height: "100%",
      playerVars: {
        autoplay: 0,
        controls: 0,
        disablekb: 1,
        fs: 0,
        modestbranding: 1,
        playsinline: 1,
        rel: 0,
        origin: location.origin,
      },
      events: {
        onReady: () => {
          if (settled) return;
          settled = true;
          app.player = player;
          app.ytReady = true;
          resolve(player);
        },
        onError: (e) => handleYouTubeError(e && e.data),
        onStateChange: (e) => {
          // v2.2.2: seekTo(t, true) auto-resumes a paused player in the YT IFrame
          // API; while the host is paused, re-pause that late resume so the 500ms
          // drift sync can't ping-pong play/pause with us.
          const pk = app.lastPacket;
          const hostPaused = !!pk && (pk.is_playing === false || pk.status !== "live");
          if (hostPaused && e && e.data === (window.YT?.PlayerState?.PLAYING ?? 1) && app.player) {
            try { app.player.pauseVideo(); } catch { /* player busy */ }
          } else if (!hostPaused && e && e.data === (window.YT?.PlayerState?.PLAYING ?? 1) && pk) {
            syncToPacket(pk, false);
          }
          updateAudioPill(); // v1.9: keep the audio pill fresh
        },
      },
    });
    // Safety net in case onReady never fires.
    setTimeout(() => { if (!settled) { settled = true; reject(new Error("YT player init timeout")); } }, 15000);
  });
}

function handleYouTubeError(code) {
  // 101 / 150: embedding disabled by the uploader. Mark the banner with the
  // blocked video id so the StreamSync extension (content-web.js) can offer a
  // "Continue in Extension" handoff button for this exact track. v2.4 also
  // stamps room + relay so the extension can configure Listener mode itself.
  if (code === 101 || code === 150) {
    if (app.currentVideoId) {
      el.embedWarning.dataset.videoId = app.currentVideoId;
      if (app.room) el.embedWarning.dataset.room = app.room;
      if (app.relayOrigin) el.embedWarning.dataset.relay = app.relayOrigin;
    }
    el.embedWarning.hidden = false;
    maybeAutoHandoff(); // v2.4: automatic handoff (on by default), once per videoId
    return;
  }
  const names = {
    2: "Invalid video ID in request.",
    5: "HTML5 player error.",
    100: "Video not found or private.",
  };
  el.driftStatus.textContent = "YouTube error " + code + (names[code] ? ": " + names[code] : ".");
}

/* ------------------------------------------------- host volume follow */

// v1.5: opt-in "Follow Host Volume" — scales playback under a personal
// ceiling whenever the relay reports host_volume, ramped over ~300ms.

function clamp01(v) {
  return Math.min(1, Math.max(0, v));
}

/** Effective target volume (0..1) for the latest packet + local prefs. */
function followTargetVolume(p) {
  const ceiling = clamp01(app.maxVolumePct / 100);
  if (!app.followHostVolume) return ceiling;
  const hv = p && typeof p.host_volume === "number" && Number.isFinite(p.host_volume)
    ? clamp01(p.host_volume)
    : 1;
  return clamp01(ceiling * hv);
}

/** Smoothly ramps app.player volume toward `target` (0..1) over ~300ms. */
function rampPlayerVolume(target) {
  if (app.volumeRampTimer) {
    clearInterval(app.volumeRampTimer);
    app.volumeRampTimer = null;
  }
  if (!app.player || !app.ytReady) return;
  let current;
  try { current = app.player.getVolume() / 100; } catch { current = target; }
  if (!Number.isFinite(current)) current = target;
  const clamped = clamp01(target);
  const delta = clamped - current;
  if (Math.abs(delta) < 0.005) {
    try { app.player.setVolume(Math.round(clamped * 100)); } catch { /* ignore */ }
    return;
  }
  const steps = 6; // ~300ms at 50ms intervals
  let step = 0;
  app.volumeRampTimer = setInterval(() => {
    if (!app.player || !app.ytReady) {
      clearInterval(app.volumeRampTimer);
      app.volumeRampTimer = null;
      return;
    }
    step += 1;
    const t = Math.min(1, step / steps);
    try {
      app.player.setVolume(Math.round(clamp01(current + delta * t) * 100));
    } catch { /* ignore */ }
    if (t >= 1 && app.volumeRampTimer) {
      clearInterval(app.volumeRampTimer);
      app.volumeRampTimer = null;
    }
  }, 50);
}

/** Applies host-volume following for the latest packet (no-op until ready). */
function applyHostVolume(p) {
  if (!app.player || !app.ytReady) return; // re-applied after unlock
  const target = followTargetVolume(p);
  if (app.lastFollowTarget !== null && Math.abs(app.lastFollowTarget - target) < 0.005) return;
  app.lastFollowTarget = target;
  rampPlayerVolume(target);
}

function stopVolumeRamp() {
  if (app.volumeRampTimer) {
    clearInterval(app.volumeRampTimer);
    app.volumeRampTimer = null;
  }
  app.lastFollowTarget = null;
}
