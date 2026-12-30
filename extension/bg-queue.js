/* StreamSync background — queue (Modularization Pass 4): Up-Next queue: add/vote/remove/play/auto-play/bulk-import. Extracted
 * verbatim from background.js; loaded via importScripts. */
'use strict';

/* ---------- queue (mirrors backend.ts + relay wire format) ---------- */

function applyQueueUpdate(packets) {
  // Packets carry the full queue mirror; sort defensively (votes desc, added_at asc).
  const rows = Array.isArray(packets.queue) ? packets.queue : [];
  queue = rows
    .filter((r) => r && typeof r.id === 'string')
    .sort((a, b) => (b.votes || 0) - (a.votes || 0) || (a.added_at || 0) - (b.added_at || 0))
    .slice(0, QUEUE_MAX_ITEMS);
  maybeSnapshotHostQueue();
}

async function sendQueueAdd(videoId, title, artist, durationS, sender) {
  const cfg = await getSettings();
  if (!cfg.room) return;
  const msg = { type: 'queue_add', video_id: videoId };
  if (title) msg.title = String(title).slice(0, 200);
  if (artist) msg.artist = String(artist).slice(0, 200);
  if (Number.isFinite(durationS)) msg.duration_s = durationS;
  if (sender) msg.sender = String(sender).slice(0, 32);
  if (cfg.mode === 'host' && relayKey) {
    try {
      const res = await fetch(`${cfg.relayOrigin}/room/${encodeURIComponent(cfg.room)}/queue`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${relayKey}` },
        body: JSON.stringify({ video_id: videoId, title: msg.title || null, artist: msg.artist || null }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && Array.isArray(data.queue)) {
          applyQueueUpdate(data);
          emitStatus();
        }
        return;
      }
    } catch {}
  }
  const socket = cfg.mode === 'host' && hostWs ? hostWs : ws;
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(msg));
  }
}

async function sendQueueVote(id) {
  // Host mode has no listener socket (`ws`); the relay accepts queue_vote from
  // any socket in the room, so prefer the host socket there.
  const cfg = await getSettings();
  const socket = cfg.mode === 'host' && hostWs ? hostWs : ws;
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: 'queue_vote', id }));
  }
}

async function removeQueueItem(id) {
  const cfg = await getSettings();
  if (!cfg.room) return;
  // Optimistic local mirror update so the panel reacts immediately; the relay
  // echo (raw packet over the host socket) re-syncs authoritatively.
  const next = queue.filter((r) => r.id !== id);
  if (next.length !== queue.length) {
    queue = next;
    emitStatus();
    maybeSnapshotHostQueue();
  }
  if (hostWs && hostWs.readyState === WebSocket.OPEN) {
    hostWs.send(JSON.stringify({ type: 'queue_remove', id }));
    return;
  }
  if (relayKey) {
    fetch(`${cfg.relayOrigin}/rooms/${cfg.room}/queue-remove`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${relayKey}` },
      body: JSON.stringify({ id }),
    }).catch(() => {});
  }
}

/** Host: load a track on the music tab and make sure it actually starts.
 *  Dispatches load/rate/play, then verifies after HOST_TRACK_VERIFY_MS: if the
 *  SPA navigation didn't land on the video (or no snapshot came back), fall
 *  back to a hard navigation with YouTube Music's beforeunload handler
 *  neutralised — otherwise the track silently never loads and queue playback
 *  stalls. Idle publishes are held while loading so a mid-transition idle
 *  publish can't wipe the remaining queue on the relay. */
async function loadHostTrack(videoId) {
  // Hold idle publishes BEFORE the (potentially slow) tab setup: if the player
  // is idle right now, a hostTick publish in that window would wipe the queue.
  holdIdlePublishes(30_000);
  await ensureMusicTabs().catch(() => {});
  dispatchRemote({ actions: [{ type: 'load', videoId, play: true }, { type: 'rate', rate: 1 }, { type: 'play' }] });
  setTimeout(async () => {
    const snap = await requestSnapshot(600);
    if (!snap || snap.videoId !== videoId) {
      // SPA load failed — hard-navigate the tab with beforeunload cleared.
      const tabs = await findMusicTabs();
      if (tabs[0]) {
        if (ext.scripting && typeof ext.scripting.executeScript === 'function') {
          await ext.scripting.executeScript({
            target: { tabId: tabs[0].id },
            world: 'MAIN',
            func: () => { try { window.onbeforeunload = null; } catch {} },
          }).catch(() => {});
        }
        const u = new URL('/watch', 'https://music.youtube.com');
        u.searchParams.set('v', videoId);
        await ext.tabs.update(tabs[0].id, { url: u.toString() }).catch(() => {});
      }
    } else if (!snap.paused) {
      publishState();
    }
  }, HOST_TRACK_VERIFY_MS);
}

