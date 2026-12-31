/* StreamSync panel — bind (Modularization Pass 4): control wiring: settings/connection/tabs, directory+relay origin inputs, pin button. Extracted from
 * panel.js; loaded before it, shares its global scope. */
'use strict';


/* ---------- wiring ---------- */

function bindSettings() {
  for (const [id, key] of CHECK_SETTINGS) {
    $(id).addEventListener('change', (ev) => setSettingNow(key, ev.target.checked));
  }
  for (const [id, key] of TEXT_SETTINGS) {
    const el = $(id);
    trackEdits(el);
    el.addEventListener('input', () => setSettingDebounced(key, el.value.trim()));
  }

  $('set-tag').addEventListener('change', (ev) => setSettingNow('tag', ev.target.value));
  $('set-hints').addEventListener('change', (ev) => setSettingNow('hintsMode', ev.target.value));

  $('set-maxdur').addEventListener('change', (ev) => {
    const v = Math.max(0, Math.min(21600, Math.round(Number(ev.target.value) || 0)));
    setSettingNow('maxQueueDurationS', v);
  });

  $('set-duck').addEventListener('input', (ev) => {
    const v = Number(ev.target.value);
    $('set-duckval').textContent = `${Math.round(v * 100)}%`;
  });
  $('set-duck').addEventListener('change', (ev) => setSettingNow('duckLevel', Number(ev.target.value)));

  $('set-duck-toggle').addEventListener('click', async () => {
    const res = await send('streamsync:toggleDuck');
    if (res && res.error) flashStatus($('status-line'), String(res.error), true);
    else await refresh();
  });

  $('set-accent').addEventListener('change', (ev) => setSettingNow('accentColor', ev.target.value));
  $('set-accent-clear').addEventListener('click', () => setSettingNow('accentColor', ''));

  // v2.3.2: Save Multi-Stream — commit the three platform inputs at once and
  // push them to the relay (hostStateBody publishes `streams` on its next tick).
  const saveMulti = $('save-multi-stream');
  if (saveMulti) {
    saveMulti.addEventListener('click', async () => {
      for (const [id, key] of TEXT_SETTINGS) {
        if (!key.startsWith('stream')) continue;
        const el = $(id);
        lastEditAt.set(el, Date.now()); // keep local text through the refresh
        await setSettingNow(key, el.value.trim());
      }
      flashStatus($('status-line'), 'Multi-stream links saved.');
    });
  }

  $('vod-export').addEventListener('click', exportVod);
  $('vod-chapters').addEventListener('click', copyChapters);
  $('vod-clear').addEventListener('click', async () => {
    await send('streamsync:vodClear');
    flashStatus($('vod-feedback'), 'Setlist cleared.');
  });
}

function bindConnection() {
  const roomEl = $('room-input');
  const secretEl = $('secret-input');
  const relayEl = $('relay-input');
  for (const el of [roomEl, secretEl, relayEl]) trackEdits(el);

  relayEl.addEventListener('input', scheduleRelayValidate);

  for (const btn of document.querySelectorAll('.mode-btn')) {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  }

  $('save-apply').addEventListener('click', applyConnection);
  const openMusicBtn = $('open-music-tab');
  if (openMusicBtn) {
    openMusicBtn.addEventListener('click', async () => {
      const res = await send('streamsync:openMusicTab');
      if (res && res.error) flashStatus($('status-line'), String(res.error), true);
      else await refresh();
    });
  }
  $('listener-open-web').addEventListener('click', () => {
    window.open(buildWebListenerUrl(), '_blank', 'noopener,noreferrer');
  });
  $('stop-btn').addEventListener('click', async () => {
    const res = await send('streamsync:stop');
    if (res && !res.error) {
      state = res;
      renderAll();
    }
  });

  $('room-generate').addEventListener('click', () => {
    const bytes = new Uint8Array(5);
    crypto.getRandomValues(bytes);
    const id = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
    roomEl.value = id;
    lastEditAt.set(roomEl, Date.now());
  });

  $('secret-generate').addEventListener('click', generateSecret);
  $('perm-grant').addEventListener('click', requestPerms);

  // Enter in the room field applies.
  roomEl.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') applyConnection();
  });
}

