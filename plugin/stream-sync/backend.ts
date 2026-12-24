/**
 * StreamSync main-process sync engine.
 *
 * All timers, WebSocket/polling, RTT clock sync, keepalives and drift
 * decisions live here so Chromium renderer background throttling cannot stall
 * synchronization. The renderer only reads local player state, applies
 * remote actions, and renders the lightweight UI.
 */
import { app, globalShortcut } from 'electron';

import { createBackend } from '@/utils';

import { takePendingInviteUrls } from './invite-buffer';
import {
  deriveDirectoryKey,
  deriveRelayKey,
  isPlatformDailyLimit429,
  isValidDirectoryTag,
  isValidReaction,
  isValidVideoId,
  QUEUE_MAX_ITEMS,
  roomWsUrl,
  sha256OfKey,
  stateJsonUrl,
  validRoomId,
  validateRelayOrigin,
  type DirectoryEntry,
  type DirectoryPayload,
  type HostStatePublish,
  type PublishReason,
  type QueueItem,
  type RoomStatePacket,
  type RoomStatus,
} from './protocol';
import {
  DEFAULT_RELAY_ORIGIN,
  IPC,
  PLUGIN_VERSION,
  STREAM_MODE_OFFSET_S,
  buildInviteLink,
  defaultConfig,
  normalizeConfig,
  normalizeDirectoryTag,
  normalizeDuckShortcut,
  randomHex,
  type ApplyRemotePayload,
  type DirectoryFetchResult,
  type EngineStatus,
  type NowPlayingInfo,
  type PlayerEvent,
  type PlayerEventType,
  type PlayerSnapshot,
  type RemoteAction,
  type SavedHostQueue,
  type SessionTrackEntry,
  type StreamSyncConfig,
  type StreamSyncMode,
  type TrackSuggestion,
} from './types';

import type { BackendContext } from '@/types/contexts';

// ---------------------------------------------------------------------------
// Tunables (SPEC.md: polling fallback 3s, keepalive 45s, drift hysteresis)
// ---------------------------------------------------------------------------

const DRIFT_IGNORE_S = 0.75;
const DRIFT_HARD_SEEK_S = 3.5;
const DRIFT_SYNCED_S = 0.25;
const NUDGE_CAP_MS = 10_000;
const HOST_KEEPALIVE_MS = 45_000;
const POLL_INTERVAL_MS = 3_000;
const POLL_PING_INTERVAL_MS = 30_000;
const CLOCK_PING_INTERVAL_MS = 5 * 60 * 1_000;
const WS_RETRY_MS = 15_000;
const REMOTE_GUARD_MS = 300;
const REMOTE_ACK_TIMEOUT_MS = 1_500;
const SNAPSHOT_TIMEOUT_MS = 700;
const WS_OPEN = 1;
/** Host keeps at most this many pending listener suggestions (oldest dropped). */
const MAX_PENDING_SUGGESTIONS = 10;
/** Overall deadline for suggestTrack's optional oembed/watch metadata lookup. */
const SUGGEST_META_TIMEOUT_MS = 6_000;
/** v2.3: session history — max remembered tracks (newest first) + per-video debounce. */
const SESSION_HISTORY_CAP = 100;
const SESSION_TRACK_DEBOUNCE_MS = 4_000;
/** Post-add verification window: confirm a queue_add landed in the relay queue. */
const HOST_TRACK_VERIFY_MS = 1_500;
/** Minimum spacing between two queue_add dispatches (burst protection). */
const QUEUE_ADD_MIN_SPACING_MS = 50;
/** How long idle publishes stay suppressed around bulk queue operations (imports,
 * restore, clear). The relay wipes room_queue on any idle publish, so an idle
 * broadcast mid-import would destroy the queue we are building. */
const QUEUE_IMPORT_BUSY_MS = 30_000;
/** Auto-play lock after an import starts playback: ignore further auto-advance
 * triggers until the first track has actually begun playing. */
const AUTOPLAY_LOCK_MS = 10_000;
/** Per-line YouTube search deadline used by the bulk tracklist importer. */
const IMPORT_SEARCH_TIMEOUT_MS = 6_000;
/** Maximum lines accepted per bulk tracklist import call (matches relay cap). */
const BULK_IMPORT_MAX_LINES = 25;
/** v2.3: playlist URL import — max tracks pulled from one playlist page and
 * the fetch deadline for the playlist HTML scrape. */
const PLAYLIST_IMPORT_MAX = 100;
const PLAYLIST_FETCH_TIMEOUT_MS = 15_000;
/** Local reaction send cooldown (the relay enforces its own 1.5s limit). */
const REACTION_MIN_INTERVAL_MS = 1_500;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Clamps a finite number into the [0, 1] player-volume range. */
function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(1, Math.max(0, value));
}

function isLocalDevOrigin(raw: string): boolean {
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i.test(raw.trim());
}

function normalizeOrigin(raw: string): string | null {
  return validateRelayOrigin(raw, isLocalDevOrigin(raw));
}

/**
 * Extracts an 11-char YouTube video id from raw listener input: a bare id,
 * a music.youtube.com / youtube.com watch URL, or a youtu.be short link.
 */
function extractVideoId(raw: unknown): string | null {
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

async function readResponseError(res: Response): Promise<string> {
  try {
    return formatResponseError(await res.text());
  } catch {
    return '';
  }
}

/**
 * Best-effort YouTube search used by the bulk tracklist importer (v2.0):
 * scrapes the public results page and returns the first video hit. Returns
 * null when nothing usable is found (offline, blocked, or no matches).
 */
async function searchYouTubeVideo(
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
 * Parses the playlist id from a YouTube / YT Music playlist URL (v2.3). Accepts
 * music.youtube.com/playlist?list=…, youtube.com/playlist?list=… and
 * watch?v=…&list=… shapes. Personalized mixes / radio lists (RD…) are
 * rejected — only public or unlisted playlists can be imported.
 */
function extractPlaylistId(raw: string): string {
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
function extractBracedJson(html: string, marker: string): string | null {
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
interface PlaylistTrack {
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
function collectPlaylistTracks(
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
function extractPlaylistTitle(html: string): string {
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
async function fetchPlaylistTracks(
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

/**
 * Fetches oembed title/author for a video id (same source suggestTrack uses).
 * Best-effort: returns empty metadata when the lookup fails or times out.
 */
async function fetchOembedMeta(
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

/** Formats an already-read error body into a short ` (detail)` suffix. */
function formatResponseError(text: string): string {
  if (!text) return '';
  try {
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed) && typeof parsed.error === 'string') {
      return ` (${parsed.error})`;
    }
  } catch {
    // Not JSON; include a short text snippet.
  }
  const trimmed = text.trim();
  return trimmed.length > 0 ? ` (${trimmed.slice(0, 120)})` : '';
}

/** Shown when the default community relay's Cloudflare Free quota is spent. */
const QUOTA_ERROR =
  'Community relay hit its daily free limit (resets 00:00 UTC). ' +
  'Switch Relay origin in Settings or deploy your own free relay (see Setup Guide).';

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  controllers: Set<AbortController>,
): Promise<Response> {
  const controller = new AbortController();
  let released = false;
  // Release on the deadline path too, so an aborted request does not keep its
  // controller tracked in the set until engine stop.
  const timer = setTimeout(() => {
    controller.abort();
    released = true;
    controllers.delete(controller);
  }, timeoutMs);
  controllers.add(controller);
  const release = (): void => {
    if (released) return;
    released = true;
    clearTimeout(timer);
    controllers.delete(controller);
  };
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.body) {
      release();
      return res;
    }
    // Keep the abort timer armed until response bodies finish reading so a
    // stalled body cannot hang callers (json/text/error text) indefinitely.
    const keepAlive =
      <T>(read: () => Promise<T>): (() => Promise<T>) =>
      async () => {
        try {
          return await read();
        } finally {
          release();
        }
      };
    res.json = keepAlive(res.json.bind(res));
    res.text = keepAlive(res.text.bind(res));
    return res;
  } catch (err) {
    release();
    throw err;
  }
}

/** Parses a Retry-After header (delta-seconds or HTTP-date), clamped to 10min. */
function retryAfterMs(res: Response): number {
  const header = res.headers.get('retry-after') ?? '';
  const seconds = Number.parseInt(header.trim(), 10);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds, 600) * 1_000;
  }
  const when = Date.parse(header);
  if (Number.isFinite(when)) {
    return Math.min(Math.max(when - Date.now(), 1_000), 600_000);
  }
  return 30_000;
}

/** Fire-and-forget fetch with its own timeout for shutdown-time best effort. */
async function fetchBestEffort(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    res.body?.cancel().catch(() => undefined);
  } finally {
    clearTimeout(timer);
  }
}

function sanitizeSnapshot(raw: unknown): PlayerSnapshot | null {
  if (!isRecord(raw)) return null;
  const videoId =
    typeof raw.videoId === 'string' && raw.videoId.length > 0
      ? raw.videoId
      : null;
  const title =
    typeof raw.title === 'string' && raw.title.length > 0 ? raw.title : null;
  const artist =
    typeof raw.artist === 'string' && raw.artist.length > 0 ? raw.artist : null;
  const duration =
    isFiniteNumber(raw.duration) && raw.duration > 0 ? raw.duration : null;
  const currentTime = isFiniteNumber(raw.currentTime)
    ? Math.max(0, raw.currentTime)
    : 0;
  const playbackRate =
    isFiniteNumber(raw.playbackRate) && raw.playbackRate > 0
      ? raw.playbackRate
      : 1;
  const at = isFiniteNumber(raw.at) ? raw.at : Date.now();
  const snapshot: PlayerSnapshot = {
    videoId,
    title,
    artist,
    duration,
    currentTime,
    paused: raw.paused !== false,
    playbackRate,
    isAd: raw.isAd === true,
    at,
  };
  if (typeof raw.reason === 'string') snapshot.reason = raw.reason;
  // v1.5: optional player volume (0..1) so hosts can publish host_volume.
  if (isFiniteNumber(raw.volume)) snapshot.volume = clamp01(raw.volume);
  // v2.3: renderer sets `ended` when the video reached its end (radio-advance
  // detection or a remote 'load' targeting the same video). Auto-play uses it.
  if (raw.ended === true) snapshot.ended = true;
  return snapshot;
}

const PLAYER_EVENT_TYPES: ReadonlySet<string> = new Set([
  'play',
  'pause',
  'seek',
  'rate',
  'track_change',
  'state',
]);

function parsePlayerEvent(raw: unknown): PlayerEvent | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.type !== 'string' || !PLAYER_EVENT_TYPES.has(raw.type)) {
    return null;
  }
  const snapshot = sanitizeSnapshot(raw.snapshot);
  if (!snapshot) return null;
  return { type: raw.type as PlayerEventType, snapshot };
}

function parseRoomPacket(raw: unknown): RoomStatePacket | null {
  if (!isRecord(raw)) return null;
  if (raw.v !== 1 || !isFiniteNumber(raw.seq)) return null;
  if (typeof raw.room !== 'string' || !isFiniteNumber(raw.server_stamp)) {
    return null;
  }
  if (typeof raw.status !== 'string') return null;
  const packet = raw as unknown as RoomStatePacket;
  if (!isFiniteNumber(packet.pos)) packet.pos = 0;
  if (typeof packet.is_playing !== 'boolean') {
    packet.is_playing = packet.status === 'live';
  }
  return packet;
}

function parseDirectoryPayload(raw: unknown): DirectoryPayload | null {
  if (!isRecord(raw) || raw.v !== 1 || !Array.isArray(raw.rooms)) return null;
  const rooms: DirectoryEntry[] = [];
  for (const item of raw.rooms) {
    if (!isRecord(item)) continue;
    const room = validRoomId(item.room);
    if (!room) continue;
    // Migrate legacy slugs ("study" -> "lofi", "hip-hop" -> "hiphop") so
    // directory entries saved before the tag expansion still list.
    const tag =
      typeof item.tag === 'string' ? normalizeDirectoryTag(item.tag) : item.tag;
    if (!isValidDirectoryTag(tag)) continue;
    if (typeof item.relay_url !== 'string') continue;
    // Directory entries are remote input: validate strictly (no dev loopback).
    const relayUrl = validateRelayOrigin(item.relay_url);
    if (!relayUrl) continue;
    if (!isFiniteNumber(item.started_at)) continue;
    const status: RoomStatus =
      item.status === 'ad_break' || item.status === 'idle'
        ? item.status
        : 'live';
    const entry: DirectoryEntry = {
      room,
      tag,
      verified: item.verified === true,
      started_at: item.started_at,
      status,
      now_playing: typeof item.now_playing === 'string' ? item.now_playing : '',
      relay_url: relayUrl,
    };
    if (isFiniteNumber(item.listeners)) {
      entry.listeners = Math.max(0, Math.floor(item.listeners));
    }
    rooms.push(entry);
  }
  return {
    v: 1,
    updated_at: isFiniteNumber(raw.updated_at) ? raw.updated_at : Date.now(),
    rooms,
  };
}

async function fetchDirectoryFromOrigin(
  rawOrigin: unknown,
): Promise<DirectoryFetchResult> {
  const raw = typeof rawOrigin === 'string' ? rawOrigin.trim() : '';
  const origin = normalizeOrigin(raw);
  if (!origin) {
    return {
      ok: false,
      error:
        'Set a relay or directory origin (bare https:// host; http loopback only for dev).',
    };
  }
  const controllers = new Set<AbortController>();
  try {
    const res = await fetchWithTimeout(
      `${origin}/directory.json`,
      { headers: { accept: 'application/json' } },
      8_000,
      controllers,
    );
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      if (origin === DEFAULT_RELAY_ORIGIN && isPlatformDailyLimit429(res.status, bodyText)) {
        return { ok: false, origin, error: QUOTA_ERROR };
      }
      return {
        ok: false,
        origin,
        error: `Directory request failed: HTTP ${res.status}${formatResponseError(bodyText)}`,
      };
    }
    const payload = parseDirectoryPayload(await res.json());
    if (!payload) {
      return {
        ok: false,
        origin,
        error: 'Directory response was not a valid v1 payload.',
      };
    }
    return { ok: true, origin, payload };
  } catch (err) {
    return {
      ok: false,
      origin,
      error: `Directory request failed: ${errorMessage(err)}`,
    };
  }
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

class SyncEngine {
  private readonly ctx: BackendContext<StreamSyncConfig>;
  private readonly config: StreamSyncConfig;
  private readonly controllers = new Set<AbortController>();

  private epoch = 0;
  private running = false;
  private mode: StreamSyncMode;
  private room = '';
  private relayOrigin = '';
  private directoryOrigin = '';

  private connected = false;
  private transport: 'none' | 'ws' | 'poll' = 'none';
  private clockSynced = false;
  private clockOffsetMs = 0;
  private rttMs: number | null = null;
  private driftS: number | null = null;
  private manualPause = false;
  private applyingRemote = false;
  private remoteInFlight = 0;
  private remoteGuardUntil = 0;
  private lastSeq = -1;
  private lastPacket: RoomStatePacket | null = null;
  private lastPacketAt: number | null = null;
  private listeners: number | null = null;
  private relayVersion: string | null = null;
  private minPluginVersion: string | null = null;
  private error: string | null = null;

