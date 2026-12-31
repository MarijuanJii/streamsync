/* StreamSync — app-vod-recorder.js (v2.3.3: VOD Setlist Recorder)
 * Web parity for extension/bg-vod.js: while "Record track transitions" is on,
 * poll the live RoomStatePacket and append one event per track transition
 * ({video_id, artist, title, at_ms, recorded_at}, deduped by videoId|status).
 * Export writes setlist.json ({v:1, room, recorded_at, events, chapters});
 * "Copy YT Chapters" copies the MM:SS / HH:MM:SS chapter list. Mirrors the
 * backend.ts recordVodTransition format so files interoperate with the
 * extension and /vod.html?setlist= replay. Plain classic script sharing
 * app-core globals; loaded after app-host-parity.js. */
"use strict";

const HVR_EVENTS_MAX = 500; // mirrors VOD_EVENTS_MAX in extension/bg-protocol.js
const HVR_POLL_MS = 1000;

let hvrEvents = [];
let hvrLastKey = null;
let hvrTimer = 0;

/** Derive the recorder status from the latest packet (mirrors bg-vod.js). */
function hvrStatusOf(p) {
  if (!p || !p.video_id) return "idle";
  if (p.status === "ad_break") return "ad_break";
  if (p.status === "paused" || p.is_playing === false) return "paused";
  return "live";
}

function hvrRecordTransition() {
  const s = app.lastPacket;
  if (!s) return;
  const status = hvrStatusOf(s);
  const key = (s.video_id || "") + "|" + status;
  if (key === hvrLastKey) return;
  hvrLastKey = key;
  if (status === "live" && s.video_id) {
    let pos = 0;
    try {
      const t = app.player && typeof app.player.getCurrentTime === "function"
        ? app.player.getCurrentTime() : null;
      if (Number.isFinite(t)) pos = t;
    } catch { /* player not ready */ }
    hvrEvents.push({
      video_id: s.video_id,
      artist: s.artist || null,
      title: s.title || null,
      at_ms: Math.max(0, Math.round(pos * 1000)),
      recorded_at: Date.now(),
    });
    if (hvrEvents.length > HVR_EVENTS_MAX) hvrEvents.splice(0, hvrEvents.length - HVR_EVENTS_MAX);
    hvrRenderCount();
  }
}

/** Mirrors formatChapterTimestamp() in extension/bg-vod.js. */
function hvrFormatChapterTimestamp(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(sec).padStart(2, "0");
  return h > 0 ? String(h).padStart(2, "0") + ":" + mm + ":" + ss : mm + ":" + ss;
}

/** Mirrors buildVodChapters() in extension/bg-vod.js (consecutive dedupe). */
function hvrBuildChapters() {
  const lines = [];
  let lastKey = null;
  for (const ev of hvrEvents) {
    if (!ev.video_id) continue;
    const key = ev.video_id + "|" + (ev.artist || "") + "|" + (ev.title || "");
    if (key === lastKey) continue;
    lastKey = key;
    const label = [ev.artist, ev.title].filter(Boolean).join(" - ") || ev.video_id;
    lines.push(hvrFormatChapterTimestamp(ev.at_ms / 1000) + " " + label);
  }
  return lines.join("\n");
}

/** Mirrors exportVodSetlist() in extension/bg-vod.js. */
function hvrExportSetlist() {
  const payload = {
    v: 1,
    room: app.room || "room",
    recorded_at: new Date().toISOString(),
    events: hvrEvents,
    chapters: hvrBuildChapters(),
  };
  return JSON.stringify(payload, null, 2);
}

function hvrClearSetlist() {
  hvrEvents = [];
  hvrLastKey = null;
  hvrRenderCount();
}

/* ------------------------------------------------------------- poll loop */

function hvrStartPolling() {
  if (hvrTimer) return;
  hvrRecordTransition(); // seed immediately so the first track is captured
  hvrTimer = setInterval(hvrRecordTransition, HVR_POLL_MS);
}

function hvrStopPolling() {
  if (!hvrTimer) return;
  clearInterval(hvrTimer);
  hvrTimer = 0;
}

/* ------------------------------------------------------------------- UI */

const hvrToggle = document.getElementById("hs-vod-record");
const hvrCount = document.getElementById("hs-vod-count");
const hvrExportBtn = document.getElementById("hs-vod-export");
const hvrChaptersBtn = document.getElementById("hs-vod-chapters-copy");
const hvrClearBtn = document.getElementById("hs-vod-clear");

function hvrRenderCount() {
  if (hvrCount) hvrCount.textContent = hvrEvents.length + " transition" + (hvrEvents.length === 1 ? "" : "s") + " recorded";
}

if (hvrToggle) {
  hvrToggle.addEventListener("change", () => {
    if (hvrToggle.checked) {
      hvrStartPolling();
      hsStatus("VOD setlist recording — transitions are captured as tracks change.");
    } else {
      hvrStopPolling();
      hsStatus("VOD setlist recording stopped (" + hvrEvents.length + " transitions kept).");
    }
  });
}

if (hvrExportBtn) {
  hvrExportBtn.addEventListener("click", () => {
    if (!hvrEvents.length) { hsStatus("Nothing recorded yet — enable recording first.", true); return; }
    const blob = new Blob([hvrExportSetlist()], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "setlist.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    hsStatus("Exported setlist.json (" + hvrEvents.length + " events).");
  });
}

if (hvrChaptersBtn) {
  hvrChaptersBtn.addEventListener("click", () => {
    const chapters = hvrBuildChapters();
    if (!chapters) { hsStatus("No chapters yet — record some track transitions first.", true); return; }
    copyWithFeedback(hvrChaptersBtn, "📋 Copy YT Chapters", chapters, "Copy failed");
  });
}

if (hvrClearBtn) {
  hvrClearBtn.addEventListener("click", () => {
    hvrClearSetlist();
    hsStatus("VOD setlist cleared.");
  });
}

hvrRenderCount();
