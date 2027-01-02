/* StreamSync — sync-engine.js (Modularization Pass 3)
 * Extracted verbatim from app.js: WS clock sync + session transport, the HTTP
 * poll fallback, and three-tier drift correction. Loaded before app.js; every
 * reference to an app.js global happens inside a function invoked at runtime.
 */
"use strict";

const POLL_INTERVAL_MS = 3000;          // relay-side POLL_INTERVAL_MS
const PING_INTERVAL_MS = 20000;         // RTT clock-sync cadence
const WS_RECONNECT_MIN_MS = 1000;
const WS_RECONNECT_MAX_MS = 30000;

// Drift-correction tiers (seconds of |drift|).
const DRIFT_IGNORE_S = 1.5;             // below: ignore / restore normal rate
const DRIFT_SEEK_S = 4.0;               // above: hard seek to host position

/* ------------------------------------------------------ clock sync (WS) */

function sendPing() {
  if (!app.ws || app.ws.readyState !== WebSocket.OPEN) return;
  const t0 = Date.now();
  try {
    app.ws.send(JSON.stringify({ type: "ping", t0 }));
  } catch { /* socket closing; ignore */ }
}

function handlePong(msg) {
  // msg.t0 echoes our sent timestamp (or null); server_stamp is server ms.
  const t0 = typeof msg.t0 === "number" ? msg.t0 : Date.now();
  const serverStamp = typeof msg.server_stamp === "number" ? msg.server_stamp : Date.now();
  const rtt = Date.now() - t0;
  // clock_offset = server_time - (t_send + rtt/2)  (matches bridge/src/index.ts)
  app.clockOffsetMs = serverStamp - (t0 + rtt / 2);
}

function serverNow() {
  return Date.now() + app.clockOffsetMs;
}

/* ----------------------------------------------------------- WS session */

function connectWs() {
  if (!app.room) return;
  teardownWs();

  let ws;
  try {
    ws = new WebSocket(roomWsUrl(app.relayOrigin, app.room));
  } catch (err) {
    setConn("error", "WS URL invalid");
    scheduleReconnect();
    return;
  }
  app.ws = ws;

  ws.addEventListener("open", () => {
    if (app.ws !== ws) return;
    app.wsConnected = true;
    app.wsRetries = 0;
    setConn("live", "Live · WebSocket");
    stopPolling(); // WS is authoritative; drop the HTTP fallback loop
    sendPing();
    app.pingTimer = setInterval(sendPing, PING_INTERVAL_MS);
  });

  ws.addEventListener("message", (event) => {
    if (app.ws !== ws) return;
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return; // relay may send plain text "pong"
    }
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "pong") {
      handlePong(msg);
      return;
    }
    if (msg.type === "reaction") {
      handleReaction(msg);
      return;
    }
    if (msg.type === "chat_msg") {
      handleChatMsg(msg); // v2.4.0 ephemeral room chat (app-chat.js)
      return;
    }
    if (msg.type === "chat_history") {
      handleChatHistory(msg); // v2.4.3: ring backfill on join (app-chat.js)
      return;
    }
    if (msg.type === "state" || typeof msg.video_id === "string") {
      applyStatePacket(msg);
    }
  });

  ws.addEventListener("close", () => {
    if (app.ws !== ws) return;
    app.wsConnected = false;
    app.ws = null;
    clearInterval(app.pingTimer);
    app.pingTimer = null;
    if (app.room) {
      setConn("connecting", "Reconnecting…");
      startPolling(); // keep the UI fresh while WS is down
      scheduleReconnect();
    }
  });

  ws.addEventListener("error", () => { /* close event follows */ });
}

function teardownWs() {
  clearInterval(app.pingTimer);
  app.pingTimer = null;
  const ws = app.ws;
  app.ws = null;
  app.wsConnected = false;
  if (ws) {
    ws.onclose = ws.onerror = ws.onmessage = ws.onopen = null;
    try { ws.close(); } catch { /* already gone */ }
  }
}

function scheduleReconnect() {
  const delay = Math.min(WS_RECONNECT_MAX_MS, WS_RECONNECT_MIN_MS * 2 ** app.wsRetries);
  app.wsRetries += 1;
  setTimeout(() => { if (app.room) connectWs(); }, delay);
}

/* -------------------------------------------------- HTTP poll fallback */

async function fetchStateJson() {
  const url = stateJsonUrl(app.relayOrigin, app.room) + "?t=" + Date.now(); // bust max-age=2 cache
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    if (app.relayOrigin === DEFAULT_RELAY_ORIGIN && isDailyQuotaExceeded429(res.status, bodyText)) {
      showQuotaWarning();
    }
    throw new Error("state.json HTTP " + res.status);
  }
  return res.json();
}

