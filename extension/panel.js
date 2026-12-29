/* StreamSync panel — pure DOM (createElement/textContent only). */
'use strict';

/* Cross-browser extension API handle: Firefox exposes `browser` natively;
 * Chromium MV3 also exposes a promise-based `browser`, but fall back to
 * `chrome` so storage / tabs / runtime / action APIs behave identically. */
const ext = globalThis.browser ?? globalThis.chrome;

const SHORT_LINK_BASE = 'https://streamsync-web.streamsync-app.workers.dev/r/';
const WEB_ORIGIN = 'https://streamsync-web.streamsync-app.workers.dev';
const DEFAULT_RELAY_ORIGIN = 'https://streamsync-relay.streamsync-app.workers.dev';
const OPTIONAL_ORIGINS = ['http://localhost/*', 'http://127.0.0.1/*'];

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

const CORE_REACTIONS = ['🔥', '❤️', '💀', '😭', '😂', '🫡', '🤯', '💃', '🎶'];
const DESKTOP_REACTIONS = ['🎧', '💿', '⚡'];
const MEME_REACTIONS = ['🐸', '🤡', '🗿', '👀', '🧢', '🗑️', '🐐'];
const SPICY_REACTIONS = ['🍆', '🍑', '💦'];

/* ---------- tiny DOM helpers ---------- */

const $ = (id) => document.getElementById(id);

