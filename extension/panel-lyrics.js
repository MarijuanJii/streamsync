/* StreamSync — Synced lyrics (Modularization Pass 3): LRCLIB constants,
 * parseLrc/clean helpers, lyrics cache + render/highlight/search-link functions.
 * Extracted verbatim from panel.js; loaded as a classic script before panel.js. */
'use strict';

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