  private snapshot: PlayerSnapshot | null = null;
  private readonly snapshotWaiters = new Map<
    string,
    {
      resolve: (snapshot: PlayerSnapshot | null) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  private readonly pendingRemoteAcks = new Map<
    string,
    { resolve: () => void; timer: ReturnType<typeof setTimeout> }
  >();
  private remoteChain: Promise<void> = Promise.resolve();

  // Drift correction state
  private nudgeStartedAt: number | null = null;
  private rate = 1;

  // Host state
  private relayKey: string | null = null;
  private directoryKeyPromise: Promise<string> | null = null;
  private claimed = false;
  private hasPublished = false;
  private directoryListed = false;
  private hostPublishChain: Promise<void> = Promise.resolve();
  /** Host-wide publish cooldown (set on relay 429, honors Retry-After). */
  private hostPublishBlockedUntil = 0;
  private hostCooldownTimer: ReturnType<typeof setTimeout> | null = null;
  private hostKeepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private hostSeekTimer: ReturnType<typeof setTimeout> | null = null;
  /** Host's own room socket: receives listener track suggestions. */
  private hostWs: WebSocket | null = null;
  private hostWsRetryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Pending listener suggestions (host mode only, oldest first). */
  private suggestions: TrackSuggestion[] = [];
  /** Latest room packet seen in host mode (queue visibility + auto-play). */
  private hostPacket: RoomStatePacket | null = null;
  /** Guards against re-triggering auto-play while a queued track is loading. */
  private autoPlayBusy = false;
  /** v2.3: bulk queue operations suppress idle publishes + snapshot clobbering. */
  private queueImportBusyUntil = 0;
  private suppressHostQueueSnapshot = false;
  private lastHostQueueSig = '';
  /** Timestamp of the last queue_add dispatch (>=50ms pacing, see sendQueueAdd). */
  private lastQueueSendAt = 0;
  /** v2.3: active playlist badge (empty strings = none). Always published as strings. */
  private activePlaylistTitle = '';
  private activePlaylistUrl = '';
  /** v2.3: session tracklist history (newest first), capped + debounced. */
  private sessionHistory: SessionTrackEntry[] = [];
  private pendingSessionTrack: {
    videoId: string;
    title: string | null;
    artist: string | null;
    since: number;
  } | null = null;

  // v1.5: opt-in host volume + keybind audio ducking
  /** True while the host is ducking audio for speaking. */
  private ducking = false;
  /** Last known host player volume (0..1), independent of duck scaling. */
  private hostBaseVolume = 1;
  /** Last volume reported by a renderer snapshot (null until the first one). */
  private lastReportedVolume: number | null = null;
  /** Debounced host_volume publish timer (300ms after the last change). */
  private hostVolumeTimer: ReturnType<typeof setTimeout> | null = null;

  // Listener state
  private ws: WebSocket | null = null;
  private wsPingTimer: ReturnType<typeof setInterval> | null = null;
  private wsRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private pollInFlight = false;
  private relayWantsPoll = false;
  private readonly listenerId = randomHex(12);
  private lastPingAt: number | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private tickInFlight = false;
  private lastLoadVideoId: string | null = null;
  private lastLoadAt = 0;

  /** Last reaction send (ms), shared by host and listener sockets. */
  private lastReactAt = 0;

  private statusTimer: ReturnType<typeof setTimeout> | null = null;
  private lastStatusSentAt = 0;

  constructor(ctx: BackendContext<StreamSyncConfig>, config: StreamSyncConfig) {
    this.ctx = ctx;
    this.config = config;
    this.mode = config.mode;
  }

  start(): void {
    const epoch = ++this.epoch;
    this.mode = this.config.mode;
    this.lastSeq = -1;
    this.lastPacket = null;
    this.lastPacketAt = null;
    this.nudgeStartedAt = null;
    this.rate = 1;
    this.driftS = null;
    this.manualPause = false;
    this.clockSynced = false;
    this.clockOffsetMs = 0;
    this.rttMs = null;
    this.listeners = null;
    this.suggestions = [];
    this.hostPacket = null;
    this.autoPlayBusy = false;
    this.queueImportBusyUntil = 0;
    this.suppressHostQueueSnapshot = false;
    this.lastHostQueueSig = '';
    // v2.3: session history survives engine restarts within the same app run,
    // but a fresh start() begins a new listening session — clear it like the
    // extension does on stop().
    this.sessionHistory = [];
    this.pendingSessionTrack = null;
    this.ducking = false;
    this.hostBaseVolume = 1;
    this.lastReportedVolume = null;

    if (this.mode === 'off') {
      this.running = false;
      this.error = null;
      this.emitStatus(true);
      return;
    }

    const room = validRoomId(this.config.room);
    if (!room) {
      this.fail(
        'Room ID must be 3-32 characters: lowercase letters, digits, _ or -.',
      );
      return;
    }
    const relay = normalizeOrigin(this.config.relay);
    if (!relay) {
      this.fail(
        'Relay must be a bare https:// origin (http://127.0.0.1 / localhost only for local dev).',
      );
      return;
    }
    let directoryRelay = '';
    if (this.config.directoryRelay.trim().length > 0) {
      const parsed = normalizeOrigin(this.config.directoryRelay);
      if (!parsed) {
        this.fail(
          'Directory relay must be a bare https:// origin (or leave it empty).',
        );
        return;
      }
      directoryRelay = parsed;
    }
    if (this.mode === 'host' && this.config.masterSecret.trim().length === 0) {
      this.fail('Host mode needs a master secret.');
      return;
    }

    this.room = room;
    this.relayOrigin = relay;
    this.directoryOrigin = directoryRelay;
    this.running = true;
    this.error = null;
    this.connected = false;
    this.transport = 'none';

    if (this.mode === 'host') {
      this.runHost(epoch).catch(() => {});
    } else {
      this.runListener(epoch);
    }
    this.emitStatus(true);
  }

  stop(signalIdle: boolean): void {
    const wasHostLive = this.mode === 'host' && this.claimed && this.relayKey;
    const idleSnapshot = this.snapshot;

    this.epoch += 1;
    this.running = false;
    this.connected = false;
    this.transport = 'none';
    this.clearHostTimers();
    this.clearListenerResources();
    // v2.3: stopping clears the active playlist badge; a later import sets it again.
    this.activePlaylistTitle = '';
    this.activePlaylistUrl = '';
    for (const controller of this.controllers) {
      try {
        controller.abort();
      } catch {
        // Ignore abort errors.
      }
    }
    this.controllers.clear();

    for (const [id, waiter] of this.snapshotWaiters) {
      clearTimeout(waiter.timer);
      waiter.resolve(this.snapshot);
      this.snapshotWaiters.delete(id);
    }
    for (const [id, pending] of this.pendingRemoteAcks) {
      clearTimeout(pending.timer);
      pending.resolve();
      this.pendingRemoteAcks.delete(id);
    }

    if (this.mode === 'listener' && this.rate !== 1) {
      this.rate = 1;
      this.sendRemoteBestEffort([{ type: 'rate', rate: 1 }]);
    }
    if (
      signalIdle &&
      wasHostLive &&
      this.relayKey &&
      // v2.3: a queue import is in flight — skip the idle publish so it does
      // not clobber the imported playlist and queue.
      Date.now() >= this.queueImportBusyUntil
    ) {
      this.publishHostIdleBestEffort(this.relayKey, idleSnapshot).catch(
        () => {},
      );
    }

    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
  }

  handlePlayerEvent(raw: unknown): void {
    if (!this.running) return;
    const event = parsePlayerEvent(raw);
    if (!event) return;
    this.acceptSnapshot(event.snapshot);

    if (this.mode === 'listener') {
      if (!this.isApplyingRemote()) {
        if (event.type === 'play') this.manualPause = false;
        else if (event.type === 'pause') this.manualPause = true;
      }
      this.emitStatus();
      return;
    }

    if (this.mode !== 'host') return;
    if (!this.claimed) {
      this.emitStatus();
      return;
    }
    this.maybeAutoPlayQueue(event.snapshot);
    if (event.type === 'track_change') {
      this.cancelHostSeek();
      this.enqueueHostPublish('track_change', event.snapshot);
    } else if (event.type === 'play') {
      this.cancelHostSeek();
      this.enqueueHostPublish('play', event.snapshot);
    } else if (event.type === 'pause') {
      this.cancelHostSeek();
      this.enqueueHostPublish('pause', event.snapshot);
    } else if (event.type === 'seek') {
      this.scheduleHostSeek();
    } else if (event.type === 'state' && !this.hasPublished) {
      this.enqueueHostPublish('state', event.snapshot);
    }
    this.emitStatus();
  }

  handleSnapshotResponse(requestId: unknown, rawSnapshot: unknown): void {
    if (typeof requestId !== 'string') return;
    const waiter = this.snapshotWaiters.get(requestId);
    if (!waiter) return;
    this.snapshotWaiters.delete(requestId);
    clearTimeout(waiter.timer);
    const snapshot = sanitizeSnapshot(rawSnapshot);
    if (snapshot) this.acceptSnapshot(snapshot);
    waiter.resolve(snapshot ?? this.snapshot);
  }

  handleRemoteAck(requestId: unknown): void {
    if (typeof requestId !== 'string') return;
    const pending = this.pendingRemoteAcks.get(requestId);
    if (!pending) return;
    this.pendingRemoteAcks.delete(requestId);
    clearTimeout(pending.timer);
    this.remoteGuardUntil = Math.max(
      this.remoteGuardUntil,
      Date.now() + REMOTE_GUARD_MS,
    );
    pending.resolve();
    this.emitStatus();
  }

  getStatus(): EngineStatus {
    return {
      pluginVersion: PLUGIN_VERSION,
      running: this.running,
      mode: this.mode,
      room: this.room || this.config.room,
      relay: this.relayOrigin || this.config.relay,
      directoryRelay: this.directoryOrigin || this.config.directoryRelay,
      streamMode: this.config.streamMode,
      listed: this.config.listed,
      tag: this.config.tag,
      allowSuggestions:
        this.mode === 'host'
          ? this.config.allowSuggestions
          : this.lastPacket?.allow_suggestions === true,
      allowQueue:
        this.mode === 'host'
          ? this.config.allowQueue
          : this.lastPacket?.allow_queue === true,
      allowSpicyEmotes:
        this.mode === 'host'
          ? this.config.allowSpicyEmotes
          : this.lastPacket?.allow_spicy_emotes === true,
      maxQueueDurationS:
        this.mode === 'host'
          ? this.config.maxQueueDurationS
          : (this.lastPacket?.max_queue_duration_s ?? 0),
      queue:
        this.mode === 'host'
          ? (this.hostPacket?.queue ?? [])
          : (this.lastPacket?.queue ?? []),
      suggestions: this.mode === 'host' ? [...this.suggestions] : [],
      connected: this.connected,
      transport: this.transport,
      clockSynced: this.clockSynced,
      clockOffsetMs: this.clockOffsetMs,
      rttMs: this.rttMs,
      driftS: this.driftS,
      playbackRate: this.snapshot?.playbackRate ?? this.rate,
      manualPause: this.manualPause,
      applyingRemote: this.isApplyingRemote(),
      // Host: local duck state + published volume. Listener: the room's
      // latest packet fields (null/undefined until a packet arrives).
      ducking:
        this.mode === 'host'
          ? this.ducking
          : this.lastPacket?.ducking === true,
      hostVolume:
        this.mode === 'host'
          ? this.config.syncHostVolume
            ? this.effectiveHostVolume()
            : null
          : isFiniteNumber(this.lastPacket?.host_volume)
            ? (this.lastPacket?.host_volume as number)
            : null,
      lastSeq: this.lastSeq,
      lastPacketAt: this.lastPacketAt,
      listeners: this.listeners,
      nowPlaying: this.nowPlayingInfo(),
      relayVersion: this.relayVersion,
      minPluginVersion: this.minPluginVersion,
      error: this.error,
      inviteLink: buildInviteLink(
        this.room || this.config.room,
        this.relayOrigin || this.config.relay,
      ),
      // v1.8: Discord invite link the host publishes with the room state.
      discordUrl: this.config.discordUrl.trim().slice(0, 120),
      // v2.3: active playlist badge ('', none). Host: own state (set via
      // setActivePlaylist); listener: mirrored from the latest relay packet.
      playlistTitle:
        this.mode === 'host'
          ? this.activePlaylistTitle
          : (this.lastPacket?.playlist_title ?? ''),
      playlistUrl:
        this.mode === 'host'
          ? this.activePlaylistUrl
          : (this.lastPacket?.playlist_url ?? ''),
      // v2.3: session tracklist history (newest first).
      sessionHistory: [...this.sessionHistory],
    };
  }

  /**
   * Listener-only "Snap back to Host": clears a manual pause and immediately
   * re-applies the latest host packet (bypassing the seq guard so an
   * unchanged packet still forces a load/seek/play correction).
   */
  private forceSnapOnce = false;

  snapToHost(): void {
    if (!this.running || this.mode !== 'listener') return;
    this.manualPause = false;
    const packet = this.lastPacket;
    if (!packet) {
      this.emitStatus();
      return;
    }
    this.forceSnapOnce = true;
    this.resetNudge();
    // Step the seq guard back so applyPacket re-processes this exact packet.
    this.lastSeq = Math.min(this.lastSeq, packet.seq - 1);
    this.applyPacket(packet, this.epoch)
      .finally(() => {
        this.forceSnapOnce = false;
        this.emitStatus();
      })
      .catch(() => {});
  }

  /** Structured Now Playing summary for the panel card. */
  private nowPlayingInfo(): NowPlayingInfo | null {
    if (this.mode === 'host') {
      // Hosts do not receive room packets; mirror the local player instead.
      const snap = this.snapshot;
      if (!snap) return null;
      return {
        videoId: snap.videoId,
        title: snap.title,
        artist: snap.artist,
        pos: this.localPosNow(Date.now()) ?? snap.currentTime,
        duration: snap.duration,
        paused: snap.paused,
        updatedAt: Date.now(),
      };
    }
    const packet = this.lastPacket;
    if (!packet) return null;
    const now = Date.now();
    const paused =
      packet.is_playing === false ||
      packet.status === 'idle' ||
      packet.status === 'ad_break';
    // Report raw host progress: the Stream Mode offset only shifts local
    // playback targets (targetPosFor), not what the UI shows.
    const driftSec = (now + this.clockOffsetMs - packet.server_stamp) / 1_000;
    const livePos = paused ? packet.pos : Math.max(0, packet.pos + driftSec);
    return {
      videoId: packet.video_id,
      title: packet.title,
      artist: packet.artist,
      pos:
        packet.duration_s !== null && packet.duration_s > 0
          ? Math.min(livePos, packet.duration_s)
          : livePos,
      duration: packet.duration_s,
      paused,
      updatedAt: now,
    };
  }

  private fail(message: string): void {
    this.running = false;
    this.connected = false;
    this.error = message;
    this.emitStatus(true);
  }

  /** True when the engine talks to the default community relay. */
  private isDefaultRelay(): boolean {
    return this.relayOrigin === DEFAULT_RELAY_ORIGIN;
  }

  private isApplyingRemote(): boolean {
    return (
      this.applyingRemote ||
      this.remoteInFlight > 0 ||
      Date.now() < this.remoteGuardUntil
    );
  }

  private acceptSnapshot(snapshot: PlayerSnapshot): void {
    this.snapshot = snapshot;
    if (snapshot.videoId && snapshot.videoId === this.lastLoadVideoId) {
      this.lastLoadVideoId = null;
    }
    // v2.3: record host playback in the session history while a track is
    // loaded and playing (recordSessionTrack dedupes/debounces repeats).
    if (this.mode === 'host' && snapshot.videoId && !snapshot.paused) {
      this.recordSessionTrack({
        videoId: snapshot.videoId,
        title: snapshot.title,
        artist: snapshot.artist,
      });
    }
    // v1.5: track player volume so hosts can publish host_volume. While
    // ducking, the renderer reports the already-scaled volume, so only the
    // unducked value updates the base.
    if (!isFiniteNumber(snapshot.volume)) return;
    const volume = clamp01(snapshot.volume);
    const changed = this.lastReportedVolume !== null && this.lastReportedVolume !== volume;
    this.lastReportedVolume = volume;
    if (!this.ducking) this.hostBaseVolume = volume;
    if (
      changed &&
      this.mode === 'host' &&
      this.claimed &&
      this.config.syncHostVolume
    ) {
      this.scheduleHostVolumePublish();
    }
  }

  /**
   * v2.3: record a track in the session history (newest first). A track must
   * stay the active video_id for SESSION_TRACK_DEBOUNCE_MS before it counts
   * (pending + since debounce), consecutive repeats of the head are skipped,
   * and late-arriving metadata backfills the pending/head entry. The list is
   * capped at SESSION_HISTORY_CAP (oldest dropped). Mirrors web/app.js.
   */
  private recordSessionTrack(entry: {
    videoId: string;
    title: string | null;
    artist: string | null;
  }): void {
    const id = typeof entry.videoId === 'string' ? entry.videoId : '';
    if (!id || !isValidVideoId(id)) {
      this.pendingSessionTrack = null; // host idle / no track — drop any pending entry
      return;
    }
    const head = this.sessionHistory[0];
    if (head && head.videoId === id) {
      // Backfill metadata if the first sighting of this track lacked it.
      if (!head.title && entry.title) head.title = entry.title;
      if (!head.artist && entry.artist) head.artist = entry.artist;
      this.pendingSessionTrack = null;
      return;
    }
    const pending = this.pendingSessionTrack;
    if (!pending || pending.videoId !== id) {
      // First sighting of a new track — start (or restart) the debounce window.
      this.pendingSessionTrack = {
        videoId: id,
        title: entry.title ?? null,
        artist: entry.artist ?? null,
        since: Date.now(),
      };
      return;
    }
    // Backfill metadata while waiting out the debounce window.
    if (!pending.title && entry.title) pending.title = entry.title;
    if (!pending.artist && entry.artist) pending.artist = entry.artist;
    if (Date.now() - pending.since < SESSION_TRACK_DEBOUNCE_MS) return;
    this.pendingSessionTrack = null;
    this.sessionHistory.unshift({
      videoId: id,
      title: pending.title,
      artist: pending.artist,
      at: Date.now(),
    });
    if (this.sessionHistory.length > SESSION_HISTORY_CAP) {
      this.sessionHistory.length = SESSION_HISTORY_CAP;
    }
    this.emitStatus();
  }

  /** v2.3: wipe the local session track history (panel "Clear" action). */
  clearSessionHistory(): void {
    this.sessionHistory = [];
    this.pendingSessionTrack = null;
    this.emitStatus(true);
  }

  /** Debounced host_volume publish: fires 300ms after the last volume change. */
  private scheduleHostVolumePublish(): void {
    if (this.hostVolumeTimer) clearTimeout(this.hostVolumeTimer);
    const epoch = this.epoch;
    this.hostVolumeTimer = setTimeout(() => {
      this.hostVolumeTimer = null;
      if (epoch !== this.epoch || !this.running || !this.claimed) return;
      this.enqueueHostPublish('state');
    }, 300);
  }

  /** Effective host_volume published to the relay (duck-scaled, clamped). */
  private effectiveHostVolume(): number {
    const base = clamp01(this.hostBaseVolume);
    return clamp01(this.ducking ? base * this.config.duckLevel : base);
  }

  /**
   * v1.5: toggles audio ducking (host only). The renderer fades the local
   * player volume by duckLevel; an immediate state publish notifies listeners.
   */
  toggleDuck(): { ok: boolean; error?: string; ducking?: boolean } {
    if (!this.running || this.mode !== 'host') {
      return { ok: false, error: 'Duck Audio is only available while hosting.' };
    }
    this.ducking = !this.ducking;
    try {
      this.ctx.ipc.send(IPC.duckApplied, {
        ducking: this.ducking,
        duckLevel: this.config.duckLevel,
      });
    } catch {
      // Renderer may be gone during shutdown.
    }
    if (this.claimed) {
      // Immediate publish so listeners see the duck change without waiting
      // for the next keepalive or event-driven update.
      this.enqueueHostPublish('state');
    }
    this.emitStatus(true);
    return { ok: true, ducking: this.ducking };
  }

  private beginLoadAttempt(videoId: string): boolean {
    const now = Date.now();
    if (this.lastLoadVideoId === videoId && now - this.lastLoadAt < 5_000) {
      return false;
    }
    this.lastLoadVideoId = videoId;
    this.lastLoadAt = now;
    return true;
  }

  private emitStatus(force = false): void {
    const now = Date.now();
    if (!force && now - this.lastStatusSentAt < 100) {
      if (!this.statusTimer) {
        this.statusTimer = setTimeout(() => {
          this.statusTimer = null;
          this.emitStatus(true);
        }, 100);
      }
      return;
    }
    this.lastStatusSentAt = now;
    try {
      this.ctx.ipc.send(IPC.status, this.getStatus());
    } catch {
      // Renderer may be gone during shutdown.
    }
  }

  private requestSnapshot(
    timeoutMs = SNAPSHOT_TIMEOUT_MS,
  ): Promise<PlayerSnapshot | null> {
    if (!this.running) return Promise.resolve(this.snapshot);
    const requestId = randomHex(8);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.snapshotWaiters.delete(requestId);
        resolve(this.snapshot);
      }, timeoutMs);
      this.snapshotWaiters.set(requestId, {
        resolve: (snapshot) => resolve(snapshot ?? this.snapshot),
        timer,
      });
      try {
        this.ctx.ipc.send(IPC.requestSnapshot, requestId);
      } catch {
        clearTimeout(timer);
        this.snapshotWaiters.delete(requestId);
        resolve(this.snapshot);
      }
    });
  }

  private resetNudge(): void {
    this.nudgeStartedAt = null;
    this.rate = 1;
  }

  // -------------------------------------------------------------------------
  // Remote action dispatch (main -> renderer)
  // -------------------------------------------------------------------------

  private targetPosFor(packet: RoomStatePacket, now: number): number {
    const offsetSec = this.config.streamMode ? STREAM_MODE_OFFSET_S : 0;
    const driftSec = (now + this.clockOffsetMs - packet.server_stamp) / 1_000;
    return packet.pos + driftSec + offsetSec;
  }

  private localPosNow(now: number): number | null {
    const snap = this.snapshot;
    if (!snap) return null;
    const elapsed = Math.max(0, (now - snap.at) / 1_000);
    const rate = snap.paused ? 0 : Math.max(0.01, snap.playbackRate);
    const advanced = elapsed * rate;
    return snap.currentTime + advanced;
  }

  private computeDriftActions(
    packet: RoomStatePacket,
    now: number,
  ): RemoteAction[] {
    const localPos = this.localPosNow(now);
    if (localPos === null) return [];
    const target = this.targetPosFor(packet, now);
    const drift = target - localPos;
    this.driftS = drift;
    return this.correctDrift(drift, target, now);
  }

  /** Three-tier drift hysteresis (mirrors bridge/src/index.ts). */
  private correctDrift(
    drift: number,
    target: number,
    now: number,
  ): RemoteAction[] {
    const actions: RemoteAction[] = [];
    const abs = Math.abs(drift);

    if (this.nudgeStartedAt !== null && abs <= DRIFT_SYNCED_S) {
      this.rate = 1;
      this.nudgeStartedAt = null;
      actions.push({ type: 'rate', rate: 1 });
      return actions;
    }

    if (abs < DRIFT_IGNORE_S && this.nudgeStartedAt === null) {
      return actions;
    }

    if (abs > DRIFT_HARD_SEEK_S) {
      this.rate = 1;
      this.nudgeStartedAt = null;
      actions.push(
        { type: 'seek', seconds: Math.max(0, target) },
        { type: 'rate', rate: 1 },
      );
      return actions;
    }

    if (this.nudgeStartedAt === null) this.nudgeStartedAt = now;
    if (abs <= DRIFT_SYNCED_S) {
      this.rate = 1;
      this.nudgeStartedAt = null;
      actions.push({ type: 'rate', rate: 1 });
      return actions;
    }
    // After the cap expires without syncing, hard seek instead of nudging forever.
    if (now - this.nudgeStartedAt > NUDGE_CAP_MS) {
      this.rate = 1;
      this.nudgeStartedAt = null;
      actions.push({ type: 'seek', seconds: Math.max(0, target) });
      return actions;
    }

    // Gentle rates: a smaller nudge keeps the audible pitch/timing effect low
    // while still closing sub-second drift within a few seconds.
    const wanted = drift > 0 ? 1.04 : 0.96;
    // Compare against the player's LIVE rate too, not just our cached intent:
    // YouTube Music sometimes resets playbackRate to 1 on its own (track
    // switch, buffer stall), which would silently undo an active nudge while
    // this.rate still claims it is applied. The renderer re-applies the target
    // rate on 'ratechange', so this only fires until the reset sticks.
    const snapRate =
      this.snapshot && Number.isFinite(this.snapshot.playbackRate)
        ? this.snapshot.playbackRate
        : 1;
    if (wanted !== this.rate || Math.abs(snapRate - wanted) > 0.005) {
      this.rate = wanted;
      actions.push({ type: 'rate', rate: wanted });
    }
    return actions;
  }

  private sendRemoteBestEffort(actions: RemoteAction[]): void {
    if (actions.length === 0) return;
    try {
      const payload: ApplyRemotePayload = {
        requestId: randomHex(8),
        actions,
      };
      this.ctx.ipc.send(IPC.applyRemote, payload);
    } catch {
      // Renderer may already be gone.
    }
  }

  private dispatchRemote(
    actions: RemoteAction[],
    epoch: number,
  ): Promise<void> {
    if (actions.length === 0 || epoch !== this.epoch || !this.running) {
      return Promise.resolve();
    }
    this.remoteChain = this.remoteChain
      .then(() => this.runRemoteDispatch(actions, epoch))
      .catch((err: unknown) => {
        if (epoch === this.epoch) {
          this.error = `Remote action failed: ${errorMessage(err)}`;
          this.emitStatus(true);
        }
      });
    return this.remoteChain;
  }

  private async runRemoteDispatch(
    actions: RemoteAction[],
    epoch: number,
  ): Promise<void> {
    if (epoch !== this.epoch || !this.running) return;
    this.remoteInFlight += 1;
    this.applyingRemote = true;
    this.remoteGuardUntil = Math.max(
      this.remoteGuardUntil,
      Date.now() + REMOTE_GUARD_MS,
    );
    const requestId = randomHex(8);
    try {
      await new Promise<void>((resolve) => {
        if (epoch !== this.epoch || !this.running) {
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          this.pendingRemoteAcks.delete(requestId);
          resolve();
        }, REMOTE_ACK_TIMEOUT_MS);
        this.pendingRemoteAcks.set(requestId, {
          resolve: () => resolve(),
          timer,
        });
        try {
          const payload: ApplyRemotePayload = { requestId, actions };
          this.ctx.ipc.send(IPC.applyRemote, payload);
        } catch (err) {
          clearTimeout(timer);
          this.pendingRemoteAcks.delete(requestId);
          this.error = `Could not dispatch remote action: ${errorMessage(err)}`;
          resolve();
        }
      });
    } finally {
      this.remoteInFlight = Math.max(0, this.remoteInFlight - 1);
      if (this.remoteInFlight === 0) {
        this.applyingRemote = false;
        this.remoteGuardUntil = Math.max(
          this.remoteGuardUntil,
          Date.now() + REMOTE_GUARD_MS,
        );
      }
      this.emitStatus();
    }
  }

  // -------------------------------------------------------------------------
  // Host mode
  // -------------------------------------------------------------------------

  private async runHost(epoch: number): Promise<void> {
    try {
      const relayKey = await deriveRelayKey(this.config.masterSecret);
      if (epoch !== this.epoch) return;
      this.relayKey = relayKey;
      this.directoryKeyPromise = deriveDirectoryKey(this.config.masterSecret);
      const hostKeyHash = await sha256OfKey(relayKey);
      if (epoch !== this.epoch) return;

      // Try publishing state before claiming. A 2xx proves the room is
      // already claimed by our key, so we can skip POST /claim entirely —
      // claims are rate-limited (3/hour/IP), and burning a slot on every
      // Host switch would lock us out after a few toggles. Only an unclaimed
      // room (404) falls through to /claim; 403 means another key holds it.
      const snapshot = this.snapshot ?? (await this.requestSnapshot(1_200));
      if (epoch !== this.epoch) return;
      if (snapshot) {
        const { res, packet } = await this.postRoomState(
          this.hostStateBody(snapshot),
        );
        if (epoch !== this.epoch) return;
        if (res.ok) {
          await this.adoptHostRoom(epoch, snapshot, packet);
          return;
        }
        if (res.status === 403) {
          throw new Error('Room is already claimed by a different host key.');
        }
        if (res.status !== 404) {
          const bodyText = await res.text().catch(() => '');
          if (this.isDefaultRelay() && isPlatformDailyLimit429(res.status, bodyText)) {
            throw new Error(QUOTA_ERROR);
          }
          throw new Error(
            `Room state publish failed: HTTP ${res.status}${formatResponseError(bodyText)}`,
          );
        }
      }

      const res = await fetchWithTimeout(
        `${this.relayOrigin}/rooms/${this.room}/claim`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            host_key_sha256: hostKeyHash,
            // v2.2: keep the relay's stored webhook URL in sync at claim time;
            // the relay validates it strictly and never echoes it back.
            discord_webhook_url: this.config.discordWebhookUrl.trim().slice(0, 256),
          }),
        },
        10_000,
        this.controllers,
      );
      if (epoch !== this.epoch) return;
      if (res.status === 409) {
        // The claim may have been released or replaced between our state
        // attempt and the claim call. Retry /state once with our key — it is
        // cheap and does not touch the claim rate limit.
        if (snapshot) {
          const retry = await this.postRoomState(this.hostStateBody(snapshot));
          if (epoch !== this.epoch) return;
          if (retry.res.ok) {
            await this.adoptHostRoom(epoch, snapshot, retry.packet);
            return;
          }
        }
        throw new Error('Room is already claimed by a different host key.');
      }
      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        if (this.isDefaultRelay() && isPlatformDailyLimit429(res.status, bodyText)) {
          throw new Error(QUOTA_ERROR);
        }
        throw new Error(
          `Room claim failed: HTTP ${res.status}${formatResponseError(bodyText)}`,
        );
      }
      // Drain the unread body so fetchWithTimeout releases its controller
      // instead of retaining it until engine stop.
      await res.text().catch(() => undefined);
      // Draining the body above yields to the event loop; the engine may have
      // stopped or been restarted meanwhile, so re-check before starting the
      // host session under a stale epoch.
      if (epoch !== this.epoch || !this.running) return;

      this.beginHostSession(epoch);

      const latest = this.snapshot ?? (await this.requestSnapshot(1_200));
      if (epoch !== this.epoch) return;
      if (latest) {
        this.enqueueHostPublish('track_change', latest);
      }
    } catch (err) {
      if (epoch !== this.epoch) return;
      const message = errorMessage(err);
      // Keep the quota guidance unprefixed so the UI can render it as-is.
      this.fail(message === QUOTA_ERROR ? message : `Host relay error: ${message}`);
    }
  }

  private beginHostSession(epoch: number): void {
    this.claimed = true;
    this.connected = true;
    this.error = null;
    this.hostKeepaliveTimer = setInterval(() => {
      this.hostKeepalive(epoch).catch(() => {});
    }, HOST_KEEPALIVE_MS);
    this.connectHostWs(epoch);
    // v2.3: the relay drops the queue when a room goes idle, so a quick
    // Host→Off→Host toggle can wipe a hand-curated queue. Re-add anything
    // missing from this room's saved snapshot (fire-and-forget).
    if ((this.hostPacket?.queue?.length ?? 0) === 0) {
      void this.restoreHostQueue().catch(() => {});
    }
    this.emitStatus(true);
  }

  /**
   * Completes host startup after a successful state publish proved the room
   * is already claimed by our key, so no /claim call was needed.
   */
  private async adoptHostRoom(
    epoch: number,
    snapshot: PlayerSnapshot,
    packet: RoomStatePacket | null,
  ): Promise<void> {
    this.beginHostSession(epoch);
    this.hasPublished = true;
    if (packet) {
      this.relayVersion = packet.relay_version ?? null;
      this.minPluginVersion = packet.min_plugin_version ?? null;
    }
    await this.checkinExternalDirectory(
      this.roomStatusFor(snapshot),
      snapshot,
      packet,
      epoch,
    );
  }

  private async hostKeepalive(epoch: number): Promise<void> {
    if (epoch !== this.epoch || !this.running || !this.claimed) return;
    const snapshot = await this.requestSnapshot(800);
    if (epoch !== this.epoch || !this.claimed) return;
    this.maybeAutoPlayQueue(snapshot);
    this.enqueueHostPublish('keepalive');
  }

  /**
   * Auto-play the top of the Up-Next Queue when the host's current track ends
   * (v1.4). There is no explicit ENDED event, so the end is inferred from the
   * snapshot: paused at (or within ~1.5s of) the end of a loaded track. The
   * played item is then removed from the relay queue over the host socket.
   */
  private maybeAutoPlayQueue(snapshot: PlayerSnapshot | null): void {
    if (!this.running || this.mode !== 'host' || !this.claimed) return;
    if (!this.config.autoPlayQueue || this.autoPlayBusy) return;
    if (!snapshot || !snapshot.videoId || snapshot.isAd) return;
    // Track ended. Two independent signals, either is sufficient:
    // 1. A fresh `ended` flag from the renderer (set on 'ended', or when a
    //    radio-advance swap is detected). Fresh = within 10s of the snapshot.
    // 2. Fallback: a paused snapshot at (or within ~1.5s of) the end of a
    //    loaded track — the element freezes on 'ended', so a finished track
    //    shows paused there.
    const endedFresh =
      Boolean(snapshot.ended) &&
      Number.isFinite(snapshot.at) &&
      Date.now() - snapshot.at < 10_000;
    if (!endedFresh) {
      const duration = snapshot.duration;
      if (duration === null || !Number.isFinite(duration) || duration <= 0) return;
      if (!snapshot.paused || snapshot.currentTime < duration - 1.5) return;
    }
    const top: QueueItem | undefined = (this.hostPacket?.queue ?? [])[0];
    if (!top || !isValidVideoId(top.video_id)) return;
    if (top.video_id === snapshot.videoId) {
      // The finished track is still queued on top: drop it and let the next
      // event/keepalive pick the following item.
      this.sendQueueRemove(top.id);
      return;
    }
    this.autoPlayBusy = true;
    const ep = this.epoch;
    const videoId = top.video_id;
    this.dispatchRemote(
      [
        { type: 'load', videoId, startSeconds: 0 },
        { type: 'rate', rate: 1 },
        { type: 'play' },
      ],
      ep,
    )
      .then(async () => {
        await new Promise((r) => setTimeout(r, 700));
        if (ep !== this.epoch || !this.running) return;
        const fresh = await this.requestSnapshot(500);
        this.emitStatus(true);
        // Only publish once the snapshot confirms the queued track is loaded
        // and playing (same pattern as resolveSuggestion).
        if (fresh && fresh.videoId === videoId && !fresh.paused) {
          this.enqueueHostPublish('track_change', fresh);
        }
        this.sendQueueRemove(top.id);
      })
      .catch(() => {})
      .finally(() => {
        if (ep === this.epoch) this.autoPlayBusy = false;
      });
  }

  /**
   * v2.3: single entry point for every queue_add dispatch (restore, bulk
   * import, playlist import). Paced at >=QUEUE_ADD_MIN_SPACING_MS between
   * dispatches; prefers the relay's HTTP endpoint when a host key is present
   * (its response carries the updated room packet, so the local mirror — and
   * auto-play — see the new item immediately) and falls back to the host WS.
   * When the add could not be confirmed from the response, a post-add check
   * runs after HOST_TRACK_VERIFY_MS: if the item never landed in the relay's
   * queue it is re-sent once over the socket. Returns true when dispatched.
   */
  private async sendQueueAdd(
    videoId: string,
    title?: string | null,
    artist?: string | null,
    sender?: string,
  ): Promise<boolean> {
    if (!this.running || !this.room) return false;
    // Pacing: keep at least QUEUE_ADD_MIN_SPACING_MS between dispatches so a
    // burst import can't outrun the relay's per-room write queue.
    const waitMs = this.lastQueueSendAt + QUEUE_ADD_MIN_SPACING_MS - Date.now();
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    if (!this.running) return false;
    this.lastQueueSendAt = Date.now();

    const msg: Record<string, unknown> = { type: 'queue_add', video_id: videoId };
    if (title) msg.title = String(title).slice(0, 200);
    if (artist) msg.artist = String(artist).slice(0, 200);
    if (sender) msg.sender = String(sender).slice(0, 32);

    let sent = false;
    let confirmed = false;
    if (this.mode === 'host' && this.relayKey) {
      try {
        const res = await fetchWithTimeout(
          `${this.relayOrigin}/room/${encodeURIComponent(this.room)}/queue`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${this.relayKey}`,
            },
            body: JSON.stringify({
              video_id: videoId,
              title: msg.title ?? null,
              artist: msg.artist ?? null,
            }),
          },
          6_000,
          this.controllers,
        );
        if (res.ok) {
          sent = true;
          // The relay answers with the full updated room packet (or a bare
          // {ok:true} ack): apply it so the local mirror stays in sync.
          const data: unknown = await res.json().catch(() => null);
          if (isRecord(data) && Array.isArray(data.queue)) {
            this.hostPacket = {
              ...(this.hostPacket ?? {}),
              ...data,
              queue: data.queue,
            } as unknown as RoomStatePacket;
            this.emitStatus();
            this.maybeSnapshotHostQueue();
            confirmed = data.queue.some(
              (r) => isRecord(r) && r.video_id === videoId,
            );
          }
        }
      } catch {
        // Relay unreachable — fall through to the socket path below.
      }
    }
    if (!sent) {
      const ws = this.hostWs;
      if (!ws || ws.readyState !== WS_OPEN) return false;
      try {
        ws.send(JSON.stringify(msg));
        sent = true;
      } catch {
        // Socket died mid-send; the item stays missing until the next attempt.
        return false;
      }
    }

    if (!confirmed) {
      const ep = this.epoch;
      setTimeout(() => {
        void this.verifyQueueAdd(videoId, ep);
      }, HOST_TRACK_VERIFY_MS);
    }
    return true;
  }

  /**
   * Post-add check (HOST_TRACK_VERIFY_MS after the dispatch): pulls the
   * authoritative room state once. If the item landed, the packet is applied
   * to the local mirror; if it never made it, the add is re-sent once over
   * the host socket (best effort — the relay echo re-syncs either way).
   */
  private async verifyQueueAdd(videoId: string, ep: number): Promise<void> {
    if (ep !== this.epoch || !this.running || this.mode !== 'host') return;
    try {
      const res = await fetchWithTimeout(
        stateJsonUrl(this.relayOrigin, this.room),
        {},
        6_000,
        this.controllers,
      );
      if (!res.ok) return;
      const data: unknown = await res.json().catch(() => null);
      if (!isRecord(data) || !Array.isArray(data.queue)) return;
      const found = data.queue.some(
        (r) => isRecord(r) && r.video_id === videoId,
      );
      if (found) {
        this.hostPacket = {
          ...(this.hostPacket ?? {}),
          ...data,
          queue: data.queue,
        } as unknown as RoomStatePacket;
        this.emitStatus();
        this.maybeSnapshotHostQueue();
        return;
      }
      // The add never landed — retry once over the socket.
      const ws = this.hostWs;
      if (ws && ws.readyState === WS_OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'queue_add', video_id: videoId }));
        } catch {
          // Best effort; the next restore/snapshot pass will re-add it.
        }
      }
    } catch {
      // Verification is best-effort; the relay echo re-syncs the mirror.
    }
  }

  /**
   * v2.3: removes a queue item. Updates the local mirror optimistically first
   * (so auto-play and the panels react immediately — the relay echo
   * re-syncs authoritatively), then dispatches over the host socket with an
   * HTTP fallback when the socket is down (relay requires host auth).
   */
  private sendQueueRemove(id: string): void {
    // Optimistic local mirror update.
    if (this.hostPacket && Array.isArray(this.hostPacket.queue)) {
      const next = this.hostPacket.queue.filter((r) => r.id !== id);
      if (next.length !== this.hostPacket.queue.length) {
        this.hostPacket = { ...this.hostPacket, queue: next };
        this.emitStatus();
        this.maybeSnapshotHostQueue();
      }
    }
    const ws = this.hostWs;
    if (ws && ws.readyState === WS_OPEN) {
      try {
        ws.send(JSON.stringify({ type: 'queue_remove', id }));
        return;
      } catch {
        // Socket died mid-send; fall through to the HTTP path.
      }
    }
    if (this.mode === 'host' && this.relayKey) {
      fetchWithTimeout(
        `${this.relayOrigin}/rooms/${this.room}/queue-remove`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${this.relayKey}`,
          },
          body: JSON.stringify({ id }),
        },
        6_000,
        this.controllers,
      ).catch(() => {
        // Best effort; the item stays queued until the next attempt.
      });
    }
  }

  private cancelHostSeek(): void {
    if (this.hostSeekTimer) {
      clearTimeout(this.hostSeekTimer);
      this.hostSeekTimer = null;
    }
  }

  private scheduleHostSeek(): void {
    this.cancelHostSeek();
    const epoch = this.epoch;
    // Seek events are debounced 250ms just like the Phase 1 bridge.
    this.hostSeekTimer = setTimeout(() => {
      this.hostSeekTimer = null;
      if (epoch !== this.epoch || !this.running || !this.claimed) return;
      this.enqueueHostPublish('seek');
    }, 250);
  }

  private enqueueHostPublish(
    reason: PublishReason,
    overrideSnapshot?: PlayerSnapshot,
  ): void {
    if (!this.running || !this.claimed) return;
    if (Date.now() < this.hostPublishBlockedUntil) {
      // Rate-limited: drop this publish — the trailing cooldown publish sends
      // the newest state once the relay allows again.
      return;
    }
    const epoch = this.epoch;
    this.hostPublishChain = this.hostPublishChain
      .then(async () => {
        if (epoch !== this.epoch || !this.running || !this.claimed) return;
        if (Date.now() < this.hostPublishBlockedUntil) return;
        const snapshot =
          overrideSnapshot ??
          this.snapshot ??
          (await this.requestSnapshot(SNAPSHOT_TIMEOUT_MS));
        if (!snapshot || epoch !== this.epoch) return;
        if (Date.now() < this.hostPublishBlockedUntil) return;
        await this.publishHostState(reason, snapshot, epoch);
      })
      .catch((err: unknown) => {
        if (epoch === this.epoch) {
          this.error = `Publish failed: ${errorMessage(err)}`;
          this.emitStatus(true);
        }
      });
  }

  private roomStatusFor(snapshot: PlayerSnapshot): RoomStatus {
    if (snapshot.isAd) return 'ad_break';
    if (snapshot.videoId || snapshot.title) return 'live';
    return 'idle';
  }

  /**
   * v2.3: hold idle host publishes for `ms` milliseconds while a queue import
   * is in flight, so an empty/idle state publish cannot clobber the imported
   * playlist and queue. Idle publishes resume once Date.now() passes the hold.
   */
  holdIdlePublishes(ms: number): void {
    this.queueImportBusyUntil = Math.max(
      this.queueImportBusyUntil,
      Date.now() + ms,
    );
  }

  /** v2.3: set the active playlist badge published with the host state. */
  setActivePlaylist(title: string, url: string): void {
    this.activePlaylistTitle = title.trim().slice(0, 120);
    this.activePlaylistUrl = url.trim().slice(0, 256);
    // v2.3: the playlist badge is part of the saved snapshot — refresh it.
    this.maybeSnapshotHostQueue();
  }

  // -------------------------------------------------------------------------
  // v2.3: per-room saved host queue snapshots (extension parity). The relay
  // keeps the room queue only while the room is live, so toggling Host off and
  // back on quickly would lose a hand-curated queue. We snapshot every change
  // locally (keyed by room in the plugin config) and re-add anything missing
  // when the host claims the room again. See restoreHostQueue().
  // -------------------------------------------------------------------------

  /** Signature of the live queue mirror + playlist badge, for change detection. */
  private hostQueueSig(): string {
    const tracks = (this.hostPacket?.queue ?? []).map((r) => [
      r.video_id,
      r.title || '',
      r.artist || '',
    ]);
    return JSON.stringify({
      tracks,
      playlist: [this.activePlaylistTitle, this.activePlaylistUrl],
    });
  }

  /** Fire-and-forget snapshot when the live queue mirror actually changed. */
  private maybeSnapshotHostQueue(): void {
    if (this.suppressHostQueueSnapshot) return;
    if (this.mode !== 'host' || !this.running) return;
    const sig = this.hostQueueSig();
    if (sig === this.lastHostQueueSig) return;
    this.lastHostQueueSig = sig;
    void this.snapshotHostQueue().catch(() => {});
  }

  /** Record the current queue mirror as this room's saved snapshot. */
  private async snapshotHostQueue(): Promise<void> {
    if (this.suppressHostQueueSnapshot) return;
    const room = validRoomId(this.config.room);
    if (!room || this.mode !== 'host' || !this.running) return;
    const cfg = await this.ctx.getConfig();
    const all: Record<string, SavedHostQueue> = {
      ...(cfg.savedHostQueues ?? {}),
    };
    all[room] = {
      tracks: (this.hostPacket?.queue ?? []).map((r) => ({
        videoId: r.video_id,
        title: r.title || null,
        artist: r.artist || null,
        // Relay queue items carry no duration; keep the field for parity.
        durationS: null,
      })),
      playlistTitle: this.activePlaylistTitle,
      playlistUrl: this.activePlaylistUrl,
      updatedAt: Date.now(),
    };
    await this.ctx.setConfig({ savedHostQueues: all });
  }

  /**
   * Host start: re-add tracks from this room's saved snapshot that the relay no
   * longer holds. Dedupes against whatever the relay still has (fetched with a
   * timeout so an unreachable relay doesn't stall startup), paced at 50ms per
   * track like the bulk import so the WS path keeps up.
   */
  private async restoreHostQueue(): Promise<void> {
    const room = validRoomId(this.config.room);
    if (!room || this.mode !== 'host' || !this.running) return;
    const cfg = await this.ctx.getConfig();
    const snap = cfg.savedHostQueues?.[room];
    if (!snap || !Array.isArray(snap.tracks) || snap.tracks.length === 0) {
      return;
    }
    this.suppressHostQueueSnapshot = true;
    // Protect the live queue while we diff + re-add: an idle publish in this
    // window would wipe whatever the relay still holds.
    this.holdIdlePublishes(30_000);
    try {
      // Dedupe against the live relay queue (a quick toggle may not have wiped it).
      const liveIds = new Set<string>();
      try {
        const res = await fetchWithTimeout(
          stateJsonUrl(this.relayOrigin, this.room),
          {},
          6_000,
          this.controllers,
        );
        if (res.ok) {
          const data = (await res.json().catch(() => null)) as {
            queue?: QueueItem[];
          } | null;
          if (data && Array.isArray(data.queue)) {
            for (const r of data.queue) {
              if (r && r.video_id) liveIds.add(r.video_id);
            }
          }
        }
      } catch {
        // Relay unreachable — restore everything from the snapshot.
      }

      const missing = snap.tracks
        .filter(
          (t) => t && isValidVideoId(t.videoId) && !liveIds.has(t.videoId),
        )
        .slice(0, QUEUE_MAX_ITEMS);
      if (missing.length === 0) return;

      // The host socket may still be connecting right after beginHostSession();
      // give it a moment before streaming the re-adds.
      const wsDeadline = Date.now() + 5_000;
      while (
        (!this.hostWs || this.hostWs.readyState !== WS_OPEN) &&
        this.running &&
        Date.now() < wsDeadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      this.holdIdlePublishes(30_000 + missing.length * 2_000);
      const ws = this.hostWs;
      for (const t of missing) {
        // Bail out early if the engine stopped or the host socket was replaced.
        if (!this.running || this.mode !== 'host' || this.hostWs !== ws) break;
        if (!ws || ws.readyState !== WS_OPEN) break;
        await this.sendQueueAdd(t.videoId, t.title, t.artist);
        this.holdIdlePublishes(30_000);
      }
      // Refresh the advertised playlist badge if the snapshot had one and none is live.
      if (snap.playlistUrl && !this.activePlaylistUrl) {
        this.setActivePlaylist(snap.playlistTitle, snap.playlistUrl);
      }
    } finally {
      this.suppressHostQueueSnapshot = false;
      await this.snapshotHostQueue().catch(() => {});
      this.lastHostQueueSig = this.hostQueueSig();
    }
  }

  /** v2.3: host clears the entire Up-Next Queue and drops the room's saved snapshot. */
  async clearHostQueue(): Promise<{
    ok: boolean;
    removed?: number;
    error?: string;
  }> {
    if (!this.running || this.mode !== 'host') {
      return { ok: false, error: 'Clearing the queue is host-only.' };
    }
    this.holdIdlePublishes(30_000);
    this.suppressHostQueueSnapshot = true;
    let removed = 0;
    try {
      // The relay has no clear endpoint — remove items one-by-one while the
      // removals stream out over the host socket.
      for (const item of [...(this.hostPacket?.queue ?? [])]) {
        if (!this.running || this.mode !== 'host') break;
        this.sendQueueRemove(item.id);
        removed += 1;
        this.holdIdlePublishes(30_000);
      }
    } finally {
      // Clear the playlist badge while still suppressed so the emptied queue
      // cannot re-snapshot over the snapshot we are about to delete.
      this.setActivePlaylist('', '');
      this.suppressHostQueueSnapshot = false;
      await this.deleteSavedHostQueue();
      this.lastHostQueueSig = this.hostQueueSig();
    }
    return { ok: true, removed };
  }

  /** Drops this room's saved queue snapshot from the plugin config. */
  private async deleteSavedHostQueue(): Promise<void> {
    const room = validRoomId(this.config.room);
    if (!room) return;
    try {
      const cfg = await this.ctx.getConfig();
      const all: Record<string, SavedHostQueue> = {
        ...(cfg.savedHostQueues ?? {}),
      };
      delete all[room];
      await this.ctx.setConfig({ savedHostQueues: all });
    } catch {
      // Config write failed; the next snapshot will overwrite it anyway.
    }
  }

  private hostStateBody(snapshot: PlayerSnapshot): HostStatePublish {
    const body: HostStatePublish = {
      status: this.roomStatusFor(snapshot),
      video_id: snapshot.videoId,
      artist: snapshot.artist,
      title: snapshot.title,
      duration_s: snapshot.duration,
      pos: Math.max(0, snapshot.currentTime),
      is_playing: !snapshot.paused,
      listed: this.config.listed,
      tag: this.config.tag,
      allow_suggestions: this.config.allowSuggestions,
      allow_queue: this.config.allowQueue,
      // v2.1: spicy-tier reactions for Web/OBS clients (host opt-in).
      allow_spicy_emotes: this.config.allowSpicyEmotes,
      // v1.7: host queue length cap in seconds (0 = no limit).
      max_queue_duration_s: this.config.maxQueueDurationS,
      // v1.5: ducking flag always travels so followers can show the badge;
      // host_volume only when the host opted into volume sync.
      ducking: this.ducking,
    };
    if (this.config.syncHostVolume) {
      body.host_volume = this.effectiveHostVolume();
    }
    // v1.6: always publish the live stream URL (empty string clears it);
    // the relay sanitizes with validateStreamUrl before storing.
    body.stream_url = this.config.streamUrl.trim().slice(0, 256);
    // v1.8: always publish the Discord invite link (empty string clears it);
    // the relay sanitizes with validateDiscordUrl before storing.
    body.discord_url = this.config.discordUrl.trim().slice(0, 120);
    // v2.0: always publish the room accent color (empty string clears it);
    // the relay validates it as #rrggbb hex before storing.
    body.accent_color = this.config.accentColor.trim().slice(0, 7);
    // v2.2: always publish the Discord webhook URL (empty string clears it);
    // the relay stores it privately for Now Playing embeds and never echoes
    // it back in packets, state.json, or WebSocket broadcasts.
    body.discord_webhook_url = this.config.discordWebhookUrl.trim().slice(0, 256);
    // v2.3: always publish the active playlist badge (empty string clears it).
    body.playlist_title = this.activePlaylistTitle;
    body.playlist_url = this.activePlaylistUrl;
    return body;
  }

  /** POST /rooms/:room/state with the relay key; parses the packet on 2xx. */
  private async postRoomState(
    body: HostStatePublish,
  ): Promise<{ res: Response; packet: RoomStatePacket | null }> {
    if (!this.relayKey) throw new Error('Host relay key is not available.');
    const res = await fetchWithTimeout(
      `${this.relayOrigin}/rooms/${this.room}/state`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': `Bearer ${this.relayKey}`,
        },
        body: JSON.stringify(body),
      },
      10_000,
      this.controllers,
    );
    const rawBody: unknown = res.ok ? await res.json().catch(() => null) : null;
    if (isRecord(rawBody) && isFiniteNumber(rawBody.listeners)) {
      this.listeners = rawBody.listeners;
    }
    const packet = parseRoomPacket(rawBody);
    return { res, packet };
  }

  private async publishHostState(
    _reason: PublishReason,
    snapshot: PlayerSnapshot,
    epoch: number,
  ): Promise<void> {
    if (!this.relayKey || epoch !== this.epoch) return;
    const status = this.roomStatusFor(snapshot);
    // v2.3: a queue import is in flight — skip idle publishes so an empty
    // state cannot clobber the imported playlist and queue.
    if (status === 'idle' && Date.now() < this.queueImportBusyUntil) return;
    const { res, packet } = await this.postRoomState(
      this.hostStateBody(snapshot),
    );
    if (epoch !== this.epoch) return;
    if (res.status === 429) {
      const bodyText = await res.text().catch(() => '');
      if (this.isDefaultRelay() && isPlatformDailyLimit429(res.status, bodyText)) {
        // Platform daily limit — backing off won't help until 00:00 UTC.
        this.error = QUOTA_ERROR;
        this.emitStatus(true);
        return;
      }
      this.error = 'Relay rate-limited (429) — backing off.';
      this.startHostPublishCooldown(res, epoch);
      this.emitStatus(true);
      return;
    }
    if (!res.ok) {
      throw new Error(
        `Publish failed: HTTP ${res.status}${await readResponseError(res)}`,
      );
    }
    if (packet) {
      this.relayVersion = packet.relay_version ?? null;
      this.minPluginVersion = packet.min_plugin_version ?? null;
      // The response packet carries the relay-owned Up-Next Queue (v1.4).
      this.hostPacket = packet;
      // v2.3: the host queue emptied — clear the active playlist badge so
      // listeners never see a stale playlist link.
      if ((packet.queue?.length ?? 0) === 0) {
        this.activePlaylistTitle = '';
        this.activePlaylistUrl = '';
      }
      // v2.3: the response packet carries the relay-owned queue; refresh the
      // saved snapshot when it changed (deduped by signature).
      this.maybeSnapshotHostQueue();
    }
    this.hasPublished = true;
    this.connected = true;
    this.error = null;
    this.emitStatus();

    if (epoch !== this.epoch || !this.claimed) return;
    await this.checkinExternalDirectory(status, snapshot, packet, epoch);
  }

  /** Enforces a host-wide publish cooldown after a relay 429. */
  private startHostPublishCooldown(res: Response, epoch: number): void {
    const waitMs = retryAfterMs(res);
    this.hostPublishBlockedUntil = Date.now() + waitMs;
    if (this.hostCooldownTimer) clearTimeout(this.hostCooldownTimer);
    this.hostCooldownTimer = setTimeout(() => {
      this.hostCooldownTimer = null;
      this.hostPublishBlockedUntil = 0;
      if (epoch !== this.epoch || !this.running || !this.claimed) return;
      // One trailing publish so only the newest state is sent. Fetch a fresh
      // snapshot rather than reusing a possibly stale cached one, and skip
      // the publish entirely when no fresh snapshot is available.
      (async () => {
        const fresh = await this.requestSnapshot(SNAPSHOT_TIMEOUT_MS);
        if (epoch !== this.epoch || !this.running || !this.claimed) return;
        if (fresh !== null) this.enqueueHostPublish('state', fresh);
      })().catch(() => {});
    }, waitMs);
  }

  private async checkinExternalDirectory(
    status: RoomStatus,
    snapshot: PlayerSnapshot,
    packet: RoomStatePacket | null,
    epoch: number,
  ): Promise<void> {
    if (
      !this.directoryOrigin ||
      this.directoryOrigin === this.relayOrigin ||
      !this.directoryKeyPromise ||
      !this.config.masterSecret
    ) {
      return;
    }
    const shouldList =
      this.config.listed &&
      status !== 'idle' &&
      isValidDirectoryTag(this.config.tag);
    if (!shouldList && !this.directoryListed) return;
    if (epoch !== this.epoch) return;

    try {
      const directoryKey = await this.directoryKeyPromise;
      if (epoch !== this.epoch) return;
      const nowPlaying = [snapshot.artist, snapshot.title]
        .filter(
          (part): part is string =>
            typeof part === 'string' && part.trim().length > 0,
        )
        .join(' - ');
      const res = await fetchWithTimeout(
        `${this.directoryOrigin}/directory/checkin`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'authorization': `Bearer ${directoryKey}`,
          },
          body: JSON.stringify({
            room: this.room,
            tag: this.config.tag,
            relay_url: this.relayOrigin,
            started_at: packet?.started_at ?? Date.now(),
            status: shouldList ? status : 'idle',
            now_playing: nowPlaying,
          }),
        },
        10_000,
        this.controllers,
      );
      // Read the body once: it doubles as the platform-quota check and is
      // drained so fetchWithTimeout releases its controller instead of
      // retaining it until engine stop.
      const bodyText = await res.text().catch(() => '');
      if (epoch !== this.epoch) return;
      if (res.ok) {
        this.directoryListed = shouldList;
      } else if (
        this.directoryOrigin === DEFAULT_RELAY_ORIGIN &&
        isPlatformDailyLimit429(res.status, bodyText)
      ) {
        this.error = QUOTA_ERROR;
        this.emitStatus();
      }
    } catch {
      // External directory check-in is best-effort.
    }
  }

  private async publishHostIdleBestEffort(
    relayKey: string,
    snapshot: PlayerSnapshot | null,
  ): Promise<void> {
    // Runs during stop() after engine controllers are cleared, so these use
    // fetchBestEffort with their own independent timeouts.
    try {
      await fetchBestEffort(
        `${this.relayOrigin}/rooms/${this.room}/state`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'authorization': `Bearer ${relayKey}`,
          },
          body: JSON.stringify({
            status: 'idle',
            video_id: snapshot?.videoId ?? null,
            artist: snapshot?.artist ?? null,
            title: snapshot?.title ?? null,
            duration_s: snapshot?.duration ?? null,
            pos: snapshot?.currentTime ?? 0,
            is_playing: false,
            listed: false,
          }),
        },
        8_000,
      );
    } catch {
      // Best-effort graceful host shutdown.
    }
    if (
      this.directoryOrigin &&
      this.directoryOrigin !== this.relayOrigin &&
      this.directoryKeyPromise
    ) {
      try {
        const directoryKey = await this.directoryKeyPromise;
        await fetchBestEffort(
          `${this.directoryOrigin}/directory/checkin`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'authorization': `Bearer ${directoryKey}`,
            },
            body: JSON.stringify({
              room: this.room,
              tag: this.config.tag,
              relay_url: this.relayOrigin,
              status: 'idle',
            }),
          },
          8_000,
        );
      } catch {
        // Best-effort directory delist.
      }
    }
  }

  private clearHostTimers(): void {
    if (this.hostKeepaliveTimer) {
      clearInterval(this.hostKeepaliveTimer);
      this.hostKeepaliveTimer = null;
    }
    if (this.hostCooldownTimer) {
      clearTimeout(this.hostCooldownTimer);
      this.hostCooldownTimer = null;
    }
    this.hostPublishBlockedUntil = 0;
    this.cancelHostSeek();
    if (this.hostVolumeTimer) {
      clearTimeout(this.hostVolumeTimer);
      this.hostVolumeTimer = null;
    }
    this.closeHostWs();
  }

  private closeHostWs(): void {
    if (this.hostWsRetryTimer) {
      clearTimeout(this.hostWsRetryTimer);
      this.hostWsRetryTimer = null;
    }
    if (this.hostWs) {
      const ws = this.hostWs;
      this.hostWs = null;
      try {
        ws.close();
      } catch {
        // Ignore close failures.
      }
    }
  }

  // -------------------------------------------------------------------------
  // Host mode: suggestion socket (listener -> host track suggestions)
  // -------------------------------------------------------------------------

  /**
   * Opens the host's own room WebSocket so the relay can forward listener
   * track suggestions directly to this engine. The socket authenticates with
   * a hello carrying the relay key; state publishing stays on HTTP POST, so
   * this socket is purely best-effort and reconnects on close while live.
   */
  private connectHostWs(epoch: number): void {
    if (
      epoch !== this.epoch ||
      !this.running ||
      this.mode !== 'host' ||
      !this.claimed ||
      !this.relayKey
    ) {
      return;
    }
    let ws: WebSocket;
    try {
      ws = new WebSocket(roomWsUrl(this.relayOrigin, this.room));
    } catch {
      this.scheduleHostWsReconnect(epoch);
      return;
    }
    this.hostWs = ws;

    ws.addEventListener('open', () => {
      if (epoch !== this.epoch || this.hostWs !== ws) {
        try {
          ws.close();
        } catch {
          // Ignore.
        }
        return;
      }
      if (!this.relayKey) return;
      try {
        ws.send(
          JSON.stringify({ type: 'hello', role: 'host', key: this.relayKey }),
        );
      } catch {
        // Socket died mid-handshake; the close handler will retry.
      }
    });

    ws.addEventListener('message', (event: MessageEvent) => {
      if (epoch !== this.epoch || this.hostWs !== ws) return;
      const data = typeof event.data === 'string' ? event.data : '';
      if (!data) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        return;
      }
      if (!isRecord(parsed)) return;
      if (parsed.type === 'hello_ok') {
        if (isFiniteNumber(parsed.listeners)) {
          this.listeners = parsed.listeners;
          this.emitStatus();
        }
        return;
      }
      if (parsed.type === 'reaction') {
        this.forwardReaction(parsed);
        return;
      }
      // The relay broadcasts full room packets to every socket in the room,
      // including this host socket — keep a copy for queue visibility and
      // auto-play (v1.4). Packets carry `v: 1` and a numeric `seq`.
      if (parsed.v === 1 && typeof parsed.seq === 'number') {
        this.hostPacket = parsed as unknown as RoomStatePacket;
        this.emitStatus();
        // v2.3: the relay broadcast a fresh room packet — refresh the saved
        // queue snapshot when the queue actually changed.
        this.maybeSnapshotHostQueue();
        return;
      }
      if (parsed.type !== 'suggestion') return;
      const id = parsed.id;
      const videoId = parsed.video_id;
      if (typeof id !== 'string' || !isValidVideoId(videoId)) return;
      const title =
        typeof parsed.title === 'string' && parsed.title.trim().length > 0
          ? parsed.title.trim()
          : null;
      const receivedAt = isFiniteNumber(parsed.received_at)
        ? parsed.received_at
        : Date.now();
      const sender =
        typeof parsed.sender === 'string' && parsed.sender.trim().length > 0
          ? parsed.sender.trim()
          : 'Listener';
      this.suggestions.push({ id, videoId, title, sender, receivedAt });
      while (this.suggestions.length > MAX_PENDING_SUGGESTIONS) {
        this.suggestions.shift();
      }
      this.emitStatus(true);
    });

    ws.addEventListener('close', () => {
      if (this.hostWs !== ws) return;
      this.hostWs = null;
      this.scheduleHostWsReconnect(epoch);
    });
  }

  private scheduleHostWsReconnect(epoch: number, delayMs = WS_RETRY_MS): void {
    if (
      epoch !== this.epoch ||
      !this.running ||
      this.mode !== 'host' ||
      !this.claimed
    ) {
      return;
    }
    if (this.hostWsRetryTimer) clearTimeout(this.hostWsRetryTimer);
    this.hostWsRetryTimer = setTimeout(() => {
      this.hostWsRetryTimer = null;
      if (this.hostWs) return;
      this.connectHostWs(epoch);
    }, delayMs);
  }

  /**
   * Listener "Suggest a Track": accepts a YouTube Music URL or bare 11-char
   * video id and sends it over the room socket. The relay validates,
   * rate-limits and forwards to the host only.
   */
  async suggestTrack(raw: unknown): Promise<{ ok: boolean; error?: string }> {
    if (!this.running || this.mode !== 'listener') {
      return {
        ok: false,
        error: 'Suggestions are only available in Listener mode.',
      };
    }
    const ws = this.ws;
    if (!ws || ws.readyState !== WS_OPEN) {
      return { ok: false, error: 'Not connected to the relay yet.' };
    }
    const payload = isRecord(raw) ? raw : { input: raw };
    const videoId = extractVideoId(payload.input ?? raw);
    if (!videoId) {
      return {
        ok: false,
        error: 'Enter a YouTube Music link or an 11-character video ID.',
      };
    }
    const rawSender =
      typeof payload.sender === 'string'
        ? payload.sender.trim()
        : this.config.displayName.trim();
    const displayName = rawSender.slice(0, 24);
    let title: string | undefined;
    // Bound the optional metadata lookup with one shared deadline so a slow
    // oembed/watch fetch cannot stall the suggestion indefinitely.
    const metaController = new AbortController();
    const metaTimer = setTimeout(
      () => metaController.abort(),
      SUGGEST_META_TIMEOUT_MS,
    );
    try {
      const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
      const res = await fetch(
        `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watchUrl)}`,
        { signal: metaController.signal },
      );
      if (res.ok) {
        const meta = (await res.json()) as {
          title?: unknown;
          author_name?: unknown;
        };
        if (typeof meta.title === 'string' && meta.title.trim().length > 0) {
          const songTitle = meta.title.trim();
          const author =
            typeof meta.author_name === 'string'
              ? meta.author_name.replace(/\s*-\s*Topic$/i, '').trim()
              : '';
          title = (
            author.length > 0 ? `${songTitle} — ${author}` : songTitle
          ).slice(0, 120);
        }
      }
      if (!title) {
        const pageRes = await fetch(watchUrl, {
          signal: metaController.signal,
        });
        if (pageRes.ok) {
          const html = await pageRes.text();
          const m = /<title>([^<]+)<\/title>/i.exec(html);
          if (m?.[1]) {
            const cleaned = m[1].replace(/\s*-\s*YouTube\s*$/i, '').trim();
            if (cleaned.length > 0 && cleaned.toLowerCase() !== 'youtube') {
              title = cleaned.slice(0, 120);
            }
          }
        }
      }
    } catch {
      // Optional metadata lookup; fall back to videoId if unavailable.
    } finally {
      clearTimeout(metaTimer);
    }
    // The socket may have closed or been replaced during the metadata lookup.
    if (this.ws !== ws || ws.readyState !== WS_OPEN) {
      return {
        ok: false,
        error: 'Relay connection closed while fetching track info.',
      };
    }
    try {
      ws.send(
        JSON.stringify({
          type: 'suggest',
          video_id: videoId,
          ...(title ? { title } : {}),
          ...(displayName.length > 0 ? { sender: displayName } : {}),
        }),
      );
    } catch {
      return { ok: false, error: 'Could not send the suggestion.' };
    }
    return { ok: true };
  }

  /**
   * Host resolves a pending suggestion: dismiss it, or load and play it now.
   * Playing reuses the normal remote-action path so the renderer loads the
   * track and the host publishes the new state like any other change.
   */
  resolveSuggestion(raw: unknown): { ok: boolean; error?: string } {
    if (!this.running || this.mode !== 'host') {
      return {
        ok: false,
        error: 'Suggestions can only be resolved in Host mode.',
      };
    }
    if (!isRecord(raw) || typeof raw.id !== 'string') {
      return { ok: false, error: 'Invalid suggestion payload.' };
    }
    const action = raw.action;
    if (action !== 'play' && action !== 'dismiss') {
      return { ok: false, error: 'Invalid suggestion action.' };
    }
    const index = this.suggestions.findIndex((s) => s.id === raw.id);
    if (index === -1) {
      return { ok: false, error: 'That suggestion is no longer pending.' };
    }
    const [suggestion] = this.suggestions.splice(index, 1);
    this.emitStatus(true);
    if (action === 'play' && suggestion) {
      const ep = this.epoch;
      const suggestedVideoId = suggestion.videoId;
      this.dispatchRemote(
        [
          { type: 'load', videoId: suggestion.videoId, startSeconds: 0 },
          { type: 'rate', rate: 1 },
          { type: 'play' },
        ],
        ep,
      )
        .then(async () => {
          await new Promise((r) => setTimeout(r, 700));
          if (ep !== this.epoch || !this.running) return;
          const snapshot = await this.requestSnapshot(500);
          this.emitStatus(true);
          // The renderer may drop player events while applying the remote
          // action, so publish only once the snapshot confirms the suggested
          // track is actually loaded and playing in this session.
          if (
            !snapshot ||
            ep !== this.epoch ||
            snapshot.videoId !== suggestedVideoId ||
            snapshot.paused
          ) {
            return;
          }
          this.enqueueHostPublish('track_change', snapshot);
        })
        .catch(() => {});
    }
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // Live emoji reactions (v1.3): send in host or listener mode, receive in
  // both and forward to the renderer for the floating-emoji animation.
  // -------------------------------------------------------------------------

  /**
   * Sends a reaction over whichever room socket this engine owns (host:
   * hostWs, listener: ws). The relay validates the emoji, rate-limits per
   * socket and broadcasts to every socket in the room. Reactions may be
   * anonymous: an empty sender is simply omitted.
   */
  sendReaction(raw: unknown): { ok: boolean; error?: string } {
    if (!this.running) {
      return { ok: false, error: 'Engine is not running.' };
    }
    const payload = isRecord(raw) ? raw : { emoji: raw };
    const emoji = payload.emoji;
    if (!isValidReaction(emoji)) {
      return { ok: false, error: 'That reaction is not allowed.' };
    }
    const ws = this.mode === 'host' ? this.hostWs : this.ws;
    if (!ws || ws.readyState !== WS_OPEN) {
      return { ok: false, error: 'Not connected to the relay yet.' };
    }
    const now = Date.now();
    if (now - this.lastReactAt < REACTION_MIN_INTERVAL_MS) {
      return { ok: false, error: 'Slow down — one reaction at a time.' };
    }
    this.lastReactAt = now;

    const rawSender =
      typeof payload.sender === 'string'
        ? payload.sender.trim()
        : this.config.displayName.trim();
    const sender = rawSender.slice(0, 32);
    try {
      ws.send(
        JSON.stringify({
          type: 'react',
          emoji,
          ...(sender.length > 0 ? { sender } : {}),
        }),
      );
    } catch {
      return { ok: false, error: 'Could not send the reaction.' };
    }
    return { ok: true };
  }

  /** Validates an incoming relay reaction broadcast and forwards it to the renderer. */
  private forwardReaction(parsed: Record<string, unknown>): void {
    const emoji = parsed.emoji;
    if (!isValidReaction(emoji)) return;
    const sender =
      typeof parsed.sender === 'string' && parsed.sender.trim().length > 0
        ? parsed.sender.trim().slice(0, 32)
        : null;
    try {
      this.ctx.ipc.send(IPC.reaction, { emoji, sender });
    } catch {
      // Renderer may be gone during shutdown.
    }
  }

  // -------------------------------------------------------------------------
  // Collaborative Up-Next Queue (v1.4): vote/remove/play IPC entry points.
  // The relay owns the queue — these only forward messages over the room
  // socket; the broadcast packet refreshes every panel via emitStatus().
  // -------------------------------------------------------------------------

  /** Toggles this socket's vote on a queue item (relay enforces allow_queue). */
  queueVote(raw: unknown): { ok: boolean; error?: string } {
    if (!this.running) {
      return { ok: false, error: 'Engine is not running.' };
    }
    const id = isRecord(raw) && typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id) return { ok: false, error: 'Missing queue item id.' };
    const ws = this.mode === 'host' ? this.hostWs : this.ws;
    if (!ws || ws.readyState !== WS_OPEN) {
      return { ok: false, error: 'Not connected to the relay yet.' };
    }
    try {
      ws.send(JSON.stringify({ type: 'queue_vote', id }));
    } catch {
      return { ok: false, error: 'Could not send the vote.' };
    }
    return { ok: true };
  }

  /** Host removes a queue item over the host socket (relay requires host auth). */
  queueRemove(raw: unknown): { ok: boolean; error?: string } {
    if (!this.running || this.mode !== 'host') {
      return { ok: false, error: 'Only the host can remove queue items.' };
    }
    const id = isRecord(raw) && typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id) return { ok: false, error: 'Missing queue item id.' };
    const ws = this.hostWs;
    if (!ws || ws.readyState !== WS_OPEN) {
      return { ok: false, error: 'Not connected to the relay yet.' };
    }
    try {
      ws.send(JSON.stringify({ type: 'queue_remove', id }));
    } catch {
      return { ok: false, error: 'Could not remove the queue item.' };
    }
    return { ok: true };
  }

  /** Host plays a queue item now and drops it from the queue. */
  async queuePlay(raw: unknown): Promise<{ ok: boolean; error?: string }> {
    if (!this.running || this.mode !== 'host') {
      return { ok: false, error: 'Queue playback is host-only.' };
    }
    const id = isRecord(raw) && typeof raw.id === 'string' ? raw.id.trim() : '';
    let item = (this.hostPacket?.queue ?? []).find((q) => q.id === id);
    if (!item) {
      // Local mirror may be stale (e.g. right after startup, before the first
      // relay broadcast landed): pull the authoritative packet once and retry.
      try {
        const res = await fetchWithTimeout(
          stateJsonUrl(this.relayOrigin, this.room),
          {},
          6_000,
          this.controllers,
        );
        if (res.ok) {
          const data: unknown = await res.json().catch(() => null);
          if (isRecord(data) && Array.isArray(data.queue)) {
            this.hostPacket = {
              ...(this.hostPacket ?? {}),
              ...data,
              queue: data.queue,
            } as unknown as RoomStatePacket;
            this.emitStatus();
          }
        }
      } catch {
        /* fall through to the not-found error below */
      }
      item = (this.hostPacket?.queue ?? []).find((q) => q.id === id);
    }
    if (!item || !isValidVideoId(item.video_id)) {
      return { ok: false, error: 'That queue item is no longer available.' };
    }
    // The host's intent is explicit: drop it from the queue immediately and
    // let the broadcast packet refresh both panels.
    this.sendQueueRemove(id);
    const ep = this.epoch;
    const videoId = item.video_id;
    this.dispatchRemote(
      [
        { type: 'load', videoId, startSeconds: 0 },
        { type: 'rate', rate: 1 },
        { type: 'play' },
      ],
      ep,
    )
      .then(async () => {
        await new Promise((r) => setTimeout(r, 700));
        if (ep !== this.epoch || !this.running) return;
        const snapshot = await this.requestSnapshot(500);
        this.emitStatus(true);
        // Publish only once the snapshot confirms the queued track is loaded
        // and playing (same pattern as resolveSuggestion).
        if (
          !snapshot ||
          ep !== this.epoch ||
          snapshot.videoId !== videoId ||
          snapshot.paused
        ) {
          return;
        }
        this.enqueueHostPublish('track_change', snapshot);
      })
      .catch(() => {});
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // Bulk tracklist import (v2.0): host pastes up to 25 YouTube/YT Music links
  // or "Artist - Title" lines; each line is resolved (direct id, oembed meta,
  // or YouTube search) and forwarded to the relay as a queue_add on the host
  // socket. The relay owns the queue and caps it at QUEUE_MAX_ITEMS.
  // -------------------------------------------------------------------------

  /** Resolves one pasted tracklist line into a queue_add payload. */
  private async resolveImportLine(
    line: string,
  ): Promise<{ videoId: string; title?: string; artist?: string } | null> {
    const direct = extractVideoId(line);
    if (direct) {
      const meta = await fetchOembedMeta(direct);
      return { videoId: direct, ...meta };
    }
    // "Artist - Title" (or a bare title): search YouTube for the first hit.
    const sep = line.indexOf(' - ');
    const artistPart = sep > 0 ? line.slice(0, sep).trim() : '';
    const titlePart = sep > 0 ? line.slice(sep + 3).trim() : line;
    const query = [artistPart, titlePart].filter(Boolean).join(' ');
    if (!query) return null;
    const hit = await searchYouTubeVideo(query);
    if (!hit) return null;
    return {
      videoId: hit.videoId,
      ...(hit.title ? { title: hit.title } : titlePart ? { title: titlePart } : {}),
      ...(artistPart ? { artist: artistPart } : {}),
    };
  }

  /** Host bulk-imports a pasted tracklist into the Up-Next Queue. */
  async queueImportBulk(
    raw: unknown,
  ): Promise<{ ok: boolean; added?: number; skipped?: number; error?: string }> {
    if (!this.running || this.mode !== 'host') {
      return { ok: false, error: 'Only the host can bulk-import tracks.' };
    }
    const ws = this.hostWs;
    if (!ws || ws.readyState !== WS_OPEN) {
      return { ok: false, error: 'Not connected to the relay yet.' };
    }
    const rawLines = isRecord(raw) && Array.isArray(raw.lines) ? raw.lines : [];
    const lines = rawLines
      .filter((line): line is string => typeof line === 'string')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .slice(0, BULK_IMPORT_MAX_LINES);
    if (lines.length === 0) {
      return { ok: false, error: 'Nothing to import.' };
    }
    // Never exceed the relay's queue cap: only forward as many lines as fit.
    const currentCount = this.hostPacket?.queue?.length ?? 0;
    const room = Math.max(0, QUEUE_MAX_ITEMS - currentCount);
    if (room === 0) {
      return { ok: false, error: 'The Up-Next Queue is already full.' };
    }
    const batch = lines.slice(0, room);
    const sender = this.config.displayName.trim().slice(0, 24);
    let added = 0;
    let skipped = lines.length - batch.length;
    for (const line of batch) {
      // Bail out early if the engine stopped or the host socket was replaced.
      if (!this.running || this.mode !== 'host' || this.hostWs !== ws) break;
      if (ws.readyState !== WS_OPEN) break;
      const resolved = await this.resolveImportLine(line);
      if (!resolved || !isValidVideoId(resolved.videoId)) {
        skipped += 1;
        continue;
      }
      // Hold idle publishes across the import: the relay wipes the queue on
      // any idle publish, and this room may legitimately be idle while we add
      // tracks. sendQueueAdd paces dispatches at >=50ms internally.
      this.holdIdlePublishes(30_000);
      const sent = await this.sendQueueAdd(
        resolved.videoId,
        resolved.title,
        resolved.artist,
        sender,
      );
      if (sent) added += 1;
      else skipped += 1;
    }
    if (added === 0) {
      return {
        ok: false,
        error: 'Could not match any of those lines to a YouTube track.',
      };
    }
    return { ok: true, added, skipped };
  }

  // -------------------------------------------------------------------------
  // Playlist URL import (v2.3): host pastes a YouTube / YT Music playlist
  // link; up to PLAYLIST_IMPORT_MAX tracks are scraped from the playlist page
  // and streamed into the Up-Next Queue on the host socket, optionally
  // starting the first track immediately. Mirrors extension
  // importPlaylistUrl(). Payload: { url, replace } or a bare URL string.
  // -------------------------------------------------------------------------

  async queueImportPlaylist(
    raw: unknown,
  ): Promise<{
    ok: boolean;
    added?: number;
    cleared?: number;
    started?: boolean;
    total?: number;
    error?: string;
  }> {
    if (!this.running || this.mode !== 'host') {
      return { ok: false, error: 'Playlist import is host-only.' };
    }
    const ws = this.hostWs;
    if (!ws || ws.readyState !== WS_OPEN) {
      return { ok: false, error: 'Not connected to the relay yet.' };
    }
    const url =
      typeof raw === 'string'
        ? raw
        : isRecord(raw) && typeof raw.url === 'string'
          ? raw.url
          : '';
    const replace = isRecord(raw) && raw.replace === true;
    let listId: string;
    try {
      listId = extractPlaylistId(url);
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    let fetched: { tracks: PlaylistTrack[]; title: string };
    try {
      fetched = await fetchPlaylistTracks(listId, this.controllers);
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    if (!this.running || this.mode !== 'host') {
      return { ok: false, error: 'Engine is not running.' };
    }
    const { tracks, title } = fetched;
    if (tracks.length === 0) {
      return { ok: false, error: 'That playlist has no playable videos.' };
    }

    // Hold back idle publishes for the whole import: the relay wipes the queue
    // on any idle publish, and this room may legitimately be idle (no video
    // loaded yet) while we add tracks — which would delete them mid-import.
    this.holdIdlePublishes(30_000);

    const ep = this.epoch;
    let cleared = 0;
    let added = 0;
    let started = false;
    this.suppressHostQueueSnapshot = true;
    try {
      if (replace) {
        // The relay has no clear endpoint — remove items one-by-one from a copy
        // of the local mirror while removals stream out.
        for (const item of [...(this.hostPacket?.queue ?? [])]) {
          if (ep !== this.epoch || !this.running || this.mode !== 'host') break;
          this.sendQueueRemove(item.id);
          cleared += 1;
          this.holdIdlePublishes(30_000);
        }
      }

      const currentCount = replace ? 0 : (this.hostPacket?.queue?.length ?? 0);
      const headroom = Math.max(0, QUEUE_MAX_ITEMS - currentCount);
      const limit = Math.min(tracks.length, headroom);
      if (limit > 0 && !this.config.autoPlayQueue) {
        // Imported tracks are meaningless unless the queue auto-advances.
        this.config.autoPlayQueue = true;
        Promise.resolve(this.ctx.setConfig({ autoPlayQueue: true })).catch(
          () => undefined,
        );
      }
      if (limit === 0) {
        return {
          ok: false,
          error: 'The queue is full — clear it or check Replace current queue first.',
        };
      }

      // Start the first track immediately when Replace is checked or the player
      // is idle/paused (extension importPlaylistUrl semantics).
      const snap = this.snapshot;
      const startFirst =
        replace || !snap || !snap.videoId || snap.paused || Boolean(snap.isAd);
      const toQueue = startFirst
        ? tracks.slice(1, limit)
        : tracks.slice(0, limit);
      const sender = this.config.displayName.trim().slice(0, 24);
      for (const track of toQueue) {
        // Bail out early if the engine stopped or the host socket was replaced.
        if (ep !== this.epoch || !this.running || this.mode !== 'host') break;
        if (this.hostWs !== ws || ws.readyState !== WS_OPEN) break;
        let trackTitle = track.title;
        let artist = track.artist;
        if (!trackTitle || trackTitle === track.videoId) {
          // Page parsing fell back to the raw video id (or found no title) —
          // resolve real metadata via oEmbed so the queue shows titles, not ids.
          const meta = await fetchOembedMeta(track.videoId);
          if (meta.title) trackTitle = meta.title;
          if (meta.artist) artist = meta.artist;
        }
        // sendQueueAdd paces dispatches at >=50ms internally and prefers the
        // relay HTTP endpoint, falling back to this socket.
        const sent = await this.sendQueueAdd(
          track.videoId,
          trackTitle,
          artist,
          sender,
        );
        if (sent) added += 1;
        // Socket died mid-send; the remaining items stay unqueued.
        this.holdIdlePublishes(30_000); // keep the gate alive across slow oEmbed lookups
      }

      // Advertise this playlist to listeners (Now Playing badge). The URL is
      // always the canonical YT Music playlist link so the relay accepts it;
      // the title stays empty when the page did not expose one (badge hidden).
      this.setActivePlaylist(
        title,
        `https://music.youtube.com/playlist?list=${encodeURIComponent(listId)}`,
      );

      if (startFirst && tracks[0]) {
        const first = tracks[0];
        // Lock auto-advance while the first track loads: during the load the
        // player is briefly paused near pos 0, and a stale near-end snapshot
        // must not be mistaken for an ended track (which would burn through
        // the queue).
        this.autoPlayBusy = true;
        setTimeout(() => {
          if (ep === this.epoch) this.autoPlayBusy = false;
        }, AUTOPLAY_LOCK_MS);
        this.dispatchRemote(
          [
            { type: 'load', videoId: first.videoId, startSeconds: 0 },
            { type: 'rate', rate: 1 },
            { type: 'play' },
          ],
          ep,
        )
          .then(async () => {
            await new Promise((resolve) => setTimeout(resolve, 700));
            if (ep !== this.epoch || !this.running) return;
            const snapshot = await this.requestSnapshot(500);
            this.emitStatus(true);
            // Publish only once the snapshot confirms the first track is loaded
            // and playing (same pattern as resolveSuggestion).
            if (
              !snapshot ||
              ep !== this.epoch ||
              snapshot.videoId !== first.videoId ||
              snapshot.paused
            ) {
              return;
            }
            this.enqueueHostPublish('track_change', snapshot);
          })
          .catch(() => {});
        started = true;
      }
    } finally {
      this.suppressHostQueueSnapshot = false;
      await this.snapshotHostQueue().catch(() => {});
      this.lastHostQueueSig = this.hostQueueSig();
    }
    return { ok: true, added, cleared, started, total: tracks.length };
  }

  // -------------------------------------------------------------------------
  // Listener mode: WebSocket + 3s polling fallback, RTT sync, drift control
  // -------------------------------------------------------------------------

  private runListener(epoch: number): void {
    this.connectRelayWs(epoch);
    this.tickTimer = setInterval(() => {
      this.listenerTick(epoch).catch(() => {});
    }, 1_000);
    // Pull the current state immediately; the relay does not replay the last
    // packet on WebSocket connect.
    this.pollOnce(epoch).catch(() => {});
    this.emitStatus(true);
  }

  private scheduleWsReconnect(epoch: number, delayMs = WS_RETRY_MS): void {
    if (epoch !== this.epoch || !this.running || this.mode !== 'listener') {
      return;
    }
    if (this.relayWantsPoll) return;
    if (this.wsRetryTimer) clearTimeout(this.wsRetryTimer);
    this.wsRetryTimer = setTimeout(() => {
      this.wsRetryTimer = null;
      if (epoch !== this.epoch || !this.running || this.mode !== 'listener') {
        return;
      }
      if (this.relayWantsPoll || this.ws) return;
      this.connectRelayWs(epoch);
    }, delayMs);
  }

  private connectRelayWs(epoch: number): void {
    if (epoch !== this.epoch || !this.running || this.mode !== 'listener') {
      return;
    }
    let ws: WebSocket;
    try {
      ws = new WebSocket(roomWsUrl(this.relayOrigin, this.room));
    } catch (err) {
      this.error = `WebSocket unavailable (${errorMessage(err)}); polling every 3s.`;
      this.transport = 'poll';
      this.startPolling(epoch);
      this.scheduleWsReconnect(epoch);
      this.emitStatus(true);
      return;
    }
    this.ws = ws;

    ws.addEventListener('open', () => {
      if (epoch !== this.epoch || this.ws !== ws) {
        try {
          ws.close();
        } catch {
          // Ignore.
        }
        return;
      }
      this.connected = true;
      this.transport = 'ws';
      this.error = null;
      this.stopPolling();
      if (this.wsRetryTimer) {
        clearTimeout(this.wsRetryTimer);
        this.wsRetryTimer = null;
      }
      this.sendWsPing(ws);
      if (this.wsPingTimer) clearInterval(this.wsPingTimer);
      // Clock-offset refresh on join and every 5 minutes (RTT ping/pong).
      this.wsPingTimer = setInterval(() => {
        if (this.ws === ws) this.sendWsPing(ws);
      }, CLOCK_PING_INTERVAL_MS);
      this.emitStatus(true);
    });

    ws.addEventListener('message', (event: MessageEvent) => {
      if (epoch !== this.epoch || this.ws !== ws) return;
      const data = typeof event.data === 'string' ? event.data : '';
      if (!data) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        return;
      }
      if (!isRecord(parsed)) return;
      if (
        parsed.type === 'pong' &&
        typeof parsed.t0 === 'number' &&
        typeof parsed.server_stamp === 'number'
      ) {
        const now = Date.now();
        const rtt = Math.max(0, now - parsed.t0);
        this.rttMs = rtt;
        const halfRtt = rtt / 2;
        this.clockOffsetMs = parsed.server_stamp - (parsed.t0 + halfRtt);
        this.clockSynced = true;
        this.emitStatus();
        if (
          this.lastPacket &&
          this.lastPacket.status === 'live' &&
          this.lastPacket.is_playing === true &&
          !this.manualPause
        ) {
          const actions = this.computeDriftActions(this.lastPacket, now);
          if (actions.length > 0)
            this.dispatchRemote(actions, epoch).catch(() => {});
        }
        return;
      }
      if (parsed.type === 'reaction') {
        this.forwardReaction(parsed);
        return;
      }
      const packet = parseRoomPacket(parsed);
      if (!packet || packet.room !== this.room) return;
      this.applyPacket(packet, epoch).catch(() => {});
    });

    ws.addEventListener('error', () => {
      if (epoch !== this.epoch || this.ws !== ws) return;
      this.error = 'Relay WebSocket error — using 3s polling fallback.';
      this.emitStatus();
      if (ws.readyState !== 2 && ws.readyState !== 3) {
        this.startPolling(epoch);
      }
    });

    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearWsPing();
      this.connected = false;
      if (epoch !== this.epoch || !this.running || this.mode !== 'listener') {
        return;
      }
      this.transport = 'poll';
      this.error = this.error ?? 'Relay WebSocket closed — polling every 3s.';
      this.startPolling(epoch);
      if (!this.relayWantsPoll) this.scheduleWsReconnect(epoch);
      this.emitStatus(true);
    });
  }

  private sendWsPing(ws: WebSocket): void {
    if (ws.readyState !== WS_OPEN) return;
    try {
      ws.send(JSON.stringify({ type: 'ping', t0: Date.now() }));
    } catch {
      // Socket is closing; close handler will fall back to polling.
    }
  }

  private clearWsPing(): void {
    if (this.wsPingTimer) {
      clearInterval(this.wsPingTimer);
      this.wsPingTimer = null;
    }
  }

  private startPolling(epoch: number): void {
    if (epoch !== this.epoch || !this.running || this.mode !== 'listener') {
      return;
    }
    if (this.pollTimer) return;
    this.transport = 'poll';
    this.pollTimer = setInterval(() => {
      this.pollOnce(epoch).catch(() => {});
    }, POLL_INTERVAL_MS);
    this.pollOnce(epoch).catch(() => {});
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private async pollOnce(epoch: number): Promise<void> {
    if (epoch !== this.epoch || !this.running || this.mode !== 'listener') {
      return;
    }
    if (this.pollInFlight) return;
    this.pollInFlight = true;
    try {
      if (this.ws && this.ws.readyState === WS_OPEN && !this.relayWantsPoll) {
        // WebSocket is healthy; polling is only needed while connecting or
        // after the relay requests poll mode.
        const pollTimerActive = this.pollTimer !== null;
        if (pollTimerActive) return;
      }

      const now = Date.now();
      if (
        this.lastPingAt === null ||
        now - this.lastPingAt >= POLL_PING_INTERVAL_MS
      ) {
        this.lastPingAt = now;
        try {
          const pingRes = await fetchWithTimeout(
            `${this.relayOrigin}/rooms/${this.room}/ping`,
            {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ listener_id: this.listenerId }),
            },
            5_000,
            this.controllers,
          );
          if (pingRes.ok) {
            const body: unknown = await pingRes.json().catch(() => null);
            if (isRecord(body) && isFiniteNumber(body.listeners)) {
              this.listeners = body.listeners;
              this.emitStatus();
            }
          } else if (this.isDefaultRelay() && pingRes.status === 429) {
            const bodyText = await pingRes.text().catch(() => '');
            if (isPlatformDailyLimit429(pingRes.status, bodyText)) {
              this.error = QUOTA_ERROR;
              this.emitStatus();
            }
          }
        } catch {
          // Presence beacon is best-effort.
        }
      }
      if (epoch !== this.epoch) return;

      const t0 = Date.now();
      let res: Response;
      try {
        res = await fetchWithTimeout(
          stateJsonUrl(this.relayOrigin, this.room),
          { headers: { accept: 'application/json' } },
          5_000,
          this.controllers,
        );
      } catch (err) {
        if (epoch !== this.epoch) return;
        this.connected = false;
        if (this.transport === 'poll') {
          this.error = `Poll failed: ${errorMessage(err)}`;
          this.emitStatus();
        }
        return;
      }
      const t1 = Date.now();
      if (epoch !== this.epoch) return;
      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        this.connected = false;
        if (this.isDefaultRelay() && isPlatformDailyLimit429(res.status, bodyText)) {
          this.error = QUOTA_ERROR;
        } else {
          this.error = `State fetch failed: HTTP ${res.status}${formatResponseError(bodyText)}`;
        }
        this.emitStatus();
        return;
      }
      this.connected = true;
      if (
        !(this.ws && this.ws.readyState === WS_OPEN && !this.relayWantsPoll)
      ) {
        this.transport = 'poll';
      }

      if (!this.clockSynced) {
        const dateHeader = res.headers.get('date');
        if (dateHeader) {
          const serverMs = Date.parse(dateHeader);
          if (Number.isFinite(serverMs)) {
            // HTTP-date has one-second resolution; +500ms minimizes the worst
            // case until a WebSocket pong supplies an exact RTT offset.
            const halfRtt = (t0 + t1) / 2;
            this.clockOffsetMs = serverMs + 500 - halfRtt;
            this.rttMs = Math.max(0, t1 - t0);
            this.clockSynced = true;
          }
        }
      }

      let body: unknown;
      try {
        body = await res.json();
      } catch {
        this.error = 'State response was not valid JSON.';
        this.emitStatus();
        return;
      }
      const packet = parseRoomPacket(body);
      if (!packet || packet.room !== this.room) {
        this.error = 'State response was not a valid v1 room packet.';
        this.emitStatus();
        return;
      }
      this.error = null;
      await this.applyPacket(packet, epoch);
    } finally {
      this.pollInFlight = false;
      this.emitStatus();
    }
  }

  private async applyPacket(
    packet: RoomStatePacket,
    epoch: number,
  ): Promise<void> {
    if (epoch !== this.epoch || !this.running || this.mode !== 'listener') {
      return;
    }
    if (packet.seq <= this.lastSeq) return;
    this.lastSeq = packet.seq;
    this.lastPacket = packet;
    this.lastPacketAt = Date.now();
    this.relayVersion = packet.relay_version ?? null;
    this.minPluginVersion = packet.min_plugin_version ?? null;
    // v2.3: a relay packet updating the active track feeds the session history.
    if (packet.video_id) {
      this.recordSessionTrack({
        videoId: packet.video_id,
        title: packet.title,
        artist: packet.artist,
      });
    }

    if (packet.mode === 'poll') {
      const wasPoll = this.relayWantsPoll;
      this.relayWantsPoll = true;
      if (!wasPoll) {
        const ws = this.ws;
        if (ws) {
          this.ws = null;
          this.clearWsPing();
          try {
            ws.close();
          } catch {
            // Ignore close failures.
          }
        }
        this.startPolling(epoch);
      }
    } else if (packet.mode === 'ws' && this.relayWantsPoll) {
      this.relayWantsPoll = false;
      this.scheduleWsReconnect(epoch, 0);
    }

    await this.requestSnapshot(400);
    // A newer packet may have arrived while the snapshot was in flight; a
    // superseded packet (e.g. a stale idle) must not pause newer playback.
    if (epoch !== this.epoch || this.lastPacket !== packet) return;
    const snap = this.snapshot;

    if (packet.status === 'ad_break' || packet.status === 'idle') {
      this.driftS = null;
      if (!this.manualPause && snap?.paused !== true) {
        await this.dispatchRemote([{ type: 'pause' }], epoch);
      }
      this.emitStatus();
      return;
    }

    const target = this.targetPosFor(packet, Date.now());
    const videoChanged =
      packet.video_id !== null &&
      (snap === null || snap.videoId !== packet.video_id);

    if (packet.is_playing === false) {
      this.driftS = null;
      if (videoChanged && packet.video_id) {
        if (!this.beginLoadAttempt(packet.video_id)) {
          this.emitStatus();
          return;
        }
        this.resetNudge();
        await this.dispatchRemote(
          [
            {
              type: 'load',
              videoId: packet.video_id,
              startSeconds: Math.max(0, packet.pos),
            },
            { type: 'rate', rate: 1 },
            { type: 'pause' },
          ],
          epoch,
        );
      } else if (this.forceSnapOnce && snap?.videoId === packet.video_id) {
        // Snap back to the host position. The host is paused here, so pause
        // local playback too when it is still running; seek-only when both
        // sides are already paused.
        this.forceSnapOnce = false;
        const actions: RemoteAction[] = [
          { type: 'seek', seconds: Math.max(0, packet.pos) },
        ];
        if (snap?.paused !== true) actions.push({ type: 'pause' });
        await this.dispatchRemote(actions, epoch);
      } else if (
        !this.manualPause &&
        packet.video_id !== null &&
        snap?.videoId === packet.video_id &&
        Math.abs(snap.currentTime - packet.pos) > DRIFT_IGNORE_S
      ) {
        // Host seeked while paused: follow the new position. The host is
        // paused here, so pause local playback too when it is still running;
        // seek-only when both sides are already paused.
        const actions: RemoteAction[] = [
          { type: 'seek', seconds: Math.max(0, packet.pos) },
        ];
        if (snap?.paused !== true) actions.push({ type: 'pause' });
        await this.dispatchRemote(actions, epoch);
      } else if (!this.manualPause && snap?.paused !== true) {
        await this.dispatchRemote([{ type: 'pause' }], epoch);
      }
      this.emitStatus();
      return;
    }

    if (this.manualPause) {
      if (videoChanged && packet.video_id) {
        if (!this.beginLoadAttempt(packet.video_id)) {
          this.emitStatus();
          return;
        }
        this.resetNudge();
        await this.dispatchRemote(
          [
            {
              type: 'load',
              videoId: packet.video_id,
              startSeconds: Math.max(0, packet.pos),
            },
            { type: 'rate', rate: 1 },
            { type: 'pause' },
          ],
          epoch,
        );
      }
      this.emitStatus();
      return;
    }

    const actions: RemoteAction[] = [];
    if (videoChanged && packet.video_id) {
      if (!this.beginLoadAttempt(packet.video_id)) {
        this.emitStatus();
        return;
      }
      actions.push({
        type: 'load',
        videoId: packet.video_id,
        startSeconds: Math.max(0, target),
      });
      this.resetNudge();
      actions.push({ type: 'rate', rate: 1 }, { type: 'play' });
    } else {
      if (snap === null || snap.paused !== false) {
        actions.push({ type: 'play' });
      }
      if (this.forceSnapOnce) {
        this.forceSnapOnce = false;
        this.driftS = 0;
        actions.push(
          { type: 'rate', rate: 1 },
          { type: 'play' },
          { type: 'seek', seconds: Math.max(0, target) },
        );
      } else {
        actions.push(...this.computeDriftActions(packet, Date.now()));
      }
    }

    if (actions.length > 0) await this.dispatchRemote(actions, epoch);
    if (epoch !== this.epoch) return;
    this.requestSnapshot(400).catch(() => {});
    this.emitStatus();
  }

  private async listenerTick(epoch: number): Promise<void> {
    if (
      epoch !== this.epoch ||
      !this.running ||
      this.mode !== 'listener' ||
      this.tickInFlight
    ) {
      return;
    }
    this.tickInFlight = true;
    try {
      await this.requestSnapshot(450);
      if (epoch !== this.epoch || !this.running) return;
      const packet = this.lastPacket;
      if (!packet) {
        this.emitStatus();
        return;
      }
      if (packet.status !== 'live' || this.manualPause) {
        this.emitStatus();
        return;
      }
      if (packet.video_id && this.snapshot?.videoId !== packet.video_id) {
        if (!this.beginLoadAttempt(packet.video_id)) {
          this.emitStatus();
          return;
        }
        const target = this.clockSynced
          ? this.targetPosFor(packet, Date.now())
          : packet.pos;
        this.resetNudge();
        const actions: RemoteAction[] = [
          {
            type: 'load',
            videoId: packet.video_id,
            startSeconds: Math.max(0, packet.is_playing ? target : packet.pos),
          },
          { type: 'rate', rate: 1 },
          packet.is_playing === false ? { type: 'pause' } : { type: 'play' },
        ];
        await this.dispatchRemote(actions, epoch);
        this.emitStatus();
        return;
      }
      if (packet.is_playing === false) {
        this.driftS = null;
        if (this.snapshot?.paused !== true) {
          await this.dispatchRemote([{ type: 'pause' }], epoch);
        }
        this.emitStatus();
        return;
      }
      if (!this.clockSynced) {
        this.emitStatus();
        return;
      }
      const actions = this.computeDriftActions(packet, Date.now());
      if (actions.length > 0) await this.dispatchRemote(actions, epoch);
      this.emitStatus();
    } finally {
      this.tickInFlight = false;
    }
  }

  private clearListenerResources(): void {
    if (this.wsRetryTimer) {
      clearTimeout(this.wsRetryTimer);
      this.wsRetryTimer = null;
    }
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.stopPolling();
    this.clearWsPing();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try {
        ws.close();
      } catch {
        // Ignore close failures.
      }
    }
    this.pollInFlight = false;
    this.tickInFlight = false;
  }
}

