/* StreamSync — app-tabs.js (v2.3.5: main tabs + Host Studio sub-tabs)
 * Four room-view tabs: 🎧 Listen / 🎛️ Host Studio / 🎨 Theme / 📼 VOD Replay.
 *   - Tab switching toggles aria-selected + hidden on #tab-* panes.
 *   - The Host Studio tab is host-gated: visible only when a master key is
 *     saved (shared/host-key-guard.js) or the user pressed "+ Host a Room"
 *     from the lobby (hosting flag). Non-host listeners never see it.
 *   - v2.3.5: Host Studio has three sub-tabs (⚡ Live Controls / 🛡️ Queue &
 *     Listeners / ⚙️ Room · OBS · Keys) toggled the same way, plus a clickable
 *     brand logo (#btn-home-brand) that leaves the room and returns to lobby.
 *   - v2.3.8: first-time hosts (no saved Master Key) are auto-routed to the
 *     ⚙️ Room / OBS · Keys sub-tab with a one-time setup callout above the
 *     Master Key card; saving the key hides it and returns to ⚡ Live Controls.
 *   - The VOD pane's iframe is lazy: its src is assigned from data-src on
 *     first activation, so /vod.html costs nothing until the tab is opened.
 * Plain classic script sharing app-core globals; loaded after app-host.js. */
"use strict";

const MAIN_TABS = [
  { btn: "main-tab-listen", pane: "tab-listen" },
  { btn: "main-tab-host", pane: "tab-host" },
  { btn: "main-tab-theme", pane: "tab-theme" },
  { btn: "main-tab-vod", pane: "tab-vod" },
];

/* v2.3.5: Host Studio sub-tabs — all controls keep their ids, only visibility moves. */
const HOST_SUBTABS = [
  { btn: "hs-subtab-live", pane: "hs-pane-live" },
  { btn: "hs-subtab-queue", pane: "hs-pane-queue" },
  { btn: "hs-subtab-room", pane: "hs-pane-room" },
];

let activeMainTab = "listen";
let activeHostSubtab = "live";
let hostingFlag = false; // "+ Host a Room" was pressed this session

const HS_FIRST_RUN_CALLOUT = "hs-first-run-callout"; // v2.3.8 one-time setup note

function activateMainTab(name) {
  activeMainTab = name;
  for (const t of MAIN_TABS) {
    const btn = document.getElementById(t.btn);
    const pane = document.getElementById(t.pane);
    if (!btn || !pane) continue;
    const on = t.btn === "main-tab-" + name;
    btn.setAttribute("aria-selected", on ? "true" : "false");
    pane.hidden = !on;
  }
  // Lazy VOD embed: assign src once, on first activation.
  if (name === "vod") {
    const frame = document.getElementById("vod-frame");
    if (frame && !frame.src && frame.dataset.src) frame.src = frame.dataset.src;
  }
  // v2.3.8: opening Host Studio without a saved key routes to ⚙️ Room + callout.
  if (name === "host") routeFirstTimeHost();
}

/** v2.3.5: switch Host Studio sub-tab panes (aria-selected + hidden). */
function activateHostSubtab(name) {
  activeHostSubtab = name;
  for (const t of HOST_SUBTABS) {
    const btn = document.getElementById(t.btn);
    const pane = document.getElementById(t.pane);
    if (!btn || !pane) continue;
    const on = t.btn === "hs-subtab-" + name;
    btn.setAttribute("aria-selected", on ? "true" : "false");
    pane.hidden = !on;
  }
}

/** v2.3.8: first-time hosts (no saved Master Key) get auto-routed to the
 *  ⚙️ Room / OBS · Keys sub-tab with a one-time setup callout above the key card.
 *  Saved-key holders simply keep their current sub-tab and never see it. */
function routeFirstTimeHost() {
  let saved = null;
  try { saved = localStorage.getItem("streamsync-master-secret"); } catch { /* private mode */ }
  const callout = document.getElementById(HS_FIRST_RUN_CALLOUT);
  if (saved && saved.trim()) {
    if (callout) callout.hidden = true;
    return;
  }
  activateHostSubtab("room");
  if (callout) callout.hidden = false;
}

/** v2.3.8: Master Key saved — hide the callout and hand back to ⚡ Live Controls. */
function firstRunDone() {
  const callout = document.getElementById(HS_FIRST_RUN_CALLOUT);
  if (callout) callout.hidden = true;
  activateHostSubtab("live");
}

/** v2.3.5: brand logo click — leave the room (if in one) and return to lobby. */
function goHome() {
  const roomView = document.getElementById("room-view");
  if (roomView && !roomView.hidden && typeof globalThis.leaveRoom === "function") {
    globalThis.leaveRoom(); // app-controls.js: full teardown back to the lobby
  }
  activateMainTab("listen");
}

/** Host Studio tab visibility: hosts only. Re-checked whenever the guard's
 *  saved-key state may have changed (after joining, after hosting). */
async function refreshHostTabVisibility() {
  const btn = document.getElementById("main-tab-host");
  if (!btn) return;
  let isHost = hostingFlag;
  if (!isHost) {
    try {
      const guard = globalThis.StreamSyncHostKeyGuard;
      isHost = !!(guard && typeof guard.readSavedKey === "function" && (await guard.readSavedKey()));
    } catch { /* no guard available: stay listener-only */ }
  }
  btn.hidden = !isHost;
  // If the active tab just became invisible, fall back to Listen.
  if (!isHost && activeMainTab === "host") activateMainTab("listen");
}

/** "+ Host a Room": generate a fresh room id, join it, reveal Host Studio. */
function hostARoom() {
  const input = document.getElementById("room-input");
  const form = document.getElementById("join-form");
  if (!input || !form) return;
  // Human-friendly random slug: word-ish prefix + two hex bytes.
  const rand = crypto.getRandomValues(new Uint8Array(4));
  const id = "room-" + Array.from(rand, (b) => b.toString(16).padStart(2, "0")).join("");
  input.value = id;
  hostingFlag = true;
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  refreshHostTabVisibility().then(() => activateMainTab("host"));
}

function initMainTabs() {
  for (const t of MAIN_TABS) {
    const btn = document.getElementById(t.btn);
    if (!btn) continue;
    btn.addEventListener("click", () => activateMainTab(t.pane.replace(/^tab-/, "")));
  }
  // v2.3.5: Host Studio sub-tab pills + brand home button (null-safe stubs).
  for (const t of HOST_SUBTABS) {
    const btn = document.getElementById(t.btn);
    if (!btn) continue;
    btn.addEventListener("click", () => activateHostSubtab(t.pane.replace(/^hs-pane-/, "")));
  }
  const homeBtn = document.getElementById("btn-home-brand");
  if (homeBtn) homeBtn.addEventListener("click", goHome);
  const hostBtn = document.getElementById("btn-host-room");
  if (hostBtn) hostBtn.addEventListener("click", hostARoom);
  activateMainTab("listen");
  activateHostSubtab("live");
  refreshHostTabVisibility();
}

globalThis.StreamSyncTabs = { activate: activateMainTab, refreshHost: refreshHostTabVisibility, subtab: activateHostSubtab, home: goHome, firstRunDone };

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initMainTabs);
} else {
  initMainTabs();
}
