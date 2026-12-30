/* StreamSync background — tab plumbing: content-tab dispatch, script
 * re-injection after extension reload, music.youtube.com → www fallback,
 * snapshot requests, and Chromium side-panel behavior. Extracted from
 * background.js; loaded via importScripts. */
'use strict';

/* ---------- content-tab plumbing ---------- */

async function findMusicTabs() {
  const tabs = await ext.tabs.query({ url: ['*://music.youtube.com/*', '*://www.youtube.com/*'] });
  return tabs.filter((t) => typeof t.id === 'number');
}

function dispatchRemote(msg) {
  // Fire-and-forget to every YouTube tab; content.js applies actions.
  const payload = { type: 'streamsync:remote', ...msg };
  findMusicTabs().then((tabs) => {
    for (const tab of tabs) {
      ext.tabs.sendMessage(tab.id, payload).catch(() => {});
    }
  });
}

function dispatchToContentTabs(msg) {
  findMusicTabs().then((tabs) => {
    for (const tab of tabs) {
      ext.tabs.sendMessage(tab.id, msg).catch(() => {});
    }
  });
}

/* ---------- content-script re-injection (repairs tabs after an extension reload) ---------- */

// After the extension is reloaded/updated, content.js instances in already-open
// YouTube tabs are detached from this service worker: their runtime messages
// fail and snapshots resolve null forever. Re-injecting content.js restores the
// bridge. Guarded so it only runs when ext.scripting exists (Firefox MV3 has
// it too, but stay defensive) and at most once per tab per session.
const injectedTabIds = new Set();

async function ensureContentScript(tabId) {
  if (!ext.scripting || typeof ext.scripting.executeScript !== 'function') return false;
  if (injectedTabIds.has(tabId)) return false;
  injectedTabIds.add(tabId); // one attempt per tab per session, success or fail
  try {
    await ext.scripting.executeScript({
      target: { tabId },
      files: [
        'content-core.js',
        'content-state.js',
        'content-ui.js',
        'content-sync.js',
        'content-volume.js',
        'content-boot.js'
      ]
    });
    return true;
  } catch {
    return false; // tab closed or URL not injectable — nothing to repair
  }
}

const MUSIC_TAB_URL = 'https://music.youtube.com';

/**
 * Make sure there is a YouTube Music tab for playback in either mode:
 * - no YouTube tab open at all → open YouTube Music in a background tab;
 *   if that is blocked, flag status.musicTabMissing so the panel can offer a
 *   manual "Open YouTube Music" button.
 * - tabs exist but may carry a detached content script → re-inject (once each).
 * Host mode reads playback from the tab; listener mode dispatches remote
 * actions (load/play/seek/volume) to it — both need one.
 */
async function ensureMusicTabs() {
  const tabs = await findMusicTabs();
  if (tabs.length === 0) {
    try {
      await ext.tabs.create({ url: MUSIC_TAB_URL, active: false });
      status.musicTabMissing = false;
    } catch {
      status.musicTabMissing = true; // panel shows the manual open button
    }
    emitStatus();
    return;
  }
  if (status.musicTabMissing) {
    status.musicTabMissing = false;
    emitStatus();
  }
  for (const tab of tabs) await ensureContentScript(tab.id);
}

/** Open YouTube Music in a background tab (panel button / manual repair). */
async function openMusicTab() {
  try {
    await ext.tabs.create({ url: MUSIC_TAB_URL, active: false });
    status.musicTabMissing = false;
    emitStatus();
    return { ok: true };
  } catch (err) {
    return { error: String(err.message || err) };
  }
}

/**
 * Bring the YouTube Music tab to the front so the user can press Play once
 * there — a single local interaction lifts the browser's autoplay block that
 * content.js reports via snapshot.autoplayBlocked.
 */
async function focusMusicTab() {
  const tabs = await findMusicTabs();
  if (!tabs.length) return { error: 'No YouTube Music tab is open.' };
  // Prefer the already-active tab; fall back to the first match.
  const tab = tabs.find((t) => t.active) || tabs[0];
  try {
    await ext.tabs.update(tab.id, { active: true });
    if (typeof tab.windowId === 'number' && ext.windows && typeof ext.windows.update === 'function') {
      await ext.windows.update(tab.windowId, { focused: true });
    }
  } catch (err) {
    return { error: String(err.message || err) };
  }
  return { ok: true };
}