// ---------------------------------------------------------------------------
// Backend lifecycle + IPC glue
// ---------------------------------------------------------------------------

let backendContext: BackendContext<StreamSyncConfig> | null = null;
let engine: SyncEngine | null = null;
let activeConfig: StreamSyncConfig = normalizeConfig(defaultConfig);
let eventListenersInstalled = false;

function idleStatus(config: StreamSyncConfig): EngineStatus {
  return {
    pluginVersion: PLUGIN_VERSION,
    running: false,
    mode: config.mode,
    room: config.room,
    relay: config.relay,
    directoryRelay: config.directoryRelay,
    streamMode: config.streamMode,
    listed: config.listed,
    tag: config.tag,
    allowSuggestions: config.mode === 'host' ? config.allowSuggestions : false,
    allowQueue: config.mode === 'host' ? config.allowQueue : false,
    allowSpicyEmotes: config.mode === 'host' ? config.allowSpicyEmotes : false,
    maxQueueDurationS: config.mode === 'host' ? config.maxQueueDurationS : 0,
    queue: [] as QueueItem[],
    suggestions: [],
    connected: false,
    transport: 'none',
    clockSynced: false,
    clockOffsetMs: 0,
    rttMs: null,
    driftS: null,
    playbackRate: null,
    manualPause: false,
    applyingRemote: false,
    ducking: false,
    hostVolume: null,
    lastSeq: -1,
    lastPacketAt: null,
    listeners: null,
    nowPlaying: null,
    relayVersion: null,
    minPluginVersion: null,
    error: null,
    inviteLink: buildInviteLink(config.room, config.relay),
    discordUrl: config.discordUrl.trim().slice(0, 120),
    playlistTitle: '',
    playlistUrl: '',
    sessionHistory: [],
  };
}

