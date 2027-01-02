/* StreamSync — Now Playing card (Modularization Pass 3): snapshot + playlist-badge
 * helpers, renderNowPlaying, progress ticker/seek bar and np-* event wiring.
 * Extracted verbatim from panel.js; loaded as a classic script before panel.js. */
'use strict';

/* ---------- now-playing state (extracted with the card below) ---------- */

let npAnchor = null;       // { videoId, pos, rate, paused, at } for progress ticking
let mutedGuess = false;    // local mute toggle guess (snapshot has no volume)

/* ---------- Now Playing card ---------- */

function snapshotNow() {
  if (state && state.snapshot && state.snapshot.videoId) return state.snapshot;
  // Listener mode before the local player answers (no YouTube Music tab yet,
  // or its content script still attaching): derive a display-only snapshot
  // from the last relay packet so Now Playing shows the host's track right
  // away instead of "Waiting for the player…". The real local snapshot takes
  // over as soon as one arrives (same videoId → no visual jump).
  if (activeMode() === 'listener' && state && state.lastPacket) {
    const p = state.lastPacket;
    if (p.video_id) {
      return {
        videoId: String(p.video_id),
        title: p.title || '',
        artist: p.artist || '',
        pos: Number(p.pos) || 0,
        duration: Number.isFinite(Number(p.duration_s)) ? Number(p.duration_s) : null,
        paused: p.is_playing === false,
        rate: 1,
        ad: String(p.status || '').toLowerCase() === 'ad_break',
        url: `https://music.youtube.com/watch?v=${encodeURIComponent(p.video_id)}`,
      };
    }
  }
  return null;
}

/* ---------- playlist badge (v2.3) ---------- */

/** True only for plain https:// YouTube playlist links we are willing to link to. */
function isSafePlaylistUrl(value) {
  try {
    const u = new URL(String(value));
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return host === 'music.youtube.com' || host === 'www.youtube.com';
  } catch {
    return false;
  }
}

/** The playlist currently advertised for the room: host mode reads state.playlist,
 *  listener mode reads the latest relay packet. Null when absent/incomplete. */
function currentPlaylist() {
  if (!state) return null;
  let title = '';
  let url = '';
  if (activeMode() === 'listener') {
    const pkt = state.lastPacket;
    if (pkt && typeof pkt.playlist_title === 'string') title = pkt.playlist_title.trim();
    if (pkt && typeof pkt.playlist_url === 'string') url = pkt.playlist_url.trim();
  } else {
    const pl = state.playlist;
    if (pl && typeof pl.title === 'string') title = pl.title.trim();
    if (pl && typeof pl.url === 'string') url = pl.url.trim();
  }
  return title && url ? { title, url } : null;
}

function renderPlaylistBadge() {
  const el = $('np-playlist');
  if (!el) return;
  const pl = currentPlaylist();
  if (!pl || !isSafePlaylistUrl(pl.url)) {
    el.classList.add('hidden');
    el.removeAttribute('href');
    el.textContent = '';
    return;
  }
  el.textContent = `Playlist: ${pl.title} ↗`;
  el.href = pl.url;
  el.classList.remove('hidden');
}

function renderNowPlaying() {
  const snap = snapshotNow();
  const titleEl = $('np-title');
  const artistEl = $('np-artist');
  const subEl = $('np-sub');
  const artEl = $('np-art');
  const adBadge = $('np-ad-badge');
  const duckBadge = $('np-duck-badge');

  renderPlaylistBadge();

  if (!snap || !snap.videoId) {
    titleEl.textContent = 'Nothing playing';
    artistEl.textContent = '';
    const pkt = state && state.lastPacket;
    if (activeMode() === 'off') subEl.textContent = 'Start a room to begin.';
    else if (activeMode() === 'listener' && pkt && String(pkt.status || '') === 'idle') {
      subEl.textContent = 'The host is not playing anything.';
    } else subEl.textContent = 'Waiting for the player…';
    artEl.classList.add('hidden');
    adBadge.classList.add('hidden');
    duckBadge.classList.toggle('hidden', !(state && state.ducking));
    $('np-autoplay-note').classList.add('hidden');
    $('np-lyrics-wrap').classList.add('hidden');
    lyricsVideoId = '';
    lyricsLines = [];
    activeLyricsIdx = -1;
    npAnchor = null;
    return;
  }

  // Re-anchor the progress ticker when the track, play/pause state, rate, or position jumps.
  const snapPaused = Boolean(snap.paused);
  const snapRate = Number(snap.rate) || 1;
  if (
    !npAnchor ||
    npAnchor.videoId !== snap.videoId ||
    npAnchor.paused !== snapPaused ||
    npAnchor.rate !== snapRate ||
    Math.abs((snap.pos || 0) - currentPos()) > 3
  ) {
    npAnchor = {
      videoId: snap.videoId,
      pos: Number(snap.pos) || 0,
      rate: Number(snap.rate) || 1,
      paused: Boolean(snap.paused),
      at: Date.now(),
    };
    if (npAnchor.videoId !== (artEl.dataset.vid || '')) mutedGuess = false;
  }

  titleEl.textContent = snap.title || 'Untitled';
  artistEl.textContent = snap.artist || '';
  const url = snap.url || `https://music.youtube.com/watch?v=${snap.videoId}`;
  subEl.textContent = url;
  artEl.dataset.vid = snap.videoId;
  // v2.4.3: thumbnail fallback — if hqdefault 404s (unavailable/private video),
  // swap to the mqdefault still instead of leaving a broken-image icon.
  artEl.onerror = () => {
    if (artEl.dataset.fb === '1') return; // both failed — keep what we have
    artEl.dataset.fb = '1';
    artEl.src = `https://i.ytimg.com/vi/${encodeURIComponent(snap.videoId)}/mqdefault.jpg`;
  };
  delete artEl.dataset.fb;
  artEl.src = `https://i.ytimg.com/vi/${encodeURIComponent(snap.videoId)}/hqdefault.jpg`;
  artEl.classList.remove('hidden');
  adBadge.classList.toggle('hidden', !snap.ad);
  duckBadge.classList.toggle('hidden', !(state && state.ducking));

  // Autoplay-block banner: content.js flags when the browser refused an
  // unattended play(); one local press of Play on the music tab lifts it.
  $('np-autoplay-note').classList.toggle('hidden', !snap.autoplayBlocked);

  $('np-playpause').textContent = snap.paused ? '▶ Play' : '⏸ Pause';
  $('np-mute').textContent = mutedGuess ? '🔇 Unmute' : '🔊 Mute';

  const snapBtn = $('np-snap');
  const drift = state && state.status ? Number(state.status.driftS) : null;
  const showSnap =
    activeMode() === 'listener' && Number.isFinite(drift) && Math.abs(drift) > 1.5;
  snapBtn.classList.toggle('hidden', !showSnap);

  // Synced lyrics: fetch/render for the current track (cached per videoId).
  $('np-lyrics-wrap').classList.remove('hidden');
  updateLyricsSearchLinks(snap);
  loadLyricsFor(snap);

  tickNowPlaying();
}

