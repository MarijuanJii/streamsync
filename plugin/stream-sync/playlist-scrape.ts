/**
 * StreamSync playlist scraping (extracted from backend.ts).
 *
 * Leaf module: playlist id/track/title extraction from YouTube pages.
 */

import { fetchWithTimeout, isRecord } from './relay-client';
import { isValidVideoId } from './protocol';
import { PLAYLIST_IMPORT_MAX, PLAYLIST_FETCH_TIMEOUT_MS } from './engine-shared';

/**
 * Parses the playlist id from a YouTube / YT Music playlist URL (v2.3). Accepts
 * music.youtube.com/playlist?list=…, youtube.com/playlist?list=… and
 * watch?v=…&list=… shapes. Personalized mixes / radio lists (RD…) are
 * rejected — only public or unlisted playlists can be imported.
 */
export function extractPlaylistId(raw: string): string {
  if (typeof raw !== 'string') throw new Error('Paste a YouTube playlist link.');
  const text = raw.trim();
  if (!text) throw new Error('Paste a YouTube playlist link.');
  let url: URL;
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
    throw new Error(
      'That link has no playlist — use a URL with ?list=… (a public or unlisted playlist).',
    );
  }
  if (/^RD/.test(list)) {
    throw new Error(
      'Personalized mixes and radio playlists (RD…) cannot be imported — only public or unlisted playlists (PL… / OLAK…) are supported.',
    );
  }
  return list;
}

/** Brace-balanced extraction of a JSON object that starts at the first `{` after `marker`. */
export function extractBracedJson(html: string, marker: string): string | null {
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

/** Playlist track entry scraped from a playlist page (v2.3). */
export interface PlaylistTrack {
  videoId: string;
  title: string;
  artist: string;
}

/** First run text of a YouTube text object ({ runs: [{ text }] }), if any. */
function firstRunText(value: unknown): string | undefined {
  const record = isRecord(value) ? value : null;
  const runs = record && Array.isArray(record.runs) ? record.runs : null;
  if (!runs || runs.length === 0) return undefined;
  const first = isRecord(runs[0]) ? runs[0] : null;
  return first && typeof first.text === 'string' ? first.text : undefined;
}

/** Recursively collects musicResponsiveListItemRenderer / playlistVideoRenderer entries. */
export function collectPlaylistTracks(
  node: unknown,
  out: PlaylistTrack[],
  seen: Set<string>,
): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectPlaylistTracks(item, out, seen);
    return;
  }
  const record = node as Record<string, unknown>;
  // YouTube Music responsive rows: the video id lives in playlistItemData or
  // the overlay play button's watch endpoint; title/artist in flexColumns.
  const mr = isRecord(record.musicResponsiveListItemRenderer)
    ? record.musicResponsiveListItemRenderer
    : null;
  if (mr) {
    const itemData = isRecord(mr.playlistItemData) ? mr.playlistItemData : null;
    let vid: string | undefined =
      itemData && typeof itemData.videoId === 'string'
        ? itemData.videoId
        : undefined;
    if (!vid) {
      const overlay = isRecord(mr.overlay) ? mr.overlay : null;
      const thumb =
        overlay && isRecord(overlay.musicItemThumbnailOverlayRenderer)
          ? overlay.musicItemThumbnailOverlayRenderer
          : null;
      const content = thumb && isRecord(thumb.content) ? thumb.content : null;
      const playBtn =
        content && isRecord(content.musicPlayButtonRenderer)
          ? content.musicPlayButtonRenderer
          : null;
      const navEndpoint =
        playBtn && isRecord(playBtn.playNavigationEndpoint)
          ? playBtn.playNavigationEndpoint
          : null;
      const watchEndpoint =
        navEndpoint && isRecord(navEndpoint.watchEndpoint)
          ? navEndpoint.watchEndpoint
          : null;
      if (watchEndpoint && typeof watchEndpoint.videoId === 'string') {
        vid = watchEndpoint.videoId;
      }
    }
    if (vid && isValidVideoId(vid) && !seen.has(vid)) {
      seen.add(vid);
      const cols = Array.isArray(mr.flexColumns) ? mr.flexColumns : [];
      const colText = (col: unknown): string => {
        const c = isRecord(col) ? col : null;
        const renderer =
          c && isRecord(c.musicResponsiveListItemFlexColumnRenderer)
            ? c.musicResponsiveListItemFlexColumnRenderer
            : null;
        return firstRunText(renderer ? renderer.text : undefined) ?? '';
      };
      const title = colText(cols[0]) || vid;
      const artist = colText(cols[1]);
      out.push({ videoId: vid, title: title.slice(0, 200), artist: artist.slice(0, 200) });
    }
  }
  // Standard playlist renderers (watch-page context).
  const r = isRecord(record.playlistVideoRenderer)
    ? record.playlistVideoRenderer
    : isRecord(record.playlistPanelVideoRenderer)
      ? record.playlistPanelVideoRenderer
      : null;
  if (
    r &&
    typeof r.videoId === 'string' &&
    isValidVideoId(r.videoId) &&
    !seen.has(r.videoId)
  ) {
    seen.add(r.videoId);
    const titleRuns =
      isRecord(r.title) && Array.isArray(r.title.runs) ? r.title.runs : null;
    const title =
      (titleRuns &&
        titleRuns[0] &&
        typeof titleRuns[0].text === 'string' &&
        titleRuns[0].text) ||
      (isRecord(r.title) && typeof r.title.simpleText === 'string'
        ? r.title.simpleText
        : '');
    const byline = isRecord(r.shortBylineText)
      ? r.shortBylineText
      : isRecord(r.longBylineText)
        ? r.longBylineText
        : isRecord(r.ownerText)
          ? r.ownerText
          : null;
    let artist = '';
    if (
      byline &&
      Array.isArray(byline.runs) &&
      byline.runs[0] &&
      typeof byline.runs[0].text === 'string'
    ) {
      artist = byline.runs[0].text;
    }
    out.push({
      videoId: r.videoId,
      title: String(title).slice(0, 200),
      artist: artist.slice(0, 200),
    });
  }
  for (const key of Object.keys(record)) {
    collectPlaylistTracks(record[key], out, seen);
  }
}