function getCurrentStatus(): EngineStatus {
  return engine?.getStatus() ?? idleStatus(activeConfig);
}

function formatDebugInfo(status: EngineStatus): string {
  return [
    'StreamSync Debug Info',
    `plugin_version: ${status.pluginVersion}`,
    `running: ${status.running}`,
    `mode: ${status.mode}`,
    `room: ${status.room || '(unset)'}`,
    `relay: ${status.relay || '(unset)'}`,
    `directory_relay: ${status.directoryRelay || '(unset)'}`,
    `stream_mode: ${status.streamMode}`,
    `listed: ${status.listed}`,
    `tag: ${status.tag}`,
    `allow_suggestions: ${status.allowSuggestions}`,
    `suggestions_pending: ${status.suggestions.length}`,
    `connected: ${status.connected}`,
    `transport: ${status.transport}`,
    `clock_synced: ${status.clockSynced}`,
    `clock_offset_ms: ${status.clockOffsetMs.toFixed(1)}`,
    `rtt_ms: ${status.rttMs === null ? 'null' : status.rttMs.toFixed(1)}`,
    `drift_s: ${status.driftS === null ? 'null' : status.driftS.toFixed(3)}`,
    `playback_rate: ${status.playbackRate === null ? 'null' : status.playbackRate.toFixed(3)}`,
    `manual_pause: ${status.manualPause}`,
    `applying_remote: ${status.applyingRemote}`,
    `ducking: ${status.ducking}`,
    `host_volume: ${status.hostVolume === null ? 'null' : status.hostVolume.toFixed(3)}`,
    `last_seq: ${status.lastSeq}`,
    `last_packet_at: ${status.lastPacketAt === null ? 'null' : new Date(status.lastPacketAt).toISOString()}`,
    `listeners: ${status.listeners === null ? 'null' : status.listeners}`,
    `now_playing: ${
      status.nowPlaying
        ? `${status.nowPlaying.artist ?? '?'} - ${status.nowPlaying.title ?? status.nowPlaying.videoId ?? '?'} @ ${status.nowPlaying.pos.toFixed(1)}s${status.nowPlaying.paused ? ' (paused)' : ''}`
        : 'null'
    }`,
    `relay_version: ${status.relayVersion ?? 'null'}`,
    `min_plugin_version: ${status.minPluginVersion ?? 'null'}`,
    `error: ${status.error ?? 'null'}`,
    `invite_link: ${status.inviteLink || '(unset)'}`,
  ].join('\n');
}