function make(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function clearEl(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  const mm = String(h > 0 ? m % 60 : m);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for popup clipboard restrictions.
    try {
      const ta = make('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

function send(type, extra) {
  return ext.runtime.sendMessage({ type, ...(extra || {}) });
}

/* ---------- focus guard: never clobber user typing ---------- */

const lastEditAt = new Map(); // element -> timestamp of last user input

function trackEdits(el) {
  el.addEventListener('input', () => lastEditAt.set(el, Date.now()));
  el.addEventListener('change', () => lastEditAt.set(el, Date.now()));
}

function isProtected(el) {
  if (!el) return true;
  if (document.activeElement === el) return true;
  const t = lastEditAt.get(el);
  return typeof t === 'number' && Date.now() - t < 1500;
}

/** Set an input's value only when the user is not typing into it. */
function safeSetValue(el, value) {
  if (!el || isProtected(el)) return false;
  const str = value === null || value === undefined ? '' : String(value);
  if (el.value !== str) el.value = str;
  return true;
}

function safeSetChecked(el, checked) {
  if (!el) return;
  const want = Boolean(checked);
  if (el.checked !== want) el.checked = want;
}

/* ---------- app state ---------- */

let state = null;          // last getState payload
let npAnchor = null;       // { videoId, pos, rate, paused, at } for progress ticking
let mutedGuess = false;    // local mute toggle guess (snapshot has no volume)
let refreshTimer = null;
let lastRefreshAt = 0;

/* ---------- optional-permission banner (localhost relays) ---------- */

function isLocalhostOrigin(origin) {
  try {
    const u = new URL(origin);
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

async function updatePermBanner() {
  const banner = $('perm-banner');
  if (!banner) return;
  const relay = safeValue($('relay-input'), state && state.settings ? state.settings.relayOrigin : '');
  if (!isLocalhostOrigin(relay)) {
    banner.classList.add('hidden');
    return;
  }
  let granted = false;
  try {
    granted = await ext.permissions.contains({ origins: OPTIONAL_ORIGINS });
  } catch {
    granted = true; // non-Firefox: permissions API unavailable, assume fine.
  }
  banner.classList.toggle('hidden', granted);
}

async function requestPerms() {
  try {
    const ok = await ext.permissions.request({ origins: OPTIONAL_ORIGINS });
    if (ok) {
      $('perm-banner').classList.add('hidden');
      flashStatus($('status-line'), 'Local relay permissions granted.');
    }
  } catch {
    flashStatus($('status-line'), 'Could not request permissions.', true);
  }
}

function safeValue(el, fallback) {
  if (!el) return fallback;
  return el.value.trim();
}

/* ---------- misc UI helpers ---------- */

let flashTimer = null;
function flashStatus(el, text, isError) {
  if (!el) return;
  el.textContent = text;
  el.style.color = isError ? 'var(--danger)' : '';
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    el.textContent = '';
    el.style.color = '';
  }, 4000);
}

function switchTab(name) {
  for (const tab of document.querySelectorAll('.tab')) {
    tab.classList.toggle('active', tab.dataset.tab === name);
  }
  for (const panel of document.querySelectorAll('.tab-panel')) {
    const on = panel.id === `tab-${name}`;
    panel.classList.toggle('active', on);
    panel.classList.toggle('hidden', !on);
  }
  if (name === 'directory') refreshDirectory();
}

/* v2.4: the background saves a panelTab preference during web-PWA handoff
 * (always 'now' — open on Now Playing in Listener mode). Apply it once, on
 * the first state payload, so the panel opens where the user expects. */
const PANEL_TABS = ['now', 'friends', 'directory', 'queue', 'settings'];
let panelTabApplied = false;
function applyPanelTabPref() {
  if (panelTabApplied || !state || !state.settings) return;
  const pref = state.settings.panelTab;
  if (PANEL_TABS.includes(pref)) {
    panelTabApplied = true;
    switchTab(pref);
  }
}

/* ---------- share links (mirror web/app.js buildRoomUrl) ---------- */

function currentRoom() {
  return (state && state.settings && state.settings.room) || safeValue($('room-input'), '');
}

function currentRelay() {
  const r = (state && state.settings && state.settings.relayOrigin) || safeValue($('relay-input'), '');
  return r || DEFAULT_RELAY_ORIGIN;
}

function buildShortLink() {
  const room = currentRoom();
  if (!room) return '';
  let url = `${SHORT_LINK_BASE}${encodeURIComponent(room)}`;
  const relay = currentRelay();
  if (relay && relay !== DEFAULT_RELAY_ORIGIN) {
    url += `?relay=${encodeURIComponent(relay)}`;
  }
  return url;
}

function buildDiscordMessage() {
  const room = currentRoom();
  const url = buildShortLink();
  if (!room || !url) return '';
  return `🎧 **StreamSync — Room: ${room}** — Listen in sync (iOS / Android / Web / Desktop): ${url}`;
}

function buildWebListenerUrl() {
  const room = currentRoom();
  const relay = currentRelay();
  const u = new URL(WEB_ORIGIN);
  if (room) u.searchParams.set("room", room);
  if (relay && relay !== DEFAULT_RELAY_ORIGIN) u.searchParams.set("relay", relay);
  return u.toString();
}

function buildOverlayUrl() {
  const room = currentRoom();
  if (!room) return '';
  let url = `${WEB_ORIGIN}/overlay.html?room=${encodeURIComponent(room)}`;
  const relay = currentRelay();
  if (relay && relay !== DEFAULT_RELAY_ORIGIN) {
    url += `&relay=${encodeURIComponent(relay)}`;
  }
  return url;
}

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

/* ---------- Synced lyrics (LRCLIB) ---------- */

const LRCLIB_ORIGIN = 'https://lrclib.net';
const LYRIC_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const lyricsCache = new Map(); // videoId -> [{t,text}] | null (null = no synced lyrics)
let lyricsVideoId = '';        // videoId the rendered lyrics belong to
let lyricsLines = [];          // parsed lines for the current track
let activeLyricsIdx = -1;

/** Parse LRC text into [{ t, text }] sorted by timestamp; null when empty. */
function parseLrc(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const lines = [];
  const timeRe = /\[(\d{1,3}):(\d{1,2}(?:\.\d{1,3})?)\]/g;
  for (const rawLine of raw.split(/\r?\n/)) {
    timeRe.lastIndex = 0;
    let m;
    let lastT = null;
    let textStart = -1;
    while ((m = timeRe.exec(rawLine)) !== null) {
      lastT = parseInt(m[1], 10) * 60 + parseFloat(m[2]);
      textStart = m.index + m[0].length;
    }
    if (lastT === null) continue; // metadata tag like [ar:Artist] or plain text
    lines.push({ t: lastT, text: rawLine.slice(textStart).trim() });
  }
  if (!lines.length) return null;
  lines.sort((a, b) => a.t - b.t);
  return lines;
}

/* YouTube titles/artists are often cluttered ("Song (Official Video)",
 * "Artist - Topic"), which breaks LRCLIB exact-match lookups. Strip the
 * common noise before querying; fall back to the raw string if cleanup
 * empties it. */
function cleanTitleForLrclib(raw) {
  const cleaned = String(raw || '')
    .replace(/\s*[([][^)\]]*\b(?:official|video|audio|lyrics?|visuali[sz]er|mv|remaster(?:ed)?|explicit|hd|hq|4k|feat\.?|ft\.)\b[^)\]]*[)\]]/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || String(raw || '').trim();
}

function cleanArtistForLrclib(raw) {
  return String(raw || '').replace(/\s*[-–—]\s*Topic\s*$/i, '').trim();
}

/** Fetch synced lyrics for a track from LRCLIB (exact get, then search). */
async function fetchLyricsFromLrclib(p) {
  const title = cleanTitleForLrclib(p && p.title);
  if (!title) return null;
  const artist = cleanArtistForLrclib(p && p.artist);
  try {
    const getUrl = new URL(LRCLIB_ORIGIN + '/api/get');
    getUrl.searchParams.set('track_name', title);
    if (artist) getUrl.searchParams.set('artist_name', artist);
    let res = await fetch(getUrl.toString());
    if (res.ok) {
      const data = await res.json();
      const lines = parseLrc(data && data.syncedLyrics);
      if (lines) return lines;
    }
    // Fallback: free-text search — take the first result with synced lyrics.
    const searchUrl = new URL(LRCLIB_ORIGIN + '/api/search');
    searchUrl.searchParams.set('q', artist ? artist + ' ' + title : title);
    res = await fetch(searchUrl.toString());
    if (!res.ok) return null;
    const results = await res.json();
    if (Array.isArray(results)) {
      for (const r of results) {
        const lines = parseLrc(r && r.syncedLyrics);
        if (lines) return lines;
      }
    }
  } catch { /* network or parse failure — this track just has no lyrics */ }
  return null;
}

/** Load + render lyrics for the current snapshot, cached in memory per videoId. */
function loadLyricsFor(snap) {
  const videoId = snap && snap.videoId;
  const title = (snap && snap.title ? String(snap.title) : "").trim();
  const artist = (snap && snap.artist ? String(snap.artist) : "").trim();
  if (!videoId || !LYRIC_VIDEO_ID_RE.test(videoId)) return;
  // Wait until real track metadata arrives so an early blank title never caches a false miss.
  if (!title || title === "Untitled" || title === "Loading track…") return;
  const cacheKey = `${videoId}:${title}:${artist}`;
  if (lyricsVideoId === cacheKey) return;
  lyricsVideoId = cacheKey;
  const cached = lyricsCache.get(cacheKey);
  if (cached !== undefined) {
    renderLyrics(cached);
    return;
  }
  lyricsCache.set(cacheKey, null);
  fetchLyricsFromLrclib(snap).then((lines) => {
    lyricsCache.set(cacheKey, lines);
    if (lyricsVideoId === cacheKey) renderLyrics(lines);
  }).catch(() => { /* ignore */ });
}

/** Render parsed lyrics into the Now Playing card; keep search row visible. */
function renderLyrics(lines) {
  lyricsLines = Array.isArray(lines) ? lines : [];
  activeLyricsIdx = -1;
  const body = $('np-lyrics-body');
  clearEl(body); // textContent-only rendering (no innerHTML)
  for (const line of lyricsLines) {
    const div = make('div', 'lyric-line');
    div.textContent = line.text || '\u00A0'; // keep height for instrumental gaps
    body.appendChild(div);
  }
  body.classList.toggle('hidden', lyricsLines.length === 0);
}

/** Point the "Find Lyrics" fallback links at the current track. */
function updateLyricsSearchLinks(snap) {
  const query = encodeURIComponent(
    [snap && snap.artist, snap && snap.title].filter(Boolean).join(' '),
  );
  const genius = $('np-lyrics-genius');
  const web = $('np-lyrics-web');
  if (genius && query) genius.href = `https://genius.com/search?q=${query}`;
  if (web && query) web.href = `https://duckduckgo.com/?q=${query}%20lyrics`;
}

/** Highlight the lyrics line matching playback position `pos` (seconds). */
function updateLyricHighlight(pos) {
  const lines = lyricsLines;
  if (!lines.length || typeof pos !== 'number') return;
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].t <= pos + 0.25) idx = i;
    else break;
  }
  if (idx === activeLyricsIdx) return;
  const body = $('np-lyrics-body');
  const kids = body.children;
  if (activeLyricsIdx >= 0 && kids[activeLyricsIdx]) {
    kids[activeLyricsIdx].classList.remove('active');
  }
  activeLyricsIdx = idx;
  if (idx < 0 || !kids[idx]) return;
  const lineEl = kids[idx];
  lineEl.classList.add('active');
  // Keep the active line in view inside the scrollable lyrics body.
  const top = lineEl.offsetTop - body.offsetTop;
  if (top < body.scrollTop || top > body.scrollTop + body.clientHeight - 28) {
    body.scrollTop = Math.max(0, top - body.clientHeight / 2);
  }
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