/** Best-effort playlist title from a fetched playlist page's HTML.
 *  Prefers ytInitialData's `playlistMetadataRenderer.title`; falls back to the
 *  <title> tag with the " - YouTube Music" / " - YouTube" suffix stripped. */
export function extractPlaylistTitle(html: string): string {
  const m = /"playlistMetadataRenderer"\s*:\s*\{\s*"title"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(
    html,
  );
  if (m) {
    try {
      const title = JSON.parse('"' + m[1] + '"').trim();
      if (title) return title.slice(0, 120);
    } catch {
      // malformed escape — fall through to the <title> tag
    }
  }
  const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (t) {
    let title = (t[1] ?? '')
      .replace(/&amp;/g, '&')
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .trim();
    title = title
      .replace(/\s*-\s*YouTube Music\s*$/, '')
      .replace(/\s*-\s*YouTube\s*$/, '')
      .trim();
    if (title) return title.slice(0, 120);
  }
  return '';
}

/** Fetches a playlist page and returns { tracks, title }: up to PLAYLIST_IMPORT_MAX
 *  { videoId, title, artist } entries plus the playlist's own title ('' if unknown). */
export async function fetchPlaylistTracks(
  listId: string,
  controllers: Set<AbortController>,
): Promise<{ tracks: PlaylistTrack[]; title: string }> {
  const u = new URL('/playlist', 'https://www.youtube.com');
  u.searchParams.set('list', listId);
  const url = u.toString();
  for (const cred of ['omit', 'include'] as const) {
    let html: string;
    try {
      const res = await fetchWithTimeout(
        url,
        { credentials: cred, headers: { accept: 'text/html' } },
        PLAYLIST_FETCH_TIMEOUT_MS,
        controllers,
      );
      if (!res.ok) {
        if (cred === 'omit') continue;
        throw new Error(`YouTube responded with HTTP ${res.status}.`);
      }
      html = await res.text();
    } catch (err) {
      if (cred === 'omit') continue;
      throw new Error(
        `Could not fetch the playlist page (${err instanceof Error ? err.message : String(err)}).`,
      );
    }
    const markers = [
      'var ytInitialData = ',
      'var ytInitialData=',
      "window['ytInitialData'] = ",
      "window['ytInitialData']=",
    ];
    let raw: string | null = null;
    for (const marker of markers) {
      raw = extractBracedJson(html, marker);
      if (raw) break;
    }
    const out: PlaylistTrack[] = [];
    const seen = new Set<string>();
    if (raw) {
      try {
        collectPlaylistTracks(JSON.parse(raw), out, seen);
      } catch {
        // malformed JSON — fall back to the regex sweep below
      }
    }
    if (!out.length) {
      const needle = `"playlistId":"${listId}"`;
      let idx = 0;
      while (
        (idx = html.indexOf(needle, idx)) !== -1 &&
        out.length < PLAYLIST_IMPORT_MAX
      ) {
        const chunk = html.slice(Math.max(0, idx - 120), idx + 120);
        const vm = /"videoId":"([A-Za-z0-9_-]{11})"/.exec(chunk);
        const vid = vm?.[1];
        if (vid && !seen.has(vid)) {
          seen.add(vid);
          const around = html.slice(Math.max(0, idx - 500), idx + 1800);
          const tm = /"title"\s*:\s*\{\s*"runs"\s*:\s*\[\s*\{\s*"text"\s*:\s*"([^"]{1,160})"/.exec(
            around,
          );
          const am = /"(?:shortBylineText|longBylineText|ownerText)"\s*:\s*\{\s*"runs"\s*:\s*\[\s*\{\s*"text"\s*:\s*"([^"]{1,120})"/.exec(
            around,
          );
          const title = tm?.[1] || vid;
          const artist = am?.[1] ?? '';
          out.push({ videoId: vid, title, artist });
        }
        idx += needle.length;
      }
    }
    if (out.length) {
      return {
        tracks: out.slice(0, PLAYLIST_IMPORT_MAX),
        title: extractPlaylistTitle(html),
      };
    }
  }
  return { tracks: [], title: '' };
}
