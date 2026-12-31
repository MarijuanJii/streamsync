/* StreamSync background — persistence layer: user settings (DEFAULT_SETTINGS,
 * get/saveSettings), saved rooms (friends list) with their live-status cache and
 * refresh timer, the roomStatusList payload builder, and per-room host queue
 * snapshots. Extracted verbatim from background.js; loaded via importScripts
 * before bg-commands.js. */
'use strict';

const DEFAULT_SETTINGS = {
  mode: 'off', // off | host | listener
  room: '',
  masterSecret: '',
  relayOrigin: DEFAULT_RELAY_ORIGIN,
  saveRelay: false, // persist custom relay origins across browser restarts
  directoryRelay: '', // optional separate directory relay ('' = use relayOrigin)
  nickname: '', // display name attached to suggestions / queue adds (host + listener)
  streamMode: false,
  // host settings
  listed: false,
  tag: 'variety',
  discordUrl: '',
  streamUrl: '',
  // v2.3.2: per-platform multi-stream set (Host Studio switcher pills).
  streamYoutube: '',
  streamTwitch: '',
  streamKick: '',
  webhookUrl: '',
  accentColor: '',
  allowSuggestions: true,
  allowQueue: true,
  allowSpicyEmotes: false,
  maxQueueDurationS: 0,
  autoPlayQueue: false,
  syncHostVolume: false, // publish host_volume
  duckLevel: 0.2,
  duckShortcut: 'CommandOrControl+Shift+D',
  recordVod: false,
  hintsMode: 'on', // on | hover | off
  hideSetupOverlay: false, // skip the first-run "open YouTube Music" overlay
  // listener settings
  followHostVolume: false,
};

async function getSettings() {
  const stored = await ext.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(stored.settings || {}) };
}

async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await ext.storage.local.set({ settings: next });
  return next;
}

async function getSavedRooms() {
  const stored = await ext.storage.local.get('savedRooms');
  return Array.isArray(stored.savedRooms) ? stored.savedRooms : [];
}

async function setSavedRooms(rooms) {
  await ext.storage.local.set({ savedRooms: rooms });
}

const roomStatuses = new Map(); // room -> { status, title, artist, checkedAt }
// Mirror of the persisted "savedRooms" list. The state payload is built from
// this cache (not from storage on every call) so saved rooms survive service
// worker restarts and show up in the Friends tab immediately after saving —
// even before the async status refresh resolves.
let savedRoomsCache = [];

/* ---------- saved rooms (friends list) ---------- */

async function refreshSavedRoomsStatus() {
  const rooms = await getSavedRooms();
  if (!rooms.length) return;
  for (const entry of rooms) {
    const room = validateRoomId(entry.room);
    if (!room) continue;
    const origin = entry.relayOrigin || settings.relayOrigin || DEFAULT_RELAY_ORIGIN;
    try {
      const res = await fetchWithTimeout(stateJsonUrl(origin, room), {}, 6_000);
      if (!res.ok) {
        roomStatuses.set(room, { status: 'offline', checkedAt: Date.now() });
        continue;
      }
      const data = await res.json();
      const packet = data.state || data.packet || data;
      const isLive = Boolean(data.live) || packet.status === 'live' || packet.status === 'ad_break';
      roomStatuses.set(room, {
        status: isLive ? (packet.status === 'ad_break' ? 'ad_break' : 'live') : (packet.status || 'idle'),
        title: packet.title || null,
        artist: packet.artist || null,
        videoId: packet.video_id || null,
        listeners: Number(data.listeners ?? packet.listeners) || 0,
        checkedAt: Date.now(),
      });
    } catch {
      roomStatuses.set(room, { status: 'offline', checkedAt: Date.now() });
    }
  }
  emitStatus();
}

let savedRoomsTimer = null;
function startSavedRoomsTimer() {
  stopSavedRoomsTimer();
  savedRoomsTimer = setInterval(() => { refreshSavedRoomsStatus().catch(() => {}); }, 30_000);
}
function stopSavedRoomsTimer() {
  if (savedRoomsTimer) { clearInterval(savedRoomsTimer); savedRoomsTimer = null; }
}

async function saveCurrentRoom() {
  const cfg = await getSettings();
  if (!cfg.room) throw new Error('Join a room first.');
  const rooms = await getSavedRooms();
  const key = `${cfg.room}@${cfg.relayOrigin}`;
  if (!rooms.some((r) => `${r.room}@${r.relayOrigin}` === key)) {
    if (rooms.length >= SAVED_ROOMS_MAX) {
      throw new Error(`Saved rooms limit (${SAVED_ROOMS_MAX}) reached — remove an old room first.`);
    }
    rooms.push({ room: cfg.room, relayOrigin: cfg.relayOrigin, savedAt: Date.now() });
    await setSavedRooms(rooms);
  }
  // Update the cache synchronously with storage so the Friends tab shows the
  // room right away — the status refresh below only fills in live/offline info.
  savedRoomsCache = rooms;
  refreshSavedRoomsStatus().catch(() => {});
}

async function removeSavedRoom(room, relayOrigin) {
  const rooms = await getSavedRooms();
  const next = rooms.filter((r) => !(r.room === room && r.relayOrigin === (relayOrigin || settings.relayOrigin)));
  await setSavedRooms(next);
  savedRoomsCache = next;
  roomStatuses.delete(room);
}

function roomStatusList() {
  // Built from the persisted saved-rooms cache so entries survive service-worker
  // restarts and appear immediately after "Save Current"; live status/title info
  // (filled asynchronously by refreshSavedRoomsStatus) is merged in when known.
  const out = [];
  for (const entry of savedRoomsCache) {
    if (!entry || !entry.room) continue;
    out.push({ ...entry, ...(roomStatuses.get(entry.room) || {}) });
  }
  return out;
}