/* ---------- reactions ---------- */

function renderReactions() {
  const row = $('react-row');
  clearEl(row);
  const mode = activeMode();
  const spicyOn = Boolean(state && state.settings && state.settings.allowSpicyEmotes);
  const tiers = [CORE_REACTIONS];
  if (mode === 'host') tiers.push(DESKTOP_REACTIONS);
  tiers.push(MEME_REACTIONS);
  if (spicyOn) tiers.push(SPICY_REACTIONS);
  for (const tier of tiers) {
    for (const emoji of tier) {
      const btn = make('button', 'react-btn', emoji);
      btn.type = 'button';
      btn.title = `React ${emoji}`;
      btn.addEventListener('click', () => {
        send('streamsync:react', { emoji }).then((res) => {
          if (res && res.error) flashStatus($('np-feedback'), String(res.error), true);
        });
      });
      row.appendChild(btn);
    }
  }
}

/* ---------- Suggestions ---------- */

/**
 * Live host-toggle mirroring: in listener mode the relay packet carries the
 * host's current allow_suggestions / allow_queue flags, so gate the UI on
 * those (they update as the host flips the switches). Fall back to our own
 * settings when no packet is available yet (host mode, or pre-connect).
 */
function liveHostAllow(key, fallback) {
  const pk = state && state.lastPacket;
  if (pk && typeof pk[key] === 'boolean') return pk[key];
  return Boolean(fallback);
}

