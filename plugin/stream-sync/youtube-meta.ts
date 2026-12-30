/**
 * StreamSync YouTube metadata lookups (extracted from backend.ts).
 *
 * Leaf module: video-id extraction, best-effort search + oembed metadata.
 */

import { isValidVideoId } from './protocol';
import { IMPORT_SEARCH_TIMEOUT_MS } from './engine-shared';

/**
 * Extracts an 11-char YouTube video id from raw listener input: a bare id,
 * a music.youtube.com / youtube.com watch URL, or a youtu.be short link.
 */
export function extractVideoId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text) return null;
  if (isValidVideoId(text)) return text;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (host === 'youtu.be') {
    const id = (url.pathname.slice(1).split('/')[0] ?? '').trim();
    return isValidVideoId(id) ? id : null;
  }
  if (
    host === 'music.youtube.com' ||
    host === 'youtube.com' ||
    host === 'm.youtube.com'
  ) {
    const v = (url.searchParams.get('v') ?? '').trim();
    if (isValidVideoId(v)) return v;
    const parts = url.pathname.split('/').filter(Boolean);
    const kind = parts[0] ?? '';
    const candidate = (parts[1] ?? '').trim();
    if (
      (kind === 'shorts' || kind === 'embed' || kind === 'live') &&
      isValidVideoId(candidate)
    ) {
      return candidate;
    }
  }
  return null;
}

/**
 * Best-effort YouTube search used by the bulk tracklist importer (v2.0):
 * scrapes the public results page and returns the first video hit. Returns
 * null when nothing usable is found (offline, blocked, or no matches).
 */
export async function searchYouTubeVideo(
  query: string,
): Promise<{ videoId: string; title?: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IMPORT_SEARCH_TIMEOUT_MS);
  try {
    const res = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
      { signal: controller.signal },
    );
    if (!res.ok) return null;
    const html = await res.text();
    // ytInitialData lists search hits as "videoRenderer":{"videoId":"...".
    let videoId: string | null = null;
    let segmentStart = -1;
    const strict = /"videoRenderer":\{"videoId":"([\w-]{11})"/.exec(html);
    if (strict) {
      videoId = strict[1] ?? null;
      segmentStart = strict.index ?? 0;
    } else {
      const marker = html.indexOf('"videoRenderer"');
      const loose =
        marker >= 0
          ? /"videoId":"([\w-]{11})"/.exec(html.slice(marker, marker + 4000))
          : null;
      if (loose) {
        videoId = loose[1] ?? null;
        segmentStart = marker + (loose.index ?? 0);
      }
    }
    if (!videoId) return null;
    // The title runs live in the same renderer block shortly after the id.
    const segment = html.slice(segmentStart, segmentStart + 3000);
    const t = /"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/.exec(segment);
    let title: string | undefined;
    if (t?.[1]) {
      try {
        title = JSON.parse(`"${t[1]}"`) as string;
      } catch {
        title = t[1];
      }
      if (typeof title === 'string') title = title.trim().slice(0, 200) || undefined;
    }
    return { videoId, ...(title ? { title } : {}) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches oembed title/author for a video id (same source suggestTrack uses).
 * Best-effort: returns empty metadata when the lookup fails or times out.
 */
export async function fetchOembedMeta(
  videoId: string,
): Promise<{ title?: string; artist?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IMPORT_SEARCH_TIMEOUT_MS);
  try {
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const res = await fetch(
      `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watchUrl)}`,
      { signal: controller.signal },
    );
    if (!res.ok) return {};
    const meta = (await res.json()) as { title?: unknown; author_name?: unknown };
    const title =
      typeof meta.title === 'string' && meta.title.trim().length > 0
        ? meta.title.trim().slice(0, 200)
        : undefined;
    const artist =
      typeof meta.author_name === 'string'
        ? meta.author_name.replace(/\s*-\s*Topic$/i, '').trim().slice(0, 200) ||
          undefined
        : undefined;
    return { ...(title ? { title } : {}), ...(artist ? { artist } : {}) };
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}