function bindTabsAndLists() {
  for (const tab of document.querySelectorAll('.tab')) {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  }

  $('dir-sort').addEventListener('change', renderDirectory);
  $('dir-refresh').addEventListener('click', refreshDirectory);
  $('dir-random').addEventListener('click', joinRandomRoom);

  const qAdd = $('q-add-input');
  trackEdits(qAdd);
  $('q-add-btn').addEventListener('click', addQueueTrack);
  qAdd.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') addQueueTrack();
  });

  // One delegated listener for every queue row button (▲ / ▶ / ✕). Rows are
  // rebuilt on refresh, but #q-list itself is persistent — so a click always
  // lands even if a re-render happens between mousedown and click.
  $('q-list').addEventListener('click', async (ev) => {
    const btn = ev.target.closest('button[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (!id) return;
    if (btn.dataset.action === 'play') {
      const res = await send('streamsync:queuePlay', { id });
      if (res && res.error) flashStatus($('q-feedback'), String(res.error), true);
    } else if (btn.dataset.action === 'remove') {
      await send('streamsync:queueRemove', { id });
    } else if (btn.dataset.action === 'vote') {
      await send('streamsync:queueVote', { id });
    }
  });

  const qBulk = $('q-bulk');
  trackEdits(qBulk);
  $('q-bulk-btn').addEventListener('click', bulkImportQueue);

  const qPlaylist = $('q-playlist-input');
  trackEdits(qPlaylist);
  $('q-playlist-btn').addEventListener('click', importPlaylist);
  qPlaylist.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') importPlaylist();
  });

  // Host-only: wipe the whole queue (relay + saved snapshot via background).
  $('q-clear').addEventListener('click', clearQueue);

  const sugInput = $('sug-input');
  trackEdits(sugInput);
  $('sug-btn').addEventListener('click', sendSuggestion);
  sugInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') sendSuggestion();
  });
}

/* ---------- directory relay input (Fix 3) ---------- */

let dirEmptyTimer = null;

function bindDirectoryRelay() {
  const el = $('dir-relay-input');
  trackEdits(el);

  const commit = async () => {
    clearTimeout(dirEmptyTimer);
    dirEmptyTimer = null;
    const raw = el.value.trim();
    // Empty input falls back to the shared community relay (renderer.ts pattern).
    const next = raw.length === 0 ? DEFAULT_RELAY_ORIGIN : raw;
    if (el.value !== next) {
      el.value = next;
      lastEditAt.set(el, Date.now());
    }
    const cur = (state && state.settings && state.settings.directoryRelay) || '';
    if (cur !== next) await setSettingNow('directoryRelay', next);
  };

  el.addEventListener('input', () => {
    clearTimeout(dirEmptyTimer);
    dirEmptyTimer = null;
    if (el.value.trim().length === 0) {
      dirEmptyTimer = setTimeout(commit, 400);
    }
  });
  el.addEventListener('change', commit);
  el.addEventListener('blur', commit);
}

/* ---------- relay origin input: empty → default restore (Fix 3, mirrors directory relay) ---------- */

let relayEmptyTimer = null;

function bindRelayOrigin() {
  const el = $('relay-input');
  // trackEdits(el) already runs in bindConnection().

  const commit = async () => {
    clearTimeout(relayEmptyTimer);
    relayEmptyTimer = null;
    const raw = el.value.trim();
    // Empty input falls back to the shared community relay (same as directory relay).
    const next = raw.length === 0 ? DEFAULT_RELAY_ORIGIN : raw;
    if (el.value !== next) {
      el.value = next;
      lastEditAt.set(el, Date.now());
    }
    const cur = (state && state.settings && state.settings.relayOrigin) || '';
    if (cur !== next) await setSettingNow('relayOrigin', next);
  };

  el.addEventListener('input', () => {
    clearTimeout(relayEmptyTimer);
    relayEmptyTimer = null;
    if (el.value.trim().length === 0) {
      relayEmptyTimer = setTimeout(commit, 400);
    }
  });
  el.addEventListener('change', commit);
  el.addEventListener('blur', commit);
}

/* ---------- header actions: Pin (Fix 5) ---------- */

function bindPinButton() {
  $('pin-btn').addEventListener('click', async () => {
    try {
      if (ext.sidebarAction && typeof ext.sidebarAction.open === 'function') {
        await ext.sidebarAction.open();
        return;
      }
    } catch { /* sidebar unavailable — fall back to a popup window */ }
    try {
      await ext.windows.create({
        url: ext.runtime.getURL('panel.html'),
        type: 'popup',
        width: 420,
        height: 760,
      });
    } catch (err) {
      flashStatus($('status-line'), `Pin failed: ${String(err.message || err)}`, true);
    }
  });
}
