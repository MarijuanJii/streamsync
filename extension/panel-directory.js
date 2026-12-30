/* StreamSync panel — public directory tab (extracted from panel.js; loaded before it, shares its global scope). */
'use strict';

let dirRooms = [];         // directory cache
let dirGenre = 'all';      // active genre filter

/* ---------- Public directory ---------- */

async function refreshDirectory() {
  const res = await send('streamsync:fetchDirectory');
  dirRooms = (res && Array.isArray(res.rooms) ? res.rooms : []) || [];
  renderDirectory();
}

function filteredDirRooms() {
  let rooms = dirRooms.filter((r) => r && r.room);
  if (dirGenre !== 'all') rooms = rooms.filter((r) => r.tag === dirGenre);
  const sort = $('dir-sort') ? $('dir-sort').value : 'popular';
  rooms = rooms.slice();
  if (sort === 'newest') {
    rooms.sort((a, b) => (b.started_at || 0) - (a.started_at || 0));
  } else {
    rooms.sort((a, b) => (b.listeners || 0) - (a.listeners || 0));
  }
  return rooms;
}

function renderDirectory() {
  // Genre pills.
  const pillRow = $('dir-pills');
  clearEl(pillRow);
  const allPill = make('button', 'genre-pill', 'All');
  allPill.type = 'button';
  if (dirGenre === 'all') allPill.classList.add('active');
  allPill.addEventListener('click', () => {
    dirGenre = 'all';
    renderDirectory();
  });
  pillRow.appendChild(allPill);
  for (const tag of Object.keys(TAG_LABELS)) {
    const pill = make('button', 'genre-pill', TAG_LABELS[tag]);
    pill.type = 'button';
    if (dirGenre === tag) pill.classList.add('active');
    pill.addEventListener('click', () => {
      dirGenre = tag;
      renderDirectory();
    });
    pillRow.appendChild(pill);
  }

  // Room rows.
  const list = $('dir-list');
  const empty = $('dir-empty');
  clearEl(list);
  const rooms = filteredDirRooms();
  empty.classList.toggle('hidden', rooms.length > 0);
  for (const r of rooms) {
    const li = make('li', 'room-item');
    li.appendChild(statusBadge(r.status));

    const main = make('div', 'room-main');
    const label = r.tag && TAG_LABELS[r.tag] ? `${r.room} · ${TAG_LABELS[r.tag]}` : r.room;
    main.appendChild(make('span', 'room-name', label));
    const bits = [];
    if (Number.isFinite(r.listeners)) bits.push(`${r.listeners} listening`);
    if (r.now_playing) bits.push(r.now_playing);
    main.appendChild(make('span', 'room-sub', bits.join(' · ') || '—'));
    li.appendChild(main);

    const joinBtn = make('button', 'secondary small', 'Join');
    joinBtn.type = 'button';
    joinBtn.addEventListener('click', async () => {
      const patch = { room: r.room, mode: 'listener' };
      if (r.relay_url && r.relay_url !== DEFAULT_RELAY_ORIGIN) patch.relayOrigin = r.relay_url;
      const res = await send('streamsync:configure', { patch });
      if (res && res.error) {
        flashStatus($('status-line'), String(res.error), true);
        return;
      }
      safeSetValue($('room-input'), r.room);
      lastEditAt.set($('room-input'), Date.now());
      if (patch.relayOrigin) {
        safeSetValue($('relay-input'), patch.relayOrigin);
        lastEditAt.set($('relay-input'), Date.now());
      }
      await refresh();
    });
    li.appendChild(joinBtn);

    list.appendChild(li);
  }
}

async function joinRandomRoom() {
  const rooms = filteredDirRooms().filter((r) => String(r.status).toLowerCase() !== 'offline');
  if (!rooms.length) return flashStatus($('status-line'), 'No rooms to join right now.', true);
  const pick = rooms[Math.floor(Math.random() * rooms.length)];
  const patch = { room: pick.room, mode: 'listener' };
  if (pick.relay_url && pick.relay_url !== DEFAULT_RELAY_ORIGIN) patch.relayOrigin = pick.relay_url;
  const res = await send('streamsync:configure', { patch });
  if (res && res.error) return flashStatus($('status-line'), String(res.error), true);
  safeSetValue($('room-input'), pick.room);
  lastEditAt.set($('room-input'), Date.now());
  await refresh();
}