export function getDebugInfo(): string {
  return formatDebugInfo(getCurrentStatus());
}

function configsEqual(a: StreamSyncConfig, b: StreamSyncConfig): boolean {
  return (
    a.enabled === b.enabled &&
    a.mode === b.mode &&
    a.room === b.room &&
    a.relay === b.relay &&
    a.directoryRelay === b.directoryRelay &&
    a.masterSecret === b.masterSecret &&
    a.streamMode === b.streamMode &&
    a.listed === b.listed &&
    a.tag === b.tag &&
    a.allowSuggestions === b.allowSuggestions &&
    a.allowQueue === b.allowQueue &&
    a.allowSpicyEmotes === b.allowSpicyEmotes &&
    a.maxQueueDurationS === b.maxQueueDurationS &&
    a.syncHostVolume === b.syncHostVolume &&
    a.duckLevel === b.duckLevel &&
    a.streamUrl === b.streamUrl &&
    a.discordUrl === b.discordUrl &&
    a.accentColor === b.accentColor &&
    a.discordWebhookUrl === b.discordWebhookUrl
  );
}

function installEventListeners(): void {
  if (eventListenersInstalled || !backendContext) return;
  eventListenersInstalled = true;
  backendContext.ipc.on(IPC.playerEvent, (raw: unknown) => {
    engine?.handlePlayerEvent(raw);
  });
  backendContext.ipc.on(
    IPC.snapshotResponse,
    (requestId: unknown, rawSnapshot: unknown) => {
      engine?.handleSnapshotResponse(requestId, rawSnapshot);
    },
  );
  backendContext.ipc.on(IPC.remoteApplied, (requestId: unknown) => {
    engine?.handleRemoteAck(requestId);
  });
}

