// ---------------------------------------------------------------------------
// VOD setlist recorder (renderer slice)
// ---------------------------------------------------------------------------

import type { PlayerSnapshot } from './types';
import { copyText, showFeedback } from './renderer-dom';
import { buildSnapshot } from './renderer-events';
import { state } from './renderer-state';

interface VodSetlistEvent {
  video_id: string | null;
  title: string | null;
  artist: string | null;
  pos: number;
  is_playing: boolean;
  status: 'live' | 'idle' | 'ad_break' | 'paused';
  vod_offset_ms: number;
}

export let vodRecording = false;
export let vodEvents: VodSetlistEvent[] = [];
let vodRecordStartedAt = 0;
// Key of the last recorded state so only genuine transitions are captured.
let lastVodKey: string | null = null;

// ---------------------------------------------------------------------------
// VOD setlist recorder implementation
// ---------------------------------------------------------------------------

function deriveVodStatus(snapshot: PlayerSnapshot): VodSetlistEvent['status'] {
  if (snapshot.isAd) return 'ad_break';
  if (!snapshot.videoId) return 'idle';
  if (snapshot.paused) return 'paused';
  return 'live';
}

/** Records a host state transition while the VOD recorder is running. */
export function recordVodTransition(snapshot: PlayerSnapshot): void {
  const status = deriveVodStatus(snapshot);
  const key = `${snapshot.videoId ?? ''}|${status}`;
  if (key === lastVodKey) return; // Not a transition; skip duplicates.
  lastVodKey = key;
  vodEvents.push({
    video_id: snapshot.videoId,
    title: snapshot.title,
    artist: snapshot.artist,
    pos: snapshot.currentTime,
    is_playing: !snapshot.paused && status === 'live',
    status,
    vod_offset_ms: Math.max(0, Date.now() - vodRecordStartedAt),
  });
  updateVodUI();
}

export function startVodRecording(): void {
  vodEvents = [];
  lastVodKey = null;
  vodRecordStartedAt = Date.now();
  vodRecording = true;
  // Capture the current state immediately so the first event anchors at 0ms.
  recordVodTransition(buildSnapshot('vod-record-start'));
  updateVodUI();
}

export function stopVodRecording(): void {
  vodRecording = false;
  lastVodKey = null;
  updateVodUI();
}

function buildVodSetlistJson(): string {
  return JSON.stringify(
    {
      v: 1,
      room: state.config.room,
      recorded_at: new Date().toISOString(),
      events: vodEvents,
    },
    null,
    2,
  );
}

function formatChapterTimestamp(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${String(hours).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** YouTube chapter lines (`00:00 Artist - Title`), deduping consecutive identical tracks. */
export function buildVodChapters(): string {
  const lines: string[] = [];
  let lastKey: string | null = null;
  for (const event of vodEvents) {
    if (!event.video_id) continue;
    const key = `${event.video_id}|${event.artist ?? ''}|${event.title ?? ''}`;
    if (key === lastKey) continue;
    lastKey = key;
    const artist = event.artist && event.artist.length > 0 ? event.artist : 'Unknown Artist';
    const title = event.title && event.title.length > 0 ? event.title : 'Unknown Title';
    lines.push(`${formatChapterTimestamp(event.vod_offset_ms)} ${artist} - ${title}`);
  }
  return lines.join('\n');
}

export function exportVodSetlist(): void {
  if (vodEvents.length === 0) {
    showFeedback('No VOD events recorded yet.');
    return;
  }
  try {
    const blob = new Blob([buildVodSetlistJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    const room = state.config.room && state.config.room.length > 0 ? state.config.room : 'room';
    anchor.href = url;
    anchor.download = `streamsync-vod-setlist-${room}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5_000);
    showFeedback('VOD setlist exported.');
  } catch {
    // Fall back to clipboard when downloads are unavailable.
    copyText(buildVodSetlistJson()).then((ok) => {
      showFeedback(ok ? 'Download blocked; setlist copied instead.' : 'Could not export setlist.');
    });
  }
}

function updateVodUI(): void {
  if (!state.ui) return;
  state.ui.vodToggle.textContent = vodRecording
    ? `■ Stop Recording (${vodEvents.length})`
    : '● Record VOD Setlist';
  state.ui.vodToggle.classList.toggle('ss-active', vodRecording);
  const hasEvents = vodEvents.length > 0;
  state.ui.vodExport.style.display = hasEvents ? '' : 'none';
  state.ui.vodChapters.style.display = hasEvents ? '' : 'none';
  state.ui.vodStatus.textContent = vodRecording
    ? `Recording host transitions… ${vodEvents.length} event${vodEvents.length === 1 ? '' : 's'}.`
    : hasEvents
      ? `${vodEvents.length} event${vodEvents.length === 1 ? '' : 's'} recorded.`
      : '';
}
