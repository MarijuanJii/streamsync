/* StreamSync — queue-ui.js (Modularization Pass 3)
 * Extracted verbatim from app.js: the collaborative Up-Next Queue card and
 * the per-session play history (debounced track recording + rendering).
 * Loaded before app.js; every reference to an app.js global happens inside a
 * function invoked at runtime.
 */
"use strict";

/** Render the collaborative Up-Next Queue card (v1.4). */
function renderQueue(p) {
  const allow = p.allow_queue === true;
  const items = Array.isArray(p.queue) ? p.queue : [];
  el.queueCard.hidden = !(allow || items.length > 0);
  el.queueForm.hidden = !allow;
  el.queueEmpty.hidden = items.length > 0;
  el.queueList.textContent = "";
  for (const item of items) {
    const li = document.createElement("li");
    li.className = "queue-item";

    const meta = document.createElement("div");
    meta.className = "queue-meta";
    const titleEl = document.createElement("span");
    titleEl.className = "queue-title";
    titleEl.textContent = item.title || item.video_id;
    meta.appendChild(titleEl);
    if (item.artist) {
      const artistEl = document.createElement("span");
      artistEl.className = "queue-sub";
      artistEl.textContent = item.artist;
      meta.appendChild(artistEl);
    }
    // v2.0: clickable sender badge — click to locally mute/unmute the nickname.
    if (item.added_by) {
      const muted = isUserMuted(item.added_by);
      const senderBtn = document.createElement("button");
      senderBtn.type = "button";
      senderBtn.className = "queue-sender" + (muted ? " sender-muted" : "");
      senderBtn.textContent = (muted ? "🔇 added by " : "added by ") + item.added_by;
      senderBtn.title = muted
        ? "Click to unmute " + item.added_by
        : "Click to locally mute " + item.added_by;
      senderBtn.addEventListener("click", () => {
        toggleUserMute(item.added_by);
        if (app.lastPacket) renderQueue(app.lastPacket); // re-render with new state
      });
      meta.appendChild(senderBtn);
    }

    const voteBtn = document.createElement("button");
    voteBtn.type = "button";
    voteBtn.className = "queue-vote";
    voteBtn.textContent = "▲ " + (item.votes || 0);
    voteBtn.disabled = !allow;
    voteBtn.title = allow ? "Upvote this track" : "Voting is off";
    if (allow) {
      voteBtn.addEventListener("click", () => {
        if (!app.ws || app.ws.readyState !== WebSocket.OPEN) return;
        app.ws.send(JSON.stringify({ type: "queue_vote", id: item.id }));
      });
    }

    li.appendChild(meta);
    li.appendChild(voteBtn);
    el.queueList.appendChild(li);
  }
}

/* ------------------------------------------ session history (v1.9) */

const SESSION_HISTORY_CAP = 100;
// v2.3: a track must stay the active video_id for at least this long before it
// counts as "played" — skips brief passes through a track while scrubbing.
const SESSION_TRACK_DEBOUNCE_MS = 4000;

/**
 * v1.9: record a played track in the per-session history. Called on every
 * state packet — consecutive duplicates of the same video_id are skipped,
 * and a stored entry with missing metadata is backfilled once it arrives.
 * v2.3: new tracks are debounced — they must remain the active video_id for
 * SESSION_TRACK_DEBOUNCE_MS before being recorded.
 */
function recordSessionTrack(p) {
  const videoId = p && p.video_id;
  if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    app.pendingSessionTrack = null; // host idle / no track — drop any pending entry
    return;
  }
  const head = app.sessionHistory[0];
  if (head && head.video_id === videoId) {
    // Backfill metadata if the first packet for this track lacked it.
    if (!head.title && p.title) head.title = p.title;
    if (!head.artist && p.artist) head.artist = p.artist;
    app.pendingSessionTrack = null;
    return;
  }
  const pending = app.pendingSessionTrack;
  if (!pending || pending.video_id !== videoId) {
    // First packet for a new track — start (or restart) the debounce window.
    app.pendingSessionTrack = {
      video_id: videoId,
      title: p.title || "",
      artist: p.artist || "",
      since: Date.now(),
    };
    return;
  }
  // Backfill metadata while waiting out the debounce window.
  if (!pending.title && p.title) pending.title = p.title;
  if (!pending.artist && p.artist) pending.artist = p.artist;
  if (Date.now() - pending.since < SESSION_TRACK_DEBOUNCE_MS) return;
  app.pendingSessionTrack = null;
  app.sessionHistory.unshift({
    video_id: pending.video_id,
    title: pending.title,
    artist: pending.artist,
    played_at: Date.now(),
  });
  if (app.sessionHistory.length > SESSION_HISTORY_CAP) {
    app.sessionHistory.length = SESSION_HISTORY_CAP;
  }
  renderSessionHistory();
}

/** v1.9: render the Session History card (hidden until the first track). */
function renderSessionHistory() {
  const items = app.sessionHistory;
  el.sessionHistoryCard.hidden = items.length === 0;
  el.sessionHistoryList.textContent = "";
  for (const item of items) {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = "https://music.youtube.com/watch?v=" + encodeURIComponent(item.video_id);
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    const title = item.title || item.video_id;
    a.textContent = item.artist ? item.artist + " — " + title : title;
    li.appendChild(a);
    el.sessionHistoryList.appendChild(li);
  }
}