function startEngineFor(
  ctx: BackendContext<StreamSyncConfig>,
  config: StreamSyncConfig,
): void {
  engine?.stop(false);
  engine = null;
  activeConfig = config;
  const next = new SyncEngine(ctx, config);
  engine = next;
  next.start();
}

function handleInviteUri(rawUrl: string): boolean {
  if (!backendContext) return false;
  const lower = rawUrl.toLowerCase();
  if (!lower.startsWith('pear://') && !lower.startsWith('youtubemusic://')) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  const action = (
    parsed.hostname || parsed.pathname.replace(/^\/+/, '')
  ).toLowerCase();
  if (action !== 'join') return false;
  const room = (parsed.searchParams.get('room') ?? '').trim().toLowerCase();
  if (!validRoomId(room)) return false;
  const relayParam = (parsed.searchParams.get('relay') ?? '').trim();
  const nextPatch: Partial<StreamSyncConfig> = {
    mode: 'listener',
    room,
  };
  const validRelay = validateRelayOrigin(relayParam);
  if (validRelay !== null) {
    nextPatch.relay = validRelay;
  }
  const updated = normalizeConfig({ ...activeConfig, ...nextPatch });
  activeConfig = updated;
  Promise.resolve(backendContext.setConfig(nextPatch)).catch(() => undefined);
  startEngineFor(backendContext, activeConfig);
  if (backendContext.window && !backendContext.window.isDestroyed()) {
    if (backendContext.window.isMinimized()) backendContext.window.restore();
    backendContext.window.show();
    backendContext.window.focus();
  }
  return true;
}