/** Host: plays a queue item locally — remove from queue, load, verify, publish. */
async function playQueueItem(id) {
  if (settings.mode !== 'host') throw new Error('Queue playback is host-only.');
  let item = queue.find((r) => r.id === id);
  if (!item) {
    // Local mirror may be stale (e.g. right after startup, before the first
    // relay broadcast landed): pull the authoritative packet once and retry.
    const cfg = await getSettings();
    try {
      const res = await fetchWithTimeout(stateJsonUrl(cfg.relayOrigin, cfg.room), {}, 6_000);
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && Array.isArray(data.queue)) {
          applyQueueUpdate(data);
          emitStatus();
        }
      }
    } catch { /* fall through to the not-found error below */ }
    item = queue.find((r) => r.id === id);
  }
  if (!item || !VIDEO_ID_RE.test(item.video_id)) throw new Error('That track is no longer in the queue.');
  await removeQueueItem(id);
  await loadHostTrack(item.video_id);
}

/** Host: auto-play the top queue track when the current one ends. */
async function maybeAutoPlayQueue() {
  const cfg = await getSettings();
  if (!cfg.autoPlayQueue || settings.mode !== 'host') return;
  if (autoPlayBusy) return;
  const s = lastSnapshot;
  if (!s || !s.videoId || s.ad) return;
  // Track ended. Two independent signals, either is sufficient:
  // 1. A fresh `ended` flag from content.js (set on 'ended', or when a
  //    radio-advance swap is detected in buildSnapshot). YTM radio can load
  //    the next video before our pause lands, so the near-end check below
  //    alone misses that case — the flag catches it. Fresh = within 10s.
  // 2. Fallback: a paused snapshot within ~2s of the end (content.js freezes
  //    the element on 'ended', so a finished track shows paused there).
  const endedFresh = Boolean(s.ended) && Number.isFinite(s.at) && Date.now() - s.at < 10_000;
  if (!endedFresh) {
    if (!Number.isFinite(s.duration) || s.duration <= 0) return;
    if (Math.abs(s.pos - s.duration) > 2.0) return;
    if (!s.paused) return;
  }
  // autoPlayBusy (checked above, set below synchronously) prevents a second
  // concurrent call from popping the same item twice.
  const top = queue[0];
  if (!top || !VIDEO_ID_RE.test(top.video_id)) return;
  autoPlayBusy = true;
  try {
    if (top.video_id === s.videoId) {
      await removeQueueItem(top.id);
      return;
    }
    await removeQueueItem(top.id);
    await loadHostTrack(top.video_id);
  } finally {
    setTimeout(() => { autoPlayBusy = false; }, 5_000);
  }
}

/** Host: bulk import up to 25 lines (URL / id / "Artist - Title"). */
async function bulkImportQueue(text) {
  const cfg = await getSettings();
  if (cfg.mode !== 'host') throw new Error('Bulk import is host-only.');
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, BULK_IMPORT_MAX_LINES);
  let added = 0;
  holdIdlePublishes(30_000);
  suppressHostQueueSnapshot = true;
  try {
    for (const line of lines) {
      if (queue.length + added >= QUEUE_MAX_ITEMS) break;
      const meta = await resolveTrackMeta(line);
      if (!meta) continue;
      await sendQueueAdd(meta.video_id, meta.title, meta.artist, null, 'Host');
      added += 1;
      holdIdlePublishes(30_000);
    }
  } finally {
    suppressHostQueueSnapshot = false;
    await snapshotHostQueue().catch(() => {});
    lastHostQueueSig = hostQueueSig();
  }
  return { added };
}