/* ---------- music.youtube.com → www.youtube.com fallback ---------- */

// Listener tabs prefer music.youtube.com, but some videos are region-locked,
// owner-restricted or simply broken there. content.js reports those via
// streamsync:loadFailed; the videoId is remembered here so every later
// navigation for it goes straight to www.youtube.com instead. The timestamp
// doubles as a loop guard: www can be unavailable too, and re-navigating a
// tab that already sits on the www copy would just reload it forever.
const wwwFallbackNavAt = new Map(); // videoId → Date.now() of last fallback nav

function usesWwwFallback(videoId) {
  return wwwFallbackNavAt.has(videoId);
}

function watchUrlFor(videoId, origin) {
  const u = new URL('/watch', origin);
  u.searchParams.set('v', videoId);
  return u.toString();
}

/** Move a listener tab to the www.youtube.com copy of `videoId`. Skips the
 * navigation when the tab already sits on that www URL (or, when its URL is
 * unknown, when we fell back for this video moments ago). */
async function useWwwFallback(videoId, preferredTabId, senderUrl) {
  if (!VIDEO_ID_RE.test(videoId)) return;
  const lastAt = wwwFallbackNavAt.get(videoId) || 0;
  if (typeof senderUrl === 'string') {
    try {
      const u = new URL(senderUrl);
      if (u.origin === 'https://www.youtube.com' && u.searchParams.get('v') === videoId) return;
    } catch { /* unparseable — fall through to the timestamp guard */ }
  } else if (Date.now() - lastAt < 30_000) {
    return; // URL unknown but we just fell back for this video — assume still there
  }
  wwwFallbackNavAt.set(videoId, Date.now());
  let tabId = typeof preferredTabId === 'number' ? preferredTabId : null;
  if (tabId === null) {
    const tabs = await findMusicTabs();
    tabId = tabs.length ? tabs[0].id : null;
  }
  if (typeof tabId !== 'number') return; // no tab to move — next tick picks www
  try {
    await ext.tabs.update(tabId, { url: watchUrlFor(videoId, 'https://www.youtube.com') });
  } catch { /* tab closed mid-flight */ }
}

let snapshotResolve = null;
let snapshotTimer = null;

function requestSnapshot(timeoutMs) {
  return new Promise((resolve) => {
    if (snapshotResolve) {
      clearTimeout(snapshotTimer);
      snapshotResolve(null);
    }
    snapshotResolve = resolve;
    snapshotTimer = setTimeout(() => {
      snapshotTimer = null;
      snapshotResolve = null;
      resolve(null);
    }, timeoutMs || 1_500);
    dispatchRemote({ type: 'streamsync:snapshotRequest' });
  });
}

/* ---------- Chromium side panel behavior (Firefox keeps sidebar_action) ---------- */

function configureSidePanelBehavior() {
  // Chromium MV3: make clicking the action icon open the side panel. Firefox
  // has no chrome.sidePanel API and uses the manifest's sidebar_action instead,
  // so this is a no-op there.
  if (ext.sidePanel?.setPanelBehavior) {
    ext.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
}

ext.runtime.onInstalled.addListener(() => configureSidePanelBehavior());
configureSidePanelBehavior();

/* Permanently neutralise YouTube Music's beforeunload prompt: a MAIN-world
 * script registered at document_start drops onbeforeunload and any future
 * 'beforeunload' listener before YTM's own code can register one, so track-
 * change hard navigations never trigger Firefox's "Leave site?" dialog.
 * Dynamic registrations survive SW restarts, so the duplicate-id rejection
 * on re-register is expected and ignored; older Firefox without `world`
 * support rejects too — both are harmless no-ops here. */
if (ext.scripting && typeof ext.scripting.registerContentScripts === 'function') {
  ext.scripting.registerContentScripts([
    {
      id: 'streamsync-no-beforeunload',
      matches: ['*://music.youtube.com/*'],
      js: ['content-main.js'],
      world: 'MAIN',
      runAt: 'document_start',
    },
    {
      // Web PWA handoff: inject a "Continue in Extension" button when the page
      // reports an embed-blocked video (YT error 101/150). Registered dynamically
      // so manifest permissions stay untouched; workers.dev is already in
      // host_permissions.
      id: 'streamsync-web-handoff',
      matches: ['*://*.workers.dev/*'],
      js: ['content-web.js'],
      runAt: 'document_idle',
    },
  ]).catch(() => {});
}