/* ---------- per-room host queue snapshots (survive Host→Off→Host toggles) ---------- */

/**
 * The relay keeps the room queue only while the room is live, so toggling
 * Host off and back on quickly would lose a hand-curated queue. We snapshot
 * every mutation locally (keyed by room) and re-add anything missing when the
 * host claims the room again. See restoreHostQueue().
 */
async function getSavedHostQueues() {
  const stored = await ext.storage.local.get('savedHostQueues');
  return stored.savedHostQueues && typeof stored.savedHostQueues === 'object' ? stored.savedHostQueues : {};
}

async function setSavedHostQueue(room, snapshot) {
  if (!room) return;
  const all = await getSavedHostQueues();
  if (snapshot) all[room] = snapshot;
  else delete all[room];
  await ext.storage.local.set({ savedHostQueues: all });
}

/** Record the current local queue mirror as this room's saved snapshot. */
async function snapshotHostQueue() {
  const cfg = await getSettings();
  if (!cfg.room) return;
  await setSavedHostQueue(cfg.room, {
    tracks: queue.map((r) => ({
      video_id: r.video_id,
      title: r.title || null,
      artist: r.artist || null,
      duration_s: Number.isFinite(r.duration_s) ? r.duration_s : null,
    })),
    playlistTitle: activePlaylistTitle || '',
    playlistUrl: activePlaylistUrl || '',
    updatedAt: Date.now(),
  });
}

// While true, queue mutations do NOT refresh the saved snapshot — used around
// bulk operations (imports, restore, clear) so intermediate states can't
// clobber the snapshot with a half-applied queue.
let suppressHostQueueSnapshot = false;
let lastHostQueueSig = null;

function hostQueueSig() {
  return JSON.stringify(queue.map((r) => [r.video_id, r.title || '', r.artist || '']));
}

/** Fire-and-forget snapshot when the live queue mirror actually changed. */
function maybeSnapshotHostQueue() {
  if (suppressHostQueueSnapshot) return;
  if (settings.mode !== 'host' || !status.running) return;
  const sig = hostQueueSig();
  if (sig === lastHostQueueSig) return;
  lastHostQueueSig = sig;
  snapshotHostQueue().catch(() => {});
}

/**
 * Host start: re-add tracks from this room's saved snapshot that the relay no
 * longer holds. A quick Host→Off→Host toggle can wipe the live queue (the
 * relay drops it when the room goes idle), so the local snapshot is the
 * durable copy. Dedupes against whatever the relay still has, paced like the
 * playlist import so the WS/HTTP path keeps up.
 */
async function restoreHostQueue() {
  const cfg = await getSettings();
  if (!cfg.room) return { restored: 0 };
  const all = await getSavedHostQueues();
  const snap = all[cfg.room];
  if (!snap || !Array.isArray(snap.tracks) || !snap.tracks.length) return { restored: 0 };
  suppressHostQueueSnapshot = true;
  // Protect the live queue while we diff + re-add: an idle publish in this
  // window would wipe whatever the relay still holds.
  holdIdlePublishes(30_000);
  try {
    // Dedupe against the live relay queue (a quick toggle may not have wiped it).
    const liveIds = new Set();
    try {
      const res = await fetchWithTimeout(stateJsonUrl(cfg.relayOrigin, cfg.room), {}, 6_000);
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && Array.isArray(data.queue)) {
          for (const r of data.queue) if (r && r.video_id) liveIds.add(r.video_id);
          applyQueueUpdate(data);
          emitStatus();
        }
      }
    } catch { /* relay unreachable — restore everything from the snapshot */ }

    const missing = snap.tracks
      .filter((t) => t && VIDEO_ID_RE.test(t.video_id) && !liveIds.has(t.video_id))
      .slice(0, QUEUE_MAX_ITEMS);
    if (!missing.length) return { restored: 0 };

    holdIdlePublishes(30_000 + missing.length * 2_000);
    for (const t of missing) {
      await sendQueueAdd(t.video_id, t.title || null, t.artist || null, Number.isFinite(t.duration_s) ? t.duration_s : null, 'Host');
      holdIdlePublishes(30_000);
      await new Promise((r) => setTimeout(r, 50));
    }
    // Refresh the advertised playlist badge if the snapshot had one and none is live.
    if (snap.playlistUrl && !activePlaylistUrl) setActivePlaylist(snap.playlistTitle, snap.playlistUrl);
    return { restored: missing.length };
  } finally {
    suppressHostQueueSnapshot = false;
    await snapshotHostQueue().catch(() => {});
    lastHostQueueSig = hostQueueSig();
  }
}

/** Host: remove every queued track and drop the room's saved snapshot. */
async function clearHostQueue() {
  const cfg = await getSettings();
  if (cfg.mode !== 'host') throw new Error('Clearing the queue is host-only.');
  holdIdlePublishes(30_000);
  suppressHostQueueSnapshot = true;
  let removed = 0;
  try {
    // The relay has no clear endpoint — remove items one-by-one from a copy
    // of the local mirror while removals stream out.
    for (const item of [...queue]) {
      await removeQueueItem(item.id);
      removed += 1;
      holdIdlePublishes(30_000);
    }
  } finally {
    suppressHostQueueSnapshot = false;
    await setSavedHostQueue(cfg.room, null);
    lastHostQueueSig = hostQueueSig();
  }
  return { removed };
}