// ---------------------------------------------------------------------------
// v1.5: Electron global shortcut for ducking (host opt-in)
// ---------------------------------------------------------------------------

let globalDuckRegistered = false;
let registeredDuckShortcut = '';

function unregisterGlobalDuckShortcut(): void {
  if (!globalDuckRegistered) return;
  try {
    globalShortcut.unregister(registeredDuckShortcut);
  } catch {
    // Already unregistered or invalid accelerator.
  }
  globalDuckRegistered = false;
  registeredDuckShortcut = '';
}

/**
 * Registers (or re-registers) the duck shortcut for the given config. Safe to
 * call repeatedly: no-op when the same accelerator is already registered.
 */
function syncGlobalDuckShortcut(config: StreamSyncConfig): void {
  const accelerator = config.globalDuckShortcut
    ? normalizeDuckShortcut(config.duckShortcut)
    : '';
  if (!accelerator) {
    unregisterGlobalDuckShortcut();
    return;
  }
  if (globalDuckRegistered && registeredDuckShortcut === accelerator) return;
  unregisterGlobalDuckShortcut();
  try {
    const ok = globalShortcut.register(accelerator, () => {
      engine?.toggleDuck();
    });
    if (ok) {
      globalDuckRegistered = true;
      registeredDuckShortcut = accelerator;
    }
  } catch {
    // Registration failed (e.g. accelerator taken by another app): the
    // renderer-side keydown binding still works while the window is focused.
  }
}

