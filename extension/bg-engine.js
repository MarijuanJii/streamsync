/* StreamSync background — engine (Modularization Pass 4): engine lifecycle: start/stop/configure + host tick loop. Extracted
 * verbatim from background.js; loaded via importScripts. */
'use strict';

/* ---------- start / stop / configure (user actions ONLY write settings) ---------- */

/**
 * Start the sync engine. opts.skipEnsureTab === true suppresses the
 * ensureMusicTabs() call: v2.4 auto-handoff creates/navigates the target
 * music tab itself before calling startEngine, and that tab's URL may still
 * be pending during tabs.query — letting ensureMusicTabs() run concurrently
 * would open a second bare music.youtube.com tab for one handoff.
 */
async function startEngine(opts = {}) {
  const cfg = await getSettings();
  settings = cfg;
  epoch += 1;
  closeWs();
  closeHostWs();
  stopPolling();
  stopKeepalive();
  stopDirectoryTimer();
  stopListenerTick();
  stopWsPingTimer();

  if (cfg.mode === 'off' || !cfg.room) {
    status.running = false;
    status.mode = cfg.mode;
    emitStatus();
    return;
  }

  await ensureKeys();
  lastSnapshot = null;
  pendingSessionTrack = null; // v2.3: don't carry a debounce window across rooms
  handoffState = null; // v2.4: don't carry a finished handoff's cleanup into a new engine run
  status.running = true;
  status.mode = cfg.mode;
  status.error = null;
  roomStartedAt = Date.now();

  if (cfg.mode === 'host') {
    const result = await tryClaim(cfg.room, cfg.relayOrigin);
    if (result !== 'claimed') {
      status.running = false;
      emitStatus();
      return;
    }
    status.connected = true;
    status.transport = "http+ws";
    // Re-add any tracks from this room's saved snapshot that the relay no
    // longer holds (a quick Host→Off→Host toggle can wipe the live queue).
    // Pre-hold idle publishes when a snapshot exists so the publishState()
    // below can't wipe the live queue before restoreHostQueue diffs it; the
    // restore itself is fire-and-forget and keeps holding while re-adding.
    const savedQueues = await getSavedHostQueues();
    if (savedQueues[cfg.room]) holdIdlePublishes(30_000);
    restoreHostQueue().catch(() => {});
    // Make sure a YouTube Music tab exists and its content script is attached
    // (auto-opens one in the background if none is open). Fire-and-forget: the
    // first hostTick re-checks and repairs as well. Skipped when the caller
    // already resolved the music tab itself (v2.4 handoff).
    if (opts.skipEnsureTab !== true) ensureMusicTabs().catch(() => {});
    await publishState();
    connectHostWs();
    startKeepalive();
    hostTick().catch(() => {});
    hostTickLoop();
    startDirectoryTimer();
    directoryCheckin().catch(() => {});
  } else {
    // Listener mode needs a YouTube Music tab too: content.js in those tabs
    // applies the remote actions (load/play/seek/volume). Auto-open one if
    // none is open; listenerTick re-checks and repairs as well. Skipped when
    // the caller already created/navigated the tab itself (v2.4 handoff) —
    // its URL may still be pending during tabs.query, so ensureMusicTabs()
    // would not see it and would open a duplicate.
    if (opts.skipEnsureTab !== true) ensureMusicTabs().catch(() => {});
    connectWs();
    pollState().catch(() => {});
    startPolling();
    startListenerTick();
  }
  emitStatus();
}

let hostTickTimer = null;
function hostTickLoop() {
  stopHostTickLoop();
  const loop = async () => {
    if (settings.mode !== 'host' || !status.running) return;
    await hostTick().catch(() => {});
    hostTickTimer = setTimeout(loop, 2_000);
  };
  hostTickTimer = setTimeout(loop, 500);
}

function stopHostTickLoop() {
  if (hostTickTimer) { clearTimeout(hostTickTimer); hostTickTimer = null; }
}

async function configure(patch) {
  // Explicit user action: validate + persist each key, then restart the engine.
  const next = { ...(await getSettings()) };
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in DEFAULT_SETTINGS)) throw new Error(`Unknown setting: ${key}`);
    next[key] = normalizeSetting(key, value);
  }
  await ext.storage.local.set({ settings: next });
  settings = next;
  await startEngine();
  return getStatePayload();
}

async function stopEngine() {
  epoch += 1;
  handoffState = null; // v2.4: a stopped engine must not close tabs or message PWA tabs later
  closeWs();
  closeHostWs();
  stopPolling();
  stopKeepalive();
  stopDirectoryTimer();
  stopHostTickLoop();
  stopListenerTick();
  stopWsPingTimer();
  // v2.3: leaving a room clears the advertised playlist.
  setActivePlaylist('', '');
  settings = await getSettings();
  settings.mode = 'off';
  await ext.storage.local.set({ settings });
  status.running = false;
  status.connected = false;
  status.hostWsConnected = false;
  status.transport = null;
  status.musicTabMissing = false;
  emitStatus();
}