function renderSuggestions() {
  // Listener view: show the suggest input only when the host allows it,
  // otherwise explain why the card is inert. (Host-only list visibility is
  // handled by the .host-only / .listener-only classes in renderModeUI.)
  const s = (state && state.settings) || {};
  const allowed = liveHostAllow('allow_suggestions', s.allowSuggestions);
  const note = $('sug-disabled-note');
  const formRow = $('sug-form-row');
  if (note) note.classList.toggle('hidden', allowed);
  if (formRow) formRow.classList.toggle('hidden', !allowed);

  const list = $('sug-list');
  const empty = $('sug-empty');
  clearEl(list);
  const rows = (state && state.suggestions) || [];
  empty.classList.toggle('hidden', rows.length > 0);
  for (const s of rows) {
    const li = make('li', 'sug-item');
    const main = make('div', 'room-main');
    main.appendChild(make('span', 'room-name', s.title || s.video_id));
    const bits = [];
    if (s.sender) bits.push(`from ${s.sender}`);
    main.appendChild(make('span', 'room-sub', bits.join(' · ') || '—'));
    li.appendChild(main);

    const okBtn = make('button', 'secondary small', '✓ Play');
    okBtn.type = 'button';
    okBtn.title = 'Approve and play now';
    okBtn.addEventListener('click', async () => {
      const res = await send('streamsync:resolveSuggestion', { id: s.id });
      if (res && res.error) flashStatus($('q-feedback'), String(res.error), true);
    });
    li.appendChild(okBtn);

    const noBtn = make('button', 'danger small', '✕');
    noBtn.type = 'button';
    noBtn.title = 'Dismiss';
    noBtn.addEventListener('click', () => send('streamsync:dismissSuggestion', { id: s.id }));
    li.appendChild(noBtn);

    list.appendChild(li);
  }
}

