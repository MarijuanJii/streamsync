/* StreamSync panel — friends / saved-rooms tab (extracted from panel.js; loaded before it, shares its global scope). */
'use strict';

/* ---------- Friends (saved rooms) ---------- */

function statusBadge(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'live') return make('span', 'status-badge status-live', 'LIVE');
  if (s === 'ad' || s === 'ad_break') return make('span', 'status-badge status-ad', 'AD');
  return make('span', 'status-badge status-offline', 'Offline');
}

async function joinRoom(room) {
  if (!room) return;
  const res = await send('streamsync:configure', { patch: { room, mode: 'listener' } });
  if (res && res.error) {
    flashStatus($('friends-empty'), String(res.error), true);
    return;
  }
  safeSetValue($('room-input'), room);
  lastEditAt.set($('room-input'), Date.now());
  await refresh();
}

/**
 * Live status + track for the Current room row when the room is NOT saved yet:
 * host mode reads the local player snapshot (snapshotNow()), listener mode
 * reads the last relay packet — so the row shows real info immediately,
 * without waiting for a "Save Current" click. Returns 'offline' when the
 * engine is not running / connected or nothing is playing.
 */
function liveCurrentSession() {
  const st = (state && state.status) || {};
  const offline = { status: 'offline', title: null, artist: null };
  if (!st.running) return offline;

  if (activeMode() === 'host') {
    const snap = snapshotNow();
    if (!snap || !snap.videoId) return offline;
    // Same derivation the host publishes to the relay (hostStateBody).
    return {
      status: snap.ad ? 'ad_break' : snap.paused ? 'paused' : 'live',
      title: snap.title || null,
      artist: snap.artist || null,
    };
  }

  if (activeMode() === 'listener') {
    if (!st.connected) return offline;
    const packet = state && state.lastPacket;
    if (!packet) return offline;
    const s = String(packet.status || '').toLowerCase();
    if (s !== 'live' && s !== 'ad_break' && s !== 'paused') return offline;
    return {
      status: s,
      title: packet.title || null,
      artist: packet.artist || null,
    };
  }

  return offline;
}

function renderFriends() {
  const list = $('friends-list');
  const empty = $('friends-empty');
  clearEl(list);
  const s = (state && state.settings) || {};
  const rooms = (state && state.savedRooms) || [];
  const curRoom = String(s.room || '');

  // "Save Current" only makes sense while a Room ID is set.
  const saveBtn = $('save-current');
  if (saveBtn) {
    saveBtn.disabled = !curRoom;
    saveBtn.title = curRoom
      ? `Save “${curRoom}” to your Friends list`
      : 'Set a Room ID first, then save it here.';
  }

  // The current room always shows up here — in Host AND Listener mode, even
  // when idle or not saved yet — followed by the other saved rooms.
  const rows = [];
  if (curRoom) {
    const saved = rooms.find((r) => r && r.room === curRoom);
    // Not saved yet → derive status + track from the active session so the
    // Current row is live immediately instead of showing "Offline".
    const live = saved ? null : liveCurrentSession();
    rows.push({
      room: curRoom,
      relayOrigin: s.relayOrigin || (saved && saved.relayOrigin),
      status: saved ? saved.status : live.status,
      title: saved ? saved.title : live.title,
      artist: saved ? saved.artist : live.artist,
      isCurrent: true,
      isSaved: Boolean(saved),
    });
  }
  for (const r of rooms) {
    if (r && r.room === curRoom) continue; // already shown as the current row
    rows.push({ ...r, isCurrent: false, isSaved: true });
  }

  empty.classList.toggle('hidden', rows.length > 0);
  for (const r of rows) {
    const li = make('li', 'room-item');

    li.appendChild(statusBadge(r.status));

    const main = make('div', 'room-main');
    const nameEl = make('span', 'room-name', r.room);
    if (r.isCurrent) nameEl.appendChild(make('span', 'badge', 'Current'));
    main.appendChild(nameEl);
    const sub = r.title ? `${r.artist ? `${r.artist} — ` : ''}${r.title}` : 'Nothing playing';
    main.appendChild(make('span', 'room-sub', sub));
    li.appendChild(main);

    if (!r.isCurrent) {
      const joinBtn = make('button', 'secondary small', 'Join');
      joinBtn.type = 'button';
      joinBtn.addEventListener('click', () => joinRoom(r.room));
      li.appendChild(joinBtn);
    }

    if (r.isSaved) {
      const rmBtn = make('button', 'danger small', '✕');
      rmBtn.type = 'button';
      rmBtn.title = 'Remove from saved rooms';
      rmBtn.addEventListener('click', async () => {
        await send('streamsync:removeRoom', { room: r.room, relayOrigin: r.relayOrigin });
        await refresh();
      });
      li.appendChild(rmBtn);
    }

    list.appendChild(li);
  }
}
