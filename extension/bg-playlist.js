/* StreamSync background — playlist import (Modularization Pass 3): parse a public
 * YouTube / YT Music playlist and queue its tracks. Extracted verbatim from
 * background.js; loaded via importScripts before bg-commands.js. */
'use strict';

/* ---------- playlist import (host: parse a public YouTube / YT Music playlist) ---------- */

/**
 * Parses the playlist id from a YouTube / YT Music playlist URL. Accepts
 * music.youtube.com/playlist?list=…, youtube.com/playlist?list=… and
 * watch?v=…&list=… shapes. Personalized mixes / radio lists (RD…) are
 * rejected — only public or unlisted playlists can be imported.
 */
function extractPlaylistId(raw) {
  if (typeof raw !== 'string') throw new Error('Paste a YouTube playlist link.');
  const text = raw.trim();
  if (!text) throw new Error('Paste a YouTube playlist link.');
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error('That does not look like a playlist link.');
  }
  const host = url.hostname.replace(/^www\./, '').replace(/^m\./, '');
  if (!/^(music\.)?youtube\.com$/.test(host)) {
    throw new Error('Only YouTube and YouTube Music playlist links are supported.');
  }
  const list = url.searchParams.get('list');
  if (!list) {
    throw new Error('That link has no playlist — use a URL with ?list=… (a public or unlisted playlist).');
  }
  if (/^RD/.test(list)) {
    throw new Error('Personalized mixes and radio playlists (RD…) cannot be imported — only public or unlisted playlists (PL… / OLAK…) are supported.');
  }
  return list;
}

/** Brace-balanced extraction of a JSON object that starts at the first `{` after `marker`. */
function extractBracedJson(html, marker) {
  const idx = html.indexOf(marker);
  if (idx < 0) return null;
  const start = html.indexOf('{', idx + marker.length);
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < html.length; i += 1) {
    const ch = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return html.slice(start, i + 1);
    }
  }
  return null;
}

/** Recursively collects playlistVideoRenderer / playlistPanelVideoRenderer entries. */
function collectPlaylistTracks(node, out, seen) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectPlaylistTracks(item, out, seen);
    return;
  }
  const mr = node.musicResponsiveListItemRenderer;
  if (mr) {
    const vid = (mr.playlistItemData && mr.playlistItemData.videoId)
      || (mr.overlay && mr.overlay.musicItemThumbnailOverlayRenderer && mr.overlay.musicItemThumbnailOverlayRenderer.content && mr.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer && mr.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer.playNavigationEndpoint && mr.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer.playNavigationEndpoint.watchEndpoint && mr.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer.playNavigationEndpoint.watchEndpoint.videoId);
    if (typeof vid === "string" && VIDEO_ID_RE.test(vid) && !seen.has(vid)) {
      seen.add(vid);
      const cols = Array.isArray(mr.flexColumns) ? mr.flexColumns : [];
      const col0 = cols[0] && cols[0].musicResponsiveListItemFlexColumnRenderer && cols[0].musicResponsiveListItemFlexColumnRenderer.text && cols[0].musicResponsiveListItemFlexColumnRenderer.text.runs;
      const col1 = cols[1] && cols[1].musicResponsiveListItemFlexColumnRenderer && cols[1].musicResponsiveListItemFlexColumnRenderer.text && cols[1].musicResponsiveListItemFlexColumnRenderer.text.runs;
      const title = (col0 && col0[0] && col0[0].text) || vid;
      const artist = (col1 && col1[0] && col1[0].text) || "";
      out.push({ videoId: vid, title: String(title).slice(0, 200), artist: String(artist).slice(0, 200) });
    }
  }
  const r = node.playlistVideoRenderer || node.playlistPanelVideoRenderer;
  if (r && typeof r.videoId === 'string' && VIDEO_ID_RE.test(r.videoId) && !seen.has(r.videoId)) {
    seen.add(r.videoId);
    const titleRuns = r.title && Array.isArray(r.title.runs) ? r.title.runs : null;
    const title = (titleRuns && titleRuns[0] && typeof titleRuns[0].text === 'string' && titleRuns[0].text)
      || (r.title && typeof r.title.simpleText === 'string' ? r.title.simpleText : '');
    const byline = r.shortBylineText || r.longBylineText || r.ownerText;
    let artist = '';
    if (byline && Array.isArray(byline.runs) && byline.runs[0] && typeof byline.runs[0].text === 'string') {
      artist = byline.runs[0].text;
    }
    out.push({ videoId: r.videoId, title: String(title).slice(0, 200), artist: artist.slice(0, 200) });
  }
  for (const key of Object.keys(node)) collectPlaylistTracks(node[key], out, seen);
}

