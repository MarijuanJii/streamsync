/* StreamSync background — playback engine: three-tier drift correction,
 * listener tick (handoff / play-retry / load-attempt) and the host loop
 * (snapshot → publish → drift-correct listeners). Extracted from
 * background.js; loaded via importScripts. */
'use strict';

/* ---------- drift correction (mirrors backend.ts correctDrift) ---------- */

function localPosNow(now) {
  if (!lastSnapshot) return null;
  const s = lastSnapshot;
  if (s.paused || !Number.isFinite(s.pos)) return Number.isFinite(s.pos) ? s.pos : null;
  const elapsed = Number.isFinite(s.at) ? Math.max(0, now - s.at) : 0;
  return s.pos + (elapsed / 1000) * (Number.isFinite(s.rate) && s.rate > 0 ? s.rate : 1);
}

function targetPosFor(packet, now) {
  const offsetSec = settings.streamMode ? -2.5 : 0;
  const ageS = clockSynced ? (now + clockOffsetMs - packet.server_stamp) / 1000 : 0;
  return Math.max(0, packet.pos + ageS + offsetSec);
}

function resetNudge() {
  nudgeStartedAt = null;
  currentRate = 1;
}

function correctDrift(drift, target) {
  const actions = [];
  const abs = Math.abs(drift);

  if (nudgeStartedAt !== null && abs <= DRIFT_SYNCED_S) {
    currentRate = 1;
    nudgeStartedAt = null;
    actions.push({ type: 'rate', rate: 1 });
    return actions;
  }
  if (abs < DRIFT_IGNORE_S && nudgeStartedAt === null) return actions;

  if (abs > DRIFT_HARD_SEEK_S) {
    currentRate = 1;
    nudgeStartedAt = null;
    actions.push({ type: 'seek', seconds: Math.max(0, target) });
    return actions;
  }

  // Gentle rates: a smaller nudge keeps the audible pitch/timing effect low
  // while still closing sub-second drift within a few seconds.
  const wanted = drift > 0 ? 1.04 : 0.96;
  if (nudgeStartedAt === null) nudgeStartedAt = Date.now();
  // After the cap expires without syncing, hard seek instead of nudging forever.
  if (Date.now() - nudgeStartedAt > NUDGE_CAP_MS) {
    currentRate = 1;
    nudgeStartedAt = null;
    actions.push({ type: 'seek', seconds: Math.max(0, target) });
    return actions;
  }
  // Compare against the player's LIVE rate too, not just our cached intent:
  // YouTube Music sometimes resets playbackRate to 1 on its own (track
  // switch, buffer stall), which would silently undo an active nudge while
  // currentRate still claims it is applied. content.js re-applies the target
  // rate on 'ratechange', so this only fires until the reset sticks.
  const snapRate = lastSnapshot && Number.isFinite(lastSnapshot.rate) ? lastSnapshot.rate : 1;
  if (wanted !== currentRate || Math.abs(snapRate - wanted) > 0.005) {
    currentRate = wanted;
    actions.push({ type: 'rate', rate: wanted });
  }
  return actions;
}

function computeDriftActions(packet, now) {
  const localPos = localPosNow(now);
  if (localPos === null) return [];
  const target = targetPosFor(packet, now);
  const drift = target - localPos;
  status.driftS = drift;
  return correctDrift(drift, target);
}

/* ---------- listener tick (mirrors backend.ts listenerTick) ---------- */

let tickTimer = null;
let tickInFlight = false;

function beginLoadAttempt(videoId) {
  const now = Date.now();
  if (lastLoadVideoId === videoId && now - lastLoadAt < 5_000) return false;
  lastLoadVideoId = videoId;
  lastLoadAt = now;
  return true;
}

/** Throttles autoplay catch-up play retries to once per 3s per videoId. */
function beginPlayRetry(videoId) {
  const now = Date.now();
  if (lastPlayRetryVideoId === videoId && now - lastPlayRetryAt < 3_000) return false;
  lastPlayRetryVideoId = videoId;
  lastPlayRetryAt = now;
  return true;
}

