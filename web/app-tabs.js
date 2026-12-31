/* StreamSync — app-tabs.js (v2.3.2: dedicated top-nav tabs)
 * Four room-view tabs: 🎧 Listen / 🎛️ Host Studio / 🎨 Theme / 📼 VOD Replay.
 *   - Tab switching toggles aria-selected + hidden on #tab-* panes.
 *   - The Host Studio tab is host-gated: visible only when a master key is
 *     saved (shared/host-key-guard.js) or the user pressed "+ Host a Room"
 *     from the lobby (hosting flag). Non-host listeners never see it.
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

let activeMainTab = "listen";
let hostingFlag = false; // "+ Host a Room" was pressed this session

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
  const hostBtn = document.getElementById("btn-host-room");
  if (hostBtn) hostBtn.addEventListener("click", hostARoom);
  activateMainTab("listen");
  refreshHostTabVisibility();
}

globalThis.StreamSyncTabs = { activate: activateMainTab, refreshHost: refreshHostTabVisibility };

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initMainTabs);
} else {
  initMainTabs();
}
