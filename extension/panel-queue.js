/* StreamSync panel — Up-Next queue (extracted from panel.js; loaded before it, shares its global scope). */
'use strict';

/* ---------- Up-Next queue ---------- */

// Signature of everything the queue DOM shows (ids, votes, order, host mode).
// renderQueue() skips the rebuild when it is unchanged, so a periodic refresh
// never destroys buttons mid-click (mousedown on ▶ / ✕, then click — the old
// per-render addEventListener wiring lost those clicks whenever a re-render
// landed in between). Clicks are handled by one delegated listener on the
// persistent #q-list container instead (see bindTabsAndLists).
let lastQueueSig = null;

function renderQueue() {
  const list = $('q-list');
  const empty = $('q-empty');
  const rows = (state && state.queue) || [];
  const isHost = activeMode() === 'host';

  // Listener gating: mirror the host's live allow_queue flag from the relay
  // packet (falls back to our own setting pre-connect). Hosts and Off mode
  // keep the add row visible exactly as before — only listeners get gated.
  const s = (state && state.settings) || {};
  const isListener = activeMode() === 'listener';
  const queueAllowed = !isListener || liveHostAllow('allow_queue', s.allowQueue);
  const addRow = $('q-add-row');
  const qNote = $('q-disabled-note');
  if (addRow) addRow.classList.toggle('hidden', !queueAllowed);
  if (qNote) qNote.classList.toggle('hidden', queueAllowed);

  const sig = JSON.stringify([isHost, rows.map((r) => [r.id, r.votes || 0])]);
  if (sig === lastQueueSig && list.children.length === rows.length) return;
  lastQueueSig = sig;

  // Preserve scroll position across the rebuild.
  const scrollTop = list.scrollTop;
  clearEl(list);
  empty.classList.toggle('hidden', rows.length > 0);

  for (const item of rows) {
    const li = make('li', 'queue-item');

    // Vote column — delegated click via data-action/data-id.
    const votes = make('div', 'queue-votes');
    const up = make('button', 'vote-btn', '▲');
    up.type = 'button';
    up.title = 'Upvote';
    up.dataset.action = 'vote';
    up.dataset.id = item.id;
    votes.appendChild(up);
    votes.appendChild(make('span', 'vote-count', String(item.votes || 0)));
    li.appendChild(votes);

    // Title / artist / added-by.
    const main = make('div', 'room-main');
    main.appendChild(make('span', 'room-name', item.title || item.video_id));
    const bits = [];
    if (item.artist) bits.push(item.artist);
    if (item.added_by) bits.push(`by ${item.added_by}`);
    main.appendChild(make('span', 'room-sub', bits.join(' · ') || '—'));
    li.appendChild(main);

    // Host-only actions — also delegated.
    if (isHost) {
      const actions = make('div', 'queue-actions');
      const playBtn = make('button', 'secondary small', '▶');
      playBtn.type = 'button';
      playBtn.title = 'Play now (removes from queue)';
      playBtn.dataset.action = 'play';
      playBtn.dataset.id = item.id;
      actions.appendChild(playBtn);

      const rmBtn = make('button', 'danger small', '✕');
      rmBtn.type = 'button';
      rmBtn.title = 'Remove from queue';
      rmBtn.dataset.action = 'remove';
      rmBtn.dataset.id = item.id;
      actions.appendChild(rmBtn);

      li.appendChild(actions);
    }

    list.appendChild(li);
  }
  list.scrollTop = scrollTop;
}

async function addQueueTrack() {
  // Mirror the live host toggle (the add row is hidden when disallowed).
  const s = (state && state.settings) || {};
  if (activeMode() !== 'host' && !liveHostAllow('allow_queue', s.allowQueue)) return;
  const input = $('q-add-input');
  const text = input.value.trim();
  if (!text) return;
  const res = await send('streamsync:queueAddText', { text });
  if (res && res.error) {
    flashStatus($('q-feedback'), String(res.error), true);
    return;
  }
  input.value = '';
  lastEditAt.set(input, Date.now());
  flashStatus($('q-feedback'), `Added “${res.title || text}” to the queue.`);
}

async function bulkImportQueue() {
  const ta = $('q-bulk');
  const btn = $('q-bulk-btn');
  const text = ta.value.trim();
  if (!text) return;
  // Loading progress: the import resolves track metadata per line, which can
  // take a while — show feedback and lock the button until it settles.
  flashStatus($('q-feedback'), 'Loading queue…');
  btn.disabled = true;
  let res;
  try {
    res = await send('streamsync:queueBulkImport', { text });
  } finally {
    btn.disabled = false;
  }
  if (res && res.error) {
    flashStatus($('q-feedback'), String(res.error), true);
    return;
  }
  ta.value = '';
  lastEditAt.set(ta, Date.now());
  const n = res && Number.isFinite(res.added) ? res.added : null;
  flashStatus($('q-feedback'), n !== null ? `Imported ${n} track(s).` : 'Bulk import done.');
}

async function importPlaylist() {
  const input = $('q-playlist-input');
  const btn = $('q-playlist-btn');
  const url = input.value.trim();
  if (!url) return;
  const replace = $('q-playlist-replace').checked;
  // Loading progress: playlist parsing + per-track metadata can take tens of
  // seconds — show feedback and lock the button until it settles.
  flashStatus($('q-feedback'), 'Loading queue…');
  btn.disabled = true;
  let res;
  try {
    res = await send('streamsync:importPlaylistUrl', { url, replace });
  } finally {
    btn.disabled = false;
  }
  if (res && res.error) {
    flashStatus($('q-feedback'), String(res.error), true);
    return;
  }
  input.value = '';
  lastEditAt.set(input, Date.now());
  const added = res && Number.isFinite(res.added) ? res.added : 0;
  const total = res && Number.isFinite(res.total) ? res.total : null;
  const bits = [];
  if (res && res.cleared) bits.push(`cleared ${res.cleared} queued track(s)`);
  bits.push(total !== null && added < total ? `queued ${added} of ${total} track(s)` : `imported ${added} track(s)`);
  if (res && res.started) bits.push('started playing the first track');
  flashStatus($('q-feedback'), `Playlist: ${bits.join(', ')}.`);
}

async function clearQueue() {
  const btn = $('q-clear');
  btn.disabled = true;
  flashStatus($('q-feedback'), 'Clearing queue…');
  let res;
  try {
    res = await send('streamsync:clearQueue', {});
  } finally {
    btn.disabled = false;
  }
  if (res && res.error) {
    flashStatus($('q-feedback'), String(res.error), true);
    return;
  }
  const n = res && Number.isFinite(res.removed) ? res.removed : 0;
  flashStatus($('q-feedback'), n ? `Cleared ${n} track(s) from the queue.` : 'Queue is already empty.');
}