async function listenerTick() {
  if (settings.mode !== 'listener' || !status.running || tickInFlight) return;
  tickInFlight = true;
  try {
    const snap = await requestSnapshot(450);
    if (snap) {
      lastSnapshot = snap;
      if (status.musicTabMissing) {
        status.musicTabMissing = false;
        emitStatus();
      }
    } else {
      // No content script answered. Same repair path as hostTick: the tab's
      // content.js may have detached (e.g. after an extension reload →
      // re-inject it), or no YouTube tab is open at all (→ let the panel
      // offer to open one). Without this, dispatchRemote() below silently
      // sends to zero tabs: no audio and no local snapshot ever arrive.
      const tabs = await findMusicTabs();
      if (tabs.length === 0) {
        if (!status.musicTabMissing) {
          status.musicTabMissing = true;
          emitStatus();
        }
        // Zero tabs means any load dispatched so far reached nowhere — drop
        // the re-load guard so the next tick retries as soon as a tab exists.
        lastLoadVideoId = null;
      } else {
        if (status.musicTabMissing) {
          status.musicTabMissing = false;
          emitStatus();
        }
        for (const tab of tabs) ensureContentScript(tab.id);
      }
    }
    const packet = lastPacket;
    if (!packet) { emitStatus(); return; }
    if (packet.status !== 'live' || manualPause) { emitStatus(); return; }

    // v2.4: the auto-handed-off blocked track finished — the host moved on to a
    // new video id. End the handoff: close the music tab we opened for it, then
    // bring the PWA tab back and let it resume playback there. One-shot: clear
    // the state before acting so a follow-up handoff can't double-fire this.
    if (handoffState && packet.video_id && packet.video_id !== handoffState.videoId) {
      const st = handoffState;
      handoffState = null;
      finishHandoff(st).catch(() => {});
    }

    if (packet.video_id && (!lastSnapshot || lastSnapshot.videoId !== packet.video_id)) {
      if (!beginLoadAttempt(packet.video_id)) {
        // If content.js did not switch the tab within 3.2s, navigate the music tab directly via tabs.update.
        if (lastLoadVideoId === packet.video_id && Date.now() - lastLoadAt > 3_200) {
          lastLoadAt = Date.now();
          findMusicTabs().then((tabs) => {
            if (tabs[0]) {
              // Listener tabs prefer music.youtube.com; videos YouTube Music
              // refused to play go straight to the www.youtube.com fallback.
              const origin = usesWwwFallback(packet.video_id)
                ? 'https://www.youtube.com'
                : 'https://music.youtube.com';
              ext.tabs.update(tabs[0].id, { url: watchUrlFor(packet.video_id, origin) }).catch(() => {});
            }
          }).catch(() => {});
        }
        emitStatus();
        return;
      }
      const target = clockSynced ? targetPosFor(packet, Date.now()) : packet.pos;
      resetNudge();
      dispatchRemote({
        actions: [
          // Carry the host's play state on the load itself: content.js keeps
          // retrying the seek+play for up to 12s after a track change, and it
          // must not resume playback when the host is paused on this track.
          { type: 'load', videoId: packet.video_id, startSeconds: Math.max(0, packet.is_playing ? target : packet.pos), play: packet.is_playing !== false },
          { type: 'rate', rate: 1 },
          packet.is_playing === false ? { type: 'pause' } : { type: 'play' },
        ],
      });
      emitStatus();
      return;
    }

    if (packet.is_playing === false) {
      status.driftS = null;
      if (!lastSnapshot || lastSnapshot.paused !== true) {
        dispatchRemote({ actions: [{ type: 'pause' }] });
      }
      emitStatus();
      return;
    }

    // Autoplay catch-up: the right track is loaded and the host wants
    // playback, but our snapshot says paused without a confirmed autoplay
    // block — playback may simply not have started (slow load, missed
    // event). Retry play, throttled to once per 3s per videoId. Once
    // content.js confirms a NotAllowedError block the flag stops the
    // retries and the panel banner takes over instead.
    if (lastSnapshot && lastSnapshot.videoId === packet.video_id &&
        packet.is_playing !== false && lastSnapshot.paused === true &&
        !lastSnapshot.autoplayBlocked) {
      if (beginPlayRetry(packet.video_id)) {
        dispatchRemote({ actions: [{ type: 'play' }] });
      }
      emitStatus();
      return;
    }

    const actions = computeDriftActions(packet, Date.now());
    if (actions.length > 0) dispatchRemote({ actions });
    emitStatus();
  } finally {
    tickInFlight = false;
  }
}

