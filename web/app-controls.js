/* StreamSync — app-controls.js (Modularization Pass 4)
 * Extracted verbatim from app.js: suggestions (+ suggest/queue form wiring),
 * enterRoom/leaveRoom/showJoinError and the join/leave listeners. Loaded
 * after app-core.js; load-time wiring uses bindings defined in app-core.js
 * or earlier modules (handler bodies run at event time).
 */
"use strict";

/* ------------------------------------------ v2.3 multi-stream switcher */

const STREAM_PILL_PLATFORMS = ["youtube", "twitch", "kick"];
const STREAM_PILL_LABELS = { youtube: "YouTube", twitch: "Twitch", kick: "Kick" };

/**
 * Render the host-published per-platform stream switcher (v2.3). Pills are
 * built with createElement/textContent only (no innerHTML); clicking one
 * loads that platform's stream as a listener override, and the active pill
 * tracks whichever stream is currently embedded. An empty or missing
 * `p.streams` hides the row. Rebuilds only when the set or the active
 * platform actually changes (signature-guarded, like appliedStreamUrl).
 */
function applyStreamPills(p) {
  const streams = p && p.streams && typeof p.streams === "object" ? p.streams : null;
  const entries = [];
  if (streams) {
    for (const key of STREAM_PILL_PLATFORMS) {
      const url = streams[key];
      if (typeof url === "string" && url.trim().length > 0) entries.push({ platform: key, url: url.trim() });
    }
  }
  const activePlatform = app.streamParsed ? app.streamParsed.kind : null;
  const signature = JSON.stringify([entries, activePlatform]);
  if (signature === app.appliedStreamPills) return;
  app.appliedStreamPills = signature;

  const row = el.streamPills;
  while (row.firstChild) row.removeChild(row.firstChild);
  if (entries.length === 0) {
    row.hidden = true;
    return;
  }
  for (const entry of entries) {
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "stream-pill stream-pill-" + entry.platform;
    pill.setAttribute("aria-pressed", activePlatform === entry.platform ? "true" : "false");
    if (activePlatform === entry.platform) pill.classList.add("active");
    const dot = document.createElement("span");
    dot.className = "stream-pill-dot";
    dot.setAttribute("aria-hidden", "true");
    pill.appendChild(dot);
    pill.appendChild(document.createTextNode(STREAM_PILL_LABELS[entry.platform]));
    pill.title = "Switch to the host's " + STREAM_PILL_LABELS[entry.platform] + " stream";
    pill.addEventListener("click", () => {
      if (loadStream(entry.url, true)) applyStreamPills(app.lastPacket);
    });
    row.appendChild(pill);
  }
  row.hidden = false;
  el.streamCard.hidden = false; // switcher visible ⇒ card must be reachable
}

/* ---------------------------------------------------------- suggestions */

async function sendSuggestion(videoId) {
  if (!app.ws || app.ws.readyState !== WebSocket.OPEN) {
    throw new Error("Not connected — try again in a moment.");
  }
  app.ws.send(JSON.stringify({ type: "suggest", video_id: videoId, sender: el.suggestNick.value.trim() || undefined }));
}

el.suggestForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = el.suggestMsg;
  msg.className = "hint";
  const videoId = extractVideoId(el.suggestUrl.value);
  if (!videoId) {
    msg.classList.add("err");
    msg.textContent = "Enter a YouTube/YT Music URL or an 11-character video ID.";
    return;
  }
  try {
    await sendSuggestion(videoId);
    msg.classList.add("ok");
    msg.textContent = "Suggestion sent to the host!";
    el.suggestUrl.value = "";
  } catch (err) {
    msg.classList.add("err");
    msg.textContent = err.message || "Failed to send suggestion.";
  }
});