async function sendSuggestion() {
  // Mirror the live host toggle as a belt-and-braces guard (the form row is
  // hidden when disallowed, but Enter-key races could still slip through).
  const s = (state && state.settings) || {};
  if (!liveHostAllow('allow_suggestions', s.allowSuggestions)) return;
  const input = $('sug-input');
  const query = input.value.trim();
  if (!query) return;
  const res = await send('streamsync:suggest', { query });
  if (res && res.error) {
    flashStatus($('sug-feedback'), String(res.error), true);
    return;
  }
  input.value = '';
  lastEditAt.set(input, Date.now());
  flashStatus($('sug-feedback'), 'Suggestion sent to the host.');
}

/* ---------- Host / Listener / Interface settings ---------- */

const TEXT_SETTINGS = [
  ['set-discord', 'discordUrl'],
  ['set-stream', 'streamUrl'],
  ['set-webhook', 'webhookUrl'],
  ['set-nickname', 'nickname'],
];

const CHECK_SETTINGS = [
  ['stream-mode', 'streamMode'],
  ['set-saverelay', 'saveRelay'],
  ['set-listed', 'listed'],
  ['set-allow-suggestions', 'allowSuggestions'],
  ['set-allow-queue', 'allowQueue'],
  ['set-spicy', 'allowSpicyEmotes'],
  ['set-syncvol', 'syncHostVolume'],
  ['set-vod', 'recordVod'],
  ['set-followvol', 'followHostVolume'],
  ['q-autoplay', 'autoPlayQueue'],
  ['set-hide-setup', 'hideSetupOverlay'],
];

const debounceTimers = new Map(); // key -> timer

function setSettingDebounced(key, value) {
  clearTimeout(debounceTimers.get(key));
  debounceTimers.set(
    key,
    setTimeout(async () => {
      const res = await send('streamsync:setSetting', { key, value });
      if (res && res.error) flashStatus($('status-line'), String(res.error), true);
      else await refresh();
    }, 600),
  );
}

async function setSettingNow(key, value) {
  const res = await send('streamsync:setSetting', { key, value });
  if (res && res.error) flashStatus($('status-line'), String(res.error), true);
  else await refresh();
}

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

/* ---------- render everything ---------- */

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

let lastReactionSig = '';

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

function renderAll() {
  renderConnPill();
  renderStatusLine();
  renderModeUI();
  renderSettings();
  renderNowPlaying();
  renderFriends();
  renderQueue();
  renderSessionHistory();
  updateAutoplayHint();
  renderSuggestions();

  const s = (state && state.settings) || {};
  const sig = `${activeMode()}|${Boolean(s.allowSpicyEmotes)}`;
  if (sig !== lastReactionSig) {
    lastReactionSig = sig;
    renderReactions();
  }
  if (dirRooms.length || !$('dir-list').childElementCount) renderDirectory();
  updatePermBanner();
}