function currentPos() {
  if (!npAnchor) return 0;
  if (npAnchor.paused) return npAnchor.pos;
  return npAnchor.pos + (npAnchor.rate * (Date.now() - npAnchor.at)) / 1000;
}

function tickNowPlaying() {
  const snap = snapshotNow();
  const dur = snap && Number(snap.duration) > 0 ? Number(snap.duration) : 0;
  const pos = Math.min(currentPos(), dur || currentPos());
  $('np-time').textContent = fmtTime(pos);
  $('np-dur').textContent = dur ? fmtTime(dur) : '0:00';
  const fill = $('np-fill');
  fill.style.width = dur > 0 ? `${Math.min(100, (pos / dur) * 100)}%` : '0%';
  updateLyricHighlight(pos);
}

function npBarSeek(clientX) {
  const bar = $('np-bar');
  const snap = snapshotNow();
  if (!snap || !Number(snap.duration)) return;
  const rect = bar.getBoundingClientRect();
  const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  const seconds = frac * Number(snap.duration);
  send('streamsync:panelRemote', { actions: [{ type: 'seek', seconds }] });
  // Re-anchor locally so the bar doesn't snap back.
  if (npAnchor) {
    npAnchor.pos = seconds;
    npAnchor.at = Date.now();
  }
  tickNowPlaying();
}

function bindNowPlaying() {
  $('np-bar').addEventListener('click', (ev) => npBarSeek(ev.clientX));
  $('np-bar').addEventListener('mousemove', (ev) => {
    const snap = snapshotNow();
    const tip = $('np-tip');
    if (!snap || !Number(snap.duration)) return;
    const rect = $('np-bar').getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
    tip.textContent = fmtTime(frac * Number(snap.duration));
    tip.style.left = `${frac * 100}%`;
    tip.classList.remove('hidden');
  });
  $('np-bar').addEventListener('mouseleave', () => $('np-tip').classList.add('hidden'));

  $('np-playpause').addEventListener('click', () => {
    const snap = snapshotNow();
    if (!snap) return;
    send('streamsync:panelRemote', {
      actions: [{ type: snap.paused ? 'play' : 'pause' }],
    });
  });

  $('np-mute').addEventListener('click', () => {
    mutedGuess = !mutedGuess;
    send('streamsync:panelRemote', {
      actions: [{ type: mutedGuess ? 'mute' : 'unmute' }],
    });
    $('np-mute').textContent = mutedGuess ? '🔇 Unmute' : '🔊 Mute';
  });

  $('np-snap').addEventListener('click', async () => {
    const res = await send('streamsync:snapToHost');
    if (res && res.error) flashStatus($('np-feedback'), String(res.error), true);
    else flashStatus($('np-feedback'), 'Snapped to host.');
  });

  $('np-copy-link').addEventListener('click', async () => {
    const url = buildShortLink();
    if (!url) return flashStatus($('np-feedback'), 'Join a room first.', true);
    await copyText(url);
    flashStatus($('np-feedback'), 'Short link copied.');
  });

  $('np-copy-discord').addEventListener('click', async () => {
    const msg = buildDiscordMessage();
    if (!msg) return flashStatus($('np-feedback'), 'Join a room first.', true);
    await copyText(msg);
    flashStatus($('np-feedback'), 'Discord message copied.');
  });

  $('np-copy-obs').addEventListener('click', async () => {
    const url = buildOverlayUrl();
    if (!url) return flashStatus($('np-feedback'), 'Join a room first.', true);
    await copyText(url);
    flashStatus($('np-feedback'), 'OBS overlay URL copied.');
  });

  $('np-focus-music-tab').addEventListener('click', async () => {
    const res = await send('streamsync:focusMusicTab');
    if (res && res.error) flashStatus($('np-feedback'), String(res.error), true);
    else flashStatus($('np-feedback'), 'Switched to the YouTube Music tab — press Play there once.');
  });

  $('np-retry-play').addEventListener('click', () => {
    send('streamsync:panelRemote', { actions: [{ type: 'play' }] });
    flashStatus($('np-feedback'), 'Retry sent — playback resumes as soon as the player accepts it.');
  });
}