el.queueForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = el.queueMsg;
  msg.className = "hint";
  const videoId = extractVideoId(el.queueUrl.value);
  if (!videoId) {
    msg.classList.add("err");
    msg.textContent = "Enter a YouTube/YT Music URL or an 11-character video ID.";
    return;
  }
  try {
    if (!app.ws || app.ws.readyState !== WebSocket.OPEN) {
      throw new Error("Not connected — try again in a moment.");
    }
    let title, artist;
    try {
      const ac = new AbortController();
      const tid = setTimeout(() => ac.abort(), 1800);
      const oUrl = "https://www.youtube."+"com/oembed?format=json&url="+encodeURIComponent("https://www.youtube."+"com/watch?v="+videoId);
      const oRes = await fetch(oUrl, { signal: ac.signal });
      clearTimeout(tid);
      if (oRes.ok) {
        const oData = await oRes.json();
        if (oData && typeof oData.title === "string") title = oData.title.trim().slice(0, 140);
        if (oData && typeof oData.author_name === "string") artist = oData.author_name.replace(/\s*-\s*Topic$/i, "").trim().slice(0, 100);
      }
    } catch { /* fallback to videoId */ }
    app.ws.send(JSON.stringify({ type: "queue_add", video_id: videoId, title: title || undefined, artist: artist || undefined, sender: el.queueNick.value.trim() || undefined }));
    msg.classList.add("ok");
    msg.textContent = "Added to the queue!";
    el.queueUrl.value = "";
  } catch (err) {
    msg.classList.add("err");
    msg.textContent = err.message || "Failed to add to queue.";
  }
});

/* -------------------------------------------------------- join / leave */

/**
 * v2.3 clean room URLs: query params for history.replaceState while inside a
 * room. On a /r/<room> short path the room lives in the pathname, so ?room=
 * is removed instead of duplicated; legacy ?room= links keep working.
 */
function buildCurrentRoomUrl(href, room, relayOrigin) {
  const url = new URL(href);
  if (/^\/r\/[^/]+\/?$/.test(url.pathname)) {
    // v2.3 clean room URLs: the /r/<room> path carries the room — never duplicate ?room=.
    url.pathname = "/r/" + encodeURIComponent(room);
    url.searchParams.delete("room");
  } else {
    url.searchParams.set("room", room);
  }
  if (relayOrigin && relayOrigin !== DEFAULT_RELAY_ORIGIN) url.searchParams.set("relay", relayOrigin);
  else url.searchParams.delete("relay");
  return url.toString();
}

/** v2.3: leaving a /r/<room> short link collapses back to the plain lobby URL. */
function buildLobbyUrl(href) {
  const url = new URL(href);
  if (/^\/r\/[^/]+\/?$/.test(url.pathname)) url.pathname = "/";
  url.searchParams.delete("room");
  url.searchParams.delete("relay");
  url.searchParams.delete("stream"); // v2.3 deep-link param: stale after leaving
  return url.toString();
}

function enterRoom(room, relayOrigin) {
  if (!ROOM_ID_RE.test(room)) return false;
  const origin = validateRelayOrigin(relayOrigin || app.relayOrigin);
  if (!origin) return false;

  showJoinError(null);
  app.room = room;
  app.relayOrigin = origin;
  if (globalThis.StreamSyncSavedRooms) globalThis.StreamSyncSavedRooms.save(room, origin); // v2.3.3 saved rooms
  if (origin !== DEFAULT_RELAY_ORIGIN) hideQuotaWarning(); // custom relay: quota warning no longer applies
  app.currentVideoId = null;
  app.lastPacket = null;
  app.prevRoomStatus = null; // v1.7: joining an already-live room stays quiet
  app.clockOffsetMs = 0;
  stopVolumeRamp();
  el.duckBadge.hidden = true;
  app.lyricsLines = []; // v2.0 audit fix: don't flash the previous room's lyrics
  app.activeLyricsIdx = -1;
  el.lyricsBody.textContent = "";
  el.lyricsCard.hidden = true;

  el.lobbyView.hidden = true;
  el.roomView.hidden = false;
  el.roomName.textContent = "Room: " + room;
  updateListenerBadge(0);
  el.embedWarning.hidden = true;
  delete el.embedWarning.dataset.videoId; // clear any stale extension handoff target
  delete el.embedWarning.dataset.room;    // v2.4
  delete el.embedWarning.dataset.relay;
  delete el.embedWarning.dataset.autoHandoff;
  autoHandoffDone.clear(); // fresh room entry: allow one auto-handoff per new track
  clearBlockWatchdog(); // v2.4: don't let the previous room's watchdog fire here
  releaseHandoffHold(); // v2.4.1: lift any pause/mute hold from the previous room
  resetRoomChat(); // v2.4: fresh room, empty ephemeral chat
  const chatCard = document.getElementById("room-chat-card");
  if (chatCard) chatCard.hidden = false;
  el.driftStatus.textContent = "";
  el.trackTitle.textContent = "Connecting…";
  el.trackArtist.textContent = "";
  el.queueCard.hidden = true;
  el.queueList.textContent = "";
  el.queueEmpty.hidden = true;
  el.queueForm.hidden = true;
  el.queueMsg.className = "hint";
  el.queueMsg.textContent = "";
  resetStreamUI();
  el.btnJoinDiscord.hidden = true; // v1.8: re-shown by applyDiscordUrl on the first packet
  app.sessionHistory = []; // v1.9: fresh history for every room entry
  app.pendingSessionTrack = null; // v2.3: drop any debounced track from a previous room
  renderSessionHistory();
  el.playlistBadge.hidden = true; // v2.3: re-shown by applyPlaylistBadge on the first packet
  el.audioPill.hidden = true; // v1.9
  // v1.9: Pear Desktop deep link — include the relay only when non-default.
  let desktopHref = "pear://join?room=" + encodeURIComponent(room);
  if (origin !== DEFAULT_RELAY_ORIGIN) desktopHref += "&relay=" + encodeURIComponent(origin);
  el.btnOpenDesktop.href = desktopHref;
  el.chkNotifyLive.checked = notifyEnabledFor(room); // v1.7 per-room toggle state

  history.replaceState(null, "", buildCurrentRoomUrl(location.href, room, origin));

  setConn("connecting", "Connecting…");
  if (!app.player) {
    loadYouTubeApi().then(createPlayer).then(() => {
      if (app.lastPacket && app.room) { app.currentVideoId = null; applyStatePacket(app.lastPacket); }
    }).catch((err) => { el.driftStatus.textContent = err.message; });
  }
  fetchStateJson().then((packet) => { if (app.room === room) applyStatePacket(packet); }).catch(() => { /* WS/poll will retry */ });
  connectWs();
  startPolling(); // immediate state + fallback until WS opens
  return true;
}

