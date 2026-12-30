/* StreamSync VOD Replay — replays a YouTube VOD with a synchronized
   soundtrack player driven by a setlist JSON recorded by the Pear Desktop
   host plugin (Host mode → Record VOD Setlist).
   Split (Pass 4): helpers/player factory in vod-player.js, sync core +
   tracklist + boot helpers in vod-sync.js; this entry keeps constants, DOM
   map, state and all load-time wiring. */

"use strict";

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const SYNC_POLL_MS = 250;      // sync loop cadence
const DRIFT_SEEK_S = 1.5;      // re-seek the soundtrack beyond this drift
const LOAD_TIMEOUT_MS = 15000;

/* ------------------------------------------------------------------- dom */

function $(id) { return document.getElementById(id); }

const el = {
  setupView: $("setup-view"),
  replayView: $("replay-view"),
  setupForm: $("setup-form"),
  vodInput: $("vod-input"),
  setlistText: $("setlist-text"),
  btnFile: $("btn-file"),
  setlistFile: $("setlist-file"),
  setupError: $("setup-error"),
  vodMeta: $("vod-meta"),
  stTitle: $("st-title"),
  stArtist: $("st-artist"),
  stStatus: $("st-status"),
  stUnlockOverlay: $("st-unlock-overlay"),
  btnStUnlock: $("btn-st-unlock"),
  tracklist: $("tracklist"),
  btnReload: $("btn-reload"),
};

const app = {
  vodId: null,
  setlist: [],            // events sorted by vod_offset_ms ascending
  chapters: [],           // deduped consecutive tracks for the tracklist
  vodPlayer: null,
  stPlayer: null,
  ytReady: false,
  stUnlocked: false,      // user tapped the unlock overlay (mobile audio)
  stVideoId: null,        // video currently loaded in the soundtrack player
  stPendingSeek: null,    // seek target once the soundtrack track is ready
  syncTimer: null,
  lastStateEventAt: 0,    // throttles event-driven syncs vs. the poll loop
};

/* --------------------------------------------------------------- wiring */

el.setupForm.addEventListener("submit", (e) => {
  e.preventDefault();
  startReplay(el.vodInput.value, el.setlistText.value).catch(() => {});
});

el.btnFile.addEventListener("click", () => el.setlistFile.click());

el.setlistFile.addEventListener("change", () => {
  const file = el.setlistFile.files && el.setlistFile.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    el.setlistText.value = String(reader.result || "");
    showSetupError("");
    el.setupError.hidden = true;
  };
  reader.onerror = () => showSetupError("Could not read the selected file.");
  reader.readAsText(file);
});

el.btnStUnlock.addEventListener("click", () => {
  app.stUnlocked = true;
  el.stUnlockOverlay.hidden = true;
  syncOnce();
});

el.btnReload.addEventListener("click", resetToSetup);

/* Deep link: ?vod=<id>&setlist=<url-of-setlist-json> */
(async function applyQueryParams() {
  const params = new URLSearchParams(location.search);
  const vod = params.get("vod");
  const setlistUrl = params.get("setlist");
  if (!vod && !setlistUrl) return;
  if (vod) el.vodInput.value = vod;
  if (!setlistUrl) {
    showSetupError("Setlist URL missing — paste or upload the setlist JSON to continue.");
    return;
  }
  try {
    const res = await fetch(setlistUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    el.setlistText.value = await res.text();
    startReplay(vod || "", el.setlistText.value).catch(() => {});
  } catch (err) {
    showSetupError(
      `Could not fetch the setlist from that URL (${err instanceof Error ? err.message : "network error"}). ` +
      "Download it and upload/paste it instead.",
    );
  }
})();