// Stable module-level references so start()/stop() add/remove the exact same
// listeners (no leaked handlers across plugin restarts).
const onSecondInstance = (_event: unknown, argv: string[]): void => {
  for (const arg of argv) {
    if (handleInviteUri(arg)) break;
  }
};
const onOpenUrl = (
  event: { preventDefault?: () => void },
  url: string,
): void => {
  if (handleInviteUri(url)) {
    event.preventDefault?.();
  }
};

export const backend = createBackend<object, StreamSyncConfig>({
  async start(ctx) {
    backendContext = ctx;
    activeConfig = normalizeConfig(await ctx.getConfig());
    if (!activeConfig.saveRelay && (activeConfig.relay !== defaultConfig.relay || (activeConfig.directoryRelay && activeConfig.directoryRelay !== defaultConfig.relay))) {
      activeConfig = { ...activeConfig, relay: defaultConfig.relay, directoryRelay: defaultConfig.relay };
      await ctx.setConfig(activeConfig);
    }

    // Host mode persists a generated master secret so derived keys stay stable
    // across room restarts.
    if (
      activeConfig.mode === 'host' &&
      activeConfig.masterSecret.length === 0
    ) {
      activeConfig = { ...activeConfig, masterSecret: randomHex(24) };
      Promise.resolve(
        ctx.setConfig({ masterSecret: activeConfig.masterSecret }),
      ).catch(() => undefined);
    }

    installEventListeners();

    syncGlobalDuckShortcut(activeConfig);

    ctx.ipc.handle(IPC.getStatus, () => getCurrentStatus());
    ctx.ipc.handle(IPC.getDebugInfo, () => getDebugInfo());
    ctx.ipc.handle(IPC.snapToHost, () => {
      engine?.snapToHost();
    });
    ctx.ipc.handle(IPC.fetchDirectory, (origin: unknown) =>
      fetchDirectoryFromOrigin(origin),
    );
    ctx.ipc.handle(
      IPC.suggestTrack,
      (raw: unknown) =>
        engine?.suggestTrack(raw) ?? {
          ok: false,
          error: 'Engine is not running.',
        },
    );
    ctx.ipc.handle(
      IPC.resolveSuggestion,
      (raw: unknown) =>
        engine?.resolveSuggestion(raw) ?? {
          ok: false,
          error: 'Engine is not running.',
        },
    );
    ctx.ipc.handle(
      IPC.sendReaction,
      (raw: unknown) =>
        engine?.sendReaction(raw) ?? {
          ok: false,
          error: 'Engine is not running.',
        },
    );
    ctx.ipc.handle(
      IPC.queueVote,
      (raw: unknown) =>
        engine?.queueVote(raw) ?? {
          ok: false,
          error: 'Engine is not running.',
        },
    );
    ctx.ipc.handle(
      IPC.queueRemove,
      (raw: unknown) =>
        engine?.queueRemove(raw) ?? {
          ok: false,
          error: 'Engine is not running.',
        },
    );
    ctx.ipc.handle(
      IPC.queuePlay,
      (raw: unknown) =>
        engine?.queuePlay(raw) ?? {
          ok: false,
          error: 'Engine is not running.',
        },
    );
    ctx.ipc.handle(
      IPC.queueImportBulk,
      (raw: unknown) =>
        engine?.queueImportBulk(raw) ?? Promise.resolve({
          ok: false,
          error: 'Engine is not running.',
        }),
    );
    // v2.3: host clears the entire Up-Next Queue (and its saved snapshot).
    ctx.ipc.handle(
      IPC.clearQueue,
      () =>
        engine?.clearHostQueue() ?? Promise.resolve({
          ok: false,
          error: 'Engine is not running.',
        }),
    );
    // v2.3: host imports a YouTube/YTM playlist into the queue. The engine
    // method never throws — parse/fetch failures come back as { ok, error }.
    ctx.ipc.handle(
      IPC.playlistImport,
      (raw: unknown) =>
        engine?.queueImportPlaylist(raw) ?? Promise.resolve({
          ok: false,
          error: 'Engine is not running.',
        }),
    );
    ctx.ipc.handle(IPC.toggleDuck, () =>
      engine?.toggleDuck() ?? { ok: false, error: 'Engine is not running.' },
    );
    // v2.3: wipe the local session track history and push the updated status.
    ctx.ipc.handle(IPC.sessionHistoryClear, () => {
      engine?.clearSessionHistory();
    });

    app.on('second-instance', onSecondInstance);
    app.on('open-url', onOpenUrl);

    startEngineFor(ctx, activeConfig);
    // Replay invite URLs buffered by the early open-url listener in
    // src/index.ts (macOS cold launch), then fall back to argv scanning.
    for (const url of takePendingInviteUrls()) {
      if (handleInviteUri(url)) break;
    }
    for (const arg of process.argv) {
      if (handleInviteUri(arg)) break;
    }
  },

  stop(ctx) {
    engine?.stop(true);
    engine = null;
    backendContext = null;
    unregisterGlobalDuckShortcut();
    app.off('second-instance', onSecondInstance);
    app.off('open-url', onOpenUrl);
    ctx.ipc.removeHandler(IPC.getStatus);
    ctx.ipc.removeHandler(IPC.getDebugInfo);
    ctx.ipc.removeHandler(IPC.snapToHost);
    ctx.ipc.removeHandler(IPC.fetchDirectory);
    ctx.ipc.removeHandler(IPC.suggestTrack);
    ctx.ipc.removeHandler(IPC.resolveSuggestion);
    ctx.ipc.removeHandler(IPC.sendReaction);
    ctx.ipc.removeHandler(IPC.queueVote);
    ctx.ipc.removeHandler(IPC.queueRemove);
    ctx.ipc.removeHandler(IPC.queuePlay);
    ctx.ipc.removeHandler(IPC.queueImportBulk);
    ctx.ipc.removeHandler(IPC.playlistImport);
    ctx.ipc.removeHandler(IPC.clearQueue);
    ctx.ipc.removeHandler(IPC.toggleDuck);
    ctx.ipc.removeHandler(IPC.sessionHistoryClear);
  },

  onConfigChange(newConfig) {
    if (!backendContext) return;
    let normalized = normalizeConfig(newConfig);
    if (normalized.mode === 'host' && normalized.masterSecret.length === 0) {
      normalized = { ...normalized, masterSecret: randomHex(24) };
      Promise.resolve(
        backendContext.setConfig({ masterSecret: normalized.masterSecret }),
      ).catch(() => undefined);
    }
    // Duck shortcut fields are not part of configsEqual (they do not affect
    // the engine session), so re-register the global shortcut explicitly.
    syncGlobalDuckShortcut(normalized);
    const changed = !configsEqual(activeConfig, normalized);
    activeConfig = normalized;
    if (!changed) return;
    startEngineFor(backendContext, activeConfig);
  },
});