function leaveRoom() {
  teardownWs();
  stopPolling();
  app.room = null;
  app.lastPacket = null;
  app.currentVideoId = null;
  app.prevRoomStatus = null;
  stopVolumeRamp();
  resetStreamUI();
  resetRoomChat(); // v2.4: ephemeral chat does not survive leaving a room
  const chatCardOut = document.getElementById("room-chat-card");
  if (chatCardOut) chatCardOut.hidden = true;
  el.streamPills.hidden = true; // v2.3: switcher row cleared with the embed card
  app.appliedStreamPills = null;
  el.btnJoinDiscord.hidden = true; // v1.8
  app.sessionHistory = []; // v1.9: clear track history when leaving
  app.pendingSessionTrack = null; // v2.3
  renderSessionHistory();
  el.playlistBadge.hidden = true; // v2.3
  el.audioPill.hidden = true; // v1.9
  el.btnOpenDesktop.href = "#"; // v1.9
  el.duckBadge.hidden = true;
  app.lyricsLines = []; // v2.0 audit fix: clear lyrics UI when leaving
  app.activeLyricsIdx = -1;
  el.lyricsBody.textContent = "";
  el.lyricsCard.hidden = true;
  if (app.player && app.ytReady) {
    try { app.player.stopVideo(); } catch { /* ignore */ }
  }
  el.roomView.hidden = true;
  el.lobbyView.hidden = false;
  setConn("", "Ready · Lobby"); // v2.4.4: lobby is a ready state, not an error
  history.replaceState(null, "", buildLobbyUrl(location.href));
  loadDirectory();
}

function showJoinError(message) {
  if (message) {
    el.joinError.textContent = message;
    el.joinError.hidden = false;
  } else {
    el.joinError.hidden = true;
  }
}

el.joinForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const room = el.roomInput.value.trim().toLowerCase();
  if (!ROOM_ID_RE.test(room)) {
    showJoinError("Room IDs are 3–32 characters: lowercase letters, numbers, - or _.");
    return;
  }
  const relayRaw = el.relayInput.value.trim();
  let origin = app.relayOrigin;
  if (relayRaw) {
    const validated = validateRelayOrigin(relayRaw);
    if (!validated) {
      showJoinError("Invalid relay origin. Use https:// (or http:// for localhost), no path/query.");
      return;
    }
    origin = validated;
  }
  showJoinError(null);
  setConn("connecting", "Checking relay…");
  enterRoom(room, await resolveRelayOrigin(origin)); // dead-man's-switch probe (2.5s, cached 5 min)
});

el.btnLeave.addEventListener("click", leaveRoom);