/** Best-effort playlist title from a fetched playlist page's HTML.
 *  Prefers ytInitialData's `playlistMetadataRenderer.title`; falls back to the
 *  <title> tag with the " - YouTube Music" / " - YouTube" suffix stripped. */
function extractPlaylistTitle(html) {
  const m = html.match(/"playlistMetadataRenderer"\s*:\s*\{\s*"title"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (m) {
    try {
      const title = JSON.parse('"' + m[1] + '"').trim();
      if (title) return title.slice(0, 120);
    } catch {}
  }
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (t) {
    let title = t[1]
      .replace(/&amp;/g, '&')
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .trim();
    title = title.replace(/\s*-\s*YouTube Music\s*$/, '').replace(/\s*-\s*YouTube\s*$/, '').trim();
    if (title) return title.slice(0, 120);
  }
  return '';
}

/** Fetches a playlist page and returns { tracks, title }: up to PLAYLIST_IMPORT_MAX
 *  { videoId, title, artist } entries plus the playlist's own title ('' if unknown). */
async function fetchPlaylistTracks(listId) {
  const u = new URL("/playlist", "https://www." + "youtube.com");
  u.searchParams.set("list", listId);
  const url = u.toString();
  for (const cred of ["omit", "include"]) {
    let html;
    try {
      const res = await fetchWithTimeout(url, { credentials: cred, headers: { accept: "text/html" } }, PLAYLIST_FETCH_TIMEOUT_MS);
      if (!res.ok) {
        if (cred === "omit") continue;
        throw new Error(`YouTube responded with HTTP ${res.status}.`);
      }
      html = await res.text();
    } catch (err) {
      if (cred === "omit") continue;
      throw new Error(`Could not fetch the playlist page (${err.message || err}).`);
    }
    const markers = [
      "var ytInitialData = ",
      "var ytInitialData=",
      "window['ytInitialData'] = ",
      "window['ytInitialData']=",
    ];
    let raw = null;
    for (const m of markers) {
      raw = extractBracedJson(html, m);
      if (raw) break;
    }
    const out = [];
    const seen = new Set();
    let playlistTitle = '';
    if (raw) {
      try {
        const data = JSON.parse(raw);
        collectPlaylistTracks(data, out, seen);
      } catch {}
    }
    if (!out.length) {
      const needle = `"playlistId":"${listId}"`;
      let idx = 0;
      while ((idx = html.indexOf(needle, idx)) !== -1 && out.length < PLAYLIST_IMPORT_MAX) {
        const chunk = html.slice(Math.max(0, idx - 120), idx + 120);
        const vm = chunk.match(/"videoId":"([A-Za-z0-9_-]{11})"/);
        if (vm && !seen.has(vm[1])) {
          const vid = vm[1];
          seen.add(vid);
          const around = html.slice(Math.max(0, idx - 500), idx + 1800);
          const tm = around.match(/"title"\s*:\s*\{\s*"runs"\s*:\s*\[\s*\{\s*"text"\s*:\s*"([^"]{1,160})"/);
          const am = around.match(/"(?:shortBylineText|longBylineText|ownerText)"\s*:\s*\{\s*"runs"\s*:\s*\[\s*\{\s*"text"\s*:\s*"([^"]{1,120})"/);
          const title = tm ? tm[1] : vid;
          const artist = am ? am[1] : "";
          out.push({ videoId: vid, title, artist });
        }
        idx += needle.length;
      }
    }
    if (out.length) {
      playlistTitle = extractPlaylistTitle(html);
      return { tracks: out.slice(0, PLAYLIST_IMPORT_MAX), title: playlistTitle };
    }
  }
  return { tracks: [], title: '' };
}

async function importPlaylistUrl(raw, replace) {
  const cfg = await getSettings();
  if (cfg.mode !== 'host') throw new Error('Playlist import is host-only.');
  if (!cfg.room) throw new Error('Join a room first.');
  const listId = extractPlaylistId(raw);
  const { tracks, title } = await fetchPlaylistTracks(listId);
  if (!tracks.length) throw new Error('That playlist has no playable videos.');

  // Hold back idle publishes for the whole import: the relay wipes the queue
  // on any idle publish, and this room may legitimately be idle (no video
  // loaded yet) while we add tracks — which would delete them mid-import.
  holdIdlePublishes(30_000);

  let cleared = 0;
  let added = 0;
  let started = false;
  suppressHostQueueSnapshot = true;
  try {
    if (replace) {
      // The relay has no clear endpoint — remove items one-by-one from a copy
      // of the local mirror while removals stream out.
      for (const item of [...queue]) {
        await removeQueueItem(item.id);
        cleared += 1;
      }
    }

    const maxAllowed = QUEUE_MAX_ITEMS;
    const headroom = Math.max(0, maxAllowed - (replace ? 0 : queue.length));
    const limit = Math.min(tracks.length, headroom);
    if (limit > 0 && !settings.autoPlayQueue) {
      settings.autoPlayQueue = true;
      ext.storage.local.set({ settings }).catch(() => {});
    }
    if (!limit) throw new Error("The queue is full — clear it or check Replace current queue first.");

    // Start the first track immediately when Replace is checked or the player is idle/paused.
    const s = lastSnapshot;
    const startFirst = Boolean(replace) || !s || !s.videoId || s.paused || Boolean(s.ad);
    const toQueue = startFirst ? tracks.slice(1, limit) : tracks.slice(0, limit);
    for (const track of toQueue) {
      let title = track.title;
      let artist = track.artist;
      if (!title || title === track.videoId) {
        // Page parsing fell back to the raw video id (or found no title) —
        // resolve real metadata via oEmbed so the queue shows titles, not ids.
        const meta = await resolveTrackMeta(track.videoId);
        if (meta && meta.title) title = meta.title;
        if (meta && meta.artist) artist = meta.artist;
      }
      await sendQueueAdd(track.videoId, title, artist, null, "Host");
      added += 1;
      holdIdlePublishes(30_000); // keep the gate alive across slow oEmbed lookups
      await new Promise((r) => setTimeout(r, 50));
    }

    // v2.3: advertise this playlist to listeners (Now Playing badge). The URL is
    // always the canonical YT Music playlist link so the relay accepts it; the
    // title stays empty when the page did not expose one (badge then hidden).
    setActivePlaylist(
      title,
      `https://music.youtube.com/playlist?list=${encodeURIComponent(listId)}`,
    );

    if (startFirst && tracks[0]) {
      const first = tracks[0];
      // Lock auto-advance while the first track loads: during the load the
      // player is briefly paused near pos 0, and a stale near-end snapshot must
      // not be mistaken for an ended track (which would burn through the queue).
      autoPlayBusy = true;
      setTimeout(() => { autoPlayBusy = false; }, 10_000);
      // loadHostTrack holds idle publishes until the fallback navigation window
      // has passed and verifies (or hard-navigates) once the track is up.
      await loadHostTrack(first.videoId);
      started = true;
    }
  } finally {
    suppressHostQueueSnapshot = false;
    await snapshotHostQueue().catch(() => {});
    lastHostQueueSig = hostQueueSig();
  }
  return { added, cleared, started, total: tracks.length };
}
