/* StreamSync background — track-meta resolution, suggestions and reactions
 * (Modularization Pass 3). Extracted verbatim from background.js; loaded via
 * importScripts before bg-commands.js. */
'use strict';

let suggestions = []; // host-local: { id, video_id, title, sender, received_at }
let lastReactAt = 0;

/** Accepts a bare 11-char id or any common YouTube / YT Music URL shape. */
function extractVideoId(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text) return null;
  if (VIDEO_ID_RE.test(text)) return text;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '').replace(/^m\./, '');
  if (host === 'youtu.be') {
    const id = url.pathname.slice(1).split('/')[0];
    return VIDEO_ID_RE.test(id) ? id : null;
  }
  if (!/^(music\.)?youtube\.com$/.test(host)) return null;
  const v = url.searchParams.get('v');
  if (v && VIDEO_ID_RE.test(v)) return v;
  const pathMatch = url.pathname.match(/^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})/);
  if (pathMatch) return pathMatch[1];
  return null;
}

/** oEmbed metadata for a video id; returns { title, artist } or null. */
async function fetchOembedMeta(videoId) {
  try {
    const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`;
    const res = await fetchWithTimeout(url, { headers: { accept: 'application/json' } }, SUGGEST_META_TIMEOUT_MS);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || typeof data.title !== 'string') return null;
    let artist = typeof data.author_name === 'string' ? data.author_name : '';
    artist = artist.replace(/\s*-\s*Topic$/, '').trim();
    return { title: data.title.slice(0, 200), artist: artist.slice(0, 200) || null };
  } catch {
    return null;
  }
}

/** Scrapes the first videoRenderer id from a YouTube search results page. */
async function searchYouTubeVideo(query) {
  try {
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    const res = await fetchWithTimeout(url, { headers: { accept: 'text/html' } }, SUGGEST_META_TIMEOUT_MS);
    if (!res.ok) return null;
    const html = await res.text();
    const match = html.match(/"videoRenderer":\{"videoId":"([\w-]{11})"/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

/** Resolves free text (URL, id, or "Artist - Title") to { video_id, title, artist }. */
async function resolveTrackMeta(query) {
  const text = String(query || '').trim();
  if (!text) return null;
  const direct = extractVideoId(text);
  if (direct) {
    const meta = await fetchOembedMeta(direct);
    return { video_id: direct, title: meta ? meta.title : null, artist: meta ? meta.artist : null };
  }
  // "Artist - Title" hint: search with the full line first, then the title half.
  let found = await searchYouTubeVideo(text);
  if (!found) {
    const dash = text.indexOf(' - ');
    if (dash > 0) found = await searchYouTubeVideo(text.slice(dash + 3).trim());
  }
  if (!found) return null;
  const meta = await fetchOembedMeta(found);
  return { video_id: found, title: meta ? meta.title : text.slice(0, 200), artist: meta ? meta.artist : null };
}

/* ---------- suggestions (host-local resolution, relay forwards to host socket) ---------- */

async function resolveSuggestion(id) {
  if (settings.mode !== 'host') return false;
  const idx = suggestions.findIndex((s) => s.id === id);
  if (idx < 0) return false;
  const [item] = suggestions.splice(idx, 1);
  emitStatus();
  await loadHostTrack(item.video_id);
  return true;
}

function dismissSuggestion(id) {
  const idx = suggestions.findIndex((s) => s.id === id);
  if (idx < 0) return false;
  suggestions.splice(idx, 1);
  emitStatus();
  return true;
}

/** Listener: suggests a track over the room WS. */
async function suggestTrack(query) {
  const cfg = await getSettings();
  if (cfg.mode !== 'listener') throw new Error('Suggestions are listener-only.');
  if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error('Not connected to the room.');
  const text = String(query || '').trim();
  if (!text) throw new Error('Enter a YouTube link, video id, or "Artist - Title".');
  const meta = await resolveTrackMeta(text);
  if (!meta) throw new Error('Could not resolve that track.');
  ws.send(JSON.stringify({ type: 'suggest', video_id: meta.video_id, title: meta.title || undefined, sender: cfg.nickname || undefined }));
  return { video_id: meta.video_id, title: meta.title };
}

/* ---------- reactions ---------- */

function isValidReaction(emoji) {
  return typeof emoji === 'string' && ALL_REACTIONS.has(emoji);
}

async function sendReaction(emoji) {
  if (!isValidReaction(emoji)) throw new Error('Unknown reaction.');
  const now = Date.now();
  if (now - lastReactAt < REACTION_MIN_INTERVAL_MS) return { ok: false, throttled: true };
  lastReactAt = now;
  const cfg = await getSettings();
  const socket = cfg.mode === 'host' && hostWs ? hostWs : ws;
  if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error('Not connected.');
  // Desktop-exclusive emotes are host-socket-only on the relay.
  if (DESKTOP_REACTIONS.includes(emoji) && cfg.mode !== 'host') {
    throw new Error('That reaction is host-only.');
  }
  if (SPICY_REACTIONS.includes(emoji) && !cfg.allowSpicyEmotes) {
    throw new Error('The host has spicy reactions off.');
  }
  socket.send(JSON.stringify({ type: 'react', emoji }));
  return { ok: true };
}