let pendingRefresh = false;
async function refresh(force) {
  const now = Date.now();
  if (!force && now - lastRefreshAt < 300) {
    if (!pendingRefresh) {
      pendingRefresh = true;
      setTimeout(() => {
        pendingRefresh = false;
        refresh(true);
      }, 320);
    }
    return;
  }
  lastRefreshAt = now;
  try {
    const res = await send('streamsync:getState');
    if (res && !res.error) {
      state = res;
      applyPanelTabPref();
      renderAll();
    }
  } catch {
    /* background not ready yet */
  }
}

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

  $('save-current').addEventListener('click', async () => {
    const res = await send('streamsync:saveRoom');
    if (res && res.error) flashStatus($('friends-empty'), String(res.error), true);
    else {
      flashStatus($('friends-empty'), 'Room saved.');
      await refresh();
    }
  });
  $('refresh-rooms').addEventListener('click', async () => {
    await send('streamsync:refreshRooms');
    await refresh();
  });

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

  const sugInput = $('sug-input');
  trackEdits(sugInput);
  $('sug-btn').addEventListener('click', sendSuggestion);
  sugInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') sendSuggestion();
  });
}

/* ---------- hints: 3-state toggle + title tooltips (Fix 2) ---------- */

const HINT_MODES = ['on', 'hover', 'off'];

/**
 * In "off" mode, suppress the native title tooltips on setting hints too
 * (On/Hover keep them). Original titles are stashed and restored.
 *
 * Additionally, mirror every .ss-hint's textContent as a native title on its
 * control wrapper (.field / .check / .row, else the parent element) whenever
 * hintsMode is 'on' or 'hover', so hovering ANY field, label, input, or
 * checkbox shows the full explanation tooltip. Titles we set are marked with
 * data-ss-hint-title and removed again in 'off' mode (pre-existing titles on
 * unrelated elements are never touched).
 */
function applyHintTitles(mode) {
  for (const el of document.querySelectorAll(".hint[title], .hint[data-title-stash], .hint[data-ss-tooltip]")) {
    if (!el.hasAttribute("data-title-stash") && el.hasAttribute("title")) {
      el.setAttribute("data-title-stash", el.getAttribute("title"));
    }
    if (mode === "on" && el.hasAttribute("data-title-stash")) {
      el.setAttribute("title", el.getAttribute("data-title-stash"));
    } else {
      el.removeAttribute("title");
    }
    if (mode === "hover" && el.hasAttribute("data-title-stash")) {
      el.setAttribute("data-ss-tooltip", el.getAttribute("data-title-stash"));
    } else {
      el.removeAttribute("data-ss-tooltip");
    }
  }

  const wantsHoverTip = mode === "hover";
  for (const hint of document.querySelectorAll(".ss-hint")) {
    const target = hint.closest(".setting-group, .field, .check, .row");
    if (!target || target.classList.contains("card")) continue;
    target.removeAttribute("title");
    target.removeAttribute("data-ss-hint-title");
    const text = (hint.textContent || "").trim();
    if (wantsHoverTip && text) {
      target.setAttribute("data-ss-tooltip", text);
    } else {
      target.removeAttribute("data-ss-tooltip");
    }
  }

  const tip = $("ss-tooltip");
  if (tip && mode !== "hover") tip.classList.add("hidden");
}