/**
 * v2.4: end an auto-handoff whose blocked track just finished. Closes the
 * music tab only when this handoff created it and it still serves the handoff
 * (a YouTube watch page) — a reused or repurposed tab belongs to the user /
 * listener mode and is left alone. When the tab is gone, the PWA has no
 * extension-side playback left, so bring its tab to the front and send it
 * streamsync:handoffEnded (content-web.js forwards that to app.js as a DOM
 * event) so the web player unmutes/unpauses and takes over again. Once control
 * is back with the PWA, switch the extension to Off so it doesn't stay silently
 * active in Listener mode in the background.
 */
async function finishHandoff(st) {
  let closed = false;
  if (st.created && typeof st.tabId === 'number') {
    try {
      const tab = await ext.tabs.get(st.tabId);
      if (!tab) {
        closed = true; // already gone — nothing left driving playback
      } else if (typeof tab.url === 'string' && /^https?:\/\/(music\.|www\.)?youtube\.com\/watch/.test(tab.url)) {
        await ext.tabs.remove(st.tabId);
        closed = true;
      }
    } catch { closed = true; /* tab already gone */ }
  }
  if (!closed || typeof st.pwaTabId !== 'number') return;
  try {
    const pwa = await ext.tabs.get(st.pwaTabId);
    if (pwa) {
      await ext.tabs.update(st.pwaTabId, { active: true });
      if (typeof pwa.windowId === 'number' && ext.windows && typeof ext.windows.update === 'function') {
        await ext.windows.update(pwa.windowId, { focused: true });
      }
    }
  } catch { /* PWA tab closed */ }
  try {
    await ext.tabs.sendMessage(st.pwaTabId, { type: 'streamsync:handoffEnded', videoId: st.videoId });
  } catch { /* content script not attached — the page can't be resumed remotely */ }
  // v2.4: control is back with the Web PWA — switch the extension to Off so it
  // doesn't stay silently active in Listener mode in the background. stopEngine()
  // tears down the WebSocket/polling/timers started for this handoff.
  await saveSettings({ mode: 'off' });
  stopEngine();
}

function startListenerTick() {
  stopListenerTick();
  tickTimer = setInterval(() => { listenerTick().catch(() => {}); }, 1_000);
}

function stopListenerTick() {
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
}

/* ---------- host loop: snapshot → publish → drift-correct listeners ---------- */

async function hostTick() {
  const snap = await requestSnapshot(1_200);
  if (!snap) {
    lastSnapshot = null;
    // No content script answered. Either the tab's content.js detached (e.g.
    // after an extension reload → re-inject it) or no YouTube tab is open at
    // all (→ let the panel offer to open one).
    const tabs = await findMusicTabs();
    if (tabs.length === 0) {
      if (!status.musicTabMissing) {
        status.musicTabMissing = true;
        emitStatus();
      }
    } else {
      if (status.musicTabMissing) {
        status.musicTabMissing = false;
        emitStatus();
      }
      for (const tab of tabs) ensureContentScript(tab.id);
    }
    await publishState();
    return;
  }
  lastSnapshot = snap;
  recordVodTransition();
  // v2.3: session history — snapshot is the host's source of truth for what
  // is actually playing (4s debounce per videoId, see recordSessionTrack).
  recordSessionTrack(snap.videoId, snap.title, snap.artist);
  maybeAutoPlayQueue().catch(() => {});
  // v2.3: keep YouTube's own Up-Next/autonav autoplay OFF while queue auto-play
  // is on — otherwise the player advances to unmanaged tracks that compete with
  // maybeAutoPlayQueue (and YTM sometimes re-enables the toggle by itself).
  if (settings.mode === 'host' && settings.autoPlayQueue && snap.ytAutoplayOn
      && Date.now() - lastAutoplayDisableAt > 5_000) {
    lastAutoplayDisableAt = Date.now();
    dispatchToContentTabs({ type: 'streamsync:disableAutoplay' });
  }
  // v2.3: once the imported queue has been fully consumed there is no playlist
  // left to advertise — clear the Now Playing badge (hostStateBody publishes
  // empty strings, which the relay turns into nulls).
  if (activePlaylistUrl && queue.length === 0) {
    setActivePlaylist('', '');
  }
  await publishState();
}

function startKeepalive() {
  stopKeepalive();
  keepaliveTimer = setInterval(() => {
    if (settings.mode !== 'host' || !status.running) return;
    publishState();
    emitStatus();
  }, KEEPALIVE_MS);
}

function stopKeepalive() {
  if (keepaliveTimer) { clearInterval(keepaliveTimer); keepaliveTimer = null; }
}

