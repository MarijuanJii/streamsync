/* StreamSync background — public directory (Modularization Pass 3): host
 * check-in timer + GET /directory.json fetch. Extracted verbatim from
 * background.js; loaded via importScripts before bg-commands.js. */
'use strict';

let directoryTimer = null;

/* ---------- public directory check-in (custom relays only) ---------- */

async function directoryCheckin() {
  const cfg = await getSettings();
  if (cfg.mode !== 'host' || !cfg.listed) return;
  // On the default community relay, listing happens via POST /state (listed+tag);
  // external check-in is only for self-hosted relays with a separate directory.
  const directoryOrigin = (cfg.directoryRelay || '').trim() || cfg.relayOrigin;
  if (!directoryOrigin || directoryOrigin === DEFAULT_RELAY_ORIGIN) return;
  if (!cfg.tag || !DIRECTORY_TAGS.includes(cfg.tag)) return;
  const s = lastSnapshot;
  const body = {
    room: cfg.room,
    tag: cfg.tag,
    relay_url: cfg.relayOrigin,
    started_at: roomStartedAt || Date.now(),
    status: s && s.videoId ? (s.ad ? 'ad_break' : s.paused ? 'paused' : 'live') : 'idle',
    now_playing: s && s.title ? `${s.artist ? `${s.artist} — ` : ''}${s.title}`.slice(0, 200) : null,
  };
  try {
    await fetchWithTimeout(
      `${directoryOrigin}/directory/checkin`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${directoryKey}` },
        body: JSON.stringify(body),
      },
      8_000,
    );
  } catch {
    // Directory check-in failures are non-fatal.
  }
}

function startDirectoryTimer() {
  stopDirectoryTimer();
  directoryTimer = setInterval(() => { directoryCheckin().catch(() => {}); }, DIRECTORY_CHECKIN_INTERVAL_MS);
}

function stopDirectoryTimer() {
  if (directoryTimer) { clearInterval(directoryTimer); directoryTimer = null; }
}

/* ---------- public directory (GET /directory.json, CORS-open) ---------- */

async function fetchDirectory() {
  const origin = (settings.directoryRelay || "").trim() || settings.relayOrigin || DEFAULT_RELAY_ORIGIN;
  try {
    const res = await fetchWithTimeout(`${origin}/directory.json`, {}, 8_000);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.rooms) ? data.rooms : [];
  } catch {
    return [];
  }
}