function bindCustomTooltips() {
  const tip = $("ss-tooltip");
  if (!tip) return;
  let activeEl = null;

  const positionTip = (ev) => {
    if (tip.classList.contains("hidden")) return;
    const pad = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = tip.getBoundingClientRect();
    let x = ev.clientX + 12;
    let y = ev.clientY + 14;
    if (x + rect.width + pad > vw) x = Math.max(pad, vw - rect.width - pad);
    if (y + rect.height + pad > vh) y = Math.max(pad, ev.clientY - rect.height - 10);
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  };

  document.addEventListener("pointerover", (ev) => {
    if (document.body.dataset.hints !== "hover") return;
    const el = ev.target && ev.target.closest ? ev.target.closest("[data-ss-tooltip]") : null;
    if (!el) return;
    const text = el.getAttribute("data-ss-tooltip");
    if (!text) return;
    activeEl = el;
    tip.textContent = text;
    tip.classList.remove("hidden");
    positionTip(ev);
  });

  document.addEventListener("pointermove", positionTip);

  document.addEventListener("pointerout", (ev) => {
    if (!activeEl) return;
    const next = ev.relatedTarget && ev.relatedTarget.closest ? ev.relatedTarget.closest("[data-ss-tooltip]") : null;
    if (next !== activeEl) {
      activeEl = null;
      tip.classList.add("hidden");
    }
  });
}

function bindHintsButton() {
  $('hints-btn').addEventListener('click', () => {
    const cur = (state && state.settings && state.settings.hintsMode)
      || document.body.dataset.hints || 'on';
    const idx = HINT_MODES.indexOf(cur);
    const next = HINT_MODES[(idx + 1) % HINT_MODES.length];
    setSettingNow('hintsMode', next);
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

/* ---------- Quick Setup overlay (Fix 1) + music tab (Fix 4) ---------- */

async function ensureMusicTab() {
  try {
    const tabs = await ext.tabs.query({
      url: ['https://music.youtube.com/*', 'https://www.youtube.com/*'],
    });
    if (!tabs || tabs.length === 0) {
      await ext.tabs.create({ url: 'https://music.youtube.com' });
    }
  } catch { /* tabs API unavailable — nothing to do */ }
}

async function bindSetupOverlay() {
  const overlay = $('setup-overlay');
  $('setup-dismiss').addEventListener('click', async () => {
    overlay.classList.add('hidden');
    document.body.classList.remove('setup-open');
    await ensureMusicTab();
  });

  // hideSetupOverlay: skip the modal entirely (the panel behind stays usable,
  // so still make sure a music tab exists). The setting is only in background
  // storage at init time, so read it before deciding — the overlay ships
  // hidden in the HTML, so there is no flash while this resolves.
  let hide = false;
  try {
    const stored = await ext.storage.local.get('settings');
    hide = Boolean(stored && stored.settings && stored.settings.hideSetupOverlay);
  } catch { /* storage unavailable — show the overlay */ }
  if (hide) {
    await ensureMusicTab();
    return;
  }

  // Shown on every panel open; the panel behind it is blurred via body.setup-open.
  document.body.classList.add('setup-open');
  overlay.classList.remove('hidden');
  const dismiss = $('setup-dismiss');
  if (typeof dismiss.focus === 'function') dismiss.focus();
}

/* ---------- init ---------- */

function init() {
  buildTagSelect();
  bindConnection();
  bindNowPlaying();
  bindSettings();
  bindTabsAndLists();
  bindDirectoryRelay();
  bindRelayOrigin();
  bindHintsButton();
  bindPinButton();
  renderReactions();
  bindSetupOverlay();
  bindCustomTooltips();
  refreshKeyGuard(); // "Master Key Saved" card + Copy/Backup (no-op if absent)
  if ($('relay-input') && !$('relay-input').value) $('relay-input').value = DEFAULT_RELAY_ORIGIN;
  if ($('dir-relay-input') && !$('dir-relay-input').value) $('dir-relay-input').value = DEFAULT_RELAY_ORIGIN;

  refresh(true);
  // Progress ticker between snapshots.
  setInterval(tickNowPlaying, 500);
  // Poll state; storage pushes give near-instant updates too.
  setInterval(() => {
    if (document.visibilityState !== 'hidden') refresh();
  }, 1500);

  ext.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.status || changes.settings) refresh();
  });
}

init();