async function pollOnce() {
  const room = app.room; // v2.0 audit fix: drop results if the room changed mid-request
  if (!room) return;
  try {
    const packet = await fetchStateJson();
    if (app.room !== room) return; // left/rejoined while this poll was in flight
    applyStatePacket(packet);
    hideQuotaWarning(); // relay answered again — the daily limit is not blocking us
    setConn(app.wsConnected ? "live" : "poll", app.wsConnected ? "Live · WebSocket" : "Polling");
    // Keep listener count fresh via the ping endpoint (returns { ok, listeners }).
    try {
      const res = await fetch(app.relayOrigin + "/rooms/" + encodeURIComponent(app.room) + "/ping", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (res.ok) {
        const j = await res.json();
        if (j && typeof j.listeners === "number") updateListenerBadge(j.listeners);
      } else if (app.relayOrigin === DEFAULT_RELAY_ORIGIN) {
        const bodyText = await res.text().catch(() => "");
        if (isDailyQuotaExceeded429(res.status, bodyText)) showQuotaWarning();
      }
    } catch { /* non-fatal */ }
  } catch (err) {
    if (app.room !== room) return; // left the room — don't flag errors on the lobby view
    setConn("error", "Cannot reach relay");
  }
}

function startPolling() {
  stopPolling();
  pollOnce();
  app.pollTimer = setInterval(pollOnce, POLL_INTERVAL_MS);
}

function stopPolling() {
  clearInterval(app.pollTimer);
  app.pollTimer = null;
}

/** Estimated host position right now (seconds). */
function targetPosFor(p) {
  if (!p || typeof p.pos !== "number" || !Number.isFinite(p.pos)) return null;
  if (p.is_playing === false || p.status !== "live") return Math.max(0, p.pos);
  const elapsed = (serverNow() - p.server_stamp) / 1000;
  // A missing/non-finite server_stamp or clock offset must never poison the
  // target with NaN: every drift comparison in syncToPacket would then be
  // false and sync would silently stop (pause/resume keep working because
  // they run before any drift math). Fall back to the raw packet position —
  // at worst the drift estimate includes the packet's age (<= ~2.5s), which
  // still lets large host seeks trigger the hard-seek tier.
  if (!Number.isFinite(elapsed)) return Math.max(0, p.pos);
  return Math.max(0, p.pos + elapsed);
}

/**
 * Three-tier drift correction:
 *   |drift| < 1.5s            -> ignore
 *   1.5s <= |drift| <= 4.0s   -> 0.95x / 1.05x rate nudge until <= 0.35s
 *   |drift| > 4.0s            -> hard seek
 */
function syncToPacket(p, forceSeek) {
  if (!app.player || !app.ytReady || !p) return;
  const target = targetPosFor(p);
  if (target === null) return;

  const shouldPlay = p.is_playing !== false && p.status === "live";
  if (!shouldPlay) {
    // Host paused: pause once and stay paused. Never call seekTo() or playVideo()
    // automatically while paused (seekTo auto-resumes YT IFrame playback).
    try {
      if (app.player.getPlaybackRate && app.player.getPlaybackRate() !== 1) app.player.setPlaybackRate(1);
      const st = app.player.getPlayerState ? app.player.getPlayerState() : -1;
      const YT_PAUSED = window.YT?.PlayerState?.PAUSED ?? 2;
      const YT_CUED = window.YT?.PlayerState?.CUED ?? 5;
      if (st !== YT_PAUSED && st !== YT_CUED) {
        try { app.player.pauseVideo(); } catch { /* ignore */ }
      }
      if (forceSeek) {
        app.lastSeekAt = Date.now();
        app.player.seekTo(target, false);
        try { app.player.pauseVideo(); } catch { /* ignore */ }
      }
    } catch {}
    el.driftStatus.textContent = p.status === "ad_break" ? "Host on ad break" : (p.status === "paused" ? "Host paused" : "");
    return;
  }
  const st = app.player.getPlayerState ? app.player.getPlayerState() : -1;
  const YT_PLAYING = window.YT?.PlayerState?.PLAYING ?? 1;
  const YT_BUFFERING = window.YT?.PlayerState?.BUFFERING ?? 3;
  if (st !== YT_PLAYING && st !== YT_BUFFERING && st !== -1) {
    try { app.player.playVideo(); } catch {}
  }
  // No early return while BUFFERING: the IFrame API can report a stale
  // BUFFERING state (after seeks, ad breaks or background-tab throttling)
  // even while the player is actually running. Returning here froze every
  // non-forced sync — host seeks and drift correction never applied while
  // pause/resume (which run above / pass forceSeek) kept working. The drift
  // math below is safe during buffering, and the 3.5s lastSeekAt throttle
  // already paces any re-seek.

  let current;
  try { current = app.player.getCurrentTime(); } catch { return; }
  if (!Number.isFinite(current)) return;

  const drift = current - target; // + means we're ahead of the host
  const abs = Math.abs(drift);

  el.driftStatus.textContent = abs < DRIFT_IGNORE_S && !forceSeek
    ? "In sync (" + (drift >= 0 ? "+" : "") + drift.toFixed(2) + "s)"
    : "";

  const now = Date.now();
  if (forceSeek || (abs > DRIFT_SEEK_S && now - (app.lastSeekAt || 0) > 3500)) {
    app.lastSeekAt = now;
    try { app.player.seekTo(target, true); } catch { /* ignore */ }
    el.driftStatus.textContent = "Resynced to host (" + (drift >= 0 ? "+" : "") + drift.toFixed(2) + "s)";
    return;
  }

  if (abs >= DRIFT_IGNORE_S) {
    // Nudge playback rate: ahead -> slow down (0.95x), behind -> speed up (1.05x).
    const rate = drift > 0 ? 0.95 : 1.05;
    try { app.player.setPlaybackRate(rate); } catch { /* ignore */ }
    el.driftStatus.textContent = "Adjusting (" + (drift >= 0 ? "+" : "") + drift.toFixed(2) + "s)…";
  } else {
    // Back within the ignore band: restore normal rate if we nudged it.
    try {
      if (app.player.getPlaybackRate && app.player.getPlaybackRate() !== 1) app.player.setPlaybackRate(1);
    } catch { /* ignore */ }
  }
}
