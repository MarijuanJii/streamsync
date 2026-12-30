/* StreamSync background — VOD setlist recorder (Modularization Pass 3):
 * transition recording, chapter formatting and export. Extracted verbatim
 * from background.js; loaded via importScripts before bg-commands.js. */
'use strict';

let vodEvents = [];
let lastVodKey = null;
let vodRecordStartedAt = 0;

/* ---------- VOD setlist recorder (mirrors backend.ts recordVodTransition) ---------- */

function recordVodTransition() {
  if (!settings.recordVod || settings.mode !== 'host') return;
  const s = lastSnapshot;
  if (!s) return;
  const vodStatus = !s.videoId ? 'idle' : s.ad ? 'ad_break' : s.paused ? 'paused' : 'live';
  const key = `${s.videoId || ''}|${vodStatus}`;
  if (key === lastVodKey) return;
  lastVodKey = key;
  if (vodRecordStartedAt === 0 && vodStatus !== 'idle') vodRecordStartedAt = Date.now();
  if (vodStatus === 'live' && s.videoId) {
    vodEvents.push({
      video_id: s.videoId,
      artist: s.artist || null,
      title: s.title || null,
      at_ms: Math.max(0, Math.round((s.pos || 0) * 1000)),
      recorded_at: Date.now(),
    });
    if (vodEvents.length > VOD_EVENTS_MAX) vodEvents.splice(0, vodEvents.length - VOD_EVENTS_MAX);
  }
}

function formatChapterTimestamp(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(h > 0 ? 2 : 2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${String(h).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
}

function buildVodChapters() {
  const lines = [];
  let lastKey = null;
  for (const ev of vodEvents) {
    if (!ev.video_id) continue;
    const key = `${ev.video_id}|${ev.artist || ''}|${ev.title || ''}`;
    if (key === lastKey) continue;
    lastKey = key;
    const label = [ev.artist, ev.title].filter(Boolean).join(' - ') || ev.video_id;
    lines.push(`${formatChapterTimestamp(ev.at_ms / 1000)} ${label}`);
  }
  return lines.join('\n');
}

function exportVodSetlist() {
  const cfg = settings.room || 'room';
  const payload = {
    v: 1,
    room: cfg,
    recorded_at: new Date().toISOString(),
    events: vodEvents,
    chapters: buildVodChapters(),
  };
  return JSON.stringify(payload, null, 2);
}

function clearVodSetlist() {
  vodEvents = [];
  lastVodKey = null;
  vodRecordStartedAt = 0;
}
