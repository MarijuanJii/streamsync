/* StreamSync — Settings + status rendering (Modularization Pass 3): tag select,
 * renderSettings, VOD export/copy-chapters, connection pill + status line.
 * Extracted verbatim from panel.js; loaded as a classic script before panel.js. */
'use strict';

/* ---------- room tag labels (shared with panel-directory.js) ---------- */

const TAG_LABELS = {
  chill: '🎧 Chill',
  lofi: '📚 Lo-fi / Study',
  synthwave: '🌆 Synthwave',
  hiphop: '🎤 Hip-Hop',
  pop: '✨ Pop',
  rock: '🎸 Rock',
  metal: '🤘 Metal',
  electronic: '🎛️ Electronic',
  indie: '🌿 Indie',
  jazz: '🎷 Jazz / Soul',
  classical: '🎻 Classical',
  gaming: '🎮 Gaming / OST',
  phonk: '🔊 Phonk / Bass',
  variety: '🎲 Variety',
};

function buildTagSelect() {
  const sel = $('set-tag');
  clearEl(sel);
  for (const [tag, label] of Object.entries(TAG_LABELS)) {
    const opt = make('option', null, label);
    opt.value = tag;
    sel.appendChild(opt);
  }
}

function renderSettings() {
  const s = (state && state.settings) || {};

  safeSetValue($('room-input'), s.room || '');
  safeSetValue($('relay-input'), s.relayOrigin || DEFAULT_RELAY_ORIGIN);
  safeSetValue($('dir-relay-input'), s.directoryRelay || DEFAULT_RELAY_ORIGIN);

  for (const [id, key] of CHECK_SETTINGS) safeSetChecked($(id), s[key]);
  for (const [id, key] of TEXT_SETTINGS) safeSetValue($(id), s[key] || '');

  safeSetValue($('set-tag'), s.tag || 'variety');
  const hintsMode = s.hintsMode || 'on';
  safeSetValue($('set-hints'), hintsMode);
  document.body.dataset.hints = hintsMode;
  applyHintTitles(hintsMode);

  const hintsBtn = $('hints-btn');
  if (hintsBtn) {
    const label = hintsMode.charAt(0).toUpperCase() + hintsMode.slice(1);
    hintsBtn.title = `Hints: ${label} — click to cycle On → Hover → Off`;
    hintsBtn.classList.toggle('dim', hintsMode === 'off');
  }

  // Role-specific nickname copy: say who sees the name and where it shows up.
  const nickHint = $('nickname-hint');
  if (nickHint) {
    const mode = activeMode();
    nickHint.textContent = mode === 'host'
      ? 'Listeners see this name next to your suggestions, queue adds, and reactions in the room.'
      : mode === 'listener'
        ? 'The host and other listeners see this name next to your suggestions and queue adds.'
        : 'Shown to others in the room next to your suggestions and queue adds.';
  }

  const maxdur = $('set-maxdur');
  if (!isProtected(maxdur)) {
    const v = Number(s.maxQueueDurationS);
    const str = Number.isFinite(v) && v > 0 ? String(v) : '0';
    if (maxdur.value !== str) maxdur.value = str;
  }

  const duck = $('set-duck');
  const level = Number.isFinite(Number(s.duckLevel)) ? Number(s.duckLevel) : 0.3;
  safeSetValue(duck, String(level));
  $('set-duckval').textContent = `${Math.round(level * 100)}%`;

  const accent = $('set-accent');
  const ac = String(s.accentColor || '');
  if (/^#[0-9a-fA-F]{6}$/.test(ac) && !isProtected(accent)) accent.value = ac;
}

async function exportVod() {
  const res = await send('streamsync:vodExport');
  if (!res || !res.json) return flashStatus($('vod-feedback'), 'Nothing recorded yet.', true);
  const blob = new Blob([res.json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = make('a');
  a.href = url;
  a.download = 'setlist.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  flashStatus($('vod-feedback'), 'setlist.json exported.');
}

async function copyChapters() {
  const res = await send('streamsync:vodExport');
  const chapters = res && res.chapters ? String(res.chapters) : '';
  if (!chapters.trim()) return flashStatus($('vod-feedback'), 'Nothing recorded yet.', true);
  await copyText(chapters);
  flashStatus($('vod-feedback'), 'YouTube chapters copied.');
}

function renderConnPill() {
  const pill = $('conn-pill');
  const st = (state && state.status) || {};
  const mode = activeMode();
  pill.classList.remove('pill-on', 'pill-err', 'pill-off');
  if (mode === 'off' || !st.running) {
    pill.textContent = 'Off';
    pill.classList.add('pill-off');
  } else if (st.error) {
    pill.textContent = 'Error';
    pill.classList.add('pill-err');
  } else if (st.connected) {
    pill.textContent = mode === 'host' ? 'Hosting' : 'Live';
    pill.classList.add('pill-on');
  } else {
    pill.textContent = 'Connecting…';
    pill.classList.add('pill-off');
  }
}

function renderStatusLine() {
  const st = (state && state.status) || {};
  const s = (state && state.settings) || {};
  const line = $('status-line');
  if (st.error) {
    const errEl = $('error-line');
    errEl.textContent = String(st.error);
    errEl.classList.remove('hidden');
  } else {
    $('error-line').classList.add('hidden');
  }
  const bits = [];
  if (s.mode && s.mode !== 'off') bits.push(s.mode === 'host' ? 'Hosting' : 'Listening');
  if (s.room) bits.push(`room ${s.room}`);
  if (Number.isFinite(st.listeners)) bits.push(`${st.listeners} listener(s)`);
  if (Number.isFinite(st.driftS)) bits.push(`drift ${st.driftS >= 0 ? '+' : ''}${st.driftS.toFixed(1)}s`);
  if (st.transport) bits.push(st.transport);
  line.textContent = bits.join(' · ');

  const noteEl = $('dir-note');
  const note = String((state && state.directoryNote) || '');
  if (note) {
    noteEl.textContent = note;
    noteEl.classList.remove('hidden');
  } else {
    noteEl.classList.add('hidden');
  }

  // No YouTube Music tab to read playback from (host) or play through
  // (listener) → offer a manual opener.
  const musicNote = $('music-tab-note');
  if (musicNote) {
    const missing = Boolean(st.musicTabMissing);
    musicNote.classList.toggle('hidden', !missing);
    if (missing) {
      const hint = musicNote.querySelector('.ss-hint');
      if (hint) {
        hint.textContent = activeMode() === 'listener'
          ? 'Listening needs a YouTube Music tab to play through — none is open.'
          : 'Hosting needs a YouTube Music tab to read playback from — none is open.';
      }
    }
  }
}
