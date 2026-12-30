/* StreamSync side panel — Session History card + autoplay hint: signature guard,
 * renderSessionHistory, updateAutoplayHint and the Copy/Clear controls. Extracted
 * from panel.js; loaded as a classic script before panel.js. */
'use strict';

/* ---------- Session History + autoplay hint (v2.3) ---------- */

// Signature guard so periodic refreshes never rebuild the list mid-interaction.
let lastSessionSig = null;

/** Renders the Session History card (host + listener). Newest-first. */
function renderSessionHistory() {
  const list = $('sh-list');
  const empty = $('sh-empty');
  const rows = (state && state.sessionHistory) || [];
  empty.classList.toggle('hidden', rows.length > 0);

  const sig = JSON.stringify(rows.map((r) => [r.videoId, r.title, r.artist]));
  if (sig === lastSessionSig && list.children.length === rows.length) return;
  lastSessionSig = sig;

  clearEl(list);
  for (const item of rows) {
    const title = item.title || item.videoId;
    const li = make('li', null, item.artist ? `${item.artist} — ${title}` : title);
    list.appendChild(li);
  }
}

/** Shows the "turn off YouTube Autoplay" hint while YTM's own Up-Next autoplay
 *  toggle is on (host mode only — snapshots come from the hosted tab). */
function updateAutoplayHint() {
  const hint = $('q-autoplay-hint');
  if (!hint) return;
  const snap = state && state.snapshot;
  const on = activeMode() === 'host' && Boolean(snap && snap.ytAutoplayOn);
  hint.classList.toggle('hidden', !on);
}

/* Session History card controls (Copy Tracklist / Clear) — extracted from
 * bindTabsAndLists in panel.js. */
function bindSessionHistoryControls() {
  // v2.3: Session History — Copy Tracklist / Clear.
  $('sh-copy-btn').addEventListener('click', async () => {
    const rows = (state && state.sessionHistory) || [];
    if (rows.length === 0) return flashStatus($('q-feedback'), 'Nothing played yet this session.', true);
    // Chronological order (oldest first) — the list itself is newest-first.
    // Line format matches the Web PWA export: "Artist - Title" (title alone
    // when the artist is unknown).
    const lines = rows.slice().reverse().map((item) => {
      const title = item.title || item.videoId;
      return item.artist ? `${item.artist} - ${title}` : title;
    });
    const ok = await copyText(lines.join('\n'));
    flashStatus($('q-feedback'), ok ? 'Tracklist copied.' : 'Copy failed.', !ok);
  });

  $('sh-clear-btn').addEventListener('click', async () => {
    await send('streamsync:sessionHistoryClear');
    if (state) state.sessionHistory = [];
    lastSessionSig = null;
    renderSessionHistory();
    flashStatus($('q-feedback'), 'Session history cleared.');
  });
}
